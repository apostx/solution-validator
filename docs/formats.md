# Formats

> **Status:** Implemented in 0.x (initial). The formats may still change while the version is below 1.0; [versioning.md](versioning.md) says how each version number changes. JSON Schemas: [`schemas/solution.schema.json`](../schemas/solution.schema.json), [`schemas/pack.schema.json`](../schemas/pack.schema.json) and [`schemas/task.schema.json`](../schemas/task.schema.json), also exported by the package (`solution-validator/schemas/*.json`).

This document describes the implemented JSON formats. The reasoning behind them is in [design.md](design.md) and [component-model.md](component-model.md).

## Solution

```json
{
  "schemaVersion": 1,
  "packs": ["core", "aws"],
  "components": [
    { "id": "users", "type": "core.internet" },
    { "id": "orders-fn", "type": "aws.lambda", "label": "Orders",
      "properties": { "permissions": [{ "resource": "orders-table", "access": "read-write" }] },
      "meta": { "points": 2 } },
    { "id": "orders-table", "type": "aws.dynamodb" }
  ],
  "intents": [
    { "id": "i1", "from": "orders-fn", "to": "orders-table", "action": "write" }
  ],
  "meta": {}
}
```

| Field | Meaning |
|---|---|
| `schemaVersion` | Always `1` for this format. |
| `packs` | Ids of the packs the solution needs. Packs they require are included automatically. |
| `components[].id` | Unique among components and intents. Letters, digits, `_`, `.` and `-`. |
| `components[].type` | A type id from a listed pack, for example `aws.lambda`. |
| `components[].label` | Optional display name. |
| `components[].placement` | Optional ids of the zones the component is placed in. Only components with the `zone` trait are zones. |
| `components[].properties` | Values for the properties the type defines. Unset properties stay unset; they are not filled with defaults. |
| `components[].roles` | Optional role tags the solver gives the component, such as `orders-store`, so that a task can select it by purpose (lowercase kebab case, unique). The library does not interpret them otherwise. |
| `intents[]` | "`from` must be able to reach `to`" for an `action` (for example `invoke`, `write`), a `port` (a symbolic name such as `https`, or a number), or both. |
| `meta` | Free-form consumer data on the solution, components and intents. The library never interprets it. |

`parseSolution(input, registry)` checks the structure against the schema and returns `{ ok: true, model }` or `{ ok: false, findings }`. It accepts an object or JSON text and never throws for invalid input. The `model-validity` analysis then checks what the schema cannot: packs, unique ids, known types, property values, references, placement, actions and ports.

## Pack

```json
{
  "id": "aws",
  "version": "0.1.0",
  "label": "Amazon Web Services",
  "vocabulary": 1,
  "requires": { "core": "^0.1.0" },
  "categories": [],
  "actions": [],
  "ports": [],
  "controls": [],
  "types": []
}
```

