import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// #79: when a component does not survive on its own, the requirement says why.
const solution = {
  schemaVersion: 1,
  packs: ["aws"],
  components: [
    { id: "vpc", type: "aws.vpc", properties: { region: "eu-west-1" } },
    {
      id: "subnet-a",
      type: "aws.subnet",
      placement: ["vpc"],
      properties: { availabilityZone: "eu-west-1a" },
    },
    {
      id: "subnet-b",
      type: "aws.subnet",
      placement: ["vpc"],
      properties: { availabilityZone: "eu-west-1b" },
    },
    { id: "db", type: "aws.rds", placement: ["subnet-a", "subnet-b"] },
    { id: "app", type: "aws.autoscaling-group" },
  ],
};

function check(requirement: Record<string, unknown>) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    { schemaVersion: 1, id: "ha", packs: ["aws"], requirements: [{ id: "r", ...requirement }] },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
  const result = checkRequirements(parsed.model, analysis, task.task).requirements[0];
  if (!result) throw new Error("no result");
  return { verdict: result.verdict, codes: result.evidence.map((item) => item.code) };
}

describe("redundancy reasons (#79)", () => {
  it("says that a database in two zones runs one instance without Multi-AZ", () => {
    expect(check({ type: "redundant", select: { type: "aws.rds" } })).toEqual({
      verdict: "fail",
      codes: ["NOT_REDUNDANT", "PROPERTY_ASSUMED", "SINGLE_INSTANCE", "FAILURE_DOMAINS"],
    });
  });

  it("says that an unplaced group has unknown failure domains", () => {
    expect(check({ type: "redundant", select: { type: "aws.autoscaling-group" } })).toEqual({
      verdict: "undecidable",
      codes: ["REDUNDANCY_UNKNOWN", "NOT_PLACED"],
    });
  });

  it("gives the reasons of every component when they do not survive together", () => {
    const result = check({
      type: "redundant",
      select: { category: "data-store" },
      together: true,
    });
    expect(result.verdict).toBe("fail");
    expect(result.codes[0]).toBe("NOT_REDUNDANT_TOGETHER");
    expect(result.codes).toContain("SINGLE_INSTANCE");
  });

  it("gives the reasons at the region level", () => {
    const result = check({ type: "redundant", select: { type: "aws.rds" }, level: "region" });
    expect(result.verdict).toBe("fail");
    expect(result.codes[0]).toBe("NOT_REGION_REDUNDANT");
    expect(result.codes.length).toBeGreaterThan(1);
  });

  it("keeps passing components to one line", () => {
    const parsed = parseSolution(
      {
        ...solution,
        components: solution.components.map((component) =>
          component.id === "db" ? { ...component, properties: { multiAz: true } } : component,
        ),
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "ha",
        packs: ["aws"],
        requirements: [{ id: "r", type: "redundant", select: { type: "aws.rds" } }],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    const result = checkRequirements(parsed.model, analyze(parsed.model), task.task)
      .requirements[0];
    expect(result?.verdict).toBe("pass");
    expect(result?.evidence.map((item) => item.code)).toEqual(["REDUNDANT"]);
  });
});
