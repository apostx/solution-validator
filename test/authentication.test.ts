import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AnalyzeOptions,
  analyze,
  checkRequirements,
  listFindings,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: { id: string; from: string; to: string; action?: string; port?: string }[];
}

const load = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/solutions/${name}.json`, import.meta.url), "utf8"));
const fixture = () => load("valid-authentication");

const properties = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
};

function run(solution: Fixture, options: AnalyzeOptions = {}) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return { model: parsed.model, result: analyze(parsed.model, options) };
}

function exposure(solution: Fixture, id: string) {
  const access = run(solution).result.analyses.find((report) => report.id === "access");
  if (access?.id !== "access") throw new Error("no access report");
  return access.exposure?.find((fact) => fact.component === id);
}

function authenticated(
  solution: Fixture,
  requirement: Record<string, unknown>,
  options: AnalyzeOptions = {},
) {
  const { model, result } = run(solution, options);
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      provided: [{ id: "users", type: "core.internet" }],
      requirements: [{ id: "r", type: "authenticated", from: { id: "users" }, ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const outcome = checkRequirements(model, result, task.task).requirements[0];
  if (!outcome) throw new Error("no result");
  return outcome;
}

/** A second, open API that reads the orders table. */
function withOpenStatusApi(solution: Fixture, permissions?: unknown[]): Fixture {
  solution.components.push(
    {
      id: "status-api",
      type: "aws.api-gateway",
      properties: { endpoint: "public", routes: [{ path: "/status", target: "status-fn" }] },
    },
    {
      id: "status-fn",
      type: "aws.lambda",
      ...(permissions ? { properties: { permissions } } : {}),
    },
  );
  solution.intents.push(
    { id: "status", from: "users", to: "status-api", action: "invoke", port: "https" },
    { id: "status-call", from: "status-api", to: "status-fn", action: "invoke" },
    { id: "status-read", from: "status-fn", to: "orders", action: "read" },
  );
  return solution;
}

describe("authenticated callers (#35)", () => {
  it("passes when every chain signs in on the way", () => {
    const result = authenticated(fixture(), { to: { type: "aws.dynamodb" } });
    expect(result.verdict).toBe("pass");
    expect(result.evidence.map((item) => item.message)).toEqual([
      "Reachable after authentication at admin-api: users → admin-api (admin) → admin-fn (admin-call) → orders (admin-read).",
    ]);
  });

  it("fails when a chain reaches the target without signing in", () => {
    const solution = withOpenStatusApi(fixture(), [{ resource: "orders", access: "read" }]);
    const result = authenticated(solution, { to: { type: "aws.dynamodb" } });
    expect(result.verdict).toBe("fail");
    expect(result.evidence.map((item) => item.message)).toEqual([
      "Reachable without authentication: users → status-api (status) → status-fn (status-call) → orders (status-read).",
    ]);
    expect(result.chain?.map((step) => step.intent)).toEqual([
      "status",
      "status-call",
      "status-read",
    ]);
    // Writes still need a sign-in: the open API only reads.
    expect(authenticated(solution, { to: { type: "aws.dynamodb" }, action: "write" }).verdict).toBe(
      "pass",
    );
  });

  it("is undecidable when an open chain might work", () => {
    const solution = withOpenStatusApi(fixture());
    const result = authenticated(
      solution,
      { to: { type: "aws.dynamodb" } },
      { assumptions: "strict" },
    );
    expect(result.verdict).toBe("undecidable");
    expect(result.evidence[0]?.code).toBe("PATH_UNDECIDABLE");
  });

  it("fails when the target cannot be reached at all", () => {
    const result = authenticated(fixture(), { to: { type: "aws.dynamodb" }, action: "send" });
    expect(result.verdict).toBe("fail");
    expect(result.evidence[0]?.message).toContain("(send) after authentication");
  });

  it("does not count a public endpoint that needs a sign-in as exposure", () => {
    expect(exposure(fixture(), "api")?.exposure).toBe("not-exposed");
    expect(exposure(fixture(), "api")?.evidence.map((item) => item.code)).toContain(
      "AUTHENTICATION_REQUIRED",
    );
    const solution = fixture();
    delete properties(solution, "api").authorizer;
    expect(exposure(solution, "api")?.exposure).toBe("exposed");
  });

  it("applies to load balancers that sign users in", () => {
    const solution = load("valid-web-tier");
    expect(exposure(solution, "alb")?.exposure).toBe("exposed");
    solution.components.push({ id: "staff", type: "aws.cognito-user-pool" });
    properties(solution, "alb").authentication = "staff";
    expect(exposure(solution, "alb")?.exposure).toBe("not-exposed");
  });

  it("reports an authorizer that cannot authenticate", () => {
    const solution = fixture();
    properties(solution, "api").authorizer = "orders";
    const findings = listFindings(run(solution).result).filter(
      (finding) => finding.code === "NETWORK_REFERENCE_INVALID",
    );
    expect(findings.map((finding) => finding.message)).toEqual([
      "/components/2/properties/authorizer must refer to an authenticator; orders does not qualify.",
    ]);
  });
});
