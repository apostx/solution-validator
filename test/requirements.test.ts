import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  analyze,
  checkRequirements,
  collect,
  parseSolution,
  parseTask,
  type RequirementsResult,
  type Task,
} from "../src/index";
import { toGolden } from "./helpers/golden";
import { officialRegistry } from "./helpers/registry";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ordersSolution = JSON.parse(read("./fixtures/solutions/valid-serverless-orders.json"));
const ordersTask = parseTask(read("./fixtures/tasks/orders-api.json"), officialRegistry);
if (!ordersTask.ok) throw new Error(JSON.stringify(ordersTask.findings));

function check(
  solution: unknown,
  task: Task = ordersTask.ok ? ordersTask.task : (undefined as never),
  assumptions: AssumptionPolicy = "strict",
): RequirementsResult {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return checkRequirements(parsed.model, analyze(parsed.model, { assumptions }), task);
}

function verdicts(result: RequirementsResult): Record<string, string> {
  return Object.fromEntries(result.requirements.map((r) => [r.requirement, r.verdict]));
}

describe("requirements on the orders task", () => {
  it("matches the golden result", async () => {
    await expect(toGolden(check(ordersSolution))).toMatchFileSnapshot(
      "./fixtures/expected/requirements-orders-api.json",
    );
  });

  it("passes for the design example", () => {
    const result = check(ordersSolution);
    expect(verdicts(result)).toEqual({ r1: "pass", r2: "pass", r3: "pass" });
    expect(result.verdict).toBe("pass");
    expect(result.requirements[0]?.evidence[0]?.message).toBe(
      "Reachable: users → api (i1) → orders-fn (i2) → orders-table (i3).",
    );
    expect(result.requirements[0]?.meta).toEqual({ points: 3 });
    expect(result.meta).toEqual({ difficulty: "easy" });
  });

  it("fails r2 when the bucket allows public access", () => {
    const solution = structuredClone(ordersSolution);
    solution.components[4].properties.publicAccess = true;
    const result = check(solution);
    expect(verdicts(result).r2).toBe("fail");
    expect(result.requirements[1]?.evidence.map((e) => e.message)).toEqual([
      "uploads is directly accessible from users (read on port https).",
    ]);
    expect(result.verdict).toBe("fail");
  });

  it("is undecidable when a needed setting is unset under strict", () => {
    const solution = structuredClone(ordersSolution);
    delete solution.components[4].properties;
    expect(verdicts(check(solution, undefined, "strict")).r2).toBe("undecidable");
    expect(verdicts(check(solution, undefined, "pack-defaults")).r2).toBe("pass");
  });

  it("fails r1 without a chain to a data store, and is undecidable with an undecidable hop", () => {
    const broken = structuredClone(ordersSolution);
    broken.components[2].properties.permissions = [];
    expect(verdicts(check(broken)).r1).toBe("fail");

    const unknown = structuredClone(ordersSolution);
    delete unknown.components[2].properties;
    const result = check(unknown);
    expect(verdicts(result).r1).toBe("undecidable");
    expect(result.requirements[0]?.evidence[0]?.code).toBe("PATH_UNDECIDABLE");
    // Issue #45: the chain comes as data too, with each intent's verdict.
    expect(result.requirements[0]?.chain?.map((step) => [step.intent, step.verdict])).toEqual([
      ["i1", "pass"],
      ["i2", "pass"],
      ["i3", "undecidable"],
    ]);
    expect(check(broken).requirements[0]).not.toHaveProperty("chain");
  });

  it("fails r3 without a Lambda function and reports a missing provided component", () => {
    const solution = structuredClone(ordersSolution);
    solution.components = solution.components.filter(
      (component: { id: string }) => component.id !== "orders-fn" && component.id !== "users",
    );
    solution.intents = [];
    const result = check(solution);
    expect(verdicts(result)).toEqual({ r1: "fail", r2: "undecidable", r3: "fail" });
    expect(result.findings.map((finding) => finding.code)).toContain("TASK_PROVIDED_MISSING");
  });

  it("is undecidable for reachability without an access analysis", () => {
    const parsed = parseSolution(ordersSolution, officialRegistry);
    if (!parsed.ok || !ordersTask.ok) throw new Error("fixture");
    const analysis = analyze(parsed.model, { analyses: ["model-validity"] });
    const result = checkRequirements(parsed.model, analysis, ordersTask.task);
    expect(result.requirements[0]?.evidence[0]?.code).toBe("ANALYSIS_MISSING");
  });
});

