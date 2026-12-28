import { describe, expect, it } from "vitest";
import {
  analyze,
  checkRequirements,
  createRegistry,
  parseSolution,
  parseTask,
  RegistryError,
} from "../src/index";
import { officialPacks, officialRegistry, testPack } from "./helpers/registry";

// #133: a pack names the components a reference may name, such as a DNS record's targets.
function failover(standby: { id: string; type: string; properties?: Record<string, unknown> }) {
  const parsed = parseSolution(
    {
      schemaVersion: 1,
      packs: ["core", "aws"],
      components: [
        {
          id: "dns",
          type: "aws.route53-record",
          properties: {
            failover: true,
            targets: [
              { target: "api-eu", healthCheck: true },
              { target: standby.id, healthCheck: true },
            ],
          },
        },
        { id: "api-eu", type: "aws.api-gateway", properties: { region: "eu-west-1" } },
        standby,
      ],
    },
    officialRegistry,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
  const task = parseTask(
    {
      schemaVersion: 1,
      id: "t",
      packs: ["core", "aws"],
      requirements: [
        {
          id: "survive-region",
          type: "failover",
          select: { type: "aws.route53-record" },
          level: "region",
        },
      ],
    },
    officialRegistry,
  );
  if (!task.ok) throw new Error(JSON.stringify(task.findings));
  const result = analyze(parsed.model, { assumptions: "pack-defaults" });
  const validity = result.analyses.find((report) => report.id === "model-validity");
  const outcome = checkRequirements(parsed.model, result, task.task).requirements[0];
  return {
    findings:
      validity && "findings" in validity
        ? validity.findings.map((finding) => finding.message)
        : undefined,
    verdict: outcome?.verdict,
    messages: outcome?.evidence.map((item) => item.message),
  };
}

describe("allowed targets of references (#133)", () => {
  it("passes failover with an API in each region", () => {
    expect(
      failover({ id: "api-us", type: "aws.api-gateway", properties: { region: "us-east-1" } }),
    ).toMatchObject({ findings: [], verdict: "pass" });
  });

  it.each([
    ["aws.lambda", {}],
    ["aws.dynamodb", { replicaRegions: ["eu-west-1"] }],
  ])("rejects %s as a DNS record's target", (type, extra) => {
    const result = failover({ id: "standby", type, properties: { region: "us-east-1", ...extra } });
    expect(result.findings).toEqual([
      "/components/0/properties/targets/1/target must refer to a component of type aws.alb, aws.api-gateway, aws.cloudfront, aws.ec2 or aws.s3; standby does not qualify.",
    ]);
    expect(result.verdict).toBe("fail");
    expect(result.messages).toContain(
      "dns cannot route to standby, so its route to it counts as none.",
    );
  });

  it("does not forward an intent to a target that is not allowed", () => {
    const parsed = parseSolution(
      {
        schemaVersion: 1,
        packs: ["core", "aws"],
        components: [
          { id: "users", type: "core.internet" },
          { id: "dns", type: "aws.route53-record", properties: { targets: [{ target: "fn" }] } },
          { id: "fn", type: "aws.lambda" },
        ],
        intents: [{ id: "i1", from: "dns", to: "fn", action: "invoke" }],
      },
      officialRegistry,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.findings));
    const result = analyze(parsed.model, { assumptions: "pack-defaults" });
    const access = result.analyses.find((report) => report.id === "access");
    const intent = access && "intents" in access ? access.intents[0] : undefined;
    const forwarding = intent?.checks.find((check) => check.check === "forwarding");
    expect(forwarding?.verdict).toBe("fail");
    expect(forwarding?.evidence.map((item) => item.code)).toEqual(["ROUTE_TARGET_NOT_ALLOWED"]);
  });

  it("checks the lists when packs load", () => {
    const pack = (types: string[]) =>
      testPack({
        types: [
          {
            id: "acme.record",
            label: "Record",
            category: "edge",
            traits: { forwarder: { routes: { property: "targets" } } },
            properties: {
              targets: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    target: {
                      type: "string",
                      "x-component-ref": true,
                      "x-component-types": { types },
                    },
                  },
                },
              },
            },
          },
        ],
      });
    // A pack names its own types and those of the packs it requires.
    expect(() => createRegistry([...officialPacks, pack(["acme.record"])])).not.toThrow();
    try {
      createRegistry([...officialPacks, pack(["acme.unknown"])]);
      throw new Error("expected a registry error");
    } catch (error) {
      if (!(error instanceof RegistryError)) throw error;
      expect(error.findings.map((finding) => finding.code)).toEqual(["PACK_REFERENCE_UNKNOWN"]);
    }
  });
});
