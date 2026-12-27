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
  readFileSync(new URL("./fixtures/solutions/valid-onprem-services.json", import.meta.url), "utf8"),
) as { packs: string[]; components: Json[]; intents: Json[] };

function parse(solution: Json) {
  const parsed = parseSolution({ schemaVersion: 1, ...solution }, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return parsed.model;
}

function run(solution: Json): AnalysisResult {
  return analyze(parse(solution), { assumptions: "strict" });
}

function verdicts(result: AnalysisResult) {
  const access = result.analyses.find((report) => report.id === "access");
  if (access?.id !== "access") throw new Error("missing report");
  return Object.fromEntries(access.intents.map((item) => [item.intent, item.verdict]));
}

function findings(result: AnalysisResult) {
  return result.analyses
    .flatMap((report) => ("findings" in report ? report.findings : []))
    .map((finding) => `${finding.code} ${finding.subjects.join(",")}`);
}

function variant(changes: Record<string, Json>, intents: Json[] = fixture.intents): Json {
  const components = fixture.components.map((component) => {
    const change = changes[component.id as string];
    return change
      ? { ...component, properties: { ...(component.properties as Json), ...change } }
      : component;
  });
  return { packs: fixture.packs, components, intents };
}

function requirement(solution: Json, body: Json) {
  const model = parse(solution);
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "onprem"],
      provided: [{ id: "users", type: "core.internet" }],
      requirements: [{ id: "r", ...body }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const [result] = checkRequirements(
    model,
    analyze(model, { assumptions: "strict" }),
    task.task,
  ).requirements;
  return { verdict: result?.verdict, messages: result?.evidence.map((item) => item.message) ?? [] };
}

describe("on-premises message broker and directory service (Q54)", () => {
  it("passes every intent of the fixture without findings", () => {
    const result = run(fixture);
    expect(Object.values(verdicts(result))).toEqual(Array(7).fill("pass"));
    expect(findings(result)).toEqual([]);
  });

  it("lets producers send and consumers receive, but not read", () => {
    const read = { id: "web-read", from: "web", to: "broker", action: "read", port: "amqps" };
    const result = run(variant({}, [...fixture.intents, read]));
    expect(verdicts(result)["web-read"]).toBe("fail");
    expect(findings(result)).toContain("CONNECTION_NOT_ACCEPTED web-read");
  });

  it("lets servers look up users in the directory, but not write to it", () => {
    const write = { id: "web-write", from: "web", to: "directory", action: "write" };
    expect(verdicts(run(variant({}, [...fixture.intents, write])))["web-write"]).toBe("fail");
  });

  it("needs the firewall to allow the broker's and the directory's ports", () => {
    const fw = fixture.components.find((component) => component.id === "fw") as Json;
    const rules = (fw.properties as { rules: Json[] }).rules.filter(
      (rule) => !(rule.ports as string[]).includes("amqps"),
    );
    const result = verdicts(run(variant({ fw: { rules } })));
    expect(result["web-broker"]).toBe("fail");
    expect(result["worker-broker"]).toBe("fail");
    expect(result["web-directory"]).toBe("fail");
    expect(result["web-db"]).toBe("pass");
  });

  it("reports a broker or a directory in one location as a single point of failure", () => {
    const single = variant({
      broker: { locations: ["rack-a"] },
      directory: { locations: ["rack-b"] },
    });
    expect(findings(run(single))).toEqual([
      "AVAILABILITY_SINGLE_POINT broker",
      "AVAILABILITY_SINGLE_POINT directory",
    ]);
  });

  it("checks encryption in transit and the dead-letter queue as controls", () => {
    const body = {
      type: "configured",
      select: { category: "messaging" },
      controls: ["encryption-in-transit", "dead-letter-queue"],
    };
    expect(requirement(fixture, body)).toEqual({
      verdict: "pass",
      messages: ["broker has encryption-in-transit on.", "broker has dead-letter-queue on."],
    });
    const plain = variant({ broker: { tlsOnly: false } });
    expect(requirement(plain, body).verdict).toBe("fail");
    const ldap = {
      type: "configured",
      select: { type: "onprem.directory" },
      controls: ["encryption-in-transit"],
    };
    expect(requirement(variant({ directory: { ldapsOnly: false } }), ldap)).toEqual({
      verdict: "fail",
      messages: ["directory has encryption-in-transit off."],
    });
  });

  it("authenticates callers of the load balancer with the directory", () => {
    const body = {
      type: "authenticated",
      from: { id: "users" },
      to: { type: "onprem.server-cluster" },
      action: "invoke",
    };
    expect(requirement(fixture, body).verdict).toBe("pass");
    const anonymous = variant({ lb: { authentication: undefined } });
    expect(requirement(anonymous, body).verdict).toBe("fail");
  });

  it("reports a directory that nothing uses as unconnected", () => {
    const intents = fixture.intents.filter((item) => item.id !== "web-directory");
    const anonymous = variant({ lb: { authentication: undefined } }, intents);
    const unconnected = (solution: Json) =>
      findings(run(solution)).filter((item) => item.startsWith("COMPONENT_UNCONNECTED"));
    expect(unconnected(anonymous)).toEqual(["COMPONENT_UNCONNECTED directory"]);
    expect(unconnected(variant({}, intents))).toEqual([]);
  });
});
