import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AssumptionPolicy,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

// The web tier demo: CloudFront, a load balancer, app servers and a PostgreSQL database.
const demo = JSON.parse(readFileSync("demo/src/scenarios/web-tier.json", "utf8")) as {
  solution: {
    components: { id: string; properties?: Record<string, unknown> }[];
    intents: { id: string; port?: string }[];
  };
};

interface Change {
  /** The load balancer reaches the app servers over HTTPS. */
  httpsToApp?: boolean;
  requireTls?: boolean;
}

function run(change: Change, assumptions: AssumptionPolicy = "pack-defaults", extra = {}) {
  const solution = structuredClone(demo.solution);
  const component = (id: string) => {
    const found = solution.components.find((item) => item.id === id);
    if (!found) throw new Error(id);
    return found;
  };
  if (change.httpsToApp) {
    const intent = solution.intents.find((item) => item.id === "alb-app");
    if (intent) intent.port = "https";
    for (const id of ["alb-sg", "app-sg"]) {
      const rules = component(id).properties?.rules as { ports?: string[] }[];
      for (const rule of rules) {
        if (rule.ports) rule.ports = rule.ports.map((port) => (port === "http" ? "https" : port));
      }
    }
  }
  if (change.requireTls !== undefined) {
    const db = component("db");
    db.properties = { ...db.properties, requireTls: change.requireTls };
  }
  const parsed = parseSolution(
    { schemaVersion: 1, packs: ["core", "aws"], ...solution },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "encrypted-in-transit",
      packs: ["core", "aws"],
      requirements: [
        {
          id: "r1",
          type: "reachable",
          from: { category: "external" },
          to: { type: "aws.rds" },
          action: "read",
          via: [{ type: "aws.cloudfront" }],
          encryptedInTransit: true,
          ...extra,
        },
      ],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions });
  const requirement = checkRequirements(parsed.model, result, task.task).requirements[0];
  return {
    verdict: requirement?.verdict,
    codes: requirement?.evidence.map((item) => item.code),
    messages: requirement?.evidence.map((item) => item.message),
  };
}

describe("reachable with encryptedInTransit", () => {
  it("fails a chain with a hop over HTTP", () => {
    const result = run({ requireTls: true });
    expect(result.verdict).toBe("fail");
    expect(result.messages).toEqual([
      "users → cdn (users-cdn) → alb (cdn-alb) → app (alb-app) → db (app-db) is not encrypted in transit on: alb-app.",
    ]);
  });

  it("passes when every hop uses an encrypted port or a target that requires TLS", () => {
    const result = run({ httpsToApp: true, requireTls: true });
    expect(result.verdict).toBe("pass");
    expect(result.messages).toContain(
      "Every intent of users → cdn (users-cdn) → alb (cdn-alb) → app (alb-app) → db (app-db) is encrypted in transit.",
    );
  });

  it("fails a database port when the database accepts connections without TLS", () => {
    const result = run({ httpsToApp: true, requireTls: false });
    expect(result.verdict).toBe("fail");
    expect(result.codes).toEqual(["HOP_NOT_ENCRYPTED"]);
    expect(result.messages?.[0]).toContain("on: app-db.");
  });

  it("cannot decide a database whose TLS setting is unset", () => {
    const result = run({ httpsToApp: true }, "strict");
    expect(result.verdict).toBe("undecidable");
    expect(result.codes).toContain("HOP_ENCRYPTION_UNKNOWN");
  });

  it("combines with private", () => {
    const result = run({ requireTls: true }, "pack-defaults", { private: true });
    expect(result.verdict).toBe("fail");
    expect(result.codes).toEqual(["PATH_THROUGH_INTERNET", "HOP_NOT_ENCRYPTED"]);
  });
});
