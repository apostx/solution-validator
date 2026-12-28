import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  analyze,
  type Component,
  checkRequirements,
  createRegistry,
  type Intent,
  parseSolution,
  parseTask,
  type Registry,
} from "../src/index";
import { officialPacks, officialRegistry, testPack } from "./helpers/registry";

/** The fan-out of #99: an order goes through a topic to a fulfilment and an analytics function. */
function fanOut(queues: "shared" | "one-each"): { components: Component[]; intents: Intent[] } {
  const queueOf = { fulfil: "q1", analytics: queues === "shared" ? "q1" : "q2" };
  const receiver = (id: "fulfil" | "analytics", store: string): Component => ({
    id,
    type: "aws.lambda",
    properties: {
      permissions: [
        { resource: queueOf[id], access: "receive" },
        { resource: store, access: "write" },
      ],
    },
  });
  const queueIds = [...new Set(Object.values(queueOf))];
  return {
    components: [
      { id: "customers", type: "core.internet" },
      {
        id: "api",
        type: "aws.api-gateway",
        properties: { routes: [{ path: "/orders", target: "accept" }] },
      },
      {
        id: "accept",
        type: "aws.lambda",
        properties: { permissions: [{ resource: "topic", access: "send" }] },
      },
      {
        id: "topic",
        type: "aws.sns",
        properties: { subscriptions: queueIds.map((queue) => ({ target: queue })) },
      },
      ...queueIds.map((id) => ({ id, type: "aws.sqs" })),
      receiver("fulfil", "orders"),
      receiver("analytics", "events"),
      { id: "orders", type: "aws.dynamodb" },
      { id: "events", type: "aws.s3" },
    ],
    intents: [
      { id: "customers-api", from: "customers", to: "api", action: "invoke", port: "https" },
      { id: "api-accept", from: "api", to: "accept", action: "invoke" },
      { id: "accept-topic", from: "accept", to: "topic", action: "send" },
      ...queueIds.map((queue) => ({
        id: `topic-${queue}`,
        from: "topic",
        to: queue,
        action: "send",
      })),
      { id: "fulfil-queue", from: "fulfil", to: queueOf.fulfil, action: "receive" },
      { id: "analytics-queue", from: "analytics", to: queueOf.analytics, action: "receive" },
      { id: "fulfil-orders", from: "fulfil", to: "orders", action: "write" },
      { id: "analytics-events", from: "analytics", to: "events", action: "write" },
    ],
  };
}

function requirements(
  solution: { components: Component[]; intents: Intent[] },
  reqs: Record<string, unknown>[],
  options: { registry?: Registry; packs?: string[]; assumptions?: AssumptionPolicy } = {},
) {
  const registry = options.registry ?? officialRegistry;
  const packs = options.packs ?? ["core", "aws"];
  const parsed = parseSolution({ schemaVersion: 1, packs, ...solution }, registry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask({ schemaVersion: 1, id: "t", packs, requirements: reqs }, registry);
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions: options.assumptions ?? "pack-defaults" });
  const checked = checkRequirements(parsed.model, result, task.task);
  return (id: string) => {
    const found = checked.requirements.find((requirement) => requirement.requirement === id);
    return {
      verdict: found?.verdict,
      codes: found?.evidence.map((evidence) => evidence.code) ?? [],
      messages: found?.evidence.map((evidence) => evidence.message) ?? [],
    };
  };
}

const toStores = (everyMessage: boolean) => [
  {
    id: "orders",
    type: "reachable",
    from: { type: "core.internet" },
    to: { type: "aws.dynamodb" },
    via: [{ type: "aws.sns" }],
    action: "write",
    ...(everyMessage ? { everyMessage: true } : {}),
  },
  {
    id: "analytics",
    type: "reachable",
    from: { type: "core.internet" },
    to: { type: "aws.s3" },
    via: [{ type: "aws.sns" }],
    action: "write",
    ...(everyMessage ? { everyMessage: true } : {}),
  },
];

