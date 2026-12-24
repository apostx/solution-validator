import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AssumptionPolicy } from "../src/index";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: { id: string; from: string; to: string }[];
}

const fixture = (): Fixture =>
  JSON.parse(
    readFileSync(new URL("./fixtures/solutions/valid-azure-dns.json", import.meta.url), "utf8"),
  );

const properties = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
};

function check(
  solution: Fixture,
  requirement: Record<string, unknown>,
  assumptions: AssumptionPolicy = "strict",
) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "azure"],
      roles: ["shop", "www", "api", "web"].map((id) => ({ id })),
      requirements: [{ id: "r", ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = checkRequirements(parsed.model, analyze(parsed.model, { assumptions }), task.task);
  const outcome = result.requirements[0];
  if (!outcome) throw new Error("no result");
  return outcome;
}

const failover = (role: string, level?: string) => ({
  type: "failover",
  select: { role },
  ...(level ? { level } : {}),
});
const messages = (outcome: { evidence: { message: string }[] }) =>
  outcome.evidence.map((item) => item.message);

describe("Azure DNS routing", () => {
  it("passes every intent", () => {
    const parsed = parseSolution(fixture(), officialRegistry);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const access = analyze(parsed.model).analyses.find((report) => report.id === "access");
    expect(access && "summary" in access ? access.summary : undefined).toMatchObject({
      fail: 0,
      undecidable: 0,
    });
  });

  it("fails over between regions with Traffic Manager, which monitors every endpoint", () => {
    const outcome = check(fixture(), failover("shop", "region"));
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "tm survives the loss of a region (global).",
      "If northeurope fails, tm sends traffic to apim-we.",
      "If westeurope fails, tm sends traffic to apim-ne.",
    ]);
  });

  it("fails over to a static site with Front Door health probes", () => {
    const outcome = check(fixture(), failover("www"));
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)).toEqual([
      "If site fails, fd sends traffic to web-we.",
      "If web-we fails, fd sends traffic to site.",
    ]);
    const solution = fixture();
    properties(solution, "fd").healthProbes = false;
    expect(messages(check(solution, failover("www")))).toEqual([
      "If site fails, fd sends traffic to web-we.",
      "If web-we fails, fd still sends traffic to web-we, whose health it does not check.",
    ]);
  });

  it("reads the health probe setting under the assumption policy", () => {
    const solution = fixture();
    delete properties(solution, "fd").healthProbes;
    const strict = check(solution, failover("www"));
    expect(strict.verdict).toBe("undecidable");
    expect(messages(strict)).toEqual(["fd does not set healthProbes."]);
    // Health probes are on by default.
    expect(check(solution, failover("www"), "pack-defaults").verdict).toBe("pass");
  });

  it("points a DNS record at one target, without health checks", () => {
    const outcome = check(fixture(), failover("api"));
    expect(outcome.verdict).toBe("fail");
    expect(messages(outcome)).toEqual(["If tm fails, dns-api has no target left."]);
    const solution = fixture();
    properties(solution, "dns-api").targets = [{ target: "apim-we" }, { target: "apim-ne" }];
    const parsed = parseSolution(solution, officialRegistry);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const validity = analyze(parsed.model).analyses.find(
      (report) => report.id === "model-validity",
    );
    expect(validity && "valid" in validity ? validity.valid : undefined).toBe(false);
  });

  it("reaches an API through a custom domain and Traffic Manager", () => {
    const outcome = check(fixture(), {
      type: "reachable",
      from: { category: "external" },
      to: { type: "azure.function-app" },
      via: [{ type: "azure.dns-record" }, { type: "azure.traffic-manager-profile" }],
    });
    expect(outcome.verdict).toBe("pass");
    expect(messages(outcome)[0]).toMatch(
      /^Reachable: users → dns-api \(users-api\) → tm \(api-tm\) → apim-/,
    );
  });

  it("lets Front Door read only public containers", () => {
    const solution = fixture();
    properties(solution, "site").anonymousRead = false;
    const parsed = parseSolution(solution, officialRegistry);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const access = analyze(parsed.model).analyses.find((report) => report.id === "access");
    const intent =
      access && "intents" in access
        ? access.intents.find((candidate) => candidate.intent === "fd-site")
        : undefined;
    expect(intent?.verdict).toBe("fail");
  });
});
