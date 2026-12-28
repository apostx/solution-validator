/** How serious a finding is. */
export type Severity = "error" | "warning" | "info";

/** Where a finding code comes from. */
export type FindingSource =
  | "schema"
  | "registry"
  | "model-validity"
  | "connection-validity"
  | "access"
  | "address-plan"
  | "availability"
  | "requirements"
  | "terraform";

export interface FindingCodeDefinition {
  /** Severity of every finding with this code. */
  readonly severity: Severity;
  /** Which part of the library reports it. */
  readonly source: FindingSource;
  /** English message template. `{name}` is replaced by the parameter `name`. */
  readonly template: string;
  /** One-sentence explanation for the documentation. */
  readonly description: string;
}

/**
 * Every finding code with its severity and English message template. Codes are stable: a code
 * is never reused for a different meaning. `docs/finding-codes.md` is generated from this list.
 */
export const FINDING_CODES = {
  // Schema validation (parseSolution, createRegistry and component properties)
  JSON_INVALID: {
    severity: "error",
    source: "schema",
    template: "The input is not valid JSON.",
    description: "Text passed to the parser could not be read as JSON.",
  },
  SCHEMA_REQUIRED: {
    severity: "error",
    source: "schema",
    template: "{path} is missing the required field {field}.",
    description: "A required field is missing.",
  },
  SCHEMA_UNKNOWN_FIELD: {
    severity: "error",
    source: "schema",
    template: "{path} has an unknown field {field}.",
    description: "A field is not defined by the schema.",
  },
  SCHEMA_TYPE: {
    severity: "error",
    source: "schema",
    template: "{path} must be of type {expected}.",
    description: "A value has the wrong JSON type.",
  },
  SCHEMA_ENUM: {
    severity: "error",
    source: "schema",
    template: "{path} must be one of: {allowed}.",
    description: "A value is not one of the allowed values.",
  },
  SCHEMA_FORM: {
    severity: "error",
    source: "schema",
    template: "{path} does not match any of the allowed forms.",
    description: "A value matches none of the alternatives the schema allows.",
  },
  SCHEMA_CONSTRAINT: {
    severity: "error",
    source: "schema",
    template: "{path} does not satisfy the constraint {constraint} {limit}.",
    description: "A value violates a constraint such as a pattern, a length or a range.",
  },

  // Registry (createRegistry)
  PACK_DUPLICATE: {
    severity: "error",
    source: "registry",
    template: "Pack {pack} is loaded more than once.",
    description: "Two loaded packs have the same id.",
  },
  PACK_VOCABULARY_UNSUPPORTED: {
    severity: "error",
    source: "registry",
    template:
      "Pack {pack} needs trait vocabulary version {required}, but this library provides version {provided}.",
    description: "A pack needs a newer trait vocabulary than this library version implements.",
  },
  PACK_REQUIREMENT_MISSING: {
    severity: "error",
    source: "registry",
    template: "Pack {pack} requires pack {required}, which is not loaded.",
    description: "A pack depends on a pack that was not passed to the registry.",
  },
  PACK_REQUIREMENT_VERSION: {
    severity: "error",
    source: "registry",
    template: "Pack {pack} requires {required} {range}, but version {version} is loaded.",
    description: "A required pack is loaded in a version outside the requested range.",
  },
  PACK_NAMESPACE: {
    severity: "error",
    source: "registry",
    template: "The {kind} {id} in pack {pack} must start with {prefix}.",
    description: "A pack defines an id outside its own namespace.",
  },
  PACK_DEFINITION_DUPLICATE: {
    severity: "error",
    source: "registry",
    template: "The {kind} {id} is defined more than once.",
    description: "The same id is defined twice, in one pack or across packs.",
  },
  PACK_REFERENCE_UNKNOWN: {
    severity: "error",
    source: "registry",
    template: "{path} in pack {pack} refers to an unknown {kind} {id}.",
    description:
      "A pack refers to a type, category, action, port, trait or property that is not defined in the pack or in the packs it requires.",
  },
  PACK_BINDING_MISMATCH: {
    severity: "error",
    source: "registry",
    template:
      "{path} in pack {pack} binds the trait parameter {trait}.{parameter} to property {property}, which must be {expected}.",
    description: "A trait parameter is bound to a property whose schema does not fit it.",
  },
  PACK_PROPERTY_DEFAULT_INVALID: {
    severity: "error",
    source: "registry",
    template: "The default of property {property} of type {type} does not match its schema.",
    description: "A documented default value is not valid for its own property schema.",
  },

  // Analysis: model-validity
  SOLUTION_PACK_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "The solution needs pack {pack}, which is not loaded.",
    description: "The solution lists a pack that the registry does not contain.",
  },
  SOLUTION_PACK_DUPLICATE: {
    severity: "warning",
    source: "model-validity",
    template: "Pack {pack} is listed more than once.",
    description: "The solution lists the same pack twice.",
  },
  ID_DUPLICATE: {
    severity: "error",
    source: "model-validity",
    template: "The id {id} is used by more than one component or intent.",
    description: "Component and intent ids must be unique within a solution.",
  },
  TYPE_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "Component {component} has the unknown type {type}.",
    description: "A component's type is not defined by any loaded pack.",
  },
  TYPE_PACK_NOT_LISTED: {
    severity: "error",
    source: "model-validity",
    template:
      "Component {component} uses type {type} from pack {pack}, which the solution does not list.",
    description:
      "A component's type comes from a pack that is neither listed in the solution's packs nor required by a listed pack.",
  },
  PROPERTY_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "Component {component} sets property {property}, which type {type} does not define.",
    description: "A component sets a property that its type does not declare.",
  },
  LINK_NETWORKS_INVALID: {
    severity: "error",
    source: "model-validity",
    template:
      "{link} names too few networks ({networks}): a link needs two different networks, or one when it attaches to a hub or other links attach to it.",
    description:
      "A network link connects networks: it needs the ids of zones in at least two different outermost zones, or one in a hub and its attached links.",
  },
  NETWORK_REFERENCE_INVALID: {
    severity: "error",
    source: "model-validity",
    template: "{path} must refer to {expected}; {id} does not qualify.",
    description:
      "A router, gateway, traffic filter, rule, encryption key, authenticator or other reference names a component of the wrong kind: for example a route to a component that is not a gateway, or a DNS record's target that the pack does not allow.",
  },
  REFERENCE_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "{path} refers to {id}, which is not a component of the solution.",
    description:
      "An intent, a placement or a property refers to a component id that does not exist.",
  },
  PLACEMENT_NOT_ZONE: {
    severity: "error",
    source: "model-validity",
    template: "Component {component} is placed in {zone}, which is not a zone.",
    description: "A component can only be placed in components that have the zone trait.",
  },
  PLACEMENT_CYCLE: {
    severity: "error",
    source: "model-validity",
    template: "Component {component} is placed inside itself: {chain}.",
    description: "Placements form a cycle.",
  },
  INTENT_SELF: {
    severity: "warning",
    source: "model-validity",
    template: "Intent {intent} goes from {component} to itself.",
    description: "An intent's source and target are the same component.",
  },
  INTENT_PURPOSE_MISSING: {
    severity: "error",
    source: "model-validity",
    template: "Intent {intent} states neither an action nor a port.",
    description: "An intent must say what is needed: an action, a port, or both.",
  },
  ACTION_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "Intent {intent} uses the unknown action {action}.",
    description: "An intent's action is not defined by the solution's packs.",
  },
  PORT_UNKNOWN: {
    severity: "error",
    source: "model-validity",
    template: "Intent {intent} uses the unknown port {port}.",
    description: "An intent's symbolic port is not defined by the solution's packs.",
  },

  // Analysis: connection-validity
  CONNECTION_NOT_ACCEPTED: {
    severity: "error",
    source: "connection-validity",
    template: "Intent {intent}: {toType} does not accept {purpose} from {fromType}.",
    description:
      "No accepts rule of the target's type allows the intent's action and port from the source's type.",
  },
  COMPONENT_UNCONNECTED: {
    severity: "warning",
    source: "connection-validity",
    template: "{component} is not connected to the rest of the solution.",
    description:
      "No intent names the component and no other component refers to it; a component that intents cannot name, such as a zone or a filter, also refers to nothing and is not placed in a zone or holding one. It may have been forgotten.",
  },

  CONNECTION_RULES_MISSING: {
    severity: "warning",
    source: "connection-validity",
    template:
      "Intent {intent} cannot be checked: type {type} does not declare which interactions it accepts.",
    description:
      "The target's type has no accepts rules in its pack, so the intent's compatibility is undecidable.",
  },

  // Analysis: access
  ACCESS_ROUTE_MISSING: {
    severity: "error",
    source: "access",
    template: "Intent {intent}: {from} has no route to {to}.",
    description: "The source forwards requests, but none of its routes leads to the target.",
  },
  ACCESS_PORT_UNKNOWN: {
    severity: "warning",
    source: "access",
    template:
      "Intent {intent} cannot be decided: a traffic filter limits ports, and the intent's port is not known.",
    description:
      "The intent states no port, its target's endpoint lists none, and a filter on the way only allows some ports.",
  },
  ACCESS_NOT_REACHABLE: {
    severity: "error",
    source: "access",
    template: "Intent {intent}: {to} cannot be reached from {from}.",
    description:
      "The target's endpoint does not let the source reach it: it is private or has none, or it does not listen on the intent's port.",
  },
  ACCESS_KEY_PERMISSION_MISSING: {
    severity: "error",
    source: "access",
    template: "Intent {intent}: {from} may {action} {to}, but has no grant on its key {key}.",
    description:
      "The target is encrypted with a customer-managed key, and the principal's grants on the target do not include the key.",
  },
  ACCESS_PERMISSION_MISSING: {
    severity: "error",
    source: "access",
    template: "Intent {intent}: {from} has no permission to {action} {to}.",
    description:
      "The target controls access, and neither a grant, a forwarder's route nor public access allows the action.",
  },
  ACCESS_PROPERTY_UNSET: {
    severity: "warning",
    source: "access",
    template: "Intent {intent} cannot be decided: {component} does not set {property}.",
    description:
      "Under the strict assumption policy, a property the verdict depends on is not set. The pack-defaults policy would use the pack's documented default.",
  },
  ACCESS_ACTION_MISSING: {
    severity: "warning",
    source: "access",
    template:
      "Intent {intent} cannot be decided: {to} controls access per action, but the intent states no action.",
    description: "Authorization is decided per action, and the intent only states a port.",
  },
  ACCESS_ADDRESS_UNDECIDABLE: {
    severity: "warning",
    source: "access",
    template:
      "Intent {intent} cannot be decided: an address range in a traffic filter or route cannot be matched with the addresses given.",
    description:
      "A rule or route uses an address range, and the level or the known addresses are not enough to tell whether it applies.",
  },
  EXPOSED_TO_INTERNET: {
    severity: "info",
    source: "access",
    template: "{component} is directly accessible from the internet.",
    description:
      "An anonymous caller outside the solution can reach the component and is allowed to use it.",
  },

  // Analysis: address-plan (detailed level)
  ADDRESS_SPACE_MISSING: {
    severity: "warning",
    source: "address-plan",
    template: "Zone {zone} has no address space, so its address plan cannot be checked.",
    description: "The detailed level needs the zone's address space.",
  },
  ADDRESS_SPACE_INVALID: {
    severity: "error",
    source: "address-plan",
    template:
      "Zone {zone} has the address space {value}, which is not an IPv4 range such as 10.0.0.0/16.",
    description: "Address spaces are IPv4 ranges in CIDR notation; IPv6 is not supported yet.",
  },
  IPV6_SPACE_INVALID: {
    severity: "error",
    source: "address-plan",
    template:
      "Zone {zone} has the IPv6 address space {value}, which is not an IPv6 range such as 2001:db8::/56.",
    description: "The zone's IPv6 address space must be an IPv6 range in CIDR notation.",
  },
  IPV6_SPACE_WITHOUT_PARENT: {
    severity: "error",
    source: "address-plan",
    template:
      "Zone {zone} has the IPv6 address space {space}, but {parent}, the zone it is placed in, has none.",
    description:
      "A zone can only have IPv6 addresses when the zone it is placed in has an IPv6 address space.",
  },
  ADDRESS_SPACE_HOST_BITS: {
    severity: "warning",
    source: "address-plan",
    template:
      "The address space {value} of zone {zone} is not a network address; it stands for {network}.",
    description: "The range has host bits set; most providers reject it.",
  },
  ADDRESS_SPACE_OUTSIDE_PARENT: {
    severity: "error",
    source: "address-plan",
    template:
      "The address space {space} of zone {zone} is not within {parentSpace}, the address space of {parent}.",
    description:
      "A zone's address space must lie within the address space of the zone it is placed in.",
  },
  ADDRESS_SPACE_OVERLAP: {
    severity: "error",
    source: "address-plan",
    template: "{zone} ({space}) overlaps {other} ({otherSpace}), which is placed in the same zone.",
    description: "Zones placed in the same zone must not share addresses.",
  },
  LINKED_NETWORKS_OVERLAP: {
    severity: "error",
    source: "address-plan",
    template:
      "{link} links {zone} ({space}) and {other} ({otherSpace}), whose address spaces overlap.",
    description:
      "Networks that a link connects must not overlap; providers refuse such a peering or attachment.",
  },
  NETWORK_OVERLAP: {
    severity: "warning",
    source: "address-plan",
    template:
      "The networks {zone} ({space}) and {other} ({otherSpace}) overlap, so they cannot be connected directly.",
    description: "Overlapping networks cannot be peered or routed to each other.",
  },
  ROUTE_DESTINATION_INVALID: {
    severity: "error",
    source: "address-plan",
    template:
      "Route {index} of {router} has the destination {destination}, which is neither internet, an address range nor a service.",
    description:
      "Route destinations are `internet`, IPv4 or IPv6 ranges in CIDR notation, or the ids of services.",
  },
  ROUTE_SHADOWED: {
    severity: "warning",
    source: "address-plan",
    template:
      "Route {destination} of {router} lies within {space}, the address space of {network}; the local route takes that traffic.",
    description: "A route inside the network's own address space never applies.",
  },

  // Analysis: availability
  AVAILABILITY_SINGLE_POINT: {
    severity: "warning",
    source: "availability",
    template:
      "{component} runs in a single failure domain ({domain}), and intents depend on it: {intents}.",
    description: "A component that passing intents depend on would fail with its failure domain.",
  },
  AVAILABILITY_LINKS_SHARE_DOMAIN: {
    severity: "warning",
    source: "availability",
    template:
      "{components} back each other up, but all of them run in {domain}, and intents depend on them: {intents}.",
    description:
      "Connections that back each other up fail together with a failure domain they share, such as one Direct Connect location.",
  },
  AVAILABILITY_CROSS_DOMAIN: {
    severity: "warning",
    source: "availability",
    template:
      "{zone} ({domain}) reaches the internet through {gateway} in {gatewayDomain}; if {gatewayDomain} fails, {zone} loses its outbound connections.",
    description: "An outbound-only gateway in another failure domain ties the zone to that domain.",
  },

  // Tasks and requirement checks
  TASK_PACK_UNKNOWN: {
    severity: "error",
    source: "requirements",
    template: "The task needs pack {pack}, which is not loaded.",
    description: "The task lists a pack that the registry does not contain.",
  },
  TASK_ID_DUPLICATE: {
    severity: "error",
    source: "requirements",
    template: "The id {id} is used by more than one provided component or requirement.",
    description: "Provided component and requirement ids must be unique within a task.",
  },
  TASK_REFERENCE_UNKNOWN: {
    severity: "error",
    source: "requirements",
    template: "{path} refers to an unknown {kind} {id}.",
    description:
      "A provided component or a selector refers to a type, category, trait, action or port that the task's packs do not define.",
  },
  TASK_SELECTOR_NOT_PROVIDED: {
    severity: "error",
    source: "requirements",
    template: "{path} selects {id}, which the task does not provide.",
    description:
      "Requirements select by id only components the task provides, because the solver chooses every other id.",
  },
  TASK_USES_RANGE_INVALID: {
    severity: "error",
    source: "requirements",
    template: "Requirement {requirement} asks for at least {min} and at most {max} components.",
    description: "A `uses` requirement's `min` must not be greater than its `max`.",
  },
  TASK_VIA_EVERY_WITHOUT_VIA: {
    severity: "error",
    source: "requirements",
    template: "Requirement {requirement} sets viaEvery at {path} but names no via components.",
    description: "A `reachable` requirement's `viaEvery` needs the components in `via`.",
  },
  TASK_ROLE_UNKNOWN: {
    severity: "error",
    source: "requirements",
    template: "{path} selects the role {role}, which the task does not declare.",
    description:
      "Role selectors name roles from the task's `roles`, so the solver knows which tags to use.",
  },
  TASK_ROLE_DUPLICATE: {
    severity: "error",
    source: "requirements",
    template: "The task declares the role {role} more than once.",
    description: "Role ids in a task's `roles` are unique.",
  },
  TASK_ROLE_UNASSIGNED: {
    severity: "warning",
    source: "requirements",
    template: "No component has the role {role}, which the task declares.",
    description:
      "The solver has not tagged any component with a role the task asks for; requirements that select it match nothing.",
  },
  TASK_PROVIDED_MISSING: {
    severity: "error",
    source: "requirements",
    template: "The solution does not contain {component}, which the task provides.",
    description: "A provided component was removed from the solution.",
  },
  TASK_PROVIDED_CHANGED: {
    severity: "error",
    source: "requirements",
    template:
      "{component} has type {actual} in the solution, but the task provides type {expected}.",
    description: "A provided component's type was changed in the solution.",
  },
  REQUIREMENT_FAILED: {
    severity: "error",
    source: "requirements",
    template: "Requirement {requirement} is not met.",
    description: "The requirement's verdict is fail; its evidence says why.",
  },
  REQUIREMENT_UNDECIDABLE: {
    severity: "warning",
    source: "requirements",
    template: "Requirement {requirement} cannot be decided.",
    description: "The requirement's verdict is undecidable; its evidence says what is missing.",
  },
  TERRAFORM_NOT_MAPPED: {
    severity: "info",
    source: "terraform",
    template: "{component} ({type}) has no Terraform mapping, so it is not exported.",
    description: "The component's type has no `terraform` mapping in its pack.",
  },
  TERRAFORM_NOTE: {
    severity: "info",
    source: "terraform",
    template: "{component} ({resource}): {note}",
    description:
      "Something the configuration still needs that the model does not hold, as the pack describes it.",
  },
  TERRAFORM_REFERENCE_UNMAPPED: {
    severity: "warning",
    source: "terraform",
    template: "{component} refers to {target}, which is not exported, so {argument} leaves it out.",
    description: "A reference to a component without a Terraform mapping cannot be exported.",
  },
  TERRAFORM_ITEM_SKIPPED: {
    severity: "warning",
    source: "terraform",
    template:
      "{component}: item {index} of {property} has no Terraform equivalent here, so it is left out of {target}.",
    description:
      "A rule, route or association uses something the mapping cannot express, such as a rule peer that names a component.",
  },
  TERRAFORM_PORT_UNKNOWN: {
    severity: "warning",
    source: "terraform",
    template: "{component}: port {port} is not known, so {argument} is left out.",
    description: "A rule names a port that no loaded pack defines.",
  },
} as const satisfies Record<string, FindingCodeDefinition>;

