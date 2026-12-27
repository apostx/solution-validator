import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AnalysisResult,
  type AssumptionPolicy,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Json = Record<string, unknown>;

const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/solutions/valid-private-endpoints.json", import.meta.url),
    "utf8",
  ),
) as { packs: string[]; components: Json[]; intents: Json[] };

function run(solution: Json, assumptions: AssumptionPolicy = "pack-defaults"): AnalysisResult {
  const parsed = parseSolution({ schemaVersion: 1, ...solution }, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return analyze(parsed.model, { assumptions });
}

function intent(result: AnalysisResult, id: string) {
  const access = result.analyses.find((report) => report.id === "access");
  const found =
    access?.id === "access" ? access.intents.find((item) => item.intent === id) : undefined;
  const connectivity = found?.checks.find((check) => check.check === "connectivity");
  return {
    verdict: found?.verdict,
    connectivity: connectivity?.verdict,
    network: found?.network,
    codes: connectivity?.evidence.map((item) => item.code) ?? [],
  };
}

function findings(result: AnalysisResult) {
  return result.analyses.flatMap((report) => ("findings" in report ? report.findings : []));
}

/** The fixture with components replaced (an object), removed (null) or added. */
function variant(changes: Record<string, Json | null>, extra: Json[] = []): Json {
  const components = fixture.components
    .filter((component) => changes[component.id as string] !== null)
    .map((component) => changes[component.id as string] ?? component);
  return { packs: fixture.packs, components: [...components, ...extra], intents: fixture.intents };
}

function component(id: string): Json {
  const found = fixture.components.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
}

function withProperties(id: string, properties: Json): Json {
  const base = component(id);
  return { ...base, properties: { ...(base.properties as Json), ...properties } };
}

describe("AWS interface endpoints", () => {
  it("lets a function in a VPC reach a queue and a key without a way out", () => {
    const result = run(fixture);
    const jobs = intent(result, "worker-jobs");
    expect(jobs.verdict).toBe("pass");
    expect(jobs.network).toBe("private");
    expect(jobs.codes).toContain("PRIVATE_ENDPOINT");
    expect(intent(result, "worker-key").verdict).toBe("pass");
  });

  it("fails without the endpoint, as the private subnets have no route out", () => {
    const result = run(variant({ "sqs-endpoint": null }));
    const jobs = intent(result, "worker-jobs");
    expect(jobs.connectivity).toBe("fail");
    expect(jobs.codes).toContain("LOCAL_ROUTES_ONLY");
  });

  it("does not use an endpoint whose private DNS is off", () => {
    const result = run(
      variant({ "sqs-endpoint": withProperties("sqs-endpoint", { privateDns: false }) }),
    );
    const jobs = intent(result, "worker-jobs");
    expect(jobs.connectivity).toBe("fail");
    expect(jobs.codes).toContain("PRIVATE_ENDPOINT_NOT_RESOLVED");
  });

  it("applies the endpoint's security group, or the VPC's default one", () => {
    const closed = withProperties("endpoint-sg", {
      rules: [{ direction: "inbound", peer: "network", ports: ["ssh"] }],
    });
    expect(intent(run(variant({ "endpoint-sg": closed })), "worker-jobs").connectivity).toBe(
      "fail",
    );
    // Without a security group of its own, the default one allows only its other members.
    const result = run(variant({ "endpoint-sg": null }));
    expect(intent(result, "worker-jobs").connectivity).toBe("fail");
  });

  it("uses the endpoint even when a NAT gateway leads out", () => {
    const extra: Json[] = [
      {
        id: "public",
        type: "aws.subnet",
        placement: ["vpc"],
        properties: { cidrBlock: "10.0.0.0/24", availabilityZone: "eu-west-1a" },
      },
      { id: "igw", type: "aws.internet-gateway", properties: { attachedTo: ["vpc"] } },
      { id: "nat", type: "aws.nat-gateway", placement: ["public"] },
      {
        id: "public-routes",
        type: "aws.route-table",
        properties: {
          routes: [{ destination: "internet", gateway: "igw" }],
          associations: ["public"],
        },
      },
      {
        id: "private-routes",
        type: "aws.route-table",
        properties: {
          routes: [{ destination: "internet", gateway: "nat" }],
          associations: ["private-a", "private-b"],
        },
      },
    ];
    // Without the endpoint, the function reaches the queue through the NAT gateway.
    const open = withProperties("worker-sg", {
      rules: [{ direction: "outbound", peer: "any", ports: ["https"] }],
    });
    const out = intent(
      run(variant({ "sqs-endpoint": null, "worker-sg": open }, extra)),
      "worker-jobs",
    );
    expect(out.verdict).toBe("pass");
    expect(out.network).toBe("internet");
    const result = run(variant({ "worker-sg": open }, extra));
    const jobs = intent(result, "worker-jobs");
    expect(jobs.verdict).toBe("pass");
    expect(jobs.network).toBe("private");
  });

  it("reports an endpoint in a single availability zone as a single point of failure", () => {
    const single = findings(run(fixture)).filter(
      (item) => item.code === "AVAILABILITY_SINGLE_POINT",
    );
    expect(single.map((item) => item.subjects[0])).toEqual(["kms-endpoint"]);
  });

  it("reaches a private API only through an endpoint", () => {
    const extra: Json[] = [
      {
        id: "api",
        type: "aws.api-gateway",
        properties: { endpoint: "private", routes: [{ path: "/jobs", target: "jobs" }] },
      },
      {
        id: "api-endpoint",
        type: "aws.interface-endpoint",
        placement: ["private-a"],
        properties: { services: ["api"], privateDns: true },
      },
      { id: "users", type: "core.internet" },
    ];
    const solution = {
      ...variant(
        {
          "endpoint-sg": withProperties("endpoint-sg", {
            attachedTo: ["sqs-endpoint", "kms-endpoint", "api-endpoint"],
          }),
        },
        extra,
      ),
      intents: [
        { id: "worker-api", from: "worker", to: "api", action: "invoke", port: "https" },
        { id: "users-api", from: "users", to: "api", action: "invoke", port: "https" },
      ],
    };
    const result = run(solution);
    expect(intent(result, "worker-api").verdict).toBe("pass");
    expect(intent(result, "users-api").connectivity).toBe("fail");
  });

  it("keeps the traffic off the internet for a private reachable requirement", () => {
    const parsed = parseSolution({ schemaVersion: 1, ...fixture }, officialRegistry);
    if (!parsed.ok) throw new Error("invalid");
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "t",
        title: "t",
        packs: ["core", "aws"],
        requirements: [
          {
            id: "r",
            type: "reachable",
            from: { type: "aws.lambda" },
            to: { type: "aws.kms-key" },
            action: "read",
            private: true,
          },
        ],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    const analysis = analyze(parsed.model, { assumptions: "pack-defaults" });
    const [result] = checkRequirements(parsed.model, analysis, task.task).requirements;
    expect(result?.verdict).toBe("pass");
  });

  it("rejects an endpoint for a component without an endpoint", () => {
    const parsed = parseSolution(
      {
        schemaVersion: 1,
        ...variant({ "sqs-endpoint": withProperties("sqs-endpoint", { services: ["private-a"] }) }),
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
});

describe("Azure private endpoints", () => {
  const network: Json[] = [
    { id: "vnet", type: "azure.vnet", properties: { addressSpace: "10.1.0.0/16" } },
    {
      id: "app-subnet",
      type: "azure.subnet",
      placement: ["vnet"],
      properties: { addressPrefix: "10.1.1.0/24" },
    },
    {
      id: "data-subnet",
      type: "azure.subnet",
      placement: ["vnet"],
      properties: { addressPrefix: "10.1.2.0/24" },
    },
    {
      id: "app",
      type: "azure.vm",
      placement: ["app-subnet"],
      properties: {
        endpoint: "private",
        zones: ["1"],
        roleAssignments: [{ resource: "files", access: "read" }],
      },
    },
    { id: "users", type: "core.internet" },
  ];
  const intents: Json[] = [
    { id: "app-files", from: "app", to: "files", action: "read", port: "https" },
    { id: "users-files", from: "users", to: "files", action: "read", port: "https" },
  ];
  const solution = (files: Json, extra: Json[] = []): Json => ({
    packs: ["core", "azure"],
    components: [
      ...network,
      { id: "files", type: "azure.blob-storage", properties: files },
      ...extra,
    ],
    intents,
  });
  const endpoint = (properties: Json = {}): Json => ({
    id: "files-endpoint",
    type: "azure.private-endpoint",
    placement: ["data-subnet"],
    properties: { resource: "files", privateDns: true, ...properties },
  });

  it("keeps a storage account without public network access private", () => {
    const result = run(solution({ networkAccess: "private" }));
    expect(intent(result, "app-files").codes).toContain("SERVICE_PRIVATE");
    expect(intent(result, "app-files").connectivity).toBe("fail");
    expect(intent(result, "users-files").connectivity).toBe("fail");
  });

  it("reaches it through a private endpoint in the virtual network", () => {
    const result = run(solution({ networkAccess: "private" }, [endpoint()]));
    const app = intent(result, "app-files");
    expect(app.verdict).toBe("pass");
    expect(app.network).toBe("private");
    expect(intent(result, "users-files").connectivity).toBe("fail");
    // The endpoint is zone-redundant, so the intent does not depend on one zone through it.
    const single = findings(result).filter((item) => item.code === "AVAILABILITY_SINGLE_POINT");
    expect(single.map((item) => item.subjects[0])).toEqual(["app", "files"]);
  });

  it("needs the private DNS zone", () => {
    const result = run(solution({ networkAccess: "private" }, [endpoint({ privateDns: false })]));
    expect(intent(result, "app-files").codes).toEqual(
      expect.arrayContaining(["PRIVATE_ENDPOINT_NOT_RESOLVED", "SERVICE_PRIVATE"]),
    );
  });

  it("applies the network security group of the endpoint's subnet", () => {
    const nsg: Json = {
      id: "data-nsg",
      type: "azure.nsg",
      properties: {
        rules: [{ direction: "inbound", peer: "network", effect: "deny" }],
        associations: ["data-subnet"],
      },
    };
    const result = run(solution({ networkAccess: "private" }, [endpoint(), nsg]));
    expect(intent(result, "app-files").connectivity).toBe("fail");
  });

  it("is undecidable under strict when network access is unset", () => {
    const result = run(solution({}), "strict");
    expect(intent(result, "users-files").connectivity).toBe("undecidable");
  });
});
