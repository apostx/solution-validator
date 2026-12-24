import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  packs: string[];
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
}

const load = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/solutions/${name}.json`, import.meta.url), "utf8"));

function failover(solution: Fixture, type: string) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: solution.packs,
      requirements: [{ id: "r", type: "failover", select: { type } }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const outcome = checkRequirements(parsed.model, analyze(parsed.model), task.task).requirements[0];
  if (!outcome) throw new Error("no result");
  return { verdict: outcome.verdict, messages: outcome.evidence.map((item) => item.message) };
}

/** Adds a second target to a load balancer: a copy of its first one. */
function withSecondTarget(solution: Fixture, id: string, field: string, copy: string) {
  const balancer = solution.components.find((component) => component.id === id);
  const first = solution.components.find((component) => component.id === copy);
  if (!balancer?.properties || !first) throw new Error(id);
  solution.components.push({ ...first, id: `${copy}-2` });
  const routes = balancer.properties[field === "backend" ? "backends" : "targets"] as object[];
  routes.push({ path: "/*", [field]: `${copy}-2` });
  return solution;
}

describe("load balancers check the health of their targets", () => {
  it("stops an Application Load Balancer from sending traffic to a failed target", () => {
    const solution = withSecondTarget(load("valid-web-tier"), "alb", "target", "app");
    expect(failover(solution, "aws.alb")).toEqual({
      verdict: "pass",
      messages: [
        "If app fails, alb sends traffic to app-2.",
        "If app-2 fails, alb sends traffic to app.",
      ],
    });
  });

  it("stops an Application Gateway from sending traffic to a failed backend", () => {
    const solution = withSecondTarget(load("valid-azure-network"), "appgw", "backend", "web");
    expect(failover(solution, "azure.application-gateway")).toEqual({
      verdict: "pass",
      messages: [
        "If web fails, appgw sends traffic to web-2.",
        "If web-2 fails, appgw sends traffic to web.",
      ],
    });
  });

  it("still needs a second target", () => {
    expect(failover(load("valid-web-tier"), "aws.alb")).toEqual({
      verdict: "fail",
      messages: ["If app fails, alb has no target left."],
    });
  });
});
