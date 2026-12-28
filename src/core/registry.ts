import type {
  TerraformMapping,
  TerraformPackSettings,
  TerraformValue,
} from "../export/terraform-schema";
import { createFinding, type Finding, hasErrors, sortFindings } from "../messages/finding";
import { compareStrings } from "../util/compare";
import { parseCidr, parsePortRange } from "../util/ip";
import { cloneJson, isObject } from "../util/json";
import { type Meta, namespaceOf } from "./ids";
import {
  type AcceptRule,
  type ActionDefinition,
  type CategoryDefinition,
  type ControlDefinition,
  Pack,
  type PortDefinition,
  type TypeDefinition,
} from "./pack-schema";
import type { AllowedComponents, PropertySchema, PropertySchemas } from "./property-schema";
import { issuesToFindings, validateSchema } from "./schema-issues";
import { satisfies } from "./semver";
import {
  type BaseRule,
  type BindingExpectation,
  bindingSlots,
  describeExpectation,
  isTraitId,
  PEER_KEYWORDS,
  TRAIT_VOCABULARY_VERSION,
  type Traits,
} from "./traits";

/** A loaded pack. */
export interface PackInfo {
  readonly id: string;
  readonly version: string;
  readonly label: string;
  readonly description?: string;
  readonly vocabulary: number;
  readonly requires: Readonly<Record<string, string>>;
  /** Terraform providers and variables, when the pack supports the export. */
  readonly terraform?: TerraformPackSettings;
  readonly meta: Meta;
}

/** A component type from a loaded pack. */
export interface ComponentType {
  readonly id: string;
  readonly pack: string;
  readonly label: string;
  readonly description?: string;
  readonly category: string;
  readonly traits: Traits;
  /** Interactions the type accepts. Omitted when the pack does not say. */
  readonly accepts?: readonly AcceptRule[];
  readonly properties: PropertySchemas;
  readonly required: readonly string[];
  /** How components of the type are exported to Terraform, when the pack says. */
  readonly terraform?: TerraformMapping;
  readonly meta: Meta;
}

export interface CategoryInfo extends CategoryDefinition {
  readonly pack: string;
}
export interface ActionInfo extends ActionDefinition {
  readonly pack: string;
}
export interface PortInfo extends PortDefinition {
  readonly pack: string;
}
export interface ControlInfo extends ControlDefinition {
  readonly pack: string;
}

/** Validated packs, with their types, categories, actions, ports and controls resolved by id. */
export interface Registry {
  /** The trait vocabulary version this library implements. */
  readonly vocabulary: number;
  /** Loaded packs, sorted by id. */
  readonly packs: readonly PackInfo[];
  /** Component types in load order: packs in the order given, types in definition order. */
  readonly types: readonly ComponentType[];
  readonly categories: readonly CategoryInfo[];
  readonly actions: readonly ActionInfo[];
  readonly ports: readonly PortInfo[];
  readonly controls: readonly ControlInfo[];
  getPack(id: string): PackInfo | undefined;
  getType(id: string): ComponentType | undefined;
  getCategory(id: string): CategoryInfo | undefined;
  getAction(id: string): ActionInfo | undefined;
  getPort(id: string): PortInfo | undefined;
  getControl(id: string): ControlInfo | undefined;
  /** The given packs and every pack they require, transitively, that is loaded; sorted. */
  resolvePacks(ids: readonly string[]): string[];
}

/** Thrown by `createRegistry` when a pack is invalid. */
export class RegistryError extends Error {
  readonly findings: readonly Finding[];

  constructor(findings: readonly Finding[]) {
    const first = findings[0];
    super(
      `Invalid packs: ${findings.length} problem(s)${first ? `. First: ${first.message}` : ""}`,
    );
    this.name = "RegistryError";
    this.findings = findings;
  }
}

type DefinitionKind = "type" | "category" | "action" | "port" | "control";

