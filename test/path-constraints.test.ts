import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Json = Record<string, unknown>;

function run(solution: Json, requirements: Json[], extra: Json = {}) {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], ...solution },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    { schemaVersion: 1, id: "t", packs: ["core", "aws"], ...extra, requirements },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
  return { analysis, result: checkRequirements(parsed.model, analysis, task.task) };
}

function summary(result: ReturnType<typeof run>["result"]) {
  return result.requirements.map((requirement) => ({
    id: requirement.requirement,
    verdict: requirement.verdict,
    codes: requirement.evidence.map((item) => item.code),
    chain: requirement.chain?.map((step) => step.intent),
  }));
}

// #87: orders reach the table only through the queue.
const queueTask: Json = {
  provided: [{ id: "customers", type: "core.internet", label: "Customers" }],
  roles: [
    { id: "order-store", label: "Order store" },
    { id: "order-queue", label: "Order queue" },
  ],
};
const placeOrders = (viaEvery?: boolean): Json => ({
  id: "place-orders",
  type: "reachable",
  from: { id: "customers" },
  to: { role: "order-store" },
  via: [{ type: "aws.lambda" }, { role: "order-queue" }, { type: "aws.lambda" }],
  action: "write",
  ...(viaEvery === undefined ? {} : { viaEvery }),
});
function queueSolution(direct: boolean): Json {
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
        properties: {
          permissions: [
            { resource: "queue", access: "send" },
            { resource: "orders", access: "write" },
          ],
        },
      },
      { id: "queue", type: "aws.sqs", roles: ["order-queue"] },
      {
        id: "process",
        type: "aws.lambda",
        properties: {
          permissions: [
            { resource: "queue", access: "receive" },
            { resource: "orders", access: "write" },
          ],
        },
      },
      { id: "orders", type: "aws.dynamodb", roles: ["order-store"] },
    ],
    intents: [
      { id: "c-api", from: "customers", to: "api", action: "invoke", port: "https" },
      { id: "api-accept", from: "api", to: "accept", action: "invoke" },
      { id: "accept-queue", from: "accept", to: "queue", action: "send" },
      { id: "process-queue", from: "process", to: "queue", action: "receive" },
      { id: "process-orders", from: "process", to: "orders", action: "write" },
      ...(direct ? [{ id: "accept-orders", from: "accept", to: "orders", action: "write" }] : []),
    ],
  };
}

describe("reachable with viaEvery (#87)", () => {
  it("passes one chain through via without viaEvery, even with a direct write", () => {
    const { result } = run(queueSolution(true), [placeOrders()], queueTask);
    expect(summary(result)[0]).toMatchObject({ verdict: "pass", codes: ["PATH_FOUND"] });
  });

  it("fails when a chain bypasses via", () => {
    const { result } = run(queueSolution(true), [placeOrders(true)], queueTask);
    expect(summary(result)[0]).toEqual({
      id: "place-orders",
      verdict: "fail",
      codes: ["PATH_BYPASSES_VIA"],
      chain: ["c-api", "api-accept", "accept-orders"],
    });
  });

  it("passes when every chain goes through via", () => {
    const { result } = run(queueSolution(false), [placeOrders(true)], queueTask);
    expect(summary(result)[0]).toMatchObject({
      verdict: "pass",
      codes: ["PATH_FOUND", "PATH_ONLY_VIA"],
      chain: ["c-api", "api-accept", "accept-queue", "process-queue", "process-orders"],
    });
  });

  it("is undecidable when a bypass may carry traffic", () => {
    const solution = queueSolution(false);
    // accept calls an audit function without an action, so that intent is undecidable.
    (solution.components as Json[]).push({
      id: "audit",
      type: "aws.lambda",
      properties: { permissions: [{ resource: "orders", access: "write" }] },
    });
    (solution.intents as Json[]).push(
      { id: "accept-audit", from: "accept", to: "audit" },
      { id: "audit-orders", from: "audit", to: "orders", action: "write" },
    );
    const { result } = run(solution, [placeOrders(true)], queueTask);
    expect(summary(result)[0]).toEqual({
      id: "place-orders",
      verdict: "undecidable",
      codes: ["PATH_MAY_BYPASS_VIA", "PATH_UNDECIDABLE"],
      chain: ["c-api", "api-accept", "accept-audit", "audit-orders"],
    });
  });

  it("rejects viaEvery without via", () => {
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        requirements: [
          {
            id: "r",
            type: "reachable",
            from: { type: "aws.lambda" },
            to: { type: "aws.s3" },
            viaEvery: true,
          },
        ],
      },
      officialRegistry,
    );
    expect(task.ok).toBe(false);
    expect(task.ok ? [] : task.findings.map((finding) => finding.code)).toEqual([
      "TASK_VIA_EVERY_WITHOUT_VIA",
    ]);
  });
});

