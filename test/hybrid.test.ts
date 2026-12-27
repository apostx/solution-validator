import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AnalysisResult,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Json = Record<string, unknown>;

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/solutions/valid-hybrid.json", import.meta.url), "utf8"),
) as { packs: string[]; components: Json[]; intents: Json[] };

function model(solution: Json) {
  const parsed = parseSolution({ schemaVersion: 1, ...solution }, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return parsed.model;
}

function run(solution: Json, level: "logical" | "detailed" = "logical"): AnalysisResult {
  return analyze(model(solution), { assumptions: "pack-defaults", level });
}

function intent(result: AnalysisResult, id: string) {
  const access = result.analyses.find((report) => report.id === "access");
  const found =
    access?.id === "access" ? access.intents.find((item) => item.intent === id) : undefined;
  const connectivity = found?.checks.find((check) => check.check === "connectivity");
  return {
    verdict: found?.verdict,
    network: found?.network,
    codes: connectivity?.evidence.map((item) => item.code) ?? [],
    messages: connectivity?.evidence.map((item) => item.message) ?? [],
  };
}

function findings(result: AnalysisResult) {
  return result.analyses.flatMap((report) => ("findings" in report ? report.findings : []));
}

function codes(result: AnalysisResult): string[] {
  return findings(result).map((finding) => finding.code);
}

/** The fixture with components replaced (an object), removed (null) or added. */
function variant(changes: Record<string, Json | null>, extra: Json[] = [], intents?: Json[]): Json {
  const components = fixture.components
    .filter((component) => changes[component.id as string] !== null)
    .map((component) => changes[component.id as string] ?? component);
  return {
    packs: fixture.packs,
    components: [...components, ...extra],
    intents: intents ?? fixture.intents,
  };
}

const component = (id: string) => fixture.components.find((item) => item.id === id) as Json;
const withProperties = (id: string, properties: Json): Json => {
  const base = component(id);
  return { ...base, properties: { ...(base.properties as Json), ...properties } };
};

const directConnect = (id: string, location: string): Json => ({
  id,
  type: "aws.direct-connect",
  properties: { gateway: "vgw", site: "dc", device: "fw", location },
});

describe("site-to-site VPN", () => {
  it("connects a VPC and a data center through the virtual private gateway", () => {
    const result = run(fixture);
    expect(intent(result, "app-db")).toMatchObject({ verdict: "pass", network: "internet" });
    expect(intent(result, "app-db").codes).toContain("NETWORKS_LINKED_BY_HUB");
    expect(intent(result, "app-db").messages).toEqual(
      expect.arrayContaining([
        "app-subnet routes traffic for dc through vgw.",
        "vpn ends on fw, whose rules apply to its traffic.",
        "app-vpc and dc exchange traffic through vgw: app-vpc through vgw, dc through vpn.",
        "Traffic over vpn crosses the internet in an encrypted tunnel.",
      ]),
    );
  });

  it("needs a route in the VPC, or route propagation", () => {
    const routes = (properties: Json) => withProperties("app-routes", properties);
    const missing = run(variant({ "app-routes": routes({ routes: [] }) }));
    expect(intent(missing, "app-db")).toMatchObject({ verdict: "fail" });
    expect(intent(missing, "app-db").messages[0]).toBe(
      "app-subnet has no route to dc through vgw.",
    );
    const propagated = run(
      variant({ "app-routes": routes({ routes: [], propagatingGateways: ["vgw"] }) }),
    );
    expect(intent(propagated, "app-db")).toMatchObject({ verdict: "pass" });
    expect(intent(propagated, "app-db").messages[0]).toBe(
      "app-routes learns the routes of vgw, so app-subnet routes traffic for dc to it.",
    );
  });

  it("with static routing, needs a route on the site through the VPN or its device", () => {
    const vpn = withProperties("vpn", { dynamicRouting: false });
    const missing = run(variant({ vpn }));
    expect(intent(missing, "app-db")).toMatchObject({ verdict: "fail" });
    expect(intent(missing, "app-db").codes).toContain("LINK_RETURN_ROUTE_MISSING");
    const router = {
      id: "dc-router",
      type: "onprem.router",
      properties: { routes: [{ destination: "app-vpc", gateway: "fw" }], serves: ["dc"] },
    };
    const routed = run(variant({ vpn }, [router]));
    expect(intent(routed, "app-db")).toMatchObject({ verdict: "pass" });
    expect(intent(routed, "app-db").messages).toContain(
      "data routes traffic for app-vpc through fw.",
    );
  });

  it("applies the rules of the device it ends on", () => {
    const fw = withProperties("fw", { protects: [], rules: [] });
    const result = run(variant({ fw }));
    expect(intent(result, "app-db")).toMatchObject({ verdict: "fail" });
    expect(intent(result, "app-db").codes).toContain("LINK_ENDS_ON");
  });

  it("does not let a peered VPC use the VPN", () => {
    const other = [
      {
        id: "other-vpc",
        type: "aws.vpc",
        properties: { cidrBlock: "10.5.0.0/16", region: "eu-west-1" },
      },
      {
        id: "other-subnet",
        type: "aws.subnet",
        placement: ["other-vpc"],
        properties: { cidrBlock: "10.5.1.0/24", availabilityZone: "eu-west-1a" },
      },
      {
        id: "other",
        type: "aws.ec2",
        placement: ["other-subnet"],
        properties: { endpoint: "private" },
      },
      { id: "peering", type: "aws.vpc-peering", properties: { vpcs: ["other-vpc", "app-vpc"] } },
    ];
    const result = run(
      variant({}, other, [{ id: "other-db", from: "other", to: "db", port: "postgresql" }]),
    );
    expect(intent(result, "other-db")).toMatchObject({ verdict: "fail" });
    expect(intent(result, "other-db").codes).toContain("LINK_NOT_TRANSITIVE");
  });

  it("reaches every VPC attached to a transit gateway", () => {
    const vpcs = ["a", "b"].flatMap((name, index) => [
      {
        id: `${name}-vpc`,
        type: "aws.vpc",
        properties: { cidrBlock: `10.${index + 1}.0.0/16`, region: "eu-west-1" },
      },
      {
        id: `${name}-subnet`,
        type: "aws.subnet",
        placement: [`${name}-vpc`],
        properties: { cidrBlock: `10.${index + 1}.1.0/24`, availabilityZone: "eu-west-1a" },
      },
      {
        id: name,
        type: "aws.ec2",
        placement: [`${name}-subnet`],
        properties: { endpoint: "private" },
      },
      {
        id: `${name}-routes`,
        type: "aws.route-table",
        properties: {
          routes: [{ destination: "dc", gateway: "tgw" }],
          associations: [`${name}-subnet`],
        },
      },
    ]);
    const solution = variant(
      {
        "app-vpc": null,
        "app-subnet": null,
        app: null,
        "app-routes": null,
        vgw: null,
        vpn: withProperties("vpn", { gateway: "tgw" }),
        fw: withProperties("fw", {
          rules: [{ direction: "inbound", peer: "connected", ports: ["postgresql"] }],
        }),
      },
      [
        ...vpcs,
        { id: "tgw", type: "aws.transit-gateway", properties: { attachments: ["a-vpc", "b-vpc"] } },
      ],
      [
        { id: "a-db", from: "a", to: "db", port: "postgresql" },
        { id: "b-db", from: "b", to: "db", port: "postgresql" },
      ],
    );
    const result = run(solution);
    expect(intent(result, "a-db")).toMatchObject({ verdict: "pass", network: "internet" });
    expect(intent(result, "b-db")).toMatchObject({ verdict: "pass" });
  });

  it("reports invalid hubs and devices", () => {
    const result = run(
      variant({ vpn: withProperties("vpn", { gateway: "app-routes", device: "app" }) }),
    );
    const invalid = findings(result).filter((item) => item.code === "NETWORK_REFERENCE_INVALID");
    expect(invalid.map((item) => item.params.expected)).toEqual([
      "a component in one of the link's networks",
      "a network link without a hub of its own",
    ]);
    expect(codes(run(variant({ vpn: null })))).toContain("LINK_NETWORKS_INVALID");
  });
});

describe("Direct Connect", () => {
  it("keeps traffic off the internet, but one location is a single point of failure", () => {
    const result = run(variant({ vpn: directConnect("dx", "EqDC2") }));
    expect(intent(result, "app-db")).toMatchObject({ verdict: "pass", network: "private" });
    const single = findings(result).filter((item) => item.code === "AVAILABILITY_SINGLE_POINT");
    expect(single.map((item) => item.params.component)).toEqual(["app", "dx", "fw"]);
  });

  it("with a VPN as backup, is no single point, but traffic may cross the internet", () => {
    const result = run(variant({}, [directConnect("dx", "EqDC2")]));
    expect(intent(result, "app-db")).toMatchObject({ verdict: "pass", network: "internet" });
    const single = findings(result).filter((item) => item.code === "AVAILABILITY_SINGLE_POINT");
    expect(single.map((item) => item.params.component)).toEqual(["app", "fw"]);
  });

  it("warns when the connections that back each other up share a location", () => {
    const shared = run(
      variant({ vpn: directConnect("dx-1", "EqDC2") }, [directConnect("dx-2", "EqDC2")]),
    );
    const warning = findings(shared).find(
      (item) => item.code === "AVAILABILITY_LINKS_SHARE_DOMAIN",
    );
    expect(warning?.message).toBe(
      "dx-1, dx-2 back each other up, but all of them run in EqDC2, and intents depend on them: app-db.",
    );
    const apart = run(
      variant({ vpn: directConnect("dx-1", "EqDC2") }, [directConnect("dx-2", "LD5")]),
    );
    expect(codes(apart)).not.toContain("AVAILABILITY_LINKS_SHARE_DOMAIN");
  });

  it("meets a private requirement that a VPN does not meet", () => {
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "hybrid",
        title: "Hybrid",
        packs: ["core", "aws", "onprem"],
        roles: [
          { id: "app-server", label: "App server" },
          { id: "database", label: "Database" },
        ],
        requirements: [
          {
            id: "r1",
            type: "reachable",
            from: { role: "app-server" },
            to: { role: "database" },
            port: "postgresql",
            private: true,
          },
        ],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    const roles: Record<string, string> = { app: "app-server", db: "database" };
    const verdict = (solution: Json) => {
      const m = model({
        ...solution,
        components: (solution.components as Json[]).map((item) =>
          roles[item.id as string] ? { ...item, roles: [roles[item.id as string]] } : item,
        ),
      });
      const analysis = analyze(m, { assumptions: "pack-defaults" });
      const result = checkRequirements(m, analysis, task.task).requirements[0];
      return { verdict: result?.verdict, codes: result?.evidence.map((item) => item.code) };
    };
    expect(verdict(fixture)).toMatchObject({ verdict: "fail" });
    expect(verdict(fixture).codes).toContain("PATH_THROUGH_INTERNET");
    expect(verdict(variant({ vpn: directConnect("dx", "EqDC2") }))).toMatchObject({
      verdict: "pass",
    });
  });
});

describe("Azure VPN, ExpressRoute and gateway transit", () => {
  const vnet = (id: string, space: string) => [
    { id, type: "azure.vnet", properties: { addressSpace: space, location: "westeurope" } },
    {
      id: `${id}-subnet`,
      type: "azure.subnet",
      placement: [id],
      properties: { addressPrefix: space.replace(".0.0/16", ".1.0/24") },
    },
  ];
  const site = [
    {
      id: "dc",
      type: "onprem.network",
      properties: { addressSpace: "192.168.0.0/16", site: "budapest" },
    },
    { id: "db", type: "onprem.database", placement: ["dc"], properties: { engine: "postgresql" } },
  ];
  const solution = (connection: Json, extra: Json[] = []): Json => ({
    packs: ["core", "azure", "onprem"],
    components: [
      ...vnet("hub", "10.0.0.0/16"),
      {
        id: "gateway-subnet",
        type: "azure.subnet",
        placement: ["hub"],
        properties: { addressPrefix: "10.0.255.0/27" },
      },
      { id: "gateway", type: "azure.virtual-network-gateway", placement: ["gateway-subnet"] },
      {
        id: "web",
        type: "azure.vm",
        placement: ["hub-subnet"],
        properties: { endpoint: "private" },
      },
      ...site,
      connection,
      ...extra,
    ],
    intents: [
      { id: "web-db", from: "web", to: "db", port: "postgresql" },
      { id: "db-web", from: "db", to: "web", port: "ssh" },
    ],
  });
  const vpn = (bgp: boolean): Json => ({
    id: "vpn",
    type: "azure.vpn-connection",
    properties: { gateway: "gateway", site: "dc", deviceAddress: "203.0.113.10", bgp },
  });

  it("adds the routes on the Azure side; without BGP the site needs a route", () => {
    expect(intent(run(solution(vpn(true))), "web-db")).toMatchObject({ verdict: "pass" });
    const result = run(solution(vpn(false)));
    expect(intent(result, "web-db")).toMatchObject({ verdict: "fail" });
    expect(intent(result, "web-db").codes).toContain("LINK_RETURN_ROUTE_MISSING");
  });

  it("lets the site through the network security group's base rules (connected)", () => {
    const nsg = {
      id: "nsg",
      type: "azure.nsg",
      properties: { associations: ["hub-subnet"], rules: [] },
    };
    expect(intent(run(solution(vpn(true), [nsg])), "db-web")).toMatchObject({ verdict: "pass" });
  });

  it("connects an ExpressRoute circuit privately", () => {
    const circuit = {
      id: "er",
      type: "azure.expressroute-circuit",
      properties: {
        gateway: "gateway",
        site: "dc",
        serviceProvider: "Equinix",
        peeringLocation: "Amsterdam",
      },
    };
    const result = run(solution(circuit));
    expect(intent(result, "web-db")).toMatchObject({ verdict: "pass", network: "private" });
    expect(
      findings(result)
        .filter((item) => item.code === "AVAILABILITY_SINGLE_POINT")
        .map((item) => item.params.component),
    ).toContain("er");
  });

  it("lets a spoke use the hub's gateway only with gateway transit", () => {
    const spoke = (transit: boolean): Json[] => [
      ...vnet("spoke", "10.1.0.0/16"),
      {
        id: "api",
        type: "azure.vm",
        placement: ["spoke-subnet"],
        properties: { endpoint: "private" },
      },
      {
        id: "peering",
        type: "azure.vnet-peering",
        properties: { vnets: ["hub", "spoke"], gatewayTransit: transit },
      },
    ];
    const intents = [{ id: "api-db", from: "api", to: "db", port: "postgresql" }];
    const with_ = { ...solution(vpn(true), spoke(true)), intents };
    const without = { ...solution(vpn(true), spoke(false)), intents };
    expect(intent(run(with_), "api-db")).toMatchObject({ verdict: "pass" });
    expect(intent(run(with_), "api-db").messages).toContain(
      "spoke and dc exchange traffic through gateway: spoke through peering, dc through vpn.",
    );
    expect(intent(run(without), "api-db")).toMatchObject({ verdict: "fail" });
  });
});

describe("WAN links between sites", () => {
  const site = (id: string, space: string, name: string) => [
    { id, type: "onprem.network", properties: { addressSpace: space, site: name } },
    {
      id: `${id}-server`,
      type: "onprem.server",
      placement: [id],
      properties: { endpoint: "private", locations: [`${name}-rack-a`, `${name}-rack-b`] },
    },
  ];
  const solution = (redundant: boolean): Json => ({
    packs: ["core", "onprem"],
    components: [
      ...site("hq", "192.168.0.0/16", "hq"),
      ...site("branch", "172.16.0.0/16", "branch"),
      {
        id: "line",
        type: "onprem.wan-link",
        properties: { networks: ["hq", "branch"], redundantCircuit: redundant },
      },
    ],
    intents: [{ id: "branch-hq", from: "branch-server", to: "hq-server", port: "https" }],
  });

  it("connects two sites, and a single line is a single point of failure", () => {
    const single = run(solution(false));
    expect(intent(single, "branch-hq")).toMatchObject({ verdict: "pass", network: "private" });
    expect(
      findings(single)
        .filter((item) => item.code === "AVAILABILITY_SINGLE_POINT")
        .map((item) => item.params.component),
    ).toEqual(["line"]);
    expect(codes(run(solution(true)))).not.toContain("AVAILABILITY_SINGLE_POINT");
  });

  it("must not connect overlapping networks", () => {
    const overlapping = solution(false);
    const components = (overlapping.components as Json[]).map((item) =>
      item.id === "branch"
        ? { ...item, properties: { addressSpace: "192.168.0.0/16", site: "branch" } }
        : item,
    );
    expect(codes(run({ ...overlapping, components }, "detailed"))).toContain(
      "LINKED_NETWORKS_OVERLAP",
    );
  });
});
