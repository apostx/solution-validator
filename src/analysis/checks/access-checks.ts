import type { SolutionModel } from "../../core/model";
import { allowedInField, allowsComponent } from "../../core/property-schema";
import type { ComponentType } from "../../core/registry";
import type { Component } from "../../core/solution-schema";
import { VISIBILITIES } from "../../core/traits";
import {
  invalidValue,
  type MissingProperty,
  type ParameterResolver,
  stringFieldItems,
} from "../parameters";
import { type CheckResult, combineVerdicts, createEvidence, type Evidence } from "../verdict";
import type { ResolvedIntent } from "./intent-context";
import {
  anySteps,
  combineSteps,
  Network,
  type Party,
  type PortSpec,
  type Step,
  step,
  type TrafficRoute,
} from "./network";
import { samePort } from "./ports";

/** A check's result, with what the access analysis needs to report findings. */
export interface CheckOutcome {
  result: CheckResult;
  /** Unset properties that made the check undecidable. */
  missing: MissingProperty[];
  /** A traffic filter limits ports, and the intent's port is not known. */
  portUnknown?: boolean;
  /** An address range could not be matched with the known addresses. */
  addressUnknown?: boolean;
  /** The check needed an action, and the intent states none. */
  actionMissing?: boolean;
  /** For connectivity that does not fail: whether the traffic avoids the internet. */
  route?: TrafficRoute;
}

export interface AccessContext {
  model: SolutionModel;
  resolver: ParameterResolver;
  /** `detailed` also uses address spaces, address ranges and port ranges. Default: logical. */
  level?: "logical" | "detailed";
}

type Targets =
  | {
      known: true;
      /** The components the routes lead to. */
      targets: string[];
      /** Route targets of a kind the forwarder cannot route to, which count as no route. */
      excluded: string[];
      evidence: Evidence[];
    }
  | Unknown;
type Unknown = { known: false; evidence: Evidence[]; missing: MissingProperty[] };

function unknown(value: { evidence: Evidence[]; missing?: MissingProperty }): Unknown {
  return { known: false, evidence: value.evidence, missing: value.missing ? [value.missing] : [] };
}

/**
 * The components a forwarder's routes lead to, or why they are unknown. A route to a component
 * that the pack does not allow as a target (`x-component-types`) leads nowhere.
 */
export function routeTargets(
  context: AccessContext,
  component: Component,
  type: ComponentType,
): Targets | undefined {
  const forwarder = type.traits.forwarder;
  if (!forwarder) return undefined;
  const routes = context.resolver.resolve(component, type, forwarder.routes);
  if (!routes.known) return unknown(routes);
  const field = forwarder.targetField ?? "target";
  const items = stringFieldItems(routes.value, field);
  if (!items) return unknown(invalidValue(component, forwarder.routes));
  const targets: string[] = [];
  const excluded: string[] = [];
  for (const { field: id } of items) {
    (routeAllowed(context.model, type, id) ? targets : excluded).push(id);
  }
  return { known: true, targets, excluded, evidence: routes.evidence };
}

/** Whether a forwarder's pack allows a component as the target of its routes. */
export function routeAllowed(model: SolutionModel, type: ComponentType, id: string): boolean {
  const forwarder = type.traits.forwarder;
  if (!forwarder || !("property" in forwarder.routes)) return true;
  const allowed = allowedInField(
    type.properties,
    forwarder.routes.property,
    forwarder.targetField ?? "target",
  );
  const target = model.getComponent(id);
  const targetType = target ? model.getType(target) : undefined;
  // A missing component is reported by the property schemas.
  return !targetType || allowsComponent(allowed, targetType);
}

