import Type from "typebox";
import { LevelName, Name, PropertyName, TypeId } from "./ids";

/**
 * The version of the trait vocabulary this library implements. A pack declares the version it
 * needs; loading fails if it is newer. The vocabulary grows: new traits and new optional
 * parameters raise the version, and the meaning of implemented behavior does not change.
 *
 * - 1: all nine traits; behavior for endpoint, forwarder, principal and access-controlled.
 * - 2: behavior for the network traits (zone, gateway, router, traffic-filter, group);
 *   `endpoint.via`, `router.zones` and `traffic-filter.targets` added; `group.zones` removed
 *   (placement says where a group runs). Version 1 packs used no network trait behavior.
 * - 3: `gateway.services`: gateways that give private access to provider services, used by
 *   routes whose destination is such a service.
 * - 4: `zone.failureDomain` and the `redundancy` trait, for the availability analysis.
 * - 5: `zone.directInternet`, `gateway.implicit`, `traffic-filter.baseRules`, the `network`
 *   rule peer, a bindable `redundancy.managed` and `redundancy.domains`, for networks whose
 *   internet access and failure domains belong to components rather than routes and zones.
 * - 6: `zone.ipv6AddressSpace` and `gateway.families`, for IPv6 at the detailed level.
 * - 7: the `encryption` trait: encryption at rest and customer-managed keys.
 * - 8: `endpoint.authentication` and the `authenticator` trait: callers that must sign in.
 * - 9: `zone.region` and `redundancy.region`, `global`, `replicas`, `replicaOf` and
 *   `replicaRegions`: regions as a second level of failure domains, and copies in them.
 * - 10: `forwarder.healthCheckField` and `forwarder.ordered`: forwarders that send traffic only
 *   to healthy targets, such as DNS failover.
 * - 11: the `backup` trait: backups, point-in-time recovery, retention and copies in other
 *   regions, kept by a component itself or by a backup plan that covers it.
 * - 12: `zone.defaultFilter`, the `members` rule peer and `gateway.translates`: filters that
 *   apply to members of a network without one of their own, and gateways that carry only
 *   components with public addresses.
 * - 13: `forwarder.healthChecks`: a forwarder that checks the health of every target, as DNS
 *   load balancers and global load balancers with health probes do.
 * - 14: the `controls` trait and control definitions in packs: settings such as encryption in
 *   transit or versioning that no analysis evaluates but requirements can check.
 * - 15: the `network-link` trait and the `connected` rule peer: peering connections and transit
 *   gateways that connect networks privately, routes to other networks, and rules for the
 *   networks a network is linked to.
 * - 16: links that attach to a hub, end on devices, learn their routes or cross the internet
 *   (`network-link.hub`, `ends`, a bindable `implicit`, `overInternet` and `transit`), and
 *   `router.propagates`: site-to-site VPNs and private lines to on-premises networks.
 * - 17: the `private-endpoint` trait, for private addresses of provider services inside a
 *   network, and the `key` trait, which marks the components that can be encryption keys.
 * - 18: `encryption.keyUsedBy`: services that use their customer-managed key with their own
 *   identity, so that their callers need no grant on it, as Azure services do.
 * - 19: `traffic-filter.priority`, which also evaluates the filters of one type on one
 *   component or zone together, and `zone.privateServiceAccess`, as with Private Google Access.
 * - 20: the `messaging` trait: whether each message goes to one receiver or to every receiver.
 * - 21: `endpoint.privateServiceAccess`, for endpoints that private service access does not
 *   reach, and `traffic-filter.zoneMembers`, for filters that apply to every component of the
 *   zones they target.
 * - 22: the `x-component-types` property-schema keyword: the types, categories or traits of
 *   the components a reference may name, such as a DNS record's targets.
 * - 23: `redundancy.reachedThrough`: managed services that clients reach through the zones they
 *   are placed in, such as a file system's mount targets.
 * - 24: `encrypted` on port definitions: whether traffic on the port is encrypted in transit.
 */
