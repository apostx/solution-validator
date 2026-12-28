import type { SolutionModel } from "../core/model";
import {
  allowsComponent,
  describeAllowed,
  findComponentReferences,
  propertiesValidationSchema,
} from "../core/property-schema";
import { issuesToFindings, validateSchema } from "../core/schema-issues";
import type { Component } from "../core/solution-schema";
import { PEER_KEYWORDS } from "../core/traits";
import { createFinding, type Finding } from "../messages/finding";
import { compareStrings } from "../util/compare";
import { isCidr } from "../util/ip";

/**
 * Checks what the solution schema alone cannot: packs, unique ids, known types, property values
 * against the types' property schemas, references, placement, and intents' actions and ports.
 */
export function checkModelValidity(model: SolutionModel): Finding[] {
  return [
    ...checkPacks(model),
    ...checkIds(model),
    ...checkComponents(model),
    ...checkNetworkReferences(model),
    ...checkEncryptionKeys(model),
    ...checkAuthenticators(model),
    ...checkReplicas(model),
    ...checkBackupCovers(model),
    ...checkIntents(model),
  ];
}

function checkPacks(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const pack of model.solution.packs) {
    if (seen.has(pack)) {
      findings.push(createFinding("SOLUTION_PACK_DUPLICATE", [], { pack }));
    } else if (!model.registry.getPack(pack)) {
      findings.push(createFinding("SOLUTION_PACK_UNKNOWN", [], { pack }));
    }
    seen.add(pack);
  }
  return findings;
}

function checkIds(model: SolutionModel): Finding[] {
  const counts = new Map<string, number>();
  for (const element of [...model.components, ...model.intents]) {
    counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([id]) => createFinding("ID_DUPLICATE", [id], { id }));
}

function checkComponents(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  model.components.forEach((component, index) => {
    const base = `/components/${index}`;
    const type = model.registry.getType(component.type);
    if (!type) {
      findings.push(
        createFinding("TYPE_UNKNOWN", [component.id], {
          component: component.id,
          type: component.type,
        }),
      );
    } else {
      if (!model.packs.includes(type.pack)) {
        findings.push(
          createFinding("TYPE_PACK_NOT_LISTED", [component.id], {
            component: component.id,
            type: type.id,
            pack: type.pack,
          }),
        );
      }
      const values = component.properties ?? {};
      const schema = propertiesValidationSchema(type.properties, type.required);
      for (const issue of validateSchema(schema, values)) {
        if (issue.kind === "unknown-field" && issue.path === "") {
          findings.push(
            createFinding("PROPERTY_UNKNOWN", [component.id], {
              component: component.id,
              property: issue.field,
              type: type.id,
            }),
          );
        } else {
          findings.push(...issuesToFindings([issue], [component.id], `${base}/properties`));
        }
      }
      for (const reference of findComponentReferences(type.properties, values)) {
        const named = model.getComponent(reference.id);
        const path = `${base}/properties${reference.path}`;
        if (!named) {
          findings.push(
            createFinding("REFERENCE_UNKNOWN", [component.id], { path, id: reference.id }),
          );
          continue;
        }
        // The pack limits the components the property may name, as for a DNS record's targets.
        const namedType = model.getType(named);
        if (reference.allowed && namedType && !allowsComponent(reference.allowed, namedType)) {
          findings.push(
            createFinding("NETWORK_REFERENCE_INVALID", [component.id], {
              path,
              expected: describeAllowed(reference.allowed),
              id: reference.id,
            }),
          );
        }
      }
    }

    (component.placement ?? []).forEach((zoneId, position) => {
      const zone = model.getComponent(zoneId);
      if (!zone) {
        findings.push(
          createFinding("REFERENCE_UNKNOWN", [component.id], {
            path: `${base}/placement/${position}`,
            id: zoneId,
          }),
        );
        return;
      }
      const zoneType = model.registry.getType(zone.type);
      if (zoneType && !zoneType.traits.zone) {
        findings.push(
          createFinding("PLACEMENT_NOT_ZONE", [component.id], {
            component: component.id,
            zone: zoneId,
          }),
        );
      }
    });
  });
  findings.push(...checkPlacementCycles(model));
  return findings;
}