/** Check 2, forwarding: if the source is a forwarder, its routes must lead to the target. */
export function checkForwarding(
  context: AccessContext,
  { intent, from, fromType, to }: ResolvedIntent,
): CheckOutcome | undefined {
  // An action whose data flows back to the source, such as receiving from a stream, is not a
  // forward: a forwarder may receive from a source it does not route to.
  const action =
    intent.action === undefined ? undefined : context.model.registry.getAction(intent.action);
  if (action?.flow === "reverse") return undefined;
  const routes = routeTargets(context, from, fromType);
  if (!routes) return undefined;
  if (!routes.known) {
    return outcome("forwarding", "undecidable", routes.evidence, routes.missing);
  }
  const found = routes.targets.includes(to.id);
  const ids = { from: from.id, to: to.id };
  return outcome("forwarding", found ? "pass" : "fail", [
    ...routes.evidence,
    found
      ? createEvidence("ROUTE_FOUND", ids)
      : routes.excluded.includes(to.id)
        ? createEvidence("ROUTE_TARGET_NOT_ALLOWED", { forwarder: from.id, target: to.id })
        : createEvidence("ROUTE_MISSING", ids),
  ]);
}

/**
 * Check 3, connectivity: the target's endpoint must be reachable from the source.
 *
 * - Outside every zone, a public endpoint is reachable from anywhere and a private one is not.
 * - Inside the same network (zones with the same outermost zone), public and private endpoints
 *   are reachable, subject to the traffic filters on the way.
 * - Between networks, or between a network and the outside, traffic needs a route to the
 *   internet through a gateway (inbound: one that allows both directions), a public endpoint,
 *   and the traffic filters' permission on both sides.
 * - A component without an endpoint is reached only through a forwarder that routes to it.
 *
 * Groups stand for their members, and a component placed in several zones must be reachable in
 * each: every combination must pass. The intent's port must be one the endpoint listens on.
 */
export function checkConnectivity(
  context: AccessContext,
  resolved: ResolvedIntent,
): CheckOutcome | undefined {
  const { intent, from, fromType, to, toType } = resolved;
  const endpoint = toType.traits.endpoint;
  if (!endpoint) return undefined;
  const visibility = context.resolver.resolve(to, toType, endpoint.visibility);
  if (!visibility.known) {
    return outcome("connectivity", "undecidable", visibility.evidence, unknown(visibility).missing);
  }
  if (!VISIBILITIES.includes(visibility.value as never)) {
    const invalid = invalidValue(to, endpoint.visibility);
    return outcome("connectivity", "undecidable", [...visibility.evidence, ...invalid.evidence]);
  }
  const evidence = [...visibility.evidence];
  const ids = { from: from.id, to: to.id };

  let reach: Step;
  if (visibility.value === "none") {
    const routes = routeTargets(context, from, fromType);
    if (routes && !routes.known) {
      return outcome(
        "connectivity",
        "undecidable",
        [...evidence, ...routes.evidence],
        routes.missing,
      );
    }
    if (!routes?.targets.includes(to.id)) {
      evidence.push(createEvidence("ENDPOINT_NONE", ids));
      return outcome("connectivity", "fail", evidence);
    }
    // The provider hands the traffic to a component that has no endpoint of its own.
    reach = {
      ...step("pass", [...routes.evidence, createEvidence("ENDPOINT_FORWARDED", ids)]),
      route: "private",
    };
  } else {
    const network = new Network(context);
    const sources = network.members(from);
    const targets = network.members(to);
    const parts: Step[] = [];
    for (const side of [sources, targets]) if (!side.known) parts.push(side.step);
    if (sources.known && targets.known) {
      const targetParties =
        endpoint.via === "provider"
          ? targets.value.map((party) => ({ ...party, position: undefined, viaProvider: true }))
          : targets.value;
      const ports = portSpec(intent.port, endpoint.ports);
      for (const source of dedupe(sources.value)) {
        for (const target of dedupe(targetParties)) {
          parts.push(byFamily(network, source, target, visibility.value as string, ports));
        }
      }
      parts.unshift(step("pass", [...sources.evidence, ...targets.evidence]));
    }
    reach = combineSteps(parts);
  }

  const all = [...evidence, ...reach.evidence];
  const port = intent.port;
  if (reach.verdict !== "fail" && port !== undefined && endpoint.ports !== undefined) {
    const open = endpoint.ports.some((id) => samePort(context.model, id, port));
    all.push(
      open
        ? createEvidence("PORT_OPEN", { to: to.id, port })
        : createEvidence("PORT_CLOSED", { to: to.id, port, ports: endpoint.ports.join(", ") }),
    );
    if (!open) return outcome("connectivity", "fail", all);
  }
  return {
    ...outcome("connectivity", reach.verdict, all, reach.missing),
    ...(reach.portUnknown && reach.verdict === "undecidable" ? { portUnknown: true } : {}),
    ...(reach.addressUnknown && reach.verdict === "undecidable" ? { addressUnknown: true } : {}),
    ...(reach.route !== undefined && reach.verdict !== "fail" ? { route: reach.route } : {}),
  };
}

