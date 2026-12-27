import { describe, expect, it } from "vitest";
import {
  type AccessReport,
  type AssumptionPolicy,
  analyze,
  type Component,
  createRegistry,
  type Intent,
  parseSolution,
  type Registry,
} from "../src/index";
import { officialPacks, officialRegistry, testPack } from "./helpers/registry";

function connectivity(
  components: Component[],
  intents: Intent[],
  options: { registry?: Registry; packs?: string[]; assumptions?: AssumptionPolicy } = {},
) {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: options.packs ?? ["core", "aws"], components, intents },
    options.registry ?? officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const result = analyze(parsed.model, { assumptions: options.assumptions ?? "pack-defaults" });
  const access = result.analyses.find((report) => report.id === "access") as AccessReport;
  return (intent: string) => {
    const result = access.intents.find((candidate) => candidate.intent === intent);
    const check = result?.checks.find((candidate) => candidate.check === "connectivity");
    return {
      verdict: check?.verdict,
      codes: check?.evidence.map((evidence) => evidence.code) ?? [],
      messages: check?.evidence.map((evidence) => evidence.message) ?? [],
      network: result?.network,
    };
  };
}

describe("security groups on one component (Q55)", () => {
  const network: Component[] = [
    { id: "users", type: "core.internet" },
    { id: "vpc", type: "aws.vpc", properties: { cidrBlock: "10.0.0.0/16" } },
    {
      id: "public",
      type: "aws.subnet",
      placement: ["vpc"],
      properties: { cidrBlock: "10.0.1.0/24" },
    },
    { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
    {
      id: "rt",
      type: "aws.route-table",
      properties: {
        routes: [{ destination: "internet", gateway: "igw" }],
        associations: ["public"],
      },
    },
    { id: "web", type: "aws.ec2", placement: ["public"], properties: { endpoint: "public" } },
  ];
  const group = (id: string, port: string): Component => ({
    id,
    type: "aws.security-group",
    properties: {
      attachedTo: ["web"],
      rules: [{ direction: "inbound", peer: "internet", ports: [port] }],
    },
  });
  const intents: Intent[] = [
    { id: "https", from: "users", to: "web", port: "https" },
    { id: "ssh", from: "users", to: "web", port: "ssh" },
    { id: "http", from: "users", to: "web", port: "http" },
  ];

  it("allows what any of the groups allows", () => {
    const result = connectivity(
      [...network, group("sg-https", "https"), group("sg-ssh", "ssh")],
      intents,
    );
    expect(result("https").verdict).toBe("pass");
    expect(result("ssh").verdict).toBe("pass");
    expect(result("https").messages).toContain(
      "sg-https, sg-ssh are filters of type aws.security-group on web; their rules are evaluated together.",
    );
    expect(result("https").messages).toContain(
      "sg-https allows inbound traffic with users (rule 0).",
    );
  });

  it("denies what none of them allows, naming them all", () => {
    const result = connectivity(
      [...network, group("sg-https", "https"), group("sg-ssh", "ssh")],
      intents,
    );
    expect(result("http").verdict).toBe("fail");
    expect(result("http").messages).toContain(
      "No rule of sg-https, sg-ssh matches inbound traffic with users; their default denies it.",
    );
  });

  it("evaluates a single group as before", () => {
    const result = connectivity([...network, group("sg-https", "https")], intents);
    expect(result("https").verdict).toBe("pass");
    expect(result("ssh").verdict).toBe("fail");
    expect(result("https").codes).not.toContain("FILTERS_COMBINED");
  });
});

/** A provider whose firewall rules have priorities, and whose networks may reach its services. */
const firewallRuleProperties = {
  rules: {
    type: "array",
    items: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["inbound", "outbound"] },
        peer: { type: "string" },
        ports: { type: "array", items: { type: "string" } },
        effect: { type: "string", enum: ["allow", "deny"] },
      },
      required: ["direction", "peer"],
    },
  },
  targets: { type: "array", items: { type: "string", "x-component-ref": true } },
  priority: { type: "integer" },
};