/**
 * Loads and validates packs. Throws a `RegistryError` with findings when a pack is invalid:
 * a schema violation, an unsupported vocabulary version, a missing or incompatible required
 * pack, an id outside the pack's namespace, a duplicate definition, an unknown reference, or a
 * trait parameter bound to an unsuitable property.
 */
export function createRegistry(packs: readonly unknown[]): Registry {
  const findings: Finding[] = [];
  const loaded: Pack[] = [];

  packs.forEach((input, index) => {
    const subject = isObject(input) && typeof input.id === "string" ? input.id : `packs[${index}]`;
    const issues = validateSchema(Pack, input);
    if (issues.length > 0) {
      findings.push(...issuesToFindings(issues, [subject]));
      return;
    }
    const pack = cloneJson(input) as Pack;
    if (loaded.some((other) => other.id === pack.id)) {
      findings.push(createFinding("PACK_DUPLICATE", [pack.id], { pack: pack.id }));
      return;
    }
    loaded.push(pack);
  });

  const byId = new Map(loaded.map((pack) => [pack.id, pack]));
  for (const pack of loaded) {
    findings.push(...checkPackHeader(pack, byId));
  }
  findings.push(...checkDefinitions(loaded, byId));

  if (hasErrors(findings)) throw new RegistryError(sortFindings(findings));
  return buildRegistry(loaded);
}

function checkPackHeader(pack: Pack, byId: ReadonlyMap<string, Pack>): Finding[] {
  const findings: Finding[] = [];
  if (pack.vocabulary > TRAIT_VOCABULARY_VERSION) {
    findings.push(
      createFinding("PACK_VOCABULARY_UNSUPPORTED", [pack.id], {
        pack: pack.id,
        required: pack.vocabulary,
        provided: TRAIT_VOCABULARY_VERSION,
      }),
    );
  }
  for (const [required, range] of Object.entries(pack.requires ?? {})) {
    const dependency = byId.get(required);
    if (!dependency) {
      findings.push(
        createFinding("PACK_REQUIREMENT_MISSING", [pack.id], { pack: pack.id, required }),
      );
    } else if (!satisfies(dependency.version, range)) {
      findings.push(
        createFinding("PACK_REQUIREMENT_VERSION", [pack.id], {
          pack: pack.id,
          required,
          range,
          version: dependency.version,
        }),
      );
    }
  }
  return findings;
}

interface Definition {
  kind: DefinitionKind;
  id: string;
  pack: string;
}

function definitionsOf(pack: Pack): Definition[] {
  return [
    ...(pack.types ?? []).map((d) => ({ kind: "type" as const, id: d.id, pack: pack.id })),
    ...(pack.categories ?? []).map((d) => ({ kind: "category" as const, id: d.id, pack: pack.id })),
    ...(pack.actions ?? []).map((d) => ({ kind: "action" as const, id: d.id, pack: pack.id })),
    ...(pack.ports ?? []).map((d) => ({ kind: "port" as const, id: d.id, pack: pack.id })),
    ...(pack.controls ?? []).map((d) => ({ kind: "control" as const, id: d.id, pack: pack.id })),
  ];
}

