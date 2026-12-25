import { describe, expect, it } from "vitest";
import {
  type AnalyzeOptions,
  analyze,
  checkRequirements,
  parseSolution,
  parseTask,
} from "../src/index";
import { officialRegistry } from "./helpers/registry";

// Q41: requirements that check each matching component return one item per component.
const solution = {
  schemaVersion: 1,
  packs: ["core", "aws"],
  components: [
    { id: "users", type: "core.internet" },
    {
      id: "dns",
      type: "aws.route53-record",
      properties: { name: "shop", targets: [{ target: "cdn", healthCheck: true }] },
    },
    { id: "cdn", type: "aws.cloudfront", properties: { origins: [{ target: "site" }] } },
    { id: "site", type: "aws.s3", properties: { requireTls: true, versioning: false } },
    { id: "archive", type: "aws.s3", properties: { requireTls: true, versioning: true } },
    { id: "orders", type: "aws.dynamodb", properties: { pointInTimeRecovery: true } },
    { id: "app", type: "aws.lambda", properties: { permissions: [] } },
  ],
  intents: [],
};

function results(requirements: Record<string, unknown>[], options: AnalyzeOptions = {}) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      requirements: requirements.map((requirement, index) => ({
        id: `r${index + 1}`,
        ...requirement,
      })),
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  return checkRequirements(parsed.model, analyze(parsed.model, options), task.task).requirements;
}

const summary = (items: { component: string; verdict: string }[] | undefined) =>
  items?.map((item) => `${item.component}:${item.verdict}`);

describe("per-component requirement results (Q41)", () => {
  it("gives each matching component its own verdict and evidence", () => {
    const [result] = results([
      {
        type: "configured",
        select: { type: "aws.s3" },
        controls: ["encryption-in-transit", "versioning"],
      },
    ]);
    expect(result?.verdict).toBe("fail");
    expect(summary(result?.items)).toEqual(["archive:pass", "site:fail"]);
    expect(result?.items?.[1]?.evidence.map((item) => item.message)).toEqual([
      "site has encryption-in-transit on.",
      "site has versioning off.",
    ]);
    // The requirement's evidence is the items' evidence, in order.
    expect(result?.evidence).toEqual(result?.items?.flatMap((item) => item.evidence));
  });

  it("covers encrypted, recoverable, redundant and failover", () => {
    const [encrypted, recoverable, redundant, failover] = results(
      [
        { type: "encrypted", select: { category: "data-store" } },
        { type: "recoverable", select: { category: "data-store" } },
        { type: "redundant", select: { category: "data-store" } },
        { type: "failover", select: { type: "aws.route53-record" } },
      ],
      { assumptions: "pack-defaults" },
    );
    expect(summary(encrypted?.items)).toEqual(["archive:pass", "orders:pass", "site:pass"]);
    // S3 keeps no backups of its own.
    expect(summary(recoverable?.items)).toEqual(["archive:fail", "orders:pass", "site:fail"]);
    expect(summary(redundant?.items)).toEqual(["archive:pass", "orders:pass", "site:pass"]);
    expect(summary(failover?.items)).toEqual(["dns:fail"]);
  });

  it("is empty when nothing matches", () => {
    const [result] = results([{ type: "encrypted", select: { type: "aws.rds" } }]);
    expect(result?.verdict).toBe("fail");
    expect(result?.items).toEqual([]);
  });

  it("is absent when the requirement is decided as a whole", () => {
    const [together, withoutReport, reachable, uses] = [
      ...results([{ type: "redundant", select: { category: "data-store" }, together: true }]),
      ...results([{ type: "redundant", select: { category: "data-store" } }], {
        analyses: ["access"],
      }),
      ...results([
        { type: "reachable", from: { type: "core.internet" }, to: { type: "aws.s3" } },
        { type: "uses", select: { type: "aws.lambda" } },
      ]),
    ];
    expect(together?.items).toBeUndefined();
    expect(withoutReport?.verdict).toBe("undecidable");
    expect(withoutReport?.items).toBeUndefined();
    expect(reachable?.items).toBeUndefined();
    expect(uses?.items).toBeUndefined();
  });
});
