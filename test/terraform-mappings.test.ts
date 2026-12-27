import { describe, expect, it } from "vitest";
import {
  createRegistry,
  exportTerraform,
  parseSolution,
  type Registry,
  type TerraformResource,
} from "../src/index";
import { officialPacks, officialRegistry, registryErrorCodes, testPack } from "./helpers/registry";

function exported(solution: Record<string, unknown>, registry: Registry = officialRegistry) {
  const parsed = parseSolution({ schemaVersion: 1, intents: [], ...solution }, registry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return exportTerraform(parsed.model);
}

function resource(resources: readonly TerraformResource[], type: string, name?: string) {
  return resources.filter(
    (item) => item.type === type && (name === undefined || item.name === name),
  );
}

const pack = testPack({
  vocabulary: 6,
  types: [
    { id: "acme.box", label: "Box", category: "compute", terraform: { resource: "acme_box" } },
    { id: "acme.bin", label: "Bin", category: "data-store", terraform: { resource: "acme_bin" } },
    {
      id: "acme.hub",
      label: "Hub",
      category: "network",
      properties: {
        key: { type: "string", "x-component-ref": true },
        on: { type: "boolean" },
        regions: { type: "array", items: { type: "string" } },
        links: {
          type: "array",
          items: {
            type: "object",
            properties: { target: { type: "string", "x-component-ref": true } },
          },
        },
      },
      terraform: {
        resource: "acme_hub",
        blocks: [
          {
            name: "outer",
            attributes: {},
            blocks: [
              {
                name: "inner",
                attributes: { key: { reference: "key", attribute: "arn" } },
                requireAny: ["key"],
              },
            ],
            requireAny: ["inner"],
          },
          {
            name: "copy",
            each: "regions",
            attributes: {
              region: { item: true },
              priority: { index: { start: 1, step: 1 } },
            },
          },
        ],
        extra: [
          {
            resource: "acme_link",
            suffix: "link",
            each: "links",
            attributes: {
              name: { index: { start: 1, step: 1 }, prefix: "link-" },
              kind: { typeOf: "target", map: { "acme.box": "box" } },
              target: { reference: "target", attribute: "id" },
            },
            requireAny: ["kind"],
          },
          {
            resource: "acme_switch",
            suffix: "switch",
            where: { on: true },
            attributes: { hub: { self: "id" } },
          },
        ],
      },
    },
  ],
});
const registry = createRegistry([...officialPacks, pack]);

describe("Terraform mappings (Iteration 39)", () => {
  it("nests blocks, reads plain items, maps referenced types and filters extras", () => {
    const result = exported(
      {
        packs: ["acme"],
        components: [
          { id: "box", type: "acme.box" },
          { id: "bin", type: "acme.bin" },
          {
            id: "hub",
            type: "acme.hub",
            properties: {
              key: "box",
              on: true,
              regions: ["west", "north"],
              links: [{ target: "bin" }, { target: "box" }],
            },
          },
        ],
      },
      registry,
    );
    expect(resource(result.resources, "acme_hub")[0]?.blocks).toEqual([
      {
        name: "outer",
        arguments: {},
        blocks: [{ name: "inner", arguments: { key: { ref: "acme_box.box.arn" } } }],
      },
      { name: "copy", arguments: { region: "west", priority: 1 } },
      { name: "copy", arguments: { region: "north", priority: 2 } },
    ]);
    expect(resource(result.resources, "acme_link")).toEqual([
      {
        type: "acme_link",
        name: "hub_link_1",
        component: "hub",
        arguments: { name: "link-1", kind: "box", target: { ref: "acme_box.box.id" } },
        blocks: [],
      },
    ]);
    expect(resource(result.resources, "acme_switch").map((item) => item.name)).toEqual([
      "hub_switch",
    ]);
    expect(result.findings.filter((item) => item.code === "TERRAFORM_ITEM_SKIPPED")).toHaveLength(
      1,
    );
    expect(result.hcl).toContain(
      "  outer {\n    inner {\n      key = acme_box.box.arn\n    }\n  }",
    );
    const json = result.json as { resource: Record<string, Record<string, unknown>> };
    expect(json.resource.acme_hub?.hub).toEqual({
      outer: [{ inner: [{ key: `\${acme_box.box.arn}` }] }],
      copy: [
        { region: "west", priority: 1 },
        { region: "north", priority: 2 },
      ],
    });
  });

  it("leaves out blocks and extras whose conditions do not hold", () => {
    const result = exported(
      { packs: ["acme"], components: [{ id: "hub", type: "acme.hub", properties: { on: false } }] },
      registry,
    );
    expect(resource(result.resources, "acme_hub")[0]?.blocks).toEqual([]);
    expect(resource(result.resources, "acme_switch")).toEqual([]);
  });

  it("checks the fields that nested blocks, where and typeOf name", () => {
    const box = (terraform: unknown) =>
      testPack({
        vocabulary: 6,
        types: [
          {
            id: "acme.box",
            label: "Box",
            category: "compute",
            properties: { tags: { type: "array", items: { type: "string" } } },
            terraform,
          },
        ],
      });
    const errors = (terraform: unknown) => registryErrorCodes([...officialPacks, box(terraform)]);
    expect(
      errors({
        resource: "acme_box",
        blocks: [
          {
            name: "a",
            attributes: {},
            blocks: [{ name: "b", attributes: { x: { property: "missing" } } }],
          },
        ],
      }),
    ).toEqual(["PACK_REFERENCE_UNKNOWN"]);
    expect(
      errors({ resource: "acme_box", extra: [{ resource: "acme_x", where: { missing: true } }] }),
    ).toEqual(["PACK_REFERENCE_UNKNOWN"]);
    expect(
      errors({
        resource: "acme_box",
        attributes: { kind: { typeOf: "tags", map: { "acme.nothing": "x" } } },
      }),
    ).toEqual(["PACK_REFERENCE_UNKNOWN"]);
    expect(
      errors({
        resource: "acme_box",
        blocks: [{ name: "tag", each: "tags", attributes: { value: { item: true } } }],
      }),
    ).toEqual([]);
  });
});

describe("official pack mappings (Iteration 39)", () => {
  it("exports network ACL rules as numbered ingress and egress blocks", () => {
    const result = exported({
      packs: ["core", "aws"],
      components: [
        { id: "vpc", type: "aws.vpc", properties: { cidrBlock: "10.0.0.0/16" } },
        {
          id: "web",
          type: "aws.subnet",
          placement: ["vpc"],
          properties: { cidrBlock: "10.0.1.0/24" },
        },
        {
          id: "app",
          type: "aws.subnet",
          placement: ["vpc"],
          properties: { cidrBlock: "10.0.2.0/24" },
        },
        { id: "server", type: "aws.ec2", placement: ["app"] },
        {
          id: "acl",
          type: "aws.network-acl",
          properties: {
            subnets: ["app"],
            rules: [
              { direction: "inbound", peer: "web", ports: ["https", "8080"] },
              { direction: "inbound", peer: "internet", effect: "deny" },
              { direction: "inbound", peer: "server" },
              { direction: "outbound", peer: "10.0.1.0/24", ports: ["1024-65535"] },
            ],
          },
        },
      ],
    });
    expect(resource(result.resources, "aws_network_acl")[0]?.blocks).toEqual([
      {
        name: "ingress",
        arguments: {
          rule_no: 100,
          action: "allow",
          protocol: "tcp",
          from_port: 443,
          to_port: 443,
          cidr_block: { ref: "aws_subnet.web.cidr_block" },
        },
      },
      {
        name: "ingress",
        arguments: {
          rule_no: 200,
          action: "allow",
          protocol: "tcp",
          from_port: 8080,
          to_port: 8080,
          cidr_block: { ref: "aws_subnet.web.cidr_block" },
        },
      },
      {
        name: "ingress",
        arguments: {
          rule_no: 300,
          action: "deny",
          protocol: "-1",
          from_port: 0,
          to_port: 0,
          cidr_block: "0.0.0.0/0",
        },
      },
      {
        name: "egress",
        arguments: {
          rule_no: 100,
          action: "allow",
          protocol: "tcp",
          from_port: 1024,
          to_port: 65535,
          cidr_block: "10.0.1.0/24",
        },
      },
    ]);
    expect(
      result.findings
        .filter((item) => item.code === "TERRAFORM_ITEM_SKIPPED")
        .map((item) => item.message),
    ).toHaveLength(1);
  });

  it("exports S3 versioning only when it is on", () => {
    const names = (versioning: boolean) =>
      resource(
        exported({
          packs: ["core", "aws"],
          components: [{ id: "bucket", type: "aws.s3", properties: { versioning } }],
        }).resources,
        "aws_s3_bucket_versioning",
      ).map((item) => [item.name, item.blocks]);
    expect(names(true)).toEqual([
      [
        "bucket_versioning",
        [{ name: "versioning_configuration", arguments: { status: "Enabled" } }],
      ],
    ]);
    expect(names(false)).toEqual([]);
  });

  it("exports a Cosmos DB geo_location block for every location", () => {
    const [account] = resource(
      exported({
        packs: ["core", "azure"],
        components: [
          {
            id: "orders",
            type: "azure.cosmos-db",
            properties: { location: "westeurope", additionalLocations: ["northeurope", "eastus"] },
          },
        ],
      }).resources,
      "azurerm_cosmosdb_account",
    );
    expect(account?.blocks.filter((block) => block.name === "geo_location")).toEqual([
      {
        name: "geo_location",
        arguments: { location: "westeurope", failover_priority: 0 },
      },
      { name: "geo_location", arguments: { location: "northeurope", failover_priority: 1 } },
      { name: "geo_location", arguments: { location: "eastus", failover_priority: 2 } },
    ]);
  });

  it("exports Service Bus forwarding subscriptions and Traffic Manager endpoints", () => {
    const result = exported({
      packs: ["core", "azure"],
      components: [
        { id: "orders", type: "azure.service-bus-queue" },
        {
          id: "events",
          type: "azure.service-bus-topic",
          properties: { forwarding: [{ target: "orders" }] },
        },
        { id: "fn-we", type: "azure.function-app" },
        { id: "apim", type: "azure.api-management" },
        {
          id: "tm",
          type: "azure.traffic-manager-profile",
          properties: {
            priorityRouting: true,
            endpoints: [{ target: "apim" }, { target: "fn-we" }],
          },
        },
      ],
    });
    expect(resource(result.resources, "azurerm_servicebus_subscription")[0]?.arguments).toEqual({
      name: "forward-1",
      topic_id: { ref: "azurerm_servicebus_topic.events.id" },
      max_delivery_count: { ref: "var.servicebus_max_delivery_count" },
      forward_to: { ref: "azurerm_servicebus_queue.orders.name" },
    });
    expect(result.variables.map((variable) => variable.name)).toContain(
      "servicebus_max_delivery_count",
    );
    expect(resource(result.resources, "azurerm_traffic_manager_azure_endpoint")).toEqual([
      {
        type: "azurerm_traffic_manager_azure_endpoint",
        name: "tm_endpoint_1",
        component: "tm",
        arguments: {
          name: "endpoint-1",
          profile_id: { ref: "azurerm_traffic_manager_profile.tm.id" },
          target_resource_id: { ref: "azurerm_linux_function_app.fn-we.id" },
          priority: 1,
          weight: 1,
        },
        blocks: [],
      },
    ]);
    expect(
      result.findings
        .filter((item) => item.code === "TERRAFORM_ITEM_SKIPPED")
        .map((item) => item.subjects),
    ).toEqual([["tm"]]);
  });
});