function checkDefinitions(packs: readonly Pack[], byId: ReadonlyMap<string, Pack>): Finding[] {
  const findings: Finding[] = [];
  const all = packs.flatMap(definitionsOf);

  for (const definition of all) {
    if (namespaceOf(definition.id) !== definition.pack) {
      const prefix = `${definition.pack}.`;
      findings.push(
        createFinding("PACK_NAMESPACE", [definition.pack], {
          kind: definition.kind,
          id: definition.id,
          pack: definition.pack,
          prefix,
        }),
      );
    }
  }

  const seen = new Set<string>();
  for (const definition of all) {
    const key = `${definition.kind}:${definition.id}`;
    if (seen.has(key)) {
      findings.push(
        createFinding("PACK_DEFINITION_DUPLICATE", [definition.pack], {
          kind: definition.kind,
          id: definition.id,
        }),
      );
    }
    seen.add(key);
  }

  for (const pack of packs) {
    // A pack sees its own definitions and those of the packs it requires, transitively.
    const visible = new Set<string>();
    const visit = (id: string) => {
      const current = byId.get(id);
      if (visible.has(id) || !current) return;
      visible.add(id);
      for (const required of Object.keys(current.requires ?? {})) visit(required);
    };
    visit(pack.id);
    const isVisible = (kind: DefinitionKind, id: string) =>
      all.some((d) => d.kind === kind && d.id === id && visible.has(d.pack));
    const variables = new Set(Object.keys(pack.terraform?.variables ?? {}));
    (pack.types ?? []).forEach((type, index) => {
      findings.push(...checkType(pack.id, type, `/types/${index}`, isVisible));
      findings.push(...checkTerraform(pack.id, type, `/types/${index}`, isVisible, variables));
    });
  }
  return findings;
}

/**
 * Checks a type's Terraform mapping: the properties, item fields, types and variables it names
 * exist. Item fields are checked against the item schema of the array property.
 */
function checkTerraform(
  packId: string,
  type: TypeDefinition,
  base: string,
  isVisible: (kind: DefinitionKind, id: string) => boolean,
  variables: ReadonlySet<string>,
): Finding[] {
  const mapping = type.terraform;
  if (!mapping) return [];
  const findings: Finding[] = [];
  const unknown = (path: string, kind: string, id: string) =>
    findings.push(
      createFinding("PACK_REFERENCE_UNKNOWN", [packId, type.id], { path, pack: packId, kind, id }),
    );
  const properties: Record<string, unknown> = type.properties ?? {};
  /**
   * The fields that values read inside `each` of an array property: the item schema's fields
   * for arrays of objects, the outer fields for arrays of plain values; undefined when the
   * property is not an array.
   */
  const itemFields = (
    names: Record<string, unknown>,
    property: string,
  ): Record<string, unknown> | undefined => {
    const schema = names[property] as
      | { type?: string; items?: { type?: string; properties?: Record<string, unknown> } }
      | undefined;
    if (schema?.type !== "array") return undefined;
    return schema.items?.type === "object" ? (schema.items.properties ?? {}) : names;
  };
  const checkWhere = (where: Record<string, unknown> | undefined, path: string, names: object) => {
    for (const field of Object.keys(where ?? {})) {
      if (!(field in names)) unknown(`${path}/where/${field}`, "property", field);
    }
  };
  const checkValues = (
    values: Record<string, TerraformValue> | undefined,
    path: string,
    fields: Record<string, unknown> | undefined,
  ) => {
    for (const [argument, spec] of Object.entries(values ?? {})) {
      const at = `${path}/${argument}`;
      const names = fields ?? properties;
      if ("property" in spec && !(spec.property in names)) unknown(at, "property", spec.property);
      if ("typeOf" in spec) {
        if (!(spec.typeOf in names)) unknown(at, "property", spec.typeOf);
        for (const id of Object.keys(spec.map)) if (!isVisible("type", id)) unknown(at, "type", id);
      }
      if (
        "reference" in spec &&
        spec.reference !== "placement" &&
        spec.reference !== "item" &&
        !(spec.reference in names)
      ) {
        unknown(at, "property", spec.reference);
      }
      if ("reference" in spec) {
        for (const id of spec.types ?? []) if (!isVisible("type", id)) unknown(at, "type", id);
      }
      if ("referencedBy" in spec && !isVisible("type", spec.referencedBy.type)) {
        unknown(at, "type", spec.referencedBy.type);
      }
      if ("variable" in spec && !variables.has(spec.variable)) {
        unknown(at, "variable", spec.variable);
      }
      if (
        "orVariable" in spec &&
        spec.orVariable !== undefined &&
        !variables.has(spec.orVariable)
      ) {
        unknown(at, "variable", spec.orVariable);
      }
    }
  };
  interface Block {
    readonly each?: string;
    readonly where?: Record<string, unknown>;
    readonly attributes: Record<string, TerraformValue>;
    readonly blocks?: readonly Block[];
  }
  const checkBlocks = (
    blocks: readonly Block[] | undefined,
    path: string,
    outer: Record<string, unknown>,
  ) => {
    (blocks ?? []).forEach((block, index) => {
      const at = `${path}/blocks/${index}`;
      let fields = outer;
      if (block.each !== undefined) {
        const items = itemFields(outer, block.each);
        if (!items) unknown(`${at}/each`, "property", block.each);
        fields = items ?? outer;
      }
      checkWhere(block.where, at, fields);
      checkValues(block.attributes, `${at}/attributes`, fields);
      checkBlocks(block.blocks, at, fields);
    });
  };
  checkValues(mapping.attributes, `${base}/terraform/attributes`, undefined);
  checkBlocks(mapping.blocks, `${base}/terraform`, properties);
  (mapping.extra ?? []).forEach((extra, index) => {
    const at = `${base}/terraform/extra/${index}`;
    let fields = properties;
    if (extra.each !== undefined) {
      const items = itemFields(properties, extra.each);
      if (!items) unknown(`${at}/each`, "property", extra.each);
      fields = items ?? properties;
    }
    checkWhere(extra.where, at, properties);
    checkValues(extra.attributes, `${at}/attributes`, fields);
    checkBlocks(extra.blocks, at, fields);
  });
  return findings;
}

