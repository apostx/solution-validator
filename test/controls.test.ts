import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  analyze,
  checkRequirements,
  exportTerraform,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Properties = Record<string, unknown>;

function solution(overrides: Record<string, Properties> = {}) {
  const components = [
    { id: "users", type: "core.internet" },
    { id: "api", type: "aws.api-gateway", properties: { endpoint: "public", routes: [] } },
    { id: "fn", type: "aws.lambda", properties: { permissions: [] } },
    { id: "orders", type: "aws.dynamodb", properties: {} },
    { id: "uploads", type: "aws.s3", properties: { requireTls: true, versioning: true } },
    { id: "db", type: "aws.rds", properties: { endpoint: "private", engine: "postgresql" } },
    { id: "worker", type: "aws.ec2", properties: { endpoint: "private", permissions: [] } },
    { id: "blobs", type: "azure.blob-storage", properties: {} },
    { id: "cosmos", type: "azure.cosmos-db", properties: {} },
  ].map((component) => ({
    ...component,
    ...(component.properties
      ? { properties: { ...component.properties, ...overrides[component.id] } }
      : {}),
  }));
  return { schemaVersion: 1, packs: ["core", "aws", "azure"], components, intents: [] };
}

function configured(
  select: Record<string, string>,
  controls: string[],
  input = solution(),
  assumptions: AssumptionPolicy = "strict",
) {
  const parsed = parseSolution(input, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws", "azure"],
      requirements: [{ id: "r", type: "configured", select, controls }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const outcome = checkRequirements(parsed.model, analyze(parsed.model, { assumptions }), task.task)
    .requirements[0];
  if (!outcome) throw new Error("no result");
  return { verdict: outcome.verdict, messages: outcome.evidence.map((item) => item.message) };
}

describe("configuration controls (#36)", () => {
  it("passes when every selected component has every control on", () => {
    expect(configured({ type: "aws.s3" }, ["encryption-in-transit", "versioning"])).toEqual({
      verdict: "pass",
      messages: ["uploads has encryption-in-transit on.", "uploads has versioning on."],
    });
  });

  it("fails when a control is off", () => {
    const input = solution({ uploads: { versioning: false } });
    expect(configured({ type: "aws.s3" }, ["versioning"], input)).toEqual({
      verdict: "fail",
      messages: ["uploads has versioning off."],
    });
  });

  it("is undecidable when a type does not model the control", () => {
    expect(configured({ type: "aws.ec2" }, ["versioning"])).toEqual({
      verdict: "undecidable",
      messages: ["aws.ec2 does not model versioning, so whether worker has it is not known."],
    });
  });

  it("reads unset settings under the assumption policy", () => {
    expect(configured({ type: "aws.s3" }, ["access-logging"])).toEqual({
      verdict: "undecidable",
      messages: ["uploads does not set accessLogging."],
    });
    const defaults = configured(
      { type: "aws.s3" },
      ["access-logging"],
      solution(),
      "pack-defaults",
    );
    expect(defaults.verdict).toBe("fail");
    expect(defaults.messages).toContain("uploads has access-logging off.");
    // TLS-only on RDS depends on the engine version, so it has no default.
    expect(
      configured({ type: "aws.rds" }, ["encryption-in-transit"], solution(), "pack-defaults"),
    ).toMatchObject({ verdict: "undecidable" });
  });

  it("knows services that accept only TLS", () => {
    for (const type of ["aws.dynamodb", "aws.lambda", "aws.api-gateway", "azure.cosmos-db"]) {
      expect({ type, ...configured({ type }, ["encryption-in-transit"]) }).toMatchObject({
        type,
        verdict: "pass",
      });
    }
  });

  it("selects data stores across providers", () => {
    const input = solution({
      orders: { deletionProtection: true },
      db: { requireTls: true },
      blobs: { secureTransfer: true },
    });
    expect(configured({ category: "data-store" }, ["encryption-in-transit"], input)).toEqual({
      verdict: "pass",
      messages: [
        "blobs has encryption-in-transit on.",
        "cosmos has encryption-in-transit on.",
        "db has encryption-in-transit on.",
        "orders has encryption-in-transit on.",
        "uploads has encryption-in-transit on.",
      ],
    });
  });

  it("fails when nothing matches", () => {
    expect(configured({ type: "aws.sqs" }, ["encryption-in-transit"]).verdict).toBe("fail");
  });

  it("rejects unknown controls in tasks", () => {
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core"],
        requirements: [{ id: "r", type: "configured", select: {}, controls: ["shiny"] }],
      },
      officialRegistry,
    );
    expect(task.ok).toBe(false);
    expect(task.findings.map((finding) => finding.code)).toEqual(["TASK_REFERENCE_UNKNOWN"]);
  });

  describe("web application firewalls, dead-letter queues and rotation (Q49)", () => {
    function more(overrides: Record<string, Properties> = {}) {
      const components = [
        {
          id: "api",
          type: "aws.api-gateway",
          properties: { endpoint: "public", routes: [], webAcl: true },
        },
        { id: "alb", type: "aws.alb", properties: { scheme: "public", targets: [] } },
        { id: "jobs", type: "aws.sqs", properties: { deadLetterQueue: true } },
        { id: "fn", type: "aws.lambda", properties: { permissions: [] } },
        { id: "key", type: "aws.kms-key", properties: { rotation: true } },
        { id: "password", type: "aws.secret", properties: { rotation: false } },
        { id: "appgw", type: "azure.application-gateway", properties: { waf: true } },
        { id: "bus", type: "azure.service-bus-queue", properties: {} },
        { id: "vault-key", type: "azure.key-vault-key", properties: {} },
      ].map((component) => ({
        ...component,
        properties: { ...component.properties, ...overrides[component.id] },
      }));
      return { schemaVersion: 1, packs: ["core", "aws", "azure"], components, intents: [] };
    }

    it("checks web application firewalls on entry points", () => {
      expect(configured({ type: "aws.api-gateway" }, ["web-application-firewall"], more())).toEqual(
        {
          verdict: "pass",
          messages: ["api has web-application-firewall on."],
        },
      );
      expect(
        configured({ type: "aws.alb" }, ["web-application-firewall"], more()).messages,
      ).toEqual(["alb does not set webAcl."]);
      expect(
        configured({ type: "aws.alb" }, ["web-application-firewall"], more(), "pack-defaults")
          .verdict,
      ).toBe("fail");
      expect(
        configured({ type: "azure.application-gateway" }, ["web-application-firewall"], more())
          .verdict,
      ).toBe("pass");
    });

    it("checks dead-letter queues", () => {
      expect(configured({ type: "aws.sqs" }, ["dead-letter-queue"], more()).verdict).toBe("pass");
      expect(
        configured({ type: "aws.lambda" }, ["dead-letter-queue"], more(), "pack-defaults").verdict,
      ).toBe("fail");
      // A Service Bus queue always has a dead-letter subqueue.
      expect(
        configured({ type: "azure.service-bus-queue" }, ["dead-letter-queue"], more()),
      ).toEqual({
        verdict: "pass",
        messages: ["bus has dead-letter-queue on."],
      });
    });

    it("checks the rotation of keys and secrets (#100)", () => {
      expect(configured({ category: "security" }, ["rotation"], more(), "pack-defaults")).toEqual({
        verdict: "fail",
        messages: [
          "key has rotation on.",
          "password has rotation off.",
          "vault-key does not set rotation; the pack default false is assumed.",
          "vault-key has rotation off.",
        ],
      });
      expect(
        configured({ type: "aws.secret" }, ["rotation"], more({ password: { rotation: true } }))
          .verdict,
      ).toBe("pass");
    });
  });

  it("exports deletion protection to Terraform", () => {
    const parsed = parseSolution(
      solution({ orders: { deletionProtection: true } }),
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    expect(exportTerraform(parsed.model).hcl).toContain("deletion_protection_enabled = true");
  });
});