function checkPlacementCycles(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  const reported = new Set<string>();
  const parents = (component: Component) =>
    (component.placement ?? []).filter((id) => model.getComponent(id) !== undefined);

  for (const start of model.components) {
    // Depth-first search for a path from `start` back to itself.
    const stack: { id: string; path: string[] }[] = [{ id: start.id, path: [start.id] }];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) break;
      const component = model.getComponent(current.id);
      if (!component) continue;
      for (const parent of parents(component)) {
        if (parent === start.id) {
          const cycle = [...current.path];
          const key = [...cycle].sort(compareStrings).join("\u0000");
          if (!reported.has(key)) {
            reported.add(key);
            findings.push(
              createFinding("PLACEMENT_CYCLE", [start.id], {
                component: start.id,
                chain: [...cycle, start.id].join(" > "),
              }),
            );
          }
        } else if (!visited.has(parent)) {
          visited.add(parent);
          stack.push({ id: parent, path: [...current.path, parent] });
        }
      }
    }
  }
  return findings;
}

function checkIntents(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  const usable = (pack: string | undefined) => pack !== undefined && model.packs.includes(pack);

  model.intents.forEach((intent, index) => {
    const base = `/intents/${index}`;
    for (const end of ["from", "to"] as const) {
      if (!model.getComponent(intent[end])) {
        findings.push(
          createFinding("REFERENCE_UNKNOWN", [intent.id], {
            path: `${base}/${end}`,
            id: intent[end],
          }),
        );
      }
    }
    if (intent.from === intent.to) {
      findings.push(
        createFinding("INTENT_SELF", [intent.id], { intent: intent.id, component: intent.from }),
      );
    }
    if (intent.action === undefined && intent.port === undefined) {
      findings.push(createFinding("INTENT_PURPOSE_MISSING", [intent.id], { intent: intent.id }));
    }
    if (intent.action !== undefined && !usable(model.registry.getAction(intent.action)?.pack)) {
      findings.push(
        createFinding("ACTION_UNKNOWN", [intent.id], { intent: intent.id, action: intent.action }),
      );
    }
    if (typeof intent.port === "string" && !usable(model.registry.getPort(intent.port)?.pack)) {
      findings.push(
        createFinding("PORT_UNKNOWN", [intent.id], { intent: intent.id, port: intent.port }),
      );
    }
  });
  return findings;
}

const RULE_PEERS: readonly string[] = PEER_KEYWORDS;

/**
 * Checks what network traits refer to: routers serve zones and route to gateways, gateways
 * connect zones, traffic filters attach to the kinds their `attachTo` allows, and rule peers are
 * keywords (`any`, `internet`, `network`, `connected`, `members`), address ranges or existing ids. Network links connect zones of at least two networks. Missing ids are reported by the property schemas.
 */
/**
 * A component's encryption key must be a key (the `key` trait) that controls some of the actions
 * on the data it encrypts, as a KMS key does: whoever uses the data needs a grant on the key for
 * the same action.
 */
function checkEncryptionKeys(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  model.components.forEach((component, index) => {
    const binding = model.getType(component)?.traits.encryption?.key;
    const id = binding ? component.properties?.[binding.property] : undefined;
    if (!binding || typeof id !== "string") return;
    // A missing id is reported by the property schemas.
    if (!model.getComponent(id)) return;
    if (qualifiesAsKey(model, component, id)) return;
    findings.push(
      createFinding("NETWORK_REFERENCE_INVALID", [component.id], {
        path: `/components/${index}/properties/${binding.property}`,
        expected: "a key that controls access to the same actions",
        id,
      }),
    );
  });
  return findings;
}

