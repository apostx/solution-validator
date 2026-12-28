# Upgrading

> **Status:** Written in Iteration 37 (Q50) for the 0.x releases. Each later release that needs action from consumers adds a section here.

This guide is for consumers who upgrade SolutionValidator, and for authors of their own packs. The rules for each kind of version are in [versioning.md](versioning.md).

## How to upgrade

1. **Pin an exact version** below 1.0. Each 0.x minor release may change results.
2. **Read the changelog** ([CHANGELOG.md](../CHANGELOG.md)) and, for each iteration in between, its implementation notes in [design.md](design.md). The notes say when existing results change and why.
3. **Compare by code, not by text.** Rely on `verdict`, finding and evidence `code`s and their `params`. Message texts and descriptions may change in any release.
4. **Expect more findings and facts.** New analyses, warnings and evidence come with minor releases. For example, 0.36.0 added the `COMPONENT_UNCONNECTED` warning. A consumer that treats every warning as a failure, or counts findings, sees the difference.
5. **Check the packs in the result.** Every analysis result lists the trait vocabulary and the packs it used, with their versions (`vocabulary`, `packs`). A stored result can be compared with a new one only for the same pack versions.

## Results

So far, results have only gained fields; none has been removed or renamed.

| Version | Change | Action |
|---|---|---|
| 0.14.0 | `reachable` requirement results carry their `chain` as data (#45). `TASK_ROLE_UNASSIGNED` and `ROLE_UNASSIGNED` only apply when no component has the role (#41). | Show chains from the data instead of parsing evidence texts. |
| 0.27.0 | Requirements that check each matching component on its own list them in `items`, with a verdict and evidence each. | Credit partial results from `items`, if wanted; the requirement's own verdict did not change. |
| 0.28.0 | `any-of` requirement groups, with their alternatives in `members`. | Handle `type: "any-of"` when walking requirement results. |
| 0.36.0 | `COMPONENT_UNCONNECTED` warnings in `connection-validity`. | See step 4 above. |
| 0.38.0 | Terraform blocks can hold nested `blocks` (`TerraformBlockOutput.blocks`). | Walk nested blocks if you read the export as data; `hcl` and `json` already contain them. |
| 0.46.0 | `reachable` requirements accept `survives` (#134), with the new evidence codes `CHAIN_SURVIVES`, `CHAIN_LOST`, `CHAIN_SURVIVAL_UNKNOWN` and `FAILURE_NONE_NAMED`. The Azure and Google Cloud DNS records and the on-premises load balancer declare `healthChecks: false`, which only `survives` reads. | Nothing, unless you use it; no result changed. |
| 0.48.0 | The `least-privilege` requirement (`GRANTS_MINIMAL`, `GRANT_UNUSED`, `GRANT_BROADER`, `GRANT_USE_UNKNOWN`, `GRANTS_NONE`, `GRANTS_NOT_MODELED`), with `items` per component. | Handle `type: "least-privilege"` if you list requirement types. |
| 0.49.0 | `reachable` requirements accept `encryptedInTransit` (`CHAIN_ENCRYPTED`, `HOP_NOT_ENCRYPTED`, `HOP_ENCRYPTION_UNKNOWN`). Port definitions may say whether they are `encrypted` (vocabulary 24); the official `core` 0.2.9, `aws` 0.27.0 and `azure` 0.17.0 packs do. | Nothing, unless you use it; no result changed. |
| 0.50.0 | `undecidable` requirement results and items have `missing`, the unset properties that made them undecidable. `MissingProperty` is exported. | Nothing; read it to ask for the settings that would decide a result. |
| 0.51.0 | The `gcp` pack 0.5.0 adds `gcp.kms-key` and `gcp.secret`, and a `kmsKey` property on Firestore, Cloud Storage, Cloud SQL and Pub/Sub topics. | Nothing; set `kmsKey` to model customer-managed keys. |

## Verdicts that fixes changed

These patch releases and fixes change verdicts that were wrong before. Results stored with earlier versions differ for the cases named.

| Version | Fix |
|---|---|
| 0.23.1 | `not-reachable` checks each port of the target, not only the first (#64). |
| 0.25.1 | The Application Load Balancer and Application Gateway check the health of their targets (#75). |
| 0.26.1 | Redundancy evidence says why a component is not redundant (#79). Evidence only; verdicts are unchanged. |
| 0.28.1 | `encrypted` treats a key reference to a component that is not a key as no customer-managed key (#86). |
| 0.31.1 | Invocations of components reached through the provider are not filtered, and DAX has its ports (#105). |
| 0.32.0 | A store or function no longer counts as an encryption key; only types with the `key` trait do (#97). |
| 0.40.0 | Filters of one type on the same component or zone are evaluated together (Q55). Traffic that one of an instance's AWS security groups allows and another does not mention passes now; it failed before. |
| 0.43.0 | Private Google Access no longer reaches a Cloud SQL public IP address, a load balancer or a Cloud DNS record (Q61). Such traffic from a subnet without another way out passed with the `gcp` 0.1.0 pack; it fails now. |
| 0.44.0 | A KMS key qualifies as the key of an RDS database or EFS file system (#124). A group without members that runs one instance, or none, is `single`, wherever it is placed (#130); under `strict`, a group in several zones without a size is `undecidable`, so set `desiredCount`, `desiredCapacity`, `nodes`, `capacity` or `servers`. S3 replication is one-way: a bucket that only receives replication is no longer redundant across regions (#131). A component that is `single` without a known failure domain or region, such as a storage account without zone redundancy, fails `redundant` instead of being `undecidable`. The texts of `SINGLE_REGION` (#132) and the `together` evidence (#135) changed; their parameters did not. |
| 0.45.0 | Forwarders of the official packs name the components their routes may lead to (#133). A Route 53 record, an Azure DNS record, Traffic Manager, Front Door, a load balancer or a Cloud DNS record that routes to another kind of component, such as a function, is `NETWORK_REFERENCE_INVALID` now, and the route counts as none in the access analysis and in `failover`. No fixture or demo result changed. |
| 0.47.0 | A Regional EFS file system counts as surviving the loss of an availability zone only when it is placed in subnets of two or more zones, its mount targets (#142). With one zone it is `single`, and without placement `undecidable`. Place a file system in every subnet that has a mount target. The `aws` pack 0.26.0 needs vocabulary 23. |

## Your own packs

- **Trait vocabulary.** A pack declares the vocabulary version it needs, and loads with any library that provides at least that version. Vocabulary 2 (0.5.0) removed `group.zones`; placement says where a group runs. Every later vocabulary only added traits and parameters. The history is in [formats.md](formats.md#trait-parameters).
- **Requiring official packs.** The official packs are 0.x versions, and a caret range on a 0.x version accepts only patch releases: `"requires": { "aws": "^0.21.0" }` does not load with `aws` 0.22.0. Raise the range when you upgrade the library. The version of each official pack is in the result's `packs` and in the pack's `version`.
- **New core ports and controls.** When `core` adds ports (for example `mssql` and `smb` in 0.33.0, AMQP, Kafka and LDAP in 0.37.0) or controls (in 0.35.0), filters that allow every port expose the new ports too. The exposure facts list the new ports, and the verdicts stay the same.
- **Terraform mappings.** Since the export arrived in 0.12.0, mappings have only gained features, most recently nested blocks, `item`, `typeOf`, extra resources over objects and `where` on extra resources (0.38.0). Existing mappings keep their output.

## Toward 1.0

Releasing 1.0 is a separate decision. The owner decided what changes with it:

- **`ParseResult`** is deprecated since 0.40.0 and will be removed in 1.0. Use `ParseSolutionResult`; it is the same type (Q58).
- **Official packs** will be released as 1.0.0 with the library's 1.0 (Q59). Raise the `requires` of your packs to `^1.0.0` then; caret ranges will accept later minor releases from that point on.