describe("parseTask", () => {
  it("rejects selectors by id that the task does not provide", () => {
    const result = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        requirements: [{ id: "r", type: "uses", select: { id: "orders-fn" } }],
      },
      officialRegistry,
    );
    expect(result.ok).toBe(false);
    expect(result.findings.map((finding) => finding.code)).toEqual(["TASK_SELECTOR_NOT_PROVIDED"]);
  });

  it("rejects unknown packs, types, categories, traits, actions and duplicates", () => {
    const result = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "example"],
        provided: [{ id: "users", type: "aws.lambda" }],
        requirements: [
          {
            id: "users",
            type: "reachable",
            from: { category: "nope" },
            to: { trait: "magic" },
            action: "fly",
          },
        ],
      },
      officialRegistry,
    );
    expect(result.findings.map((finding) => finding.code).sort()).toEqual([
      "TASK_ID_DUPLICATE",
      "TASK_PACK_UNKNOWN",
      "TASK_REFERENCE_UNKNOWN",
      "TASK_REFERENCE_UNKNOWN",
      "TASK_REFERENCE_UNKNOWN",
      "TASK_REFERENCE_UNKNOWN",
    ]);
  });

  it("reports schema problems without throwing", () => {
    const result = parseTask(
      { schemaVersion: 1, id: "t", packs: [], requirements: [{ id: "r", type: "maybe" }] },
      officialRegistry,
    );
    expect(result.ok).toBe(false);
    expect(parseTask("{", officialRegistry).findings[0]?.code).toBe("JSON_INVALID");
  });
});

describe("collect", () => {
  it("matches the golden facts", async () => {
    const parsed = parseSolution(ordersSolution, officialRegistry);
    if (!parsed.ok) throw new Error("fixture");
    await expect(toGolden(collect(parsed.model, analyze(parsed.model)))).toMatchFileSnapshot(
      "./fixtures/expected/collect-serverless-orders.json",
    );
  });

  it("merges type and instance meta and counts without an analysis", () => {
    const parsed = parseSolution(ordersSolution, officialRegistry);
    if (!parsed.ok) throw new Error("fixture");
    const facts = collect(parsed.model);
    const fn = facts.components.find((component) => component.id === "orders-fn");
    expect(fn).toMatchObject({
      category: "compute",
      meta: { points: 2 },
      incoming: 1,
      outgoing: 2,
    });
    expect(fn?.exposure).toBeUndefined();
    expect(facts.totals).toEqual({
      components: 5,
      intents: 4,
      byType: {
        "aws.api-gateway": 1,
        "aws.dynamodb": 1,
        "aws.lambda": 1,
        "aws.s3": 1,
        "core.internet": 1,
      },
      byCategory: { compute: 1, "data-store": 2, edge: 1, external: 1 },
    });
  });
});