const acme = createRegistry([
  ...officialPacks,
  testPack({
    vocabulary: 21,
    types: [
      {
        id: "acme.network",
        label: "Network",
        category: "network",
        traits: {
          zone: { directInternet: true, privateServiceAccess: { property: "privateAccess" } },
        },
        properties: { privateAccess: { type: "boolean", default: false } },
      },
      {
        id: "acme.subnet",
        label: "Subnet",
        category: "network",
        traits: { zone: { privateServiceAccess: { property: "privateAccess" } } },
        properties: { privateAccess: { type: "boolean", default: false } },
      },
      { id: "acme.segment", label: "Segment", category: "network", traits: { zone: {} } },
      {
        id: "acme.vm",
        label: "VM",
        category: "compute",
        traits: {
          endpoint: { visibility: { property: "endpoint" } },
          principal: { grants: { property: "permissions" } },
        },
        accepts: [{ actions: ["connect", "invoke"], ports: ["http", "https", "ssh"] }],
        properties: {
          endpoint: { type: "string", enum: ["public", "private"], default: "private" },
          permissions: {
            type: "array",
            default: [],
            items: {
              type: "object",
              properties: {
                resource: { type: "string", "x-component-ref": true },
                access: { type: "string", enum: ["read", "write"] },
              },
              required: ["resource", "access"],
            },
          },
        },
      },
      {
        id: "acme.firewall-rule",
        label: "Firewall rule",
        category: "network",
        traits: {
          "traffic-filter": {
            stateful: true,
            attachTo: ["component", "zone"],
            rules: { property: "rules" },
            targets: { property: "targets" },
            priority: { property: "priority" },
            default: { inbound: "deny", outbound: "allow" },
          },
        },
        properties: firewallRuleProperties,
      },
      ...[true, false].map((members) => ({
        id: members ? "acme.member-rule" : "acme.instance-rule",
        label: members ? "Member rule" : "Instance rule",
        category: "network",
        traits: {
          "traffic-filter": {
            stateful: true,
            attachTo: ["component"],
            rules: { property: "rules" },
            targets: { property: "targets" },
            priority: { property: "priority" },
            default: { inbound: "deny", outbound: "allow" },
            ...(members ? { zoneMembers: true } : {}),
          },
        },
        properties: firewallRuleProperties,
      })),
      {
        id: "acme.database",
        label: "Database",
        category: "data-store",
        traits: {
          endpoint: { visibility: "public", ports: ["https"], privateServiceAccess: false },
        },
        accepts: [{ from: { category: "compute" }, actions: ["read", "write"] }],
      },
      {
        id: "acme.storage",
        label: "Storage",
        category: "data-store",
        traits: {
          endpoint: { visibility: "public", ports: ["https"] },
          "access-controlled": { levels: { read: ["read"], write: ["write"] } },
        },
        accepts: [{ from: { category: "compute" }, actions: ["read", "write"] }],
      },
    ],
  }),
]);

function acmeConnectivity(
  components: Component[],
  intents: Intent[],
  assumptions?: AssumptionPolicy,
) {
  return connectivity(components, intents, {
    registry: acme,
    packs: ["core", "aws", "acme"],
    ...(assumptions ? { assumptions } : {}),
  });
}

const acmeNetwork = (subnet: Record<string, unknown> = {}, network: Record<string, unknown> = {}) =>
  [
    { id: "users", type: "core.internet" },
    { id: "net", type: "acme.network", properties: network },
    { id: "sub", type: "acme.subnet", placement: ["net"], properties: subnet },
    {
      id: "vm",
      type: "acme.vm",
      placement: ["sub"],
      properties: { endpoint: "public", permissions: [{ resource: "files", access: "read" }] },
    },
    { id: "files", type: "acme.storage" },
  ] as Component[];

const rule = (
  id: string,
  priority: number | undefined,
  effect: "allow" | "deny",
  targets = ["vm"],
): Component => ({
  id,
  type: "acme.firewall-rule",
  properties: {
    targets,
    rules: [{ direction: "inbound", peer: "internet", ports: ["https"], effect }],
    ...(priority === undefined ? {} : { priority }),
  },
});

