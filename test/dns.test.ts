import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AssumptionPolicy } from "../src/index";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: unknown[];
}

const fixture = (): Fixture =>
  JSON.parse(readFileSync(new URL("./fixtures/solutions/valid-dns.json", import.meta.url), "utf8"));

const properties = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
};

const targetsOf = (solution: Fixture, id: string) =>
  properties(solution, id).targets as { target: string; healthCheck?: boolean }[];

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
      packs: ["core", "aws"],
      roles: ["shop", "www", "api", "web", "entry"].map((id) => ({ id })),
      requirements: [{ id: "r", ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = checkRequirements(parsed.model, analyze(parsed.model, { assumptions }), task.task);
  const outcome = result.requirements[0];
  if (!outcome) throw new Error("no result");
  return outcome;
}

const failover = (role: string, level?: string) => ({
  type: "failover",
  select: { role },
  ...(level ? { level } : {}),
});
const messages = (outcome: { evidence: { message: string }[] }) =>
  outcome.evidence.map((item) => item.message);

describe("DNS failover (#34)", () => {
  it("sends traffic to the healthy region", () => {
    const outcome = check(fixture(), failover("shop", "region"));
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "dns-app survives the loss of a region (global).",
      "If eu-central-1 fails, dns-app sends traffic to alb-us.",
      "If us-east-1 fails, dns-app sends traffic to alb-eu.",
    ]);
    expect(check(fixture(), failover("shop")).verdict).toBe("pass");
  });

  it("keeps sending traffic to a target whose health it does not check", () => {
    const solution = fixture();
    delete targetsOf(solution, "dns-app")[1]?.healthCheck;
    const outcome = check(solution, failover("shop", "region"));
    expect(outcome.verdict).toBe("fail");
    expect(messages(outcome)).toContain(
      "If us-east-1 fails, dns-app still sends traffic to alb-us, whose health it does not check.",
    );
  });

  it("fails over to a static site in order", () => {
    const outcome = check(fixture(), failover("www"));
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "If alb-eu fails, dns-www sends traffic to site-cdn.",
      "If site-cdn fails, dns-www sends traffic to alb-eu.",
    ]);
    expect(check(fixture(), failover("www", "region")).verdict).toBe("pass");
    // Without failover routing, the unchecked site keeps getting traffic.
    const solution = fixture();
    properties(solution, "dns-www").failover = false;
    expect(messages(check(solution, failover("www")))).toContain(
      "If site-cdn fails, dns-www still sends traffic to site-cdn, whose health it does not check.",
    );
  });

  it("needs a second target", () => {
    const outcome = check(fixture(), failover("api"));
    expect(outcome.verdict).toBe("fail");
    expect(messages(outcome)).toEqual(["If api fails, dns-api has no target left."]);
  });

  it("counts targets that survive the loss on their own", () => {
    const outcome = check(fixture(), failover("shop", "zone"));
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "dns-app survives the loss of a failure domain (managed).",
      "alb-eu survives the loss of a failure domain (redundant).",
      "alb-us survives the loss of a failure domain (redundant).",
    ]);
  });

  it("is undecidable when a target's region is not known", () => {
    const solution = fixture();
    delete properties(solution, "vpc-us").region;
    const outcome = check(solution, failover("shop", "region"));
    expect(outcome.verdict).toBe("undecidable");
    expect(messages(outcome)).toContain(
      "Whether dns-app still has a healthy target if eu-central-1 fails is not known.",
    );
  });

  it("reads the routing policy under the assumption policy", () => {
    const solution = fixture();
    delete properties(solution, "dns-www").failover;
    const strict = check(solution, failover("www"));
    expect(strict.verdict).toBe("undecidable");
    expect(messages(strict)).toEqual(["dns-www does not set failover."]);
    // The default is no failover routing, so the unchecked site keeps getting traffic.
    expect(check(solution, failover("www"), "pack-defaults").verdict).toBe("fail");
  });

  it("selects only forwarders", () => {
    const outcome = check(fixture(), failover("web"));
    expect(outcome.verdict).toBe("fail");
    expect(messages(outcome)).toEqual([
      "app-eu does not forward traffic to targets.",
      "app-us does not forward traffic to targets.",
    ]);
  });

  it("reaches an API through its custom domain", () => {
    const outcome = check(fixture(), {
      type: "reachable",
      from: { category: "external" },
      to: { type: "aws.lambda" },
      via: [{ type: "aws.route53-record" }],
    });
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "Reachable: users → dns-api (users-api) → api (api-dns) → orders-fn (api-orders).",
    ]);
  });
});
