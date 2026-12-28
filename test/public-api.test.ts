import { expect, expectTypeOf, it } from "vitest";
import type { ParseResult, ParseSolutionResult } from "../src/index";
import * as api from "../src/index";

// The runtime exports of the package. Removing or renaming one is a breaking change (see
// docs/versioning.md); adding one is a minor change, and this list is updated with it.
it("keeps the public runtime exports", () => {
  expect(Object.keys(api).sort()).toEqual([
    "ANALYSIS_IDS",
    "AcceptRule",
    "ActionDefinition",
    "AnyOfRequirement",
    "AuthenticatedRequirement",
    "Binding",
    "CategoryDefinition",
    "Component",
    "ConfiguredRequirement",
    "ControlDefinition",
    "EVIDENCE_CODES",
    "EncryptedRequirement",
    "FINDING_CODES",
    "FailoverRequirement",
    "Intent",
    "LIBRARY_NAME",
    "LeastPrivilegeRequirement",
    "NotReachableRequirement",
    "Pack",
    "PortDefinition",
    "PropertySchema",
    "ProvidedComponent",
    "ReachableRequirement",
    "RecoverableRequirement",
    "RedundantRequirement",
    "RegistryError",
    "Requirement",
    "RoleDefinition",
    "SOLUTION_SCHEMA_VERSION",
    "Selector",
    "SingleRequirement",
    "Solution",
    "TASK_SCHEMA_VERSION",
    "TRAIT_IDS",
    "TRAIT_VOCABULARY_VERSION",
    "Task",
    "TerraformBlock",
    "TerraformMapping",
    "TerraformPackSettings",
    "TerraformValue",
    "TraitParameters",
    "Traits",
    "TypeDefinition",
    "TypeSelector",
    "UsesRequirement",
    "VERSION",
    "analyze",
    "checkRequirements",
    "collect",
    "createRegistry",
    "exportTerraform",
    "listFindings",
    "parseSolution",
    "parseTask",
    "renderMessage",
  ]);
});

it("keeps the deprecated ParseResult as an alias of ParseSolutionResult (Q58)", () => {
  expectTypeOf<ParseResult>().toEqualTypeOf<ParseSolutionResult>();
  expectTypeOf(api.parseSolution).returns.toEqualTypeOf<ParseSolutionResult>();
});
