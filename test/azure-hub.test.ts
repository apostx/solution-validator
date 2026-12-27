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
  readFileSync(new URL("./fixtures/solutions/valid-azure-hub.json", import.meta.url), "utf8"),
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
    params: (name: string) => check(name)?.evidence.map((item) => item.params) ?? [],
  };
}

function findings(result: AnalysisResult) {
  return result.analyses.flatMap((report) => ("findings" in report ? report.findings : []));
}

function variant(changes: Record<string, Json | null>, extra: Json[] = []): Json {
  const components = fixture.components
    .filter((component) => changes[component.id as string] !== null)
    .map((component) => changes[component.id as string] ?? component);
  return { packs: fixture.packs, components: [...components, ...extra], intents: fixture.intents };
}

function withProperties(id: string, properties: Json): Json {
  const base = fixture.components.find((item) => item.id === id);
  if (!base) throw new Error(id);
  return { ...base, properties: { ...(base.properties as Json), ...properties } };
}

function requirement(solution: Json, body: Json) {
  const model = parse(solution);
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "azure"],
      provided: [{ id: "users", type: "core.internet" }],
      requirements: [{ id: "r", ...body }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const analysis = analyze(model, { assumptions: "strict" });
  const [result] = checkRequirements(model, analysis, task.task).requirements;
  return { verdict: result?.verdict, codes: result?.evidence.map((item) => item.code) ?? [] };
}

function validity(solution: Json) {
  const parsed = parseSolution({ schemaVersion: 1, ...solution }, officialRegistry);
  if (!parsed.ok) throw new Error("invalid");
  const report = analyze(parsed.model).analyses.find((item) => item.id === "model-validity");
  return report && "findings" in report ? report.findings.map((item) => item.code) : [];
}

describe("Azure hub: route tables, firewall, load balancer, AKS, backups and Entra ID", () => {
  it("passes every intent of the fixture", () => {
    const result = run(fixture);
    for (const item of fixture.intents)
      expect(intent(result, item.id as string).verdict).toBe("pass");
    expect(validity(fixture)).toEqual([]);
  });

  it("sends internet traffic of the associated subnets through the firewall", () => {
    const result = intent(run(fixture), "web-orders");
    expect(result.params("connectivity")).toContainEqual({
      zone: "app-subnet",
      gateway: "firewall",
    });
    expect(intent(run(fixture), "cluster-orders").params("connectivity")).toContainEqual({
      zone: "aks-subnet",
      gateway: "firewall",
    });
  });

  it("denies what the firewall rules do not allow", () => {
    const closed = run(variant({ firewall: withProperties("firewall", { rules: [] }) }));
    expect(intent(closed, "web-orders").check("connectivity")).toBe("fail");
    expect(intent(closed, "web-orders").codes("connectivity")).toContain("FILTER_DEFAULT_DENIES");
  });

  it("keeps the system routes without a route table", () => {
    // Without the route table and without a NAT gateway, private instances have no way out.
    const result = run(variant({ egress: null }));
    expect(intent(result, "web-orders").codes("connectivity")).toContain("NO_PUBLIC_ADDRESS");
    const nat: Json = {
      id: "nat",
      type: "azure.nat-gateway",
      properties: { subnets: ["app-subnet"], zones: ["1"] },
    };
    const withNat = run(variant({ egress: null }, [nat]));
    expect(intent(withNat, "web-orders").params("connectivity")).toContainEqual({
      zone: "app-subnet",
      gateway: "nat",
    });
    // A route table overrides the NAT gateway.
    const both = run(variant({}, [nat]));
    expect(intent(both, "web-orders").params("connectivity")).toContainEqual({
      zone: "app-subnet",
      gateway: "firewall",
    });
  });

  it("forwards load balancer connections to its backend pools only", () => {
    const result = run(variant({ lb: withProperties("lb", { backends: [] }) }));
    expect(intent(result, "lb-web").check("forwarding")).toBe("fail");
    const exposed = findings(run(fixture)).filter((item) => item.code === "EXPOSED_TO_INTERNET");
    expect(exposed.map((item) => item.subjects[0])).toContain("lb");
  });

  it("reports a load balancer frontend in one zone as a single point of failure", () => {
    const result = run(variant({ lb: withProperties("lb", { zones: ["1"] }) }));
    const single = findings(result).filter((item) => item.code === "AVAILABILITY_SINGLE_POINT");
    expect(single.map((item) => item.subjects[0])).toContain("lb");
  });

  it("needs a role assignment for the cluster's workloads", () => {
    const result = run(variant({ cluster: withProperties("cluster", { roleAssignments: [] }) }));
    expect(intent(result, "cluster-orders").check("authorization")).toBe("fail");
  });

  it("backs up the virtual machines a Recovery Services vault protects", () => {
    const body = { type: "recoverable", select: { type: "azure.vm" } };
    expect(requirement(fixture, body).verdict).toBe("pass");
    // Virtual machines have no location in the model, so a copy elsewhere is not decidable.
    expect(requirement(fixture, { ...body, otherRegion: true }).verdict).toBe("undecidable");
    expect(requirement(fixture, { ...body, pointInTime: true }).verdict).toBe("fail");
    const unprotected = variant({ vault: withProperties("vault", { protects: [] }) });
    expect(requirement(unprotected, body).verdict).toBe("fail");
  });

  it("rejects a vault that protects what it cannot back up", () => {
    expect(validity(variant({ vault: withProperties("vault", { protects: ["web"] }) }))).toContain(
      "NETWORK_REFERENCE_INVALID",
    );
  });

  it("rejects a route whose next hop is not a gateway", () => {
    const route = withProperties("egress", {
      routes: [{ destination: "internet", gateway: "web" }],
    });
    expect(validity(variant({ egress: route }))).toContain("NETWORK_REFERENCE_INVALID");
  });

  it("authenticates callers with Microsoft Entra ID", () => {
    const body = {
      type: "authenticated",
      from: { id: "users" },
      to: { type: "azure.function-app" },
      action: "invoke",
    };
    expect(requirement(fixture, body)).toEqual({ verdict: "pass", codes: ["PATH_AUTHENTICATED"] });
    const anonymous = variant({ api: withProperties("api", { authentication: undefined }) });
    expect(requirement(anonymous, body).codes).toEqual(["PATH_UNAUTHENTICATED"]);
    const wrong = variant({ api: withProperties("api", { authentication: "orders" }) });
    expect(validity(wrong)).toContain("NETWORK_REFERENCE_INVALID");
  });
});