function checkType(
  packId: string,
  type: TypeDefinition,
  base: string,
  isVisible: (kind: DefinitionKind, id: string) => boolean,
): Finding[] {
  const findings: Finding[] = [];
  const unknown = (path: string, kind: string, id: string) =>
    findings.push(
      createFinding("PACK_REFERENCE_UNKNOWN", [packId, type.id], { path, pack: packId, kind, id }),
    );

  if (!isVisible("category", type.category)) unknown(`${base}/category`, "category", type.category);

  const traits = type.traits ?? {};
  traits.endpoint?.ports?.forEach((port, i) => {
    if (!isVisible("port", port)) unknown(`${base}/traits/endpoint/ports/${i}`, "port", port);
  });
  const accessControlled = traits["access-controlled"];
  if (accessControlled) {
    for (const [level, actions] of Object.entries(accessControlled.levels)) {
      actions.forEach((action, i) => {
        if (!isVisible("action", action)) {
          unknown(`${base}/traits/access-controlled/levels/${level}/${i}`, "action", action);
        }
      });
    }
    accessControlled.publicActions?.forEach((action, i) => {
      if (!isVisible("action", action)) {
        unknown(`${base}/traits/access-controlled/publicActions/${i}`, "action", action);
      }
    });
  }

  for (const control of Object.keys(traits.controls ?? {})) {
    if (!isVisible("control", control)) {
      unknown(`${base}/traits/controls/${control}`, "control", control);
    }
  }

  const checkRules = (rules: readonly BaseRule[] | undefined, at: string) => {
    rules?.forEach((rule, r) => {
      const path = `${at}/${r}`;
      if (!(PEER_KEYWORDS as readonly string[]).includes(rule.peer) && !parseCidr(rule.peer)) {
        unknown(`${path}/peer`, "rule peer", rule.peer);
      }
      rule.ports?.forEach((port, i) => {
        if (!isVisible("port", port) && !parsePortRange(port)) {
          unknown(`${path}/ports/${i}`, "port", port);
        }
      });
    });
  };
  checkRules(traits["traffic-filter"]?.baseRules, `${base}/traits/traffic-filter/baseRules`);
  const defaultFilter = traits.zone?.defaultFilter;
  if (defaultFilter) {
    if (!isVisible("type", defaultFilter.type)) {
      unknown(`${base}/traits/zone/defaultFilter/type`, "type", defaultFilter.type);
    }
    checkRules(defaultFilter.rules, `${base}/traits/zone/defaultFilter/rules`);
  }

  (type.accepts ?? []).forEach((rule, r) => {
    const path = `${base}/accepts/${r}`;
    if (rule.from?.type && !isVisible("type", rule.from.type)) {
      unknown(`${path}/from/type`, "type", rule.from.type);
    }
    if (rule.from?.category && !isVisible("category", rule.from.category)) {
      unknown(`${path}/from/category`, "category", rule.from.category);
    }
    if (rule.from?.trait && !isTraitId(rule.from.trait)) {
      unknown(`${path}/from/trait`, "trait", rule.from.trait);
    }
    rule.actions?.forEach((action, i) => {
      if (!isVisible("action", action)) unknown(`${path}/actions/${i}`, "action", action);
    });
    rule.ports?.forEach((port, i) => {
      if (!isVisible("port", port)) unknown(`${path}/ports/${i}`, "port", port);
    });
  });

  const properties = type.properties ?? {};
  (type.required ?? []).forEach((name, i) => {
    if (!(name in properties)) unknown(`${base}/required/${i}`, "property", name);
  });
  // The types, categories and traits that references may name must exist.
  const checkAllowed = (schema: unknown, path: string): void => {
    if (typeof schema !== "object" || schema === null) return;
    const node = schema as Record<string, unknown>;
    const allowed = node["x-component-types"] as AllowedComponents | undefined;
    const at = `${path}/x-component-types`;
    allowed?.types?.forEach((id, i) => {
      if (!isVisible("type", id)) unknown(`${at}/types/${i}`, "type", id);
    });
    allowed?.categories?.forEach((id, i) => {
      if (!isVisible("category", id)) unknown(`${at}/categories/${i}`, "category", id);
    });
    allowed?.traits?.forEach((id, i) => {
      if (!isTraitId(id)) unknown(`${at}/traits/${i}`, "trait", id);
    });
    checkAllowed(node.items, `${path}/items`);
    for (const [name, child] of Object.entries((node.properties as object | undefined) ?? {})) {
      checkAllowed(child, `${path}/properties/${name}`);
    }
  };
  for (const [name, schema] of Object.entries(properties)) {
    checkAllowed(schema, `${base}/properties/${name}`);
  }

  for (const slot of bindingSlots(traits)) {
    const path = `${base}/traits/${slot.trait}/${slot.parameter}`;
    const property = properties[slot.binding.property];
    if (!property) {
      unknown(path, "property", slot.binding.property);
    } else if (!fits(property, slot.expectation)) {
      findings.push(
        createFinding("PACK_BINDING_MISMATCH", [packId, type.id], {
          path,
          pack: packId,
          trait: slot.trait,
          parameter: slot.parameter,
          property: slot.binding.property,
          expected: describeExpectation(slot.expectation),
        }),
      );
    }
  }

  for (const [name, schema] of Object.entries(properties)) {
    if (schema.default !== undefined) {
      const issues = validateSchema(schema, schema.default);
      if (issues.length > 0) {
        findings.push(
          createFinding("PACK_PROPERTY_DEFAULT_INVALID", [packId, type.id], {
            property: name,
            type: type.id,
          }),
        );
      }
    }
  }
  return findings;
}

