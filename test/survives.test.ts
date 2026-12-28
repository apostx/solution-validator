import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// #134: a chain that still works when a failure domain or region fails.
const task = (survives: "zone" | "region" = "region") => ({
  schemaVersion: 1,
  id: "t",
  packs: ["core", "aws"],
  provided: [{ id: "customers", type: "core.internet" }],
  roles: [{ id: "order-store" }],
  requirements: [
    {
      id: "place-orders",
      type: "reachable",
      from: { id: "customers" },
      to: { role: "order-store" },
      action: "write",
      survives,
    },
  ],
});

function shop(standbyCalls: "fn-eu" | "fn-us", options: { healthCheck?: boolean } = {}) {
  const healthCheck = options.healthCheck ?? true;
  return {
    schemaVersion: 1,
    packs: ["core", "aws"],
    components: [
      { id: "customers", type: "core.internet" },
      {
        id: "dns",
        type: "aws.route53-record",
        properties: {
          failover: true,
          targets: [
            { target: "api-eu", healthCheck },
            { target: "api-us", healthCheck: true },
          ],
        },
      },
      {
        id: "api-eu",
        type: "aws.api-gateway",
        properties: { routes: [{ path: "/orders", target: "fn-eu" }], region: "eu-west-1" },
      },
      {
        id: "api-us",
        type: "aws.api-gateway",
        properties: { routes: [{ path: "/orders", target: standbyCalls }], region: "us-east-1" },
      },
      {
        id: "fn-eu",
        type: "aws.lambda",
        properties: { permissions: [{ resource: "orders", access: "write" }], region: "eu-west-1" },
      },
      {
        id: "fn-us",
        type: "aws.lambda",
        properties: { permissions: [{ resource: "orders", access: "write" }], region: "us-east-1" },
      },
      {
        id: "orders",
        type: "aws.dynamodb",
        roles: ["order-store"],
        properties: { region: "eu-west-1", replicaRegions: ["us-east-1"] },
      },
    ],
    intents: [
      { id: "c-dns", from: "customers", to: "dns", action: "invoke", port: "https" },
      { id: "dns-eu", from: "dns", to: "api-eu", action: "invoke", port: "https" },
      { id: "dns-us", from: "dns", to: "api-us", action: "invoke", port: "https" },
      { id: "eu-fn", from: "api-eu", to: "fn-eu", action: "invoke" },
      { id: "us-fn", from: "api-us", to: standbyCalls, action: "invoke" },
      { id: "fn-eu-o", from: "fn-eu", to: "orders", action: "write" },
      ...(standbyCalls === "fn-us"
        ? [{ id: "fn-us-o", from: "fn-us", to: "orders", action: "write" }]
        : []),
    ],
  };
}

function run(solution: unknown, survives: "zone" | "region" = "region") {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const parsedTask = parseTask(task(survives), officialRegistry);
  if (!parsedTask.ok) throw new Error(JSON.stringify(parsedTask.findings));
  const result = analyze(parsed.model, { assumptions: "pack-defaults" });
  const outcome = checkRequirements(parsed.model, result, parsedTask.task).requirements[0];
  return { verdict: outcome?.verdict, messages: outcome?.evidence.map((item) => item.message) };
}

describe("reachable with survives (#134)", () => {
  it("fails when the standby API calls code in the failed region", () => {
    expect(run(shop("fn-eu"))).toEqual({
      verdict: "fail",
      messages: [
        "Reachable: customers → dns (c-dns) → api-eu (dns-eu) → fn-eu (eu-fn) → orders (fn-eu-o).",
        "If eu-west-1 fails, no chain is left.",
        "If us-east-1 fails, customers → dns (c-dns) → api-eu (dns-eu) → fn-eu (eu-fn) → orders (fn-eu-o) still works.",
      ],
    });
  });

  it("passes when each region has its own chain", () => {
    expect(run(shop("fn-us"))).toEqual({
      verdict: "pass",
      messages: [
        "Reachable: customers → dns (c-dns) → api-eu (dns-eu) → fn-eu (eu-fn) → orders (fn-eu-o).",
        "If eu-west-1 fails, customers → dns (c-dns) → api-us (dns-us) → fn-us (us-fn) → orders (fn-us-o) still works.",
        "If us-east-1 fails, customers → dns (c-dns) → api-eu (dns-eu) → fn-eu (eu-fn) → orders (fn-eu-o) still works.",
      ],
    });
  });

  it("needs the forwarder to stop sending traffic to the failed target", () => {
    const result = run(shop("fn-us", { healthCheck: false }));
    expect(result.verdict).toBe("fail");
    expect(result.messages).toContain("If eu-west-1 fails, no chain is left.");
  });

  it("passes at the zone level when every component is managed", () => {
    expect(run(shop("fn-eu"), "zone")).toMatchObject({ verdict: "pass" });
    expect(run(shop("fn-eu"), "zone").messages?.[1]).toBe(
      "The model names no failure domain, so no chain depends on one.",
    );
  });

  it("is undecidable when a component's region is not known", () => {
    const solution = shop("fn-us");
    const fn = solution.components.find((component) => component.id === "fn-us") as {
      properties: Record<string, unknown>;
    };
    delete fn.properties.region;
    const result = run(solution);
    expect(result.verdict).toBe("undecidable");
    expect(result.messages).toContain("Whether a chain is left if eu-west-1 fails is not known.");
  });
});
