import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// #86: a key property that names something other than a key is no customer-managed key.
function check(kmsKey: string, customerManagedKey: boolean) {
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "aws"],
      components: [
        { id: "fn", type: "aws.lambda" },
        { id: "key", type: "aws.kms-key" },
        { id: "bucket", type: "aws.s3" },
        { id: "other", type: "aws.secret" },
        { id: "orders", type: "aws.dynamodb", properties: { kmsKey } },
      ],
      intents: [],
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      requirements: [
        { id: "own-key", type: "encrypted", select: { type: "aws.dynamodb" }, customerManagedKey },
      ],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
  const result = checkRequirements(parsed.model, analysis, task.task).requirements[0];
  const validity = analysis.analyses.find((report) => report.id === "model-validity");
  return {
    verdict: result?.verdict,
    codes: result?.evidence.map((item) => item.code),
    valid: validity && "valid" in validity ? validity.valid : undefined,
  };
}

describe("key references that are not keys (#86)", () => {
  it("fails a customer-managed key requirement, as model-validity rejects the reference", () => {
    expect(check("fn", true)).toEqual({
      verdict: "fail",
      codes: ["KEY_NOT_A_KEY", "CUSTOMER_KEY_MISSING"],
      valid: false,
    });
  });

  it("counts the data as encrypted with the provider's key otherwise", () => {
    expect(check("fn", false)).toMatchObject({
      verdict: "pass",
      codes: ["KEY_NOT_A_KEY", "ENCRYPTED_PROVIDER_KEY"],
    });
  });

  // #97: a store controls access to the same actions as a key, but it is not one.
  it.each(["bucket", "other"])("does not count the store %s as a key", (store) => {
    expect(check(store, true)).toEqual({
      verdict: "fail",
      codes: ["KEY_NOT_A_KEY", "CUSTOMER_KEY_MISSING"],
      valid: false,
    });
  });

  it("keeps passing with a real key", () => {
    expect(check("key", true)).toEqual({
      verdict: "pass",
      codes: ["ENCRYPTED_WITH_KEY"],
      valid: true,
    });
  });
});

// #124: a database or file system whose clients do not sign in with the provider's identities
// controls no actions, so any key can encrypt it.
describe("keys for data that does not control access (#124)", () => {
  function own(type: string, encryption: Record<string, unknown>, kmsKey: string) {
    const parsed = parseSolution(
      {
        schemaVersion: 1,
        packs: ["core", "aws"],
        components: [
          { id: "store", type, roles: ["store"], properties: { ...encryption, kmsKey } },
          { id: "key", type: "aws.kms-key" },
          { id: "table", type: "aws.dynamodb" },
        ],
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        roles: [{ id: "store" }],
        requirements: [
          { id: "own-key", type: "encrypted", select: { role: "store" }, customerManagedKey: true },
        ],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
    const validity = analysis.analyses.find((report) => report.id === "model-validity");
    const result = checkRequirements(parsed.model, analysis, task.task).requirements[0];
    return {
      verdict: result?.verdict,
      codes: result?.evidence.map((item) => item.code),
      valid: validity && "valid" in validity ? validity.valid : undefined,
    };
  }

  it.each([
    ["aws.rds", { storageEncrypted: true }],
    ["aws.efs", { encrypted: true }],
  ])("accepts a KMS key for %s", (type, encryption) => {
    expect(own(type, encryption, "key")).toEqual({
      verdict: "pass",
      codes: ["ENCRYPTED_WITH_KEY"],
      valid: true,
    });
  });

  it("still requires the key trait", () => {
    expect(own("aws.rds", { storageEncrypted: true }, "table")).toEqual({
      verdict: "fail",
      codes: ["KEY_NOT_A_KEY", "CUSTOMER_KEY_MISSING"],
      valid: false,
    });
  });
});
