import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

// Undecidable requirement results name the unset properties that would decide them.
function run(requirements: object[], properties: Record<string, unknown> = {}) {
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "aws"],
      components: [
        { id: "users", type: "core.internet" },
        { id: "api", type: "aws.api-gateway", properties: { routes: [{ target: "fn" }] } },
        { id: "fn", type: "aws.lambda", properties: { permissions: [] } },
        { id: "orders", type: "aws.dynamodb", properties },
        { id: "files", type: "aws.s3", properties: { publicAccess: false, ...properties } },
      ],
      intents: [
        { id: "i1", from: "users", to: "api", action: "invoke", port: "https" },
        { id: "i2", from: "api", to: "fn", action: "invoke" },
      ],
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    { schemaVersion: 1, id: "missing", packs: ["core", "aws"], requirements },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions: "strict" });
  return checkRequirements(parsed.model, result, task.task).requirements;
}

describe("missing properties on requirement results", () => {
  it("lists the unset properties of the chain's undecidable intents", () => {
    const [result] = run([
      {
        id: "r1",
        type: "reachable",
        from: { category: "external" },
        to: { type: "aws.lambda" },
      },
    ]);
    expect(result?.verdict).toBe("undecidable");
    expect(result?.missing).toEqual([{ component: "api", property: "endpoint" }]);
  });

  it("lists them per item, sorted, and for the requirement", () => {
    const [result] = run([
      {
        id: "r1",
        type: "configured",
        select: { category: "data-store" },
        controls: ["deletion-protection", "versioning"],
      },
    ]);
    expect(result?.verdict).toBe("undecidable");
    expect(result?.items?.map((item) => [item.component, item.missing])).toEqual([
      ["files", [{ component: "files", property: "versioning" }]],
      ["orders", [{ component: "orders", property: "deletionProtection" }]],
    ]);
    expect(result?.missing).toEqual([
      { component: "files", property: "versioning" },
      { component: "orders", property: "deletionProtection" },
    ]);
  });

  it("leaves it out of decided results", () => {
    const [result] = run(
      [
        {
          id: "r1",
          type: "configured",
          select: { type: "aws.dynamodb" },
          controls: ["deletion-protection"],
        },
      ],
      { deletionProtection: true },
    );
    expect(result?.verdict).toBe("pass");
    expect(result).not.toHaveProperty("missing");
    expect(result?.items?.[0]).not.toHaveProperty("missing");
  });

  it("collects the undecidable members of an any-of group", () => {
    const [result] = run([
      {
        id: "g",
        type: "any-of",
        requirements: [
          {
            id: "a",
            type: "configured",
            select: { type: "aws.dynamodb" },
            controls: ["deletion-protection"],
          },
          { id: "b", type: "uses", select: { type: "aws.sqs" } },
        ],
      },
    ]);
    expect(result?.verdict).toBe("undecidable");
    expect(result?.missing).toEqual([{ component: "orders", property: "deletionProtection" }]);
  });
});