function fits(schema: PropertySchema, expectation: BindingExpectation): boolean {
  switch (expectation.kind) {
    case "enum":
      return (
        schema.type === "string" &&
        Array.isArray(schema.enum) &&
        schema.enum.every((value) => expectation.values.includes(value))
      );
    case "boolean":
    case "string":
    case "integer":
      return schema.type === expectation.kind;
    case "references":
      return (
        schema.type === "array" &&
        schema.items.type === "string" &&
        schema.items["x-component-ref"] === true
      );
    case "reference":
      return schema.type === "string" && schema["x-component-ref"] === true;
    case "reference-or-references":
      return fits(schema, { kind: "reference" }) || fits(schema, { kind: "references" });
    case "string-or-strings":
      return (
        (schema.type === "string" && schema["x-component-ref"] !== true) ||
        fits(schema, { kind: "strings" })
      );
    case "strings":
      return (
        schema.type === "array" &&
        schema.items.type === "string" &&
        schema.items["x-component-ref"] !== true
      );
    case "objects": {
      if (schema.type !== "array" || schema.items.type !== "object") return false;
      const fields = schema.items.properties;
      return expectation.fields.every((field) => {
        const fieldSchema = fields[field.name];
        if (field.boolean) return fieldSchema?.type === "boolean";
        if (fieldSchema?.type !== "string") return false;
        return !field.reference || fieldSchema["x-component-ref"] === true;
      });
    }
  }
}