export const TRAIT_VOCABULARY_VERSION = 24;

/** Binds a trait parameter to a property of the component, for example its endpoint type. */
export const Binding = Type.Object({ property: PropertyName }, { additionalProperties: false });
export type Binding = Type.Static<typeof Binding>;

function bindable<T extends Type.TSchema>(schema: T) {
  return Type.Union([schema, Binding]);
}

const closed = { additionalProperties: false } as const;

export const VISIBILITIES = ["public", "private", "none"] as const;
export const GATEWAY_DIRECTIONS = ["both", "outbound-only"] as const;
export const FILTER_ATTACHMENTS = ["component", "zone", "self"] as const;
export const ENDPOINT_LOCATIONS = ["placement", "provider"] as const;
export const FILTER_DIRECTIONS = ["inbound", "outbound"] as const;
export const DELIVERIES = ["one-receiver", "every-receiver"] as const;
/** Rule peers that are keywords rather than ids or address ranges. */
export const PEER_KEYWORDS = ["any", "internet", "network", "connected", "members"] as const;

/**
 * A traffic filter rule that a type applies itself (`traffic-filter.baseRules`). Its peer is a
 * keyword or an IPv4 range, never a component id.
 */
export const BaseRule = Type.Object(
  {
    direction: Type.Enum([...FILTER_DIRECTIONS]),
    peer: Type.String({ minLength: 1 }),
    ports: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
    effect: Type.Optional(Type.Enum(["allow", "deny"])),
  },
  { additionalProperties: false },
);
export type BaseRule = Type.Static<typeof BaseRule>;

/**
 * Parameter schemas of the traits. Behavior is implemented per iteration (see the roadmap);
 * the parameters of traits without behavior yet may still change before it arrives.
 */
