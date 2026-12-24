import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// A public subnet with an internet route, a target in it, and an optional security group.
function solution(target: Record<string, unknown>, ports?: string[]) {
  const id = target.id as string;
  return {
    schemaVersion: 1,
    packs: ["core", "aws"],
    components: [
      { id: "users", type: "core.internet" },
      { id: "vpc", type: "aws.vpc" },
      { id: "public", type: "aws.subnet", placement: ["vpc"] },
      { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
      {
        id: "rt",
        type: "aws.route-table",
        properties: {
          routes: [{ destination: "internet", gateway: "igw" }],
          associations: ["public"],
        },
      },
      { placement: ["public"], ...target },
      ...(ports
        ? [
            {
              id: "sg",
              type: "aws.security-group",
              properties: {
                rules: [{ direction: "inbound", peer: "internet", ports }],
                attachedTo: [id],
              },
            },
          ]
        : []),
    ],
    intents: [],
  };
}

const db = { id: "db", type: "aws.rds", properties: { endpoint: "public", engine: "postgresql" } };
const web = { id: "web", type: "aws.ec2", properties: { endpoint: "public" } };

function notReachable(input: unknown, to: string, port?: string) {
  const parsed = parseSolution(input, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      provided: [{ id: "users", type: "core.internet" }],
      requirements: [
        {
          id: "private",
          type: "not-reachable",
          from: { id: "users" },
          to: { type: to },
          ...(port ? { port } : {}),
        },
      ],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
  const outcome = checkRequirements(parsed.model, analysis, task.task).requirements[0];
  if (!outcome) throw new Error("no result");
  return { verdict: outcome.verdict, messages: outcome.evidence.map((item) => item.message) };
}

describe("not-reachable on each port (#64)", () => {
  it("fails when a filter opens one of the endpoint's ports", () => {
    expect(notReachable(solution(db, ["postgresql"]), "aws.rds")).toEqual({
      verdict: "fail",
      messages: ["db is directly accessible from users (port postgresql)."],
    });
    expect(notReachable(solution(db, ["postgresql", "mysql"]), "aws.rds").messages).toEqual([
      "db is directly accessible from users (ports postgresql, mysql).",
    ]);
  });

  it("tries every port when the endpoint lists none", () => {
    expect(notReachable(solution(web, ["https"]), "aws.ec2")).toEqual({
      verdict: "fail",
      messages: ["web is directly accessible from users (port https)."],
    });
  });

  it("passes when the filter opens no port to the source", () => {
    expect(notReachable(solution(db, ["https"]), "aws.rds").verdict).toBe("pass");
  });

  it("checks only the port a task names", () => {
    expect(notReachable(solution(web, ["https"]), "aws.ec2", "ssh").verdict).toBe("pass");
    expect(notReachable(solution(web, ["https"]), "aws.ec2", "https").verdict).toBe("fail");
  });
});
