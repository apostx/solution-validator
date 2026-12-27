import type { SolutionModel } from "../../core/model";
import type { ComponentType } from "../../core/registry";
import type { Component } from "../../core/solution-schema";
import { type BaseRule, isBinding, type TraitId, type Traits } from "../../core/traits";
import { compareStrings } from "../../util/compare";
import {
  type AddressFamily,
  type Cidr,
  cidrContains,
  cidrOverlaps,
  containsPublic,
  EPHEMERAL_PORTS,
  type PortRange,
  parseCidr,
  parsePortRange,
} from "../../util/ip";
import { isObject } from "../../util/json";
import { type LinkConnection, LinkGroups, type LinkInput } from "../link-groups";
import { invalidValue, type MissingProperty } from "../parameters";
import { combineVerdicts, createEvidence, type Evidence, type Verdict } from "../verdict";
import type { AccessContext } from "./access-checks";
import { samePort } from "./ports";

/**
 * Network reachability at the logical level: zones (placement), routers, gateways and traffic
 * filters. A position is the zone a component is placed in, or `undefined` for outside every
 * zone (the internet and provider services).
 */
export type Position = string | undefined;

/** One part of a decision, combined like checks: fail, then undecidable, then pass. */
export interface Step {
  verdict: Verdict;
  evidence: Evidence[];
  missing: MissingProperty[];
  /** A filter limits ports, and the traffic's port is not known. */
  portUnknown?: boolean;
  /** An address range could not be matched with the known addresses. */
  addressUnknown?: boolean;
  /**
   * How a connection's traffic goes: `private` inside a network or through a private route,
   * `internet` through the internet. Unset for steps that do not decide it, such as filters.
   */
  route?: TrafficRoute;
}

/** How a connection's traffic goes between its ends. */
export type TrafficRoute = "private" | "internet";

/** Traffic that goes through the internet on one part goes through the internet. */
function mergeRoutes(steps: readonly Step[]): TrafficRoute | undefined {
  if (steps.some((s) => s.route === "internet")) return "internet";
  return steps.some((s) => s.route === "private") ? "private" : undefined;
}

export function step(
  verdict: Verdict,
  evidence: Evidence[],
  missing: MissingProperty[] = [],
): Step {
  return { verdict, evidence, missing };
}

export function combineSteps(steps: readonly Step[]): Step {
  return {
    verdict: combineVerdicts(steps.map((s) => s.verdict)),
    evidence: steps.flatMap((s) => s.evidence),
    missing: steps.flatMap((s) => s.missing),
    ...(steps.some((s) => s.portUnknown) ? { portUnknown: true } : {}),
    ...(steps.some((s) => s.addressUnknown) ? { addressUnknown: true } : {}),
    ...withRoute(mergeRoutes(steps)),
  };
}

function withRoute(route: TrafficRoute | undefined): { route?: TrafficRoute } {
  return route === undefined ? {} : { route };
}

/**
 * Alternatives where one is enough, such as the address families traffic may use: `pass` if any
 * passes, `fail` if all fail, otherwise `undecidable`.
 */
export function anySteps(steps: readonly Step[]): Step {
  const passing = steps.filter((s) => s.verdict === "pass");
  const passed = passing[0];
  // Traffic may take any alternative that works, so one through the internet decides the route.
  if (passed) return { ...passed, ...withRoute(mergeRoutes(passing)) };
  const open = steps.filter((s) => s.verdict === "undecidable");
  return open.length > 0
    ? { ...combineSteps(open), verdict: "undecidable" }
    : { ...combineSteps(steps), verdict: "fail" };
}

/** A side of a connection: a component at a position, or an anonymous party outside. */
export interface Party {
  component?: Component;
  /** Ids filters and rules can name it by: the component and the groups it belongs to. */
  ids: string[];
  position: Position;
  /**
   * Reached at the provider's service endpoint (`via: provider`): the filters attached to the
   * component apply to its own outbound traffic only, not to traffic it receives.
   */
  viaProvider?: boolean;
}

/** The ports traffic uses: known ports, any port (return traffic), or unknown. */
export type PortSpec =
  | { kind: "ports"; ports: (string | number)[] }
  /** Return traffic at the logical level: some port; only rules without ports match. */
  | { kind: "any" }
  /** Return traffic at the detailed level: the whole ephemeral range must be allowed. */
  | { kind: "range"; range: PortRange }
  | { kind: "unknown" };

export type Resolved<T> =
  | { known: true; value: T; evidence: Evidence[] }
  | { known: false; step: Step };

interface FilterInfo {
  /** The filter, or for a zone's default filter the zone that declares it. */
  component: Component;
  /** The filter's type. */
  type: ComponentType;
  params: NonNullable<Traits["traffic-filter"]>;
  /** A zone's default filter: its rules, and why it applies. */
  fallback?: { rules: readonly BaseRule[]; reason: Evidence };
}

interface LinkInfo {
  component: Component;
  type: ComponentType;
  /** Evidence from resolving its networks and hub. */
  evidence: Evidence[];
  networks: string[];
  hub?: string;
}

interface LinkState {
  groups: LinkGroups;
  links: Map<string, LinkInfo>;
}

interface Typed {
  readonly component: Component;
  readonly type: ComponentType;
}

/**
 * The components whose type has a trait, once per id and sorted by id. The model does not
 * change, so the lists are kept per model and trait instead of being searched again for every
 * intent.
 */
const withTraitByModel = new WeakMap<SolutionModel, Map<TraitId, readonly Typed[]>>();

function withTrait(model: SolutionModel, trait: TraitId): readonly Typed[] {
  let byTrait = withTraitByModel.get(model);
  if (!byTrait) {
    byTrait = new Map();
    withTraitByModel.set(model, byTrait);
  }
  const cached = byTrait.get(trait);
  if (cached) return cached;
  const found: Typed[] = [];
  const seen = new Set<string>();
  for (const component of model.components) {
    if (seen.has(component.id)) continue;
    seen.add(component.id);
    const type = model.getType(component);
    if (type?.traits[trait] !== undefined) found.push({ component, type });
  }
  found.sort((a, b) => compareStrings(a.component.id, b.component.id));
  byTrait.set(trait, found);
  return found;
}

/** The components whose type has a trait, in the model's order, duplicates included. */
const inOrderByModel = new WeakMap<SolutionModel, Map<TraitId, readonly Typed[]>>();

function withTraitInOrder(model: SolutionModel, trait: TraitId): readonly Typed[] {
  let byTrait = inOrderByModel.get(model);
  if (!byTrait) {
    byTrait = new Map();
    inOrderByModel.set(model, byTrait);
  }
  const cached = byTrait.get(trait);
  if (cached) return cached;
  const found: Typed[] = [];
  for (const component of model.components) {
    const type = model.getType(component);
    if (type?.traits[trait] !== undefined) found.push({ component, type });
  }
  byTrait.set(trait, found);
  return found;
}

const filtersByModel = new WeakMap<SolutionModel, readonly FilterInfo[]>();

/**
 * The filters of one kind of attachment, by the ids they are attached to. Resolving their
 * targets depends on the assumption policy, so the index is kept per access context.
 */
interface AttachIndex {
  /** Why the targets of some filters are unknown. */
  readonly unknown: readonly Step[];
  readonly entries: readonly { readonly filter: FilterInfo; readonly evidence: Evidence[] }[];
  /** Positions in `entries`, by target id. */
  readonly byTarget: ReadonlyMap<string, readonly number[]>;
  /**
   * For component attachments: positions of `zoneMembers` filters whose targets name a zone, by
   * zone id. They apply to every component placed in the zone.
   */
  readonly byZone: ReadonlyMap<string, readonly number[]>;
}

const attachIndexByContext = new WeakMap<AccessContext, Map<string, AttachIndex>>();

export class Network {
  readonly #context: AccessContext;
  /** The address family of the traffic, at the detailed level. */
  readonly family: AddressFamily;

  constructor(context: AccessContext, family: AddressFamily = 4) {
    this.#context = context;
    this.family = family;
  }