describe("every message (Q57, #99)", () => {
  it("fails when two functions share one queue", () => {
    const result = requirements(fanOut("shared"), toStores(true));
    for (const id of ["orders", "analytics"]) {
      expect(result(id).verdict).toBe("fail");
      expect(result(id).codes).toEqual(["MESSAGES_SPLIT"]);
    }
    expect(result("orders").messages[0]).toBe(
      "q1 gives each message to one of analytics, fulfil, so customers → api (customers-api) → accept (api-accept) → topic (accept-topic) → q1 (topic-q1) → fulfil (fulfil-queue) → orders (fulfil-orders) carries only some messages.",
    );
  });

  it("passes without everyMessage, as before", () => {
    const result = requirements(fanOut("shared"), toStores(false));
    expect(result("orders").verdict).toBe("pass");
    expect(result("analytics").verdict).toBe("pass");
  });

  it("passes with a queue per function", () => {
    const result = requirements(fanOut("one-each"), toStores(true));
    expect(result("orders").verdict).toBe("pass");
    expect(result("analytics").verdict).toBe("pass");
    expect(result("orders").codes).toContain("PATH_EVERY_MESSAGE");
  });

  it("does not count receivers whose intents fail", () => {
    const solution = fanOut("shared");
    // Without the receive permission, the analytics function cannot take messages.
    const components = solution.components.map((component) =>
      component.id === "analytics"
        ? { ...component, properties: { permissions: [{ resource: "events", access: "write" }] } }
        : component,
    );
    const result = requirements({ ...solution, components }, toStores(true));
    expect(result("orders").verdict).toBe("pass");
    expect(result("analytics").verdict).toBe("fail");
  });

  it("marks the official queues as giving each message to one receiver", () => {
    const oneReceiver = officialPacks
      .flatMap((pack) => pack.types ?? [])
      .filter((type) => type.traits?.messaging?.delivery === "one-receiver")
      .map((type) => type.id);
    expect(oneReceiver).toEqual(["aws.sqs", "azure.service-bus-queue", "gcp.pubsub-subscription"]);
  });
});

describe("delivery bound to a property", () => {
  const registry = createRegistry([
    ...officialPacks,
    testPack({
      vocabulary: 20,
      requires: { core: "^0.2.0", aws: "^0.24.0" },
      types: [
        {
          id: "acme.bus",
          label: "Bus",
          category: "messaging",
          traits: {
            endpoint: { visibility: "public" },
            messaging: { delivery: { property: "delivery" } },
          },
          accepts: [{ from: { category: "compute" }, actions: ["send", "receive"] }],
          properties: { delivery: { type: "string", enum: ["one-receiver", "every-receiver"] } },
        },
      ],
    }),
  ]);
  const solution = (delivery?: string) => ({
    components: [
      { id: "producer", type: "aws.lambda" },
      { id: "bus", type: "acme.bus", properties: delivery ? { delivery } : {} },
      {
        id: "a",
        type: "aws.lambda",
        properties: { permissions: [{ resource: "table", access: "write" }] },
      },
      { id: "b", type: "aws.lambda" },
      { id: "table", type: "aws.dynamodb" },
    ] as Component[],
    intents: [
      { id: "send", from: "producer", to: "bus", action: "send" },
      { id: "a-bus", from: "a", to: "bus", action: "receive" },
      { id: "b-bus", from: "b", to: "bus", action: "receive" },
      { id: "a-table", from: "a", to: "table", action: "write" },
    ],
  });
  const reqs = [
    {
      id: "a",
      type: "reachable",
      from: { type: "acme.bus" },
      to: { type: "aws.dynamodb" },
      everyMessage: true,
    },
  ];
  const run = (delivery?: string) =>
    requirements(solution(delivery), reqs, { registry, packs: ["core", "aws", "acme"] })("a");

  it("decides by the property", () => {
    expect(run("every-receiver").verdict).toBe("pass");
    expect(run("one-receiver").verdict).toBe("fail");
  });

  it("is undecidable while the delivery is unset and there are several receivers", () => {
    const result = run();
    expect(result.verdict).toBe("undecidable");
    expect(result.messages).toEqual(
      expect.arrayContaining([
        "bus may give each message to only one of a, b.",
        expect.stringContaining("delivery"),
      ]),
    );
    expect(result.codes).toContain("PROPERTY_UNSET");
  });
});