/**
 * Whether a component can be the customer-managed key of another: its type has the `key` trait
 * and, when the data controls access to actions, it controls some of them too, so that the
 * data's users need a grant on it. Data that does not control access, such as a database whose
 * clients sign in with credentials of its own, can use any key. A store or a function that
 * controls access to the same actions is not a key.
 */
export function qualifiesAsKey(model: SolutionModel, component: Component, id: string): boolean {
  const key = model.getComponent(id);
  if (!key || !model.getType(key)?.traits.key) return false;
  const actions = (levels: Record<string, string[]> | undefined) =>
    new Set(Object.values(levels ?? {}).flat());
  const dataActions = actions(model.getType(component)?.traits["access-controlled"]?.levels);
  if (dataActions.size === 0) return true;
  const keyActions = actions(model.getType(key)?.traits["access-controlled"]?.levels);
  return [...keyActions].some((action) => dataActions.has(action));
}

/** The component an endpoint's callers sign in with must be an authenticator. */
function checkAuthenticators(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  model.components.forEach((component, index) => {
    const binding = model.getType(component)?.traits.endpoint?.authentication;
    const id = binding ? component.properties?.[binding.property] : undefined;
    if (!binding || typeof id !== "string") return;
    const authenticator = model.getComponent(id);
    // A missing id is reported by the property schemas.
    if (!authenticator || model.getType(authenticator)?.traits.authenticator) return;
    findings.push(
      createFinding("NETWORK_REFERENCE_INVALID", [component.id], {
        path: `/components/${index}/properties/${binding.property}`,
        expected: "an authenticator",
        id,
      }),
    );
  });
  return findings;
}

/** A copy of a component, named by `replicas` or `replicaOf`, must be of the same type. */
function checkReplicas(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  model.components.forEach((component, index) => {
    const redundancy = model.getType(component)?.traits.redundancy;
    const named: { property: string; id: unknown; at: string }[] = [];
    if (redundancy?.replicas) {
      const property = redundancy.replicas.property;
      const value = component.properties?.[property];
      if (Array.isArray(value)) {
        value.forEach((id, position) => {
          named.push({ property, id, at: `/${position}` });
        });
      }
    }
    if (redundancy?.replicaOf) {
      const property = redundancy.replicaOf.property;
      named.push({ property, id: component.properties?.[property], at: "" });
    }
    for (const { property, id, at } of named) {
      if (typeof id !== "string") continue;
      const copy = model.getComponent(id);
      // A missing id is reported by the property schemas.
      if (!copy || (copy.type === component.type && copy.id !== component.id)) continue;
      findings.push(
        createFinding("NETWORK_REFERENCE_INVALID", [component.id], {
          path: `/components/${index}/properties/${property}${at}`,
          expected: `another component of type ${component.type}`,
          id,
        }),
      );
    }
  });
  return findings;
}

/** A backup plan covers components that can be backed up and are not backup plans themselves. */
function checkBackupCovers(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  model.components.forEach((component, index) => {
    const covers = model.getType(component)?.traits.backup?.covers;
    if (!covers) return;
    const value = component.properties?.[covers.property];
    if (!Array.isArray(value)) return;
    value.forEach((id, position) => {
      if (typeof id !== "string") return;
      const covered = model.getComponent(id);
      // A missing id is reported by the property schemas.
      if (!covered) return;
      const backup = model.getType(covered)?.traits.backup;
      if (backup && !backup.covers) return;
      findings.push(
        createFinding("NETWORK_REFERENCE_INVALID", [component.id], {
          path: `/components/${index}/properties/${covers.property}/${position}`,
          expected: "a component that can be backed up",
          id,
        }),
      );
    });
  });
  return findings;
}

