import Type from "typebox";
import { PropertyName, TypeId } from "../core/ids";

const closed = { additionalProperties: false } as const;
const AttributeName = Type.String({ pattern: "^[a-z][a-z0-9_]*$" });
const ResourceType = Type.String({ pattern: "^[a-z][a-z0-9_]*$" });

/**
 * How one Terraform argument gets its value. Inside a block or an extra resource with `each`,
 * `property` and `reference` read the current item instead of the component.
 */
export const TerraformValue = Type.Union([
  /** A fixed value. */
  Type.Object({ value: Type.Unknown() }, closed),
  /**
   * A property (or the item's field). `map` replaces string values, for example `internet` with
   * `0.0.0.0/0`; `family` keeps only address ranges of that family; `list` wraps the value in a
   * list. Unset values leave the argument out.
   */
  Type.Object(
    {
      property: PropertyName,
      map: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
      /** The value when the property is unset. */
      default: Type.Optional(Type.Unknown()),
      /** A Terraform input variable the pack declares, used when the property is unset. */
      orVariable: Type.Optional(AttributeName),
      family: Type.Optional(Type.Union([Type.Literal(4), Type.Literal(6)])),
      /** Keep only address ranges and values that `map` replaced. */
      ranges: Type.Optional(Type.Boolean()),
      list: Type.Optional(Type.Boolean()),
      /** The first element of an array value. */
      first: Type.Optional(Type.Boolean()),
      /**
       * When the value is the id of a component of these types, a reference to its resource's
       * attribute instead, for example the address range of a network a route leads to.
       */
      orReference: Type.Optional(
        Type.Object(
          {
            attribute: AttributeName,
            types: Type.Optional(Type.Array(TypeId, { minItems: 1 })),
          },
          closed,
        ),
      ),
      /**
       * When the value names a component of these types, the value of that component's
       * property instead, for example the address space of an on-premises network that has no
       * Terraform resource.
       */
      orProperty: Type.Optional(
        Type.Object({ property: PropertyName, types: Type.Array(TypeId, { minItems: 1 }) }, closed),
      ),
    },
    closed,
  ),
  /**
   * An expression that refers to the resource of another component: the component ids in a
   * property (or the item's field), `placement` (the zones the component is placed in) or `item`
   * (the current item of `each`). `network` refers to the outermost zone of the referenced
   * component instead; `types` keeps only references to components of those types; `list`
   * makes a list.
   */
  Type.Object(
    {
      reference: Type.Union([PropertyName, Type.Literal("placement"), Type.Literal("item")]),
      attribute: AttributeName,
      network: Type.Optional(Type.Boolean()),
      types: Type.Optional(Type.Array(TypeId, { minItems: 1 })),
      list: Type.Optional(Type.Boolean()),
      /** Only the id at this position of an array, for example the second network of a link. */
      at: Type.Optional(Type.Integer({ minimum: 0 })),
    },
    closed,
  ),
  /** References to the components of a type whose property lists this component. */
  Type.Object(
    {
      referencedBy: Type.Object({ type: TypeId, property: PropertyName }, closed),
      attribute: AttributeName,
    },
    closed,
  ),
  /** An attribute of this component's own main resource, for extra resources. */
  Type.Object({ self: AttributeName }, closed),
  /** A Terraform input variable the pack declares, such as a region or an image id. */
  Type.Object({ variable: AttributeName }, closed),
  /** The component's id, as a name. */
  Type.Object({ id: Type.Literal(true) }, closed),
  /** The current item of `each` itself, for arrays of plain values such as regions. */
  Type.Object({ item: Type.Literal(true) }, closed),
  /**
   * The type of the component that a property (or the item's field) names, replaced with `map`,
   * for example `aws.sqs` with `sqs`. A type that `map` does not list leaves the argument out.
   */
  Type.Object(
    {
      typeOf: PropertyName,
      map: Type.Record(TypeId, Type.Unknown()),
    },
    closed,
  ),
  /**
   * A port of the item's ports field: `from` and `to` as numbers (0 for all ports), `range` as
   * text (`443`, `1024-65535`, or `*` for all), `protocol` as `tcp`, `udp` or `-1` for all.
   * `map` replaces the result, for example `-1` with `*`.
   */
  Type.Object(
    {
      port: Type.Union([
        Type.Literal("from"),
        Type.Literal("to"),
        Type.Literal("range"),
        Type.Literal("protocol"),
      ]),
      property: PropertyName,
      map: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    },
    closed,
  ),
  /**
   * A number that counts the blocks of a block definition, or the resources of an extra
   * resource definition: `start`, then `start + step`, and so on, for rule priorities. With
   * `prefix`, a name such as `rule-100`.
   */
  Type.Object(
    {
      index: Type.Object(
        { start: Type.Integer({ minimum: 0 }), step: Type.Integer({ minimum: 1 }) },
        closed,
      ),
      prefix: Type.Optional(Type.String()),
    },
    closed,
  ),
]);
export type TerraformValue = Type.Static<typeof TerraformValue>;

