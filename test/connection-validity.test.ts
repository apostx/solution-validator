import { describe, expect, it } from "vitest";
import {
  analyze,
  type ConnectionValidityReport,
  createRegistry,
  type Intent,
  parseSolution,
  type Registry,
} from "../src/index";
import { officialPacks, officialRegistry, testPack } from "./helpers/registry";

function connectionReport(
  components: { id: string; type: string }[],
  intents: Intent[],
  registry: Registry = officialRegistry,
  packs: string[] = ["core", "aws"],
): ConnectionValidityReport {
  const parsed = parseSolution({ schemaVersion: 1, packs, components, intents }, registry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const report = analyze(parsed.model).analyses.find((r) => r.id === "connection-validity");
  if (report?.id !== "connection-validity") throw new Error("missing report");
  return report;
}

/** The findings about intents, without those about unconnected components. */
function intentFindings(report: ConnectionValidityReport) {
  return report.findings.filter((finding) => finding.code !== "COMPONENT_UNCONNECTED");
}

const serverless = [
  { id: "users", type: "core.internet" },
  { id: "api", type: "aws.api-gateway" },
  { id: "fn", type: "aws.lambda" },
  { id: "table", type: "aws.dynamodb" },
  { id: "bucket", type: "aws.s3" },
];

function verdictOf(intent: Omit<Intent, "id">): string | undefined {
  return connectionReport(serverless, [{ id: "x", ...intent }]).intents[0]?.verdict;
}

describe("unconnected components (Q52)", () => {
  function unconnected(solution: Record<string, unknown>) {
    const parsed = parseSolution({ schemaVersion: 1, intents: [], ...solution }, officialRegistry);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const report = analyze(parsed.model).analyses.find((r) => r.id === "connection-validity");
    if (report?.id !== "connection-validity") throw new Error("missing report");
    return report.findings
      .filter((finding) => finding.code === "COMPONENT_UNCONNECTED")
      .map((finding) => finding.subjects[0]);
  }

  it("reports components that no intent names and nothing refers to", () => {
    expect(
      unconnected({
        packs: ["core", "aws"],
        components: [
          { id: "users", type: "core.internet" },
          {
            id: "api",
            type: "aws.api-gateway",
            properties: { routes: [{ path: "/", target: "fn" }] },
          },
          { id: "fn", type: "aws.lambda" },
          {
            id: "forgotten",
            type: "aws.lambda",
            properties: { permissions: [{ resource: "table", access: "read" }] },
          },
          { id: "table", type: "aws.dynamodb" },
          { id: "key", type: "aws.kms-key" },
          { id: "jobs", type: "aws.sqs", properties: { kmsKey: "key" } },
        ],
        intents: [{ id: "i", from: "users", to: "api", action: "invoke" }],
      }),
    ).toEqual(["forgotten", "jobs"]);
  });

  it("counts references and placement for components that intents cannot name", () => {
    expect(
      unconnected({
        packs: ["core", "aws"],
        components: [
          { id: "vpc", type: "aws.vpc", properties: { cidrBlock: "10.0.0.0/16" } },
          {
            id: "subnet",
            type: "aws.subnet",
            placement: ["vpc"],
            properties: { cidrBlock: "10.0.1.0/24" },
          },
          { id: "lonely-vpc", type: "aws.vpc", properties: { cidrBlock: "10.1.0.0/16" } },
          { id: "web", type: "aws.ec2", placement: ["subnet"] },
          { id: "sg", type: "aws.security-group", properties: { attachedTo: ["web"] } },
          { id: "unused-sg", type: "aws.security-group", properties: { attachedTo: [] } },
          { id: "routes", type: "aws.route-table", properties: { associations: ["subnet"] } },
        ],
      }),
    ).toEqual(["lonely-vpc", "unused-sg", "web"]);
  });

  it("reports nothing for a fully connected solution", () => {
    expect(
      unconnected({
        packs: ["core", "aws"],
        components: [
          { id: "users", type: "core.internet" },
          { id: "api", type: "aws.api-gateway" },
        ],
        intents: [{ id: "i", from: "users", to: "api", action: "invoke" }],
      }),
    ).toEqual([]);
  });
});

describe("connection-validity", () => {
  it("accepts API Gateway invoking Lambda", () => {
    expect(verdictOf({ from: "api", to: "fn", action: "invoke" })).toBe("pass");
  });

  it("rejects S3 writing to DynamoDB", () => {
    const report = connectionReport(serverless, [
      { id: "x", from: "bucket", to: "table", action: "write" },
    ]);
    expect(report.intents[0]?.verdict).toBe("fail");
    expect(intentFindings(report).map((finding) => finding.message)).toEqual([
      "Intent x: aws.dynamodb does not accept write from aws.s3.",
    ]);
  });

  it("matches the action and the port the intent states", () => {
    expect(verdictOf({ from: "users", to: "api", port: "https" })).toBe("pass");
    expect(verdictOf({ from: "users", to: "api", action: "invoke", port: "https" })).toBe("pass");
    expect(verdictOf({ from: "users", to: "api", port: "http" })).toBe("fail");
    expect(verdictOf({ from: "users", to: "api", action: "write" })).toBe("fail");
  });

  it("does not restrict the port when a rule lists none", () => {
    expect(verdictOf({ from: "fn", to: "table", action: "write", port: "https" })).toBe("pass");
    expect(verdictOf({ from: "fn", to: "table", port: 8000 })).toBe("pass");
  });

  it("matches numeric ports by port number", () => {
    expect(verdictOf({ from: "users", to: "api", port: 443 })).toBe("pass");
    expect(verdictOf({ from: "users", to: "api", port: 80 })).toBe("fail");
  });

  it("matches sources by type, category and trait", () => {
    const registry = createRegistry([
      ...officialPacks,
      testPack({
        requires: { aws: "^0.22.0" },
        types: [
          {
            id: "acme.sink",
            label: "Sink",
            category: "data-store",
            accepts: [{ from: { trait: "principal" }, actions: ["write"] }],
          },
        ],
      }),
    ]);
    const report = connectionReport(
      [...serverless, { id: "sink", type: "acme.sink" }],
      [
        { id: "a", from: "fn", to: "sink", action: "write" },
        { id: "b", from: "api", to: "sink", action: "write" },
      ],
      registry,
      ["acme"],
    );
    expect(report.intents.map((intent) => [intent.intent, intent.verdict])).toEqual([
      ["a", "pass"],
      ["b", "fail"],
    ]);
  });

  it("is undecidable when a type does not declare what it accepts", () => {
    const registry = createRegistry([officialPacks[0], testPack()]);
    const report = connectionReport(
      [
        { id: "users", type: "core.internet" },
        { id: "box", type: "acme.box" },
      ],
      [{ id: "x", from: "users", to: "box", action: "connect" }],
      registry,
      ["acme"],
    );
    expect(report.intents[0]?.verdict).toBe("undecidable");
    expect(report.findings.map((finding) => finding.code)).toEqual(["CONNECTION_RULES_MISSING"]);
  });

  it("is undecidable, without a finding, when the model is invalid", () => {
    const report = connectionReport(serverless, [
      { id: "a", from: "users", to: "nowhere", action: "read" },
      { id: "b", from: "users", to: "bucket" },
      { id: "c", from: "users", to: "bucket", action: "fly" },
    ]);
    expect(report.intents.map((intent) => intent.verdict)).toEqual([
      "undecidable",
      "undecidable",
      "undecidable",
    ]);
    expect(report.intents.map((intent) => intent.checks[0]?.evidence[0]?.code)).toEqual([
      "COMPONENT_MISSING",
      "PURPOSE_MISSING",
      "ACTION_UNDEFINED",
    ]);
    expect(intentFindings(report)).toEqual([]);
  });

  it("explains a pass with the matching rule", () => {
    const report = connectionReport(serverless, [
      { id: "x", from: "fn", to: "table", action: "write" },
    ]);
    expect(report.intents[0]?.checks).toEqual([
      {
        check: "compatibility",
        verdict: "pass",
        evidence: [
          {
            code: "ACCEPTED",
            params: { fromType: "aws.lambda", toType: "aws.dynamodb", purpose: "write", rule: 0 },
            message: "aws.dynamodb accepts write from aws.lambda (accepts rule 0).",
          },
        ],
      },
    ]);
    expect(report.summary).toEqual({ pass: 1, fail: 0, undecidable: 0 });
  });
});
