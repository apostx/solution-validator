import type { AnalysisResult, VerdictSummary } from "../analysis/analyze";
import type { AvailabilityFact } from "../analysis/availability";
import {
  type AccessContext,
  authenticatorOf,
  checkAuthorization,
  checkConnectivity,
  checkForwarding,
  encryptionKey,
  endpointPorts,
  routeAllowed,
} from "../analysis/checks/access-checks";
import type { ResolvedIntent } from "../analysis/checks/intent-context";
import { samePort } from "../analysis/checks/ports";
import { qualifiesAsKey } from "../analysis/model-validity";
import {
  invalidValue,
  type MissingProperty,
  ParameterResolver,
  stringFieldItems,
} from "../analysis/parameters";
import {
  combineVerdicts,
  createEvidence,
  type Evidence,
  type IntentVerdict,
  type Verdict,
} from "../analysis/verdict";
import type { Meta } from "../core/ids";
import type { SolutionModel } from "../core/model";
import type { ComponentType } from "../core/registry";
import type { Component, Intent } from "../core/solution-schema";
import { isTraitId } from "../core/traits";
import { createFinding, type Finding, sortFindings } from "../messages/finding";
import { compareStrings, sortedUnique } from "../util/compare";
import type {
  AnyOfRequirement,
  AuthenticatedRequirement,
  ConfiguredRequirement,
  EncryptedRequirement,
  FailoverRequirement,
  LeastPrivilegeRequirement,
  NotReachableRequirement,
  ReachableRequirement,
  RecoverableRequirement,
  RedundantRequirement,
  Requirement,
  Selector,
  SingleRequirement,
  Task,
  UsesRequirement,
} from "./task-schema";

/** One intent of the chain a `reachable` verdict is based on. */
export interface ChainStep {
  intent: string;
  /** The intent's own ends: `from` opens the connection. */
  from: string;
  to: string;
  /** `reverse` when the data flows from `to` to `from`, as when receiving from a queue. */
  flow?: "reverse";
  /** The intent's access verdict: `pass`, or `undecidable` in an undecidable chain. */
  verdict: Verdict;
}

export interface RequirementResult {
  requirement: string;
  type: Requirement["type"];
  verdict: Verdict;
  evidence: Evidence[];
  /**
   * For `reachable` requirements with a chain of intents (`pass` or `undecidable`, or a chain
   * that bypasses `via`): the chain in order, so consumers can show it with their own labels or
   * link it to a diagram.
   */
  chain?: ChainStep[];
  /**
   * For requirements that check each matching component on its own (`redundant` without
   * `together`, `failover`, `encrypted`, `recoverable`, `configured` and `least-privilege`): one item per matching
   * component, sorted by id, with its own verdict and evidence; empty when nothing matches.
   * The requirement's verdict combines theirs, and its evidence is theirs in order. Consumers
   * can use them to credit a requirement that some components meet. Absent when the
   * requirement is decided as a whole.
   */
  items?: RequirementItem[];
  /**
   * For `any-of` groups: the result of each alternative, in the task's order. Alternatives get
   * no findings of their own; only the group counts towards the task's verdict and summary.
   */
  members?: RequirementResult[];
  /**
   * For `undecidable` results: the properties whose unset values made it undecidable (strict
   * policy), sorted by component and property. Setting them may decide it. They come from the
   * evidence, from the undecidable intents of the `chain`, and from the undecidable `members`
   * of an `any-of` group. Empty when other things are not known, such as a failure domain.
   */
  missing?: MissingProperty[];
  /** The requirement's `meta`, unchanged, so consumers can weight requirements. */
  meta: Meta;
}

/** How one matching component fares against a requirement. */
export interface RequirementItem {
  component: string;
  verdict: Verdict;
  evidence: Evidence[];
  /** For `undecidable` items: the properties whose unset values made them undecidable. */
  missing?: MissingProperty[];
}

export interface RequirementsResult {
  task: string;
  /**
   * `fail` if any requirement fails or a provided component is missing or changed; otherwise
   * `undecidable` if any requirement is undecidable; otherwise `pass`.
   */
  verdict: Verdict;
  summary: VerdictSummary;
  /** One result per requirement, in the task's order. */
  requirements: RequirementResult[];
  findings: Finding[];
  /** The task's `meta`, unchanged. */
  meta: Meta;
}

/**
 * Checks a task's requirements against a solution and its analysis result. Intent verdicts come
 * from the result's `access` report; `not-reachable` checks direct access with the same checks
 * and the assumption policy the analysis used. The library does not score: consumers weight the
 * verdicts with the requirements' `meta`.
 *
 * The task must be one that `parseTask` accepted, and the result must come from `analyze` on
 * the same model.
 */
export function checkRequirements(
  model: SolutionModel,
  analysis: AnalysisResult,
  task: Task,
): RequirementsResult {
  const findings: Finding[] = [];
  let providedBroken = false;
  for (const provided of task.provided ?? []) {
    const component = model.getComponent(provided.id);
    if (!component) {
      providedBroken = true;
      findings.push(
        createFinding("TASK_PROVIDED_MISSING", [provided.id], { component: provided.id }),
      );
    } else if (component.type !== provided.type) {
      providedBroken = true;
      findings.push(
        createFinding("TASK_PROVIDED_CHANGED", [provided.id], {
          component: provided.id,
          actual: component.type,
          expected: provided.type,
        }),
      );
    }
  }

  for (const role of task.roles ?? []) {
    if (!model.components.some((component) => component.roles?.includes(role.id))) {
      findings.push(createFinding("TASK_ROLE_UNASSIGNED", [], { role: role.id }));
    }
  }

  const access = analysis.analyses.find((report) => report.id === "access");
  const availabilityReport = analysis.analyses.find((report) => report.id === "availability");
  const context: RequirementContext = {
    model,
    availability:
      availabilityReport?.id === "availability"
        ? new Map(availabilityReport.components.map((fact) => [fact.component, fact]))
        : undefined,
    intentVerdicts: access?.id === "access" ? indexVerdicts(access.intents) : undefined,
    intentNetworks: new Map(
      access?.id === "access"
        ? access.intents.flatMap((intent) =>
            intent.network === undefined ? [] : [[intent.intent, intent.network] as const],
          )
        : [],
    ),
    intentMissing: new Map(
      access?.id === "access"
        ? access.intents.map(
            (intent) =>
              [
                intent.intent,
                unsetProperties(intent.checks.flatMap((check) => check.evidence)),
              ] as const,
          )
        : [],
    ),
    access: {
      model,
      resolver: new ParameterResolver(analysis.options.assumptions),
      level: analysis.options.level,
    },
  };

  const requirements = task.requirements.map((requirement): RequirementResult => {
    const result =
      requirement.type === "any-of"
        ? checkAnyOf(context, requirement)
        : toResult(context, requirement, checkRequirement(context, requirement));
    const { verdict } = result;
    if (verdict === "fail") {
      findings.push(
        createFinding("REQUIREMENT_FAILED", [requirement.id], { requirement: requirement.id }),
      );
    } else if (verdict === "undecidable") {
      findings.push(
        createFinding("REQUIREMENT_UNDECIDABLE", [requirement.id], {
          requirement: requirement.id,
        }),
      );
    }
    return result;
  });

  const summary = { pass: 0, fail: 0, undecidable: 0 };
  for (const result of requirements) summary[result.verdict] += 1;
  const verdicts = requirements.map((result) => result.verdict);
  return {
    task: task.id,
    verdict: combineVerdicts(providedBroken ? [...verdicts, "fail"] : verdicts),
    summary,
    requirements,
    findings: sortFindings(findings),
    meta: task.meta ?? {},
  };
}

interface RequirementContext {
  model: SolutionModel;
  /** Availability per component, when the result has an availability report. */
  availability: Map<string, AvailabilityFact> | undefined;
  intentVerdicts: Map<string, Verdict> | undefined;
  /** How each intent's traffic goes, from the access analysis. */
  intentNetworks: Map<string, "private" | "internet">;
  /** The unset properties each intent's checks name, from the access analysis. */
  intentMissing: Map<string, MissingProperty[]>;
  access: AccessContext;
}

interface Outcome {
  verdict: Verdict;
  evidence: Evidence[];
  chain?: ChainStep[];
  items?: RequirementItem[];
  members?: RequirementResult[];
}

/** A requirement's outcome from its matching components' own outcomes. */
function fromItems(items: RequirementItem[]): Outcome {
  return {
    verdict: combineVerdicts(items.map((item) => item.verdict)),
    evidence: items.flatMap((item) => item.evidence),
    items: items.map((item) =>
      item.verdict === "undecidable" ? { ...item, missing: unsetProperties(item.evidence) } : item,
    ),
  };
}

/** The properties that `PROPERTY_UNSET` evidence names, sorted and without repeats. */
function unsetProperties(evidence: readonly Evidence[]): MissingProperty[] {
  return sortMissing(
    evidence.flatMap((item) =>
      item.code === "PROPERTY_UNSET" &&
      typeof item.params.component === "string" &&
      typeof item.params.property === "string"
        ? [{ component: item.params.component, property: item.params.property }]
        : [],
    ),
  );
}