function buildRegistry(packs: readonly Pack[]): Registry {
  const packInfos = packs
    .map(
      (pack): PackInfo => ({
        id: pack.id,
        version: pack.version,
        label: pack.label,
        ...(pack.description === undefined ? {} : { description: pack.description }),
        vocabulary: pack.vocabulary,
        requires: { ...(pack.requires ?? {}) },
        ...(pack.terraform === undefined ? {} : { terraform: pack.terraform }),
        meta: pack.meta ?? {},
      }),
    )
    .sort((a, b) => compareStrings(a.id, b.id));

  const types = packs.flatMap((pack) =>
    (pack.types ?? []).map(
      (type): ComponentType => ({
        id: type.id,
        pack: pack.id,
        label: type.label,
        ...(type.description === undefined ? {} : { description: type.description }),
        category: type.category,
        traits: type.traits ?? {},
        ...(type.accepts === undefined ? {} : { accepts: type.accepts }),
        properties: type.properties ?? {},
        required: type.required ?? [],
        ...(type.terraform === undefined ? {} : { terraform: type.terraform }),
        meta: type.meta ?? {},
      }),
    ),
  );
  const categories = packs.flatMap((pack) =>
    (pack.categories ?? []).map((category): CategoryInfo => ({ ...category, pack: pack.id })),
  );
  const actions = packs.flatMap((pack) =>
    (pack.actions ?? []).map((action): ActionInfo => ({ ...action, pack: pack.id })),
  );
  const ports = packs.flatMap((pack) =>
    (pack.ports ?? []).map((port): PortInfo => ({ ...port, pack: pack.id })),
  );
  const controls = packs.flatMap((pack) =>
    (pack.controls ?? []).map((control): ControlInfo => ({ ...control, pack: pack.id })),
  );

  const index = <T extends { id: string }>(items: readonly T[]) =>
    new Map(items.map((item) => [item.id, item]));
  const packIndex = index(packInfos);
  const typeIndex = index(types);
  const categoryIndex = index(categories);
  const actionIndex = index(actions);
  const portIndex = index(ports);
  const controlIndex = index(controls);

  const registry: Registry = {
    vocabulary: TRAIT_VOCABULARY_VERSION,
    packs: packInfos,
    types,
    categories,
    actions,
    ports,
    controls,
    getPack: (id) => packIndex.get(id),
    getType: (id) => typeIndex.get(id),
    getCategory: (id) => categoryIndex.get(id),
    getAction: (id) => actionIndex.get(id),
    getPort: (id) => portIndex.get(id),
    getControl: (id) => controlIndex.get(id),
    resolvePacks: (ids) => {
      const resolved = new Set<string>();
      const visit = (id: string) => {
        const pack = packIndex.get(id);
        if (!pack || resolved.has(id)) return;
        resolved.add(id);
        for (const required of Object.keys(pack.requires)) visit(required);
      };
      for (const id of ids) visit(id);
      return [...resolved].sort(compareStrings);
    },
  };
  return Object.freeze(registry);
}