// #88: reports reach the bucket without the internet.
function reportsSolution(design: "endpoint" | "nat" | "outside"): Json {
  const fn: Json = {
    id: "fn",
    type: "aws.lambda",
    roles: ["report-writer"],
    properties: { permissions: [{ resource: "reports", access: "write" }] },
    ...(design === "outside" ? {} : { placement: ["private"] }),
  };
  const network: Json[] =
    design === "endpoint"
      ? [
          {
            id: "ep",
            type: "aws.gateway-endpoint",
            properties: { vpc: ["vpc"], services: ["reports"] },
          },
          {
            id: "rt",
            type: "aws.route-table",
            properties: {
              routes: [{ destination: "reports", gateway: "ep" }],
              associations: ["private"],
            },
          },
        ]
      : design === "nat"
        ? [
            { id: "public", type: "aws.subnet", placement: ["vpc"] },
            { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
            { id: "nat", type: "aws.nat-gateway", placement: ["public"] },
            {
              id: "rt-public",
              type: "aws.route-table",
              properties: {
                routes: [{ destination: "internet", gateway: "igw" }],
                associations: ["public"],
              },
            },
            {
              id: "rt-private",
              type: "aws.route-table",
              properties: {
                routes: [{ destination: "internet", gateway: "nat" }],
                associations: ["private"],
              },
            },
          ]
        : [];
  return {
    components: [
      { id: "vpc", type: "aws.vpc" },
      { id: "private", type: "aws.subnet", placement: ["vpc"] },
      fn,
      {
        id: "sg",
        type: "aws.security-group",
        properties: {
          attachedTo: ["fn"],
          rules: [{ direction: "outbound", peer: "internet", ports: ["https"] }],
        },
      },
      { id: "reports", type: "aws.s3", roles: ["report-store"] },
      ...network,
    ],
    intents: [{ id: "fn-reports", from: "fn", to: "reports", action: "write" }],
  };
}
const reportsTask: Json = {
  roles: [
    { id: "report-writer", label: "Report writer" },
    { id: "report-store", label: "Report store" },
  ],
};
const privateWrite: Json = {
  id: "private-write",
  type: "reachable",
  from: { role: "report-writer" },
  to: { role: "report-store" },
  action: "write",
  private: true,
};

describe("reachable with private (#88)", () => {
  it("passes through a gateway endpoint", () => {
    const { analysis, result } = run(reportsSolution("endpoint"), [privateWrite], reportsTask);
    const access = analysis.analyses.find((report) => report.id === "access");
    expect(access?.id === "access" && access.intents[0]?.network).toBe("private");
    expect(summary(result)[0]).toEqual({
      id: "private-write",
      verdict: "pass",
      codes: ["PATH_FOUND", "PATH_PRIVATE"],
      chain: ["fn-reports"],
    });
  });

  it("fails through a NAT gateway", () => {
    const { analysis, result } = run(reportsSolution("nat"), [privateWrite], reportsTask);
    const access = analysis.analyses.find((report) => report.id === "access");
    expect(access?.id === "access" && access.intents[0]).toMatchObject({
      verdict: "pass",
      network: "internet",
    });
    const [first] = result.requirements;
    expect(first?.verdict).toBe("fail");
    expect(first?.evidence.map((item) => item.message)).toEqual([
      "Reachable, but through the internet at fn-reports: fn → reports (fn-reports).",
    ]);
  });

  it("fails for a function outside every network, which uses public endpoints", () => {
    const { result } = run(reportsSolution("outside"), [privateWrite], reportsTask);
    expect(summary(result)[0]).toMatchObject({ verdict: "fail", codes: ["PATH_THROUGH_INTERNET"] });
  });

  it("does not change reachable without private", () => {
    const { result } = run(
      reportsSolution("nat"),
      [{ ...privateWrite, private: false }],
      reportsTask,
    );
    expect(summary(result)[0]).toMatchObject({ verdict: "pass", codes: ["PATH_FOUND"] });
  });
});
