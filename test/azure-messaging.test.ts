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
  readFileSync(new URL("./fixtures/solutions/valid-azure-messaging.json", import.meta.url), "utf8"),
) as { packs: string[]; components: Json[]; intents: Json[] };

function parse(solution: Json) {
  const parsed = parseSolution({ schemaVersion: 1, ...solution }, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return parsed.model;
}

function run(solution: Json): AnalysisResult {
  return analyze(parse(solution), { assumptions: "strict" });
}

function intent(result: AnalysisResult, id: string) {
  const access = result.analyses.find((report) => report.id === "access");
  const found =
    access?.id === "access" ? access.intents.find((item) => item.intent === id) : undefined;
  const check = (name: string) => found?.checks.find((item) => item.check === name);
  return {
    verdict: found?.verdict,
    check: (name: string) => check(name)?.verdict,
    codes: (name: string) => check(name)?.evidence.map((item) => item.code) ?? [],
  };
}

function findings(result: AnalysisResult) {
  return result.analyses.flatMap((report) => ("findings" in report ? report.findings : []));
}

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

function withProperties(id: string, properties: Json): Json {
  const base = fixture.components.find((item) => item.id === id);
  if (!base) throw new Error(id);
  return { ...base, properties: { ...(base.properties as Json), ...properties } };
}

function requirement(solution: Json, body: Json) {
  const model = parse(solution);
  const task = parseTask(
    { schemaVersion: 1, id: "t", packs: ["core", "azure"], requirements: [{ id: "r", ...body }] },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(model, { assumptions: "strict" });
  const [result] = checkRequirements(model, analysis, task.task).requirements;
  return { verdict: result?.verdict, codes: result?.evidence.map((item) => item.code) ?? [] };
}

describe("Azure messaging and data", () => {
  it("passes every intent of the fixture", () => {
    const result = run(fixture);
    for (const item of fixture.intents)
      expect(intent(result, item.id as string).verdict).toBe("pass");
  });

  it("needs a role assignment to send to and receive from a queue", () => {
    const result = run(variant({ process: withProperties("process", { roleAssignments: [] }) }));
    expect(intent(result, "process-orders").check("authorization")).toBe("fail");
  });

  it("lets the service use its customer-managed key, so senders need no access to it", () => {
    const result = run(fixture);
    const codes = intent(result, "accept-orders").codes("authorization");
    expect(codes).toEqual(["GRANT_FOUND"]);
    expect(
      requirement(fixture, {
        type: "encrypted",
        select: { type: "azure.service-bus-queue" },
        customerManagedKey: true,
      }),
    ).toEqual({ verdict: "pass", codes: ["ENCRYPTED_WITH_KEY"] });
    const without = variant({ orders: withProperties("orders", { keyVaultKey: undefined }) });
    expect(
      requirement(without, {
        type: "encrypted",
        select: { type: "azure.service-bus-queue" },
        customerManagedKey: true,
      }).verdict,
    ).toBe("fail");
  });

  it("does not count a secret as a key", () => {
    const parsed = parseSolution(
      {
        schemaVersion: 1,
        ...variant({ orders: withProperties("orders", { keyVaultKey: "connection" }) }),
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error("invalid");
    const validity = analyze(parsed.model).analyses.find(
      (report) => report.id === "model-validity",
    );
    const codes =
      validity && "findings" in validity ? validity.findings.map((item) => item.code) : [];
    expect(codes).toContain("NETWORK_REFERENCE_INVALID");
  });

  it("delivers Event Grid events through a subscription", () => {
    const result = run(variant({ events: withProperties("events", { subscriptions: [] }) }));
    expect(intent(result, "events-audit").check("forwarding")).toBe("fail");
    expect(intent(run(fixture), "events-audit").codes("authorization")).toContain(
      "FORWARDER_AUTHORIZED",
    );
  });

  it("reaches a database without public network access only through a private endpoint", () => {
    const closed = variant({ db: withProperties("db", { networkAccess: "private" }) });
    const result = run(closed);
    expect(intent(result, "process-db").codes("connectivity")).toContain("SERVICE_PRIVATE");
    // With virtual network integration, the function's outbound traffic uses the network.
    const network: Json[] = [
      { id: "vnet", type: "azure.vnet", properties: { addressSpace: "10.1.0.0/16" } },
      {
        id: "apps",
        type: "azure.subnet",
        placement: ["vnet"],
        properties: { addressPrefix: "10.1.1.0/24" },
      },
      {
        id: "data",
        type: "azure.subnet",
        placement: ["vnet"],
        properties: { addressPrefix: "10.1.2.0/24" },
      },
      {
        id: "db-endpoint",
        type: "azure.private-endpoint",
        placement: ["data"],
        properties: { resource: "db", privateDns: true },
      },
    ];
    const integrated = variant(
      {
        db: withProperties("db", { networkAccess: "private" }),
        process: { ...withProperties("process", {}), placement: ["apps"] },
      },
      network,
    );
    expect(intent(run(integrated), "process-db").verdict).toBe("pass");
  });

  it("forwards Service Bus topic messages to a queue and lets receivers receive from the topic", () => {
    const topic: Json = {
      id: "topic",
      type: "azure.service-bus-topic",
      properties: {
        networkAccess: "public",
        zoneRedundant: true,
        forwarding: [{ target: "orders" }],
      },
    };
    const intents = [
      { id: "accept-topic", from: "accept", to: "topic", action: "send" },
      { id: "topic-orders", from: "topic", to: "orders", action: "send" },
      { id: "process-topic", from: "process", to: "topic", action: "receive" },
    ];
    const granted = variant(
      {
        accept: withProperties("accept", {
          roleAssignments: [{ resource: "topic", access: "send" }],
        }),
        process: withProperties("process", {
          roleAssignments: [{ resource: "topic", access: "receive" }],
        }),
      },
      [topic],
      intents,
    );
    const result = run(granted);
    for (const item of intents) expect(intent(result, item.id).verdict).toBe("pass");
    const unrouted = run(
      variant(
        {},
        [{ ...topic, properties: { ...(topic.properties as Json), forwarding: [] } }],
        intents,
      ),
    );
    expect(intent(unrouted, "topic-orders").check("forwarding")).toBe("fail");
  });

  it("accepts Redis clients only on the TLS port", () => {
    const intents = [{ id: "plain", from: "process", to: "cache", action: "read", port: "redis" }];
    expect(intent(run(variant({}, [], intents)), "plain").verdict).toBe("fail");
  });

  it("checks the configuration controls of the new types", () => {
    const off = variant({ cache: withProperties("cache", { tlsOnly: false }) });
    expect(
      requirement(off, {
        type: "configured",
        select: { type: "azure.redis-cache" },
        controls: ["encryption-in-transit"],
      }).verdict,
    ).toBe("fail");
    expect(
      requirement(fixture, {
        type: "configured",
        select: { type: "azure.sql-database" },
        controls: ["encryption-in-transit"],
      }).verdict,
    ).toBe("pass");
  });

  it("knows point-in-time restore for Azure SQL", () => {
    expect(
      requirement(fixture, {
        type: "recoverable",
        select: { type: "azure.sql-database" },
        pointInTime: true,
        retentionDays: 14,
      }).verdict,
    ).toBe("pass");
  });

  it("reports a queue in one zone as a single point of failure", () => {
    const result = run(variant({ orders: withProperties("orders", { zoneRedundant: false }) }));
    const single = findings(result).filter((item) => item.code === "AVAILABILITY_SINGLE_POINT");
    expect(single.map((item) => item.subjects[0])).toContain("orders");
  });
});