export const TraitParameters = {
  /** How a component can be called from outside. */
  endpoint: Type.Object(
    {
      visibility: bindable(Type.Enum([...VISIBILITIES])),
      /** Ports the endpoint listens on. Omitted: any port. */
      ports: Type.Optional(Type.Array(Name, { minItems: 1 })),
      /**
       * Where the endpoint is reached. `placement` (default): inside the zones the component is
       * placed in. `provider`: at a provider-managed service endpoint outside every zone, even
       * when the component is placed; placement then only affects the component's own outbound
       * traffic (for example a function attached to a private network).
       */
      via: Type.Optional(Type.Enum([...ENDPOINT_LOCATIONS])),
      /**
       * `false`: a zone's private service access (`zone.privateServiceAccess`) does not reach
       * the component, because its public endpoint is not one of the provider's APIs, as a
       * database's public IP address. Default: `true`.
       */
      privateServiceAccess: Type.Optional(Type.Boolean()),
      /**
       * Property with the id of the `authenticator` that callers must sign in with, such as a
       * user pool or an authorizer function. Unset: callers need not authenticate.
       */
      authentication: Type.Optional(Binding),
    },
    closed,
  ),
  /** Can authenticate the callers of other components' endpoints. */
  authenticator: Type.Object({}, closed),
  /**
   * Can be the customer-managed key of another component's `encryption`, as a KMS key is. Its
   * `access-controlled` levels say what a grant on it allows.
   */
  key: Type.Object({}, closed),
  /** Receives requests and forwards them to targets. */
  forwarder: Type.Object(
    {
      /** Array property with the routes. */
      routes: Binding,
      /** Field of a route that holds the target component id. Default: `target`. */
      targetField: Type.Optional(PropertyName),
      /** A route also authorizes the forwarder on its target, like an integration permission. */
      authorizes: Type.Optional(Type.Boolean()),
      /**
       * Boolean field of a route: the forwarder checks the target's health and stops sending it
       * traffic while it fails. A route without the field set to `true` is not checked.
       */
      healthCheckField: Type.Optional(PropertyName),
      /**
       * The forwarder checks the health of every route's target, as with endpoint monitoring
       * or a health probe for all origins. Default: false (only `healthCheckField` counts).
       */
      healthChecks: Type.Optional(bindable(Type.Boolean())),
      /**
       * Traffic goes to the first route, in order, whose target is healthy; the routes after it
       * are standbys (failover or priority routing). Otherwise traffic is spread over all
       * healthy routes. Default: false.
       */
      ordered: Type.Optional(bindable(Type.Boolean())),
    },
    closed,
  ),
  /** Has an identity that can be granted access. */
  principal: Type.Object(
    {
      /** Array property with the grants. */
      grants: Binding,
      /** Field of a grant that holds the resource component id. Default: `resource`. */
      resourceField: Type.Optional(PropertyName),
      /** Field of a grant that holds the access level. Default: `access`. */
      accessField: Type.Optional(PropertyName),
    },
    closed,
  ),
  /** Requires a grant, a resource policy or a public setting before others can use it. */
  "access-controlled": Type.Object(
    {
      /** Access levels a grant can name, and the actions each one allows. */
      levels: Type.Record(LevelName, Type.Array(Name, { minItems: 1 }), closed),
      /** Whether anonymous callers are allowed. */
      public: Type.Optional(bindable(Type.Boolean())),
      /** Actions anonymous callers may perform when public access is on. */
      publicActions: Type.Optional(Type.Array(Name, { minItems: 1 })),
    },
    closed,
  ),
  /** A network area that contains components. */
  zone: Type.Object(
    {
      /** IPv4 address space, for the detailed level. */
      addressSpace: Type.Optional(bindable(Type.String())),
      /**
       * IPv6 address space, for the detailed level. Optional: a zone without one (and whose
       * enclosing zones have none) has no IPv6 addresses.
       */
      ipv6AddressSpace: Type.Optional(bindable(Type.String())),
      /**
       * The failure domain the zone lies in, for example an availability zone. Zones placed in
       * it inherit it unless they declare their own.
       */
      failureDomain: Type.Optional(bindable(Type.String())),
      /**
       * The region the zone is in, a failure domain one level above `failureDomain`, for zones
       * such as networks. A zone without one is in the region of the zone it is placed in.
       */
      region: Type.Optional(bindable(Type.String())),
      /**
       * The provider routes traffic between the internet and components in the zone that have a
       * public endpoint, without router or gateway components (as with public IP addresses in
       * Azure). Zones placed in it inherit it.
       */
      directInternet: Type.Optional(bindable(Type.Boolean())),
      /**
       * A filter for the members of the zone's network that have no filter of `type` attached,
       * as a network's default security group: a filter of that type with these rules. The
       * rule peer `members` names the other components it applies to.
       */
      defaultFilter: Type.Optional(
        Type.Object({ type: TypeId, rules: Type.Array(BaseRule) }, closed),
      ),
      /**
       * Components placed in the zone reach the provider services of the zone's own pack
       * (components outside every zone) without a route or gateway, as with Private Google
       * Access. Filters still apply. Zones placed in it inherit it.
       */
      privateServiceAccess: Type.Optional(bindable(Type.Boolean())),
    },
    closed,
  ),
  /**
   * Connects networks to the internet. `both`: traffic may enter and leave. `outbound-only`:
   * connections may only be opened from inside (network address translation).
   */
  gateway: Type.Object(
    {
      direction: bindable(Type.Enum([...GATEWAY_DIRECTIONS])),
      /**
       * Array property with the ids of the zones the gateway is attached to. A gateway without it
       * belongs to the network of the zone it is placed in.
       */
      connects: Type.Optional(Binding),
      /**
       * Array property with the ids of the provider services (components outside every zone)
       * the gateway reaches privately, without the internet. A route whose destination is one of
       * them sends that traffic through the gateway.
       */
      services: Type.Optional(Binding),
      /**
       * The zones the gateway `connects` send their internet traffic through it without a
       * route, unless their router has an internet route (as with an Azure NAT gateway
       * associated with a subnet). An implicit `outbound-only` gateway reaches the internet
       * itself.
       */
      implicit: Type.Optional(Type.Boolean()),
      /**
       * The address families the gateway carries at the detailed level, for example `[4]` for a
       * NAT gateway that translates IPv4 only. Default: both.
       */
      families: Type.Optional(
        Type.Array(Type.Union([Type.Literal(4), Type.Literal(6)]), { minItems: 1 }),
      ),
      /**
       * The gateway translates private IPv4 addresses for the connections it carries to the
       * internet. With `false`, as with an AWS internet gateway, only components with a public
       * endpoint of their own open connections through it. Default: true.
       */
      translates: Type.Optional(bindable(Type.Boolean())),
    },
    closed,
  ),
  /**
   * Connects networks privately, as a peering connection, a transit gateway or a site-to-site
   * connection does. Any two of its networks can exchange traffic over it, but traffic does not
   * pass from one link to another, except between the links attached to one hub.
   */
  "network-link": Type.Object(
    {
      /**
       * Property with the id, or an array of the ids, of the networks the link connects. A zone
       * placed in another stands for its network. Without it, a link placed in a zone belongs to
       * that zone's network, as a virtual network gateway in its gateway subnet does.
       */
      networks: Type.Optional(Binding),
      /**
       * Property with the id of the link this link attaches to, such as the virtual private
       * gateway or transit gateway a VPN connection ends on. A hub and the links attached to it
       * act as one link; each network routes through the link that names it.
       */
      hub: Type.Optional(Binding),
      /**
       * Property with the id, or an array of the ids, of the devices the link ends on, such as
       * the firewall that terminates a VPN. Their own traffic filters apply to the traffic over
       * the link, routes may name them, and intents depend on them.
       */
      ends: Type.Optional(Binding),
      /**
       * The networks the link names learn the routes to the others, as Azure adds system routes
       * for a peering or BGP does. Default: false, so each side needs a route through the link.
       */
      implicit: Type.Optional(bindable(Type.Boolean())),
      /**
       * The link's traffic crosses the internet in an encrypted tunnel, as a site-to-site VPN's
       * does. Default: false.
       */
      overInternet: Type.Optional(bindable(Type.Boolean())),
      /**
       * The link's other networks may use the links attached to hubs of its first network, as
       * with gateway transit over an Azure peering. Default: false.
       */
      transit: Type.Optional(bindable(Type.Boolean())),
    },
    closed,
  ),
  /** Decides which gateway traffic leaving a zone uses. */
  router: Type.Object(
    {
      /**
       * Array property with the routes: objects with `destination` (`internet`, an address range,
       * a provider service or another network) and `gateway` (the id of a gateway or a network
       * link).
       */
      routes: Binding,
      /**
       * Array property with the ids of the zones the router serves. A zone without its own router
       * uses the router of the nearest zone it is placed in.
       */
      zones: Type.Optional(Binding),
      /**
       * Array property with the ids of the links whose routes the router learns, as an AWS route
       * table that propagates the routes of a virtual private gateway. Unset: none.
       */
      propagates: Type.Optional(Binding),
    },
    closed,
  ),
  /** Allows or denies traffic by source, destination and port. */
  "traffic-filter": Type.Object(
    {
      /** Stateful filters allow the return traffic of allowed connections. */
      stateful: Type.Boolean(),
      /** What the filter can be attached to; `self` filters traffic passing through it. */
      attachTo: Type.Array(Type.Enum([...FILTER_ATTACHMENTS]), { minItems: 1 }),
      /**
       * Array property with the rules, evaluated in order, the first match deciding: objects with
       * `direction` (`inbound` or `outbound`), `peer` (`any`, `internet`, `network`, an IPv4
       * range, or the id of a component, zone or filter), optional `ports` (port ids, numbers or
       * ranges; omitted: all ports) and optional `effect` (`allow`, the default, or `deny`).
       */
      rules: Type.Optional(Binding),
      /**
       * Rules the type applies after the component's own rules and before the default policy,
       * such as the default security rules of an Azure network security group.
       */
      baseRules: Type.Optional(Type.Array(BaseRule)),
      /** Array property with the ids of the components or zones the filter is attached to. */
      targets: Type.Optional(Binding),
      /**
       * Zones in `targets` stand for every component placed in them, at any depth, instead of
       * the zones themselves: the filter is one of each such component's own filters and is
       * evaluated with them, as a Google Cloud firewall rule without target tags applies to
       * every instance of its network. For filters that attach to components. Default: `false`.
       */
      zoneMembers: Type.Optional(Type.Boolean()),
      /**
       * Integer property with the filter's priority, lower first. Filters of one type attached
       * to the same component, or to the same zone, are evaluated as one: their rules together,
       * ordered by priority, then deny before allow, then by filter id and rule order. Without
       * a priority, the filters' priorities are equal.
       */
      priority: Type.Optional(Binding),
      /** What happens to traffic no rule matches. Default: deny in both directions. */
      default: Type.Optional(
        Type.Object(
          { inbound: Type.Enum(["allow", "deny"]), outbound: Type.Enum(["allow", "deny"]) },
          closed,
        ),
      ),
    },
    closed,
  ),
  /**
   * A private address of provider services inside a network, as an AWS interface endpoint or
   * an Azure private endpoint is. Placed in a zone, it serves the components of that zone's
   * network: their traffic to the services goes to it, and the filters on it and on its zone
   * apply, instead of the way out of the network.
   */
  "private-endpoint": Type.Object(
    {
      /** Property with the id, or the ids, of the services it reaches. */
      services: Binding,
      /**
       * Whether the services' names resolve to the endpoint inside the network (private DNS).
       * `false`: clients still use the services' public addresses. Default: `true`.
       */
      resolves: Type.Optional(bindable(Type.Boolean())),
    },
    closed,
  ),
  /**
   * How a component survives the loss of a failure domain. Without it, a component runs in
   * every zone it is placed in.
   */
  redundancy: Type.Object(
    {
      /**
       * The provider runs it across failure domains itself, for example a regional service.
       * `false`: the provider runs it in one failure domain.
       */
      managed: Type.Optional(bindable(Type.Boolean())),
      /**
       * `placement`: clients reach a managed component through the zones it is placed in, as
       * through a file system's mount targets, so it survives the loss of a failure domain only
       * when those zones span two or more.
       */
      reachedThrough: Type.Optional(Type.Literal("placement")),
      /**
       * Whether instances run in every zone the component is placed in. `false`: one instance
       * runs in one of them, as for a single virtual machine or a database without a standby.
       * Default: `true`.
       */
      spread: Type.Optional(bindable(Type.Boolean())),
      /**
       * Array property with the failure domains the component runs in, when the provider assigns
       * them per component rather than per zone (as with Azure availability zones). When set, it
       * is used instead of the failure domains of the zones it is placed in.
       */
      domains: Type.Optional(Binding),
      /** The region of a component that is not placed in a zone, such as a storage bucket. */
      region: Type.Optional(bindable(Type.String())),
      /** The provider runs it in many regions, as for a content delivery network. */
      global: Type.Optional(bindable(Type.Boolean())),
      /**
       * Array property with the ids of components that hold copies of this one, as with
       * replication to another bucket. Unset: no copies.
       */
      replicas: Type.Optional(Binding),
      /** Property with the id of the component this one is a copy of, as a read replica. */
      replicaOf: Type.Optional(Binding),
      /** Array property with regions that hold copies, as with multi-region tables. */
      replicaRegions: Type.Optional(Binding),
    },
    closed,
  ),
  /**
   * How the component's data is encrypted at rest. A customer-managed key is a component with
   * the `key` trait; whoever uses the data needs a grant on the key as well.
   */
  encryption: Type.Object(
    {
      /** Whether data at rest is encrypted. */
      atRest: bindable(Type.Boolean()),
      /**
       * Property with the id of the customer-managed key. Unset: a provider-managed key, which
       * needs no permission of its own.
       */
      key: Type.Optional(Binding),
      /**
       * Who uses the customer-managed key: `callers`, whoever reads or writes the data, who need
       * a grant on the key too (as with S3 and KMS); `service`, the service itself with its own
       * identity (as Azure services do), so its callers need none. Default: `callers`.
       */
      keyUsedBy: Type.Optional(Type.Enum(["callers", "service"])),
    },
    closed,
  ),
  /**
   * Keeps backups that the component's data can be restored from. With `covers`, the component
   * is a backup plan, and the settings apply to the components it covers instead.
   */
  backup: Type.Object(
    {
      /** Whether backups are taken. */
      enabled: bindable(Type.Boolean()),
      /** The data can be restored to any point in time within the retention period. */
      pointInTime: Type.Optional(bindable(Type.Boolean())),
      /** How many days backups are kept; 0 keeps none. */
      retentionDays: Type.Optional(bindable(Type.Integer({ minimum: 0 }))),
      /** Array property with the regions that hold copies of the backups. Unset: none. */
      copyRegions: Type.Optional(Binding),
      /**
       * Array property with the ids of the components a backup plan backs up. Unset: none. They
       * must be components whose types have this trait without `covers`.
       */
      covers: Type.Optional(Binding),
    },
    closed,
  ),
  /**
   * Settings that no analysis evaluates, such as encryption in transit or versioning: control
   * ids, defined by packs, mapped to whether the control is on. A control the trait does not
   * list is not modeled for the type.
   */
  controls: Type.Record(Name, bindable(Type.Boolean()), { ...closed, minProperties: 1 }),
  /** A set of equivalent instances. */
  group: Type.Object(
    {
      /**
       * Array property with the member component ids. An intent to or from the group stands for
       * every member. Without members, the group runs its instances in the zones it is placed
       * in.
       */
      members: Type.Optional(Binding),
      /**
       * Number of instances. A group without members that runs one instance runs in one
       * failure domain at a time, and one with none runs nowhere (the availability analysis).
       */
      size: Type.Optional(bindable(Type.Integer({ minimum: 0 }))),
    },
    closed,
  ),
  /** Holds messages for the components that receive them, as a queue, topic or stream does. */
  messaging: Type.Object(
    {
      /**
       * `one-receiver`: each message goes to one of the components that receive from it, as
       * with a queue's competing consumers. `every-receiver`: each of them gets every message,
       * as with a topic's subscriptions or a stream's readers.
       */
      delivery: bindable(Type.Enum([...DELIVERIES])),
    },
    closed,
  ),
};

