import type { SolutionModel } from "../core/model";
import { findComponentReferences } from "../core/property-schema";
import type { Component } from "../core/solution-schema";
import { createFinding, type Finding } from "../messages/finding";
import { compareStrings } from "../util/compare";
import { checkCompatibility } from "./checks/compatibility";
import { describePurpose, resolveIntent } from "./checks/intent-context";
import { combineVerdicts, type IntentVerdict } from "./verdict";

/**
 * Decides for every intent whether the target's type accepts it from the source's type
 * (check 1 of the intent verification). Undecidable when an end, a type, the purpose or the
 * accepts rules are missing.
 */
export function checkConnectionValidity(model: SolutionModel): {
  intents: IntentVerdict[];
  findings: Finding[];
} {
  const intents: IntentVerdict[] = [];
  const findings: Finding[] = [];
  for (const intent of model.intents) {
    const resolution = resolveIntent(model, intent);
    if ("missing" in resolution) {
      intents.push({
        intent: intent.id,
        verdict: "undecidable",
        checks: [{ check: "compatibility", verdict: "undecidable", evidence: resolution.missing }],
      });
      continue;
    }
    const { resolved } = resolution;
    const check = checkCompatibility(model, resolved);
    intents.push({ intent: intent.id, verdict: combineVerdicts([check.verdict]), checks: [check] });
    if (check.verdict === "fail") {
      findings.push(
        createFinding("CONNECTION_NOT_ACCEPTED", [intent.id], {
          intent: intent.id,
          fromType: resolved.fromType.id,
          toType: resolved.toType.id,
          purpose: describePurpose(intent),
        }),
      );
    } else if (check.verdict === "undecidable") {
      findings.push(
        createFinding("CONNECTION_RULES_MISSING", [intent.id], {
          intent: intent.id,
          type: resolved.toType.id,
        }),
      );
    }
  }
  // Stable sort: intents that share an id keep their order in the model.
  intents.sort((a, b) => compareStrings(a.intent, b.intent));
  return { intents, findings: [...findings, ...unconnected(model)] };
}

/**
 * Components that nothing connects to the rest of the solution (Q52), such as a forgotten
 * function or a security group attached to nothing. A component that intents can name (its
 * type has an endpoint or is a principal) is connected when an intent names it or another such
 * component refers to it, as an API's route or a store's key does; a filter, a zone or a backup
 * plan that refers to it does not use it. Any other component (a zone, a filter, a router, a
 * backup plan) is connected when it refers to another component, another component refers to
 * it, or it is placed in a zone or holds one.
 */
function unconnected(model: SolutionModel): Finding[] {
  const nameable = (component: Component) => {
    const traits = model.getType(component)?.traits;
    return traits?.endpoint !== undefined || traits?.principal !== undefined;
  };
  const named = new Set<string>();
  for (const intent of model.intents) {
    named.add(intent.from);
    named.add(intent.to);
  }
  const used = new Set<string>();
  const referenced = new Set<string>();
  const linked = new Set<string>();
  for (const component of model.components) {
    const type = model.getType(component);
    const values = component.properties ?? {};
    for (const reference of type ? findComponentReferences(type.properties, values) : []) {
      if (reference.id === component.id) continue;
      if (nameable(component)) used.add(reference.id);
      referenced.add(reference.id);
      linked.add(component.id);
    }
    for (const zone of component.placement ?? []) {
      if (zone === component.id) continue;
      linked.add(component.id);
      linked.add(zone);
    }
  }
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const component of model.components) {
    if (seen.has(component.id)) continue;
    seen.add(component.id);
    // Unknown types are reported by the model validity analysis.
    if (!model.getType(component) || named.has(component.id)) continue;
    const connected = nameable(component)
      ? used.has(component.id)
      : referenced.has(component.id) || linked.has(component.id);
    if (connected) continue;
    findings.push(
      createFinding("COMPONENT_UNCONNECTED", [component.id], { component: component.id }),
    );
  }
  return findings;
}