function sortMissing(pairs: readonly MissingProperty[]): MissingProperty[] {
  const unique = new Map(pairs.map((pair) => [`${pair.component}\u0000${pair.property}`, pair]));
  return [...unique.values()].sort(
    (a, b) => compareStrings(a.component, b.component) || compareStrings(a.property, b.property),
  );
}

/** Why an undecidable outcome is undecidable, as far as unset properties go. */
function missingOf(context: RequirementContext, outcome: Outcome): MissingProperty[] {
  if (outcome.members) {
    return sortMissing(
      outcome.members.flatMap((member) =>
        member.verdict === "undecidable" ? (member.missing ?? []) : [],
      ),
    );
  }
  return sortMissing([
    ...unsetProperties(outcome.evidence),
    ...(outcome.chain ?? []).flatMap((step) =>
      step.verdict === "undecidable" ? (context.intentMissing.get(step.intent) ?? []) : [],
    ),
  ]);
}

/** The outcome when a per-component requirement's selector matches nothing. */
function nothingSelected(selector: Selector): Outcome {
  return {
    verdict: "fail",
    evidence: [createEvidence("SELECTOR_EMPTY", { selector: describeSelector(selector) })],
    items: [],
  };
}

function toResult(
  context: RequirementContext,
  requirement: Requirement,
  outcome: Outcome,
): RequirementResult {
  const { verdict, evidence, chain, items, members } = outcome;
  return {
    requirement: requirement.id,
    type: requirement.type,
    verdict,
    evidence,
    ...(chain ? { chain } : {}),
    ...(items ? { items } : {}),
    ...(members ? { members } : {}),
    ...(verdict === "undecidable" ? { missing: missingOf(context, outcome) } : {}),
    meta: requirement.meta ?? {},
  };
}

/**
 * Met when any alternative is met; failed when every alternative fails; undecidable otherwise,
 * because an alternative that cannot be decided might be met.
 */
function checkAnyOf(context: RequirementContext, requirement: AnyOfRequirement): RequirementResult {
  const members = requirement.requirements.map((member) =>
    toResult(context, member, checkRequirement(context, member)),
  );
  const ids = (verdict?: Verdict) =>
    members
      .filter((member) => verdict === undefined || member.verdict === verdict)
      .map((member) => member.requirement)
      .join(", ");
  const passed = members.filter((member) => member.verdict === "pass");
  const params = { requirement: requirement.id };
  let outcome: Outcome;
  if (passed.length > 0) {
    outcome = {
      verdict: "pass",
      evidence: [
        createEvidence("ANY_OF_MET", { ...params, members: ids("pass") }),
        ...passed.flatMap((member) => member.evidence),
      ],
    };
  } else if (members.every((member) => member.verdict === "fail")) {
    outcome = {
      verdict: "fail",
      evidence: [
        createEvidence("ANY_OF_NOT_MET", { ...params, members: ids() }),
        ...members.flatMap((member) => member.evidence),
      ],
    };
  } else {
    outcome = {
      verdict: "undecidable",
      evidence: [
        createEvidence("ANY_OF_UNDECIDABLE", { ...params, members: ids("undecidable") }),
        ...members.flatMap((member) => member.evidence),
      ],
    };
  }
  return toResult(context, requirement, { ...outcome, members });
}

function checkRequirement(context: RequirementContext, requirement: SingleRequirement): Outcome {
  switch (requirement.type) {
    case "reachable":
      return checkReachable(context, requirement);
    case "not-reachable":
      return checkNotReachable(context, requirement);
    case "authenticated":
      return checkAuthenticated(context, requirement);
    case "uses":
      return checkUses(context, requirement);
    case "redundant":
      return checkRedundant(context, requirement);
    case "failover":
      return checkFailover(context, requirement);
    case "recoverable":
      return checkRecoverable(context, requirement);
    case "encrypted":
      return checkEncrypted(context, requirement);
    case "least-privilege":
      return checkLeastPrivilege(context, requirement);
    case "configured":
      return checkConfigured(context, requirement);
  }
}

function indexVerdicts(intents: readonly IntentVerdict[]): Map<string, Verdict> {
  const index = new Map<string, Verdict>();
  for (const intent of intents)
    if (!index.has(intent.intent)) index.set(intent.intent, intent.verdict);
  return index;
}

/** The components a selector matches, sorted by id; only the first of duplicate ids. */
export function selectComponents(model: SolutionModel, selector: Selector): Component[] {
  const seen = new Set<string>();
  const matches: Component[] = [];
  for (const component of model.components) {
    if (seen.has(component.id)) continue;
    seen.add(component.id);
    if (selector.id !== undefined && component.id !== selector.id) continue;
    if (selector.type !== undefined && component.type !== selector.type) continue;
    const type = model.getType(component);
    if (selector.category !== undefined && type?.category !== selector.category) continue;
    if (selector.trait !== undefined) {
      if (!isTraitId(selector.trait) || type?.traits[selector.trait] === undefined) continue;
    }
    if (selector.role !== undefined && !component.roles?.includes(selector.role)) continue;
    matches.push(component);
  }
  return matches.sort((a, b) => compareStrings(a.id, b.id));
}

/** Describes a selector in English, for evidence: `type aws.s3`, `category data-store`. */
export function describeSelector(selector: Selector): string {
  const parts = (["id", "type", "category", "trait", "role"] as const).flatMap((key) =>
    selector[key] === undefined ? [] : [`${key} ${selector[key]}`],
  );
  return parts.length > 0 ? parts.join(" and ") : "any component";
}

function describePurpose(action: string | undefined, port?: string | number): string {
  const parts = [action, port === undefined ? undefined : `port ${port}`].filter(
    (part) => part !== undefined,
  );
  return parts.length > 0 ? ` (${parts.join(" on ")})` : "";
}

/** The purpose of direct access: the action, and the ports it is checked on. */
function describeAccess(action: string | undefined, ports: readonly (string | number)[]): string {
  const on =
    ports.length === 0
      ? undefined
      : ports.length === 1
        ? `port ${ports[0]}`
        : `ports ${ports.join(", ")}`;
  const parts = [action, on].filter((part) => part !== undefined);
  return parts.length > 0 ? ` (${parts.join(" on ")})` : "";
}