export type TraitId = keyof typeof TraitParameters;

/** All trait ids, in vocabulary order. */
export const TRAIT_IDS = Object.keys(TraitParameters) as TraitId[];

export const Traits = Type.Object(
  {
    endpoint: Type.Optional(TraitParameters.endpoint),
    forwarder: Type.Optional(TraitParameters.forwarder),
    principal: Type.Optional(TraitParameters.principal),
    "access-controlled": Type.Optional(TraitParameters["access-controlled"]),
    zone: Type.Optional(TraitParameters.zone),
    gateway: Type.Optional(TraitParameters.gateway),
    router: Type.Optional(TraitParameters.router),
    "network-link": Type.Optional(TraitParameters["network-link"]),
    "private-endpoint": Type.Optional(TraitParameters["private-endpoint"]),
    "traffic-filter": Type.Optional(TraitParameters["traffic-filter"]),
    group: Type.Optional(TraitParameters.group),
    messaging: Type.Optional(TraitParameters.messaging),
    redundancy: Type.Optional(TraitParameters.redundancy),
    encryption: Type.Optional(TraitParameters.encryption),
    backup: Type.Optional(TraitParameters.backup),
    controls: Type.Optional(TraitParameters.controls),
    authenticator: Type.Optional(TraitParameters.authenticator),
    key: Type.Optional(TraitParameters.key),
  },
  closed,
);
export type Traits = Type.Static<typeof Traits>;