  /** The same network, for traffic of another address family. */
  withFamily(family: AddressFamily): Network {
    return family === this.family ? this : new Network(this.#context, family);
  }

  /**
   * The address families a party can use at the detailed level. Every zone has IPv4; a zone has
   * IPv6 when it or a zone it is placed in has an IPv6 address space. Parties outside every zone
   * (the internet, provider services) have both. At the logical level only IPv4 is checked.
   */
  familiesOf(party: Party): AddressFamily[] {
    if (this.#context.level !== "detailed") return [4];
    if (party.position === undefined) return [4, 6];
    const ipv6 = this.#spaceOf(party.position, 6);
    return ipv6.known && ipv6.value ? [4, 6] : [4];
  }

  // Zones

  #component(id: string): Component | undefined {
    return this.#context.model.getComponent(id);
  }

  #type(component: Component): ComponentType | undefined {
    return this.#context.model.getType(component);
  }

  isZone(id: string): boolean {
    const component = this.#component(id);
    return component !== undefined && this.#type(component)?.traits.zone !== undefined;
  }

  /** The zones a component is placed in; unknown ids and non-zones are skipped. */
  placements(component: Component): string[] {
    return (component.placement ?? []).filter((id) => this.isZone(id));
  }

  /** A zone and the zones it is placed in, innermost first. */
  chain(zone: string): string[] {
    const chain: string[] = [];
    let current: string | undefined = zone;
    while (current !== undefined && !chain.includes(current)) {
      chain.push(current);
      const component = this.#component(current);
      current = component ? this.placements(component)[0] : undefined;
    }
    return chain;
  }

  /** The outermost zone: the network the position belongs to. */
  root(position: Position): string | undefined {
    return position === undefined ? undefined : this.chain(position).at(-1);
  }

  /**
   * Where a component is: its placements, or outside. Unknown when it is placed in something
   * that is not a zone of the solution (model-validity reports why).
   */
  positions(component: Component): Resolved<Position[]> {
    const invalid = (component.placement ?? []).find((id) => !this.isZone(id));
    if (invalid !== undefined) {
      return {
        known: false,
        step: step("undecidable", [
          createEvidence("PLACEMENT_INVALID", { component: component.id, zone: invalid }),
        ]),
      };
    }
    const placements = this.placements(component);
    return { known: true, value: placements.length > 0 ? placements : [undefined], evidence: [] };
  }

  /** The failure domain of the innermost zone of a position that declares one. */
  failureDomainOf(position: string): Resolved<{ zone: string; domain: string } | undefined> {
    for (const zone of this.chain(position)) {
      const component = this.#component(zone);
      const type = component && this.#type(component);
      const parameter = type?.traits.zone?.failureDomain;
      if (!component || !type || parameter === undefined) continue;
      const value = this.#resolve(component, type, parameter);
      if (!value.known) return value;
      if (typeof value.value !== "string") continue;
      return { known: true, value: { zone, domain: value.value }, evidence: value.evidence };
    }
    return { known: true, value: undefined, evidence: [] };
  }

  /** The zones a gateway is attached to (`gateway.connects`). */
  attachedZones(component: Component): Resolved<string[]> {
    const type = this.#type(component);
    return type
      ? this.#references(component, type, type.traits.gateway?.connects)
      : { known: true, value: [], evidence: [] };
  }

  /** The region of a position: the innermost zone of its chain that names one. */
  regionOf(position: string): Resolved<{ zone: string; region: string } | undefined> {
    for (const zone of this.chain(position)) {
      const component = this.#component(zone);
      const type = component && this.#type(component);
      const parameter = type?.traits.zone?.region;
      if (!component || !type || parameter === undefined) continue;
      const value = this.#resolve(component, type, parameter);
      if (!value.known) return value;
      if (typeof value.value !== "string") continue;
      return { known: true, value: { zone, region: value.value }, evidence: value.evidence };
    }
    return { known: true, value: undefined, evidence: [] };
  }

  /** Resolves a component's trait parameter: a value, or a binding to one of its properties. */
  resolveParameter(
    component: Component,
    type: ComponentType,
    parameter: unknown,
  ): Resolved<unknown> {
    return this.#resolve(component, type, parameter);
  }

  /**
   * The address space of the innermost zone of a position that has one, for the traffic's
   * address family (detailed level).
   */
  addressOf(position: string): Resolved<{ zone: string; cidr: Cidr } | undefined> {
    return this.#spaceOf(position, this.family);
  }

