import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type AnalysisResult, analyze, parseSolution } from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Json = Record<string, unknown>;

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/solutions/valid-peering.json", import.meta.url), "utf8"),
) as { components: Json[]; intents: Json[] };

function run(solution: Json, level: "logical" | "detailed" = "logical"): AnalysisResult {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], ...solution },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return analyze(parsed.model, { assumptions: "pack-defaults", level });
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

function findings(result: AnalysisResult): string[] {
  return result.analyses.flatMap((report) =>
    "findings" in report ? report.findings.map((finding) => finding.code) : [],
  );
}

/** The peering fixture with some components replaced or removed. */
function variant(changes: Record<string, Json | null>, extra: Json[] = []): Json {
  const components = fixture.components
    .filter((component) => changes[component.id as string] !== null)
    .map((component) => changes[component.id as string] ?? component);
  return { components: [...components, ...extra], intents: fixture.intents };
}

describe("network links", () => {
  it("connects two peered networks privately when both sides route through the peering", () => {
    const result = run(fixture);
    expect(intent(result, "app-db")).toMatchObject({ verdict: "pass", network: "private" });
    expect(intent(result, "app-db").messages.slice(0, 3)).toEqual([
      "app-subnet routes traffic for shared-vpc through app-shared.",
      "db-subnet routes traffic for app-vpc through app-shared.",
      "app-vpc and shared-vpc exchange traffic privately through app-shared.",
    ]);
  });

  it("needs a route back for the replies", () => {
    const result = run(
      variant({
        "shared-routes": {
          id: "shared-routes",
          type: "aws.route-table",
          properties: { routes: [], associations: ["db-subnet"] },
        },
      }),
    );
    expect(intent(result, "app-db")).toMatchObject({ verdict: "fail" });
    expect(intent(result, "app-db").messages.slice(0, 2)).toEqual([
      "app-subnet routes traffic for shared-vpc through app-shared.",
      "db-subnet has no route back to app-vpc through app-shared, so replies cannot return.",
    ]);
  });

  it("needs a route there", () => {
    const result = run(variant({ "app-routes": null }));
    expect(intent(result, "app-db")).toMatchObject({ verdict: "fail" });
    expect(intent(result, "app-db").codes.slice(0, 2)).toEqual([
      "LINK_ROUTE_MISSING",
      "LINK_ROUTE",
    ]);
  });

  it("is not transitive", () => {
    expect(intent(run(fixture), "dev-app").messages).toEqual([
      "dev-vpc and app-vpc are both linked to shared-vpc, but links do not carry traffic from one to the other.",
      "app has a private endpoint, and dev is not inside its network.",
    ]);
  });

  it("matches a route by address range at the detailed level only", () => {
    expect(intent(run(fixture), "dev-db")).toMatchObject({
      verdict: "undecidable",
      codes: expect.arrayContaining(["LINK_ROUTE_NEEDS_DETAILED"]),
    });
    expect(intent(run(fixture, "detailed"), "dev-db")).toMatchObject({ verdict: "pass" });
  });

  it("connects every network attached to a transit gateway", () => {
    const hub = {
      id: "hub",
      type: "aws.transit-gateway",
      properties: { attachments: ["app-vpc", "shared-vpc", "dev-vpc"] },
    };
    const routes = (id: string, subnet: string, to: string[]) => ({
      id,
      type: "aws.route-table",
      properties: {
        routes: to.map((destination) => ({ destination, gateway: "hub" })),
        associations: [subnet],
      },
    });
    const result = run(
      variant(
        {
          "app-shared": null,
          "dev-shared": null,
          "app-routes": routes("app-routes", "app-subnet", ["shared-vpc", "dev-vpc"]),
          "shared-routes": routes("shared-routes", "db-subnet", ["app-vpc", "dev-vpc"]),
          "dev-routes": routes("dev-routes", "dev-subnet", ["shared-vpc", "app-vpc"]),
        },
        [
          hub,
          // The default security group of app-vpc only lets its members in.
          {
            id: "app-sg",
            type: "aws.security-group",
            properties: {
              attachedTo: ["app"],
              rules: [{ direction: "inbound", peer: "dev-vpc", ports: ["ssh"] }],
            },
          },
        ],
      ),
    );
    expect(intent(result, "dev-app")).toMatchObject({ verdict: "pass", network: "private" });
    expect(intent(result, "dev-db")).toMatchObject({ verdict: "pass", network: "private" });
  });

  it("rejects a link without two networks", () => {
    const result = run(
      variant({
        "dev-shared": {
          id: "dev-shared",
          type: "aws.vpc-peering",
          properties: { vpcs: ["dev-vpc", "dev-subnet"] },
        },
      }),
    );
    expect(findings(result)).toContain("LINK_NETWORKS_INVALID");
  });

  it("rejects overlapping linked networks at the detailed level", () => {
    const result = run(
      variant({
        "dev-vpc": {
          id: "dev-vpc",
          type: "aws.vpc",
          properties: { cidrBlock: "10.1.0.0/16", region: "eu-west-1" },
        },
        "dev-subnet": {
          id: "dev-subnet",
          type: "aws.subnet",
          placement: ["dev-vpc"],
          properties: { cidrBlock: "10.1.2.0/24", availabilityZone: "eu-west-1a" },
        },
      }),
      "detailed",
    );
    const plan = findings(result);
    expect(plan).toContain("LINKED_NETWORKS_OVERLAP");
    expect(plan).not.toContain("NETWORK_OVERLAP");
  });

  it("lets a rule name the connected networks", () => {
    const rules = (peer: string) => ({
      id: "db-sg",
      type: "aws.security-group",
      properties: {
        attachedTo: ["db"],
        rules: [{ direction: "inbound", peer, ports: ["postgresql"] }],
      },
    });
    expect(intent(run(variant({ "db-sg": rules("connected") })), "app-db").verdict).toBe("pass");
    expect(intent(run(variant({ "db-sg": rules("network") })), "app-db").verdict).toBe("fail");
    expect(intent(run(variant({ "db-sg": rules("internet") })), "app-db").verdict).toBe("pass");
  });
});