describe("filter priorities (Q55)", () => {
  const intents: Intent[] = [{ id: "in", from: "users", to: "vm", port: "https" }];

  it("lets the lower priority decide", () => {
    const allowFirst = acmeConnectivity(
      [...acmeNetwork(), rule("allow-web", 1000, "allow"), rule("deny-all", 65000, "deny")],
      intents,
    );
    expect(allowFirst("in").verdict).toBe("pass");
    const denyFirst = acmeConnectivity(
      [...acmeNetwork(), rule("allow-web", 1000, "allow"), rule("deny-all", 900, "deny")],
      intents,
    );
    expect(denyFirst("in").verdict).toBe("fail");
    expect(denyFirst("in").messages).toContain(
      "deny-all denies inbound traffic with users (rule 0).",
    );
  });

  it("puts deny before allow at equal priorities, whatever the ids", () => {
    const result = acmeConnectivity(
      [...acmeNetwork(), rule("a-allow", 1000, "allow"), rule("z-deny", 1000, "deny")],
      intents,
    );
    expect(result("in").verdict).toBe("fail");
  });

  it("is undecidable while a priority is unknown", () => {
    const components = [
      ...acmeNetwork(),
      rule("allow-web", 1000, "allow"),
      rule("deny-all", undefined, "deny"),
    ];
    expect(acmeConnectivity(components, intents, "strict")("in").verdict).toBe("undecidable");
    // A single filter needs no priority.
    const single = [...acmeNetwork(), rule("allow-web", undefined, "allow")];
    expect(acmeConnectivity(single, intents, "strict")("in").verdict).toBe("pass");
  });

  it("evaluates filters on a zone together, apart from those on the component", () => {
    const components = [
      ...acmeNetwork(),
      { id: "other", type: "acme.subnet", placement: ["net"] },
      { id: "client", type: "acme.vm", placement: ["other"] },
      rule("zone-allow", 1000, "allow", ["sub"]),
      rule("zone-deny", 2000, "deny", ["sub"]),
      rule("vm-deny", 500, "deny"),
    ].map((component) =>
      component.type === "acme.firewall-rule"
        ? {
            ...component,
            properties: {
              ...component.properties,
              rules: [
                {
                  direction: "inbound",
                  peer: "network",
                  ports: ["https"],
                  effect: component.id.endsWith("allow") ? "allow" : "deny",
                },
              ],
            },
          }
        : component,
    ) as Component[];
    const result = acmeConnectivity(components, [
      { id: "east-west", from: "client", to: "vm", port: "https" },
    ]);
    // The zone's rules allow the traffic together; the rule on the component still denies it.
    expect(result("east-west").verdict).toBe("fail");
    expect(result("east-west").messages).toEqual(
      expect.arrayContaining([
        "zone-allow, zone-deny are filters of type acme.firewall-rule on sub; their rules are evaluated together.",
        "zone-allow allows inbound traffic with client (rule 0).",
        "vm-deny denies inbound traffic with client (rule 0).",
      ]),
    );
  });
});

describe("private service access (Q56)", () => {
  const read: Intent[] = [{ id: "read", from: "vm", to: "files", action: "read" }];
  const privateVm = (components: Component[]) =>
    components.map((component) =>
      component.id === "vm"
        ? { ...component, properties: { ...component.properties, endpoint: "private" } }
        : component,
    );

  it("lets components without an external address reach the provider's services", () => {
    expect(acmeConnectivity(privateVm(acmeNetwork()), read)("read").verdict).toBe("fail");
    const result = acmeConnectivity(privateVm(acmeNetwork({ privateAccess: true })), read);
    expect(result("read").verdict).toBe("pass");
    expect(result("read").network).toBe("private");
    expect(result("read").messages).toContain(
      "sub reaches files privately: it has private access to its provider's services.",
    );
  });

  it("is inherited from the network, unless a nearer zone declares it", () => {
    const inSegment = (network: Record<string, unknown>) =>
      privateVm(acmeNetwork({}, network)).map((component) =>
        component.id === "sub" ? { ...component, type: "acme.segment", properties: {} } : component,
      );
    expect(acmeConnectivity(inSegment({ privateAccess: true }), read)("read").verdict).toBe("pass");
    expect(acmeConnectivity(inSegment({}), read)("read").verdict).toBe("fail");
    const off = acmeConnectivity(privateVm(acmeNetwork({}, { privateAccess: true })), read);
    expect(off("read").verdict).toBe("fail");
  });

  it("does not reach other providers' services or the internet", () => {
    const components = [
      ...privateVm(acmeNetwork({ privateAccess: true })),
      { id: "bucket", type: "aws.s3" },
    ].map((component) =>
      component.id === "vm"
        ? {
            ...component,
            properties: {
              ...component.properties,
              permissions: [{ resource: "files", access: "read" }],
            },
          }
        : component,
    ) as Component[];
    const result = acmeConnectivity(components, [
      { id: "aws", from: "vm", to: "bucket", action: "read" },
      { id: "out", from: "vm", to: "users", port: "https" },
    ]);
    expect(result("aws").verdict).toBe("fail");
    expect(result("out").verdict).toBe("fail");
  });

  it("still applies filters", () => {
    const egress: Component = {
      id: "no-egress",
      type: "acme.firewall-rule",
      properties: {
        targets: ["vm"],
        rules: [{ direction: "outbound", peer: "any", effect: "deny" }],
      },
    };
    const result = acmeConnectivity(
      [...privateVm(acmeNetwork({ privateAccess: true })), egress],
      read,
    );
    expect(result("read").verdict).toBe("fail");
    expect(result("read").codes).toContain("PRIVATE_SERVICE_ACCESS");
  });
});