  #spaceOf(
    position: string,
    family: AddressFamily,
  ): Resolved<{ zone: string; cidr: Cidr } | undefined> {
    for (const zone of this.chain(position)) {
      const component = this.#component(zone);
      const type = component && this.#type(component);
      const parameter =
        family === 4 ? type?.traits.zone?.addressSpace : type?.traits.zone?.ipv6AddressSpace;
      if (!component || !type || parameter === undefined) continue;
      const value = this.#resolve(component, type, parameter);
      // IPv6 is optional: a zone whose type has an IPv6 address space but leaves it unset has no
      // IPv6 addresses, even when the zone it is placed in has some.
      if (family === 6 && (!value.known || typeof value.value !== "string")) {
        return { known: true, value: undefined, evidence: [] };
      }
      if (!value.known) return value;
      if (typeof value.value !== "string") continue;
      const cidr = parseCidr(value.value);
      if (cidr?.family !== family) {
        return {
          known: false,
          step: step("undecidable", invalidValue(component, parameter).evidence),
        };
      }
      return { known: true, value: { zone, cidr }, evidence: value.evidence };
    }
    return { known: true, value: undefined, evidence: [] };
  }

  // Network links

  /** The components that link networks, sorted by id. */
  #links(): readonly Typed[] {
    return withTrait(this.#context.model, "network-link");
  }

  /**
   * The networks a link names: the outermost zones of the zones it names, in order, or the
   * network of the zone it is placed in.
   */
  #linkNetworks(component: Component, type: ComponentType): Resolved<string[]> {
    const binding = type.traits["network-link"]?.networks;
    const zones: Resolved<string[]> =
      binding === undefined
        ? { known: true, value: this.placements(component), evidence: [] }
        : this.#referenceList(component, type, binding);
    if (!zones.known) return zones;
    const networks: string[] = [];
    for (const zone of zones.value) {
      const network = this.isZone(zone) ? this.root(zone) : undefined;
      if (network !== undefined && !networks.includes(network)) networks.push(network);
    }
    return { known: true, value: networks, evidence: zones.evidence };
  }

  #linkCache: Resolved<LinkState> | undefined;

  /** The links, with their parameters resolved, and their groups. */
  #linkState(): Resolved<LinkState> {
    if (this.#linkCache) return this.#linkCache;
    const inputs: LinkInput[] = [];
    const links = new Map<string, LinkInfo>();
    const all = this.#links();
    const ids = new Set(all.map((link) => link.component.id));
    for (const { component, type } of all) {
      const params = type.traits["network-link"];
      if (!params) continue;
      const networks = this.#linkNetworks(component, type);
      if (!networks.known) {
        this.#linkCache = networks;
        return networks;
      }
      const hub = this.#referenceList(component, type, params.hub);
      if (!hub.known) {
        this.#linkCache = hub;
        return hub;
      }
      const transit = this.#flag(component, type, params.transit);
      if (!transit.known) {
        this.#linkCache = transit;
        return transit;
      }
      const hubId = hub.value.find((id) => ids.has(id));
      inputs.push({
        id: component.id,
        networks: networks.value,
        ...(hubId === undefined ? {} : { hub: hubId }),
        transit: transit.value,
      });
      links.set(component.id, {
        component,
        type,
        // Gateway transit shows in the connections it adds, so its value is not evidence here.
        evidence: [...networks.evidence, ...hub.evidence],
        networks: networks.value,
        ...(hubId === undefined ? {} : { hub: hubId }),
      });
    }
    this.#linkCache = {
      known: true,
      value: { groups: new LinkGroups(inputs), links },
      evidence: [],
    };
    return this.#linkCache;
  }

  /** A boolean link parameter; unset means false. */
  #flag(component: Component, type: ComponentType, parameter: unknown): Resolved<boolean> {
    if (parameter === undefined) return { known: true, value: false, evidence: [] };
    const value = this.#resolve(component, type, parameter);
    if (!value.known) return value;
    return { known: true, value: value.value === true, evidence: value.evidence };
  }

  /** The ways links connect two networks: through one link, or through a hub. */
  linksBetween(from: string, to: string): Resolved<LinkConnection[]> {
    const state = this.#linkState();
    if (!state.known) return state;
    const connections = state.value.groups.connections(from, to);
    const evidence: Evidence[] = [];
    const seen = new Set<string>();
    for (const connection of connections) {
      for (const id of [connection.from, connection.to]) {
        if (seen.has(id)) continue;
        seen.add(id);
        evidence.push(...(state.value.links.get(id)?.evidence ?? []));
      }
    }
    return { known: true, value: connections, evidence };
  }

  /** The networks a network reaches over links, sorted by id. */
  linkedTo(network: string): Resolved<string[]> {
    const state = this.#linkState();
    if (!state.known) return state;
    return { known: true, value: state.value.groups.linkedTo(network), evidence: [] };
  }

  /**
   * Where a link is, for its region: the first network it names, or its hub's first network.
   * The provider keeps a link in one region, as a VPN connection is in its gateway's.
   */
  linkHome(component: Component): string | undefined {
    const state = this.#linkState();
    if (!state.known) return undefined;
    const link = state.value.links.get(component.id);
    const hub = link?.hub === undefined ? undefined : state.value.links.get(link.hub);
    return hub?.networks[0] ?? link?.networks[0];
  }

  /** The components a connection uses: its links, its hub and the devices they end on. */
  linkComponents(connection: LinkConnection): string[] {
    const ids = [connection.from, connection.to, connection.group];
    const state = this.#linkState();
    if (state.known) {
      for (const id of [connection.from, connection.to]) {
        const link = state.value.links.get(id);
        const ends = link && this.#ends(link);
        if (ends?.known) ids.push(...ends.value.map((end) => end.component.id));
      }
    }
    return [...new Set(ids)];
  }

  /** The devices a link ends on, with the networks each is in or attached to. Unset: none. */
  #ends(link: LinkInfo): Resolved<{ component: Component; networks: string[] }[]> {
    const parameter = link.type.traits["network-link"]?.ends;
    const unset =
      isBinding(parameter) && link.component.properties?.[parameter.property] === undefined;
    const ids: Resolved<string[]> = unset
      ? { known: true, value: [], evidence: [] }
      : this.#referenceList(link.component, link.type, parameter);
    if (!ids.known) return ids;
    const ends: { component: Component; networks: string[] }[] = [];
    const evidence = [...ids.evidence];
    for (const id of ids.value) {
      const component = this.#component(id);
      if (!component) continue;
      const attached = this.attachedZones(component);
      if (!attached.known) return attached;
      evidence.push(...attached.evidence);
      const networks = new Set<string>();
      for (const zone of [...this.placements(component), ...attached.value]) {
        const network = this.isZone(zone) ? this.root(zone) : undefined;
        if (network !== undefined) networks.add(network);
      }
      ends.push({ component, networks: [...networks] });
    }
    return { known: true, value: ends, evidence };
  }

  /**
   * Traffic between two networks over a connection. Unless a side's link learns its routes, the
   * source's zone needs a route to the target's network through its link (or the device it ends
   * on there), and the target's zone one back, for the replies. The traffic filters of the
   * devices the links end on apply. With `filters: false`, only the routes are checked.
   */
  overLink(
    connection: LinkConnection,
    source: Party & { position: string },
    target: Party & { position: string },
    ports: PortSpec,
    filters = true,
  ): Step {
    const state = this.#linkState();
    if (!state.known) return state.step;
    const fromLink = state.value.links.get(connection.from);
    const toLink = state.value.links.get(connection.to);
    if (!fromLink || !toLink) return step("fail", []);
    const from = this.root(source.position) ?? source.position;
    const to = this.root(target.position) ?? target.position;
    const linked =
      connection.from === connection.to
        ? createEvidence("NETWORKS_LINKED", { from, to, link: connection.from })
        : createEvidence("NETWORKS_LINKED_BY_HUB", {
            from,
            to,
            hub: connection.group,
            fromLink: connection.from,
            toLink: connection.to,
          });
    const steps: Step[] = [];
    const there = this.#sideRoute(fromLink, source.position, target.position, "LINK_ROUTE_MISSING");
    if (there) steps.push(there);
    const back = this.#sideRoute(
      toLink,
      target.position,
      source.position,
      "LINK_RETURN_ROUTE_MISSING",
    );
    if (back) steps.push(back);
    let route: TrafficRoute = "private";
    const after: Evidence[] = [];
    for (const link of fromLink === toLink ? [fromLink] : [fromLink, toLink]) {
      const params = link.type.traits["network-link"];
      const over = this.#flag(link.component, link.type, params?.overInternet);
      if (!over.known) {
        steps.push(over.step);
        continue;
      }
      if (over.value) {
        route = "internet";
        after.push(
          ...over.evidence,
          createEvidence("LINK_OVER_INTERNET", { link: link.component.id }),
        );
      }
      if (!filters) continue;
      const ends = this.#ends(link);
      if (!ends.known) {
        steps.push(ends.step);
        continue;
      }
      for (const end of ends.value) {
        const sides: [string, "inbound" | "outbound", Party][] = [];
        if (end.networks.includes(from)) sides.push([from, "outbound", target]);
        if (end.networks.includes(to)) sides.push([to, "inbound", source]);
        if (sides.length === 0) continue;
        const self = this.#attached([end.component.id], "self");
        if (!self.known) {
          steps.push(self.step);
          continue;
        }
        steps.push(
          step("pass", [
            createEvidence("LINK_ENDS_ON", { link: link.component.id, device: end.component.id }),
          ]),
        );
        for (const [network, direction, peer] of sides) {
          for (const filter of self.value) {
            steps.push(this.evaluate(filter, direction, peer, ports, network));
          }
        }
      }
    }
    const result = combineSteps(steps);
    if (result.verdict !== "pass") return result;
    return { ...result, evidence: [...result.evidence, linked, ...after], route };
  }

  /**
   * The route one side of a connection needs: none when its link learns the routes, otherwise a
   * route through the link or a device it ends on in that network.
   */
  #sideRoute(
    link: LinkInfo,
    zone: string,
    peer: string,
    missing: "LINK_ROUTE_MISSING" | "LINK_RETURN_ROUTE_MISSING",
  ): Step | undefined {
    const implicit = this.#flag(
      link.component,
      link.type,
      link.type.traits["network-link"]?.implicit,
    );
    if (!implicit.known) return implicit.step;
    if (implicit.value) return undefined;
    const network = this.root(zone);
    const ends = this.#ends(link);
    if (!ends.known) return ends.step;
    const gateways = [
      link.component.id,
      ...ends.value
        .filter((end) => network !== undefined && end.networks.includes(network))
        .map((end) => end.component.id),
    ];
    return this.#linkRoute(zone, peer, link.component.id, gateways, missing);
  }

  /**
   * A route from a zone to the network of a position through a link: its destination names that
   * network or a zone of the position's chain, or, at the detailed level, an address range that
   * contains the position's address space. A router that propagates the link's routes has them.
   */
  #linkRoute(
    zone: string,
    peer: string,
    link: string,
    gateways: readonly string[],
    missing: "LINK_ROUTE_MISSING" | "LINK_RETURN_ROUTE_MISSING",
  ): Step {
    const network = this.root(peer) ?? peer;
    const params = { zone, network, link };
    const found = this.#routes(zone);
    if (!found.known) return found.step;
    const routes = (found.value?.routes ?? []).filter(
      (route) => typeof route.gateway === "string" && gateways.includes(route.gateway),
    );
    const names = this.chain(peer);
    let open: Step | undefined;
    for (const route of routes) {
      const destination = route.destination;
      if (typeof destination !== "string") continue;
      const through = { ...params, link: route.gateway as string };
      if (names.includes(destination)) {
        return step("pass", [...found.evidence, createEvidence("LINK_ROUTE", through)]);
      }
      const cidr = parseCidr(destination);
      if (!cidr || cidr.family !== this.family) continue;
      if (cidr.prefix === 0) {
        return step("pass", [...found.evidence, createEvidence("LINK_ROUTE", through)]);
      }
      if (this.#context.level !== "detailed") {
        open ??= {
          ...step("undecidable", [
            createEvidence("LINK_ROUTE_NEEDS_DETAILED", { ...through, cidr: cidr.text }),
          ]),
          addressUnknown: true,
        };
        continue;
      }
      const address = this.addressOf(peer);
      if (!address.known) return address.step;
      const space = address.value?.cidr;
      if (space && cidrContains(cidr, space)) {
        return step("pass", [
          ...found.evidence,
          ...address.evidence,
          createEvidence("LINK_ROUTE", through),
        ]);
      }
      if (!space || cidrOverlaps(cidr, space)) {
        open ??= {
          ...step("undecidable", [
            createEvidence("LINK_ROUTE_PARTLY_COVERS", { ...through, cidr: cidr.text }),
          ]),
          addressUnknown: true,
        };
      }
    }
    const router = found.value?.router;
    const routerType = router && this.#type(router);
    const propagates = routerType?.traits.router?.propagates;
    if (router && routerType && propagates !== undefined) {
      const links = this.#references(router, routerType, propagates);
      if (!links.known) return links.step;
      if (links.value.includes(link)) {
        return step("pass", [
          ...found.evidence,
          ...links.evidence,
          createEvidence("ROUTE_PROPAGATED", { zone, network, link, router: router.id }),
        ]);
      }
    }
    return open ?? step("fail", [...found.evidence, createEvidence(missing, params)]);
  }

  /**
   * The networks through which two networks that are not linked to each other are linked
   * indirectly, for evidence: links do not carry traffic from one to the other.
   */
  linkedThrough(from: string, to: string): string[] {
    const first = this.linkedTo(from);
    const second = this.linkedTo(to);
    if (!first.known || !second.known) return [];
    return first.value.filter((network) => second.value.includes(network));
  }

  // Private endpoints

  /**
   * The private endpoints in the source's network that reach a service outside every zone:
   * those whose names resolve to them, which the traffic uses, and those that do not resolve,
   * for evidence. Undefined when the source is outside every network or the target is placed.
   */
  privateEndpoints(
    source: Party,
    target: Party,
  ): Resolved<{ used: Component[]; ignored: Component[] }> | undefined {
    const service = target.component?.id;
    if (source.position === undefined || target.position !== undefined || !service) {
      return undefined;
    }
    const network = this.root(source.position);
    if (network === undefined) return undefined;
    const used: Component[] = [];
    const ignored: Component[] = [];
    const evidence: Evidence[] = [];
    for (const { component, type } of withTraitInOrder(this.#context.model, "private-endpoint")) {
      const params = type.traits["private-endpoint"];
      if (!params) continue;
      const positions = this.positions(component);
      if (!positions.known) return positions;
      if (!positions.value.some((position) => this.root(position) === network)) continue;
      const services = this.#referenceList(component, type, params.services);
      if (!services.known) return services;
      if (!services.value.includes(service)) continue;
      const resolves =
        params.resolves === undefined
          ? { known: true as const, value: true, evidence: [] }
          : this.#resolve(component, type, params.resolves);
      if (!resolves.known) return resolves;
      evidence.push(...services.evidence, ...resolves.evidence);
      (resolves.value === false ? ignored : used).push(component);
    }
    if (used.length === 0 && ignored.length === 0) return undefined;
    return { known: true, value: { used, ignored }, evidence };
  }

  /**
   * Traffic from a component in a network to a service through the private endpoints there: to
   * any of the endpoint's places in that network, through the source's outbound filters and the
   * endpoint's inbound ones. It stays inside the network.
   */
  throughPrivateEndpoints(
    source: Party,
    target: Party,
    endpoints: readonly Component[],
    ports: PortSpec,
  ): Step {
    const network = this.root(source.position);
    const from = source.component?.id ?? "the internet";
    const to = target.component?.id ?? "the internet";
    const options: Step[] = [];
    for (const endpoint of endpoints) {
      const parties = this.members(endpoint);
      if (!parties.known) {
        options.push(parties.step);
        continue;
      }
      for (const party of parties.value) {
        if (party.position === undefined || this.root(party.position) !== network) continue;
        options.push(
          combineSteps([
            step("pass", [
              createEvidence("PRIVATE_ENDPOINT", {
                from,
                to,
                endpoint: endpoint.id,
                zone: party.position,
              }),
            ]),
            this.filtersOnSide(source, party, "outbound", ports),
            this.filtersOnSide(party, source, "inbound", ports),
          ]),
        );
      }
    }
    return { ...anySteps(options), route: "private" };
  }

  // Parameters

  #resolve(component: Component, type: ComponentType, parameter: unknown): Resolved<unknown> {
    const value = this.#context.resolver.resolve(component, type, parameter);
    if (value.known) return { known: true, value: value.value, evidence: value.evidence };
    return {
      known: false,
      step: step("undecidable", value.evidence, value.missing ? [value.missing] : []),
    };
  }

  #references(component: Component, type: ComponentType, parameter: unknown): Resolved<string[]> {
    if (parameter === undefined) return { known: true, value: [], evidence: [] };
    const value = this.#resolve(component, type, parameter);
    if (!value.known) return value;
    if (!Array.isArray(value.value)) {
      return {
        known: false,
        step: step("undecidable", invalidValue(component, parameter).evidence),
      };
    }
    return {
      known: true,
      value: value.value.filter((item): item is string => typeof item === "string"),
      evidence: value.evidence,
    };
  }

  /** A reference or an array of references; unset means none. */
  #referenceList(
    component: Component,
    type: ComponentType,
    parameter: unknown,
  ): Resolved<string[]> {
    if (parameter === undefined) return { known: true, value: [], evidence: [] };
    const value = this.#resolve(component, type, parameter);
    if (!value.known) return value;
    if (typeof value.value === "string") {
      return { known: true, value: [value.value], evidence: value.evidence };
    }
    if (value.value === undefined) return { known: true, value: [], evidence: value.evidence };
    return this.#references(component, type, parameter);
  }

  // Groups

  /** The members a group stands for, or the component itself. */
  members(component: Component): Resolved<Party[]> {
    const type = this.#type(component);
    const group = type?.traits.group;
    const own = this.positions(component);
    if (!own.known) return own;
    const self: Party[] = own.value.map((position) => ({
      component,
      ids: [component.id],
      position,
    }));
    if (!type || !group?.members) return { known: true, value: self, evidence: [] };
    const members = this.#references(component, type, group.members);
    if (!members.known) return members;
    const parties: Party[] = [];
    for (const id of members.value) {
      const member = this.#component(id);
      if (!member) continue;
      const positions = this.positions(member);
      if (!positions.known) return positions;
      for (const position of positions.value) {
        parties.push({ component: member, ids: [member.id, component.id], position });
      }
    }
    return {
      known: true,
      value: parties.length > 0 ? parties : self,
      evidence: members.evidence,
    };
  }

  // Filters

  /** The model's filters, sorted by id. The model does not change, so they are kept per model. */
  #filters(): readonly FilterInfo[] {
    const model = this.#context.model;
    const cached = filtersByModel.get(model);
    if (cached) return cached;
    const filters: FilterInfo[] = [];
    for (const { component, type } of withTrait(model, "traffic-filter")) {
      const params = type.traits["traffic-filter"];
      if (params) filters.push({ component, type, params });
    }
    filtersByModel.set(model, filters);
    return filters;
  }

  /**
   * Filters attached to any of the ids, for the given kind of attachment, in id order. For
   * component attachments, `zones` are the zones the component is placed in: `zoneMembers`
   * filters that target one of them apply too.
   */
  #attached(
    ids: readonly string[],
    kind: "component" | "zone" | "self",
    zones: readonly string[] = [],
  ): Resolved<FilterInfo[]> {
    const index = this.#attachIndex(kind);
    if (index.unknown.length > 0) return { known: false, step: combineSteps(index.unknown) };
    const positions = new Set<number>();
    for (const id of ids)
      for (const position of index.byTarget.get(id) ?? []) positions.add(position);
    for (const zone of zones)
      for (const position of index.byZone.get(zone) ?? []) positions.add(position);
    const found: FilterInfo[] = [];
    const evidence: Evidence[] = [];
    for (const position of [...positions].sort((a, b) => a - b)) {
      const entry = index.entries[position];
      if (!entry) continue;
      found.push(entry.filter);
      evidence.push(...entry.evidence);
    }
    return { known: true, value: found, evidence };
  }

  #attachIndex(kind: "component" | "zone" | "self"): AttachIndex {
    let byKind = attachIndexByContext.get(this.#context);
    if (!byKind) {
      byKind = new Map();
      attachIndexByContext.set(this.#context, byKind);
    }
    const cached = byKind.get(kind);
    if (cached) return cached;
    const unknown: Step[] = [];
    const entries: { filter: FilterInfo; evidence: Evidence[] }[] = [];
    const byTarget = new Map<string, number[]>();
    const byZone = new Map<string, number[]>();
    const add = (target: string, position: number, map = byTarget) => {
      const list = map.get(target) ?? [];
      if (!list.includes(position)) list.push(position);
      map.set(target, list);
    };
    for (const filter of this.#filters()) {
      if (!filter.params.attachTo.includes(kind)) continue;
      // The zones a `zoneMembers` filter targets stand for their members, not for the zones.
      const members = filter.params.zoneMembers === true;
      if (kind === "zone" && members) continue;
      if (kind === "self") {
        add(filter.component.id, entries.push({ filter, evidence: [] }) - 1);
        continue;
      }
      const targets = this.#references(filter.component, filter.type, filter.params.targets);
      if (!targets.known) {
        unknown.push(targets.step);
        continue;
      }
      const position = entries.push({ filter, evidence: targets.evidence }) - 1;
      for (const target of targets.value) {
        add(target, position, members && this.isZone(target) ? byZone : byTarget);
      }
    }
    const index = { unknown, entries, byTarget, byZone };
    byKind.set(kind, index);
    return index;
  }

  /**
   * The default filter of the nearest zone of the party that declares one, if no filter of that
   * type is attached to the party itself.
   */
  #defaultFilter(party: Party): Resolved<FilterInfo | undefined> {
    const none = { known: true as const, value: undefined, evidence: [] };
    if (!party.component || party.position === undefined) return none;
    for (const id of this.chain(party.position)) {
      const zone = this.#component(id);
      const declared = zone && this.#type(zone)?.traits.zone?.defaultFilter;
      if (!zone || !declared) continue;
      const type = this.#context.model.registry.getType(declared.type);
      const params = type?.traits["traffic-filter"];
      if (!type || !params) return none;
      const attached = this.#ownAttached(party);
      if (!attached.known) return attached;
      if (attached.value.some((filter) => filter.type.id === type.id)) return none;
      const reason = createEvidence("DEFAULT_FILTER_APPLIES", {
        component: party.component.id,
        type: type.id,
        zone: zone.id,
      });
      return {
        known: true,
        value: { component: zone, type, params, fallback: { rules: declared.rules, reason } },
        evidence: attached.evidence,
      };
    }
    return none;
  }

  /**
   * The filters attached to a party's own component: by its ids, or through a zone it is placed
   * in, for `zoneMembers` filters.
   */
  #ownAttached(party: Party): Resolved<FilterInfo[]> {
    const zones = party.position === undefined ? [] : this.chain(party.position);
    return this.#attached(party.ids, "component", zones);
  }

  /** The filters on a party's own component: those attached to it, or its zone's default. */
  #componentFilters(party: Party): Resolved<FilterInfo[]> {
    const attached = this.#ownAttached(party);
    if (!attached.known) return attached;
    const fallback = this.#defaultFilter(party);
    if (!fallback.known) return fallback;
    if (!fallback.value) return attached;
    return {
      known: true,
      value: [...attached.value, fallback.value],
      evidence: [...attached.evidence, ...fallback.evidence],
    };
  }

  /**
   * Whether a filter applies to the party: for a zone's default filter, whether the party gets
   * the same default; otherwise whether the filter is attached to the party, directly or through
   * one of its zones.
   */
  #appliesTo(filter: FilterInfo, party: Party): Resolved<boolean> {
    if (!filter.fallback) return this.#protects(filter, party);
    const other = this.#defaultFilter(party);
    if (!other.known) return other;
    const same =
      other.value?.component.id === filter.component.id && other.value.type.id === filter.type.id;
    return { known: true, value: same, evidence: [] };
  }

  /** Whether a filter is attached to the party, directly or through one of its zones. */
  #protects(filter: FilterInfo, party: Party): Resolved<boolean> {
    const targets = this.#references(filter.component, filter.type, filter.params.targets);
    if (!targets.known) return targets;
    const zones = party.position === undefined ? [] : this.chain(party.position);
    const hit = targets.value.some((id) => party.ids.includes(id) || zones.includes(id));
    return { known: true, value: hit, evidence: targets.evidence };
  }

  /**
   * Whether a rule's peer names the party. `internet` means outside the filter's network,
   * `network` inside it, `connected` inside it or a network linked to it, and `members` the
   * components the filter applies to.
   */
  #peerMatches(
    owner: FilterInfo,
    peer: string,
    party: Party,
    network: string | undefined,
  ): Resolved<boolean> {
    if (peer === "any") return { known: true, value: true, evidence: [] };
    if (peer === "members") return this.#appliesTo(owner, party);
    const cidr = parseCidr(peer);
    if (cidr) return this.#cidrMatches(cidr, party);
    if (peer === "internet" || peer === "network") {
      const root = this.root(party.position);
      const inside = root !== undefined && root === network;
      return { known: true, value: peer === "network" ? inside : !inside, evidence: [] };
    }
    if (peer === "connected") {
      const root = this.root(party.position);
      if (root === undefined || network === undefined)
        return { known: true, value: false, evidence: [] };
      if (root === network) return { known: true, value: true, evidence: [] };
      const linked = this.linkedTo(network);
      if (!linked.known) return linked;
      return { known: true, value: linked.value.includes(root), evidence: [] };
    }
    if (party.ids.includes(peer)) return { known: true, value: true, evidence: [] };
    if (party.position !== undefined && this.chain(party.position).includes(peer)) {
      return { known: true, value: true, evidence: [] };
    }
    const filter = this.#filters().find((candidate) => candidate.component.id === peer);
    if (filter) return this.#protects(filter, party);
    return { known: true, value: false, evidence: [] };
  }

  /**
   * Whether an address range covers the party. `0.0.0.0/0` covers everyone. Otherwise the
   * detailed level compares it with the address space of the party's zone; outside parties have
   * unknown public addresses, so only ranges without public addresses decide for them.
   */
  #cidrMatches(cidr: Cidr, party: Party): Resolved<boolean> {
    const detailed = this.#context.level === "detailed";
    // A range only matches traffic of its own address family; the logical level checks IPv4.
    if (cidr.family !== this.family) return { known: true, value: false, evidence: [] };
    if (cidr.prefix === 0) return { known: true, value: true, evidence: [] };
    const name = party.component?.id ?? "the internet";
    const unknown = (code: "CIDR_NEEDS_DETAILED" | "PEER_ADDRESS_UNKNOWN") => ({
      known: false as const,
      step: {
        ...step("undecidable", [createEvidence(code, { cidr: cidr.text, party: name })]),
        addressUnknown: true,
      },
    });
    if (!detailed) return unknown("CIDR_NEEDS_DETAILED");
    if (party.position === undefined) {
      return containsPublic(cidr)
        ? unknown("PEER_ADDRESS_UNKNOWN")
        : { known: true, value: false, evidence: [] };
    }
    const address = this.addressOf(party.position);
    if (!address.known) return address;
    if (!address.value) return unknown("PEER_ADDRESS_UNKNOWN");
    const space = address.value.cidr;
    if (cidrContains(cidr, space)) return { known: true, value: true, evidence: address.evidence };
    if (!cidrOverlaps(cidr, space))
      return { known: true, value: false, evidence: address.evidence };
    return {
      known: false,
      step: {
        ...step("undecidable", [
          createEvidence("CIDR_PARTLY_COVERS", {
            cidr: cidr.text,
            zone: address.value.zone,
            space: space.text,
          }),
        ]),
        addressUnknown: true,
      },
    };
  }

  /**
   * Evaluates a filter for traffic in one direction with a peer. The component's rules are
   * checked in order, then the type's base rules; the first match decides. Without a match, the
   * filter's default policy applies. A zone's default filter has only the zone's rules.
   */
  evaluate(
    filter: FilterInfo,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    network: string | undefined,
  ): Step {
    const peerName = peer.component?.id ?? "the internet";
    if (filter.fallback) {
      const { rules, reason } = filter.fallback;
      const decided = this.#firstMatch(filter, rules, false, direction, peer, ports, network);
      if (decided) return { ...decided, evidence: [reason, ...decided.evidence] };
      return this.#default(filter, direction, peerName, [reason]);
    }
    let evidence: Evidence[] = [];
    if (filter.params.rules !== undefined) {
      const rules = this.#resolve(filter.component, filter.type, filter.params.rules);
      if (!rules.known) return rules.step;
      if (!Array.isArray(rules.value)) {
        return step("undecidable", invalidValue(filter.component, filter.params.rules).evidence);
      }
      const decided = this.#firstMatch(filter, rules.value, false, direction, peer, ports, network);
      if (decided) return { ...decided, evidence: [...rules.evidence, ...decided.evidence] };
      evidence = rules.evidence;
    }
    const base = filter.params.baseRules ?? [];
    const decided = this.#firstMatch(filter, base, true, direction, peer, ports, network);
    if (decided) return { ...decided, evidence: [...evidence, ...decided.evidence] };
    return this.#default(filter, direction, peerName, evidence);
  }

  /** The step of the first rule that matches the traffic, if any. */
  #firstMatch(
    filter: FilterInfo,
    rules: readonly unknown[],
    base: boolean,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    network: string | undefined,
  ): Step | undefined {
    for (const [index, rule] of rules.entries()) {
      const decided = this.#ruleMatch(filter, rule, index, base, direction, peer, ports, network);
      if (decided) return decided;
    }
    return undefined;
  }

  /** The step of one rule, if it matches the traffic. */
  #ruleMatch(
    filter: FilterInfo,
    rule: unknown,
    index: number,
    base: boolean,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    network: string | undefined,
  ): Step | undefined {
    const name = filter.component.id;
    const peerName = peer.component?.id ?? "the internet";
    if (!isObject(rule) || rule.direction !== direction || typeof rule.peer !== "string") {
      return undefined;
    }
    const matches = this.#peerMatches(filter, rule.peer, peer, network);
    if (!matches.known) return matches.step;
    if (!matches.value) return undefined;
    const portMatch = this.#portsMatch(rule.ports, ports);
    if (portMatch === false) return undefined;
    if (portMatch === "unknown") {
      return {
        ...step("undecidable", [
          createEvidence(base ? "FILTER_BASE_PORT_UNKNOWN" : "FILTER_PORT_UNKNOWN", {
            filter: name,
            rule: index,
          }),
        ]),
        portUnknown: true,
      };
    }
    const params = { filter: name, direction, peer: peerName, rule: index };
    if (rule.effect === "deny") {
      return step("fail", [createEvidence(base ? "FILTER_BASE_DENIES" : "FILTER_DENIES", params)]);
    }
    return step("pass", [createEvidence(base ? "FILTER_BASE_ALLOWS" : "FILTER_ALLOWS", params)]);
  }

  /**
   * Evaluates filters of one type on one component or zone as one filter (Q55): the rules of
   * all of them, by priority (lower first), then deny before allow, then by filter id and rule
   * order; then the type's base rules and default policy. A single filter is evaluated alone.
   */
  #evaluateGroup(
    group: readonly FilterInfo[],
    place: string,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    network: string | undefined,
  ): Step {
    const [first] = group;
    if (!first) return step("pass", []);
    if (group.length === 1) return this.evaluate(first, direction, peer, ports, network);
    const names = group.map((filter) => filter.component.id).join(", ");
    const evidence: Evidence[] = [
      createEvidence("FILTERS_COMBINED", { filters: names, type: first.type.id, place }),
    ];
    const entries: { filter: FilterInfo; rule: unknown; index: number; priority: number }[] = [];
    for (const filter of group) {
      let priority = 0;
      if (filter.params.priority !== undefined) {
        const value = this.#resolve(filter.component, filter.type, filter.params.priority);
        if (!value.known) return value.step;
        if (typeof value.value !== "number" || !Number.isInteger(value.value)) {
          return step(
            "undecidable",
            invalidValue(filter.component, filter.params.priority).evidence,
          );
        }
        evidence.push(...value.evidence);
        priority = value.value;
      }
      if (filter.params.rules === undefined) continue;
      const rules = this.#resolve(filter.component, filter.type, filter.params.rules);
      if (!rules.known) return rules.step;
      if (!Array.isArray(rules.value)) {
        return step("undecidable", invalidValue(filter.component, filter.params.rules).evidence);
      }
      evidence.push(...rules.evidence);
      for (const [index, rule] of rules.value.entries()) {
        entries.push({ filter, rule, index, priority });
      }
    }
    const denies = (rule: unknown) => (isObject(rule) && rule.effect === "deny" ? 0 : 1);
    // The sort is stable, so filters stay in id order and rules in their own order.
    entries.sort((a, b) => a.priority - b.priority || denies(a.rule) - denies(b.rule));
    for (const { filter, rule, index } of entries) {
      const decided = this.#ruleMatch(filter, rule, index, false, direction, peer, ports, network);
      if (decided) return { ...decided, evidence: [...evidence, ...decided.evidence] };
    }
    const base = first.params.baseRules ?? [];
    const decided = this.#firstMatch(first, base, true, direction, peer, ports, network);
    if (decided) return { ...decided, evidence: [...evidence, ...decided.evidence] };
    const policy = first.params.default?.[direction] ?? "deny";
    const params = { filters: names, direction, peer: peer.component?.id ?? "the internet" };
    return policy === "allow"
      ? step("pass", [...evidence, createEvidence("FILTERS_DEFAULT_ALLOWS", params)])
      : step("fail", [...evidence, createEvidence("FILTERS_DEFAULT_DENIES", params)]);
  }

  #default(
    filter: FilterInfo,
    direction: "inbound" | "outbound",
    peer: string,
    evidence: Evidence[],
  ): Step {
    const policy = filter.params.default?.[direction] ?? "deny";
    const params = { filter: filter.component.id, direction, peer };
    return policy === "allow"
      ? step("pass", [...evidence, createEvidence("FILTER_DEFAULT_ALLOWS", params)])
      : step("fail", [...evidence, createEvidence("FILTER_DEFAULT_DENIES", params)]);
  }

  #portsMatch(rulePorts: unknown, ports: PortSpec): boolean | "unknown" {
    if (!Array.isArray(rulePorts)) return true;
    const entries = rulePorts.filter((entry): entry is string => typeof entry === "string");
    if (ports.kind === "any") return false;
    if (ports.kind === "unknown") return "unknown";
    if (ports.kind === "range") {
      const { from, to } = ports.range;
      return entries.some((entry) => {
        const range = parsePortRange(entry);
        return range !== undefined && range.from <= from && to <= range.to;
      });
    }
    return ports.ports.every((port) =>
      entries.some((entry) => {
        const range = parsePortRange(entry);
        if (range) {
          const number =
            typeof port === "number" ? port : this.#context.model.registry.getPort(port)?.port;
          return number !== undefined && range.from <= number && number <= range.to;
        }
        return samePort(this.#context.model, entry, port);
      }),
    );
  }

  /**
   * The filters traffic passes on one side: the party's own filters and the filters of the zones
   * it crosses (the party's zones that do not also contain the other side). Stateless filters
   * also need to allow the return traffic.
   */
  filtersOnSide(
    party: Party,
    other: Party,
    direction: "inbound" | "outbound",
    ports: PortSpec,
  ): Step {
    const steps: Step[] = [];
    const network = this.root(party.position);
    const otherZones = other.position === undefined ? [] : this.chain(other.position);
    const crossed =
      party.position === undefined
        ? []
        : this.chain(party.position).filter((zone) => !otherZones.includes(zone));
    const own =
      party.component && !(party.viaProvider && direction === "inbound")
        ? this.#componentFilters(party)
        : undefined;
    const zones = this.#attached(crossed, "zone");
    for (const attached of [own, zones]) {
      if (!attached) continue;
      if (!attached.known) {
        steps.push(attached.step);
        continue;
      }
      const groups =
        attached === own
          ? this.#groups(attached.value, () => party.component?.id ?? "")
          : this.#groups(attached.value, (filter) => this.#zoneOf(filter, crossed));
      for (const { place, filters } of groups) {
        const [first] = filters;
        if (!first) continue;
        steps.push(this.#evaluateGroup(filters, place, direction, other, ports, network));
        if (!first.params.stateful) {
          const reverse = direction === "inbound" ? "outbound" : "inbound";
          const replies: PortSpec =
            this.#context.level === "detailed"
              ? { kind: "range", range: EPHEMERAL_PORTS }
              : { kind: "any" };
          const back = this.#evaluateGroup(filters, place, reverse, other, replies, network);
          const names = filters.map((filter) => filter.component.id).join(", ");
          steps.push({
            ...back,
            evidence: [createEvidence("STATELESS_RETURN", { filter: names }), ...back.evidence],
          });
        }
      }
    }
    return combineSteps(steps);
  }

  /**
   * Groups filters by type and by the place they are attached to, in the order of each group's
   * first filter.
   */
  #groups(
    filters: readonly FilterInfo[],
    placeOf: (filter: FilterInfo) => string,
  ): { place: string; filters: FilterInfo[] }[] {
    const groups = new Map<string, { place: string; filters: FilterInfo[] }>();
    for (const filter of filters) {
      // A zone's default filter applies on its own: no filter of its type is attached.
      const place = placeOf(filter);
      const key = filter.fallback
        ? `\u0001${filter.component.id}`
        : `${filter.type.id}\u0000${place}`;
      const group = groups.get(key);
      if (group) group.filters.push(filter);
      else groups.set(key, { place, filters: [filter] });
    }
    return [...groups.values()];
  }

  /** The innermost of the crossed zones a zone filter is attached to. */
  #zoneOf(filter: FilterInfo, crossed: readonly string[]): string {
    for (const zone of crossed) {
      const attached = this.#attached([zone], "zone");
      if (attached.known && attached.value.includes(filter)) return zone;
    }
    return crossed[0] ?? "";
  }

  // Routing

  /** The routes that apply to a zone: its own router's, or the nearest enclosing zone's. */
  #routes(
    zone: string,
  ): Resolved<{ router: Component; routes: Record<string, unknown>[] } | undefined> {
    const routers = withTrait(this.#context.model, "router");
    for (const current of this.chain(zone)) {
      for (const { component, type } of routers) {
        const router = type.traits.router;
        if (!router) continue;
        const zones = this.#references(component, type, router.zones);
        if (!zones.known) return zones;
        if (!zones.value.includes(current)) continue;
        const routes = this.#resolve(component, type, router.routes);
        if (!routes.known) return routes;
        if (!Array.isArray(routes.value)) {
          return {
            known: false,
            step: step("undecidable", invalidValue(component, router.routes).evidence),
          };
        }
        return {
          known: true,
          value: { router: component, routes: routes.value.filter(isObject) },
          evidence: [...zones.evidence, ...routes.evidence],
        };
      }
    }
    return { known: true, value: undefined, evidence: [] };
  }

  /**
   * The route internet traffic takes. `internet` is a default route for both address families,
   * `0.0.0.0/0` for IPv4 and `::/0` for IPv6 (detailed level). At the
   * detailed level, a more specific route whose range contains public addresses may catch the
   * traffic; the destination's address is not known, so a different gateway there makes the
   * choice ambiguous. Ranges without public addresses never carry internet traffic.
   */
  #internetRoute(
    routes: readonly Record<string, unknown>[],
  ): Record<string, unknown> | undefined | "ambiguous" {
    const family = this.family;
    const rangeOf = (route: Record<string, unknown>) =>
      typeof route.destination === "string" ? parseCidr(route.destination) : undefined;
    const isDefault = (route: Record<string, unknown>) => {
      if (route.destination === "internet") return true;
      const cidr = rangeOf(route);
      return cidr?.prefix === 0 && cidr.family === family;
    };
    const fallback = routes.find(isDefault);
    if (this.#context.level !== "detailed") return fallback;
    const specific = routes.filter((route) => {
      const cidr = rangeOf(route);
      return !isDefault(route) && cidr?.family === family && containsPublic(cidr);
    });
    if (specific.some((route) => route.gateway !== fallback?.gateway)) return "ambiguous";
    return fallback;
  }

  /**
   * Traffic to a provider service through a route that names it: the route's gateway must be
   * attached to the zone's network and list the service among the services it reaches.
   */
  #serviceRoute(
    zone: string,
    id: string,
    peer: Party,
    ports: PortSpec,
    routeEvidence: Evidence[],
  ): Step {
    const service = peer.component?.id ?? "";
    const gateway = this.#component(id);
    const type = gateway && this.#type(gateway);
    const params = type?.traits.gateway;
    if (!gateway || !type || !params) {
      return step("fail", [...routeEvidence, createEvidence("GATEWAY_INVALID", { gateway: id })]);
    }
    const network = this.root(zone);
    const connects = this.#references(gateway, type, params.connects);
    if (!connects.known) return connects.step;
    const networks = [
      ...connects.value.map((target) => this.root(target)),
      ...this.placements(gateway).map((placement) => this.root(placement)),
    ];
    if (!networks.includes(network)) {
      return step("fail", [
        ...routeEvidence,
        createEvidence("GATEWAY_NOT_ATTACHED", { gateway: id, network: network ?? zone }),
      ]);
    }
    const services = this.#references(gateway, type, params.services);
    if (!services.known) return services.step;
    const evidence = [...routeEvidence, ...connects.evidence, ...services.evidence];
    if (!services.value.includes(service)) {
      return step("fail", [
        ...evidence,
        createEvidence("SERVICE_NOT_SERVED", { gateway: id, service }),
      ]);
    }
    const self = this.#attached([id], "self");
    if (!self.known) return self.step;
    return combineSteps([
      {
        ...step("pass", [
          ...evidence,
          createEvidence("PRIVATE_SERVICE_ROUTE", { zone, gateway: id, service }),
        ]),
        route: "private",
      },
      ...self.value.map((filter) => this.evaluate(filter, "outbound", peer, ports, network)),
    ]);
  }

  /**
   * How traffic between a zone and the internet goes. A router's internet route decides first:
   * `inbound` traffic needs a gateway that allows both directions; `outbound` traffic may also
   * use an outbound-only gateway, which itself needs such a route. Without one, an implicit
   * gateway attached to the zone carries the traffic, and in a zone with direct internet access
   * a component with a public endpoint uses its own address. `local` is the component on the
   * zone's side, when there is one.
   */
  internet(
    zone: string,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    depth = 0,
    local?: Party,
  ): Step {
    const found = this.#routes(zone);
    if (!found.known) return found.step;
    const service = peer.component?.id;
    if (
      found.value &&
      direction === "outbound" &&
      service !== undefined &&
      peer.position === undefined
    ) {
      const private_ = found.value.routes.find((route) => route.destination === service);
      if (private_ && typeof private_.gateway === "string") {
        return this.#serviceRoute(zone, private_.gateway, peer, ports, found.evidence);
      }
    }
    if (direction === "outbound" && peer.component && peer.position === undefined) {
      const access = this.#privateServiceAccess(zone, peer.component);
      if (!access.known) return access.step;
      if (access.value !== undefined) {
        return {
          ...step("pass", [
            ...access.evidence,
            createEvidence("PRIVATE_SERVICE_ACCESS", {
              zone: access.value,
              service: peer.component.id,
            }),
          ]),
          route: "private",
        };
      }
      if (access.evidence.length > 0) {
        const way = this.#wayOut(zone, direction, peer, ports, depth, local);
        return { ...way, evidence: [...access.evidence, ...way.evidence] };
      }
    }
    return this.#wayOut(zone, direction, peer, ports, depth, local);
  }

  /** The way between a zone and the internet through routes, gateways or direct access. */
  #wayOut(
    zone: string,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    depth: number,
    local: Party | undefined,
  ): Step {
    const found = this.#routes(zone);
    if (!found.known) return found.step;
    const direct = this.#directInternet(zone);
    if (!direct.known) return direct.step;
    if (direction === "inbound" && direct.value !== undefined) {
      return this.#direct(zone, local, direct.evidence);
    }
    const selected = found.value ? this.#internetRoute(found.value.routes) : undefined;
    if (selected === "ambiguous") {
      return {
        ...step("undecidable", [
          ...found.evidence,
          createEvidence("ROUTE_AMBIGUOUS", { zone, router: found.value?.router.id ?? zone }),
        ]),
        addressUnknown: true,
      };
    }
    if (selected && typeof selected.gateway === "string") {
      return this.#viaGateway(zone, selected.gateway, direction, peer, ports, depth, {
        evidence: found.evidence,
        implicit: false,
        local,
      });
    }
    const implicit = this.#implicitGateway(zone);
    if (!implicit.known) return implicit.step;
    if (implicit.value !== undefined) {
      return this.#viaGateway(zone, implicit.value, direction, peer, ports, depth, {
        evidence: [...found.evidence, ...implicit.evidence],
        implicit: true,
        local,
      });
    }
    if (direct.value !== undefined) {
      return this.#direct(zone, local, [...found.evidence, ...direct.evidence]);
    }
    if (!found.value) return step("fail", [createEvidence("LOCAL_ROUTES_ONLY", { zone })]);
    return step("fail", [
      ...found.evidence,
      createEvidence("INTERNET_ROUTE_MISSING", { zone, router: found.value.router.id }),
    ]);
  }

  /**
   * The zone of a zone's chain whose private service access lets it reach a provider service:
   * the nearest zone that declares the parameter decides, and the service must belong to the
   * same pack as that zone and must not opt out (`endpoint.privateServiceAccess: false`). An
   * opted-out service gives evidence and no zone.
   */
  #privateServiceAccess(zone: string, service: Component): Resolved<string | undefined> {
    const none = { known: true as const, value: undefined, evidence: [] };
    for (const current of this.chain(zone)) {
      const component = this.#component(current);
      const type = component && this.#type(component);
      const parameter = type?.traits.zone?.privateServiceAccess;
      if (!component || !type || parameter === undefined) continue;
      const value = this.#resolve(component, type, parameter);
      if (!value.known) return value;
      if (value.value !== true) return none;
      const serviceType = this.#type(service);
      if (serviceType?.pack !== type.pack) return none;
      if (serviceType.traits.endpoint?.privateServiceAccess === false) {
        return {
          known: true,
          value: undefined,
          evidence: [
            ...value.evidence,
            createEvidence("PRIVATE_SERVICE_ACCESS_EXCLUDED", {
              zone: current,
              service: service.id,
            }),
          ],
        };
      }
      return { known: true, value: current, evidence: value.evidence };
    }
    return none;
  }

  /** The nearest zone with direct internet access in a zone's chain, if any. */
  #directInternet(zone: string): Resolved<string | undefined> {
    for (const current of this.chain(zone)) {
      const component = this.#component(current);
      const type = component && this.#type(component);
      const parameter = type?.traits.zone?.directInternet;
      if (!component || !type || parameter === undefined) continue;
      const value = this.#resolve(component, type, parameter);
      if (!value.known) return value;
      return { known: true, value: value.value === true ? current : undefined, evidence: [] };
    }
    return { known: true, value: undefined, evidence: [] };
  }

  /**
   * Whether the local component has a public address of its own: a public endpoint in its
   * placement, not one the provider serves.
   */
  #publicAddress(local: Party | undefined): Resolved<boolean> {
    const component = local?.component;
    const type = component && this.#type(component);
    const endpoint = type?.traits.endpoint;
    if (!component || !type || !endpoint || endpoint.via === "provider") {
      return { known: true, value: false, evidence: [] };
    }
    const visibility = this.#resolve(component, type, endpoint.visibility);
    if (!visibility.known) return visibility;
    return { known: true, value: visibility.value === "public", evidence: visibility.evidence };
  }

  /** Direct internet access: the local component needs a public endpoint of its own. */
  #direct(zone: string, local: Party | undefined, evidence: Evidence[]): Step {
    const name = local?.component?.id ?? "the component";
    const address = this.#publicAddress(local);
    if (!address.known) return address.step;
    if (address.value) {
      return step("pass", [
        ...evidence,
        ...address.evidence,
        createEvidence("DIRECT_INTERNET", { component: name, zone }),
      ]);
    }
    return step("fail", [
      ...evidence,
      createEvidence("NO_PUBLIC_ADDRESS", { component: name, zone }),
    ]);
  }

  /** The implicit gateway attached to the nearest zone of a zone's chain, if any. */
  #implicitGateway(zone: string): Resolved<string | undefined> {
    const gateways = withTrait(this.#context.model, "gateway").filter(({ type }) => {
      const params = type.traits.gateway;
      return params?.implicit && (params.families?.includes(this.family) ?? true);
    });
    for (const current of this.chain(zone)) {
      for (const { component, type } of gateways) {
        const connects = this.#references(component, type, type.traits.gateway?.connects);
        if (!connects.known) return connects;
        if (connects.value.includes(current)) {
          return { known: true, value: component.id, evidence: connects.evidence };
        }
      }
    }
    return { known: true, value: undefined, evidence: [] };
  }

  /** Traffic through a gateway, chosen by a route or attached to the zone implicitly. */
  #viaGateway(
    zone: string,
    id: string,
    direction: "inbound" | "outbound",
    peer: Party,
    ports: PortSpec,
    depth: number,
    how: { evidence: Evidence[]; implicit: boolean; local: Party | undefined },
  ): Step {
    const gateway = this.#component(id);
    const type = gateway && this.#type(gateway);
    const params = type?.traits.gateway;
    if (!gateway || !type || !params) {
      return step("fail", [...how.evidence, createEvidence("GATEWAY_INVALID", { gateway: id })]);
    }
    const network = this.root(zone);
    const connects = this.#references(gateway, type, params.connects);
    if (!connects.known) return connects.step;
    const networks = [
      ...connects.value.map((target) => this.root(target)),
      ...this.placements(gateway).map((placement) => this.root(placement)),
    ];
    if (!networks.includes(network)) {
      return step("fail", [
        ...how.evidence,
        createEvidence("GATEWAY_NOT_ATTACHED", { gateway: id, network: network ?? zone }),
      ]);
    }
    if (params.services !== undefined) {
      return step("fail", [
        ...how.evidence,
        createEvidence("GATEWAY_SERVICES_ONLY", { gateway: id, zone }),
      ]);
    }
    if (params.families && !params.families.includes(this.family)) {
      return step("fail", [
        ...how.evidence,
        createEvidence("GATEWAY_FAMILY_UNSUPPORTED", { gateway: id, family: `IPv${this.family}` }),
      ]);
    }
    const directionValue = this.#resolve(gateway, type, params.direction);
    if (!directionValue.known) return directionValue.step;
    const evidence = [...how.evidence, ...connects.evidence, ...directionValue.evidence];
    const self = this.#attached([id], "self");
    const throughGateway = (): Step => {
      if (!self.known) return self.step;
      const outside: Party = { ids: [], position: undefined };
      return combineSteps(
        self.value.map((filter) =>
          this.evaluate(filter, direction, peer.component ? peer : outside, ports, network),
        ),
      );
    };
    if (directionValue.value === "both") {
      const route = step("pass", [
        ...evidence,
        createEvidence("INTERNET_ROUTE", { zone, gateway: id }),
      ]);
      // A gateway that does not translate addresses carries IPv4 connections opened from inside
      // only for components with public addresses. Traffic that a NAT gateway translated before
      // (depth > 0) has one; a zone checked without a component is not limited.
      if (
        direction === "outbound" &&
        depth === 0 &&
        how.local?.component &&
        this.family === 4 &&
        params.translates !== undefined
      ) {
        const translates = this.#resolve(gateway, type, params.translates);
        if (!translates.known) return translates.step;
        if (translates.value === false) {
          const address = this.#publicAddress(how.local);
          if (!address.known) return address.step;
          if (!address.value) {
            return step("fail", [
              ...evidence,
              ...translates.evidence,
              createEvidence("GATEWAY_NEEDS_PUBLIC_ADDRESS", {
                component: how.local.component.id,
                gateway: id,
              }),
            ]);
          }
          return combineSteps([
            {
              ...route,
              evidence: [...route.evidence, ...translates.evidence, ...address.evidence],
            },
            throughGateway(),
          ]);
        }
      }
      return combineSteps([route, throughGateway()]);
    }
    if (directionValue.value !== "outbound-only") {
      return step("undecidable", [
        ...evidence,
        ...invalidValue(gateway, params.direction).evidence,
      ]);
    }
    if (direction === "inbound") {
      return step("fail", [
        ...evidence,
        createEvidence("GATEWAY_OUTBOUND_ONLY", { gateway: id, zone }),
      ]);
    }
    const nat = step("pass", [...evidence, createEvidence("NAT_ROUTE", { zone, gateway: id })]);
    // An outbound-only gateway that is not placed in a zone reaches the internet itself (an
    // implicit NAT gateway, an egress-only internet gateway); one placed in a zone uses that
    // zone's internet route.
    const home = this.placements(gateway)[0];
    if (how.implicit || home === undefined) return combineSteps([nat, throughGateway()]);
    if (depth > 0) {
      return step("fail", [
        ...evidence,
        createEvidence("NAT_WITHOUT_INTERNET", { gateway: id, zone: home }),
      ]);
    }
    const onward = this.internet(home, "outbound", peer, ports, depth + 1);
    if (onward.verdict === "fail") {
      return step("fail", [
        ...evidence,
        ...onward.evidence,
        createEvidence("NAT_WITHOUT_INTERNET", { gateway: id, zone: home }),
      ]);
    }
    return combineSteps([nat, onward, throughGateway()]);
  }
}