const Attributes = Type.Record(AttributeName, TerraformValue, closed);

/** Property values (or item fields) that must match. */
const Where = Type.Record(PropertyName, Type.Union([Type.String(), Type.Boolean()]), closed);

const blockFields = {
  name: AttributeName,
  /**
   * Array property (or, in a nested block, array field of the current item): one block per
   * item. Without it, one block.
   */
  each: Type.Optional(PropertyName),
  /** Only items whose fields have these values; without `each`, the component's properties. */
  where: Type.Optional(Where),
  /** One block per entry of this array field of the item, for example its ports. */
  expand: Type.Optional(PropertyName),
  attributes: Attributes,
  /**
   * The block is left out unless one of these arguments or nested blocks has a value; an item
   * of `each` that is left out gets a finding.
   */
  requireAny: Type.Optional(Type.Array(AttributeName, { minItems: 1 })),
};

const InnerBlock = Type.Object(blockFields, closed);
const MiddleBlock = Type.Object(
  { ...blockFields, blocks: Type.Optional(Type.Array(InnerBlock)) },
  closed,
);

/**
 * A nested block, once or for each item of an array property. It can hold nested blocks, two
 * levels deep, which see the same item.
 */
export const TerraformBlock = Type.Object(
  { ...blockFields, blocks: Type.Optional(Type.Array(MiddleBlock)) },
  closed,
);
export type TerraformBlock = Type.Static<typeof TerraformBlock>;

const resourceFields = {
  /** The Terraform resource type, for example `aws_subnet`. */
  resource: ResourceType,
  attributes: Type.Optional(Attributes),
  blocks: Type.Optional(Type.Array(TerraformBlock)),
  /** The resource is left out unless one of these arguments or blocks has a value. */
  requireAny: Type.Optional(Type.Array(AttributeName, { minItems: 1 })),
  /** Arguments the model does not hold; each one becomes a note on the export. */
  notes: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
};

/** How a component type maps to Terraform resources. */
export const TerraformMapping = Type.Object(
  {
    ...resourceFields,
    /**
     * Further resources per component, once or for each item of an array property: an id, or
     * an object whose fields `property` and `reference` read.
     */
    extra: Type.Optional(
      Type.Array(
        Type.Object(
          {
            ...resourceFields,
            each: Type.Optional(PropertyName),
            /** Only when the component's properties have these values. */
            where: Type.Optional(Where),
            /** Appended to the component's name to name the extra resource. */
            suffix: Type.Optional(Type.String({ pattern: "^[a-z0-9_]+$" })),
          },
          closed,
        ),
      ),
    ),
  },
  closed,
);
export type TerraformMapping = Type.Static<typeof TerraformMapping>;

/** Pack-level Terraform settings: the providers and the input variables mappings use. */
export const TerraformPackSettings = Type.Object(
  {
    providers: Type.Record(
      AttributeName,
      Type.Object(
        {
          source: Type.String({ minLength: 1 }),
          /** Empty blocks the provider configuration needs, such as `features` for azurerm. */
          blocks: Type.Optional(Type.Array(AttributeName)),
        },
        closed,
      ),
      closed,
    ),
    variables: Type.Optional(
      Type.Record(
        AttributeName,
        Type.Object(
          {
            description: Type.String({ minLength: 1 }),
            type: Type.Union([
              Type.Literal("string"),
              Type.Literal("number"),
              Type.Literal("bool"),
              Type.Literal("list(string)"),
            ]),
          },
          closed,
        ),
        closed,
      ),
    ),
  },
  closed,
);
export type TerraformPackSettings = Type.Static<typeof TerraformPackSettings>;
