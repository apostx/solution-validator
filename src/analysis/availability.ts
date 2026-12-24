import type { SolutionModel } from "../core/model";
import type { ComponentType } from "../core/registry";
import type { Component } from "../core/solution-schema";
import { createFinding, type Finding } from "../messages/finding";
import { compareStrings, sortedUnique } from "../util/compare";
import { checkAccess } from "./access";
import type { AccessContext } from "./checks/access-checks";
import { Network, type Party } from "./checks/network";
import { type AssumptionPolicy, ParameterResolver } from "./parameters";
import { createEvidence, type Evidence } from "./verdict";

/** How a component survives the loss of one failure domain. */
export interface AvailabilityFact {
  component: string;
  /**
   * - `managed`: the provider spreads it across failure domains.
   * - `redundant`: it runs in two or more failure domains.
   * - `single`: it runs in one failure domain.
   * - `undecidable`: its failure domains are not known.
   */
  availability: "managed" | "redundant" | "single" | "undecidable";
  /** The failure domains it runs in, sorted. */
  domains: string[];
  evidence: Evidence[];
  /** How it survives the loss of a region. */
  regional: RegionalFact;
}

/** How a component survives the loss of a region, the failure domain above `domains`. */
export interface RegionalFact {
  /**
   * - `global`: the provider runs it in many regions.
   * - `redundant`: it runs, or keeps copies, in two or more regions.
   * - `single`: it runs and keeps its data in one region.
   * - `undecidable`: its regions, or those of its copies, are not known.
   */
  availability: "global" | "redundant" | "single" | "undecidable";
  /** The regions it runs or keeps copies in, sorted. Unnamed regions are not listed. */
  regions: string[];
  evidence: Evidence[];
}

const GATEWAY_EVIDENCE = new Set(["INTERNET_ROUTE", "NAT_ROUTE", "PRIVATE_SERVICE_ROUTE"]);

/**
 * Availability facts at the logical level: the failure domains each runtime component spans,
 * single points of failure that intents with a `pass` verdict depend on, and zones that reach
 * the internet through a gateway in another failure domain.
 */
export function checkAvailability(
  model: SolutionModel,
  policy: AssumptionPolicy,
  level: "logical" | "detailed",
): { components: AvailabilityFact[]; findings: Finding[] } {
  const context: AccessContext = { model, resolver: new ParameterResolver(policy), level };
  const network = new Network(context);
  const findings: Finding[] = [];

  const facts = new Map<string, AvailabilityFact>();
  const seen = new Set<string>();
  for (const component of model.components) {
    if (seen.has(component.id)) continue;
    seen.add(component.id);
    const type = model.getType(component);
    if (!type || !isRuntime(type)) continue;
    facts.set(component.id, {
      ...factOf(network, component, type),
      regional: regionalOf(network, model, component, type),
    });
  }

  // Single points of failure on the paths of intents that pass.
  const access = checkAccess(model, policy, level);
  const dependents = new Map<string, Set<string>>();
  for (const verdict of access.intents) {
    if (verdict.verdict !== "pass") continue;
    const intent = model.getIntent(verdict.intent);
    const from = intent && model.getComponent(intent.from);
    const to = intent && model.getComponent(intent.to);
    if (!intent || !from || !to) continue;
    for (const id of dependencies(network, model, from, to)) {
      const list = dependents.get(id) ?? new Set<string>();
      list.add(intent.id);
      dependents.set(id, list);
    }
  }
  for (const [id, intents] of [...dependents].sort(([a], [b]) => compareStrings(a, b))) {
    const fact = facts.get(id);
    if (fact?.availability !== "single") continue;
    findings.push(
      createFinding("AVAILABILITY_SINGLE_POINT", [id], {
        component: id,
        domain: fact.domains.join(", ") || "one failure domain",
        intents: [...intents].sort(compareStrings).join(", "),
      }),
    );
  }

  findings.push(...crossDomainFindings(network, model));
  return {
    components: [...facts.values()].sort((a, b) => compareStrings(a.component, b.component)),
    findings,
  };
}

