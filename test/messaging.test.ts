import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, checkRequirements, parseSolution, parseTask } from "../src/index";
import { officialRegistry } from "./helpers/registry";

const fixture = () =>
  JSON.parse(
    readFileSync(new URL("./fixtures/solutions/valid-messaging.json", import.meta.url), "utf8"),
  );

function check(solution: unknown, requirement: Record<string, unknown>) {
  const parsed = parseSolution(solution, officialRegistry);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      provided: [{ id: "users", type: "core.internet" }],
      requirements: [{ id: "r", type: "reachable", from: { id: "users" }, ...requirement }],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = checkRequirements(parsed.model, analyze(parsed.model), task.task).requirements[0];
  if (!result) throw new Error("no result");
  return result;
}

const intent = (solution: { intents: { id: string }[] }, id: string) =>
  solution.intents.find((candidate) => candidate.id === id) as unknown as Record<string, unknown>;

describe("messaging (Q32)", () => {
  it("follows data from a queue to the consumer that receives from it", () => {
    // Issue #32: orders reach the workers through a queue.
    const result = check(fixture(), {
      to: { type: "aws.dynamodb" },
      action: "write",
      via: [{ type: "aws.sqs" }],
    });
    expect(result.verdict).toBe("pass");
    expect(result.evidence[0]?.message).toBe(
      "Reachable: users → api (i1) → intake (i2) → orders-topic (i3) → orders-queue (i4) → worker (i5) → orders (i6).",
    );
    expect(result.chain?.find((step) => step.intent === "i5")).toEqual({
      intent: "i5",
      from: "worker",
      to: "orders-queue",
      flow: "reverse",
      verdict: "pass",
    });
  });

  it("follows a stream through Firehose to S3", () => {
    expect(
      check(fixture(), {
        to: { type: "aws.s3" },
        action: "write",
        via: [{ type: "aws.kinesis" }, { type: "aws.firehose" }],
      }).verdict,
    ).toBe("pass");
  });

  it("needs the consumer's permission to receive", () => {
    const solution = fixture();
    const worker = solution.components.find((c: { id: string }) => c.id === "worker");
    worker.properties.permissions = [{ resource: "orders", access: "write" }];
    expect(check(solution, { to: { type: "aws.dynamodb" }, action: "write" }).verdict).toBe("fail");
  });

  it("does not let a queue push to its consumer", () => {
    // Messages are not sent from a queue; the consumer receives them.
    const solution = fixture();
    intent(solution, "i5").from = "orders-queue";
    intent(solution, "i5").to = "worker";
    intent(solution, "i5").action = "send";
    const parsed = parseSolution(solution, officialRegistry);
    if (!parsed.ok) throw new Error("solution");
    const access = analyze(parsed.model).analyses.find((r) => r.id === "access");
    const verdict =
      access?.id === "access" ? access.intents.find((v) => v.intent === "i5") : undefined;
    expect(verdict?.verdict).toBe("fail");
  });
});