describe("filters for every component of a zone (Q60)", () => {
  const memberRule = (
    id: string,
    priority: number,
    effect: "allow" | "deny",
    targets: string[],
  ) => ({
    ...rule(id, priority, effect, targets),
    type: "acme.member-rule",
  });
  const intents: Intent[] = [{ id: "in", from: "users", to: "vm", port: "https" }];

  it("applies to components placed in a zone it targets, at any depth, with their own filters", () => {
    const allowFirst = acmeConnectivity(
      [
        ...acmeNetwork(),
        memberRule("net-allow", 1000, "allow", ["net"]),
        memberRule("vm-deny", 2000, "deny", ["vm"]),
      ],
      intents,
    );
    expect(allowFirst("in").verdict).toBe("pass");
    expect(allowFirst("in").messages).toContain(
      "net-allow, vm-deny are filters of type acme.member-rule on vm; their rules are evaluated together.",
    );
    const denyFirst = acmeConnectivity(
      [
        ...acmeNetwork(),
        memberRule("net-allow", 3000, "allow", ["net"]),
        memberRule("vm-deny", 2000, "deny", ["vm"]),
      ],
      intents,
    );
    expect(denyFirst("in").verdict).toBe("fail");
  });

  it("does not apply to components outside the zones it targets", () => {
    const components = [
      ...acmeNetwork(),
      { id: "other", type: "acme.subnet", placement: ["net"] },
      { id: "client", type: "acme.vm", placement: ["other"], properties: { endpoint: "public" } },
      memberRule("sub-allow", 1000, "allow", ["sub"]),
    ] as Component[];
    const result = acmeConnectivity(components, [
      ...intents,
      { id: "other-in", from: "users", to: "client", port: "https" },
    ]);
    expect(result("in").verdict).toBe("pass");
    expect(result("other-in").verdict).toBe("pass");
    expect(result("other-in").codes).not.toContain("FILTER_ALLOWS");
  });

  it("is valid only for filters that declare it", () => {
    const findings = (type: string) => {
      const parsed = parseSolution(
        {
          schemaVersion: 1,
          packs: ["core", "aws", "acme"],
          components: [
            ...acmeNetwork(),
            { ...rule("zone-rule", 1000, "allow", ["sub"]), type },
          ] as Component[],
          intents: [],
        },
        acme,
      );
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
      const report = analyze(parsed.model).analyses.find((r) => r.id === "model-validity");
      return report?.id === "model-validity" ? report.findings.map((f) => f.code) : [];
    };
    expect(findings("acme.member-rule")).toEqual([]);
    expect(findings("acme.instance-rule")).toEqual(["NETWORK_REFERENCE_INVALID"]);
  });
});

describe("endpoints that private service access does not reach (Q61)", () => {
  const withDatabase = (endpoint: "public" | "private") =>
    [
      ...acmeNetwork({ privateAccess: true }).map((component) =>
        component.id === "vm"
          ? { ...component, properties: { ...component.properties, endpoint } }
          : component,
      ),
      { id: "db", type: "acme.database" },
    ] as Component[];
  const read: Intent[] = [
    { id: "db", from: "vm", to: "db", action: "read" },
    { id: "files", from: "vm", to: "files", action: "read" },
  ];

  it("needs a way out for a service whose type opts out", () => {
    const result = acmeConnectivity(withDatabase("private"), read);
    expect(result("db").verdict).toBe("fail");
    expect(result("db").messages).toContain(
      "sub has private access to its provider's services, but not to db, which needs a way out.",
    );
    expect(result("files").codes).toContain("PRIVATE_SERVICE_ACCESS");
  });

  it("passes through another way out, with the same evidence", () => {
    const result = acmeConnectivity(withDatabase("public"), read);
    expect(result("db").verdict).toBe("pass");
    expect(result("db").codes).toEqual(
      expect.arrayContaining(["PRIVATE_SERVICE_ACCESS_EXCLUDED", "DIRECT_INTERNET"]),
    );
  });
});
