import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// Q42: alternatives in tasks.
const solution = {
  schemaVersion: 1,
  packs: ["core", "aws"],
  components: [
    { id: "orders", type: "aws.dynamodb", properties: { region: "eu-west-1" } },
    { id: "fn", type: "aws.lambda", properties: { permissions: [] } },
  ],
  intents: [],
};

function task(requirements: unknown[]) {
  return { schemaVersion: 1, id: "t", packs: ["core", "aws"], requirements };
}

function run(requirements: unknown[]) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const parsedTask = parseTask(task(requirements), officialRegistry);
  if (!parsedTask.ok) throw new Error(JSON.stringify(parsedTask.findings));
  return checkRequirements(parsed.model, analyze(parsed.model), parsedTask.task);
}

const storeSurvivesZoneLoss = {
  id: "r1",
  type: "any-of",
  description: "The orders store survives the loss of a zone.",
  requirements: [
    { id: "r1-rds", type: "redundant", select: { type: "aws.rds" } },
    { id: "r1-dynamodb", type: "redundant", select: { type: "aws.dynamodb" } },
  ],
};

describe("any-of requirement groups (Q42)", () => {
  it("passes when one alternative passes", () => {
    const result = run([storeSurvivesZoneLoss]);
    const [group] = result.requirements;
    expect(group?.verdict).toBe("pass");
    expect(group?.evidence.map((item) => item.message)).toEqual([
      "r1 is met by r1-dynamodb.",
      "orders survives the loss of a failure domain (managed).",
    ]);
    expect(group?.members?.map((member) => `${member.requirement}:${member.verdict}`)).toEqual([
      "r1-rds:fail",
      "r1-dynamodb:pass",
    ]);
    // Only the group counts; a failing alternative is no failure of the task.
    expect(result.verdict).toBe("pass");
    expect(result.summary).toEqual({ pass: 1, fail: 0, undecidable: 0 });
    expect(result.findings).toEqual([]);
  });

  it("fails when every alternative fails", () => {
    const result = run([
      {
        id: "r1",
        type: "any-of",
        requirements: [
          { id: "r1-rds", type: "uses", select: { type: "aws.rds" } },
          { id: "r1-region", type: "redundant", select: { type: "aws.dynamodb" }, level: "region" },
        ],
      },
    ]);
    const [group] = result.requirements;
    expect(group?.verdict).toBe("fail");
    expect(group?.evidence[0]?.message).toBe("No alternative of r1 is met: r1-rds, r1-region.");
    expect(result.findings.map((finding) => finding.code)).toEqual(["REQUIREMENT_FAILED"]);
    expect(result.findings[0]?.subjects).toEqual(["r1"]);
  });

  it("is undecidable when no alternative passes and one cannot be decided", () => {
    const [group] = run([
      {
        id: "r1",
        type: "any-of",
        requirements: [
          { id: "r1-rds", type: "uses", select: { type: "aws.rds" } },
          {
            id: "r1-logged",
            type: "configured",
            select: { type: "aws.lambda" },
            controls: ["access-logging"],
          },
        ],
      },
    ]).requirements;
    expect(group?.verdict).toBe("undecidable");
    expect(group?.evidence[0]?.message).toBe(
      "No alternative of r1 is met for certain; r1-logged cannot be decided.",
    );
  });

  it("keeps the alternatives' own details", () => {
    const [group] = run([storeSurvivesZoneLoss]).requirements;
    expect(group?.members?.[1]?.items?.map((item) => item.component)).toEqual(["orders"]);
    expect(group?.members?.[0]?.items).toEqual([]);
  });

  it("validates the alternatives like other requirements", () => {
    const result = parseTask(
      task([
        {
          id: "r1",
          type: "any-of",
          requirements: [
            { id: "r1", type: "uses", select: { type: "aws.rds" } },
            { id: "r1-b", type: "uses", select: { role: "store" } },
          ],
        },
      ]),
      officialRegistry,
    );
    expect(result.ok).toBe(false);
    expect(result.findings.map((finding) => [finding.code, finding.params])).toEqual([
      ["TASK_ID_DUPLICATE", { id: "r1" }],
      ["TASK_ROLE_UNKNOWN", { path: "/requirements/0/requirements/1/select/role", role: "store" }],
    ]);
  });

  it("rejects nested groups and groups of one", () => {
    const nested = parseTask(
      task([
        {
          id: "r1",
          type: "any-of",
          requirements: [storeSurvivesZoneLoss, { id: "r2", type: "uses", select: {} }],
        },
      ]),
      officialRegistry,
    );
    expect(nested.ok).toBe(false);
    const single = parseTask(
      task([
        {
          id: "r1",
          type: "any-of",
          requirements: [{ id: "r2", type: "uses", select: {} }],
        },
      ]),
      officialRegistry,
    );
    expect(single.ok).toBe(false);
    expect(single.findings.map((finding) => finding.code)).toContain("SCHEMA_CONSTRAINT");
  });
});