describe("Azure virtual network peering", () => {
  const vnet = (id: string, space: string) => [
    { id, type: "azure.vnet", properties: { addressSpace: space, location: "westeurope" } },
    {
      id: `${id}-subnet`,
      type: "azure.subnet",
      placement: [id],
      properties: { addressPrefix: space.replace("/16", "/24") },
    },
  ];
  const solution = (peered: boolean): Json => ({
    packs: ["core", "azure"],
    components: [
      ...vnet("hub", "10.0.0.0/16"),
      ...vnet("spoke", "10.1.0.0/16"),
      {
        id: "web",
        type: "azure.vm",
        placement: ["hub-subnet"],
        properties: { endpoint: "private" },
      },
      {
        id: "api",
        type: "azure.vm",
        placement: ["spoke-subnet"],
        properties: { endpoint: "private" },
      },
      {
        id: "spoke-nsg",
        type: "azure.nsg",
        properties: { associations: ["spoke-subnet"], rules: [] },
      },
      ...(peered
        ? [{ id: "peering", type: "azure.vnet-peering", properties: { vnets: ["hub", "spoke"] } }]
        : []),
    ],
    intents: [{ id: "web-api", from: "web", to: "api", action: "invoke", port: "https" }],
  });

  it("needs no routes, and the network security group's base rules allow peered networks", () => {
    const result = run(solution(true));
    expect(intent(result, "web-api")).toMatchObject({ verdict: "pass", network: "private" });
    expect(intent(result, "web-api").codes[0]).toBe("NETWORKS_LINKED");
  });

  it("does not reach a private endpoint in another virtual network without a peering", () => {
    expect(intent(run(solution(false)), "web-api")).toMatchObject({
      verdict: "fail",
      codes: ["ENDPOINT_PRIVATE"],
    });
  });
});