/** Components that run: endpoints, gateways and groups; not zones, routers or filters. */
function isRuntime(type: ComponentType): boolean {
  if (type.category === "external") return false;
  const { endpoint, gateway, group } = type.traits;
  return endpoint !== undefined || gateway !== undefined || group !== undefined;
}

type ZoneFact = Omit<AvailabilityFact, "regional">;

function factOf(network: Network, component: Component, type: ComponentType): ZoneFact {
  const fact = (
    availability: AvailabilityFact["availability"],
    domains: string[],
    evidence: Evidence[],
  ): ZoneFact => ({ component: component.id, availability, domains, evidence });
  const redundancy = type.traits.redundancy;
  const name = { component: component.id };
  if (redundancy?.managed !== undefined) {
    const managed = network.resolveParameter(component, type, redundancy.managed);
    if (!managed.known) return fact("undecidable", [], managed.step.evidence);
    if (managed.value === true) {
      return fact("managed", [], [...managed.evidence, createEvidence("MANAGED_SERVICE", name)]);
    }
    if (redundancy.domains === undefined) {
      return fact("single", [], [...managed.evidence, createEvidence("NOT_MANAGED", name)]);
    }
  }
  if (redundancy?.domains !== undefined) {
    const value = network.resolveParameter(component, type, redundancy.domains);
    if (!value.known) return fact("undecidable", [], value.step.evidence);
    const list = Array.isArray(value.value) ? value.value : [];
    const domains = sortedUnique(list.filter((item): item is string => typeof item === "string"));
    if (domains.length === 0) {
      return fact("single", [], [...value.evidence, createEvidence("NO_FAILURE_DOMAIN", name)]);
    }
    const evidence = [
      ...value.evidence,
      createEvidence("FAILURE_DOMAINS", { component: component.id, domains: domains.join(", ") }),
    ];
    return fact(domains.length >= 2 ? "redundant" : "single", domains, evidence);
  }
  const members = network.members(component);
  if (!members.known) return fact("undecidable", [], members.step.evidence);
  const placed = members.value.filter((party) => party.position !== undefined);
  if (placed.length === 0) {
    return fact("undecidable", [], [createEvidence("NOT_PLACED", { component: component.id })]);
  }
  let spread = true;
  const evidence: Evidence[] = [...members.evidence];
  if (redundancy?.spread !== undefined) {
    const value = network.resolveParameter(component, type, redundancy.spread);
    if (!value.known) return fact("undecidable", [], value.step.evidence);
    evidence.push(...value.evidence);
    spread = value.value !== false;
  }
  const parties = spread ? placed : placed.slice(0, 1);
  const domains: string[] = [];
  for (const party of parties) {
    const domain = network.failureDomainOf(party.position as string);
    if (!domain.known) return fact("undecidable", [], [...evidence, ...domain.step.evidence]);
    if (!domain.value) {
      return fact(
        "undecidable",
        [],
        [
          ...evidence,
          createEvidence("FAILURE_DOMAIN_UNKNOWN", {
            component: component.id,
            zone: party.position as string,
          }),
        ],
      );
    }
    evidence.push(...domain.evidence);
    domains.push(domain.value.domain);
  }
  const unique = sortedUnique(domains);
  if (!spread) evidence.push(createEvidence("SINGLE_INSTANCE", { component: component.id }));
  evidence.push(
    createEvidence("FAILURE_DOMAINS", { component: component.id, domains: unique.join(", ") }),
  );
  return fact(unique.length >= 2 ? "redundant" : "single", unique, evidence);
}

/** Where a component runs: the regions known by name, and places whose region is not known. */
interface Locations {
  known: Set<string>;
  /** Ids of the networks or components whose region is not known. */
  unknown: Set<string>;
  evidence: Evidence[];
}

/**
 * The regions a component runs in: those of the zones it and its group's members are placed in
 * (for a gateway, attached to), or its own region otherwise. A network or component whose region is not known
 * counts as one unnamed region. Undecidable when its position is not known.
 */
