import { describe, expect, it } from "vitest";
import {
  type AccessReport,
  type AnalysisLevel,
  analyze,
  type Component,
  type ExposureFact,
  type Intent,
  parseSolution,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

/** A VPC with a public subnet routed to an internet gateway and a private one routed to `route`. */
function vpc(extra: Component[], route = "nat", vpcProperties: Record<string, unknown> = {}) {
  return [
    { id: "users", type: "core.internet" },
    { id: "vpc", type: "aws.vpc", properties: { cidrBlock: "10.0.0.0/16", ...vpcProperties } },
    {
      id: "public",
      type: "aws.subnet",
      placement: ["vpc"],
      properties: { cidrBlock: "10.0.1.0/24", ipv6CidrBlock: "2600:1f18:1234:5601::/64" },
    },
    {
      id: "private",
      type: "aws.subnet",
      placement: ["vpc"],
      properties: { cidrBlock: "10.0.2.0/24", ipv6CidrBlock: "2600:1f18:1234:5602::/64" },
    },
    { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
    { id: "nat", type: "aws.nat-gateway", placement: ["public"] },
    {
      id: "public-rt",
      type: "aws.route-table",
      properties: {
        routes: [{ destination: "internet", gateway: "igw" }],
        associations: ["public"],
      },
    },
    {
      id: "private-rt",
      type: "aws.route-table",
      properties: {
        routes: [
          { destination: "internet", gateway: route },
          ...(route === "igw" ? [{ destination: "::/0", gateway: "igw" }] : []),
        ],
        associations: ["private"],
      },
    },
    { id: "bucket", type: "aws.s3" },
    ...extra,
  ] as Component[];
}

const alb: Component = {
  id: "alb",
  type: "aws.alb",
  placement: ["public"],
  properties: { scheme: "public", targets: [{ target: "app" }] },
};
const app: Component = {
  id: "app",
  type: "aws.ec2",
  placement: ["private"],
  properties: { endpoint: "private", permissions: [{ resource: "bucket", access: "read" }] },
};
const db: Component = {
  id: "db",
  type: "aws.rds",
  placement: ["private"],
  properties: { endpoint: "private", engine: "postgresql" },
};
const tiers: Intent[] = [
  { id: "users-alb", from: "users", to: "alb", port: "https" },
  { id: "alb-app", from: "alb", to: "app", port: "http" },
  { id: "app-db", from: "app", to: "db", port: "postgresql" },
];
const sg = (id: string, attachedTo: string[], rules: Record<string, unknown>[]): Component => ({
  id,
  type: "aws.security-group",
  properties: { rules, attachedTo },
});

function run(components: Component[], intents: Intent[], level: AnalysisLevel = "logical") {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], components, intents },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const result = analyze(parsed.model, { level, assumptions: "pack-defaults" });
  const access = result.analyses.find((report) => report.id === "access") as AccessReport;
  const connectivity = (intent: string) => {
    const check = access.intents
      .find((candidate) => candidate.intent === intent)
      ?.checks.find((candidate) => candidate.check === "connectivity");
    return {
      verdict: check?.verdict,
      codes: check?.evidence.map((evidence) => evidence.code) ?? [],
      messages: check?.evidence.map((evidence) => evidence.message) ?? [],
    };
  };
  const exposure = (id: string) =>
    (access.exposure as readonly ExposureFact[]).find((fact) => fact.component === id)?.exposure;
  return { connectivity, exposure };
}

