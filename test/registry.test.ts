import { describe, expect, it } from "vitest";
import { satisfies } from "../src/core/semver";
import { createRegistry, RegistryError } from "../src/index";
import { officialPacks, officialRegistry, registryErrorCodes, testPack } from "./helpers/registry";

describe("createRegistry", () => {
  it("loads the official packs", () => {
    expect(officialRegistry.packs.map((pack) => `${pack.id}@${pack.version}`)).toEqual([
      "aws@0.27.0",
      "azure@0.17.0",
      "core@0.2.9",
      "gcp@0.5.0",
      "onprem@0.8.0",
    ]);
    expect(officialRegistry.types.map((type) => type.id)).toEqual([
      "core.internet",
      "aws.api-gateway",
      "aws.lambda",
      "aws.dynamodb",
      "aws.s3",
      "aws.sqs",
      "aws.sns",
      "aws.eventbridge",
      "aws.kinesis",
      "aws.firehose",
      "aws.vpc",
      "aws.subnet",
      "aws.internet-gateway",
      "aws.egress-only-internet-gateway",
      "aws.nat-gateway",
      "aws.route-table",
      "aws.security-group",
      "aws.network-acl",
      "aws.autoscaling-group",
      "aws.route53-record",
      "aws.cloudfront",
      "aws.alb",
      "aws.ec2",
      "aws.rds",
      "aws.elasticache",
      "aws.dax",
      "aws.ecs-service",
      "aws.eks-cluster",
      "aws.efs",
      "aws.kms-key",
      "aws.secret",
      "aws.cognito-user-pool",
      "aws.backup-plan",
      "aws.gateway-endpoint",
      "aws.interface-endpoint",
      "aws.vpc-peering",
      "aws.transit-gateway",
      "aws.vpn-gateway",
      "aws.vpn-connection",
      "aws.direct-connect",
      "azure.function-app",
      "azure.api-management",
      "azure.cosmos-db",
      "azure.blob-storage",
      "azure.service-bus-queue",
      "azure.service-bus-topic",
      "azure.event-hub",
      "azure.event-grid-topic",
      "azure.sql-database",
      "azure.redis-cache",
      "azure.file-share",
      "azure.key-vault-key",
      "azure.key-vault-secret",
      "azure.recovery-services-vault",
      "azure.entra-id",
      "azure.vnet",
      "azure.subnet",
      "azure.nsg",
      "azure.nat-gateway",
      "azure.route-table",
      "azure.firewall",
      "azure.private-endpoint",
      "azure.vnet-peering",
      "azure.virtual-network-gateway",
      "azure.vpn-connection",
      "azure.expressroute-circuit",
      "azure.vm",
      "azure.vm-scale-set",
      "azure.aks-cluster",
      "azure.application-gateway",
      "azure.load-balancer",
      "azure.traffic-manager-profile",
      "azure.front-door",
      "azure.dns-record",
      "onprem.network",
      "onprem.vlan",
      "onprem.firewall",
      "onprem.wan-link",
      "onprem.router",
      "onprem.server",
      "onprem.server-cluster",
      "onprem.load-balancer",
      "onprem.database",
      "onprem.message-broker",
      "onprem.directory",
      "gcp.vpc-network",
      "gcp.subnet",
      "gcp.firewall-rule",
      "gcp.cloud-nat",
      "gcp.compute-instance",
      "gcp.cloud-run-service",
      "gcp.cloud-function",
      "gcp.firestore",
      "gcp.storage-bucket",
      "gcp.pubsub-topic",
      "gcp.pubsub-subscription",
      "gcp.cloud-sql",
      "gcp.kms-key",
      "gcp.secret",
      "gcp.load-balancer",
      "gcp.dns-record",
    ]);
    expect(officialRegistry.getType("aws.lambda")?.category).toBe("compute");
    expect(officialRegistry.getAction("invoke")?.pack).toBe("core");
    expect(officialRegistry.getPort("https")?.port).toBe(443);
  });

  it("declares the trait vocabulary the official packs use", () => {
    // The vocabulary version that introduced each trait or parameter, from version 4 on.
    const introduced: Record<string, number> = {
      redundancy: 4,
      "zone.failureDomain": 4,
      "zone.directInternet": 5,
      "gateway.implicit": 5,
      "traffic-filter.baseRules": 5,
      "redundancy.domains": 5,
      "zone.ipv6AddressSpace": 6,
      "gateway.families": 6,
      encryption: 7,
      authenticator: 8,
      "endpoint.authentication": 8,
      "zone.region": 9,
      "redundancy.region": 9,
      "redundancy.global": 9,
      "redundancy.replicas": 9,
      "redundancy.replicaOf": 9,
      "redundancy.replicaRegions": 9,
      "forwarder.healthCheckField": 10,
      "forwarder.ordered": 10,
      backup: 11,
      "zone.defaultFilter": 12,
      "gateway.translates": 12,
      "forwarder.healthChecks": 13,
      controls: 14,
      "network-link": 15,
      "network-link.hub": 16,
      "network-link.ends": 16,
      "network-link.overInternet": 16,
      "network-link.transit": 16,
      "router.propagates": 16,
      "private-endpoint": 17,
      key: 17,
      "encryption.keyUsedBy": 18,
      "traffic-filter.priority": 19,
      "zone.privateServiceAccess": 19,
      messaging: 20,
      "endpoint.privateServiceAccess": 21,
      "traffic-filter.zoneMembers": 21,
      "redundancy.reachedThrough": 23,
    };
    for (const pack of officialPacks as {
      id: string;
      vocabulary: number;
      types?: unknown[];
      ports?: { encrypted?: boolean }[];
    }[]) {
      // Vocabulary 24 added encrypted ports.
      let needed = (pack.ports ?? []).some((port) => port.encrypted !== undefined) ? 24 : 1;
      for (const type of (pack.types ?? []) as {
        traits?: Record<string, object>;
        properties?: object;
      }[]) {
        // Vocabulary 22 added the x-component-types property-schema keyword.
        if (JSON.stringify(type.properties ?? {}).includes('"x-component-types"')) {
          needed = Math.max(needed, 22);
        }
        for (const [trait, parameters] of Object.entries(type.traits ?? {})) {
          needed = Math.max(needed, introduced[trait] ?? 1);
          for (const parameter of Object.keys(parameters)) {
            needed = Math.max(needed, introduced[`${trait}.${parameter}`] ?? 1);
          }
        }
      }
      expect({ pack: pack.id, vocabulary: pack.vocabulary >= needed }).toEqual({
        pack: pack.id,
        vocabulary: true,
      });
    }
  });

  it("does not depend on the order of the packs", () => {
    const reversed = createRegistry([...officialPacks].reverse());
    expect(reversed.packs).toEqual(officialRegistry.packs);
    expect(reversed.getType("aws.s3")).toEqual(officialRegistry.getType("aws.s3"));
  });

  it("does not keep references to the input", () => {
    const pack = testPack();
    const registry = createRegistry([officialPacks[0], pack]);
    const [type] = pack.types as { label: string }[];
    if (type) type.label = "Changed";
    expect(registry.getType("acme.box")?.label).toBe("Box");
  });

  it("resolves required packs transitively", () => {
    const registry = createRegistry([...officialPacks, testPack({ requires: { aws: "^0.27.0" } })]);
    expect(registry.resolvePacks(["acme"])).toEqual(["acme", "aws", "core"]);
    expect(registry.resolvePacks(["unknown"])).toEqual([]);
  });

  it("indexes controls and lets packs define their own", () => {
    const registry = createRegistry([
      ...officialPacks,
      testPack({
        vocabulary: 14,
        controls: [{ id: "acme.shiny", label: "Shiny" }],
        types: [
          {
            id: "acme.box",
            label: "Box",
            category: "data-store",
            traits: { controls: { "acme.shiny": true, versioning: { property: "versioning" } } },
            properties: { versioning: { type: "boolean" } },
          },
        ],
      }),
    ]);
    expect(registry.controls.map((control) => `${control.pack}:${control.id}`)).toEqual([
      "core:encryption-in-transit",
      "core:versioning",
      "core:access-logging",
      "core:deletion-protection",
      "core:web-application-firewall",
      "core:dead-letter-queue",
      "core:rotation",
      "acme:acme.shiny",
    ]);
    expect(registry.getControl("versioning")?.label).toBe("Versioning");
  });

  it("throws a RegistryError with findings", () => {
    expect(() => createRegistry([{ id: "broken" }])).toThrow(RegistryError);
    expect(registryErrorCodes([{ id: "broken" }])).toContain("SCHEMA_REQUIRED");
  });

  it.each([
    ["a pack loaded twice", [officialPacks[0], officialPacks[0]], "PACK_DUPLICATE"],
    [
      "a newer vocabulary",
      [officialPacks[0], testPack({ vocabulary: 99 })],
      "PACK_VOCABULARY_UNSUPPORTED",
    ],
    ["a missing required pack", [testPack()], "PACK_REQUIREMENT_MISSING"],
    [
      "an incompatible required pack",
      [officialPacks[0], testPack({ requires: { core: "^1.0.0" } })],
      "PACK_REQUIREMENT_VERSION",
    ],
    [
      "a type outside the namespace",
      [
        officialPacks[0],
        testPack({ types: [{ id: "other.box", label: "Box", category: "compute" }] }),
      ],
      "PACK_NAMESPACE",
    ],
    [
      "an unprefixed action outside core",
      [officialPacks[0], testPack({ actions: [{ id: "launch", label: "Launch" }] })],
      "PACK_NAMESPACE",
    ],
    [
      "a duplicate definition",
      [
        officialPacks[0],
        testPack({
          actions: [
            { id: "acme.x", label: "X" },
            { id: "acme.x", label: "X" },
          ],
        }),
      ],
      "PACK_DEFINITION_DUPLICATE",
    ],
    [
      "an unknown category",
      [officialPacks[0], testPack({ types: [{ id: "acme.box", label: "Box", category: "nope" }] })],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "a category of a pack that is not required",
      [
        ...officialPacks,
        testPack({ requires: {}, types: [{ id: "acme.box", label: "Box", category: "compute" }] }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "an unknown action in accepts",
      [
        officialPacks[0],
        testPack({
          types: [
            { id: "acme.box", label: "Box", category: "compute", accepts: [{ actions: ["fly"] }] },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "an unknown trait in a selector",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              accepts: [{ from: { trait: "magic" } }],
            },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "an unknown filter type in a default filter",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.net",
              label: "Net",
              category: "network",
              traits: { zone: { defaultFilter: { type: "acme.nope", rules: [] } } },
            },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "an unknown peer in a default filter rule",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.net",
              label: "Net",
              category: "network",
              traits: {
                zone: {
                  defaultFilter: {
                    type: "acme.net",
                    rules: [{ direction: "inbound", peer: "friends" }],
                  },
                },
              },
            },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "a binding to an undeclared property",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              traits: { endpoint: { visibility: { property: "exposure" } } },
            },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "a binding to an unsuitable property",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              traits: { principal: { grants: { property: "grants" } } },
              properties: { grants: { type: "array", items: { type: "string" } } },
            },
          ],
        }),
      ],
      "PACK_BINDING_MISMATCH",
    ],
    [
      "a control that no visible pack defines",
      [
        officialPacks[0],
        testPack({
          vocabulary: 14,
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "data-store",
              traits: { controls: { "acme.shiny": true } },
            },
          ],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
    [
      "a control bound to a property that is not a boolean",
      [
        officialPacks[0],
        testPack({
          vocabulary: 14,
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "data-store",
              traits: { controls: { versioning: { property: "versioning" } } },
              properties: { versioning: { type: "string" } },
            },
          ],
        }),
      ],
      "PACK_BINDING_MISMATCH",
    ],
    [
      "a health check field that is not a boolean",
      [
        officialPacks[0],
        testPack({
          vocabulary: 10,
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "edge",
              traits: { forwarder: { routes: { property: "routes" }, healthCheckField: "check" } },
              properties: {
                routes: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      target: { type: "string", "x-component-ref": true },
                      check: { type: "string" },
                    },
                  },
                },
              },
            },
          ],
        }),
      ],
      "PACK_BINDING_MISMATCH",
    ],
    [
      "an enum binding with an unknown value",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              traits: { endpoint: { visibility: { property: "exposure" } } },
              properties: { exposure: { type: "string", enum: ["public", "everywhere"] } },
            },
          ],
        }),
      ],
      "PACK_BINDING_MISMATCH",
    ],
    [
      "an invalid default",
      [
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              properties: { size: { type: "integer", minimum: 1, default: 0 } },
            },
          ],
        }),
      ],
      "PACK_PROPERTY_DEFAULT_INVALID",
    ],
    [
      "an undeclared required property",
      [
        officialPacks[0],
        testPack({
          types: [{ id: "acme.box", label: "Box", category: "compute", required: ["size"] }],
        }),
      ],
      "PACK_REFERENCE_UNKNOWN",
    ],
  ])("rejects %s", (_name, packs, code) => {
    expect(registryErrorCodes(packs)).toContain(code);
  });

  it("reports pack schema violations with paths", () => {
    try {
      createRegistry([
        officialPacks[0],
        testPack({
          types: [
            {
              id: "acme.box",
              label: "Box",
              category: "compute",
              properties: { size: { type: "string", default: 5 } },
            },
          ],
        }),
      ]);
      expect.unreachable();
    } catch (error) {
      expect((error as RegistryError).findings.map((finding) => finding.message)).toEqual([
        "/types/0/properties/size/default must be of type string.",
      ]);
    }
  });
});

describe("satisfies", () => {
  it.each([
    ["0.1.0", "0.1.0", true],
    ["0.1.1", "0.1.0", false],
    ["0.1.5", "^0.1.0", true],
    ["0.2.0", "^0.1.0", false],
    ["0.0.9", "^0.1.0", false],
    ["1.4.0", "^1.2.0", true],
    ["2.0.0", "^1.2.0", false],
    ["0.0.3", "^0.0.3", true],
    ["0.0.4", "^0.0.3", false],
    ["1.0.0-beta", "^1.0.0", false],
    ["1.0.0", "^1.0.0-beta", true],
  ])("%s satisfies %s: %s", (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected);
  });
});
