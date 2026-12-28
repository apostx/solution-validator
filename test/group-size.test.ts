import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  type AvailabilityReport,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

// #130: a group with one instance runs in one failure domain at a time, and an empty one runs
// nowhere, wherever it is placed.
function run(
  type: string,
  properties: Record<string, unknown>,
  zones: string[] = ["a", "b"],
  assumptions: AssumptionPolicy = "pack-defaults",
) {
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "aws"],
      components: [
        { id: "vpc", type: "aws.vpc" },
        {
          id: "a",
          type: "aws.subnet",
          placement: ["vpc"],
          properties: { availabilityZone: "eu-west-1a" },
        },
        {
          id: "b",
          type: "aws.subnet",
          placement: ["vpc"],
          properties: { availabilityZone: "eu-west-1b" },
        },
        { id: "app", type, roles: ["app"], placement: zones, properties },
      ],
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "group-size",
      packs: ["core", "aws"],
      roles: [{ id: "app" }],
      requirements: [{ id: "ha", type: "redundant", select: { role: "app" } }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions });
  const report = result.analyses.find((r) => r.id === "availability") as AvailabilityReport;
  const fact = report.components.find((item) => item.component === "app");
  const requirement = checkRequirements(parsed.model, result, task.task).requirements[0];
  return {
    availability: fact?.availability,
    domains: fact?.domains,
    codes: fact?.evidence.map((item) => item.code),
    verdict: requirement?.verdict,
    messages: requirement?.evidence.map((item) => item.message),
  };
}

describe("group size in the availability analysis (#130)", () => {
  it.each([
    ["aws.ecs-service", "desiredCount"],
    ["aws.autoscaling-group", "desiredCapacity"],
    ["aws.eks-cluster", "nodes"],
  ])("counts %s with %s 2 in two zones as redundant", (type, size) => {
    expect(run(type, { [size]: 2 })).toMatchObject({
      availability: "redundant",
      domains: ["eu-west-1a", "eu-west-1b"],
      verdict: "pass",
    });
  });

  it("counts a group with one instance as single, in a zone that is not known", () => {
    const result = run("aws.ecs-service", { desiredCount: 1 });
    expect(result).toMatchObject({ availability: "single", domains: [], verdict: "fail" });
    expect(result.messages).toEqual([
      "app runs in a single failure domain.",
      "app runs one instance, in one of: eu-west-1a, eu-west-1b.",
    ]);
    expect(run("aws.autoscaling-group", { desiredCapacity: 1 })).toMatchObject({
      availability: "single",
      verdict: "fail",
    });
  });

  it("counts an empty group as single", () => {
    const result = run("aws.ecs-service", { desiredCount: 0 });
    expect(result).toMatchObject({ availability: "single", domains: [], verdict: "fail" });
    expect(result.codes).toEqual(["GROUP_EMPTY"]);
    expect(result.messages).toContain("app runs no instances.");
  });

  it("leaves a group in one zone as it was", () => {
    expect(run("aws.ecs-service", { desiredCount: 1 }, ["a"])).toMatchObject({
      availability: "single",
      domains: ["eu-west-1a"],
      codes: ["FAILURE_DOMAINS"],
    });
  });

  it("uses the pack default, and is undecidable under strict when the size is unset", () => {
    expect(run("aws.ecs-service", {})).toMatchObject({ availability: "redundant" });
    expect(run("aws.ecs-service", {}, ["a", "b"], "strict")).toMatchObject({
      availability: "undecidable",
      codes: ["PROPERTY_UNSET"],
      verdict: "undecidable",
    });
  });
});
