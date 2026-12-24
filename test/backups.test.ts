import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AssumptionPolicy } from "../src/index";
import { analyze, checkRequirements, listFindings, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  packs: string[];
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: unknown[];
}

const load = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/solutions/${name}.json`, import.meta.url), "utf8"));
const fixture = () => load("valid-backups");

const properties = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
};

function check(
  solution: Fixture,
  requirement: Record<string, unknown>,
  assumptions: AssumptionPolicy = "strict",
) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: solution.packs,
      roles: [{ id: "database" }],
      requirements: [{ id: "r", type: "recoverable", ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = checkRequirements(parsed.model, analyze(parsed.model, { assumptions }), task.task);
  const outcome = result.requirements[0];
  if (!outcome) throw new Error("no result");
  return { verdict: outcome.verdict, messages: outcome.evidence.map((item) => item.message) };
}

describe("recoverable (#38)", () => {
  it("restores from a component's own backups or from a plan that covers it", () => {
    expect(check(fixture(), { select: { category: "data-store" } })).toEqual({
      verdict: "fail",
      messages: [
        "db keeps backups of db as required.",
        "logs keeps no backups of logs.",
        "orders keeps backups of orders as required.",
        "sessions keeps no backups of sessions.",
        "shared keeps backups of shared as required.",
        "nightly keeps backups of uploads as required.",
      ],
    });
  });

  it("asks for point-in-time recovery", () => {
    expect(check(fixture(), { select: { role: "database" }, pointInTime: true }).verdict).toBe(
      "pass",
    );
    expect(check(fixture(), { select: { type: "aws.efs" }, pointInTime: true }).messages).toEqual([
      "shared keeps backups of shared without point-in-time recovery.",
    ]);
    const solution = fixture();
    properties(solution, "nightly").continuous = true;
    expect(check(solution, { select: { type: "aws.s3" }, pointInTime: true }).messages).toEqual([
      "logs keeps no backups of logs.",
      "nightly keeps backups of uploads as required.",
    ]);
  });

  it("asks for a minimum retention", () => {
    // The database keeps its own backups 7 days, and the plan 90.
    expect(check(fixture(), { select: { role: "database" }, retentionDays: 30 }).messages).toEqual([
      "nightly keeps backups of db as required.",
    ]);
    const solution = fixture();
    properties(solution, "nightly").resources = ["uploads"];
    expect(check(solution, { select: { role: "database" }, retentionDays: 30 })).toEqual({
      verdict: "fail",
      messages: ["db keeps backups of db for 7 days, fewer than 30."],
    });
    properties(solution, "db").backupRetentionDays = 0;
    expect(check(solution, { select: { role: "database" } }).messages).toEqual([
      "db keeps no backups of db.",
    ]);
  });

  it("asks for copies outside the component's regions", () => {
    expect(check(fixture(), { select: { role: "database" }, otherRegion: true }).verdict).toBe(
      "pass",
    );
    expect(check(fixture(), { select: { type: "aws.efs" }, otherRegion: true })).toEqual({
      verdict: "fail",
      messages: ["shared keeps no copy of the backups of shared outside its regions."],
    });
    const solution = fixture();
    properties(solution, "nightly").copyToRegions = ["eu-central-1"];
    expect(check(solution, { select: { role: "database" }, otherRegion: true }).messages).toEqual([
      "db keeps no copy of the backups of db outside its regions.",
      "nightly keeps no copy of the backups of db outside its regions.",
    ]);
    delete properties(solution, "vpc").region;
    expect(check(solution, { select: { role: "database" }, otherRegion: true })).toEqual({
      verdict: "undecidable",
      messages: [
        "db keeps no copy of the backups of db outside its regions.",
        "Whether nightly keeps backups of db outside its regions is not known.",
      ],
    });
  });

  it("reads unset settings under the assumption policy", () => {
    const solution = fixture();
    delete properties(solution, "orders").pointInTimeRecovery;
    expect(check(solution, { select: { type: "aws.dynamodb" } })).toEqual({
      verdict: "fail",
      messages: [
        "orders does not set pointInTimeRecovery.",
        "sessions keeps no backups of sessions.",
      ],
    });
    expect(check(solution, { select: { type: "aws.dynamodb" } }, "pack-defaults").messages).toEqual(
      [
        "orders does not set pointInTimeRecovery; the pack default false is assumed.",
        "orders keeps no backups of orders.",
        "sessions keeps no backups of sessions.",
      ],
    );
    // A plan's retention has no default.
    delete properties(solution, "nightly").retentionDays;
    expect(check(solution, { select: { type: "aws.s3" } }, "pack-defaults").messages).toEqual([
      "logs keeps no backups of logs.",
      "uploads keeps no backups of uploads.",
      "nightly does not set retentionDays.",
    ]);
  });

  it("does not guess for types that do not model backups", () => {
    expect(check(fixture(), { select: { type: "aws.lambda" } })).toEqual({
      verdict: "undecidable",
      messages: ["aws.lambda does not model backups, and no backup plan covers worker."],
    });
  });

  it("reports a plan that covers something that cannot be backed up", () => {
    const solution = fixture();
    properties(solution, "nightly").resources = ["db", "worker"];
    const parsed = parseSolution(solution, officialRegistry);
    if (!parsed.ok) throw new Error("solution");
    const findings = listFindings(analyze(parsed.model)).filter(
      (finding) => finding.code === "NETWORK_REFERENCE_INVALID",
    );
    expect(findings.map((finding) => finding.message)).toEqual([
      "/components/16/properties/resources/1 must refer to a component that can be backed up; worker does not qualify.",
    ]);
  });

  it("uses Cosmos DB continuous backups", () => {
    const solution = load("valid-azure-serverless");
    expect(check(solution, { select: { type: "azure.cosmos-db" }, pointInTime: true })).toEqual({
      verdict: "undecidable",
      messages: ["orders-db does not set continuousBackup."],
    });
    properties(solution, "orders-db").continuousBackup = false;
    expect(check(solution, { select: { type: "azure.cosmos-db" }, pointInTime: true })).toEqual({
      verdict: "fail",
      messages: ["orders-db keeps backups of orders-db without point-in-time recovery."],
    });
    properties(solution, "orders-db").continuousBackup = true;
    expect(
      check(solution, { select: { type: "azure.cosmos-db" }, pointInTime: true }).verdict,
    ).toBe("pass");
    expect(check(solution, { select: { type: "azure.cosmos-db" }, retentionDays: 7 })).toEqual({
      verdict: "undecidable",
      messages: ["How long orders-db keeps backups of orders-db is not modeled."],
    });
  });
});