/** Evidence without repeats, in order. */
function uniqueEvidence(evidence: readonly Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return evidence.filter((item) => {
    const key = `${item.code}\u0000${JSON.stringify(item.params)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function samePurposePort(model: SolutionModel, wanted: string | number, actual: string | number) {
  if (typeof wanted === "string") return samePort(model, wanted, actual);
  if (typeof actual === "string") return samePort(model, actual, wanted);
  return wanted === actual;
}

/**
 * The only port a component can be reached on: the single port of its type's endpoint, or, when
 * the endpoint lists none, the single port every `accepts` rule of the type names.
 */
function impliedPort(model: SolutionModel, id: string): string | undefined {
  const component = model.getComponent(id);
  const type = component && model.getType(component);
  if (!type) return undefined;
  const endpointPorts = type.traits.endpoint?.ports;
  if (endpointPorts) return endpointPorts.length === 1 ? endpointPorts[0] : undefined;
  const rules = type.accepts ?? [];
  if (rules.length === 0 || rules.some((rule) => rule.ports === undefined)) return undefined;
  const ports = sortedUnique(rules.flatMap((rule) => rule.ports ?? []));
  return ports.length === 1 ? ports[0] : undefined;
}

/** The `core` pack's control for components that accept only encrypted connections. */
const ENCRYPTION_IN_TRANSIT = "encryption-in-transit";

interface HopEncryption {
  state: "yes" | "no" | "unknown";
  evidence: Evidence[];
}

/**
 * Whether an intent's traffic is encrypted in transit: by its port, stated or implied by the
 * target's only port, or by a target that accepts only encrypted connections. A port that may
 * or may not be encrypted counts as not encrypted when the target accepts both.
 */
function hopEncryption(context: RequirementContext, intent: Intent): HopEncryption {
  const { model } = context;
  const port = intent.port ?? impliedPort(model, intent.to);
  const definition = typeof port === "string" ? model.registry.getPort(port) : undefined;
  if (definition?.encrypted === true) return { state: "yes", evidence: [] };
  if (definition?.encrypted === false) return { state: "no", evidence: [] };
  const target = model.getComponent(intent.to);
  const type = target ? model.getType(target) : undefined;
  const binding = type?.traits.controls?.[ENCRYPTION_IN_TRANSIT];
  if (!target || !type || binding === undefined) return { state: "unknown", evidence: [] };
  const value = context.access.resolver.resolve(target, type, binding);
  if (!value.known) return { state: "unknown", evidence: value.evidence };
  return { state: value.value === true ? "yes" : "no", evidence: value.evidence };
}

function checkReachable(context: RequirementContext, requirement: ReachableRequirement): Outcome {
  const { model, intentVerdicts } = context;
  const sources = selectComponents(model, requirement.from);
  const targets = selectComponents(model, requirement.to);
  const empty = emptySelectors(requirement.from, sources, requirement.to, targets);
  if (empty.length > 0) return { verdict: "fail", evidence: empty };
  if (!intentVerdicts) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "access" })],
    };
  }

  const targetIds = new Set(targets.map((target) => target.id));
  const intents = [...model.intents].sort((a, b) => compareStrings(a.id, b.id));
  // Chains follow the data: an intent whose action flows in reverse (a consumer receiving from
  // a queue) carries data from its target to its source.
  const flow = (intent: Intent) => dataFlow(model, intent);
  const lastHop = chainEnd(model, targetIds, requirement.action, requirement.port);

  // The components the chain must pass through, in order: one set of matching ids per selector.
  const via = (requirement.via ?? []).map(
    (selector) => new Set(selectComponents(model, selector).map((component) => component.id)),
  );

  // With `private`, an intent counts only when its traffic avoids the internet.
  const privately = requirement.private === true;
  const every = requirement.viaEvery === true && via.length > 0;
  // With `everyMessage`, an intent out of a component that splits its messages among several
  // receivers does not count: surely when it may split them, possibly when it surely does.
  const splits =
    requirement.everyMessage === true ? messageSplits(context, intentVerdicts) : undefined;
  const splitting = (sure: boolean) => (intent: Intent) => {
    const split = splits?.get(flow(intent).from);
    if (!split) return false;
    return sure
      ? split.delivery !== "every-receiver" && split.possible.length > 1
      : split.delivery === "one-receiver" && split.sure.length > 1;
  };
  const privateHop = (intent: Intent): "yes" | "no" | "unknown" => {
    const network = context.intentNetworks.get(intent.id);
    return network === "private" ? "yes" : network === "internet" ? "no" : "unknown";
  };
  // With `encryptedInTransit`, an intent counts only when its traffic is encrypted.
  const encrypting = requirement.encryptedInTransit === true;
  const encryptions = new Map<string, HopEncryption>();
  const encryptedHop = (intent: Intent): HopEncryption => {
    const known = encryptions.get(intent.id);
    if (known) return known;
    const found = hopEncryption(context, intent);
    encryptions.set(intent.id, found);
    return found;
  };
  // The constraints on each intent of the chain: `private` and `encryptedInTransit`.
  const constrained = privately || encrypting;
  const hopStates = (intent: Intent): ("yes" | "no" | "unknown")[] => [
    ...(privately ? [privateHop(intent)] : []),
    ...(encrypting ? [encryptedHop(intent).state] : []),
  ];

  // First through passing intents only, then also through undecidable ones and last intents
  // whose port is not known. A stage counts the `via` selectors the chain has passed; the target
  // only counts as reached once all of them are. A bypass is a chain that reaches the target
  // before passing all of them; `any` ignores them.
  const search = (
    sure: boolean,
    mode: "via" | "any" | "bypass",
    checkPrivate: boolean,
    checkMessages = splits !== undefined && mode === "via",
    avoid?: (intent: Intent) => boolean,
  ): Intent[] | undefined => {
    const need = mode === "any" ? 0 : via.length;
    const skipPrivate = (intent: Intent) =>
      sure
        ? hopStates(intent).some((state) => state !== "yes")
        : hopStates(intent).some((state) => state === "no");
    const skipSplit = splitting(sure);
    return findChain({
      model,
      intents,
      verdicts: intentVerdicts,
      sources,
      allowed: sure ? ["pass"] : ["pass", "undecidable"],
      ends: sure ? ["yes"] : ["yes", "unknown"],
      lastHop,
      stages: need,
      advance: (intent, passed) =>
        passed < need && via[passed]?.has(flow(intent).to) ? passed + 1 : passed,
      bypass: mode === "bypass",
      ...(checkPrivate || checkMessages || avoid
        ? {
            skip: (intent: Intent) =>
              (checkPrivate && skipPrivate(intent)) ||
              (checkMessages && skipSplit(intent)) ||
              (avoid?.(intent) ?? false),
          }
        : {}),
    });
  };
  // The components on a chain that may split, or surely split, its messages.
  const splitsOn = (found: readonly Intent[], sure: boolean): Evidence[] =>
    found.flatMap((intent) => {
      const from = flow(intent).from;
      const split = splits?.get(from);
      if (!split || !(sure ? splitting(false)(intent) : splitting(true)(intent))) return [];
      const receivers = (sure ? split.sure : split.possible).join(", ");
      return sure
        ? [
            createEvidence("MESSAGES_SPLIT", {
              component: from,
              receivers,
              path: describeChain(model, found),
            }),
          ]
        : [...split.evidence, createEvidence("MESSAGES_MAY_SPLIT", { component: from, receivers })];
    });
  const viaText = (requirement.via ?? []).map(describeSelector).join(", then ");

  const steps = (found: readonly Intent[]) => chainSteps(model, intentVerdicts, found);
  const portEvidence = (found: readonly Intent[]): Evidence[] => {
    const last = found[found.length - 1];
    if (!last || requirement.port === undefined || last.port !== undefined) return [];
    const implied = impliedPort(model, last.to);
    return implied === undefined
      ? [createEvidence("PORT_NOT_STATED", { intent: last.id, port: requirement.port })]
      : [createEvidence("PORT_IMPLIED", { intent: last.id, to: last.to, port: implied })];
  };
  const undecidableEvidence = (found: readonly Intent[]): Evidence[] => {
    const undecidable = found.filter((intent) => intentVerdicts.get(intent.id) === "undecidable");
    return undecidable.length > 0
      ? [
          createEvidence("PATH_UNDECIDABLE", {
            path: describeChain(model, found),
            intents: undecidable.map((intent) => intent.id).join(", "),
          }),
        ]
      : [];
  };
  const bypassing = (found: readonly Intent[]): Evidence =>
    createEvidence("PATH_BYPASSES_VIA", { path: describeChain(model, found), via: viaText });
  // The intents of a chain whose encryption is not known, and why.
  const encryptionUnknown = (found: readonly Intent[]): Evidence[] => {
    if (!encrypting) return [];
    const unknown = found.filter((intent) => encryptedHop(intent).state === "unknown");
    return unknown.length > 0
      ? [
          ...uniqueEvidence(unknown.flatMap((intent) => encryptedHop(intent).evidence)),
          createEvidence("HOP_ENCRYPTION_UNKNOWN", {
            intents: unknown.map((intent) => intent.id).join(", "),
          }),
        ]
      : [];
  };

  // With `viaEvery`, one chain that bypasses `via` is enough to fail.
  if (every) {
    const bypass = search(true, "bypass", false);
    if (bypass) return { verdict: "fail", evidence: [bypassing(bypass)], chain: steps(bypass) };
  }
  const passing = search(true, "via", constrained);
  // With `survives`, a chain must also be left after each failure (#134).
  const survival =
    passing && requirement.survives !== undefined
      ? survivalOf(context, requirement.survives, (sure, avoid) =>
          search(sure, "via", constrained, undefined, avoid),
        )
      : undefined;
  if (passing && survival && survival.verdict !== "pass") {
    return {
      verdict: survival.verdict,
      evidence: [
        createEvidence("PATH_FOUND", { path: describeChain(model, passing) }),
        ...survival.evidence,
      ],
      chain: steps(passing),
    };
  }
  if (passing) {
    if (every) {
      const maybe = search(false, "bypass", false);
      if (maybe) {
        return {
          verdict: "undecidable",
          evidence: [
            createEvidence("PATH_MAY_BYPASS_VIA", {
              path: describeChain(model, maybe),
              via: viaText,
            }),
            ...undecidableEvidence(maybe),
            ...portEvidence(maybe),
          ],
          chain: steps(maybe),
        };
      }
    }
    const path = describeChain(model, passing);
    return {
      verdict: "pass",
      evidence: [
        createEvidence("PATH_FOUND", { path }),
        ...(privately ? [createEvidence("PATH_PRIVATE", { path })] : []),
        ...(encrypting ? [createEvidence("CHAIN_ENCRYPTED", { path })] : []),
        ...(every ? [createEvidence("PATH_ONLY_VIA", { via: viaText })] : []),
        ...(splits ? [createEvidence("PATH_EVERY_MESSAGE", { path })] : []),
        ...portEvidence(passing),
        ...(survival?.evidence ?? []),
      ],
      chain: steps(passing),
    };
  }
  const possible = search(false, "via", constrained);
  if (possible) {
    const unknownNetwork = privately
      ? possible.filter(
          (intent) => intentVerdicts.get(intent.id) === "pass" && privateHop(intent) === "unknown",
        )
      : [];
    return {
      verdict: "undecidable",
      evidence: [
        ...undecidableEvidence(possible),
        ...splitsOn(possible, false),
        ...(unknownNetwork.length > 0
          ? [
              createEvidence("NETWORK_PATH_UNKNOWN", {
                intents: unknownNetwork.map((intent) => intent.id).join(", "),
              }),
            ]
          : []),
        ...encryptionUnknown(possible),
        ...portEvidence(possible),
      ],
      chain: steps(possible),
    };
  }
  if (splits) {
    const split = search(true, "via", constrained, false);
    const evidence = split ? splitsOn(split, true) : [];
    if (split && evidence.length > 0) return { verdict: "fail", evidence, chain: steps(split) };
  }
  if (constrained) {
    const open = search(true, "via", false);
    if (open) {
      const path = describeChain(model, open);
      const ids = (hops: readonly Intent[]) => hops.map((intent) => intent.id).join(", ");
      const internet = privately ? open.filter((intent) => privateHop(intent) === "no") : [];
      const plain = encrypting ? open.filter((intent) => encryptedHop(intent).state === "no") : [];
      return {
        verdict: "fail",
        evidence: [
          ...(internet.length > 0
            ? [createEvidence("PATH_THROUGH_INTERNET", { path, intents: ids(internet) })]
            : []),
          ...(plain.length > 0
            ? [
                ...plain.flatMap((intent) => encryptedHop(intent).evidence),
                createEvidence("HOP_NOT_ENCRYPTED", { path, intents: ids(plain) }),
              ]
            : []),
        ],
        chain: steps(open),
      };
    }
  }
  const bypass = via.length > 0 ? search(true, "any", false) : undefined;
  if (bypass) return { verdict: "fail", evidence: [bypassing(bypass)], chain: steps(bypass) };
  return {
    verdict: "fail",
    evidence: [
      createEvidence("PATH_MISSING", {
        from: describeSelector(requirement.from),
        to: describeSelector(requirement.to),
        purpose: `${describePurpose(requirement.action, requirement.port)}${
          viaText ? ` through ${viaText}` : ""
        }${privately ? " without the internet" : ""}${encrypting ? ", encrypted in transit" : ""}`,
      }),
    ],
  };
}

/**
 * Whether a chain is left after the loss of each failure domain or region (`survives`, #134).
 * A failure takes down the components that run only there; one whose domain or region is not
 * known may be down. A forwarder that spreads the same traffic over its routes (one that can
 * check its targets' health or prefers the first healthy one) keeps only the routes that
 * `failover` counts as left; other forwarders, such as an API's routes or a topic's
 * subscriptions, give each route its own traffic.
 */
function survivalOf(
  context: RequirementContext,
  level: "zone" | "region",
  find: (sure: boolean, avoid: (intent: Intent) => boolean) => Intent[] | undefined,
): { verdict: Verdict; evidence: Evidence[] } {
  const { model } = context;
  if (!context.availability) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "availability" })],
    };
  }
  const region = level === "region";
  const where = new Map<string, readonly string[]>();
  const unknown = new Set<string>();
  const named = new Set<string>();
  for (const [id, fact] of context.availability) {
    const domains = region ? (fact.regional?.regions ?? []) : fact.domains;
    for (const domain of domains) named.add(domain);
    const view = availabilityView(context, id, region);
    if (view.alone) continue;
    if (view.availability === "single" && view.domains.length > 0) where.set(id, view.domains);
    else unknown.add(id);
  }
  // Whether a failure takes a component down: true, false, or undefined when not known.
  const fails = (id: string, failure: string | undefined): boolean | undefined => {
    if (unknown.has(id)) return undefined;
    const domains = where.get(id);
    return domains !== undefined && failure !== undefined && domains.includes(failure);
  };
  const routesOf = new Map<string, ReturnType<typeof forwarderRoutes> | undefined>();
  const spreads = (type: ComponentType) => {
    const params = type.traits.forwarder;
    return (
      params !== undefined &&
      (params.healthCheckField !== undefined ||
        params.healthChecks !== undefined ||
        params.ordered !== undefined)
    );
  };
  // Whether a hop is usable after the failure: surely, possibly or not.
  const usable = (intent: Intent, failure: string | undefined): boolean | undefined => {
    const { from, to, reverse } = dataFlow(model, intent);
    const ends = [fails(from, failure), fails(to, failure)];
    if (ends.includes(true)) return false;
    let result: boolean | undefined = ends.includes(undefined) ? undefined : true;
    const component = model.getComponent(intent.from);
    const type = component ? model.getType(component) : undefined;
    if (reverse || !component || !type || !spreads(type)) return result;
    if (!routesOf.has(component.id))
      routesOf.set(component.id, forwarderRoutes(context, component, type));
    const routes = routesOf.get(component.id);
    if (!routes?.known) return undefined;
    const left = failoverTo(
      routes.routes.map((route) => ({ ...route, fails: fails(route.target, failure) })),
      routes.ordered,
    );
    if (left.verdict === "fail") return false;
    if (left.verdict === "undecidable" || !left.targets.includes(intent.to)) {
      result = left.verdict === "pass" ? false : undefined;
    }
    return result;
  };
  const failures: (string | undefined)[] = [...named].sort(compareStrings);
  // A component whose domain is not known may fail where no named failure is.
  if (failures.length === 0 && unknown.size > 0) failures.push(undefined);
  const kind = region ? "region" : "failure domain";
  if (failures.length === 0) {
    return { verdict: "pass", evidence: [createEvidence("FAILURE_NONE_NAMED", { kind })] };
  }
  const verdicts: Verdict[] = [];
  const evidence: Evidence[] = [];
  for (const failure of failures) {
    const label = failure ?? `a ${kind} that is not known`;
    const sure = find(true, (intent) => usable(intent, failure) !== true);
    if (sure) {
      verdicts.push("pass");
      evidence.push(
        createEvidence("CHAIN_SURVIVES", { failure: label, path: describeChain(model, sure) }),
      );
      continue;
    }
    const possible = find(false, (intent) => usable(intent, failure) === false);
    verdicts.push(possible ? "undecidable" : "fail");
    evidence.push(
      createEvidence(possible ? "CHAIN_SURVIVAL_UNKNOWN" : "CHAIN_LOST", { failure: label }),
    );
  }
  return { verdict: combineVerdicts(verdicts), evidence };
}

function checkAuthenticated(
  context: RequirementContext,
  requirement: AuthenticatedRequirement,
): Outcome {
  const { model, intentVerdicts } = context;
  const sources = selectComponents(model, requirement.from);
  const targets = selectComponents(model, requirement.to);
  const empty = emptySelectors(requirement.from, sources, requirement.to, targets);
  if (empty.length > 0) return { verdict: "fail", evidence: empty };
  if (!intentVerdicts) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "access" })],
    };
  }
  const intents = [...model.intents].sort((a, b) => compareStrings(a.id, b.id));
  const lastHop = chainEnd(
    model,
    new Set(targets.map((target) => target.id)),
    requirement.action,
    undefined,
  );
  // A hop is authenticated when it calls an endpoint whose callers must sign in. Data received
  // from a queue does not enter the receiver through its endpoint.
  const authenticated = (intent: Intent): boolean => {
    if (dataFlow(model, intent).reverse) return false;
    const target = model.getComponent(intent.to);
    const type = target ? model.getType(target) : undefined;
    return (
      target !== undefined && type !== undefined && authenticatorOf(target, type) !== undefined
    );
  };
  const base = { model, intents, verdicts: intentVerdicts, sources, lastHop };
  // A chain that never authenticates, and a chain that does at least once.
  const unauthenticated = (allowed: readonly Verdict[], ends: readonly ("yes" | "unknown")[]) =>
    findChain({ ...base, allowed, ends, stages: 0, advance: () => 0, skip: authenticated });
  const withAuthentication = (allowed: readonly Verdict[], ends: readonly ("yes" | "unknown")[]) =>
    findChain({
      ...base,
      allowed,
      ends,
      stages: 1,
      advance: (intent, stage) => (stage === 1 || authenticated(intent) ? 1 : 0),
      countLast: true,
    });
  const steps = (found: readonly Intent[]) => chainSteps(model, intentVerdicts, found);
  const undecidableEvidence = (found: readonly Intent[]): Evidence[] => {
    const undecidable = found.filter((intent) => intentVerdicts.get(intent.id) === "undecidable");
    return undecidable.length > 0
      ? [
          createEvidence("PATH_UNDECIDABLE", {
            path: describeChain(model, found),
            intents: undecidable.map((intent) => intent.id).join(", "),
          }),
        ]
      : [];
  };

  const open = unauthenticated(["pass"], ["yes"]);
  if (open) {
    return {
      verdict: "fail",
      evidence: [createEvidence("PATH_UNAUTHENTICATED", { path: describeChain(model, open) })],
      chain: steps(open),
    };
  }
  const passing = withAuthentication(["pass"], ["yes"]);
  if (passing) {
    const possiblyOpen = unauthenticated(["pass", "undecidable"], ["yes", "unknown"]);
    if (possiblyOpen) {
      return {
        verdict: "undecidable",
        evidence: undecidableEvidence(possiblyOpen),
        chain: steps(possiblyOpen),
      };
    }
    const at = passing.find(authenticated)?.to ?? "";
    return {
      verdict: "pass",
      evidence: [createEvidence("PATH_AUTHENTICATED", { at, path: describeChain(model, passing) })],
      chain: steps(passing),
    };
  }
  const possible = withAuthentication(["pass", "undecidable"], ["yes", "unknown"]);
  if (possible) {
    return {
      verdict: "undecidable",
      evidence: undecidableEvidence(possible),
      chain: steps(possible),
    };
  }
  return {
    verdict: "fail",
    evidence: [
      createEvidence("PATH_MISSING", {
        from: describeSelector(requirement.from),
        to: describeSelector(requirement.to),
        purpose: `${describePurpose(requirement.action, undefined)} after authentication`,
      }),
    ],
  };
}

/**
 * Whether an intent can end a chain to one of the targets. An intent without a port uses the
 * only port its target can be reached on; if the target has several, its port is not known.
 */
function chainEnd(
  model: SolutionModel,
  targetIds: ReadonlySet<string>,
  action: string | undefined,
  port: string | number | undefined,
): (intent: Intent) => "yes" | "unknown" | "no" {
  return (intent) => {
    if (!targetIds.has(dataFlow(model, intent).to)) return "no";
    if (action !== undefined && intent.action !== action) return "no";
    if (port === undefined) return "yes";
    const used = intent.port ?? impliedPort(model, intent.to);
    if (used === undefined) return "unknown";
    return samePurposePort(model, port, used) ? "yes" : "no";
  };
}

interface MessageSplit {
  /** Whether each message goes to one receiver; `unknown` when the delivery is not known. */
  delivery: "one-receiver" | "every-receiver" | "unknown";
  /** Why the delivery is not known. */
  evidence: Evidence[];
  /** The components that receive from it through passing intents, sorted. */
  sure: string[];
  /** The components that receive from it through passing or undecidable intents, sorted. */
  possible: string[];
}

/** The components with the `messaging` trait, with their delivery and receivers. */
function messageSplits(
  context: RequirementContext,
  verdicts: Map<string, Verdict>,
): Map<string, MessageSplit> {
  const { model } = context;
  const splits = new Map<string, MessageSplit>();
  for (const component of model.components) {
    const type = model.getType(component);
    const params = type?.traits.messaging;
    if (!type || !params || splits.has(component.id)) continue;
    const value = context.access.resolver.resolve(component, type, params.delivery);
    const delivery =
      value.known && (value.value === "one-receiver" || value.value === "every-receiver")
        ? value.value
        : "unknown";
    const evidence = !value.known
      ? value.evidence
      : delivery === "unknown"
        ? invalidValue(component, params.delivery).evidence
        : value.evidence;
    splits.set(component.id, { delivery, evidence, sure: [], possible: [] });
  }
  for (const intent of model.intents) {
    const { from, to } = dataFlow(model, intent);
    const split = splits.get(from);
    const verdict = verdicts.get(intent.id);
    if (!split || verdict === undefined || verdict === "fail") continue;
    if (verdict === "pass" && !split.sure.includes(to)) split.sure.push(to);
    if (!split.possible.includes(to)) split.possible.push(to);
  }
  for (const split of splits.values()) {
    split.sure.sort(compareStrings);
    split.possible.sort(compareStrings);
  }
  return splits;
}

interface ChainSearch {
  model: SolutionModel;
  /** All intents, in a stable order. */
  intents: readonly Intent[];
  verdicts: Map<string, Verdict>;
  sources: readonly Component[];
  /** Intent verdicts the chain may use. */
  allowed: readonly Verdict[];
  /** Which answers of `lastHop` may end the chain. */
  ends: readonly ("yes" | "unknown")[];
  lastHop: (intent: Intent) => "yes" | "unknown" | "no";
  /** The stage the chain must have reached when it ends. */
  stages: number;
  /** The stage after taking an intent. */
  advance: (intent: Intent, stage: number) => number;
  /** Whether the last intent's own stage counts; otherwise the stage before it. */
  countLast?: boolean;
  /** Intents the chain may not take. */
  skip?: (intent: Intent) => boolean;
  /** The chain must end before reaching the last stage: it bypasses what the stages count. */
  bypass?: boolean;
}

/**
 * Breadth-first search for the shortest chain of intents along the data flow. A state is a
 * component and the chain's stage, so a chain may pass a component again at a later stage.
 */
function findChain(search: ChainSearch): Intent[] | undefined {
  const key = (node: string, stage: number) => `${stage}\u0000${node}`;
  const previous = new Map<string, { intent: Intent; from: string } | null>();
  const queue: { node: string; stage: number }[] = [];
  for (const source of search.sources) {
    previous.set(key(source.id, 0), null);
    queue.push({ node: source.id, stage: 0 });
  }
  const trace = (state: string): Intent[] => {
    const found: Intent[] = [];
    let step = previous.get(state);
    while (step) {
      found.unshift(step.intent);
      step = previous.get(step.from);
    }
    return found;
  };
  while (queue.length > 0) {
    const current = queue.shift() as { node: string; stage: number };
    const currentKey = key(current.node, current.stage);
    for (const intent of search.intents) {
      const { from, to } = dataFlow(search.model, intent);
      if (from !== current.node || search.skip?.(intent)) continue;
      const verdict = search.verdicts.get(intent.id);
      if (!verdict || !search.allowed.includes(verdict)) continue;
      const stage = search.advance(intent, current.stage);
      const hop = search.lastHop(intent);
      const final = search.countLast ? stage : current.stage;
      const reached = search.bypass ? final < search.stages : final === search.stages;
      if (hop !== "no" && search.ends.includes(hop) && reached) {
        return [...trace(currentKey), intent];
      }
      const nextKey = key(to, stage);
      if (!previous.has(nextKey)) {
        previous.set(nextKey, { intent, from: currentKey });
        queue.push({ node: to, stage });
      }
    }
  }
  return undefined;
}

function chainSteps(
  model: SolutionModel,
  verdicts: Map<string, Verdict>,
  found: readonly Intent[],
): ChainStep[] {
  return found.map((intent) => ({
    intent: intent.id,
    from: intent.from,
    to: intent.to,
    ...(dataFlow(model, intent).reverse ? { flow: "reverse" as const } : {}),
    verdict: verdicts.get(intent.id) ?? "undecidable",
  }));
}

/** Which way an intent carries data: from `from` to `to`, unless its action flows in reverse. */
function dataFlow(
  model: SolutionModel,
  intent: Intent,
): { from: string; to: string; reverse: boolean } {
  const reverse =
    intent.action !== undefined && model.registry.getAction(intent.action)?.flow === "reverse";
  return reverse
    ? { from: intent.to, to: intent.from, reverse }
    : { from: intent.from, to: intent.to, reverse };
}

function describeChain(model: SolutionModel, intents: readonly Intent[]): string {
  const first = intents[0];
  if (!first) return "";
  return [
    dataFlow(model, first).from,
    ...intents.map((intent) => `${dataFlow(model, intent).to} (${intent.id})`),
  ].join(" → ");
}

function emptySelectors(
  fromSelector: Selector,
  sources: readonly Component[],
  toSelector: Selector,
  targets: readonly Component[],
): Evidence[] {
  const evidence: Evidence[] = [];
  if (sources.length === 0) {
    evidence.push(createEvidence("SELECTOR_EMPTY", { selector: describeSelector(fromSelector) }));
  }
  if (targets.length === 0) {
    evidence.push(createEvidence("SELECTOR_EMPTY", { selector: describeSelector(toSelector) }));
  }
  return evidence;
}

function checkNotReachable(
  context: RequirementContext,
  requirement: NotReachableRequirement,
): Outcome {
  const { model } = context;
  const sources = selectComponents(model, requirement.from);
  const targets = selectComponents(model, requirement.to);
  if (sources.length === 0) {
    // Without the source there is nothing to check; a missing provided source is reported too.
    return {
      verdict: "undecidable",
      evidence: [
        createEvidence("SELECTOR_EMPTY", { selector: describeSelector(requirement.from) }),
      ],
    };
  }
  if (targets.length === 0) {
    // No matching component means there is nothing to reach. A role that no component carries
    // at all only means the solver has not tagged it yet. A role that is assigned, but only to
    // components the rest of the selector rules out, leaves nothing to reach as well.
    const role = requirement.to.role;
    const unassigned =
      role !== undefined && !model.components.some((component) => component.roles?.includes(role));
    return {
      verdict: unassigned ? "undecidable" : "pass",
      evidence: [
        createEvidence("SELECTOR_EMPTY", { selector: describeSelector(requirement.to) }),
        ...(unassigned ? [createEvidence("ROLE_UNASSIGNED", { role })] : []),
      ],
    };
  }

  const accessible: Evidence[] = [];
  const unknown: Evidence[] = [];
  let pairs = 0;
  for (const source of sources) {
    const fromType = model.getType(source);
    for (const target of targets) {
      if (target.id === source.id) continue;
      const toType = model.getType(target);
      if (!fromType || !toType) {
        unknown.push(
          createEvidence("TYPE_MISSING", {
            component: fromType ? target.id : source.id,
            type: fromType ? target.type : source.type,
          }),
        );
        continue;
      }
      const controlled = toType.traits["access-controlled"];
      if (!toType.traits.endpoint && !controlled) {
        unknown.push(createEvidence("ACCESS_UNMODELED", { to: target.id }));
        continue;
      }
      const actions: (string | undefined)[] =
        requirement.action !== undefined
          ? [requirement.action]
          : controlled
            ? sortedUnique([
                ...Object.values(controlled.levels).flat(),
                ...(controlled.publicActions ?? []),
              ])
            : [undefined];
      // Direct access on any one port is access, so each port is tried on its own.
      const ports: (string | number | undefined)[] =
        requirement.port !== undefined
          ? [requirement.port]
          : toType.traits.endpoint
            ? endpointPorts(context.access, toType)
            : [undefined];
      for (const action of actions) {
        pairs += 1;
        let accessibleOn: (string | number)[] | undefined;
        let maybeOn: (string | number)[] | undefined;
        const reasons: Evidence[] = [];
        for (const port of ports) {
          const intent: Intent = {
            id: `${source.id}->${target.id}`,
            from: source.id,
            to: target.id,
            ...(action === undefined ? {} : { action }),
            ...(port === undefined ? {} : { port }),
          };
          const resolved: ResolvedIntent = { intent, from: source, to: target, fromType, toType };
          const outcomes = [checkForwarding, checkConnectivity, checkAuthorization].flatMap(
            (check) => {
              const outcome = check(context.access, resolved);
              return outcome ? [outcome.result] : [];
            },
          );
          const verdict = combineVerdicts(outcomes.map((outcome) => outcome.verdict));
          const on = port === undefined ? [] : [port];
          if (verdict === "pass") {
            accessibleOn = [...(accessibleOn ?? []), ...on];
          } else if (verdict === "undecidable") {
            maybeOn = [...(maybeOn ?? []), ...on];
            for (const outcome of outcomes) {
              if (outcome.verdict === "undecidable") reasons.push(...outcome.evidence);
            }
          }
        }
        const params = (on: readonly (string | number)[]) => ({
          from: source.id,
          to: target.id,
          purpose: describeAccess(action, on),
        });
        if (accessibleOn) {
          accessible.push(createEvidence("ACCESSIBLE", params(accessibleOn)));
        } else if (maybeOn) {
          unknown.push(
            createEvidence("MAYBE_ACCESSIBLE", params(maybeOn)),
            ...uniqueEvidence(reasons),
          );
        }
      }
    }
  }
  if (accessible.length > 0) return { verdict: "fail", evidence: accessible };
  if (unknown.length > 0) return { verdict: "undecidable", evidence: unknown };
  return { verdict: "pass", evidence: [createEvidence("NOT_ACCESSIBLE", { pairs })] };
}

function checkUses(context: RequirementContext, requirement: UsesRequirement): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  const { max } = requirement;
  const min = requirement.min ?? (max === undefined ? 1 : 0);
  const count = matches.length;
  const selector = describeSelector(requirement.select);
  const evidence: Evidence[] = [];
  if (max === undefined || min > 0)
    evidence.push(createEvidence("USES_COUNT", { count, selector, min }));
  if (max !== undefined) {
    evidence.push(
      createEvidence("USES_MAX", {
        count,
        selector,
        max,
        components: matches.map((component) => component.id).join(", ") || "none",
      }),
    );
  }
  const within = count >= min && (max === undefined || count <= max);
  return { verdict: within ? "pass" : "fail", evidence };
}

function checkEncrypted(context: RequirementContext, requirement: EncryptedRequirement): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  if (matches.length === 0) return nothingSelected(requirement.select);
  return fromItems(
    matches.map((component) => ({
      component: component.id,
      ...encryptionOf(context, requirement, component),
    })),
  );
}

function encryptionOf(
  context: RequirementContext,
  requirement: EncryptedRequirement,
  component: Component,
): Outcome {
  const type = context.model.getType(component);
  const encryption = type?.traits.encryption;
  if (!type || !encryption) {
    return {
      verdict: "undecidable",
      evidence: [
        createEvidence("ENCRYPTION_NOT_MODELED", { component: component.id, type: component.type }),
      ],
    };
  }
  const atRest = context.access.resolver.resolve(component, type, encryption.atRest);
  if (!atRest.known) return { verdict: "undecidable", evidence: atRest.evidence };
  if (atRest.value !== true) {
    return {
      verdict: "fail",
      evidence: [...atRest.evidence, createEvidence("ENCRYPTION_OFF", { component: component.id })],
    };
  }
  // An unset key means the provider's key, as an unset placement means no zone.
  const key = encryption.key ? component.properties?.[encryption.key.property] : undefined;
  // A reference to something that is not a key counts as no customer-managed key, as in the
  // access analysis; model-validity reports it (#86).
  const notAKey =
    typeof key === "string" && !qualifiesAsKey(context.model, component, key)
      ? [createEvidence("KEY_NOT_A_KEY", { component: component.id, key })]
      : [];
  if (typeof key === "string" && notAKey.length === 0) {
    return {
      verdict: "pass",
      evidence: [
        ...atRest.evidence,
        createEvidence("ENCRYPTED_WITH_KEY", { component: component.id, key }),
      ],
    };
  }
  if (requirement.customerManagedKey === true) {
    return {
      verdict: "fail",
      evidence: [
        ...atRest.evidence,
        ...notAKey,
        createEvidence("CUSTOMER_KEY_MISSING", { component: component.id }),
      ],
    };
  }
  return {
    verdict: "pass",
    evidence: [
      ...atRest.evidence,
      ...notAKey,
      createEvidence("ENCRYPTED_PROVIDER_KEY", { component: component.id }),
    ],
  };
}

/** Every selected component has every required control on. */
function checkConfigured(context: RequirementContext, requirement: ConfiguredRequirement): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  if (matches.length === 0) return nothingSelected(requirement.select);
  return fromItems(
    matches.map((component) => {
      const type = context.model.getType(component);
      const evidence: Evidence[] = [];
      const verdicts: Verdict[] = [];
      for (const control of requirement.controls) {
        const params = { component: component.id, control };
        const binding = type?.traits.controls?.[control];
        if (!type || binding === undefined) {
          verdicts.push("undecidable");
          evidence.push(createEvidence("CONTROL_NOT_MODELED", { ...params, type: component.type }));
          continue;
        }
        const value = context.access.resolver.resolve(component, type, binding);
        evidence.push(...value.evidence);
        if (!value.known) {
          verdicts.push("undecidable");
          continue;
        }
        const on = value.value === true;
        verdicts.push(on ? "pass" : "fail");
        evidence.push(createEvidence(on ? "CONTROL_ON" : "CONTROL_OFF", params));
      }
      return { component: component.id, verdict: combineVerdicts(verdicts), evidence };
    }),
  );
}

/** Every selected component holds only the grants its intents need, at the narrowest level. */
function checkLeastPrivilege(
  context: RequirementContext,
  requirement: LeastPrivilegeRequirement,
): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  if (matches.length === 0) return nothingSelected(requirement.select);
  return fromItems(
    matches.map((component) => ({ component: component.id, ...privilegeOf(context, component) })),
  );
}

function privilegeOf(context: RequirementContext, component: Component): Outcome {
  const name = { component: component.id };
  const type = context.model.getType(component);
  if (!type) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("GRANTS_NOT_MODELED", { ...name, type: component.type })],
    };
  }
  const principal = type.traits.principal;
  if (!principal) return { verdict: "pass", evidence: [createEvidence("GRANTS_NONE", name)] };
  const grants = context.access.resolver.resolve(component, type, principal.grants);
  if (!grants.known) return { verdict: "undecidable", evidence: grants.evidence };
  const items = stringFieldItems(grants.value, principal.resourceField ?? "resource");
  if (!items) {
    return { verdict: "undecidable", evidence: invalidValue(component, principal.grants).evidence };
  }
  if (items.length === 0) {
    return { verdict: "pass", evidence: [...grants.evidence, createEvidence("GRANTS_NONE", name)] };
  }

  // What the component's intents do on each resource, and on the keys those resources use.
  const needs = new Map<string, { actions: Set<string>; unknown: boolean }>();
  const need = (id: string) => {
    const entry = needs.get(id) ?? { actions: new Set<string>(), unknown: false };
    needs.set(id, entry);
    return entry;
  };
  for (const intent of context.model.intents) {
    if (intent.from !== component.id) continue;
    const entry = need(intent.to);
    if (intent.action === undefined) {
      entry.unknown = true;
      continue;
    }
    entry.actions.add(intent.action);
    const target = context.model.getComponent(intent.to);
    const targetType = target ? context.model.getType(target) : undefined;
    const key =
      target && targetType
        ? encryptionKey(context.access, target, targetType, intent.action)
        : undefined;
    if (key) need(key.id).actions.add(intent.action);
  }

  const accessField = principal.accessField ?? "access";
  const evidence: Evidence[] = [...grants.evidence];
  const verdicts: Verdict[] = [];
  for (const { item, field: resource } of items) {
    const params = { ...name, resource };
    const used = needs.get(resource);
    if (!used) {
      verdicts.push("fail");
      evidence.push(createEvidence("GRANT_UNUSED", params));
      continue;
    }
    if (used.unknown) {
      verdicts.push("undecidable");
      evidence.push(createEvidence("GRANT_USE_UNKNOWN", params));
      continue;
    }
    const target = context.model.getComponent(resource);
    const targetType = target ? context.model.getType(target) : undefined;
    const levels = targetType?.traits["access-controlled"]?.levels ?? {};
    const access = item[accessField];
    const allowed = typeof access === "string" ? levels[access] : undefined;
    const actions = [...used.actions].sort(compareStrings);
    // A level that allows less than the grant's, and still everything the intents do.
    const narrower = allowed
      ? Object.entries(levels)
          .filter(
            ([, other]) =>
              other.length < allowed.length &&
              other.every((action) => allowed.includes(action)) &&
              actions.every((action) => other.includes(action)),
          )
          .sort(([a, x], [b, y]) => x.length - y.length || compareStrings(a, b))[0]
      : undefined;
    if (narrower) {
      verdicts.push("fail");
      evidence.push(
        createEvidence("GRANT_BROADER", {
          ...params,
          access: String(access),
          narrower: narrower[0],
          actions: actions.join(", "),
        }),
      );
      continue;
    }
    verdicts.push("pass");
  }
  const verdict = combineVerdicts(verdicts);
  if (verdict === "pass") evidence.push(createEvidence("GRANTS_MINIMAL", name));
  return { verdict, evidence };
}

interface AvailabilityView {
  component: string;
  /** It survives the loss of one failure domain (or region) on its own. */
  alone: boolean;
  availability: string;
  domains: string[];
  /** Some of its failure domains (or regions) are not known. */
  unknown: boolean;
  /** The availability fact's evidence: why it is managed, redundant, single or not known. */
  reasons: Evidence[];
}

/** A component's availability at the zone or region level. */
function availabilityView(
  context: RequirementContext,
  component: string,
  region: boolean,
): AvailabilityView {
  const fact = context.availability?.get(component);
  if (region) {
    const regional = fact?.regional;
    return {
      component,
      alone: regional?.availability === "global" || regional?.availability === "redundant",
      availability: regional?.availability ?? "undecidable",
      domains: regional?.regions ?? [],
      unknown:
        !regional ||
        regional.availability === "undecidable" ||
        (regional.availability === "single" && regional.regions.length === 0),
      reasons: regional?.evidence ?? [],
    };
  }
  return {
    component,
    alone: fact?.availability === "managed" || fact?.availability === "redundant",
    availability: fact?.availability ?? "undecidable",
    domains: fact?.domains ?? [],
    unknown:
      !fact ||
      fact.availability === "undecidable" ||
      (fact.availability === "single" && fact.domains.length === 0),
    reasons: fact?.evidence ?? [],
  };
}

/**
 * Whether a component survives on its own, as a verdict and evidence. When it does not, or it is
 * not known, the availability fact's evidence follows and says why (#79).
 */
function survivesAlone(
  view: AvailabilityView,
  region: boolean,
): { verdict: Verdict; evidence: Evidence[] } {
  const ids = { component: view.component };
  if (view.alone) {
    return {
      verdict: "pass",
      evidence: [
        createEvidence(region ? "REGION_REDUNDANT" : "REDUNDANT", {
          ...ids,
          availability: view.availability,
        }),
      ],
    };
  }
  // One failure domain, even one whose name is not known, does not survive its loss.
  if (view.availability === "single") {
    return {
      verdict: "fail",
      evidence: [
        createEvidence(region ? "NOT_REGION_REDUNDANT" : "NOT_REDUNDANT", ids),
        ...view.reasons,
      ],
    };
  }
  return {
    verdict: "undecidable",
    evidence: [
      createEvidence(region ? "REGION_REDUNDANCY_UNKNOWN" : "REDUNDANCY_UNKNOWN", ids),
      ...view.reasons,
    ],
  };
}

function checkRedundant(context: RequirementContext, requirement: RedundantRequirement): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  if (matches.length === 0) {
    // Together, the components are judged as a whole, so there are no items.
    if (requirement.together !== true) return nothingSelected(requirement.select);
    return {
      verdict: "fail",
      evidence: [
        createEvidence("SELECTOR_EMPTY", { selector: describeSelector(requirement.select) }),
      ],
    };
  }
  if (!context.availability) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "availability" })],
    };
  }
  const region = requirement.level === "region";
  const views = matches.map((component) => availabilityView(context, component.id, region));

  if (requirement.together === true) {
    const survivor = views.find((view) => view.alone);
    const domains = sortedUnique(views.flatMap((view) => view.domains));
    const components = listText(views.map((view) => view.component));
    if (survivor || domains.length >= 2) {
      return {
        verdict: "pass",
        evidence: [
          survivor
            ? createEvidence(region ? "REGION_REDUNDANT" : "REDUNDANT", {
                component: survivor.component,
                availability: survivor.availability,
              })
            : createEvidence("REDUNDANT_TOGETHER", { components, domains: domains.join(", ") }),
        ],
      };
    }
    const unknown = views.some((view) => view.unknown);
    return {
      verdict: unknown ? "undecidable" : "fail",
      evidence: [
        createEvidence(unknown ? "REDUNDANCY_TOGETHER_UNKNOWN" : "NOT_REDUNDANT_TOGETHER", {
          components,
          domains: domains.join(", ") || "one failure domain",
        }),
        ...views.flatMap((view) => view.reasons),
      ],
    };
  }

  return fromItems(
    views.map((view) => ({ component: view.component, ...survivesAlone(view, region) })),
  );
}

function checkRecoverable(
  context: RequirementContext,
  requirement: RecoverableRequirement,
): Outcome {
  const { model } = context;
  const matches = selectComponents(model, requirement.select);
  if (matches.length === 0) return nothingSelected(requirement.select);
  if (requirement.otherRegion === true && !context.availability) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "availability" })],
    };
  }
  // Backup plans, and the components each one covers. Unset covers mean none, as unset
  // relations do elsewhere.
  const plans = model.components
    .filter((component) => model.getType(component)?.traits.backup?.covers !== undefined)
    .sort((a, b) => compareStrings(a.id, b.id));
  const covers = (plan: Component, id: string) => {
    const binding = model.getType(plan)?.traits.backup?.covers;
    const value = binding ? plan.properties?.[binding.property] : undefined;
    return Array.isArray(value) && value.includes(id);
  };

  return fromItems(
    matches.map((component): RequirementItem => {
      const own = model.getType(component)?.traits.backup;
      const sources = [
        ...(own && own.covers === undefined ? [component] : []),
        ...plans.filter((plan) => plan.id !== component.id && covers(plan, component.id)),
      ];
      if (sources.length === 0) {
        return {
          component: component.id,
          verdict: "undecidable",
          evidence: [
            createEvidence("BACKUP_NOT_MODELED", { component: component.id, type: component.type }),
          ],
        };
      }
      const results = sources.map((source) =>
        backupOutcome(context, requirement, component, source),
      );
      const passed = results.find((result) => result.verdict === "pass");
      if (passed) return { component: component.id, verdict: "pass", evidence: passed.evidence };
      // Another source might still meet it when one is not known.
      return {
        component: component.id,
        verdict: results.some((result) => result.verdict === "undecidable")
          ? "undecidable"
          : "fail",
        evidence: results.flatMap((result) => result.evidence),
      };
    }),
  );
}

/** Whether one source of backups, the component itself or a plan, meets the requirement. */
function backupOutcome(
  context: RequirementContext,
  requirement: RecoverableRequirement,
  component: Component,
  source: Component,
): Outcome {
  const type = context.model.getType(source);
  const params = type?.traits.backup;
  const ids = { component: component.id, source: source.id };
  if (!type || !params) return { verdict: "undecidable", evidence: [] };
  const { resolver } = context.access;
  const evidence: Evidence[] = [];
  const verdicts: Verdict[] = [];
  const add = (verdict: Verdict, item: Evidence) => {
    verdicts.push(verdict);
    evidence.push(item);
  };

  const enabled = resolver.resolve(source, type, params.enabled);
  evidence.push(...enabled.evidence);
  if (!enabled.known) return { verdict: "undecidable", evidence };
  if (enabled.value !== true) {
    return { verdict: "fail", evidence: [...evidence, createEvidence("BACKUP_OFF", ids)] };
  }

  if (params.retentionDays !== undefined) {
    const days = resolver.resolve(source, type, params.retentionDays);
    evidence.push(...days.evidence);
    if (!days.known || typeof days.value !== "number") {
      // Unknown retention may be 0, which keeps no backups.
      verdicts.push("undecidable");
    } else if (days.value === 0) {
      return { verdict: "fail", evidence: [...evidence, createEvidence("BACKUP_OFF", ids)] };
    } else if (requirement.retentionDays !== undefined && days.value < requirement.retentionDays) {
      add(
        "fail",
        createEvidence("RETENTION_TOO_SHORT", {
          ...ids,
          days: days.value,
          required: requirement.retentionDays,
        }),
      );
    }
  } else if (requirement.retentionDays !== undefined) {
    add("undecidable", createEvidence("RETENTION_NOT_MODELED", ids));
  }

  if (requirement.pointInTime === true) {
    // A type that does not declare point-in-time recovery has none.
    const pointInTime =
      params.pointInTime === undefined
        ? { known: true as const, value: false, evidence: [] }
        : resolver.resolve(source, type, params.pointInTime);
    evidence.push(...pointInTime.evidence);
    if (!pointInTime.known) verdicts.push("undecidable");
    else if (pointInTime.value !== true) add("fail", createEvidence("POINT_IN_TIME_MISSING", ids));
  }

  if (requirement.otherRegion === true) {
    // Unset copy regions mean none.
    const value = params.copyRegions ? source.properties?.[params.copyRegions.property] : undefined;
    const copies = Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
    const regional = context.availability?.get(component.id)?.regional;
    const regions = regional?.availability === "undecidable" ? [] : (regional?.regions ?? []);
    if (copies.length === 0) {
      add("fail", createEvidence("BACKUP_COPY_MISSING", ids));
    } else if (regions.length === 0) {
      add("undecidable", createEvidence("BACKUP_COPY_UNKNOWN", ids));
    } else if (!copies.some((region) => !regions.includes(region))) {
      add("fail", createEvidence("BACKUP_COPY_MISSING", ids));
    }
  }

  const verdict = combineVerdicts(verdicts);
  if (verdict === "pass") evidence.push(createEvidence("BACKUP_SUFFICIENT", ids));
  return { verdict, evidence };
}

/** A route of a forwarder, in order. */
interface FailoverRoute {
  target: string;
  /** The forwarder checks the target's health. */
  checked: boolean;
  /** Whether the failure takes the target down; undefined when that is not known. */
  fails: boolean | undefined;
}

/**
 * Where the traffic of a forwarder goes when some of its targets fail. Ordered forwarders send it
 * to the first healthy target; the others to every healthy one. A failed target still gets traffic
 * if its health is not checked.
 */
function failoverTo(
  routes: readonly FailoverRoute[],
  ordered: boolean,
): { verdict: Verdict; targets: string[]; unchecked?: string } {
  const left = routes.filter((route) => route.fails === false).map((route) => route.target);
  const unknown = routes.filter((route) => route.fails === undefined);
  if (left.length === 0)
    return { verdict: unknown.length > 0 ? "undecidable" : "fail", targets: [] };
  if (ordered) {
    let maybe = false;
    for (const route of routes) {
      if (route.fails === false) return { verdict: "pass", targets: [route.target] };
      if (route.fails === true) {
        if (route.checked) continue;
        return maybe
          ? { verdict: "undecidable", targets: [] }
          : { verdict: "fail", targets: [], unchecked: route.target };
      }
      // Not known: if it is not checked, traffic may go to it whether it failed or not.
      if (!route.checked) return { verdict: "undecidable", targets: [] };
      maybe = true;
    }
  }
  const unchecked = routes.find((route) => route.fails === true && !route.checked);
  if (unchecked) return { verdict: "fail", targets: [], unchecked: unchecked.target };
  if (unknown.some((route) => !route.checked)) return { verdict: "undecidable", targets: [] };
  return { verdict: "pass", targets: sortedUnique(left) };
}

function checkFailover(context: RequirementContext, requirement: FailoverRequirement): Outcome {
  const matches = selectComponents(context.model, requirement.select);
  if (matches.length === 0) return nothingSelected(requirement.select);
  const level = requirement.level ?? "target";
  if (level !== "target" && !context.availability) {
    return {
      verdict: "undecidable",
      evidence: [createEvidence("ANALYSIS_MISSING", { analysis: "availability" })],
    };
  }
  return fromItems(
    matches.map((component) => {
      const { verdict, evidence } = failoverOf(context, component, level);
      return { component: component.id, verdict, evidence };
    }),
  );
}

/**
 * A forwarder's routes that lead to allowed targets, whether it checks each target's health, and
 * whether it sends traffic to the first healthy one (`ordered`).
 */
function forwarderRoutes(
  context: RequirementContext,
  component: Component,
  type: ComponentType,
):
  | {
      known: true;
      routes: { target: string; checked: boolean }[];
      ordered: boolean;
      evidence: Evidence[];
    }
  | { known: false; evidence: Evidence[] } {
  const params = type.traits.forwarder;
  if (!params) return { known: true, routes: [], ordered: false, evidence: [] };
  const { resolver } = context.access;
  const forwarder = component.id;
  const evidence: Evidence[] = [];
  const routes = resolver.resolve(component, type, params.routes);
  evidence.push(...routes.evidence);
  if (!routes.known) return { known: false, evidence };
  const all = stringFieldItems(routes.value, params.targetField ?? "target");
  if (!all) {
    return {
      known: false,
      evidence: [...evidence, ...invalidValue(component, params.routes).evidence],
    };
  }
  // A route to a component the pack does not allow as a target is no route (#133).
  const items = all.filter(({ field: target }) => {
    if (routeAllowed(context.model, type, target)) return true;
    evidence.push(createEvidence("ROUTE_TARGET_NOT_ALLOWED", { forwarder, target }));
    return false;
  });
  const field = params.healthCheckField;
  const targets = items.map(({ item, field: target }) => ({
    target,
    checked: field !== undefined && item[field] === true,
  }));
  // A forwarder that checks every target makes the routes' own flags irrelevant.
  if (params.healthChecks !== undefined && targets.some((route) => !route.checked)) {
    const value = resolver.resolve(component, type, params.healthChecks);
    evidence.push(...value.evidence);
    if (!value.known) return { known: false, evidence };
    if (value.value === true) {
      for (const route of targets) route.checked = true;
    }
  }
  let ordered = false;
  if (targets.length >= 2 && params.ordered !== undefined) {
    const value = resolver.resolve(component, type, params.ordered);
    evidence.push(...value.evidence);
    if (!value.known) return { known: false, evidence };
    ordered = value.value === true;
  }
  return { known: true, routes: targets, ordered, evidence };
}

function failoverOf(
  context: RequirementContext,
  component: Component,
  level: "target" | "zone" | "region",
): Outcome {
  const forwarder = component.id;
  const type = context.model.getType(component);
  const params = type?.traits.forwarder;
  if (!type || !params) {
    return {
      verdict: "fail",
      evidence: [createEvidence("NOT_A_FORWARDER", { component: forwarder })],
    };
  }
  const region = level === "region";
  const verdicts: Verdict[] = [];
  const evidence: Evidence[] = [];
  const add = (verdict: Verdict, item: Evidence) => {
    verdicts.push(verdict);
    evidence.push(item);
  };
  const done = (): Outcome => ({ verdict: combineVerdicts(verdicts), evidence });

  // The forwarder itself must survive the loss.
  if (level !== "target") {
    const own = survivesAlone(availabilityView(context, forwarder, region), region);
    verdicts.push(own.verdict);
    evidence.push(...own.evidence);
  }

  const found = forwarderRoutes(context, component, type);
  evidence.push(...found.evidence);
  if (!found.known) {
    verdicts.push("undecidable");
    return done();
  }
  const { routes: targets, ordered } = found;
  if (targets.length === 0) {
    add("fail", createEvidence("FAILOVER_NO_ROUTES", { forwarder }));
    return done();
  }

  // The failures to consider, and whether each one takes a target down.
  let failures: string[];
  let fails: (target: string, failure: string) => boolean | undefined;
  const unknown: string[] = [];
  const alone = new Set<string>();
  if (level === "target") {
    failures = sortedUnique(targets.map((route) => route.target));
    fails = (target, failure) => target === failure;
  } else {
    const views = new Map<string, AvailabilityView>();
    for (const { target } of targets) {
      if (views.has(target)) continue;
      const view = availabilityView(context, target, region);
      views.set(target, view);
      if (view.alone) {
        alone.add(target);
        evidence.push(...survivesAlone(view, region).evidence);
      } else if (view.unknown || view.availability !== "single") {
        unknown.push(target);
        evidence.push(...survivesAlone(view, region).evidence);
      }
    }
    failures = sortedUnique(
      [...views.values()]
        .filter((view) => !view.alone && !unknown.includes(view.component))
        .flatMap((view) => view.domains),
    );
    fails = (target, failure) => {
      const view = views.get(target);
      if (!view || view.alone) return false;
      if (unknown.includes(target)) return undefined;
      return view.domains.includes(failure);
    };
  }

  for (const failure of failures) {
    const result = failoverTo(
      targets.map((route) => ({ ...route, fails: fails(route.target, failure) })),
      ordered,
    );
    const ids = { forwarder, failure };
    if (result.verdict === "pass") {
      add(
        "pass",
        createEvidence("FAILOVER_SERVED", { ...ids, targets: result.targets.join(", ") }),
      );
    } else if (result.unchecked !== undefined) {
      add("fail", createEvidence("FAILOVER_UNCHECKED", { ...ids, target: result.unchecked }));
    } else if (result.verdict === "fail") {
      add("fail", createEvidence("FAILOVER_NO_TARGET", ids));
    } else {
      add("undecidable", createEvidence("FAILOVER_UNKNOWN", ids));
    }
  }
  // A target whose failure domains are not known may fail where no other target does, or with
  // targets whose domains are known: traffic must get past it either way.
  for (const target of unknown) {
    const result = failoverTo(
      targets.map((route) => ({
        ...route,
        fails: route.target === target ? true : alone.has(route.target) ? false : undefined,
      })),
      ordered,
    );
    if (result.verdict !== "pass") verdicts.push("undecidable");
  }
  return done();
}

/** Items as text: `a`, `a and b`, `a, b and c`. */
function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
