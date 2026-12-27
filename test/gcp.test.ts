import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  type AvailabilityReport,
  analyze,
  checkRequirements,
  exportTerraform,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

type Solution = {
  components: { id: string; type: string; properties?: Record<string, unknown> }[];
  intents: Record<string, unknown>[];
};

function fixture(name: string): Solution {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/solutions/${name}.json`, import.meta.url), "utf8"),
  );
}

function run(solution: unknown, assumptions: AssumptionPolicy = "strict") {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return { model: parsed.model, result: analyze(parsed.model, { assumptions }) };
}

function intent(solution: unknown, id: string) {
  const { result } = run(solution);
  const access = result.analyses.find((report) => report.id === "access");
  if (access?.id !== "access") throw new Error("missing report");
  const verdict = access.intents.find((candidate) => candidate.intent === id);
  return {
    verdict: verdict?.verdict,
    codes: verdict?.checks.flatMap((check) => check.evidence.map((evidence) => evidence.code)),
  };
}

function properties(solution: Solution, id: string) {
  const found = solution.components.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  found.properties ??= {};
  return found.properties;
}

describe("google cloud networking", () => {
  it("reaches Google services from a subnet with Private Google Access", () => {
    const solution = fixture("valid-gcp-network");
    expect(intent(solution, "web-assets")).toMatchObject({ verdict: "pass" });
    expect(intent(solution, "web-assets").codes).toContain("PRIVATE_SERVICE_ACCESS");
    properties(solution, "app-subnet").privateGoogleAccess = false;
    expect(intent(solution, "web-assets").verdict).toBe("fail");
    expect(intent(solution, "web-assets").codes).not.toContain("PRIVATE_SERVICE_ACCESS");
  });

  it("gives a subnet outbound access through Cloud NAT, without a route", () => {
    const solution = fixture("valid-gcp-network");
    expect(intent(solution, "batch-assets")).toMatchObject({ verdict: "pass" });
    expect(intent(solution, "batch-assets").codes).toContain("NAT_ROUTE");
    solution.components = solution.components.filter((c) => c.id !== "nat");
    expect(intent(solution, "batch-assets").verdict).toBe("fail");
  });

  it("lets instances with an external IP address reach and be reached from the internet", () => {
    const solution = fixture("valid-gcp-network");
    expect(intent(solution, "users-jump")).toMatchObject({ verdict: "pass" });
    expect(intent(solution, "users-jump").codes).toContain("DIRECT_INTERNET");
    expect(intent(solution, "users-web").verdict).toBe("fail");
  });

  it("evaluates the firewall rules that target an instance together, by priority", () => {
    const solution = fixture("valid-gcp-network");
    expect(intent(solution, "lb-web")).toMatchObject({ verdict: "pass" });
    expect(intent(solution, "lb-web").codes).toContain("FILTERS_COMBINED");
    expect(intent(solution, "jump-web").verdict).toBe("fail");
    expect(intent(solution, "jump-web").codes).toContain("FILTER_DENIES");
    // An allow rule at priority 1000 comes before the deny rule at priority 2000.
    (properties(solution, "allow-lb").rules as unknown[]).push({
      direction: "inbound",
      peer: "jump",
      ports: ["ssh"],
    });
    expect(intent(solution, "jump-web").verdict).toBe("pass");
    properties(solution, "deny-internal").priority = 500;
    expect(intent(solution, "jump-web").verdict).toBe("fail");
    expect(intent(solution, "lb-web").verdict).toBe("fail");
  });

  it("applies the implied rules to instances that no firewall rule targets", () => {
    const solution = fixture("valid-gcp-network");
    solution.intents.push({ id: "jump-batch", from: "jump", to: "batch", port: "ssh" });
    expect(intent(solution, "jump-batch").verdict).toBe("fail");
    expect(intent(solution, "jump-batch").codes).toEqual(
      expect.arrayContaining(["DEFAULT_FILTER_APPLIES", "FILTER_DEFAULT_DENIES"]),
    );
    expect(intent(solution, "batch-assets").codes).toContain("FILTER_DEFAULT_ALLOWS");
  });

  it("does not apply firewall rules to a Cloud SQL instance with a private IP address", () => {
    const solution = fixture("valid-gcp-network");
    expect(intent(solution, "web-db")).toMatchObject({ verdict: "pass" });
    expect(intent(solution, "web-db").codes).not.toContain("DEFAULT_FILTER_APPLIES");
  });

  it("knows which failure domains instances and managed services span", () => {
    const { result } = run(fixture("valid-gcp-network"));
    const report = result.analyses.find((r) => r.id === "availability") as AvailabilityReport;
    const facts = Object.fromEntries(report.components.map((fact) => [fact.component, fact]));
    expect(facts["web-b"]).toMatchObject({ availability: "single", domains: ["europe-west1-b"] });
    expect(facts.db?.availability).toBe("managed");
    expect(facts.nat?.availability).toBe("managed");
  });
});

describe("google cloud serverless", () => {
  it("lets anyone call a Cloud Run service only when unauthenticated calls are allowed", () => {
    const solution = fixture("valid-gcp-serverless");
    expect(intent(solution, "users-api")).toMatchObject({ verdict: "pass" });
    properties(solution, "api").allowUnauthenticated = false;
    expect(intent(solution, "users-api").verdict).toBe("fail");
  });

  it("needs an IAM role on Firestore and on a bucket, unless the bucket is public", () => {
    const solution = fixture("valid-gcp-serverless");
    expect(intent(solution, "api-orders")).toMatchObject({ verdict: "pass" });
    properties(solution, "api").iamRoles = [{ resource: "order-events", access: "send" }];
    expect(intent(solution, "api-orders").verdict).toBe("fail");
    solution.intents.push({ id: "users-docs", from: "users", to: "documents", action: "read" });
    expect(intent(solution, "users-docs").verdict).toBe("fail");
    properties(solution, "documents").publicRead = true;
    expect(intent(solution, "users-docs").verdict).toBe("pass");
  });

  it("delivers every message to each subscription, and splits a subscription among its readers", () => {
    const solution = fixture("valid-gcp-serverless");
    const check = () => {
      const { model, result } = run(solution, "pack-defaults");
      const task = parseTask(
        {
          schemaVersion: 1,
          id: "receipts",
          packs: ["core", "gcp"],
          requirements: [
            {
              id: "documents",
              type: "reachable",
              from: { type: "core.internet" },
              to: { type: "gcp.storage-bucket" },
              via: [{ type: "gcp.pubsub-topic" }],
              action: "write",
              everyMessage: true,
            },
          ],
        },
        officialRegistry,
      );
      if (!task.ok) throw new Error(JSON.stringify(task.findings));
      const [requirement] = checkRequirements(model, result, task.task).requirements;
      return {
        verdict: requirement?.verdict,
        codes: requirement?.evidence.map((evidence) => evidence.code),
      };
    };
    expect(check()).toEqual({ verdict: "pass", codes: ["PATH_FOUND", "PATH_EVERY_MESSAGE"] });
    // A second reader of the push subscription gets some of its messages.
    properties(solution, "auditor").iamRoles = [{ resource: "receipts-sub", access: "receive" }];
    solution.intents.push({
      id: "auditor-receipts",
      from: "auditor",
      to: "receipts-sub",
      action: "receive",
    });
    expect(check()).toEqual({ verdict: "fail", codes: ["MESSAGES_SPLIT"] });
  });
});

describe("google cloud terraform", () => {
  it("exports the google provider and the network resources", () => {
    const { model } = run(fixture("valid-gcp-network"));
    const { resources, hcl } = exportTerraform(model);
    expect(hcl).toContain('source = "hashicorp/google"');
    expect(resources.map((resource) => `${resource.type}.${resource.name}`)).toEqual(
      expect.arrayContaining([
        "google_compute_network.vpc",
        "google_compute_subnetwork.app-subnet",
        "google_compute_router_nat.nat_nat",
        "google_compute_firewall.allow-lb",
        "google_sql_database_instance.db",
      ]),
    );
  });
});
