import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Grant {
  resource: string;
  access: string;
}

function run(
  permissions: Grant[] | undefined,
  intents: { to: string; action?: string }[],
  options: { select?: object; assumptions?: AssumptionPolicy } = {},
) {
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "aws"],
      components: [
        {
          id: "fn",
          type: "aws.lambda",
          roles: ["worker"],
          properties: permissions ? { permissions } : {},
        },
        { id: "orders", type: "aws.dynamodb", properties: { kmsKey: "key" } },
        { id: "uploads", type: "aws.s3", properties: { publicAccess: false } },
        { id: "key", type: "aws.kms-key" },
      ],
      intents: intents.map((intent, index) => ({ id: `i${index}`, from: "fn", ...intent })),
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "least-privilege",
      packs: ["core", "aws"],
      roles: [{ id: "worker" }],
      requirements: [
        { id: "lp", type: "least-privilege", select: options.select ?? { role: "worker" } },
      ],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions: options.assumptions ?? "pack-defaults" });
  const requirement = checkRequirements(parsed.model, result, task.task).requirements[0];
  return {
    verdict: requirement?.verdict,
    codes: requirement?.evidence.map((item) => item.code),
    messages: requirement?.evidence.map((item) => item.message),
  };
}

describe("least-privilege requirements", () => {
  it("passes grants that the intents need at the narrowest level", () => {
    const result = run(
      [
        { resource: "orders", access: "write" },
        { resource: "key", access: "encrypt-decrypt" },
      ],
      [{ to: "orders", action: "write" }],
    );
    expect(result.verdict).toBe("pass");
    expect(result.messages).toContain(
      "fn holds only the grants its intents need, each at the narrowest level.",
    );
  });

  it("fails a grant that no intent uses", () => {
    const result = run(
      [
        { resource: "orders", access: "read" },
        { resource: "key", access: "decrypt" },
        { resource: "uploads", access: "read" },
      ],
      [{ to: "orders", action: "read" }],
    );
    expect(result.verdict).toBe("fail");
    expect(result.messages).toEqual(["fn has a grant on uploads that none of its intents uses."]);
  });

  it("fails a grant broader than the intents need, on a resource and on its key", () => {
    const result = run(
      [
        { resource: "orders", access: "read-write" },
        { resource: "key", access: "encrypt-decrypt" },
      ],
      [{ to: "orders", action: "read" }],
    );
    expect(result.verdict).toBe("fail");
    expect(result.messages).toEqual([
      "fn has read-write access to orders, but read allows what its intents do: read.",
      "fn has encrypt-decrypt access to key, but decrypt allows what its intents do: read.",
    ]);
  });

  it("does not count a grant as broader when the intents need all of it", () => {
    const result = run(
      [
        { resource: "orders", access: "read-write" },
        { resource: "key", access: "encrypt-decrypt" },
      ],
      [
        { to: "orders", action: "read" },
        { to: "orders", action: "write" },
      ],
    );
    expect(result.verdict).toBe("pass");
  });

  it("cannot decide a grant on a resource whose intent names no action", () => {
    const result = run([{ resource: "uploads", access: "read" }], [{ to: "uploads" }]);
    expect(result.verdict).toBe("undecidable");
    expect(result.codes).toEqual(["GRANT_USE_UNKNOWN"]);
  });

  it("passes a component that holds no grants", () => {
    expect(run([], [])).toMatchObject({ verdict: "pass", codes: ["GRANTS_NONE"] });
    expect(run([], [], { select: { type: "aws.s3" } })).toMatchObject({
      verdict: "pass",
      messages: ["uploads holds no grants."],
    });
  });

  it("cannot decide grants that are not set", () => {
    const result = run(undefined, [{ to: "orders", action: "read" }], { assumptions: "strict" });
    expect(result.verdict).toBe("undecidable");
    expect(result.codes).toEqual(["PROPERTY_UNSET"]);
  });
});