function locationsOf(
  network: Network,
  component: Component,
  type: ComponentType,
): Locations | { undecidable: Evidence[] } {
  const locations: Locations = { known: new Set(), unknown: new Set(), evidence: [] };
  const members = network.members(component);
  if (!members.known) return { undecidable: members.step.evidence };
  const placed: string[] = members.value.flatMap((party) =>
    party.position === undefined ? [] : [party.position],
  );
  // A gateway that is not placed is where the zones it is attached to are.
  if (placed.length === 0 && type.traits.gateway?.connects !== undefined) {
    const attached = network.attachedZones(component);
    if (attached.known) placed.push(...attached.value);
  }
  for (const position of placed) {
    const region = network.regionOf(position);
    if (region.known && region.value) {
      locations.evidence.push(...region.evidence);
      locations.known.add(region.value.region);
    } else {
      // One network is in one region, even when its name is not known.
      if (!region.known) locations.evidence.push(...region.step.evidence);
      locations.unknown.add(network.root(position) ?? position);
    }
  }
  if (placed.length > 0) return locations;
  const parameter = type.traits.redundancy?.region;
  if (parameter !== undefined) {
    const region = network.resolveParameter(component, type, parameter);
    if (region.known) {
      locations.evidence.push(...region.evidence);
      if (typeof region.value === "string") {
        locations.known.add(region.value);
        return locations;
      }
    } else {
      locations.evidence.push(...region.step.evidence);
    }
  }
  locations.unknown.add(component.id);
  return locations;
}

/**
 * A component's regions and those of its copies: the components its `replicas` name, the
 * components whose `replicaOf` names it, and its `replicaRegions`. Unset relations mean no
 * copies, as an unset placement means no zone.
 */
function regionalOf(
  network: Network,
  model: SolutionModel,
  component: Component,
  type: ComponentType,
): RegionalFact {
  const name = { component: component.id };
  const redundancy = type.traits.redundancy;
  if (redundancy?.global !== undefined) {
    const global = network.resolveParameter(component, type, redundancy.global);
    if (!global.known) {
      return { availability: "undecidable", regions: [], evidence: global.step.evidence };
    }
    if (global.value === true) {
      return {
        availability: "global",
        regions: [],
        evidence: [...global.evidence, createEvidence("GLOBAL_SERVICE", name)],
      };
    }
  }
  const own = locationsOf(network, component, type);
  if ("undecidable" in own) {
    return { availability: "undecidable", regions: [], evidence: own.undecidable };
  }
  const known = new Set(own.known);
  const unknown = new Set(own.unknown);
  const evidence = [...own.evidence];

  const copies: Component[] = [];
  const replicas = redundancy?.replicas && component.properties?.[redundancy.replicas.property];
  if (Array.isArray(replicas)) {
    for (const id of sortedUnique(replicas.filter((item) => typeof item === "string"))) {
      const copy = model.getComponent(id);
      if (copy && copy.id !== component.id) copies.push(copy);
    }
  }
  const original = redundancy?.replicaOf && component.properties?.[redundancy.replicaOf.property];
  if (typeof original === "string") {
    const copy = model.getComponent(original);
    if (copy && copy.id !== component.id && !copies.some((item) => item.id === copy.id)) {
      copies.push(copy);
    }
  }
  // Copies go both ways: the original keeps the copy's data too.
  for (const other of model.components) {
    if (other.id === component.id) continue;
    const theirs = model.getType(other)?.traits.redundancy;
    const names = theirs?.replicas && other.properties?.[theirs.replicas.property];
    const of = theirs?.replicaOf && other.properties?.[theirs.replicaOf.property];
    const linked = (Array.isArray(names) && names.includes(component.id)) || of === component.id;
    if (linked && !copies.some((copy) => copy.id === other.id)) copies.push(other);
  }
  for (const copy of copies.sort((a, b) => compareStrings(a.id, b.id))) {
    const copyType = model.getType(copy);
    if (!copyType) continue;
    const where = locationsOf(network, copy, copyType);
    if ("undecidable" in where) {
      return { availability: "undecidable", regions: [], evidence: where.undecidable };
    }
    for (const region of where.known) known.add(region);
    for (const id of where.unknown) unknown.add(id);
    evidence.push(
      ...where.evidence,
      createEvidence("REPLICA", {
        component: component.id,
        replica: copy.id,
        regions: [...where.known].sort(compareStrings).join(", ") || "an unnamed region",
      }),
    );
  }
  const regionList = redundancy?.replicaRegions
    ? component.properties?.[redundancy.replicaRegions.property]
    : undefined;
  if (Array.isArray(regionList)) {
    const named = sortedUnique(
      regionList.filter((item): item is string => typeof item === "string"),
    );
    for (const region of named) known.add(region);
    if (named.length > 0) {
      evidence.push(
        createEvidence("REPLICA_REGIONS", { component: component.id, regions: named.join(", ") }),
      );
    }
  }

  const regions = [...known].sort(compareStrings);
  const finish = (availability: RegionalFact["availability"]): RegionalFact => ({
    availability,
    regions,
    evidence: uniqueEvidence(evidence),
  });
  if (known.size >= 2) {
    evidence.push(
      createEvidence("REGIONS", { component: component.id, regions: regions.join(", ") }),
    );
    return finish("redundant");
  }
  if (known.size + unknown.size <= 1) {
    evidence.push(
      createEvidence("SINGLE_REGION", {
        component: component.id,
        region: regions[0] ?? "not named",
      }),
    );
    return finish("single");
  }
  for (const id of [...unknown].sort(compareStrings)) {
    evidence.push(createEvidence("REGION_UNKNOWN", { component: id }));
  }
  return finish("undecidable");
}

