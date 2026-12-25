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

  it("exports deletion protection to Terraform", () => {
    const parsed = parseSolution(
      solution({ orders: { deletionProtection: true } }),
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    expect(exportTerraform(parsed.model).hcl).toContain("deletion_protection_enabled = true");
  });
});