describe("default security groups (#65)", () => {
  it("filters components without a security group with the VPC's default group", () => {
    const result = run(vpc([alb, app, db]), tiers);
    expect(result.connectivity("users-alb")).toMatchObject({ verdict: "fail" });
    expect(result.connectivity("users-alb").messages).toEqual(
      expect.arrayContaining([
        "alb has no aws.security-group of its own, so the default one of vpc applies.",
        "No rule of vpc matches inbound traffic with users; its default denies it.",
      ]),
    );
    // The members of the default group reach each other.
    expect(result.connectivity("alb-app").verdict).toBe("pass");
    expect(result.connectivity("app-db").verdict).toBe("pass");
    expect(result.connectivity("app-db").codes).toContain("DEFAULT_FILTER_APPLIES");
  });

  it("lets only members of the default group in", () => {
    const albSg = sg(
      "alb-sg",
      ["alb"],
      [
        { direction: "inbound", peer: "internet", ports: ["https"] },
        { direction: "outbound", peer: "any" },
      ],
    );
    const result = run(vpc([alb, app, db, albSg]), tiers);
    expect(result.connectivity("users-alb").verdict).toBe("pass");
    // The load balancer has a group of its own now, so the default group keeps it out.
    expect(result.connectivity("alb-app").verdict).toBe("fail");
    expect(result.connectivity("app-db").verdict).toBe("pass");
  });

  it("matches the members peer with the components a group is attached to", () => {
    const shared = sg(
      "tier-sg",
      ["app", "db"],
      [
        { direction: "inbound", peer: "members" },
        { direction: "outbound", peer: "members" },
      ],
    );
    const result = run(vpc([alb, app, db, shared]), tiers);
    expect(result.connectivity("app-db").verdict).toBe("pass");
    expect(result.connectivity("alb-app").verdict).toBe("fail");
  });

  it("does not expose a public instance without a security group", () => {
    const web: Component = {
      id: "web",
      type: "aws.ec2",
      placement: ["public"],
      properties: { endpoint: "public" },
    };
    expect(run(vpc([web]), []).exposure("web")).toBe("not-exposed");
    const open = sg(
      "web-sg",
      ["web"],
      [{ direction: "inbound", peer: "internet", ports: ["https"] }],
    );
    expect(run(vpc([web, open]), []).exposure("web")).toBe("exposed");
  });
});

describe("internet gateways do not translate addresses (#66)", () => {
  const updates: Intent[] = [{ id: "updates", from: "app", to: "bucket", action: "read" }];
  const appSg = sg("app-sg", ["app"], [{ direction: "outbound", peer: "any" }]);

  it("keeps components without a public address from going out through it", () => {
    const result = run(vpc([app, appSg], "igw"), updates).connectivity("updates");
    expect(result.verdict).toBe("fail");
    expect(result.messages).toContain(
      "app has no public endpoint, and igw carries connections to the internet only for components with public addresses.",
    );
  });

  it("carries components with a public endpoint", () => {
    const publicApp = { ...app, properties: { ...app.properties, endpoint: "public" } };
    expect(run(vpc([publicApp, appSg], "igw"), updates).connectivity("updates").verdict).toBe(
      "pass",
    );
  });

  it("carries traffic that a NAT gateway translated", () => {
    expect(run(vpc([app, appSg], "nat"), updates).connectivity("updates").verdict).toBe("pass");
  });

  it("treats functions in a VPC as without a public address", () => {
    const fn: Component = {
      id: "fn",
      type: "aws.lambda",
      placement: ["public"],
      properties: { permissions: [{ resource: "bucket", access: "read" }] },
    };
    const fnSg = sg("fn-sg", ["fn"], [{ direction: "outbound", peer: "any" }]);
    const result = run(vpc([fn, fnSg]), [{ id: "x", from: "fn", to: "bucket", action: "read" }]);
    expect(result.connectivity("x").codes).toContain("GATEWAY_NEEDS_PUBLIC_ADDRESS");
  });

  it("carries IPv6 traffic for everyone", () => {
    const components = vpc([app, appSg], "igw", { ipv6CidrBlock: "2600:1f18:1234:5600::/56" });
    expect(run(components, updates, "detailed").connectivity("updates").verdict).toBe("pass");
    expect(run(components, updates, "logical").connectivity("updates").verdict).toBe("fail");
  });
});