/** Evidence without repeats, in its first order. */
function uniqueEvidence(evidence: readonly Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return evidence.filter((item) => {
    const key = `${item.code}\u0000${JSON.stringify(item.params)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The components an intent's traffic depends on: its ends and the gateways it passes. */
function dependencies(
  network: Network,
  model: SolutionModel,
  from: Component,
  to: Component,
): string[] {
  const ids = new Set([from.id, to.id]);
  const toType = model.getType(to);
  const sources = network.members(from);
  const targets = network.members(to);
  if (!sources.known || !targets.known) return [...ids];
  const provider = toType?.traits.endpoint?.via === "provider";
  const targetParties = provider
    ? targets.value.map((party) => ({ ...party, position: undefined }))
    : targets.value;
  for (const source of sources.value) {
    for (const target of targetParties) {
      const same =
        source.position !== undefined &&
        network.root(source.position) === network.root(target.position);
      if (same) continue;
      if (source.position !== undefined) {
        gatewaysOf(
          network.internet(source.position, "outbound", target, { kind: "unknown" }, 0, source)
            .evidence,
          ids,
        );
      }
      if (target.position !== undefined) {
        gatewaysOf(
          network.internet(target.position, "inbound", source, { kind: "unknown" }, 0, target)
            .evidence,
          ids,
        );
      }
    }
  }
  return [...ids];
}

function gatewaysOf(evidence: readonly Evidence[], into: Set<string>): void {
  for (const item of evidence) {
    if (GATEWAY_EVIDENCE.has(item.code) && typeof item.params.gateway === "string") {
      into.add(item.params.gateway);
    }
  }
}

/** Zones whose internet traffic leaves through an outbound-only gateway in another domain. */
function crossDomainFindings(network: Network, model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  const outside: Party = { ids: [], position: undefined };
  const seen = new Set<string>();
  for (const zone of model.components) {
    if (seen.has(zone.id) || !network.isZone(zone.id)) continue;
    seen.add(zone.id);
    const own = network.failureDomainOf(zone.id);
    if (!own.known || !own.value) continue;
    const route = network.internet(zone.id, "outbound", outside, { kind: "unknown" });
    for (const item of route.evidence) {
      if (item.code !== "NAT_ROUTE" || typeof item.params.gateway !== "string") continue;
      const gateway = model.getComponent(item.params.gateway);
      const home = gateway ? network.placements(gateway)[0] : undefined;
      const theirs = home === undefined ? undefined : network.failureDomainOf(home);
      if (!theirs?.known || !theirs.value || theirs.value.domain === own.value.domain) continue;
      findings.push(
        createFinding("AVAILABILITY_CROSS_DOMAIN", [zone.id], {
          zone: zone.id,
          domain: own.value.domain,
          gateway: item.params.gateway,
          gatewayDomain: theirs.value.domain,
        }),
      );
    }
  }
  return findings;
}
