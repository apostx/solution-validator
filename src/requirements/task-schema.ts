import Type from "typebox";
import { ElementId, Meta, RoleName } from "../core/ids";

const closed = { additionalProperties: false } as const;
const Reference = Type.String({ minLength: 1 });

/** The task format version this library reads. */
export const TASK_SCHEMA_VERSION = 1;

/**
 * Selects components of a solution. Every given field must match. A task may select by `id`
 * only components it provides itself, because the solver chooses all other ids.
 */
export const Selector = Type.Object(
  {
    id: Type.Optional(ElementId),
    type: Type.Optional(Reference),
    category: Type.Optional(Reference),
    trait: Type.Optional(Reference),
    /** A role the task declares; matches the components the solver tagged with it. */
    role: Type.Optional(RoleName),
  },
  closed,
);
export type Selector = Type.Static<typeof Selector>;

/** A component the task gives to every solution, such as the users on the internet. */
export const ProvidedComponent = Type.Object(
  {
    id: ElementId,
    type: Reference,
    label: Type.Optional(Type.String()),
    properties: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    /** The solver should not change or remove it. Consumers enforce this. */
    locked: Type.Optional(Type.Boolean()),
    meta: Type.Optional(Meta),
  },
  closed,
);
export type ProvidedComponent = Type.Static<typeof ProvidedComponent>;

const requirementBase = {
  id: ElementId,
  description: Type.Optional(Type.String()),
  meta: Type.Optional(Meta),
};
const Port = Type.Union([Reference, Type.Integer({ minimum: 1, maximum: 65535 })]);

/** At least one matching target can be reached from a matching source through `pass` intents. */
export const ReachableRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("reachable"),
    from: Selector,
    to: Selector,
    /** The action of the last intent in the chain. */
    action: Type.Optional(Reference),
    /** The port of the last intent in the chain. */
    port: Type.Optional(Port),
    /**
     * Components the chain must pass through, in this order, between the source and the target,
     * for example a queue or a cache. Each selector matches one component of the chain.
     */
    via: Type.Optional(Type.Array(Selector, { minItems: 1 })),
    /**
     * Every chain of intents that reaches a target must pass through `via`, not only one: the
     * requirement fails when a chain bypasses it. Needs `via`.
     */
    viaEvery: Type.Optional(Type.Boolean()),
    /**
     * Every intent of the chain must keep its traffic off the internet: inside one network,
     * through a private route to a provider service, or to a component that a forwarder hands
     * it to. Uses the access analysis's `network` of each intent.
     */
    private: Type.Optional(Type.Boolean()),
    /**
     * Every message the chain carries reaches a target: the chain may not pass a component that
     * gives each message to one of several receivers, as a queue that more than one component
     * receives from does (competing consumers). Uses the `messaging` trait's `delivery`.
     */
    everyMessage: Type.Optional(Type.Boolean()),
    /**
     * A chain must be left after the loss of each failure domain (`zone`) or region (`region`)
     * that the model names: without the components that run only there, and through
     * forwarders that still send the traffic on. Uses the `availability` report.
     */
    survives: Type.Optional(Type.Union([Type.Literal("zone"), Type.Literal("region")])),
    /**
     * Every intent of the chain is encrypted in transit: its port is encrypted, or its target
     * accepts only encrypted connections (the `encryption-in-transit` control).
     */
    encryptedInTransit: Type.Optional(Type.Boolean()),
  },
  closed,
);
export type ReachableRequirement = Type.Static<typeof ReachableRequirement>;

/** No matching target is directly accessible from a matching source, with or without intents. */
export const NotReachableRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("not-reachable"),
    from: Selector,
    to: Selector,
    /** Only this action. Omitted: any action the target controls access for. */
    action: Type.Optional(Reference),
    /** Only this port. Omitted: any port the target's endpoint may be reached on. */
    port: Type.Optional(Port),
  },
  closed,
);
export type NotReachableRequirement = Type.Static<typeof NotReachableRequirement>;

/**
 * A matching target can be reached from a matching source, and every chain of intents that
 * reaches it passes an endpoint whose callers must authenticate.
 */
export const AuthenticatedRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("authenticated"),
    from: Selector,
    to: Selector,
    /** The action of the last intent in the chain. */
    action: Type.Optional(Reference),
  },
  closed,
);
export type AuthenticatedRequirement = Type.Static<typeof AuthenticatedRequirement>;

/**
 * The solution contains at least `min` and at most `max` matching components. `max: 0` forbids
 * them, for example "do not use EC2 instances".
 */
export const UsesRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("uses"),
    select: Selector,
    /** Default: 1, or 0 when `max` is given. */
    min: Type.Optional(Type.Integer({ minimum: 0 })),
    /** Default: no upper bound. */
    max: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  closed,
);
export type UsesRequirement = Type.Static<typeof UsesRequirement>;

/**
 * Every matching component survives the loss of one failure domain: the provider manages it, or
 * it runs in two or more failure domains. Needs the availability analysis.
 */
export const RedundantRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("redundant"),
    select: Selector,
    /** `zone` (default): an availability zone or similar. `region`: a whole region. */
    level: Type.Optional(Type.Union([Type.Literal("zone"), Type.Literal("region")])),
    /**
     * The matching components survive together rather than each on its own, as two single
     * instances in different zones, or a standby stack in another region. Default: false.
     */
    together: Type.Optional(Type.Boolean()),
  },
  closed,
);
export type RedundantRequirement = Type.Static<typeof RedundantRequirement>;

