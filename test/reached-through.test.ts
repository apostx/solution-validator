import { describe, expect, it } from "vitest";
import {
  type AvailabilityReport,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

// A Regional EFS file system is reached through its mount targets (#142).
function solution(placement: string[] | undefined, regional = true) {
  return {
    schemaVersion: 1,
    packs: ["core", "aws"],
    components: [
      { id: "vpc", type: "aws.vpc" },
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
      {
        id: "files",
        type: "aws.efs",
        roles: ["file-store"],
        ...(placement ? { placement } : {}),
        properties: { regional },
      },
    ],
    intents: [],
  };
}

const task = {
  schemaVersion: 1,
  id: "efs-mount-targets",
  title: "Shared files survive a zone failure",
  packs: ["core", "aws"],
  roles: [{ id: "file-store", label: "File store" }],
  requirements: [{ id: "ha-files", type: "redundant", select: { role: "file-store" } }],
};

function check(input: object) {
  const parsed = parseSolution(input, officialRegistry);
  const parsedTask = parseTask(task, officialRegistry);
  if (!parsed.ok || !parsedTask.ok) throw new Error("invalid input");
  const result = analyze(parsed.model, {});
  const report = result.analyses.find((r) => r.id === "availability") as AvailabilityReport;
  const fact = report.components.find((item) => item.component === "files");
  if (!fact) throw new Error("no fact");
  const requirement = checkRequirements(parsed.model, result, parsedTask.task).requirements[0];
  return { fact, requirement };
}

describe("managed services reached through their placement", () => {
  it("fails a Regional file system with mount targets in one zone", () => {
    const { fact, requirement } = check(solution(["subnet-a"]));
    expect(fact.availability).toBe("single");
    expect(fact.domains).toEqual(["eu-west-1a"]);
    expect(fact.evidence.map((item) => item.code)).toContain("REACHED_IN_ONE_DOMAIN");
    expect(requirement?.verdict).toBe("fail");
    expect(requirement?.evidence.map((item) => item.message)).toContain(
      "Clients reach files only in eu-west-1a, though it keeps its data in more.",
    );
  });

  it("passes with mount targets in two zones", () => {
    const { fact, requirement } = check(solution(["subnet-a", "subnet-b"]));
    expect(fact.availability).toBe("managed");
    expect(fact.evidence.map((item) => item.message)).toContain(
      "Clients reach files in: eu-west-1a, eu-west-1b.",
    );
    expect(requirement?.verdict).toBe("pass");
  });

  it("cannot decide a file system without mount targets", () => {
    const { fact, requirement } = check(solution(undefined));
    expect(fact.availability).toBe("undecidable");
    expect(fact.evidence.map((item) => item.code)).toEqual(["MANAGED_SERVICE", "NOT_PLACED"]);
    expect(requirement?.verdict).toBe("undecidable");
  });

  it("keeps a One Zone file system single", () => {
    const { fact, requirement } = check(solution(["subnet-a", "subnet-b"], false));
    expect(fact.availability).toBe("single");
    expect(requirement?.verdict).toBe("fail");
  });
});
