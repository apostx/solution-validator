import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AccessReport,
  type AvailabilityReport,
  analyze,
  checkRequirements,
  exportTerraform,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

const fixture = () =>
  JSON.parse(
    readFileSync(new URL("./fixtures/solutions/valid-containers.json", import.meta.url), "utf8"),
  );

function run(solution: unknown) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const result = analyze(parsed.model);
  const access = result.analyses.find((r) => r.id === "access") as AccessReport;
  const availability = result.analyses.find((r) => r.id === "availability") as AvailabilityReport;
  return { model: parsed.model, result, access, availability };
}

const component = (solution: { components: { id: string }[] }, id: string) =>
  solution.components.find((candidate) => candidate.id === id) as unknown as {
    properties: Record<string, unknown>;
  };

describe("containers, caches and file storage", () => {
  it("checks ECS, ElastiCache, DAX and EFS like the other placed types", () => {
    const { access } = run(fixture());
    expect(Object.fromEntries(access.intents.map((v) => [v.intent, v.verdict]))).toEqual({
      "alb-web": "pass",
      "cache-orders": "pass",
      "users-alb": "pass",
      "web-cache": "pass",
      "web-orders": "fail",
      "web-sessions": "pass",
      "web-uploads": "pass",
    });
  });

  it("requires reads to go through DAX", () => {
    const { model, result } = run(fixture());
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        provided: [{ id: "users", type: "core.internet" }],
        requirements: [
          {
            id: "cached",
            type: "reachable",
            from: { id: "users" },
            to: { type: "aws.dynamodb" },
            action: "read",
            via: [{ type: "aws.dax" }],
          },
          { id: "serverless", type: "uses", select: { type: "aws.ec2" }, max: 0 },
        ],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    expect(checkRequirements(model, result, task.task).verdict).toBe("pass");
  });

  it("follows the Multi-AZ and One Zone settings", () => {
    const solution = fixture();
    expect(run(solution).availability.findings).toEqual([]);
    component(solution, "sessions").properties.multiAz = false;
    component(solution, "uploads").properties.regional = false;
    const facts = Object.fromEntries(
      run(solution).availability.components.map((fact) => [fact.component, fact.availability]),
    );
    expect([facts.sessions, facts.uploads]).toEqual(["single", "single"]);
  });

  it("exports EKS clusters with their subnets", () => {
    const solution = fixture();
    solution.components.push({
      id: "jobs",
      type: "aws.eks-cluster",
      placement: ["private-a", "private-b"],
      properties: { endpoint: "private" },
    });
    const { model } = run(solution);
    const eks = exportTerraform(model).resources.find((r) => r.type === "aws_eks_cluster");
    expect(eks?.blocks).toEqual([
      {
        name: "vpc_config",
        arguments: {
          subnet_ids: [{ ref: "aws_subnet.private-a.id" }, { ref: "aws_subnet.private-b.id" }],
        },
      },
    ]);
  });
});