| Field | Meaning |
|---|---|
| `id` | The pack's namespace: lowercase kebab case. |
| `version` | The pack's own semantic version. Results list the versions used. |
| `vocabulary` | The trait vocabulary version the pack needs. Loading fails if the library provides an older one. |
| `requires` | Packs this pack builds on, with an exact version or a caret range. A pack sees its own definitions and those of the packs it requires, transitively. |
| `categories`, `actions`, `ports`, `controls` | Definitions with `id`, `label` and optional `description`. Ports also have `protocol` (`tcp` or `udp`) and `port`, and may say whether their traffic is `encrypted` (vocabulary 24): `true` for TLS ports such as `https`, `false` for ports such as `http`, unset when it depends on the server, as for database ports. An action may have `flow: "reverse"`: the data moves from the intent's target to its source, although the source opens the connection (the core action `receive`). Controls are settings that no analysis evaluates but `configured` requirements check, such as the core controls `encryption-in-transit`, `versioning`, `access-logging`, `deletion-protection`, `web-application-firewall`, `dead-letter-queue` and `rotation`; types declare them with the `controls` trait. |
| `types` | Component type definitions (below). |
| `terraform` | Optional: the Terraform `providers` (with `source` and empty configuration `blocks`) and input `variables` (`description`, `type`) the type mappings use. See [Terraform export](#terraform-export). |

**Namespaces.** Type ids are `<pack>.<name>`. Category, action, port and control ids are unprefixed only in the `core` pack (`invoke`, `https`); other packs prefix theirs (`aws.publish`). Defining an id twice, in one pack or across packs, is an error, never an override.

`createRegistry(packs)` validates the packs and throws a `RegistryError` whose `findings` list every problem.

### Type definitions

```json
{
  "id": "aws.s3",
  "label": "S3 bucket",
  "category": "data-store",
  "traits": {
    "endpoint": { "visibility": "public", "ports": ["https"] },
    "access-controlled": {
      "levels": { "read": ["read"], "write": ["write"], "read-write": ["read", "write"] },
      "public": { "property": "publicAccess" },
      "publicActions": ["read"]
    }
  },
  "accepts": [
    { "from": { "category": "compute" }, "actions": ["read", "write"] },
    { "from": { "category": "external" }, "actions": ["read"], "ports": ["https"] }
  ],
  "properties": {
    "publicAccess": { "type": "boolean", "default": false }
  },
  "required": [],
  "meta": {}
}
```

- **`traits`** compose behavior from the trait vocabulary. Each trait has a parameter schema (see `TraitParameters` in the library and the pack schema).
- **Bindings.** A trait parameter can be a fixed value or `{ "property": "<name>" }`, which takes the value from the component's property. The registry checks that the bound property fits the parameter. For example, `forwarder.routes` must be bound to an array of objects whose `target` field is a component reference.
- **`accepts`** lists the interactions the type accepts. An intent matches a rule when its source matches `from` (by `type`, `category` and/or `trait`; omitted means any source), the rule's `actions` include the intent's action (if the intent states one), and the rule's `ports`, if listed, include the intent's port. A rule without `ports` does not restrict the port; which ports a component listens on is the `endpoint` trait's concern. A numeric port matches a port id with that number. A type without `accepts` makes the check undecidable; `"accepts": []` accepts nothing.
- **`properties`** use a subset of JSON Schema: `string` (with `enum`, `minLength`, `maxLength`, `pattern`), `number`, `integer`, `boolean`, arrays of those or of objects, and objects whose fields are scalars or arrays of scalars. Objects are closed. `default` documents the value the `pack-defaults` assumption policy uses. `"x-component-ref": true` marks a string as a component id; references are checked. `"x-component-types"` on such a string (vocabulary 22) limits the components it may name to those of the listed `types`, `categories` or `traits`, any of them, for example `{ "types": ["aws.alb", "aws.api-gateway"] }` for a DNS record's targets. The registry checks that they exist in the pack or the packs it requires. A reference to another component is `NETWORK_REFERENCE_INVALID`, and a forwarder's route to it counts as no route (`ROUTE_TARGET_NOT_ALLOWED`), in the access analysis and in `failover`. Consumers can read the lists from the type's property schemas, for example to offer only allowed targets.
- **`required`** lists properties every component of the type must set. Most properties are optional: a missing property limits what can be decided but does not make the model invalid.

### Trait parameters

The current trait vocabulary is version 24; the history follows the table.

| Trait | Parameters |
|---|---|
| `endpoint` | `visibility`: `public`, `private` or `none` (bindable); `ports`: port ids it listens on (omitted: any); `via`: `placement` (default) or `provider`, see below; `authentication`: binding to the id of the `authenticator` its callers must sign in with (unset: none; another component: `NETWORK_REFERENCE_INVALID`); `privateServiceAccess` (boolean, default true): `false` when a zone's private service access does not reach the endpoint, as for a database's public IP address |
| `forwarder` | `routes`: binding to the routes array; `targetField` (default `target`); `authorizes`: a route also authorizes the forwarder on its target; `healthCheckField`: a boolean field of a route, `true` when the forwarder checks the target's health and stops sending it traffic while it fails (a route without it is not checked); `healthChecks` (bindable boolean, default false): the forwarder checks the health of every route's target, as with endpoint monitoring or a health probe for all origins; `ordered` (bindable boolean, default false): traffic goes to the first route whose target is healthy, and the routes after it are standbys (failover routing), rather than to all healthy routes |
| `principal` | `grants`: binding to the grants array; `resourceField` (default `resource`); `accessField` (default `access`) |
| `access-controlled` | `levels`: access level → actions it allows; `public`: anonymous access (bindable boolean); `publicActions`: actions allowed when public |
| `zone` | `addressSpace` (bindable string, detailed level); `failureDomain` (bindable string): the failure domain the zone is in, such as an availability zone; `directInternet` (bindable boolean): the provider routes internet traffic to and from public endpoints in the zone without gateway components, see below; `ipv6AddressSpace` (bindable string, detailed level); `region` (bindable string): the region of the zone, the failure domain one level up (a VPC, a virtual network, an on-premises site); a zone without one is in the region of the zone it is placed in; `defaultFilter`: `{ type, rules }`, a filter of that `traffic-filter` type with these rules (peers are keywords or address ranges) for the components in the zone that have no filter of that type attached, as a VPC's default security group (see below); `privateServiceAccess` (bindable boolean): components in the zone reach the provider services of the zone's own pack without a route or gateway, as with Private Google Access; the nearest zone that declares it decides |
| `gateway` | `direction`: `both` or `outbound-only` (bindable); `connects`: binding to the zones it is attached to (without it, the gateway belongs to the network of the zone it is placed in); `services`: binding to the provider services it reaches privately; `implicit`: the zones it connects use it for internet traffic without a route; `families`: the address families it carries, `[4]`, `[6]` or both (default); `translates` (bindable boolean, default true): with `false`, the gateway does not translate private IPv4 addresses, so only components with a public endpoint of their own open connections to the internet through it, as through an AWS internet gateway (see below) |
| `router` | `routes`: binding to routes `{ destination, gateway }`, where the destination is `internet`, an IPv4 range, the id of a service, or the id of another network or a zone in it, and the gateway is a `gateway` or a `network-link` (otherwise `NETWORK_REFERENCE_INVALID`); `zones`: binding to the zones it serves; `propagates`: binding to the network links whose routes the router learns, as an AWS route table with route propagation (unset: none) |
| `network-link` | `networks`: binding to the network, or the networks, it connects (a zone placed in another stands for its network; without it, a link placed in a zone belongs to that zone's network, as an Azure virtual network gateway in its gateway subnet); `hub`: binding to the link it attaches to, which must not have a hub of its own (a VPN connection on a virtual private gateway or transit gateway); `ends`: binding to the devices it ends on, such as the firewall that terminates a VPN, which must be in or attached to one of its networks (unset: none); `implicit` (bindable, default false): the networks it names learn the routes to the others, as Azure adds the routes for a peering or BGP does; `overInternet` (bindable, default false): its traffic crosses the internet in an encrypted tunnel, as a VPN's does; `transit` (bindable, default false): its other networks may use the links attached to hubs of its first network (Azure gateway transit). A link needs two different networks, or one when it attaches to a hub or links attach to it (`LINK_NETWORKS_INVALID`). See [linked networks](#access-checks-logical-level) |
| `traffic-filter` | `stateful`; `attachTo`: `component`, `zone` and/or `self`; `rules`: binding to the rules (below); `baseRules`: rules of the type itself, checked after the component's rules (their peers are keywords or address ranges); `targets`: binding to what it is attached to; `zoneMembers` (boolean, default false): zones in `targets` stand for every component placed in them, at any depth, so that the filter is one of their own filters (for filters that attach to components; otherwise a component-only filter that targets a zone is `NETWORK_REFERENCE_INVALID`); `priority`: binding to an integer property, the filter's priority when filters of its type are evaluated together (lower first); `default`: `{ inbound, outbound }` of `allow` or `deny` (default: deny) |
| `group` | `members`: binding to component references; `size` (bindable integer): the number of instances of a group without members; one instance runs in one failure domain at a time and none runs nowhere (see Availability) |
| `messaging` | `delivery` (bindable): `one-receiver`, each message goes to one of the components that receive from it, as with a queue's competing consumers; `every-receiver`, each of them gets every message, as with a topic's subscriptions or a stream's readers. Read by the `everyMessage` option of `reachable` requirements. |
| `redundancy` | `managed` (bindable boolean): `true`, the provider spreads the component across failure domains; `false`, it runs in one; `reachedThrough: "placement"` (vocabulary 23): clients reach a managed component through the zones it is placed in, as a file system through its mount targets, so it is `managed` only when they span two or more failure domains (`REACHED_THROUGH`), `single` in one (`REACHED_IN_ONE_DOMAIN`) and `undecidable` when it is not placed; `spread` (bindable boolean, default `true`): `false` means one instance runs in only one of the zones it is placed in; `domains`: binding to the component's own list of failure domains, used instead of its zones'; `region` (bindable string): the region of a component that is not placed; `global` (bindable boolean): the provider runs it in many regions; `replicas`: binding to the ids of components that hold copies; `replicaOf`: binding to the id of the component it is a copy of; `replicaRegions`: binding to regions that hold copies. Copies must be of the same type (`NETWORK_REFERENCE_INVALID`); unset relations mean no copies |
| `encryption` | `atRest` (bindable boolean): data at rest is encrypted; `key`: binding to the id of a customer-managed key. Unset key: a key the provider manages, which needs no grant of its own. The key must have the `key` trait and, when the component is `access-controlled`, control some of the same actions; otherwise `NETWORK_REFERENCE_INVALID`. A component that controls no actions, such as a database whose clients sign in with its own credentials, can use any key. A store or a function that controls the same actions is not a key. `keyUsedBy`: `callers` (default), whoever reads or writes the data, who need a grant on the key too, as with S3 and KMS; or `service`, the service itself with its own identity, as Azure services do, so callers need no grant on the key. |
| `backup` | `enabled` (bindable boolean): backups are taken; `pointInTime` (bindable boolean): restores to any point in time within the retention (absent: none); `retentionDays` (bindable integer): how long backups are kept, 0 keeping none; `copyRegions`: binding to the regions that hold copies of the backups; `covers`: binding to the ids of the components a backup plan backs up, whose types must have the trait without `covers` (`NETWORK_REFERENCE_INVALID`). With `covers`, the settings apply to the covered components rather than the plan. Unset relations (`copyRegions`, `covers`) mean none |
| `authenticator` | No parameters. The component can authenticate the callers of other endpoints, such as a user pool or an authorizer function. |
| `key` | No parameters. The component can be another component's customer-managed key (`encryption.key`), as a KMS key can; its `access-controlled` levels say what a grant on it allows. |
| `private-endpoint` | `services`: binding to the service, or the services, it reaches: components with an endpoint outside every zone (otherwise `NETWORK_REFERENCE_INVALID`); `resolves` (bindable boolean, default `true`): the services' names resolve to it inside its network (private DNS). Placed in a zone, it gives the services a private address in that zone's network, as an AWS interface endpoint or an Azure private endpoint does; see [private endpoints](#access-checks-logical-level) |
| `controls` | Control id → whether the control is on (bindable boolean), for example `{ "encryption-in-transit": true, "versioning": { "property": "versioning" } }`. The ids must be controls a visible pack defines. A control the trait does not list is not modeled for the type. No analysis reads them; `configured` requirements do. |

Vocabulary 2 added `endpoint.via`, `router.zones` and `traffic-filter.targets`, removed `group.zones` (placement says where a group runs), and gave the network traits their behavior. Vocabulary 3 added `gateway.services`. Vocabulary 4 added `zone.failureDomain` and the `redundancy` trait for the [availability analysis](#availability). Vocabulary 5 added `zone.directInternet`, `gateway.implicit`, `traffic-filter.baseRules`, the `network` rule peer, a bindable `redundancy.managed` and `redundancy.domains`, for networks such as Azure's, where public IP addresses, subnet associations and per-resource availability zones decide what zones and routes decide elsewhere. Vocabulary 6 added `zone.ipv6AddressSpace` and `gateway.families` for IPv6 at the [detailed level](#detailed-level). Vocabulary 7 added the `encryption` trait. Vocabulary 8 added `endpoint.authentication` and the `authenticator` trait. Vocabulary 9 added `zone.region` and `redundancy.region`, `global`, `replicas`, `replicaOf` and `replicaRegions`. Vocabulary 10 added `forwarder.healthCheckField` and `forwarder.ordered`. Vocabulary 11 added the `backup` trait. Vocabulary 12 added `zone.defaultFilter`, the `members` rule peer and `gateway.translates`. Vocabulary 13 added `forwarder.healthChecks`. Vocabulary 14 added the `controls` trait and control definitions in packs. Vocabulary 15 added the `network-link` trait, routes to other networks and the `connected` rule peer. Vocabulary 16 added `network-link.hub`, `ends`, `overInternet` and `transit`, a bindable `network-link.implicit`, a single network in `network-link.networks`, `router.propagates`, and a single failure domain in `redundancy.domains`, for site-to-site VPNs, private lines and WAN links. Vocabulary 17 added the `private-endpoint` and `key` traits: private addresses of provider services inside a network, and the components that can be encryption keys. Vocabulary 18 added `encryption.keyUsedBy`. Vocabulary 19 added `traffic-filter.priority`, which also evaluates filters of one type on one component or zone together, and `zone.privateServiceAccess`. Vocabulary 20 added the `messaging` trait. Vocabulary 21 added `endpoint.privateServiceAccess` and `traffic-filter.zoneMembers`. Vocabulary 22 added the `x-component-types` property-schema keyword. Vocabulary 23 added `redundancy.reachedThrough`. Vocabulary 24 added `encrypted` on port definitions. Packs declare the version they need, for example `"vocabulary": 24`.

**Traffic filter rules** are objects, checked in order; the first rule that matches the traffic's direction, peer and ports decides, and the `default` policy decides when none matches:

| Field | Meaning |
|---|---|
| `direction` | `inbound` or `outbound`, seen from what the filter protects |
| `peer` | `any`; `internet` (anything outside the protected side's network); `network` (anything inside it); `connected` (anything inside it or in a network a link connects to it directly, like Azure's VirtualNetwork service tag); `members` (the components the filter applies to, as a security group that allows traffic from itself; for a default filter, the other components it applies to); the id of a component, a zone (anything placed in it, at any depth) or a filter (anything it is attached to); or an IPv4 range such as `10.0.0.0/16` (see [the detailed level](#detailed-level)) |
| `ports` | Port ids (`https`), port numbers (`"443"`) or ranges (`"1024-65535"`). Omitted: all ports |
| `effect` | `allow` (default) or `deny` |

Stateless filters (`stateful: false`) also check the return traffic in the opposite direction, on any port, so they need a rule without `ports` for the replies.

## Analysis result

```ts
const result = analyze(model, {
  level: "logical", // default
  analyses: ["model-validity", "connection-validity", "access"], // default: all for the level
  assumptions: "strict", // default; or "pack-defaults"
});
```

`access` always brings `connection-validity` along, which reports compatibility failures and unconnected components. Under `strict`, an unset property that a verdict depends on makes it `undecidable`. Under `pack-defaults`, the property's documented `default` is used, and every such assumption is listed in the access report and in the evidence.

| Field | Meaning |
|---|---|
| `library` | Name and version of the library that produced the result. |
| `vocabulary` | The trait vocabulary version. |
| `packs` | The packs the solution uses, with versions, sorted by id. |
| `options` | The effective level and analyses. |
| `analyses[]` | One report per analysis, in a fixed order (below). |

Findings and evidence codes are described in [finding-codes.md](finding-codes.md). Lists are sorted by stable keys, so the same input and options always give the same JSON.

### Reports

| Analysis | Report fields |
|---|---|
| `model-validity` | `valid` (no error findings), `findings` |
| `connection-validity` | `intents` (one verdict per intent, sorted by id), `summary` (count per verdict), `findings` |
| `access` | `intents` (with every check that applies, and `network`, see below), `summary`, `exposure` (one fact per component with an endpoint, sorted by id), `assumptions` (pack defaults used), `findings` |
| `address-plan` | `zones` (address space and size per zone, sorted by id), `findings`; detailed level only |
| `availability` | `components` (one fact per running component, sorted by id), `findings`; see [Availability](#availability) |

An intent verdict has the shape below. A verdict is never a boolean: `pass` is proven from the data, `fail` is disproven, and `undecidable` means the data, the packs or the supported analyses are not enough. A check's evidence says why.

```json
{
  "intent": "i2",
  "verdict": "pass",
  "checks": [
    {
      "check": "compatibility",
      "verdict": "pass",
      "evidence": [
        {
          "code": "ACCEPTED",
          "params": { "fromType": "aws.api-gateway", "toType": "aws.lambda", "purpose": "invoke", "rule": 0 },
          "message": "aws.lambda accepts invoke from aws.api-gateway (accepts rule 0)."
        }
      ]
    }
  ]
}
```

`connection-validity` runs the compatibility check. It is `undecidable` when an end of the intent, a type, the action, the port or the purpose is missing (the `model-validity` findings say why), or when the target's type declares no `accepts` rules.

It also reports components that nothing connects to the rest of the solution (`COMPONENT_UNCONNECTED`, a warning), such as a forgotten function or a security group attached to nothing. A component whose type has an `endpoint` or is a `principal` is connected when an intent names it or another such component refers to it (an API's route, a store's key, an endpoint's authenticator); a filter, a zone or a backup plan that refers to it does not count. Any other component (a zone, a filter, a router, a gateway, a backup plan) is connected when it refers to another component, another component refers to it, or it is placed in a zone or holds one.

### Access checks (logical level)

`access` runs the checks that apply to an intent from A to B and combines them: `fail` if any fails, otherwise `undecidable` if any is, otherwise `pass`.

| Check | Applies when | Decides |
|---|---|---|
| `compatibility` | always | B's type accepts the intent from A's type. |
| `forwarding` | A is a `forwarder` | One of A's routes targets B. |
| `connectivity` | B has an `endpoint` | See below. If B lists `ports`, the intent's port must be one of them. |
| `authorization` | B is `access-controlled` | Allowed if A is a forwarder that `authorizes` its routes and routes to B; or A is a `principal` with a grant on B whose access level allows the action; or B's `public` access is on and `publicActions` includes the action. If B is encrypted with a customer-managed key that controls the action, a grant must also be on the key and allow the action (`KEY_GRANT_MISSING`, finding `ACCESS_KEY_PERMISSION_MISSING`); a forwarder's route covers the key too (`KEY_COVERED_BY_ROUTE`), because the route stands for the role it calls the target with, such as an API Gateway integration's execution role, and has no grants of its own to check; a function behind the route uses its own role, so it needs a grant on the key. Public access cannot use a key (`KEY_NOT_PUBLIC`). An intent without an action is `undecidable` here. |

**Connectivity.** A component's position is the zone it is placed in; components without placement are outside every zone (the internet, and provider services such as object storage). The outermost zone of a position is its network.

- **Same network:** public and private endpoints are reachable through the local routes.
- **Linked networks:** a `network-link` that names both networks carries traffic between them privately, to public and private endpoints (`NETWORKS_LINKED`). Unless the link is `implicit`, the source's zone needs a route to the target's network through the link (`LINK_ROUTE_MISSING`) and the target's zone a route back to the source's network, for the replies (`LINK_RETURN_ROUTE_MISSING`). A route's destination matches when it names the other network or a zone that contains the other side, or is `0.0.0.0/0`; other address ranges are compared at the detailed level only (`LINK_ROUTE_NEEDS_DETAILED`). Links are not transitive: two networks that are both linked to a third, but not to each other, are not connected (`LINK_NOT_TRANSITIVE`); a transit gateway is one link, so all its networks are connected. A public endpoint in a linked network may also be reached through the internet; one way that works is enough. The traffic filters apply as between networks: the peer `internet` covers linked networks, `network` does not, and `connected` does.
- **Hubs:** a hub and the links attached to it (`hub`) act as one link: all their networks reach each other (`NETWORKS_LINKED_BY_HUB`), as a VPC and the sites of the VPN connections on its virtual private gateway do. Each network routes through the link that names it: the VPC through the virtual private gateway, the site through the VPN connection. A route may also name a device the link ends on in that network, and a router that `propagates` the link's routes has them (`ROUTE_PROPAGATED`). A link that learns its routes (`implicit`, for example a connection with BGP) needs none on its side. The `self` filters of the devices a link ends on apply to its traffic (`LINK_ENDS_ON`): inbound for traffic entering the device's network, outbound for traffic leaving it. With gateway transit (`transit`), a peering's other networks reach the networks of the links attached to its first network's hubs, but not each other through them.
- **VPNs:** traffic over a link with `overInternet` is encrypted but crosses the internet (`LINK_OVER_INTERNET`).
- **Implicit gateways and direct internet access:** when the zone's router has no internet route (or there is no router), a gateway with `implicit` that `connects` the zone, or a zone it is placed in, carries its internet traffic; an implicit `outbound-only` gateway reaches the internet itself. In a zone with `directInternet` (or placed in one), a component with a public endpoint reaches the internet and is reached from it through its own address; inbound traffic to it does not depend on routes. A component without a public endpoint there needs an internet route or an implicit gateway to open connections (`NO_PUBLIC_ADDRESS`).
- **Gateways that do not translate addresses:** a `both` gateway with `translates: false` carries IPv4 connections that a component opens to the internet only if the component has a public endpoint of its own; an endpoint the provider serves (`via: provider`, as for a function attached to a network) does not count. Otherwise the connection needs an `outbound-only` gateway, which translates (`GATEWAY_NEEDS_PUBLIC_ADDRESS`). Traffic an outbound-only gateway already translated, and IPv6 traffic, are not limited.
- **Private endpoints:** a component in a network reaches a service outside every zone through a `private-endpoint` in the same network that lists the service and whose name resolves to it (`PRIVATE_ENDPOINT`), whatever other way out the network has: an interface endpoint takes the place of a NAT gateway. The traffic stays in the network: the source's outbound filters and the endpoint's inbound filters (the security groups attached to it, or its network's default one, and its zone's filters) apply, with the endpoint as the peer, and one of its placements that allows it is enough. An endpoint that does not resolve (`resolves: false`, private DNS off) is not used (`PRIVATE_ENDPOINT_NOT_RESOLVED`). Components in other networks, even linked ones, do not use it.
- **Services without public network access:** a service outside every zone with a `private` endpoint, such as a storage account whose public network access is off, is reached only through a private endpoint (`SERVICE_PRIVATE`); components outside every network, the internet and other providers' services cannot reach it.
- **Private service access:** a component in a zone with `privateServiceAccess` (or placed in one) reaches the services outside every zone that its zone's pack defines without a route or gateway (`PRIVATE_SERVICE_ACCESS`), as with Private Google Access; the traffic is private, and the filters still apply. Other providers' services, the internet and services whose type sets `endpoint.privateServiceAccess: false` still need a way out (`PRIVATE_SERVICE_ACCESS_EXCLUDED`).
- **Private service routes:** traffic from a network to a service outside it uses a route whose destination is that service, if the zone's router has one; its gateway must be attached to the network and list the service in `services`. No internet route is needed then.
- **Between networks that no link connects, or with the outside:** the endpoint must be public. A source inside a network needs a route to the internet in its router: through a `both` gateway attached to its network, or through an `outbound-only` gateway placed in a zone that itself routes to a `both` gateway. A target inside a network needs a route to the internet through a `both` gateway; `outbound-only` gateways do not let traffic in. A zone without a router uses the router of the nearest zone it is placed in; with none, it only has local routes.
- **Traffic filters on the way:** the filters attached to the source and to the target, and the zone filters of every zone the traffic leaves or enters, must allow it; `self` filters on a gateway the traffic passes apply too. A source or target in a zone with a `defaultFilter` (or placed in one) that has no filter of that type attached gets the default filter instead (`DEFAULT_FILTER_APPLIES`); its rules are checked in order, then the type's `default` policy applies. Filters of one type attached to the same component, or to the same zone, are evaluated as one filter (`FILTERS_COMBINED`): the rules of all of them, ordered by `priority` (lower first; filters without one have equal priorities), then deny before allow, then by filter id and rule order; the first match decides, then the type's base rules and `default` policy apply. So traffic passes two AWS security groups on one instance when either allows it, and Google Cloud firewall rules apply by priority. A `zoneMembers` filter that targets a zone is one of the own filters of every component placed in it, so it is evaluated with the filters attached to the component itself. Filters at different places, such as a network security group on a subnet and one on a network interface, must each allow the traffic.
- **`none`:** reachable only through a forwarder whose routes target B.
- **`via: provider`:** the endpoint is reached at the provider's service endpoint, outside every zone, even when the component is placed. Its placement then only decides its own outbound traffic, as for a function attached to a private network, and the traffic filters attached to it, such as a function's security groups, apply only to that traffic, not to its invocations.
- **Several placements and groups:** a component placed in several zones, and a group with `members`, stand for every placement or member; each combination must pass.
- **Undecidable:** under `strict`, unset routes, targets or rules; an invalid placement; a filter that limits ports when the intent states no port and the endpoint lists none.

**Exposure.** A component is `exposed` when an anonymous caller from outside can reach and use it: its endpoint is public, it is reachable from outside (inside a network, on at least one port through a `both` gateway and the filters; `ports` lists which), and it does not control access or its public access is on (`actions` lists what is allowed, without the actions that need a customer-managed key). An endpoint whose callers must authenticate is `not-exposed` (`AUTHENTICATION_REQUIRED`). Otherwise it is `not-exposed`. Unset settings make it `undecidable` under `strict`. Components of the `external` category stand for the outside parties themselves and are not listed.

```json
{ "component": "uploads", "exposure": "exposed", "actions": ["read"], "evidence": [ … ] }
```

**How traffic goes.** Each intent whose connectivity check does not fail has `network`: `private` when its traffic stays off the internet, `internet` otherwise. Traffic is private when both ends are in the same network, when it goes over a network link that does not cross the internet (a VPN does: `overInternet`), when a route sends it to a provider service through a gateway that serves the service (a gateway VPC endpoint: `PRIVATE_SERVICE_ROUTE`), when it reaches the service through a private endpoint (`PRIVATE_ENDPOINT`) or its zone's private service access (`PRIVATE_SERVICE_ACCESS`), or when a forwarder hands it to a component without an endpoint (`ENDPOINT_FORWARDED`). Everything else goes through the internet: through an internet or NAT gateway, to a public endpoint outside every network, and between components outside every network, which use public endpoints (a function that is not attached to a network and writes to a bucket). With several ends (groups, components in several zones) or address families, one way through the internet makes the intent `internet`, as traffic may take it. The `private` option of `reachable` uses it.

## Detailed level

`analyze(model, { level: "detailed" })` uses concrete values as well. It is a static feasibility check of the planned configuration; it does not simulate runtime behavior. It supports IPv4 and IPv6.

| What | Detailed behavior |
|---|---|
| Address spaces | A zone's `addressSpace` (for example a VPC's `cidrBlock`) is an IPv4 range, and its optional `ipv6AddressSpace` an IPv6 range. The `address-plan` analysis checks both. |
| Address families | Every zone has IPv4. A zone has IPv6 when its own IPv6 address space is set, or, for zone types without one, when the zone it is placed in has IPv6. Parties outside every zone have both. Traffic between two parties may use any family both have; each family is checked on its own (routes, gateways and filter rules of that family), and one family that works is enough: the verdict is `pass` if one passes, `fail` if all fail, otherwise `undecidable`. Evidence then starts each family with `ADDRESS_FAMILY`. The logical level checks IPv4 only. |
| Rule peers with ranges | A range only matches traffic of its own family. It covers a party inside a zone when it contains the address space of that family of the party's innermost zone that has one; it does not when they do not overlap; it is `undecidable` when it covers only part of it. Parties outside every zone have unknown public addresses: `0.0.0.0/0` and `::/0` cover them, ranges without public addresses (private, unique local, link-local and similar) do not, and other ranges are `undecidable`. At the logical level only `0.0.0.0/0` decides; other ranges are `undecidable`, and IPv6 ranges match nothing. |
| Port ranges | Rules may list ranges such as `"8080-8090"`, at both levels. |
| Return traffic | Stateless filters must allow the replies on the ephemeral ports `1024-65535`: a rule matches when its ports cover that whole range or it lists no ports. (At the logical level only rules without ports match.) |
| Route destinations | `internet` is a default route for both families, `0.0.0.0/0` for IPv4 and `::/0` for IPv6 (the logical level uses `internet` and `0.0.0.0/0`). At the detailed level a more specific route whose range contains public addresses may catch internet traffic; since the destination's address is not known, such a route to a different gateway makes the verdict `undecidable`. Ranges without public addresses never carry internet traffic, and the local route always wins inside the network's own address space. A route through a network link matches the other network when its range contains that side's address space, and is `undecidable` when it covers only part of it (`LINK_ROUTE_PARTLY_COVERS`). |
| Gateways and families | A gateway carries the families in its `families` (default: both), so an IPv4-only NAT gateway does not carry IPv6 traffic (`GATEWAY_FAMILY_UNSUPPORTED`). An outbound-only gateway that is not placed in a zone reaches the internet itself, as an egress-only internet gateway does. |

The `address-plan` report lists every zone with its `space`, `size` (IPv4) and `ipv6Space`, and these findings:

- `ADDRESS_SPACE_MISSING`, `ADDRESS_SPACE_INVALID` and `ADDRESS_SPACE_HOST_BITS`;
- `IPV6_SPACE_INVALID` and `IPV6_SPACE_WITHOUT_PARENT`: an IPv6 range in a zone whose enclosing zone has none (IPv6 spaces are optional, so a missing one is not reported);
- `ADDRESS_SPACE_OUTSIDE_PARENT`: a subnet outside its VPC's range, in either family;
- `ADDRESS_SPACE_OVERLAP`: zones in the same zone that overlap;
- `NETWORK_OVERLAP`: networks that overlap and so cannot be connected;
- `LINKED_NETWORKS_OVERLAP`: networks that a link connects and that overlap, an error, since providers refuse such a peering or attachment;
- `ROUTE_DESTINATION_INVALID` and `ROUTE_SHADOWED`: a route inside the network's own range, which the local route overrides.

## Availability

The `availability` analysis runs at both levels. A failure domain is a part of the infrastructure that can fail on its own, such as an availability zone or a data center; zone types name theirs with `zone.failureDomain`, and a zone whose type declares none is in the failure domain of the zone it is placed in. Where the provider assigns failure domains per component (Azure availability zones), `redundancy.domains` lists them instead. Under `strict`, an unset `failureDomain` property makes the components in that zone `undecidable`.

It lists a fact for every running component: one with an `endpoint`, a `gateway`, a `network-link`, a `private-endpoint` or a `group`, except `external` components. A network link is in the region of its first network, or of its hub's.

| `availability` | Meaning |
|---|---|
| `managed` | `redundancy.managed` (the type's value or the component's bound setting) says the provider spreads it across failure domains (for example S3, DynamoDB, or zone-redundant Cosmos DB). |
| `redundant` | Its placements, its group's members, or its own `domains`, span two or more failure domains, and a group without members runs two or more instances (`group.size`). |
| `single` | They all run in one failure domain, `redundancy.spread` is `false` (one instance, for example an EC2 instance or a single-AZ database), `redundancy.managed` is `false`, or its own `domains` list has one entry or none. A group without members whose `size` is 1 is `single` without domains, because which of its failure domains the instance runs in is not known (`GROUP_ONE_INSTANCE`); one whose size is 0 runs nowhere (`GROUP_EMPTY`). An unset size takes the pack default, or is `undecidable` under `strict`, when it decides the fact. |
| `undecidable` | It is not placed, a zone it runs in has no failure domain, or a setting it depends on is unset under `strict`. |

```json
{ "component": "app", "availability": "redundant", "domains": ["eu-west-1a", "eu-west-1b"], "evidence": [ … ] }
```

**Regions.** Each fact also has `regional`: how the component survives the loss of a region, the failure domain above.

| `regional.availability` | Meaning |
|---|---|
| `global` | `redundancy.global` says the provider runs it in many regions (a content delivery network). |
| `redundant` | It runs, or keeps copies, in two or more named regions. Its regions are those of the zones it (or its group's members) is placed in, of the zones a gateway is attached to, or its own `redundancy.region` when it is not placed. Copies are the components its `replicas` name, the one its `replicaOf` names, the components whose `replicaOf` names it (a read replica and its primary hold the same data), and its `replicaRegions`. Replication to the components `replicas` names is one-way: they hold this component's data, but it does not hold theirs, so a component that only receives replication is not credited with a copy. |
| `single` | It and its copies are in one region. A network or component without a region counts as one unnamed region. |
| `undecidable` | Two or more of its places have regions that are not all known, so they may be the same (`REGION_UNKNOWN`). |

```json
{ "component": "db", "availability": "redundant", "domains": ["eu-central-1a", "eu-central-1b"], "regional": { "availability": "redundant", "regions": ["eu-central-1", "us-east-1"], "evidence": [ … ] }, "evidence": [ … ] }
```

A copy in another region says that the data exists there, not that it is current or that failover is automatic: a read replica must be promoted before it takes writes. Region-level findings are not reported; tasks ask for them with `redundant`.

Findings (warnings):

- `AVAILABILITY_SINGLE_POINT`: a `single` component that intents with a `pass` verdict depend on: their ends, the gateways the access check routed them through, the private endpoint they use, and the links (with their hubs and the devices they end on) between networks. Several working connections between the same networks back each other up, and so does the internet for a public endpoint: the intent depends only on what all of them use, such as a firewall that every VPN ends on.
- `AVAILABILITY_LINKS_SHARE_DOMAIN`: connections that back each other up, but each run through a `single` component in the same failure domain, such as two Direct Connect connections at one location.
- `AVAILABILITY_CROSS_DOMAIN`: a zone in one failure domain that reaches the internet through an outbound-only gateway placed in another, so it loses that access when the other domain fails.

The analysis states what the model supports and nothing more: it does not model failover, health checks or capacity.

## Task

```json
{
  "schemaVersion": 1,
  "id": "orders-api",
  "title": "Orders API",
  "packs": ["core", "aws"],
  "provided": [{ "id": "users", "type": "core.internet", "locked": true }],
  "roles": [{ "id": "orders-store", "label": "Orders store" }],
  "requirements": [
    { "id": "r1", "type": "reachable", "from": { "id": "users" },
      "to": { "role": "orders-store" }, "action": "write", "meta": { "points": 3 } },
    { "id": "r2", "type": "not-reachable", "from": { "id": "users" }, "to": { "type": "aws.s3" } },
    { "id": "r3", "type": "uses", "select": { "type": "aws.lambda" }, "min": 1 }
  ],
  "meta": {}
}
```

| Field | Meaning |
|---|---|
| `provided` | Components every solution gets, such as the users on the internet. `locked` tells consumers not to let the solver change or remove them. |
| `roles` | Optional roles the solver assigns with `components[].roles`: `{ id, label?, description? }`. |
| Selectors (`from`, `to`, `select`) | `{ id, type, category, trait, role }`; every given field must match. `id` may only name a provided component, because the solver chooses every other id; `role` names a declared role, and matches the components tagged with it. Selecting by category, trait or role keeps tasks provider-neutral. |
| `reachable` | A matching target can be reached from a matching source through a chain of intents whose `access` verdict is `pass`. `action` and `port`, if given, apply to the last intent of the chain. A last intent without a port uses the only port its target can be reached on (its endpoint's single port, or the single port of all its `accepts` rules; `PORT_IMPLIED`); if the target has several, the requirement is `undecidable` (`PORT_NOT_STATED`), unless another chain decides it. Chains follow the data: an intent whose action flows in reverse, such as a consumer that `receive`s from a queue, carries data from the queue to the consumer. `via`, a list of selectors, makes the chain pass through matching components between the source and the target, in that order (a queue, a cache, a CDN); when the only working chain bypasses them, the requirement fails with `PATH_BYPASSES_VIA`. `viaEvery: true` (needs `via`, otherwise `TASK_VIA_EVERY_WITHOUT_VIA`) requires that *every* chain from a matching source to a matching target goes through them: one passing chain that bypasses them fails the requirement (`PATH_BYPASSES_VIA`), a bypass through undecidable intents makes it `undecidable` (`PATH_MAY_BYPASS_VIA`), and a pass says `PATH_ONLY_VIA`. `private: true` requires a chain whose intents all keep their traffic off the internet, by the access report's `network` (see below): it fails with `PATH_THROUGH_INTERNET` when the only working chains go through the internet, says `PATH_PRIVATE` when it passes, and is `undecidable` when an intent's network is not known (`NETWORK_PATH_UNKNOWN`). `everyMessage: true` requires that every message the chain carries reaches the target: the chain may not pass a component with `messaging` delivery `one-receiver` that more than one component receives from through intents that do not fail (competing consumers on one queue). It fails with `MESSAGES_SPLIT` when every working chain passes such a component, says `PATH_EVERY_MESSAGE` when it passes, and is `undecidable` (`MESSAGES_MAY_SPLIT`) when a component's delivery is not known or a competing receiver's intent is undecidable. A topic or a stream (`every-receiver`), and a component without the trait, give every receiver every message. `survives: "zone"` or `"region"` also requires a chain after the loss of each failure domain or region that the `availability` report names: one that avoids the components that run only there (`single` facts), through forwarders that still send the traffic on (`CHAIN_SURVIVES` per failure, `CHAIN_LOST` when none is left). A forwarder that can check its targets' health or prefers the first healthy one (`healthCheckField`, `healthChecks` or `ordered`) keeps only the routes that `failover` counts as left; other forwarders, such as an API's routes or a topic's subscriptions, give each route its own traffic. A component whose failure domain or region is not known may be down (`CHAIN_SURVIVAL_UNKNOWN`), and a model that names none passes (`FAILURE_NONE_NAMED`). Copies count as in `redundant`: a store that keeps a copy in another region survives its region. `encryptedInTransit: true` requires a chain whose every intent is encrypted (`CHAIN_ENCRYPTED`): its port, stated or implied by the target's only port, is `encrypted`, or its target has the `encryption-in-transit` control on. A port that is not encrypted fails the intent whatever the target accepts; a port that may be encrypted fails it when the control is off, since nothing ensures encryption. It fails with `HOP_NOT_ENCRYPTED`, naming the intents, and is `undecidable` (`HOP_ENCRYPTION_UNKNOWN`) when the port and the control are not known. It combines with `private` and `survives`. |
| `not-reachable` | No matching target is directly accessible from a matching source, whether or not an intent exists. Direct access means the forwarding, connectivity and authorization checks pass for a hypothetical intent, under the assumption policy of the analysis. Without `action`, every action the target controls access for is tried. Each port the target's endpoint may be reached on is tried on its own (its `ports`, or every port of the packs when it lists none, as for `exposure`), because access on any one port is access: `ACCESSIBLE` names the open ports. `port` checks only that port. |
| `authenticated` | A matching target can be reached from a matching source (with `action` on the last intent), and every chain of intents that does passes an endpoint whose callers must authenticate (`PATH_AUTHENTICATED`). It fails when a chain of passing intents gets there without one (`PATH_UNAUTHENTICATED`, with that chain) or nothing gets there, and is `undecidable` when a chain without authentication might work. A hop is authenticated when it calls such an endpoint; receiving from a queue is not. Who holds an account is not modeled: signed-in callers are assumed to exist. |
| `uses` | At least `min` and at most `max` components match `select`. `min` defaults to 1, or to 0 when `max` is given; `max: 0` forbids the components ("do not use EC2 instances"). `parseTask` rejects a `min` above `max` (`TASK_USES_RANGE_INVALID`). |
| `redundant` | Every component that matches `select` is `managed` or `redundant` in the `availability` report. It fails when nothing matches or one is `single`, and is `undecidable` when one is `undecidable` or the result has no `availability` report. For a component that does not survive on its own, the evidence also lists its availability fact's evidence, which says why (`SINGLE_INSTANCE`, `PROPERTY_ASSUMED`, `NOT_PLACED`, …); so does `together: true` when it does not pass, and `failover` for a forwarder or target that does not survive on its own. |
| `redundant` with `level: "region"` | The same for regions: every match is `global` or `redundant` in `regional`. |
| `redundant` with `together: true` | The matches survive together, at either level: one of them survives on its own, or together they span two or more failure domains (`REDUNDANT_TOGETHER`), as two single instances in different zones, or a standby stack in another region. Unknown domains make it `undecidable`, as for a group with one instance in several zones. The evidence names the matches as a list (`a, b and c`). |
| `failover` | Traffic through every forwarder that matches `select` still reaches a target when something fails. `level: "target"` (default): any one of its targets; `"zone"` or `"region"`: a whole failure domain or region, from the `availability` report. For each failure the forwarder must have a target left that the failure does not affect (`FAILOVER_SERVED`), and must not keep sending traffic to a failed target whose health it does not check (`FAILOVER_UNCHECKED`; a target is checked when its route's `healthCheckField` is `true` or the forwarder's `healthChecks` is on); with `ordered`, only the targets before the first healthy one matter. At the zone and region levels the forwarder itself must survive the loss, and targets that survive it on their own count as left. It fails when nothing matches, a match is not a forwarder (`NOT_A_FORWARDER`) or no target is left (`FAILOVER_NO_TARGET`), and is `undecidable` when the routes, the routing policy or a target's failure domains are not known (`FAILOVER_UNKNOWN`). The routes are taken as alternatives for the same traffic, as a DNS record's targets are; what a target depends on is not followed, so combine it with `redundant` and `reachable`. |
| `encrypted` | Every component that matches `select` encrypts its data at rest, as its type's `encryption` trait says; with `customerManagedKey: true`, also with a customer-managed key (`CUSTOMER_KEY_MISSING`); a key property that names something other than a key counts as no customer-managed key (`KEY_NOT_A_KEY`). It fails when nothing matches or one is not encrypted, and is `undecidable` when a setting is unset under `strict` or a type has no `encryption` trait (`ENCRYPTION_NOT_MODELED`). |
| `recoverable` | Every component that matches `select` can be restored from backups: its own (its type's `backup` trait) or those of a backup plan that covers it. At least one source must meet every option: `pointInTime: true` (`POINT_IN_TIME_MISSING`), `retentionDays`, a minimum (`RETENTION_TOO_SHORT`; `RETENTION_NOT_MODELED` makes it `undecidable`), and `otherRegion: true`, copies of the backups in a region the component does not run in, from the `availability` report (`BACKUP_COPY_MISSING`, `BACKUP_COPY_UNKNOWN`). The passing source reports `BACKUP_SUFFICIENT`; otherwise every source's evidence is listed. It fails when nothing matches or every source fails (`BACKUP_OFF` when backups are off or kept 0 days), and is `undecidable` when a setting is unset under `strict` or a type does not model backups (`BACKUP_NOT_MODELED`). It says nothing about recovery point or recovery time objectives, nor whether a restore works. |
| `configured` | Every component that matches `select` has every control in `controls` on, as its type's `controls` trait says (`CONTROL_ON`). It fails when nothing matches or a control is off (`CONTROL_OFF`), and is `undecidable` when a setting is unset under `strict` or a type does not model the control (`CONTROL_NOT_MODELED`). `parseTask` rejects control ids that the task's packs do not define. It checks settings only: a TLS-only setting says nothing about which ports intents use. |
| `least-privilege` | Every component that matches `select` holds only the grants its intents need (`GRANTS_MINIMAL`). A grant on a resource that none of the component's intents goes to fails (`GRANT_UNUSED`); a grant on a customer-managed key counts as needed when an intent goes to a store that the key encrypts and the caller uses the key (not `keyUsedBy: "service"`). A grant whose access level allows more actions than the intents perform on the resource fails when a narrower level of the resource's `access-controlled` trait allows all of them (`GRANT_BROADER`, which names the narrowest). It is `undecidable` when the grants are unset under `strict` or an intent to the resource names no action (`GRANT_USE_UNKNOWN`). A component that is not a principal, or whose grants are empty, passes (`GRANTS_NONE`). The intents count whatever their verdicts: a grant that an intent needs is not broader because the intent fails for another reason. |
| `any-of` | Alternatives: `requirements` lists two or more requirements of the other types (groups do not nest), whose ids share the task's namespace. It passes when any alternative passes (`ANY_OF_MET`, followed by the passing alternatives' evidence), fails when every alternative fails (`ANY_OF_NOT_MET`), and is `undecidable` otherwise (`ANY_OF_UNDECIDABLE`), because an alternative that cannot be decided might be met; then every alternative's evidence follows. `parseTask` checks the alternatives as it checks other requirements. Only the group counts towards the task's verdict and findings. |
| `meta` | Returned unchanged with each result, so consumers can weight requirements. |

`parseTask(input, registry)` validates the task and its references and never throws for invalid input. `checkRequirements(model, analysis, task)` returns:

| Field | Meaning |
|---|---|
| `verdict` | `fail` if any requirement fails or a provided component is missing or changed; otherwise `undecidable` if any requirement is; otherwise `pass`. |
| `requirements[]` | `{ requirement, type, verdict, evidence, chain?, items?, members?, missing?, meta }`, in the task's order. An `undecidable` result, and an `undecidable` item, has `missing`: the `{ component, property }` pairs whose unset values (strict policy) made it undecidable, sorted by component and property, so consumers can ask for them. They come from its `PROPERTY_UNSET` evidence, from the checks of the chain's undecidable intents, and from the undecidable alternatives of an `any-of` group. It is empty when the result is undecidable for other reasons, such as a failure domain or a role nobody has. An `any-of` group lists the results of its alternatives in `members`, in the task's order. For a `reachable` requirement with a chain of intents (`pass` or `undecidable`), `chain` lists it in order as `{ intent, from, to, verdict }`, so consumers can show it with their own labels. Requirements that check each matching component on its own (`redundant` without `together`, `failover`, `encrypted`, `recoverable`, `configured`, `least-privilege`) list them in `items` as `{ component, verdict, evidence }`, sorted by id; it is empty when nothing matches, and absent when the requirement is decided as a whole (`together: true`, a missing `availability` report). The requirement's verdict combines the items' verdicts, and its `evidence` is their evidence in order, so consumers can credit a requirement that some components meet without the library scoring it. |
| `summary`, `findings`, `meta` | Counts per verdict, task findings (`TASK_PROVIDED_MISSING`, `REQUIREMENT_FAILED`, …) and the task's `meta`. |

A `reachable` requirement fails when no chain exists, and is `undecidable` when the only chains include undecidable intents or the result has no `access` report. A `not-reachable` requirement is `undecidable` when its source matches nothing, or when its target selects a role that no component has yet (`ROLE_UNASSIGNED`). A target that matches nothing otherwise makes it pass: a type or category without components, or a role that is assigned only to components the rest of the selector rules out. `checkRequirements` warns about every declared role that no component has (`TASK_ROLE_UNASSIGNED`).

## Terraform export

`exportTerraform(model)` turns a solution into a Terraform configuration, using the `terraform` mapping of each component type. It returns:

| Field | Meaning |
|---|---|
| `hcl` | The configuration in HCL, for a `main.tf` file. |
| `json` | The same configuration in Terraform's JSON syntax, for a `main.tf.json` file. |
| `resources`, `providers`, `variables` | The configuration as data. |
| `findings` | What could not be exported (`TERRAFORM_NOT_MAPPED`, `TERRAFORM_REFERENCE_UNMAPPED`, `TERRAFORM_ITEM_SKIPPED`, `TERRAFORM_PORT_UNKNOWN`) and what the configuration still needs (`TERRAFORM_NOTE`). |

The export is a starting point, not a deployable configuration. It does not guess: arguments the model does not hold become input variables (for example `var.ami` or `var.location`) or notes, and items the mapping cannot express are left out with a finding. It does not analyze the solution. Resource names are the component ids, with characters Terraform does not allow replaced by `_`.

**Mappings.** A type's `terraform` has the main `resource` type, its `attributes` (argument name → value), nested `blocks`, `notes`, and `extra` resources. An extra resource is made once, or for each item of an array property: an id (named `<component>_<suffix>_<id>`) or an object, whose fields `property` and `reference` then read (named `<component>_<suffix>_<position>`). Its `where` makes it only when the component's properties have the given values, for example `{ "versioning": true }`. An extra resource or a block with `requireAny` is left out unless one of the named arguments or nested blocks has a value; an item of `each` that is left out gets a `TERRAFORM_ITEM_SKIPPED` finding. Values:

| Value | Meaning |
|---|---|
| `{ "value": … }` | A fixed value. |
| `{ "id": true }` | The component id. |
| `{ "item": true }` | The current item of `each` itself, for arrays of plain values such as regions. |
| `{ "typeOf": "target", "map": { "aws.sqs": "sqs" } }` | The type of the component a property or item field names, replaced with `map`; a type `map` does not list leaves the argument out. |
| `{ "variable": "ami" }` | An input variable of the pack. |
| `{ "property": "cidrBlock" }` | A property, or a field of the current item in a block. `map` replaces values (`"internet": "0.0.0.0/0"`), `default` applies when unset, `orVariable` names a declared input variable used when unset, `family` keeps address ranges of one family, `ranges` keeps address ranges and mapped values, `list` makes a list and `first` takes the first element. Unset values leave the argument out. |
| `{ "reference": "placement", "attribute": "id" }` | An expression that refers to the resource of another component: the ids in a property or item field, `placement`, or `item` (the current id of an extra resource's `each`). `network` refers to the outermost zone instead, `types` keeps references to those types, `list` makes a list. |
| `{ "referencedBy": { "type": "aws.security-group", "property": "attachedTo" }, "attribute": "id" }` | References to the components of a type whose property lists this component. |
| `{ "self": "id" }` | An attribute of the component's own main resource, for extra resources. |
| `{ "port": "from", "property": "ports" }` | From the item's ports: `from` and `to` (0 for all), `range` (`443`, `1024-65535`, `*`), `protocol` (`tcp`, `udp`, `-1`); `map` replaces the result. |
| `{ "index": { "start": 100, "step": 10 }, "prefix": "rule-" }` | A number that counts the blocks of a block definition, or the resources of an extra resource definition, for rule priorities and names. |

A block has a `name`, optional `each` (one block per item of an array property, objects or plain values), `where` (item fields that must match; without `each`, the component's properties), `expand` (one block per entry of an item's array field, such as its ports), `attributes`, `requireAny` and nested `blocks`, up to two levels deep, which see the same item. `createRegistry` checks that the properties, item fields, types and variables a mapping names exist.

The official `aws`, `azure` and `gcp` packs have mappings; CloudFront, Microsoft Entra ID (another provider, `azuread`) and the `onprem` pack have none.

## Metadata and facts

`collect(model, analysis?)` returns every component and intent, sorted by id, for consumers that compute their own scores or metrics:

- components: `id`, `type`, `category`, `traits`, `meta` (the type's `meta` merged with the component's, the component winning), `incoming` and `outgoing` intent counts, `exposure` when an access analysis is given, and `availability` when an availability analysis is given;
- intents: `id`, `from`, `to`, `action`, `port`, `meta`, and the verdict of the most complete intent analysis given;
- `totals`: component and intent counts, counts by type and by category, and intent counts by verdict when an analysis is given.

The library does not score: points, costs and complexity measures are computed by the consumer from these facts and the requirement verdicts.
