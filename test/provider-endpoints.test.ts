import { describe, expect, it } from "vitest";
import {
  type AccessReport,
  analyze,
  type Component,
  type Intent,
  parseSolution,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

function accessReport(components: Component[], intents: Intent[]): AccessReport {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], components, intents },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const report = analyze(parsed.model, { assumptions: "strict" }).analyses.find(
    (r) => r.id === "access",
  );
  if (report?.id !== "access") throw new Error("missing report");
  return report;
}

function connectivity(report: AccessReport, intent: string): string | undefined {
  return report.intents
    .find((candidate) => candidate.intent === intent)
    ?.checks.find((check) => check.check === "connectivity")?.verdict;
}

const network: Component[] = [
  { id: "vpc", type: "aws.vpc" },
  { id: "private", type: "aws.subnet", placement: ["vpc"] },
];

describe("components reached through the provider", () => {
  // Issue #98: a function in a VPC is invoked through the Lambda service, so its security groups
  // apply to its own connections only.
  const components: Component[] = [
    ...network,
    { id: "customers", type: "core.internet" },
    {
      id: "api",
      type: "aws.api-gateway",
      properties: { routes: [{ path: "/orders", target: "fn" }] },
    },
    {
      id: "fn",
      type: "aws.lambda",
      placement: ["private"],
    },
    { id: "db", type: "aws.rds", placement: ["private"], properties: { endpoint: "private" } },
    {
      id: "db-sg",
      type: "aws.security-group",
      properties: { attachedTo: ["db"], rules: [{ direction: "inbound", peer: "network" }] },
    },
  ];
  const intents: Intent[] = [
    { id: "customers-api", from: "customers", to: "api", action: "invoke" },
    { id: "api-fn", from: "api", to: "fn", action: "invoke" },
    { id: "fn-db", from: "fn", to: "db", action: "connect", port: "postgresql" },
  ];
  const sg = (rules: unknown[]): Component => ({
    id: "fn-sg",
    type: "aws.security-group",
    properties: { attachedTo: ["fn"], rules },
  });

  it("does not apply the function's security group to its invocations", () => {
    const report = accessReport(
      [...components, sg([{ direction: "outbound", peer: "any" }])],
      intents,
    );
    expect(connectivity(report, "api-fn")).toBe("pass");
    expect(connectivity(report, "fn-db")).toBe("pass");
  });

  it("still applies it to the function's own connections", () => {
    const report = accessReport([...components, sg([])], intents);
    expect(connectivity(report, "api-fn")).toBe("pass");
    expect(connectivity(report, "fn-db")).toBe("fail");
  });
});

describe("DAX ports", () => {
  // Issue #101: clients connect to a DAX cluster on port 8111, or 9111 with encryption in transit.
  const components = (ports: string[]): Component[] => [
    ...network,
    {
      id: "fn",
      type: "aws.lambda",
      placement: ["private"],
      properties: { permissions: [{ resource: "cache", access: "read" }] },
    },
    { id: "cache", type: "aws.dax", placement: ["private"] },
    {
      id: "cache-sg",
      type: "aws.security-group",
      properties: {
        attachedTo: ["cache"],
        rules: [{ direction: "inbound", peer: "network", ports }],
      },
    },
  ];
  const intents = (port?: string): Intent[] => [
    { id: "read", from: "fn", to: "cache", action: "read", ...(port ? { port } : {}) },
  ];

  it("lets a security group allow the DAX port the intent uses", () => {
    const report = (ports: string[], port?: string) =>
      connectivity(accessReport(components(ports), intents(port)), "read");
    expect(report(["aws.dax"], "aws.dax")).toBe("pass");
    expect(report(["aws.dax-tls"], "aws.dax-tls")).toBe("pass");
    expect(report(["aws.dax"], "aws.dax-tls")).toBe("fail");
    // Without a port, the intent may use either, so both must be allowed.
    expect(report(["aws.dax", "aws.dax-tls"])).toBe("pass");
    expect(report(["aws.dax"])).toBe("fail");
  });

  it("fails a security group that allows only HTTPS", () => {
    expect(connectivity(accessReport(components(["https"]), intents()), "read")).toBe("fail");
  });
});
