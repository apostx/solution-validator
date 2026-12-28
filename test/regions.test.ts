import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, listFindings, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

interface Fixture {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: unknown[];
}

const load = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/solutions/${name}.json`, import.meta.url), "utf8"));
const fixture = () => load("valid-regions");

const properties = (solution: Fixture, id: string) => {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
};

function run(solution: Fixture) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return { model: parsed.model, result: analyze(parsed.model) };
}

function regional(solution: Fixture, id: string) {
  const report = run(solution).result.analyses.find((item) => item.id === "availability");
  if (report?.id !== "availability") throw new Error("no availability report");
  return report.components.find((fact) => fact.component === id)?.regional;
}

function redundant(solution: Fixture, requirement: Record<string, unknown>) {
  const { model, result } = run(solution);
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      roles: [{ id: "web" }, { id: "batch" }, { id: "database" }, { id: "entry" }],
      requirements: [{ id: "r", type: "redundant", ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const outcome = checkRequirements(model, result, task.task).requirements[0];
  if (!outcome) throw new Error("no result");
  return outcome;
}

describe("regional availability facts (#38)", () => {
  it("counts copies in other regions: replicas both ways, replication one way (#131)", () => {
    expect(regional(fixture(), "assets")).toMatchObject({
      availability: "redundant",
      regions: ["eu-central-1", "us-east-1"],
    });
    // assets replicates to assets-us; nothing copies assets-us's own objects.
    expect(regional(fixture(), "assets-us")?.availability).toBe("single");
    expect(regional(fixture(), "db-eu")?.availability).toBe("redundant");
    expect(regional(fixture(), "db-us")?.evidence.map((item) => item.message)).toEqual([
      "db-us keeps a copy in db-eu (eu-central-1).",
      "db-us runs or keeps copies in eu-central-1, us-east-1.",
    ]);
    expect(regional(fixture(), "orders")?.evidence.map((item) => item.code)).toEqual([
      "REPLICA_REGIONS",
      "REGIONS",
    ]);
  });

  it("knows global services, single regions and gateways by their network", () => {
    expect(regional(fixture(), "cdn")?.availability).toBe("global");
    expect(regional(fixture(), "sessions")).toMatchObject({
      availability: "single",
      regions: ["eu-central-1"],
    });
    expect(regional(fixture(), "igw-us")).toMatchObject({
      availability: "single",
      regions: ["us-east-1"],
    });
  });

  it("is undecidable when a copy's region is not known", () => {
    const solution = fixture();
    delete properties(solution, "vpc-us").region;
    const fact = regional(solution, "db-eu");
    expect(fact?.availability).toBe("undecidable");
    expect(fact?.evidence.map((item) => item.message)).toContain(
      "The region of vpc-us is not known.",
    );
    // One network is one region, even without a name.
    expect(regional(solution, "app-us")?.availability).toBe("single");
  });

  it("reports a copy of another type", () => {
    const solution = fixture();
    properties(solution, "assets").replicateTo = ["orders"];
    const findings = listFindings(run(solution).result).filter(
      (finding) => finding.code === "NETWORK_REFERENCE_INVALID",
    );
    expect(findings.map((finding) => finding.message)).toEqual([
      "/components/2/properties/replicateTo/0 must refer to another component of type aws.s3; orders does not qualify.",
    ]);
  });

  it("uses Azure locations", () => {
    const solution = load("valid-azure-serverless");
    Object.assign(properties(solution, "orders-db"), {
      location: "westeurope",
      additionalLocations: ["northeurope"],
    });
    properties(solution, "uploads").location = "westeurope";
    const parsed = parseSolution(solution, officialRegistry);
    if (!parsed.ok) throw new Error("solution");
    const report = analyze(parsed.model).analyses.find((item) => item.id === "availability");
    if (report?.id !== "availability") throw new Error("no availability report");
    const of = (id: string) => report.components.find((fact) => fact.component === id)?.regional;
    expect(of("orders-db")?.regions).toEqual(["northeurope", "westeurope"]);
    expect(of("uploads")?.availability).toBe("single");
  });
});

describe("redundant across regions and together (#38)", () => {
  it("requires every selected component to survive the loss of a region", () => {
    const result = redundant(fixture(), { select: { category: "data-store" }, level: "region" });
    expect(result.verdict).toBe("fail");
    expect(
      result.evidence
        .filter((item) => item.code === "NOT_REGION_REDUNDANT")
        .map((item) => item.message),
    ).toEqual([
      "assets-us and any copies of it are in one region.",
      "sessions and any copies of it are in one region.",
    ]);
    expect(redundant(fixture(), { select: { role: "database" }, level: "region" }).verdict).toBe(
      "pass",
    );
  });

  it("lets a standby stack in another region count together", () => {
    expect(redundant(fixture(), { select: { role: "web" }, level: "region" }).verdict).toBe("fail");
    const together = redundant(fixture(), {
      select: { role: "web" },
      level: "region",
      together: true,
    });
    expect(together.verdict).toBe("pass");
    expect(together.evidence[0]?.message).toBe(
      "Together, the selected components (app-eu and app-us) run in eu-central-1, us-east-1.",
    );
    // Each stack alone survives the loss of an availability zone.
    expect(redundant(fixture(), { select: { role: "web" } }).verdict).toBe("pass");
  });

  it("lets single instances in two zones count together", () => {
    expect(redundant(fixture(), { select: { role: "batch" } }).verdict).toBe("fail");
    const together = redundant(fixture(), { select: { role: "batch" }, together: true });
    expect(together.verdict).toBe("pass");
    expect(together.evidence[0]?.message).toBe(
      "Together, the selected components (batch-a and batch-b) run in eu-central-1a, eu-central-1b.",
    );
    expect(
      redundant(fixture(), { select: { role: "batch" }, level: "region", together: true }).verdict,
    ).toBe("fail");
  });

  it("is undecidable together when a region is not known", () => {
    const solution = fixture();
    delete properties(solution, "vpc-us").region;
    const result = redundant(solution, {
      select: { role: "web" },
      level: "region",
      together: true,
    });
    expect(result.verdict).toBe("undecidable");
    expect(result.evidence[0]?.code).toBe("REDUNDANCY_TOGETHER_UNKNOWN");
  });
});

function regionTask(
  components: unknown[],
  requirement: Record<string, unknown>,
  intents: unknown[] = [],
) {
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], components, intents },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      roles: [{ id: "store" }],
      requirements: [{ id: "r", type: "redundant", level: "region", ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions: "pack-defaults" });
  const outcome = checkRequirements(parsed.model, result, task.task).requirements[0];
  return {
    verdict: outcome?.verdict,
    messages: outcome?.evidence.map((item) => item.message),
  };
}

describe("one-way replication (#131)", () => {
  const solution = (replicated: "invoices" | "copy") => [
    { id: "fn", type: "aws.lambda", properties: { region: "eu-west-1" } },
    {
      id: "invoices",
      type: "aws.s3",
      roles: ["store"],
      properties: {
        region: "eu-west-1",
        ...(replicated === "invoices" ? { replicateTo: ["copy"] } : {}),
      },
    },
    {
      id: "copy",
      type: "aws.s3",
      properties: {
        region: "eu-central-1",
        ...(replicated === "copy" ? { replicateTo: ["invoices"] } : {}),
      },
    },
  ];

  it("credits the bucket that replicates to another region", () => {
    expect(regionTask(solution("invoices"), { select: { role: "store" } }).verdict).toBe("pass");
  });

  it("does not credit the bucket that only receives replication", () => {
    expect(regionTask(solution("copy"), { select: { role: "store" } })).toEqual({
      verdict: "fail",
      messages: [
        "invoices and any copies of it are in one region.",
        "Region of invoices and any copies of it: eu-west-1.",
      ],
    });
  });
});

describe("redundancy wording (#132, #135)", () => {
  const functions = (regions: string[]) =>
    regions.map((region, index) => ({
      id: `fn-${index + 1}`,
      type: "aws.lambda",
      properties: { region },
    }));

  it("states the region as a fact after the verdict", () => {
    const result = regionTask(
      [
        {
          id: "orders",
          type: "aws.dynamodb",
          roles: ["store"],
          properties: { region: "eu-west-1" },
        },
      ],
      { select: { role: "store" } },
    );
    expect(result.messages).toEqual([
      "orders and any copies of it are in one region.",
      "Region of orders and any copies of it: eu-west-1.",
    ]);
  });

  it.each([
    [["eu-west-1"], "Together, the selected components (fn-1) run in eu-west-1 only."],
    [
      ["eu-west-1", "eu-west-1"],
      "Together, the selected components (fn-1 and fn-2) run in eu-west-1 only.",
    ],
    [
      ["eu-west-1", "eu-west-1", "eu-west-1"],
      "Together, the selected components (fn-1, fn-2 and fn-3) run in eu-west-1 only.",
    ],
  ])("lists the components in %j", (regions, message) => {
    const result = regionTask(functions(regions), {
      select: { type: "aws.lambda" },
      together: true,
    });
    expect(result.verdict).toBe("fail");
    expect(result.messages?.[0]).toBe(message);
  });
});
