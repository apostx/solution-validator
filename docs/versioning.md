# Versions and stability

> **Status:** Decided in Iteration 37 (Q50). The rules below apply from 1.0. Releasing 1.0 is a separate decision of the product owner. Until then, the notes under [Before 1.0](#before-10) apply.

SolutionValidator has several version numbers. Each one says something different, and each one changes under its own rules.

| Version | Where | What it versions |
|---|---|---|
| Library version | `package.json`, `VERSION`, `library.version` in results | The package: its API, its analyses and its official packs |
| Solution format | `schemaVersion` in a solution, `SOLUTION_SCHEMA_VERSION` | The structure of solutions |
| Task format | `schemaVersion` in a task, `TASK_SCHEMA_VERSION` | The structure of tasks |
| Trait vocabulary | `vocabulary` in a pack, `TRAIT_VOCABULARY_VERSION`, `vocabulary` in results | The traits and their parameters that packs may use |
| Pack version | `version` in a pack, `packs` in results | One pack's types, properties, ports, controls and mappings |

## Library version

The library follows [Semantic Versioning](https://semver.org). The public API is what `src/index.ts` exports, the package's `exports` map (the package and `packs/*`), the formats in [formats.md](formats.md), the JSON Schemas in `schemas/`, and the finding and evidence codes in [finding-codes.md](finding-codes.md).

**Major** (breaking):

- removing or renaming an export, or changing a function's parameters or return type in a way that existing callers notice;
- removing a field from a result, or changing what a field means;
- removing a finding or evidence code, changing its severity, or removing or renaming one of its `params`;
- dropping support for a solution format, task format or trait vocabulary version that the previous major version read;
- raising the required Node.js version or the ECMAScript level of the build;
- a major version of an official pack (see [Pack versions](#pack-versions)).

**Minor:**

- new exports, new optional options and input fields, and new fields in results;
- new analyses, requirement types, finding codes, evidence codes and trait parameters (with a new trait vocabulary version);
- minor versions of official packs;
- a verdict that changes because the library now understands more of the model, for example a new trait or a new property that a pack binds. The changelog and the implementation notes in [design.md](design.md) list such changes.

**Patch:**

- bug fixes, including fixes that change a verdict that was wrong; the changelog says which results change;
- patch versions of official packs;
- changes to message texts (`message`) and descriptions. Consumers should rely on codes and `params`, not on texts.

**Always:** the same input, options and library version give the same result, in the same order ([determinism](design.md#8-determinism)). The Terraform export is a starting point, not a deployable configuration: a minor version may export more resources and blocks for the same solution, and fewer notes.

## Solution and task formats

`schemaVersion` is an integer. New optional fields do not change it: they are minor changes of the library. A change that existing documents cannot follow, such as a removed or renamed field, gets a new `schemaVersion`. When that happens, the library keeps reading the previous version for the rest of that major version and reports a finding that the document uses an older format. Today both formats are at version 1.

## Trait vocabulary

The trait vocabulary version is an integer that grows by one whenever traits or their parameters are added. A pack declares the version it needs (`vocabulary`), and the library loads packs up to its own version. A pack written for an older vocabulary keeps loading as long as the traits it uses still exist; the library never changes what an existing trait parameter means within a major version. Removing a trait or a parameter, or changing its meaning, is a major change of the library. The history of the vocabulary is in [formats.md](formats.md#trait-parameters-vocabulary-20).

## Pack versions

Each pack has its own semantic version, independent of the library's:

- **Major:** removing or renaming a type, property, category, action, port or control id; changing what one means; removing a property value, or adding a required property.
- **Minor:** new types, properties, property values, ports, controls, accept rules and Terraform mappings; a new required trait vocabulary version.
- **Patch:** fixes to labels, descriptions and notes, and fixes to accept rules or trait bindings that were wrong.

A pack's `requires` names the versions of the packs it builds on, exactly or with a caret range (`^1.2.0`). A caret range accepts later minor and patch versions of the same major version, so a pack written against `aws` `^1.2.0` keeps loading when `aws` 1.3.0 adds types.

The official packs (`core`, `aws`, `azure`, `gcp`, `onprem`) ship with the library. A release of the library may raise their versions by the rules above. A result lists the packs and versions it used (`packs`), so a consumer can tell when an official pack changed.

## Before 1.0

- **Library:** below 1.0, a breaking change raises the minor version (for example 0.38.0 to 0.39.0), and other changes raise the patch version. In practice, every iteration has been a minor release, and verdicts may change between them. Pin an exact version, and read the changelog and the implementation notes when you upgrade (see [migration.md](migration.md)).
- **Official packs** are 0.x versions. A caret range on a 0.x version accepts only patch releases (`^0.21.0` accepts 0.21.5, not 0.22.0), as in npm. A custom pack that requires an official pack therefore has to raise its `requires` with every minor release of that pack. The official packs will be released as 1.0.0 together with the library's 1.0 (Q59), so that caret ranges keep working from then on.
- **Formats:** the solution and task formats are still at version 1. Fields have only been added so far; no field has been removed or renamed.