/** A stable finding code. */
export type FindingCode = keyof typeof FINDING_CODES;

export interface EvidenceCodeDefinition {
  /** English message template. `{name}` is replaced by the parameter `name`. */
  readonly template: string;
  /** One-sentence explanation for the documentation. */
  readonly description: string;
}

/**
 * Evidence explains a verdict: which check was made and which setting allowed or blocked it.
 * `docs/finding-codes.md` lists these codes as well.
 */
export const EVIDENCE_CODES = {
  COMPONENT_MISSING: {
    template: "{component} is not a component of the solution.",
    description: "An end of the intent does not exist, so nothing can be decided.",
  },
  TYPE_MISSING: {
    template: "The type {type} of {component} is not available.",
    description: "The component's type is unknown or its pack is not used by the solution.",
  },
  PURPOSE_MISSING: {
    template: "The intent states neither an action nor a port.",
    description: "Without an action or a port there is nothing to check.",
  },
  ACTION_UNDEFINED: {
    template: "The action {action} is not defined by the solution's packs.",
    description: "The intent's action is unknown.",
  },
  PORT_UNDEFINED: {
    template: "The port {port} is not defined by the solution's packs.",
    description: "The intent's symbolic port is unknown.",
  },
  ACCEPTS_UNDECLARED: {
    template: "Type {type} does not declare which interactions it accepts.",
    description: "The target's pack has no accepts rules for the type.",
  },
  ACCEPTED: {
    template: "{toType} accepts {purpose} from {fromType} (accepts rule {rule}).",
    description: "An accepts rule of the target's type matches the intent.",
  },
  NOT_ACCEPTED: {
    template: "{toType} does not accept {purpose} from {fromType}.",
    description: "No accepts rule of the target's type matches the intent.",
  },
  PROPERTY_UNSET: {
    template: "{component} does not set {property}.",
    description: "A property the check depends on is not set (strict policy).",
  },
  PROPERTY_ASSUMED: {
    template: "{component} does not set {property}; the pack default {value} is assumed.",
    description: "The pack-defaults policy used a documented default.",
  },
  PROPERTY_INVALID: {
    template: "{component} sets {property} to a value the check cannot use.",
    description: "The value does not match the property's schema; model-validity reports why.",
  },
  ROUTE_FOUND: {
    template: "{from} has a route to {to}.",
    description: "One of the forwarder's routes targets the intent's target.",
  },
  ROUTE_MISSING: {
    template: "{from} has no route to {to}.",
    description: "None of the forwarder's routes targets the intent's target.",
  },
  ROUTE_TARGET_NOT_ALLOWED: {
    template: "{forwarder} cannot route to {target}, so its route to it counts as none.",
    description:
      "A route names a component that the forwarder's pack does not allow as a target, such as a function as a DNS record's target; model-validity reports the reference.",
  },
  ENDPOINT_PUBLIC: {
    template: "{to} has a public endpoint.",
    description: "The target can be reached from anywhere.",
  },
  ENDPOINT_PRIVATE: {
    template: "{to} has a private endpoint, and {from} is not inside its network.",
    description: "A private endpoint can only be reached from inside the same network.",
  },
  SERVICE_PRIVATE: {
    template:
      "{to} accepts traffic only through private endpoints, and none in {from}'s network reaches it.",
    description:
      "The service's public network access is off: only components in a network with a private endpoint for it reach it.",
  },
  ENDPOINT_NONE: {
    template: "{to} has no network endpoint.",
    description: "The target cannot be called over the network.",
  },
  ENDPOINT_FORWARDED: {
    template: "{to} has no network endpoint of its own, but {from} forwards to it.",
    description: "A component without an endpoint is reached through a forwarder's integration.",
  },
  PORT_OPEN: {
    template: "{to} listens on port {port}.",
    description: "The intent's port is one of the endpoint's ports.",
  },
  PORT_CLOSED: {
    template: "{to} does not listen on port {port}; it listens on {ports}.",
    description: "The intent's port is not one of the endpoint's ports.",
  },
  FORWARDER_AUTHORIZED: {
    template: "{from}'s route to {to} also authorizes it.",
    description: "A forwarder whose routes authorize their targets may use them.",
  },
  FORWARDER_NOT_AUTHORIZED: {
    template: "{from} has no route to {to}, so its routes do not authorize it.",
    description:
      "A forwarder whose routes authorize their targets is not authorized on a target it does not route to.",
  },
  REGION_REDUNDANT: {
    template: "{component} survives the loss of a region ({availability}).",
    description:
      "The component is a global service, or it runs or keeps copies in two or more regions.",
  },
  NOT_REGION_REDUNDANT: {
    template: "{component} and any copies of it are in one region.",
    description: "The loss of that region stops the component.",
  },
  REGION_REDUNDANCY_UNKNOWN: {
    template: "Whether {component} survives the loss of a region is not known.",
    description: "The regions of the component or its copies are not known.",
  },
  BACKUP_SUFFICIENT: {
    template: "{source} keeps backups of {component} as required.",
    description: "The backups meet every option of the requirement.",
  },
  BACKUP_OFF: {
    template: "{source} keeps no backups of {component}.",
    description: "Backups are off, or none are kept.",
  },
  POINT_IN_TIME_MISSING: {
    template: "{source} keeps backups of {component} without point-in-time recovery.",
    description: "The data can be restored only to the moments backups were taken.",
  },
  RETENTION_TOO_SHORT: {
    template: "{source} keeps backups of {component} for {days} days, fewer than {required}.",
    description: "The backups are not kept as long as the requirement asks.",
  },
  RETENTION_NOT_MODELED: {
    template: "How long {source} keeps backups of {component} is not modeled.",
    description: "The type does not say how long backups are kept.",
  },
  BACKUP_COPY_MISSING: {
    template: "{source} keeps no copy of the backups of {component} outside its regions.",
    description: "The backups are lost with the regions the component runs in.",
  },
  BACKUP_COPY_UNKNOWN: {
    template: "Whether {source} keeps backups of {component} outside its regions is not known.",
    description: "The regions of the component are not known.",
  },
  BACKUP_NOT_MODELED: {
    template: "{type} does not model backups, and no backup plan covers {component}.",
    description: "Nothing in the model says whether the component can be restored.",
  },
  FAILOVER_SERVED: {
    template: "If {failure} fails, {forwarder} sends traffic to {targets}.",
    description: "A target the failure does not affect is left, and the failed ones are skipped.",
  },
  FAILOVER_UNCHECKED: {
    template:
      "If {failure} fails, {forwarder} still sends traffic to {target}, whose health it does not check.",
    description:
      "The forwarder keeps sending traffic to a failed target, because the route has no health check.",
  },
  FAILOVER_NO_TARGET: {
    template: "If {failure} fails, {forwarder} has no target left.",
    description: "Every target of the forwarder fails with it.",
  },
  FAILOVER_UNKNOWN: {
    template: "Whether {forwarder} still has a healthy target if {failure} fails is not known.",
    description: "Where some targets run is not known.",
  },
  FAILOVER_NO_ROUTES: {
    template: "{forwarder} sends traffic to no target.",
    description: "The forwarder has no routes.",
  },
  NOT_A_FORWARDER: {
    template: "{component} does not forward traffic to targets.",
    description: "The component's type has no forwarder trait.",
  },
  REDUNDANT_TOGETHER: {
    template: "Together, the selected components ({components}) run in {domains}.",
    description: "The matching components together span two or more failure domains.",
  },
  NOT_REDUNDANT_TOGETHER: {
    template: "Together, the selected components ({components}) run in {domains} only.",
    description: "The matching components together are in fewer than two failure domains.",
  },
  REDUNDANCY_TOGETHER_UNKNOWN: {
    template:
      "Whether the selected components ({components}) together span two failure domains is not known ({domains}).",
    description: "Some failure domains of the matching components are not known.",
  },
  GLOBAL_SERVICE: {
    template: "The provider runs {component} in many regions.",
    description: "The component is a global service; the loss of one region does not stop it.",
  },
  REPLICA: {
    template: "{component} keeps a copy in {replica} ({regions}).",
    description:
      "Another component holds a copy of the component, as a replica or replication target.",
  },
  REPLICA_REGIONS: {
    template: "{component} keeps copies in {regions}.",
    description: "The component replicates itself to these regions, as a multi-region table does.",
  },
  REGIONS: {
    template: "{component} runs or keeps copies in {regions}.",
    description: "The component, or copies of it, are in two or more regions.",
  },
  SINGLE_REGION: {
    template: "Region of {component} and any copies of it: {region}.",
    description: "The component and its copies are all in one region.",
  },
  REGION_UNKNOWN: {
    template: "The region of {component} is not known.",
    description:
      "A network or component has no region, so whether copies are in different regions cannot be decided.",
  },
  AUTHENTICATION_REQUIRED: {
    template: "{component} requires callers to authenticate with {by}.",
    description:
      "The component's endpoint only serves callers that signed in with an authenticator.",
  },
  PATH_AUTHENTICATED: {
    template: "Reachable after authentication at {at}: {path}.",
    description:
      "A chain of passing intents reaches the target, and every such chain passes an endpoint whose callers must authenticate.",
  },
  PATH_UNAUTHENTICATED: {
    template: "Reachable without authentication: {path}.",
    description:
      "A chain of passing intents reaches the target without passing an endpoint whose callers must authenticate.",
  },
  ENCRYPTED_WITH_KEY: {
    template: "{component} is encrypted at rest with the customer-managed key {key}.",
    description: "The component encrypts its data at rest with a key the solution controls.",
  },
  ENCRYPTED_PROVIDER_KEY: {
    template: "{component} is encrypted at rest with a provider-managed key.",
    description: "The component encrypts its data at rest with a key the provider manages.",
  },
  CUSTOMER_KEY_MISSING: {
    template: "{component} is encrypted with a provider-managed key, not a customer-managed one.",
    description: "The requirement asks for a customer-managed key, and the component uses none.",
  },
  ANY_OF_MET: {
    template: "{requirement} is met by {members}.",
    description:
      "An `any-of` group passes because these alternatives pass; their evidence follows.",
  },
  ANY_OF_NOT_MET: {
    template: "No alternative of {requirement} is met: {members}.",
    description: "Every alternative of an `any-of` group fails; their evidence follows.",
  },
  ANY_OF_UNDECIDABLE: {
    template: "No alternative of {requirement} is met for certain; {members} cannot be decided.",
    description:
      "No alternative passes and some cannot be decided, so the group is undecidable rather than failed.",
  },
  CONTROL_ON: {
    template: "{component} has {control} on.",
    description: "The control is on for the component (`configured` requirement).",
  },
  CONTROL_OFF: {
    template: "{component} has {control} off.",
    description: "The control is off for the component, so the `configured` requirement fails.",
  },
  CONTROL_NOT_MODELED: {
    template: "{type} does not model {control}, so whether {component} has it is not known.",
    description:
      "The component's type does not declare the control in its `controls` trait; the requirement is undecidable rather than assuming either way.",
  },
  ENCRYPTION_OFF: {
    template: "{component} is not encrypted at rest.",
    description: "The component's data at rest is not encrypted.",
  },
  ENCRYPTION_NOT_MODELED: {
    template: "The pack does not say how {component} ({type}) encrypts its data.",
    description:
      "The component's type has no encryption trait, so the requirement cannot be decided for it.",
  },
  KEY_GRANT_FOUND: {
    template: "{from} has {access} access to the key {key}, which allows {action}.",
    description: "The data is encrypted with a customer-managed key, and the principal may use it.",
  },
  KEY_NOT_A_KEY: {
    template: "{key} is not a key for {component}, so it counts as no customer-managed key.",
    description:
      "The component's key property names a component that does not control access to the same actions; the requirement treats it as the provider's key, as the access analysis does, and model-validity reports the reference.",
  },
  KEY_GRANT_MISSING: {
    template: "{from} has no grant on the key {key} that allows {action}.",
    description:
      "The data is encrypted with a customer-managed key, and the principal may not use it for the action.",
  },
  KEY_COVERED_BY_ROUTE: {
    template: "{from}'s route also covers the key {key}.",
    description: "A forwarder's route stands for its role, which may use the target's key.",
  },
  KEY_NOT_PUBLIC: {
    template: "{to} is encrypted with the key {key}, which anonymous callers cannot use.",
    description: "Public access does not reach data encrypted with a customer-managed key.",
  },
  GRANT_FOUND: {
    template: "{from} has {access} access to {to}, which allows {action}.",
    description: "A grant of the source allows the action on the target.",
  },
  GRANT_MISSING: {
    template: "{from} has no grant on {to} that allows {action}.",
    description: "None of the source's grants allows the action on the target.",
  },
  GRANTS_NONE: {
    template: "{component} holds no grants.",
    description: "The component is not a principal, or its grants are empty.",
  },
  GRANTS_MINIMAL: {
    template: "{component} holds only the grants its intents need, each at the narrowest level.",
    description:
      "Every grant names a resource that one of the component's intents uses, and no narrower access level of the resource allows all the actions they perform.",
  },
  GRANT_UNUSED: {
    template: "{component} has a grant on {resource} that none of its intents uses.",
    description:
      "No intent of the component goes to the resource, or to a store encrypted with the key, so the grant is not needed.",
  },
  GRANT_BROADER: {
    template:
      "{component} has {access} access to {resource}, but {narrower} allows what its intents do: {actions}.",
    description:
      "A narrower access level of the resource allows every action the component's intents perform on it.",
  },
  GRANT_USE_UNKNOWN: {
    template:
      "Whether {component} needs its grant on {resource} is not known: an intent to it names no action.",
    description: "An intent of the component to the resource names no action.",
  },
  GRANTS_NOT_MODELED: {
    template: "The grants of {component} cannot be checked: its type {type} is not known.",
    description: "The component's type is not known, so neither are its grants.",
  },
  NOT_PRINCIPAL: {
    template: "{from} has no identity that can be granted access.",
    description: "The source is not a principal, so only public access could allow the action.",
  },
  PUBLIC_ALLOWED: {
    template: "{to} allows public {action}.",
    description: "Public access is on and covers the action.",
  },
  PUBLIC_DENIED: {
    template: "{to} does not allow public {action}.",
    description: "Public access is off, or it does not cover the action.",
  },
  ACTION_REQUIRED: {
    template: "{to} controls access per action, but the intent states no action.",
    description: "Authorization needs the intent's action.",
  },
  PLACEMENT_INVALID: {
    template: "{component} is placed in {zone}, which is not a zone of the solution.",
    description: "The component's placement is invalid, so its network position is unknown.",
  },
  SAME_NETWORK: {
    template: "{from} and {to} are in the same network, {network}.",
    description:
      "Both sides are placed in zones of the same outermost zone; local routes connect them.",
  },
  NETWORKS_LINKED: {
    template: "{from} and {to} exchange traffic privately through {link}.",
    description:
      "A network link connects both networks, and the routes it needs, if any, exist on both sides.",
  },
  NETWORKS_LINKED_BY_HUB: {
    template:
      "{from} and {to} exchange traffic through {hub}: {from} through {fromLink}, {to} through {toLink}.",
    description:
      "Links attached to one hub act as one link; each network routes through the link that names it.",
  },
  LINK_OVER_INTERNET: {
    template: "Traffic over {link} crosses the internet in an encrypted tunnel.",
    description:
      "The link is a VPN: its traffic is encrypted, but it goes through the internet, so it is not private.",
  },
  LINK_ENDS_ON: {
    template: "{link} ends on {device}, whose rules apply to its traffic.",
    description:
      "The traffic over the link passes the device it ends on, such as the firewall that terminates a VPN.",
  },
  ROUTE_PROPAGATED: {
    template: "{router} learns the routes of {link}, so {zone} routes traffic for {network} to it.",
    description:
      "The router propagates the link's routes, as an AWS route table with route propagation does.",
  },
  LINK_ROUTE: {
    template: "{zone} routes traffic for {network} through {link}.",
    description: "A route of the zone's router sends traffic for the other network to the link.",
  },
  LINK_ROUTE_MISSING: {
    template: "{zone} has no route to {network} through {link}.",
    description:
      "The link connects both networks, but the source's zone does not route traffic for the target's network to it.",
  },
  LINK_RETURN_ROUTE_MISSING: {
    template: "{zone} has no route back to {network} through {link}, so replies cannot return.",
    description:
      "The link connects both networks and the source routes to it, but the target's zone has no route back through the link.",
  },
  LINK_ROUTE_NEEDS_DETAILED: {
    template:
      "{zone} routes {cidr} through {link}; whether that covers {network} needs the detailed level.",
    description:
      "A route through a link names an address range; it is compared with the other network's address space only at the detailed level.",
  },
  LINK_ROUTE_PARTLY_COVERS: {
    template:
      "{zone} routes {cidr} through {link}, which covers only part of {network} or an unknown address space.",
    description:
      "The route's range overlaps the other side's address space without containing it, or the space is not known.",
  },
  LINK_NOT_TRANSITIVE: {
    template:
      "{from} and {to} are both linked to {through}, but links do not carry traffic from one to the other.",
    description:
      "Network links are not transitive: traffic between two networks needs a link that connects both of them.",
  },
  LOCAL_ROUTES_ONLY: {
    template: "{zone} has no router, so it only has local routes.",
    description: "No router serves the zone or the zones it is placed in.",
  },
  INTERNET_ROUTE_MISSING: {
    template: "{router}, the router of {zone}, has no route to the internet.",
    description: "The zone's router has no route with the destination internet.",
  },
  INTERNET_ROUTE: {
    template: "{zone} reaches the internet through {gateway}.",
    description: "The zone's internet route uses a gateway that allows both directions.",
  },
  NAT_ROUTE: {
    template: "{zone} reaches the internet through {gateway}, for outbound connections only.",
    description: "The zone's internet route uses an outbound-only gateway.",
  },
  GATEWAY_SERVICES_ONLY: {
    template:
      "{gateway} only reaches provider services, so it cannot carry internet traffic from {zone}.",
    description: "A gateway with `services` is not a route to the internet.",
  },
  GATEWAY_FAMILY_UNSUPPORTED: {
    template: "{gateway} does not carry {family} traffic.",
    description:
      "The gateway's `families` do not include the traffic's address family (detailed level).",
  },
  ADDRESS_FAMILY: {
    template: "Over {family}:",
    description:
      "Both ends have IPv4 and IPv6 at the detailed level; the evidence that follows is for this address family.",
  },
  DIRECT_INTERNET: {
    template: "{component} reaches the internet through its public address in {zone}.",
    description:
      "The zone's network routes internet traffic to and from public endpoints without gateway components (`zone.directInternet`).",
  },
  GATEWAY_NEEDS_PUBLIC_ADDRESS: {
    template:
      "{component} has no public endpoint, and {gateway} carries connections to the internet only for components with public addresses.",
    description:
      "The gateway does not translate addresses (`gateway.translates` is false), as an AWS internet gateway: a component without a public IPv4 address needs a NAT gateway to open connections to the internet.",
  },
  NO_PUBLIC_ADDRESS: {
    template:
      "{component} has no public endpoint, and {zone} has no internet route or outbound gateway for it.",
    description:
      "In a network with direct internet access, a component without a public endpoint needs a route or an implicit gateway, such as a NAT gateway, to open connections to the internet.",
  },
  GATEWAY_INVALID: {
    template: "{gateway} is not a gateway.",
    description: "A route points to a component without the gateway trait.",
  },
  GATEWAY_NOT_ATTACHED: {
    template: "{gateway} is not attached to the network {network}.",
    description: "A route points to a gateway of another network.",
  },
  GATEWAY_OUTBOUND_ONLY: {
    template:
      "{gateway} only allows outbound connections, so {zone} cannot be reached from the internet.",
    description: "Inbound traffic needs a gateway that allows both directions.",
  },
  PRIVATE_ENDPOINT: {
    template: "{from} reaches {to} through the private endpoint {endpoint} in {zone}.",
    description:
      "The service's name resolves to a private endpoint in the source's network, so the traffic stays in the network and the filters on the endpoint apply.",
  },
  PRIVATE_ENDPOINT_NOT_RESOLVED: {
    template:
      "{endpoint} reaches {service}, but the service's name does not resolve to it, so traffic from its network does not use it.",
    description:
      "The private endpoint's private DNS is off: clients still use the service's public address.",
  },
  PRIVATE_SERVICE_ACCESS: {
    template:
      "{zone} reaches {service} privately: it has private access to its provider's services.",
    description:
      "The zone reaches the provider services of its own pack without a route or gateway, as with Private Google Access.",
  },
  PRIVATE_SERVICE_ACCESS_EXCLUDED: {
    template:
      "{zone} has private access to its provider's services, but not to {service}, which needs a way out.",
    description:
      "The service's type is not reached through private service access (`endpoint.privateServiceAccess: false`), as a database's public IP address is not.",
  },
  PRIVATE_SERVICE_ROUTE: {
    template: "{zone} reaches {service} privately through {gateway}.",
    description:
      "A route names the service, and its gateway reaches the service without the internet.",
  },
  SERVICE_NOT_SERVED: {
    template: "{gateway} does not reach {service}.",
    description: "A route sends traffic for a service to a gateway that does not list it.",
  },
  NAT_WITHOUT_INTERNET: {
    template:
      "{gateway} sits in {zone}, which has no route to the internet through a gateway that allows both directions.",
    description: "An outbound-only gateway needs a route to the internet itself.",
  },
  DEFAULT_FILTER_APPLIES: {
    template: "{component} has no {type} of its own, so the default one of {zone} applies.",
    description:
      "The zone declares a default filter (`zone.defaultFilter`) for its members without a filter of that type, as an AWS VPC's default security group. The evidence that follows names the zone as the filter.",
  },
  FILTER_ALLOWS: {
    template: "{filter} allows {direction} traffic with {peer} (rule {rule}).",
    description: "The first matching rule of a traffic filter allows the traffic.",
  },
  FILTER_DENIES: {
    template: "{filter} denies {direction} traffic with {peer} (rule {rule}).",
    description: "The first matching rule of a traffic filter denies the traffic.",
  },
  FILTER_DEFAULT_ALLOWS: {
    template: "No rule of {filter} matches {direction} traffic with {peer}; its default allows it.",
    description: "No rule matches, and the filter's default policy allows.",
  },
  FILTER_DEFAULT_DENIES: {
    template: "No rule of {filter} matches {direction} traffic with {peer}; its default denies it.",
    description: "No rule matches, and the filter's default policy denies.",
  },
  FILTER_PORT_UNKNOWN: {
    template: "Rule {rule} of {filter} limits ports, but the traffic's port is not known.",
    description: "The intent states no port and the target's endpoint lists none.",
  },
  FILTER_BASE_ALLOWS: {
    template: "{filter} allows {direction} traffic with {peer} (base rule {rule} of its type).",
    description:
      "No rule of the filter matches; the first matching base rule of its type allows the traffic.",
  },
  FILTER_BASE_DENIES: {
    template: "{filter} denies {direction} traffic with {peer} (base rule {rule} of its type).",
    description:
      "No rule of the filter matches; the first matching base rule of its type denies the traffic.",
  },
  FILTER_BASE_PORT_UNKNOWN: {
    template: "Base rule {rule} of {filter} limits ports, but the traffic's port is not known.",
    description: "The intent states no port and the target's endpoint lists none.",
  },
  FILTERS_COMBINED: {
    template:
      "{filters} are filters of type {type} on {place}; their rules are evaluated together.",
    description:
      "Filters of one type attached to the same component or zone act as one filter: their rules together, by priority.",
  },
  FILTERS_DEFAULT_ALLOWS: {
    template:
      "No rule of {filters} matches {direction} traffic with {peer}; their default allows it.",
    description: "No rule of filters evaluated together matches, and their default policy allows.",
  },
  FILTERS_DEFAULT_DENIES: {
    template:
      "No rule of {filters} matches {direction} traffic with {peer}; their default denies it.",
    description: "No rule of filters evaluated together matches, and their default policy denies.",
  },
  STATELESS_RETURN: {
    template: "{filter} is stateless, so the return traffic needs a rule of its own.",
    description: "Stateless filters check the replies as well, on any port.",
  },
  CIDR_NEEDS_DETAILED: {
    template:
      "A rule names the address range {cidr}; comparing it with {party} needs the detailed level.",
    description: "Address ranges other than 0.0.0.0/0 are only matched at the detailed level.",
  },
  PEER_ADDRESS_UNKNOWN: {
    template: "The address of {party} is not known, so it cannot be compared with {cidr}.",
    description: "The party is outside every zone, or its zones have no address space.",
  },
  CIDR_PARTLY_COVERS: {
    template: "{cidr} covers only part of {zone} ({space}).",
    description: "Some addresses of the zone match the rule and some do not.",
  },
  ROUTE_AMBIGUOUS: {
    template:
      "{router}, the router of {zone}, sends some public address ranges to another gateway, and the destination's address is not known.",
    description: "A more specific route may catch the traffic.",
  },
  NOT_REACHABLE_FROM_INTERNET: {
    template: "{component} cannot be reached from the internet on any port.",
    description: "Routes, gateways or traffic filters keep outside callers out.",
  },
  ANONYMOUS_ALLOWED: {
    template: "{component} does not control access.",
    description: "Anyone who can reach the component may use it.",
  },
  ENDPOINT_NOT_PUBLIC: {
    template: "{component} has no public endpoint.",
    description: "Its endpoint is private or it has none, so it cannot be reached from outside.",
  },
  PUBLIC_ACCESS_ON: {
    template: "{component} allows public {actions}.",
    description: "Anonymous callers may perform these actions.",
  },
  PUBLIC_ACCESS_OFF: {
    template: "{component} does not allow public access.",
    description: "Anonymous callers may not use the component.",
  },
  MANAGED_SERVICE: {
    template: "The provider runs {component} across failure domains.",
    description: "The type, or the component's setting, makes it a managed, multi-domain service.",
  },
  REACHED_THROUGH: {
    template: "Clients reach {component} in: {domains}.",
    description:
      "The type is reached through the zones it is placed in, as a file system through its mount targets, and they span two or more failure domains.",
  },
  REACHED_IN_ONE_DOMAIN: {
    template: "Clients reach {component} only in {domains}, though it keeps its data in more.",
    description:
      "The type is reached through the zones it is placed in, as a file system through its mount targets, and they are all in one failure domain.",
  },
  NOT_MANAGED: {
    template: "The provider runs {component} in one failure domain.",
    description:
      "The component's setting turns off the provider's redundancy, for example zone redundancy.",
  },
  NO_FAILURE_DOMAIN: {
    template: "{component} is not assigned to failure domains, so it runs in one.",
    description:
      "The component's own list of failure domains is empty, as for a VM without an availability zone.",
  },
  NOT_PLACED: {
    template: "{component} is not placed in any zone, so its failure domains are not known.",
    description: "Only placed components have failure domains.",
  },
  FAILURE_DOMAIN_UNKNOWN: {
    template: "{zone}, where {component} is placed, has no failure domain.",
    description: "Neither the zone nor a zone it is placed in declares a failure domain.",
  },
  GROUP_ONE_INSTANCE: {
    template: "{component} runs one instance, in one of: {domains}.",
    description:
      "The group's size is 1, so it runs in one of the failure domains it is placed in at a time.",
  },
  GROUP_EMPTY: {
    template: "{component} runs no instances.",
    description: "The group's size is 0.",
  },
  SINGLE_INSTANCE: {
    template: "{component} runs one instance, in one of the zones it is placed in.",
    description: "The type's redundancy spread is off, for example a database without a standby.",
  },
  FAILURE_DOMAINS: {
    template: "{component} runs in: {domains}.",
    description: "The failure domains the component spans.",
  },
  REDUNDANT: {
    template: "{component} survives the loss of a failure domain ({availability}).",
    description: "The component is managed by the provider or runs in two or more failure domains.",
  },
  NOT_REDUNDANT: {
    template: "{component} runs in a single failure domain.",
    description: "The component would fail with its failure domain.",
  },
  REDUNDANCY_UNKNOWN: {
    template: "The failure domains of {component} are not known.",
    description: "The availability analysis could not decide.",
  },
  PORT_IMPLIED: {
    template: "{intent} states no port, and {to} can only be reached on {port}.",
    description: "The last intent of the chain uses the only port its target can be reached on.",
  },
  PORT_NOT_STATED: {
    template:
      "{intent} states no port, and its target can be reached on more than one, so it is not known whether it uses {port}.",
    description: "The requirement names a port that the last intent of the chain does not state.",
  },
  SELECTOR_EMPTY: {
    template: "No component matches {selector}.",
    description: "The selector matches nothing in the solution.",
  },
  ROLE_UNASSIGNED: {
    template: "No component has the role {role} yet, so it cannot be decided.",
    description:
      "A `not-reachable` requirement selects a role the solver has not assigned; it is not vacuously met.",
  },
  ANALYSIS_MISSING: {
    template: "The analysis result has no {analysis} report.",
    description: "The requirement needs an analysis that was not run.",
  },
  PATH_FOUND: {
    template: "Reachable: {path}.",
    description: "A chain of intents with a pass verdict leads from a source to a target.",
  },
  PATH_UNDECIDABLE: {
    template: "A chain exists, {path}, but these intents are undecidable: {intents}.",
    description: "The only chains include intents whose verdict is undecidable.",
  },
  PATH_EVERY_MESSAGE: {
    template: "No component on {path} splits its messages among several receivers.",
    description: "With everyMessage, every message the chain carries reaches the target.",
  },
  CHAIN_ENCRYPTED: {
    template: "Every intent of {path} is encrypted in transit.",
    description:
      "Each intent of the chain uses an encrypted port, or reaches a target that accepts only encrypted connections.",
  },
  HOP_NOT_ENCRYPTED: {
    template: "{path} is not encrypted in transit on: {intents}.",
    description:
      "The intents use a port that is not encrypted, or one that may not be, to a target that also accepts connections that are not encrypted.",
  },
  HOP_ENCRYPTION_UNKNOWN: {
    template: "Whether these intents are encrypted in transit is not known: {intents}.",
    description:
      "The intents' port is not known or may not be encrypted, and the target does not model whether it accepts only encrypted connections, or its setting is not known.",
  },
  CHAIN_SURVIVES: {
    template: "If {failure} fails, {path} still works.",
    description:
      "With `survives`, a chain is left after the loss of the failure domain or region: it avoids the components that run only there, and its forwarders still send the traffic on.",
  },
  CHAIN_LOST: {
    template: "If {failure} fails, no chain is left.",
    description:
      "With `survives`, every chain passes a component that runs only in the failure domain or region, or a forwarder that would still send the traffic to one.",
  },
  CHAIN_SURVIVAL_UNKNOWN: {
    template: "Whether a chain is left if {failure} fails is not known.",
    description:
      "With `survives`, the chains that may be left pass components whose failure domains or regions are not known, or forwarders whose routes are not known.",
  },
  FAILURE_NONE_NAMED: {
    template: "The model names no {kind}, so no chain depends on one.",
    description:
      "With `survives`, every component is managed, global or redundant without a named failure domain or region.",
  },
  MESSAGES_SPLIT: {
    template:
      "{component} gives each message to one of {receivers}, so {path} carries only some messages.",
    description:
      "With everyMessage, the chain passes a component whose messages each go to one of several receivers.",
  },
  MESSAGES_MAY_SPLIT: {
    template: "{component} may give each message to only one of {receivers}.",
    description:
      "With everyMessage: the component's delivery is not known, or some of its receivers' intents are undecidable.",
  },
  PATH_BYPASSES_VIA: {
    template: "Reachable, but not through {via}: {path}.",
    description:
      "A chain of passing intents leads to a target, but not through the components the requirement names in `via`.",
  },
  PATH_ONLY_VIA: {
    template: "Every chain that reaches the target passes through {via}.",
    description:
      "With `viaEvery`, no chain of passing or undecidable intents reaches a target without the components in `via`.",
  },
  PATH_MAY_BYPASS_VIA: {
    template: "A chain may reach the target without passing through {via}: {path}.",
    description:
      "With `viaEvery`, a chain that bypasses `via` has undecidable intents or a last intent whose port is not known.",
  },
  PATH_PRIVATE: {
    template: "No intent of the chain goes through the internet: {path}.",
    description:
      "With `private`, every intent of the chain keeps its traffic inside a network or on a private route.",
  },
  PATH_THROUGH_INTERNET: {
    template: "Reachable, but through the internet at {intents}: {path}.",
    description:
      "With `private`, chains of passing intents reach a target, but each has an intent whose traffic goes through the internet.",
  },
  NETWORK_PATH_UNKNOWN: {
    template: "It is not known whether {intents} keep their traffic off the internet.",
    description:
      "With `private`, the access analysis does not say how these intents' traffic goes, for example because their connectivity was not checked.",
  },
  PATH_MISSING: {
    template: "No chain of intents leads from {from} to {to}{purpose}.",
    description: "No chain of passing or undecidable intents connects a source to a target.",
  },
  ACCESSIBLE: {
    template: "{to} is directly accessible from {from}{purpose}.",
    description: "The connectivity and authorization checks pass for this pair.",
  },
  MAYBE_ACCESSIBLE: {
    template: "Whether {to} is directly accessible from {from}{purpose} is undecidable.",
    description: "The checks for this pair are undecidable.",
  },
  NOT_ACCESSIBLE: {
    template:
      "No matching target is directly accessible from a matching source ({pairs} pairs checked).",
    description: "The connectivity or authorization check fails for every pair.",
  },
  ACCESS_UNMODELED: {
    template:
      "{to} has neither an endpoint nor access control, so direct access cannot be decided.",
    description: "The target's type does not model how it is reached.",
  },
  USES_COUNT: {
    template: "{count} component(s) match {selector}; at least {min} required.",
    description: "How many components match the selector.",
  },
  USES_MAX: {
    template:
      "{count} component(s) match {selector}; at most {max} allowed. Matching: {components}.",
    description:
      "How many components match the selector of a `uses` requirement with a maximum, and which.",
  },
} as const satisfies Record<string, EvidenceCodeDefinition>;

/** A stable evidence code. */
export type EvidenceCode = keyof typeof EVIDENCE_CODES;