function portSpec(
  port: string | number | undefined,
  endpointPorts: readonly string[] | undefined,
): PortSpec {
  if (port !== undefined) return { kind: "ports", ports: [port] };
  if (endpointPorts !== undefined) return { kind: "ports", ports: [...endpointPorts] };
  return { kind: "unknown" };
}

function dedupe(parties: readonly Party[]): Party[] {
  const seen = new Set<string>();
  return parties.filter((party) => {
    const key = `${party.component?.id ?? ""}\u0000${party.position ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Traffic may use any address family both parties have (IPv6 only at the detailed level);
 * one family that works is enough, as clients fall back to the other.
 */
function byFamily(
  network: Network,
  source: Party,
  target: Party,
  visibility: string,
  ports: PortSpec,
): Step {
  const theirs = network.familiesOf(target);
  // Between two parties outside every zone, nothing in the model depends on the family.
  const outside = source.position === undefined && target.position === undefined;
  const families = outside
    ? [4 as const]
    : network.familiesOf(source).filter((family) => theirs.includes(family));
  if (families.length <= 1) {
    return path(network.withFamily(families[0] ?? 4), source, target, visibility, ports);
  }
  return anySteps(
    families.map((family) => {
      const result = path(network.withFamily(family), source, target, visibility, ports);
      return {
        ...result,
        evidence: [
          createEvidence("ADDRESS_FAMILY", { family: `IPv${family}` }),
          ...result.evidence,
        ],
      };
    }),
  );
}

/** Whether traffic gets from one party to the other, through routes, gateways and filters. */
function path(
  network: Network,
  source: Party,
  target: Party,
  visibility: string,
  ports: PortSpec,
): Step {
  const from = source.component?.id ?? "the internet";
  const to = target.component?.id ?? "the internet";
  const sourceNetwork = network.root(source.position);
  const targetNetwork = network.root(target.position);
  const steps: Step[] = [];
  // A service whose name resolves to a private endpoint in the source's network is reached
  // there, whatever other way out the network has.
  const endpoints = network.privateEndpoints(source, target);
  if (endpoints && !endpoints.known) return endpoints.step;
  if (endpoints && endpoints.value.used.length > 0) {
    const through = network.throughPrivateEndpoints(source, target, endpoints.value.used, ports);
    return {
      ...combineSteps([
        { ...through, evidence: [...endpoints.evidence, ...through.evidence] },
        network.filtersOnSide(target, source, "inbound", ports),
      ]),
      route: "private",
    };
  }
  // Endpoints whose names do not resolve inside the network are not used.
  const notes = (endpoints?.value.ignored ?? []).map((endpoint) =>
    createEvidence("PRIVATE_ENDPOINT_NOT_RESOLVED", { endpoint: endpoint.id, service: to }),
  );
  if (notes.length > 0) steps.push(step("pass", notes));
  let route: TrafficRoute;
  if (sourceNetwork !== undefined && sourceNetwork === targetNetwork) {
    steps.push(
      step("pass", [createEvidence("SAME_NETWORK", { from, to, network: sourceNetwork })]),
    );
    route = "private";
  } else {
    // Two networks a link connects exchange traffic over it, privately unless it is a VPN.
    let linked: Step | undefined;
    if (
      sourceNetwork !== undefined &&
      targetNetwork !== undefined &&
      source.position !== undefined &&
      target.position !== undefined
    ) {
      const links = network.linksBetween(sourceNetwork, targetNetwork);
      if (!links.known) return links.step;
      const from = { ...source, position: source.position };
      const into = { ...target, position: target.position };
      if (links.value.length > 0) {
        linked = anySteps(links.value.map((link) => network.overLink(link, from, into, ports)));
        linked = { ...linked, evidence: [...links.evidence, ...linked.evidence] };
      }
    }
    // Links do not carry traffic from one link to another.
    const notTransitive = (): Evidence[] =>
      sourceNetwork === undefined || targetNetwork === undefined || linked
        ? []
        : network.linkedThrough(sourceNetwork, targetNetwork).map((through) =>
            createEvidence("LINK_NOT_TRANSITIVE", {
              from: sourceNetwork,
              to: targetNetwork,
              through,
            }),
          );
    if (visibility === "private") {
      if (!linked) {
        return step("fail", [
          ...notes,
          ...notTransitive(),
          target.position === undefined
            ? createEvidence("SERVICE_PRIVATE", { from, to })
            : createEvidence("ENDPOINT_PRIVATE", { from, to }),
        ]);
      }
      steps.push(linked);
      route = linked.route ?? "private";
    } else {
      const outside: Step[] = [];
      const outbound =
        source.position !== undefined
          ? network.internet(source.position, "outbound", target, ports, 0, source)
          : undefined;
      if (outbound) outside.push(outbound);
      if (target.position !== undefined) {
        outside.push(network.internet(target.position, "inbound", source, ports, 0, target));
      } else {
        outside.push(step("pass", [createEvidence("ENDPOINT_PUBLIC", { from, to })]));
      }
      // Only a private route to a provider service keeps traffic between networks, or to a
      // public endpoint outside every network, off the internet.
      const viaInternet: Step = {
        ...combineSteps(outside),
        route:
          outbound?.route === "private" && target.position === undefined ? "private" : "internet",
      };
      // A public endpoint in a linked network may be reached over the link or the internet.
      const reach = linked ? anySteps([linked, viaInternet]) : viaInternet;
      steps.push(
        reach.verdict === "fail"
          ? { ...reach, evidence: [...notTransitive(), ...reach.evidence] }
          : reach,
      );
      route = reach.route ?? "internet";
    }
  }
  steps.push(network.filtersOnSide(source, target, "outbound", ports));
  steps.push(network.filtersOnSide(target, source, "inbound", ports));
  return { ...combineSteps(steps), route };
}

/**
 * Check 4, authorization: if the target controls access, the source needs a grant that allows
 * the action, a route that authorizes it, or the target must allow the action publicly.
 */
export function checkAuthorization(
  context: AccessContext,
  { intent, from, fromType, to, toType }: ResolvedIntent,
): CheckOutcome | undefined {
  const controlled = toType.traits["access-controlled"];
  if (!controlled) return undefined;
  const action = intent.action;
  if (action === undefined) {
    return {
      ...outcome("authorization", "undecidable", [
        createEvidence("ACTION_REQUIRED", { to: to.id }),
      ]),
      actionMissing: true,
    };
  }

  // Every way to be allowed is checked: pass if one allows, undecidable if one is unknown.
  const paths: {
    verdict: "pass" | "fail" | "undecidable";
    evidence: Evidence[];
    missing: MissingProperty[];
    /** How a passing path allows the action: a route, a grant or public access. */
    kind?: "route" | "grant" | "public";
  }[] = [];
  let grantItems: ReturnType<typeof stringFieldItems> | undefined;
  const accessField = fromType.traits.principal?.accessField ?? "access";

  const routes = fromType.traits.forwarder?.authorizes
    ? routeTargets(context, from, fromType)
    : undefined;
  if (routes && !routes.known) {
    paths.push({ verdict: "undecidable", evidence: routes.evidence, missing: routes.missing });
  } else if (routes?.targets.includes(to.id)) {
    paths.push({
      kind: "route",
      verdict: "pass",
      evidence: [
        ...routes.evidence,
        createEvidence("FORWARDER_AUTHORIZED", { from: from.id, to: to.id }),
      ],
      missing: [],
    });
  } else if (routes) {
    // The forwarder could be authorized by a route, but none of its routes leads here.
    paths.push({
      verdict: "fail",
      evidence: [
        ...routes.evidence,
        createEvidence("FORWARDER_NOT_AUTHORIZED", { from: from.id, to: to.id }),
      ],
      missing: [],
    });
  }

  const principal = fromType.traits.principal;
  if (principal) {
    const grants = context.resolver.resolve(from, fromType, principal.grants);
    const items = grants.known
      ? stringFieldItems(grants.value, principal.resourceField ?? "resource")
      : undefined;
    grantItems = items;
    if (!grants.known) {
      paths.push({
        verdict: "undecidable",
        evidence: grants.evidence,
        missing: unknown(grants).missing,
      });
    } else if (!items) {
      paths.push({
        verdict: "undecidable",
        evidence: invalidValue(from, principal.grants).evidence,
        missing: [],
      });
    } else {
      const grant = items.find(({ item, field }) => {
        const access = item[accessField];
        return (
          field === to.id &&
          typeof access === "string" &&
          (controlled.levels[access] ?? []).includes(action)
        );
      });
      paths.push(
        grant
          ? {
              kind: "grant",
              verdict: "pass",
              evidence: [
                ...grants.evidence,
                createEvidence("GRANT_FOUND", {
                  from: from.id,
                  to: to.id,
                  access: String(grant.item[accessField]),
                  action,
                }),
              ],
              missing: [],
            }
          : {
              verdict: "fail",
              evidence: [
                ...grants.evidence,
                createEvidence("GRANT_MISSING", { from: from.id, to: to.id, action }),
              ],
              missing: [],
            },
      );
    }
  } else {
    paths.push({
      verdict: "fail",
      evidence: [createEvidence("NOT_PRINCIPAL", { from: from.id })],
      missing: [],
    });
  }

  if (controlled.public !== undefined) {
    const open = context.resolver.resolve(to, toType, controlled.public);
    if (!open.known) {
      paths.push({
        verdict: "undecidable",
        evidence: open.evidence,
        missing: unknown(open).missing,
      });
    } else {
      const allowed = open.value === true && (controlled.publicActions ?? []).includes(action);
      paths.push({
        ...(allowed ? { kind: "public" as const } : {}),
        verdict: allowed ? "pass" : "fail",
        evidence: [
          ...open.evidence,
          createEvidence(allowed ? "PUBLIC_ALLOWED" : "PUBLIC_DENIED", { to: to.id, action }),
        ],
        missing: [],
      });
    }
  }

  // A customer-managed encryption key must allow the action too: through the principal's grant
  // on the key, or through the forwarder's route, which stands for its role. Anonymous callers
  // cannot use a key, so public access does not reach data encrypted with one.
  const key = encryptionKey(context, to, toType, action);
  if (key) {
    for (const path of paths) {
      if (path.verdict !== "pass") continue;
      if (path.kind === "route") {
        path.evidence.push(createEvidence("KEY_COVERED_BY_ROUTE", { from: from.id, key: key.id }));
      } else if (path.kind === "public") {
        path.verdict = "fail";
        path.evidence.push(createEvidence("KEY_NOT_PUBLIC", { to: to.id, key: key.id }));
      } else if (path.kind === "grant") {
        const keyGrant = grantItems?.find(({ item, field }) => {
          const access = item[accessField];
          return (
            field === key.id &&
            typeof access === "string" &&
            (key.levels[access] ?? []).includes(action)
          );
        });
        if (keyGrant) {
          path.evidence.push(
            createEvidence("KEY_GRANT_FOUND", {
              from: from.id,
              key: key.id,
              access: String(keyGrant.item[accessField]),
              action,
            }),
          );
        } else {
          path.verdict = "fail";
          path.evidence.push(
            createEvidence("KEY_GRANT_MISSING", { from: from.id, key: key.id, action }),
          );
        }
      }
    }
  }

  const passing = paths.find((path) => path.verdict === "pass");
  if (passing) return outcome("authorization", "pass", passing.evidence);
  const evidence = paths.flatMap((path) => path.evidence);
  const missing = paths.flatMap((path) => path.missing);
  const verdict = paths.some((path) => path.verdict === "undecidable") ? "undecidable" : "fail";
  return outcome("authorization", verdict, evidence, missing);
}

/** The id of the authenticator a component's callers must sign in with, if any. */
export function authenticatorOf(component: Component, type: ComponentType): string | undefined {
  const binding = type.traits.endpoint?.authentication;
  const id = binding ? component.properties?.[binding.property] : undefined;
  return typeof id === "string" ? id : undefined;
}

/**
 * The customer-managed key that encrypts a component, when its type has the `encryption` trait,
 * the component names a key, the key controls the action and the callers use it (not the
 * service itself). A component without a key uses a provider-managed one, which needs no
 * permission of its own.
 */
/**
 * The customer-managed key a caller needs a grant on to perform the action on the component,
 * if any.
 */
export function encryptionKey(
  context: AccessContext,
  component: Component,
  type: ComponentType,
  action: string,
): { id: string; levels: Record<string, string[]> } | undefined {
  const binding = type.traits.encryption?.key;
  // A service that uses the key with its own identity needs no grant from its callers.
  if (!binding || type.traits.encryption?.keyUsedBy === "service") return undefined;
  const id = component.properties?.[binding.property];
  if (typeof id !== "string") return undefined;
  const key = context.model.getComponent(id);
  const keyType = key ? context.model.getType(key) : undefined;
  const levels = keyType?.traits.key ? keyType.traits["access-controlled"]?.levels : undefined;
  if (!levels || !Object.values(levels).some((actions) => actions.includes(action))) {
    return undefined;
  }
  return { id, levels };
}

function outcome(
  check: CheckResult["check"],
  verdict: CheckResult["verdict"],
  evidence: Evidence[],
  missing: MissingProperty[] = [],
): CheckOutcome {
  return { result: { check, verdict: combineVerdicts([verdict]), evidence }, missing };
}

/** Whether an anonymous caller from outside the solution can reach and use a component. */
export interface ExposureFact {
  component: string;
  exposure: "exposed" | "not-exposed" | "undecidable";
  /** Actions anonymous callers may perform, when access control limits them. */
  actions?: string[];
  /** Ports open to anonymous callers, when the component is inside a network. */
  ports?: string[];
  evidence: Evidence[];
}

/**
 * Decides whether a component is directly accessible from the internet: its endpoint is public
 * and reachable from outside (through a gateway and the traffic filters, when it is inside a
 * network), and it either does not control access or allows public access. External
 * components, which stand for the outside parties themselves, are not reported.
 */
/**
 * The ports a component's endpoint may be reached on: the ports it lists, or every port of the
 * model's packs when it lists none.
 */
export function endpointPorts(context: AccessContext, type: ComponentType): string[] {
  return (
    type.traits.endpoint?.ports ??
    context.model.packs.flatMap((pack) =>
      context.model.registry.ports.filter((port) => port.pack === pack).map((port) => port.id),
    )
  );
}

export function exposureOf(
  context: AccessContext,
  component: Component,
  type: ComponentType,
): ExposureFact | undefined {
  const endpoint = type.traits.endpoint;
  if (!endpoint || type.category === "external") return undefined;
  const fact = (
    exposure: ExposureFact["exposure"],
    evidence: Evidence[],
    extra: { actions?: string[]; ports?: string[] } = {},
  ): ExposureFact => ({ component: component.id, exposure, ...extra, evidence });
  const visibility = context.resolver.resolve(component, type, endpoint.visibility);
  if (!visibility.known) return fact("undecidable", visibility.evidence);
  if (!VISIBILITIES.includes(visibility.value as never)) {
    return fact("undecidable", [
      ...visibility.evidence,
      ...invalidValue(component, endpoint.visibility).evidence,
    ]);
  }
  const evidence = [...visibility.evidence];
  if (visibility.value !== "public") {
    evidence.push(createEvidence("ENDPOINT_NOT_PUBLIC", { component: component.id }));
    return fact("not-exposed", evidence);
  }
  evidence.push(createEvidence("ENDPOINT_PUBLIC", { from: "the internet", to: component.id }));

  // Inside a network, the outside must get in on at least one port, in every placement.
  const network = new Network(context);
  const placed = network.positions(component);
  if (endpoint.via !== "provider" && !placed.known) {
    return fact("undecidable", [...evidence, ...placed.step.evidence]);
  }
  const positions = endpoint.via === "provider" || !placed.known ? [undefined] : placed.value;
  const extra: { ports?: string[] } = {};
  if (positions.some((position) => position !== undefined)) {
    const outsider: Party = { ids: [], position: undefined };
    const candidates = endpointPorts(context, type);
    const open: string[] = [];
    let undecidable: Step | undefined;
    let closed: Step | undefined;
    for (const port of candidates) {
      const ports: PortSpec = { kind: "ports", ports: [port] };
      const steps = positions.map((position) => {
        const party: Party = { component, ids: [component.id], position };
        if (position === undefined) return step("pass", []);
        return anySteps(
          network.familiesOf(party).map((family) => {
            const view = network.withFamily(family);
            return combineSteps([
              view.internet(position, "inbound", outsider, ports, 0, party),
              view.filtersOnSide(party, outsider, "inbound", ports),
            ]);
          }),
        );
      });
      const result = combineSteps(steps);
      if (result.verdict === "pass") {
        open.push(port);
        evidence.push(...result.evidence);
      } else if (result.verdict === "undecidable") {
        undecidable ??= result;
      } else {
        closed ??= result;
      }
    }
    if (open.length === 0) {
      if (undecidable) return fact("undecidable", [...evidence, ...undecidable.evidence]);
      evidence.push(...(closed?.evidence ?? []));
      evidence.push(createEvidence("NOT_REACHABLE_FROM_INTERNET", { component: component.id }));
      return fact("not-exposed", evidence);
    }
    extra.ports = open;
  }

  // Callers that must sign in are not anonymous.
  const by = authenticatorOf(component, type);
  if (by !== undefined) {
    evidence.push(createEvidence("AUTHENTICATION_REQUIRED", { component: component.id, by }));
    return fact("not-exposed", evidence);
  }
  const controlled = type.traits["access-controlled"];
  if (!controlled) {
    evidence.push(createEvidence("ANONYMOUS_ALLOWED", { component: component.id }));
    return fact("exposed", evidence, extra);
  }
  const actions = controlled.publicActions ?? [];
  if (controlled.public === undefined || actions.length === 0) {
    evidence.push(createEvidence("PUBLIC_ACCESS_OFF", { component: component.id }));
    return fact("not-exposed", evidence);
  }
  const allowed = context.resolver.resolve(component, type, controlled.public);
  if (!allowed.known) return fact("undecidable", [...evidence, ...allowed.evidence]);
  evidence.push(...allowed.evidence);
  if (allowed.value !== true) {
    evidence.push(createEvidence("PUBLIC_ACCESS_OFF", { component: component.id }));
    return fact("not-exposed", evidence);
  }
  // Actions that need a customer-managed key are not open to anonymous callers.
  const open = actions.filter((action) => !encryptionKey(context, component, type, action));
  if (open.length === 0) {
    const key = encryptionKey(context, component, type, actions[0] as string);
    evidence.push(
      createEvidence("KEY_NOT_PUBLIC", { to: component.id, key: key?.id ?? "its key" }),
    );
    return fact("not-exposed", evidence);
  }
  evidence.push(
    createEvidence("PUBLIC_ACCESS_ON", { component: component.id, actions: open.join(", ") }),
  );
  return fact("exposed", evidence, { ...extra, actions: [...open] });
}
