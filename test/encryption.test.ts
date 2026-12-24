import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AnalyzeOptions,
  analyze,
  checkRequirements,
  listFindings,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: { id: string; from: string; to: string; action?: string }[];
}

const fixture = (): Fixture =>
  JSON.parse(
    readFileSync(new URL("./fixtures/solutions/valid-encryption.json", import.meta.url), "utf8"),
  );

const component = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found as { properties: Record<string, unknown> };
};

function run(solution: Fixture, options: AnalyzeOptions = { assumptions: "pack-defaults" }) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return { model: parsed.model, result: analyze(parsed.model, options) };
}

function intentVerdict(solution: Fixture, id: string) {
  const access = run(solution).result.analyses.find((report) => report.id === "access");
  return access?.id === "access" ? access.intents.find((v) => v.intent === id) : undefined;
}

function requirement(solution: Fixture, select: Record<string, unknown>, extra = {}) {
  const { model, result } = run(solution, { assumptions: "strict" });
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      requirements: [{ id: "r", type: "encrypted", select, ...extra }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const outcome = checkRequirements(model, result, task.task).requirements[0];
  if (!outcome) throw new Error("no result");
  return outcome;
}

describe("customer-managed keys in the access analysis (#36)", () => {
  it("needs a grant on the key as well as on the data", () => {
    const verdict = intentVerdict(fixture(), "i6");
    expect(verdict?.verdict).toBe("fail");
    const codes = verdict?.checks
      .find((check) => check.check === "authorization")
      ?.evidence.map((item) => item.code);
    expect(codes).toEqual(["GRANT_FOUND", "KEY_GRANT_MISSING"]);
    const findings = listFindings(run(fixture()).result).filter((f) => f.subjects[0] === "i6");
    expect(findings.map((f) => f.message)).toEqual([
      "Intent i6: reporter may read orders, but has no grant on its key data-key.",
    ]);
  });

  it("passes with decrypt for reads, and needs encrypt-decrypt for writes", () => {
    const solution = fixture();
    const reporter = component(solution, "reporter");
    reporter.properties.permissions = [
      ...(reporter.properties.permissions as unknown[]),
      { resource: "data-key", access: "decrypt" },
    ];
    expect(intentVerdict(solution, "i6")?.verdict).toBe("pass");
    expect(intentVerdict(solution, "i7")?.verdict).toBe("fail");
  });

  it("does not need a key grant when the provider manages the key", () => {
    const solution = fixture();
    delete component(solution, "orders").properties.kmsKey;
    expect(intentVerdict(solution, "i6")?.verdict).toBe("pass");
  });

  it("treats a forwarder's route as covering the key", () => {
    const solution = fixture();
    component(solution, "api").properties.routes = [
      { path: "/orders", target: "handler" },
      { path: "/table", target: "orders" },
    ];
    solution.intents.push({ id: "i9", from: "api", to: "orders", action: "read" });
    const verdict = intentVerdict(solution, "i9");
    expect(verdict?.verdict).toBe("pass");
    expect(
      verdict?.checks
        .find((check) => check.check === "authorization")
        ?.evidence.map((item) => item.code),
    ).toContain("KEY_COVERED_BY_ROUTE");
  });

  it("keeps anonymous callers out of data encrypted with a customer-managed key", () => {
    const access = run(fixture()).result.analyses.find((report) => report.id === "access");
    if (access?.id !== "access") throw new Error("no access report");
    expect(access.exposure?.find((fact) => fact.component === "reports")?.exposure).toBe(
      "not-exposed",
    );
    expect(intentVerdict(fixture(), "i8")?.verdict).toBe("fail");

    const solution = fixture();
    delete component(solution, "reports").properties.kmsKey;
    expect(intentVerdict(solution, "i8")?.verdict).toBe("pass");
  });

  it("reports a key that is not a key", () => {
    const solution = fixture();
    component(solution, "orders").properties.kmsKey = "api";
    const findings = listFindings(run(solution).result).filter(
      (f) => f.code === "NETWORK_REFERENCE_INVALID",
    );
    expect(findings.map((f) => f.message)).toEqual([
      "/components/3/properties/kmsKey must refer to a key, a component that controls access to the same actions; api does not qualify.",
    ]);
  });
});

describe("encrypted requirement (#36)", () => {
  it("passes for stores that always encrypt, and names the key", () => {
    const result = requirement(fixture(), { type: "aws.dynamodb" }, { customerManagedKey: true });
    expect(result.verdict).toBe("pass");
    expect(result.evidence.map((item) => item.message)).toEqual([
      "orders is encrypted at rest with the customer-managed key data-key.",
    ]);
  });

  it("fails without a customer-managed key when the task asks for one", () => {
    const solution = fixture();
    delete component(solution, "orders").properties.kmsKey;
    expect(requirement(solution, { type: "aws.dynamodb" }).verdict).toBe("pass");
    const result = requirement(solution, { type: "aws.dynamodb" }, { customerManagedKey: true });
    expect(result.verdict).toBe("fail");
    expect(result.evidence[0]?.code).toBe("CUSTOMER_KEY_MISSING");
  });

  it("is undecidable for an unset setting under strict and fails when it is off", () => {
    const solution = fixture();
    delete component(solution, "audit").properties.encrypted;
    expect(requirement(solution, { type: "aws.sqs" }).verdict).toBe("undecidable");
    component(solution, "audit").properties.encrypted = false;
    const result = requirement(solution, { type: "aws.sqs" });
    expect(result.verdict).toBe("fail");
    expect(result.evidence.map((item) => item.code)).toEqual(["ENCRYPTION_OFF"]);
  });

  it("is undecidable for types the pack says nothing about", () => {
    const result = requirement(fixture(), { type: "aws.lambda" });
    expect(result.verdict).toBe("undecidable");
    expect(result.evidence[0]?.message).toBe(
      "The pack does not say how handler (aws.lambda) encrypts its data.",
    );
  });

  it("covers every data store of the fixture", () => {
    expect(requirement(fixture(), { category: "data-store" }).verdict).toBe("pass");
  });
});
