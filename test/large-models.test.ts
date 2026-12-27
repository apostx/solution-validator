import { describe, expect, it } from "vitest";
import {
  type AnalysisResult,
  analyze,
  checkRequirements,
  collect,
  exportTerraform,
  parseSolution,
  parseTask,
} from "../src/index";
import { largeSolution } from "./helpers/large-model";
import { officialRegistry } from "./helpers/registry";

function parse(cells: number) {
  const parsed = parseSolution(largeSolution(cells), officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings.slice(0, 3)));
  return parsed.model;
}

function summary(result: AnalysisResult) {
  return Object.fromEntries(
    result.analyses.map((report) => [
      report.id,
      {
        summary: "summary" in report ? report.summary : undefined,
        findings: report.findings.length,
      },
    ]),
  );
}

const task = parseTask(
  {
    schemaVersion: 1,
    id: "t",
    packs: ["core"],
    provided: [{ id: "users", type: "core.internet" }],
    requirements: [
      {
        id: "read",
        type: "reachable",
        from: { id: "users" },
        to: { category: "data-store" },
        action: "read",
      },
      {
        id: "closed",
        type: "not-reachable",
        from: { id: "users" },
        to: { category: "data-store" },
      },
    ],
  },
  officialRegistry,
);

describe("large models (Iteration 37)", () => {
  it("scales the results of one copy of a solution to many copies", () => {
    const one = summary(analyze(parse(1), { level: "detailed" }));
    const many = summary(analyze(parse(60), { level: "detailed" }));
    for (const [id, report] of Object.entries(one)) {
      const scaled = many[id];
      expect(scaled?.findings).toBe((report?.findings ?? 0) * 60);
      if (report?.summary) {
        expect(scaled?.summary).toEqual({
          pass: report.summary.pass * 60,
          fail: report.summary.fail * 60,
          undecidable: report.summary.undecidable * 60,
        });
      }
    }
  });

  it("gives the same results again, for an equal model and for each assumption policy", () => {
    const model = parse(30);
    const strict = analyze(model);
    const defaults = analyze(model, { assumptions: "pack-defaults" });
    expect(analyze(model)).toEqual(strict);
    expect(analyze(parse(30))).toEqual(strict);
    expect(analyze(parse(30), { assumptions: "pack-defaults" })).toEqual(defaults);
  });

  it("checks requirements, collects facts and exports Terraform for a large model", () => {
    if (!task.ok) throw new Error(JSON.stringify(task.findings));
    const verdicts = (cells: number) => {
      const model = parse(cells);
      return checkRequirements(model, analyze(model), task.task).requirements.map((item) => [
        item.requirement,
        item.verdict,
      ]);
    };
    expect(verdicts(60)).toEqual(verdicts(1));
    const model = parse(60);
    const result = analyze(model);
    expect(collect(model, result).totals.components).toBe(model.components.length);
    expect(exportTerraform(model).resources.length).toBeGreaterThan(model.components.length);
  });
});