function checkNetworkReferences(model: SolutionModel): Finding[] {
  const findings: Finding[] = [];
  const isZone = (id: string) => {
    const component = model.getComponent(id);
    return component !== undefined && model.getType(component)?.traits.zone !== undefined;
  };
  const isGateway = (id: string) => {
    const component = model.getComponent(id);
    const traits = component ? model.getType(component)?.traits : undefined;
    return traits?.gateway !== undefined || traits?.["network-link"] !== undefined;
  };
  const networkOf = (id: string) => {
    let current = id;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      const parent = model.getComponent(current)?.placement?.find(isZone);
      if (parent === undefined) return current;
      current = parent;
    }
    return current;
  };

  const isLink = (id: string) => {
    const component = model.getComponent(id);
    return (
      component !== undefined && model.getType(component)?.traits["network-link"] !== undefined
    );
  };
  /** The property values a binding names: one reference or an array of them. */
  const referencesOf = (component: Component, binding: { property: string } | undefined) => {
    const value = binding ? component.properties?.[binding.property] : undefined;
    return typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  };
  const hubOf = (id: string): string | undefined => {
    const component = model.getComponent(id);
    const link = component && model.getType(component)?.traits["network-link"];
    const hub = component && link ? referencesOf(component, link.hub)[0] : undefined;
    return typeof hub === "string" && hub !== id && isLink(hub) ? hub : undefined;
  };
  const ownNetworks = (component: Component): string[] => {
    const link = model.getType(component)?.traits["network-link"];
    const zones =
      link?.networks === undefined
        ? (component.placement ?? []).filter(isZone)
        : referencesOf(component, link.networks);
    return [
      ...new Set(
        zones.filter((id): id is string => typeof id === "string" && isZone(id)).map(networkOf),
      ),
    ];
  };
  // The networks links bring to each hub.
  const attached = new Map<string, Set<string>>();
  for (const component of model.components) {
    const hub = hubOf(component.id);
    if (hub === undefined || hubOf(hub) !== undefined) continue;
    const set = attached.get(hub) ?? new Set<string>();
    for (const network of ownNetworks(component)) set.add(network);
    attached.set(hub, set);
  }

  model.components.forEach((component, index) => {
    const type = model.getType(component);
    if (!type) return;
    const properties = component.properties ?? {};
    const base = `/components/${index}/properties`;
    const values = (binding: { property: string } | undefined) =>
      binding && Array.isArray(properties[binding.property])
        ? (properties[binding.property] as unknown[])
        : [];
    // A single reference, checked like an array's items but with its own path.
    const single = (
      binding: { property: string } | undefined,
      expected: string,
      valid: (id: string) => boolean,
    ) => {
      const value = binding ? properties[binding.property] : undefined;
      if (typeof value !== "string" || model.getComponent(value) === undefined) return;
      if (!valid(value)) invalid(`${base}/${binding?.property}`, expected, value);
    };
    const invalid = (path: string, expected: string, id: string) =>
      findings.push(
        createFinding("NETWORK_REFERENCE_INVALID", [component.id], { path, expected, id }),
      );
    const check = (
      binding: { property: string } | undefined,
      expected: string,
      valid: (id: string) => boolean,
      field?: string,
    ) => {
      values(binding).forEach((item, position) => {
        const value =
          field === undefined
            ? item
            : typeof item === "object" && item !== null
              ? (item as Record<string, unknown>)[field]
              : undefined;
        if (typeof value !== "string" || model.getComponent(value) === undefined) return;
        if (!valid(value)) {
          const path = `${base}/${binding?.property}/${position}${field ? `/${field}` : ""}`;
          invalid(path, expected, value);
        }
      });
    };

    const { router, gateway } = type.traits;
    const filter = type.traits["traffic-filter"];
    if (router) {
      check(router.zones, "a zone", isZone);
      check(router.routes, "a gateway or a network link", isGateway, "gateway");
      check(router.propagates, "a network link", isLink);
      values(router.routes).forEach((route, position) => {
        const destination =
          typeof route === "object" && route !== null
            ? (route as Record<string, unknown>).destination
            : undefined;
        // Address ranges, valid or not, are the address plan's concern.
        if (
          typeof destination !== "string" ||
          destination === "internet" ||
          isCidr(destination) ||
          /^[0-9.]+\/[0-9]+$/.test(destination)
        ) {
          return;
        }
        if (model.getComponent(destination) === undefined) {
          findings.push(
            createFinding("REFERENCE_UNKNOWN", [component.id], {
              path: `${base}/${router.routes?.property}/${position}/destination`,
              id: destination,
            }),
          );
        }
      });
    }
    if (gateway) check(gateway.connects, "a zone", isZone);
    const link = type.traits["network-link"];
    if (link) {
      check(link.networks, "a zone", isZone);
      single(link.networks, "a zone", isZone);
      single(
        link.hub,
        "a network link without a hub of its own",
        (id) => id !== component.id && isLink(id) && hubOf(id) === undefined,
      );
      const own = ownNetworks(component);
      const endValid = (id: string) => {
        const end = model.getComponent(id);
        const endType = end && model.getType(end);
        if (!end || !endType) return false;
        const zones = [
          ...(end.placement ?? []),
          ...referencesOf(end, endType.traits.gateway?.connects),
        ].filter((zone): zone is string => typeof zone === "string" && isZone(zone));
        const linked = new Set([...own, ...(attached.get(component.id) ?? [])]);
        const hub = hubOf(component.id);
        if (hub !== undefined) {
          const hubComponent = model.getComponent(hub);
          if (hubComponent) for (const network of ownNetworks(hubComponent)) linked.add(network);
        }
        return zones.some((zone) => linked.has(networkOf(zone)));
      };
      check(link.ends, "a component in one of the link's networks", endValid);
      single(link.ends, "a component in one of the link's networks", endValid);
      // A link attached to a hub, or a hub others attach to, needs one network of its own.
      const needed =
        hubOf(component.id) !== undefined || (attached.get(component.id)?.size ?? 0) > 0 ? 1 : 2;
      const networks = own;
      if (networks.length < needed) {
        findings.push(
          createFinding("LINK_NETWORKS_INVALID", [component.id], {
            link: component.id,
            networks: networks.length > 0 ? networks.join(", ") : "none",
          }),
        );
      }
    }
    const privateEndpoint = type.traits["private-endpoint"];
    if (privateEndpoint) {
      // A private endpoint stands in for services outside every network.
      const isService = (id: string) => {
        const service = model.getComponent(id);
        return (
          service !== undefined &&
          model.getType(service)?.traits.endpoint !== undefined &&
          !isZone(id)
        );
      };
      check(privateEndpoint.services, "a component with an endpoint", isService);
      single(privateEndpoint.services, "a component with an endpoint", isService);
    }
    if (filter) {
      const components = filter.attachTo.includes("component");
      // With `zoneMembers`, a zone in the targets stands for every component placed in it.
      const zones = filter.attachTo.includes("zone") || (components && filter.zoneMembers === true);
      const expected =
        zones && components
          ? "a component or a zone"
          : zones
            ? "a zone"
            : "a component that is not a zone";
      check(filter.targets, expected, (id) => (isZone(id) ? zones : components));
      values(filter.rules).forEach((rule, position) => {
        const peer =
          typeof rule === "object" && rule !== null
            ? (rule as Record<string, unknown>).peer
            : undefined;
        if (typeof peer !== "string" || RULE_PEERS.includes(peer) || isCidr(peer)) return;
        if (model.getComponent(peer) === undefined) {
          findings.push(
            createFinding("REFERENCE_UNKNOWN", [component.id], {
              path: `${base}/${filter.rules?.property}/${position}/peer`,
              id: peer,
            }),
          );
        }
      });
    }
  });
  return findings;
}