describe("reachable with a port", () => {
  const task = (port: string): Task => {
    const parsed = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        provided: [{ id: "users", type: "core.internet" }],
        requirements: [
          { id: "r", type: "reachable", from: { id: "users" }, to: { category: "edge" }, port },
        ],
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    return parsed.task;
  };
  const solution = (target: Record<string, unknown>, port?: string) => ({
    schemaVersion: 1,
    packs: ["core", "aws"],
    components: [{ id: "users", type: "core.internet" }, target],
    intents: [
      { id: "i1", from: "users", to: target.id, action: "invoke", ...(port ? { port } : {}) },
    ],
  });
  const api = {
    id: "api",
    type: "aws.api-gateway",
    properties: { endpoint: "public", routes: [] },
  };
  const outcome = (result: RequirementsResult) => ({
    verdict: result.requirements[0]?.verdict,
    codes: result.requirements[0]?.evidence.map((e) => e.code),
  });

  it("uses the only port the target can be reached on when the intent states none", () => {
    // Issue #43: API Gateway listens only on https.
    expect(outcome(check(solution(api), task("https"), "pack-defaults"))).toEqual({
      verdict: "pass",
      codes: ["PATH_FOUND", "PORT_IMPLIED"],
    });
    expect(outcome(check(solution(api), task("http"), "pack-defaults")).verdict).toBe("fail");
  });

  it("is undecidable when the target has several ports and the intent states none", () => {
    const vpc = [
      { id: "vpc", type: "aws.vpc" },
      { id: "public", type: "aws.subnet", placement: ["vpc"] },
      { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
      {
        id: "rt",
        type: "aws.route-table",
        properties: {
          routes: [{ destination: "internet", gateway: "igw" }],
          associations: ["public"],
        },
      },
      {
        id: "sg",
        type: "aws.security-group",
        properties: { rules: [{ direction: "inbound", peer: "any" }], attachedTo: ["alb"] },
      },
    ];
    const alb = {
      id: "alb",
      type: "aws.alb",
      placement: ["public"],
      properties: { scheme: "public", targets: [] },
    };
    const withNetwork = (port?: string) => {
      const base = solution(alb, port);
      return { ...base, components: [...base.components, ...vpc] };
    };
    expect(outcome(check(withNetwork(), task("https"), "pack-defaults"))).toEqual({
      verdict: "undecidable",
      codes: ["PORT_NOT_STATED"],
    });
    expect(outcome(check(withNetwork("https"), task("https"), "pack-defaults")).verdict).toBe(
      "pass",
    );
  });
});

describe("uses with a maximum", () => {
  const task = (requirement: Record<string, unknown>) =>
    parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        requirements: [{ id: "r", type: "uses", ...requirement }],
      },
      officialRegistry,
    );
  const run = (requirement: Record<string, unknown>) => {
    const parsed = task(requirement);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    return check(ordersSolution, parsed.task).requirements[0];
  };

  it("forbids components with max 0", () => {
    // Issue #30: "do not use ..." requirements.
    expect(run({ select: { type: "aws.ec2" }, max: 0 })?.verdict).toBe("pass");
    const lambda = run({ select: { type: "aws.lambda" }, max: 0 });
    expect(lambda?.verdict).toBe("fail");
    expect(lambda?.evidence.map((e) => e.message)).toEqual([
      "1 component(s) match type aws.lambda; at most 0 allowed. Matching: orders-fn.",
    ]);
  });

  it("checks a range", () => {
    expect(run({ select: { category: "data-store" }, min: 1, max: 2 })?.verdict).toBe("pass");
    expect(run({ select: { category: "data-store" }, min: 1, max: 1 })?.verdict).toBe("fail");
    expect(run({ select: { category: "data-store" }, min: 3 })?.verdict).toBe("fail");
  });

  it("rejects a minimum above the maximum", () => {
    const parsed = task({ select: { type: "aws.lambda" }, min: 2, max: 1 });
    expect(parsed.ok).toBe(false);
    expect(parsed.findings.map((f) => f.code)).toEqual(["TASK_USES_RANGE_INVALID"]);
  });
});

describe("reachable via", () => {
  const run = (via: Record<string, unknown>[]) => {
    const parsed = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        provided: [{ id: "users", type: "core.internet" }],
        requirements: [
          {
            id: "r",
            type: "reachable",
            from: { id: "users" },
            to: { category: "data-store" },
            action: "write",
            via,
          },
        ],
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const result = check(ordersSolution, parsed.task).requirements[0];
    return { verdict: result?.verdict, codes: result?.evidence.map((e) => e.code) };
  };

  it("passes when the chain goes through the named components in order", () => {
    // Issue #31: users → api → orders-fn → orders-table.
    expect(run([{ type: "aws.lambda" }])).toEqual({ verdict: "pass", codes: ["PATH_FOUND"] });
    expect(run([{ category: "edge" }, { category: "compute" }]).verdict).toBe("pass");
  });

  it("fails, and says so, when the only chain bypasses them", () => {
    expect(run([{ type: "aws.cloudfront" }])).toEqual({
      verdict: "fail",
      codes: ["PATH_BYPASSES_VIA"],
    });
    expect(run([{ category: "compute" }, { category: "edge" }]).verdict).toBe("fail");
  });

  it("checks via selectors when the task is parsed", () => {
    const parsed = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        packs: ["core", "aws"],
        provided: [{ id: "users", type: "core.internet" }],
        requirements: [
          {
            id: "r",
            type: "reachable",
            from: { id: "users" },
            to: { category: "data-store" },
            via: [{ type: "aws.queue" }],
          },
        ],
      },
      officialRegistry,
    );
    expect(parsed.ok).toBe(false);
    expect(parsed.findings.map((f) => f.code)).toEqual(["TASK_REFERENCE_UNKNOWN"]);
  });
});