export function isTraitId(value: string): value is TraitId {
  return Object.hasOwn(TraitParameters, value);
}

/** What a bound property must look like. */
export type BindingExpectation =
  | { kind: "enum"; values: readonly string[] }
  | { kind: "boolean" }
  | { kind: "string" }
  | { kind: "integer" }
  | { kind: "references" }
  | { kind: "reference" }
  | { kind: "reference-or-references" }
  | { kind: "string-or-strings" }
  | { kind: "strings" }
  | {
      kind: "objects";
      fields: readonly { name: string; reference: boolean; boolean?: boolean }[];
    };

export interface BindingSlot {
  trait: TraitId;
  parameter: string;
  binding: Binding;
  expectation: BindingExpectation;
}

/** Lists the property bindings in a type's traits, with what each bound property must be. */
export function bindingSlots(traits: Traits): BindingSlot[] {
  const slots: BindingSlot[] = [];
  const add = (
    trait: TraitId,
    parameter: string,
    value: unknown,
    expectation: BindingExpectation,
  ) => {
    if (isBinding(value)) slots.push({ trait, parameter, binding: value, expectation });
  };
  const t = traits;
  if (t.endpoint) {
    add("endpoint", "visibility", t.endpoint.visibility, { kind: "enum", values: VISIBILITIES });
    add("endpoint", "authentication", t.endpoint.authentication, { kind: "reference" });
  }
  if (t.forwarder) {
    add("forwarder", "routes", t.forwarder.routes, {
      kind: "objects",
      fields: [
        { name: t.forwarder.targetField ?? "target", reference: true },
        ...(t.forwarder.healthCheckField === undefined
          ? []
          : [{ name: t.forwarder.healthCheckField, reference: false, boolean: true }]),
      ],
    });
    add("forwarder", "healthChecks", t.forwarder.healthChecks, { kind: "boolean" });
    add("forwarder", "ordered", t.forwarder.ordered, { kind: "boolean" });
  }
  if (t.principal) {
    add("principal", "grants", t.principal.grants, {
      kind: "objects",
      fields: [
        { name: t.principal.resourceField ?? "resource", reference: true },
        { name: t.principal.accessField ?? "access", reference: false },
      ],
    });
  }
  const accessControlled = t["access-controlled"];
  if (accessControlled) {
    add("access-controlled", "public", accessControlled.public, { kind: "boolean" });
  }
  if (t.zone) {
    add("zone", "addressSpace", t.zone.addressSpace, { kind: "string" });
    add("zone", "ipv6AddressSpace", t.zone.ipv6AddressSpace, { kind: "string" });
    add("zone", "failureDomain", t.zone.failureDomain, { kind: "string" });
    add("zone", "directInternet", t.zone.directInternet, { kind: "boolean" });
    add("zone", "region", t.zone.region, { kind: "string" });
    add("zone", "privateServiceAccess", t.zone.privateServiceAccess, { kind: "boolean" });
  }
  if (t.encryption) {
    add("encryption", "atRest", t.encryption.atRest, { kind: "boolean" });
    add("encryption", "key", t.encryption.key, { kind: "reference" });
  }
  if (t.backup) {
    add("backup", "enabled", t.backup.enabled, { kind: "boolean" });
    add("backup", "pointInTime", t.backup.pointInTime, { kind: "boolean" });
    add("backup", "retentionDays", t.backup.retentionDays, { kind: "integer" });
    add("backup", "copyRegions", t.backup.copyRegions, { kind: "strings" });
    add("backup", "covers", t.backup.covers, { kind: "references" });
  }
  for (const [control, value] of Object.entries(t.controls ?? {})) {
    add("controls", control, value, { kind: "boolean" });
  }
  if (t.redundancy) {
    add("redundancy", "managed", t.redundancy.managed, { kind: "boolean" });
    add("redundancy", "spread", t.redundancy.spread, { kind: "boolean" });
    add("redundancy", "domains", t.redundancy.domains, { kind: "string-or-strings" });
    add("redundancy", "region", t.redundancy.region, { kind: "string" });
    add("redundancy", "global", t.redundancy.global, { kind: "boolean" });
    add("redundancy", "replicas", t.redundancy.replicas, { kind: "references" });
    add("redundancy", "replicaOf", t.redundancy.replicaOf, { kind: "reference" });
    add("redundancy", "replicaRegions", t.redundancy.replicaRegions, { kind: "strings" });
  }
  if (t.gateway) {
    add("gateway", "direction", t.gateway.direction, { kind: "enum", values: GATEWAY_DIRECTIONS });
    add("gateway", "connects", t.gateway.connects, { kind: "references" });
    add("gateway", "services", t.gateway.services, { kind: "references" });
    add("gateway", "translates", t.gateway.translates, { kind: "boolean" });
  }
  const link = t["network-link"];
  if (link) {
    add("network-link", "networks", link.networks, { kind: "reference-or-references" });
    add("network-link", "hub", link.hub, { kind: "reference" });
    add("network-link", "ends", link.ends, { kind: "reference-or-references" });
    add("network-link", "implicit", link.implicit, { kind: "boolean" });
    add("network-link", "overInternet", link.overInternet, { kind: "boolean" });
    add("network-link", "transit", link.transit, { kind: "boolean" });
  }
  const privateEndpoint = t["private-endpoint"];
  if (privateEndpoint) {
    add("private-endpoint", "services", privateEndpoint.services, {
      kind: "reference-or-references",
    });
    add("private-endpoint", "resolves", privateEndpoint.resolves, { kind: "boolean" });
  }
  if (t.router) {
    add("router", "routes", t.router.routes, {
      kind: "objects",
      fields: [
        { name: "destination", reference: false },
        { name: "gateway", reference: true },
      ],
    });
    add("router", "zones", t.router.zones, { kind: "references" });
    add("router", "propagates", t.router.propagates, { kind: "references" });
  }
  const filter = t["traffic-filter"];
  if (filter) {
    add("traffic-filter", "rules", filter.rules, {
      kind: "objects",
      fields: [
        { name: "direction", reference: false },
        { name: "peer", reference: false },
      ],
    });
    add("traffic-filter", "targets", filter.targets, { kind: "references" });
    add("traffic-filter", "priority", filter.priority, { kind: "integer" });
  }
  if (t.messaging) {
    add("messaging", "delivery", t.messaging.delivery, { kind: "enum", values: DELIVERIES });
  }
  if (t.group) {
    add("group", "members", t.group.members, { kind: "references" });
    add("group", "size", t.group.size, { kind: "integer" });
  }
  return slots;
}

export function isBinding(value: unknown): value is Binding {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { property?: unknown }).property === "string"
  );
}

/** Describes an expectation in English, for findings. */
export function describeExpectation(expectation: BindingExpectation): string {
  switch (expectation.kind) {
    case "enum":
      return `a string with values from: ${expectation.values.join(", ")}`;
    case "boolean":
      return "a boolean";
    case "string":
      return "a string";
    case "integer":
      return "an integer";
    case "references":
      return "an array of component references";
    case "reference":
      return "a component reference";
    case "reference-or-references":
      return "a component reference or an array of them";
    case "string-or-strings":
      return "a string or an array of strings";
    case "strings":
      return "an array of strings";
    case "objects":
      return expectation.fields.length === 0
        ? "an array of objects"
        : `an array of objects with the fields ${expectation.fields
            .map((field) =>
              field.reference
                ? `${field.name} (component reference)`
                : field.boolean
                  ? `${field.name} (boolean)`
                  : field.name,
            )
            .join(", ")}`;
  }
}