/**
 * Traffic through every matching forwarder still reaches a target when one of its targets, one
 * failure domain or one region fails: the forwarder survives that loss itself, a target outside
 * it is left, and the forwarder stops sending traffic to the targets that failed, by checking
 * their health. The routes are taken as alternatives for the same traffic, as a DNS record's
 * targets are. Levels `zone` and `region` need the availability analysis.
 */
export const FailoverRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("failover"),
    select: Selector,
    /** `target` (default): any one target fails. `zone` or `region`: a whole one fails. */
    level: Type.Optional(
      Type.Union([Type.Literal("target"), Type.Literal("zone"), Type.Literal("region")]),
    ),
  },
  closed,
);
export type FailoverRequirement = Type.Static<typeof FailoverRequirement>;

/**
 * Every matching component encrypts its data at rest, as its type's `encryption` trait says.
 * With `customerManagedKey`, it must also use a customer-managed key.
 */
export const EncryptedRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("encrypted"),
    select: Selector,
    /** Require a customer-managed key, not the provider's. Default: false. */
    customerManagedKey: Type.Optional(Type.Boolean()),
  },
  closed,
);
export type EncryptedRequirement = Type.Static<typeof EncryptedRequirement>;

/**
 * Every matching component can be restored from backups: its own, or a backup plan's that covers
 * it. Options ask for point-in-time recovery, a minimum retention, and copies of the backups in a
 * region it does not run in (which needs the availability analysis). At least one source of
 * backups must meet all of them.
 */
export const RecoverableRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("recoverable"),
    select: Selector,
    /** Restore to any point in time within the retention period. Default: false. */
    pointInTime: Type.Optional(Type.Boolean()),
    /** Backups are kept at least this many days. */
    retentionDays: Type.Optional(Type.Integer({ minimum: 1 })),
    /** Copies of the backups are kept in a region the component does not run in. Default: false. */
    otherRegion: Type.Optional(Type.Boolean()),
  },
  closed,
);
export type RecoverableRequirement = Type.Static<typeof RecoverableRequirement>;

/**
 * Every matching component has every listed control on, such as encryption in transit or
 * versioning. Controls are defined by packs; a type that does not declare one leaves it
 * unknown.
 */
export const ConfiguredRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("configured"),
    select: Selector,
    /** The ids of the controls that must be on. */
    controls: Type.Array(Reference, { minItems: 1, uniqueItems: true }),
  },
  closed,
);
export type ConfiguredRequirement = Type.Static<typeof ConfiguredRequirement>;

/**
 * Every matching component holds only the grants its intents need, each at the narrowest
 * access level that allows the actions they perform on the resource.
 */
export const LeastPrivilegeRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("least-privilege"),
    select: Selector,
  },
  closed,
);
export type LeastPrivilegeRequirement = Type.Static<typeof LeastPrivilegeRequirement>;

/** A requirement that is not a group: what an `any-of` group may contain. */
export const SingleRequirement = Type.Union([
  ReachableRequirement,
  NotReachableRequirement,
  AuthenticatedRequirement,
  UsesRequirement,
  RedundantRequirement,
  FailoverRequirement,
  EncryptedRequirement,
  RecoverableRequirement,
  ConfiguredRequirement,
  LeastPrivilegeRequirement,
]);
export type SingleRequirement = Type.Static<typeof SingleRequirement>;

/**
 * Alternatives: met when any of its requirements is met, so that a task can accept different
 * approaches, such as a Multi-AZ database or a table the provider spreads across zones. It fails
 * when every alternative fails, and is undecidable otherwise. Groups do not nest; the task's own
 * requirements must all be met.
 */
export const AnyOfRequirement = Type.Object(
  {
    ...requirementBase,
    type: Type.Literal("any-of"),
    /** The alternatives. Their ids share the task's namespace. */
    requirements: Type.Array(SingleRequirement, { minItems: 2 }),
  },
  closed,
);
export type AnyOfRequirement = Type.Static<typeof AnyOfRequirement>;

export const Requirement = Type.Union([SingleRequirement, AnyOfRequirement]);
export type Requirement = Type.Static<typeof Requirement>;

/** A role a task asks the solver to assign, so that requirements can select the component. */
export const RoleDefinition = Type.Object(
  {
    id: RoleName,
    label: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
  },
  closed,
);
export type RoleDefinition = Type.Static<typeof RoleDefinition>;

/** A task: the packs, the components every solution gets, and the requirements. */
export const Task = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    schemaVersion: Type.Literal(TASK_SCHEMA_VERSION),
    id: ElementId,
    title: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
    packs: Type.Array(Type.String({ minLength: 1 })),
    provided: Type.Optional(Type.Array(ProvidedComponent)),
    /** Roles the solver assigns to components with `roles`; selectors can name them. */
    roles: Type.Optional(Type.Array(RoleDefinition)),
    requirements: Type.Array(Requirement),
    meta: Type.Optional(Meta),
  },
  { ...closed, title: "SolutionValidator task" },
);
export type Task = Type.Static<typeof Task>;
