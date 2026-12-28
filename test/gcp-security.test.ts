import { describe, expect, it } from "vitest";
import {
  type AccessReport,
  analyze,
  checkRequirements,
  exportTerraform,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

// Cloud KMS keys and Secret Manager secrets in the gcp pack: Google's services use a
// customer-managed key through their own service agents, so callers need no grant on it.
function model(kmsKey: string | undefined) {
  const key = kmsKey ? { kmsKey } : {};
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "gcp"],
      components: [
        {
          id: "key",
          type: "gcp.kms-key",
          properties: { location: "europe-west1", rotation: true },
        },
        {
          id: "app",
          type: "gcp.cloud-run-service",
          properties: {
            region: "europe-west1",
            allowUnauthenticated: false,
            iamRoles: [
              { resource: "orders", access: "read-write" },
              { resource: "files", access: "read" },
              { resource: "db-password", access: "read" },
            ],
          },
        },
        { id: "orders", type: "gcp.firestore", properties: { location: "europe-west1", ...key } },
        {
          id: "files",
          type: "gcp.storage-bucket",
          properties: { location: "europe-west1", publicRead: false, ...key },
        },
        { id: "db-password", type: "gcp.secret", properties: key },
        { id: "events", type: "gcp.pubsub-topic", properties: { subscriptions: [], ...key } },
      ],
      intents: [
        { id: "i1", from: "app", to: "orders", action: "write" },
        { id: "i2", from: "app", to: "files", action: "read" },
        { id: "i3", from: "app", to: "db-password", action: "read" },
      ],
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  return parsed.model;
}

describe("Google Cloud keys and secrets", () => {
  it("passes encrypted with a customer-managed key on Google Cloud", () => {
    const task = parseTask(
      {
        schemaVersion: 1,
        id: "cmek",
        packs: ["core", "gcp"],
        requirements: [
          {
            id: "r1",
            type: "encrypted",
            select: { category: "data-store" },
            customerManagedKey: true,
          },
          { id: "r2", type: "encrypted", select: { type: "gcp.secret" }, customerManagedKey: true },
          { id: "r3", type: "configured", select: { type: "gcp.kms-key" }, controls: ["rotation"] },
        ],
      },
      officialRegistry,
    );
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    for (const [kmsKey, verdict] of [
      ["key", "pass"],
      [undefined, "fail"],
    ] as const) {
      const solution = model(kmsKey);
      const result = analyze(solution, { assumptions: "pack-defaults" });
      const verdicts = checkRequirements(solution, result, task.task).requirements.map(
        (requirement) => requirement.verdict,
      );
      expect(verdicts).toEqual([verdict, verdict, "pass"]);
    }
  });

  it("lets callers use data encrypted with a key that the service uses", () => {
    const solution = model("key");
    const result = analyze(solution, { assumptions: "pack-defaults" });
    const access = result.analyses.find((report) => report.id === "access") as AccessReport;
    expect(access.intents.map((intent) => [intent.intent, intent.verdict])).toEqual([
      ["i1", "pass"],
      ["i2", "pass"],
      ["i3", "pass"],
    ]);
  });

  it("exports the keys of the stores", () => {
    const resources = exportTerraform(model("key")).resources;
    const of = (component: string) => resources.find((item) => item.component === component);
    expect(of("key")?.type).toBe("google_kms_crypto_key");
    expect(of("db-password")?.type).toBe("google_secret_manager_secret");
    expect(of("events")?.arguments.kms_key_name).toEqual({ ref: "google_kms_crypto_key.key.id" });
    expect(of("files")?.blocks.find((block) => block.name === "encryption")?.arguments).toEqual({
      default_kms_key_name: { ref: "google_kms_crypto_key.key.id" },
    });
    expect(of("orders")?.blocks.find((block) => block.name === "cmek_config")).toBeDefined();
    expect(
      exportTerraform(model(undefined))
        .resources.find((item) => item.component === "files")
        ?.blocks.some((block) => block.name === "encryption"),
    ).toBe(false);
  });
});
