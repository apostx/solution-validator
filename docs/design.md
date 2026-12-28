# SolutionValidator — Technical Design

> **Status:** Approved for the first version (initial) · 2026-11-10
>
> - **Decided**: approved by the product owner. "Initial" marks a recommendation accepted for now that may be revisited once real work shows how it holds up.
> - **Proposed**: a suggestion awaiting a decision. Not a requirement until it is approved.
>
> Related documents:
> - Product intent: [product-vision.md](product-vision.md)
> - Component types, traits and packs: [component-model.md](component-model.md)
> - Iteration plan: [roadmap.md](roadmap.md)
>
> Open questions are listed in [§12](#12-open-questions) and referenced by ID (Q1, Q2, …).

## 1. Context

SolutionValidator is a deterministic, provider-neutral validator. It analyzes a designed software or infrastructure solution: does it work, and does it meet a task's requirements? This document describes how we intend to build it. Where a decision here explicitly supersedes the vision, this document takes precedence. Otherwise it does not extend the product scope.

## 2. Decisions so far

| Topic | Decision | Status |
|---|---|---|
| Language and runtime | TypeScript. Runs in the browser and in Node.js, with no server component. Consumer apps (first: ArchitectMate) are hosted on GitHub Pages. | Decided |
| Distribution | This repository contains the library and its official packs, published to npm as `solution-validator`. ArchitectMate lives in a separate repository and uses the npm package. | Decided |
| Input format | JSON, described by TypeScript types and validated with JSON Schema. | Decided |
| Relationship semantics | A relationship is an *intent*: "A must be able to reach B for purpose P". The engine proves or disproves it. | Decided |
| Generic component model | AWS is not the target. Component types are JSON configuration that composes a fixed vocabulary of behaviors (*traits*) implemented in the engine. See [component-model.md](component-model.md). | Decided (vocabulary initial, Q10; version 2 since Iteration 5) |
| Packs | Component types come in loadable packs: AWS, Azure, on-premises and custom packs. A consumer pulls in the packs it needs. | Decided (distribution initial, Q11) |
| Scoring | Not part of the library. The library validates: things work, fail or cannot be decided. Consumers decide how to score. This supersedes the vision's mentions of task-specific scoring. | Decided |
| Metadata | Components, intents, types, requirements and the solution can carry free-form `meta`. The library never interprets it; a query returns it together with structural facts. | Decided (query API initial, Q12) |
| Explanations | Every finding has a stable code, parameters, and a default English message rendered from a template. Consumers may translate the message. | Decided |
| Project language | All code, identifiers, comments, documentation, commit messages and PR descriptions are in English. | Decided |
| Versioning | Semantic Versioning, with commits in the Conventional Commits format (`feat:`, `fix:`, `docs:`, …). | Decided |
| License | AGPL-3.0, the strictest license GitHub's license picker offers. | Decided |
| AI | No AI in analysis, requirement checks or explanations. | Decided (vision) |
| Where decisions live | Requirements, decisions and the iteration plan are kept in this repository. Development continues in online (cloud) sessions that only see the repository. | Decided |
| Demo | A minimal visual sandbox, strictly a tech demo, deployed to this repository's GitHub Pages. See [§9](#9-demo-sandbox). | Decided |
| Working defaults | All recommendations (Q1–Q12) are accepted for now. They are revisited if real work shows they need to change. | Decided (initial) |

## 3. Architecture

```
packs (JSON) ──▶ createRegistry ──┐
                                  ▼
solution (JSON) ──▶ parseSolution ──▶ model ──▶ analyze ──▶ AnalysisResult
                                                               │
                   task (JSON) ──▶ checkRequirements ◀─────────┤
                                                               │
                                   collect ◀───────────────────┘
```

- **Packs and registry.** Packs are JSON bundles of component types (see [component-model.md](component-model.md)). The registry loads and validates them and resolves type ids.
- **Core model.** A provider-neutral graph of typed components, their placement (containment), intents and metadata. It knows nothing about any provider.
- **Traits.** The only place where behavior is implemented. Engine code contains no provider-specific logic; provider knowledge lives in packs.
- **Analysis.** Runs a configurable set of analyses. It is useful on its own, without a task.
- **Requirements.** Checks a task's requirements against an analysis result. It only reads analysis results and never analyzes again.
- **Query.** Returns metadata and structural facts so consumers can build their own scoring or metrics.

Public API sketch (names are not final):

```ts
const registry = createRegistry([corePack, awsPack]);          // validated on load
const parsed = parseSolution(json, registry);                   // returns errors instead of throwing
const analysis = analyze(parsed.model, {
  level: "logical",
  analyses: ["connection-validity", "access"],
});
const requirements = checkRequirements(parsed.model, analysis, task); // optional
const facts = collect(parsed.model, analysis);                  // optional: meta + structural facts
```

## 4. Description model

The example below is a minimal serverless application at the logical level, using types from the AWS pack. It shows the shape of the model. The implemented format is described in [formats.md](formats.md).

```json
{
  "schemaVersion": 1,
  "packs": ["core", "aws"],
  "components": [
    { "id": "users", "type": "core.internet" },
    { "id": "api", "type": "aws.api-gateway",
      "properties": { "endpoint": "public",
                      "routes": [{ "path": "/orders", "target": "orders-fn" }] } },
    { "id": "orders-fn", "type": "aws.lambda",
      "properties": { "permissions": [{ "resource": "orders-table", "access": "read-write" }] },
      "meta": { "points": 2 } },
    { "id": "orders-table", "type": "aws.dynamodb" },
    { "id": "uploads", "type": "aws.s3", "properties": { "publicAccess": false } }
  ],
  "intents": [
    { "id": "i1", "from": "users", "to": "api", "port": "https" },
    { "id": "i2", "from": "api", "to": "orders-fn", "action": "invoke" },
    { "id": "i3", "from": "orders-fn", "to": "orders-table", "action": "write" },
    { "id": "i4", "from": "orders-fn", "to": "uploads", "action": "write" }
  ]
}
```

Here `i4` would `fail`. The function is connected to the bucket, but it has no permission on it. This is the vision's core point: a connection alone does not prove access.

Key points:

- `packs` lists the packs the solution needs, so the input is self-describing.
- `properties` are defined by the component type's pack. They are optional unless the type says otherwise. Missing properties limit what can be decided; they do not make the model invalid.
- An intent states what is needed: a network `port` (or protocol), a service-level `action` (`invoke`, `read`, `write`), or both.
- Permissions are **logical** ("this function may write this table"). Policy documents (IAM, Azure RBAC) are not modeled.
- `placement` says where a component lives, for example a subnet inside a VPC. It is a list because some components span several zones. The serverless types of the first pack have no placement; placement becomes relevant with network zones (see [roadmap.md](roadmap.md)).
- The same fields accept **symbolic** values at the logical level (`"internet"`, `"https"`) and **concrete** values at the detailed level (`"0.0.0.0/0"`, `443`, `"10.0.1.0/24"`).
- `meta` is free-form consumer data. It is allowed on the solution, components and intents.

## 5. Results and verdicts

A verdict always has one of three states. It is never a boolean.

| State | Meaning |
|---|---|
| `pass` | Proven from the given data. |
| `fail` | Disproven from the given data. |
| `undecidable` | The given data, the packs or the supported analyses are not enough. The result lists what is missing. |

Every finding has this shape:

```ts
interface Finding {
  code: string;                  // stable, e.g. "ACCESS_PERMISSION_MISSING"
  severity: "error" | "warning" | "info";
  subjects: string[];            // component and intent ids
  params: Record<string, string | number>;
  message: string;               // default English text rendered from a template
}
```

For each intent the analysis reports the verdict and its evidence: the checks that were made (see [component-model.md §4](component-model.md#how-an-intent-is-verified)) and the setting that allowed or blocked each one. For `i4` above: "`orders-fn` has no permission on `uploads`" → `fail`, code `ACCESS_PERMISSION_MISSING`.

**Decided (Q3, initial): explicit assumptions.** For unspecified settings, the caller chooses a policy per analysis run:

- `strict`: anything unspecified makes the affected verdict `undecidable`.
- `pack-defaults`: the documented defaults declared in the pack are applied, and every assumption used is listed in the result. For example, a new S3 bucket blocks public access by default.

ArchitectMate would likely use `pack-defaults`, and detailed feasibility checks would use `strict`. In both cases the result never hides an assumption.

## 6. Analysis levels

- **Logical** (default): which component may call or access which, decided from logical settings:
  - in the first scope: public or private endpoints, API routes, function permissions and bucket public access;
  - once network traits are implemented: zone placement, public vs. private reachability through routers and gateways, and the role of traffic filters with symbolic sources and ports.

  No IP addresses are needed.
- **Detailed** (opt-in, implemented in Iteration 6 for IPv4): CIDR containment and overlaps, longest-prefix route matching, and port and CIDR rule evaluation, using the concrete values given. See [formats.md](formats.md#detailed-level).

The detailed level is a static feasibility check of the planned configuration. It does not simulate runtime behavior or guarantee a successful deployment.

The caller chooses which analyses run and at which level. Each analysis declares which levels it supports.

**Decided (Q2, initial):** the first version includes the `model-validity`, `connection-validity` and logical `access` analyses. The detailed level comes later.

## 7. Requirements, metadata and facts

**Decided:** the library does not score. It has no weights, points or complexity metrics. Consumers build those from requirement verdicts, metadata and facts.

### Requirement checks

**Decided (Q5, initial):** requirement checks stay in the library, because they are validation: a requirement passes, fails or cannot be decided. A task accepts many valid solutions, so requirements must not refer to component ids that the solver chose. **Decided (Q4, initial):** requirements select components with selectors:

- by the id of a component the task itself provides (for example a fixed "Users" endpoint);
- by component type (for example any `aws.dynamodb`);
- by category or trait (for example any `data-store`). This keeps tasks provider-neutral.

**Decided (Q27):** role tags are a fourth way: the task declares roles, the solver tags components with them (`roles`), and selectors match them (`role`). This lets a task name the component it means, such as the orders store, among several data stores, without knowing its id or type.

| Type | Meaning | Example |
|---|---|---|
| `reachable` | At least one matching target can be reached from the source through a chain of `pass` intents. | Users on the internet can write to a data store. |
| `not-reachable` | No matching target is directly accessible from the source, whether or not an intent exists. | No object storage is directly accessible from the internet. |
| `uses` | The solution contains at least *n* matching components. Lets a task prescribe a service or approach. | The solution uses `aws.lambda`. |

```json
{
  "schemaVersion": 1,
  "id": "orders-api",
  "packs": ["core", "aws"],
  "provided": [{ "id": "users", "type": "core.internet", "locked": true }],
  "requirements": [
    { "id": "r1", "type": "reachable", "from": { "id": "users" },
      "to": { "category": "data-store" }, "action": "write", "meta": { "points": 3 } },
    { "id": "r2", "type": "not-reachable", "from": { "id": "users" },
      "to": { "type": "aws.s3" } },
    { "id": "r3", "type": "uses", "select": { "type": "aws.lambda" } }
  ]
}
```

The result has one verdict per requirement, with evidence, and an overall verdict:
- `fail` if any requirement fails;
- otherwise `undecidable` if any requirement is undecidable;
- otherwise `pass`.

Requirement `meta` is returned unchanged, so a consumer can weight requirements as it likes.

### Metadata and facts query

**Decided (Q12, initial):** `collect(model, analysis?)` returns a deterministic list of every component and intent. Each entry has:
- id, type, category and traits;
- `meta`: the type's `meta` merged with the instance's `meta`, the instance winning;
- the verdict, if an analysis is given;
- the number of incoming and outgoing intents.

It also returns totals: counts by type, category and verdict, and the number of intents. Points, cost, complexity and similar measures are computed by the consumer from this data.

## 8. Determinism

- Library code uses no randomness, clock, locale-dependent formatting or network access. Packs are passed in by the caller; the library never fetches them itself.
- Output lists are sorted by stable keys (ids, codes).
- Results include the library version, the packs and their versions, and the analysis options, so "same input and same conditions" can be checked.
- Golden-file tests compare example models with their expected JSON results.

## 9. Demo sandbox

**Decided (Q8, initial).** A minimal visual sandbox where a small solution can be assembled, similar in spirit to the planned ArchitectMate. It is strictly a tech demo of the library and is deployed to this repository's GitHub Pages.

- **What it does**
  - A canvas with a palette generated from the loaded packs. A new component type in a pack appears without demo code changes.
  - Intents are drawn as arrows between components. Containers (zones) become nested areas once network traits are supported.
  - A side panel edits the selected component's properties.
  - The analysis runs on every change. Its findings and verdicts are shown in a panel and on the canvas (for example, a red arrow for a failed intent).
  - The model can be viewed, imported and exported as JSON.
  - The first scenario is a minimal serverless app: API Gateway → Lambda → DynamoDB, plus an S3 bucket.
- **Sandbox configuration.** The demo loads *scenarios*. A scenario is a JSON file with the packs, an optional starting model and an optional task. It reuses the library's formats and adds no new model.
- **What it does not do.** No levels, progression, scoring, accounts, persistence beyond the browser, or game design. Those belong to ArchitectMate.
- **Tech.** Vite + React + React Flow (`@xyflow/react`) for the canvas. It lives in `demo/`, imports the library from source, is not published to npm, and is deployed by a GitHub Actions workflow.
- **Timing.** The demo grows with the library. Each iteration makes its new capability visible in the demo (see [roadmap.md](roadmap.md)).

## 10. Repository, tooling and releases

**Decided (Q6, Q7, initial):**

| Area | Choice |
|---|---|
| Package | `solution-validator` on npm. ESM only, with `.d.ts` types. No runtime dependencies except schema validation. Targets ES2022 browsers and Node.js 22 or newer. |
| License | AGPL-3.0 (`LICENSE`). As copyright holder, the owner may still use the code in their own projects such as ArchitectMate under any terms. Third parties that ship it must comply with the AGPL. Accepting outside contributions without a contributor agreement would limit the owner's own freedom later. |
| Schemas | TypeBox: one definition produces both the TypeScript types and standard JSON Schema. The JSON Schemas are exported in the package for consumers, including the pack schema. |
| Build | tsup |
| Tests | Vitest, including golden-file tests |
| Lint and format | Biome |
| Commits | Conventional Commits, checked by commitlint in CI |
| Releases | release-please GitHub Action: derives the SemVer bump from the commits, writes `CHANGELOG.md`, tags the release and publishes to npm. Versions stay at `0.x` until the API is declared stable. |
| CI | GitHub Actions on every PR: typecheck, lint, test, build. A separate workflow deploys the demo to GitHub Pages from `main`. |

Layout:

```
src/
  core/          model types, schemas, parsing, registry
  traits/        trait implementations (the behavior vocabulary)
  analysis/      analysis engine and analyses
  requirements/  task specification and requirement checks
  query/         metadata and structural facts
  messages/      finding codes and English templates
packs/           official JSON packs (core, aws; later azure, on-prem)
test/fixtures/   example models and expected results
schemas/         JSON Schemas generated from the TypeBox definitions
demo/            visual sandbox (not published)
scripts/         repository scripts (not published)
docs/            vision, design, component model, roadmap
```

### Implementation notes (Iteration 0)

These details implement the decisions above. They are not product decisions; open points are listed in §12.

- **TypeScript 6.0.** tsup builds the type declarations through the TypeScript compiler API, which TypeScript 7 no longer provides.
- **npm workspaces.** The root package is the library. `demo/` is a private workspace that imports the library from source through a Vite alias.
- **Guards in `src/`.** Library code is type-checked with ES2022 built-ins only, without Node.js or DOM types. Biome also rejects Node.js modules and the `Date`, `Intl`, `process`, `Buffer` and `fetch` globals there.
- **Versions.** release-please starts at `0.1.0` (`initial-version`; otherwise its first version would be `1.0.0`). Below 1.0, a breaking change bumps the minor version (`bump-minor-pre-major`). The exported `VERSION` constant is kept in sync with `package.json` by release-please.
- **npm publishing** runs only when the `NPM_PUBLISH` repository variable is `true`. The owner sets it for the first functional release, together with npm credentials (trusted publishing or an `NPM_TOKEN` secret). See [README.md](../README.md#releases).
- **Commit checks.** commitlint checks every commit in a pull request and the pull request title, because a squash merge uses the title as the commit message.
- **Package license field:** `AGPL-3.0-only` (see Q14).

### Implementation notes (Iteration 1)

- **Formats** are described in [formats.md](formats.md); finding codes in [finding-codes.md](finding-codes.md). Both, and the JSON Schemas in `schemas/`, are checked against the code by tests, so they cannot drift.
- **Validation.** TypeBox validates the library's own schemas and also the property schemas packs declare, which are plain JSON Schema (a documented subset). TypeBox's error limit is raised only for the duration of a validation call.
- **Parsing versus model validity.** `parseSolution` checks structure only and returns findings instead of throwing. Semantic checks (packs, ids, types, property values, references, placement, actions, ports) are the `model-validity` analysis, so they appear in the analysis result.
- **Pack namespaces.** Type ids are `<pack>.<name>`. Unprefixed category, action and port ids belong to the `core` pack; other packs prefix theirs. A pack sees the definitions of the packs it requires, transitively.
- **Bindings.** Trait parameters are fixed values or `{ "property": "<name>" }` bindings to the component's properties. This is how instance settings (an API's endpoint type, a function's permissions) drive trait behavior without provider-specific code.
- **Distribution (Q11).** Official packs are exported as modules (`solution-validator/packs/aws`) and as raw JSON (`solution-validator/packs/aws.json`); the schemas as `solution-validator/schemas/*.json`.
- **Programming errors.** `analyze` throws a `TypeError` for an unknown analysis id or an unsupported level; `createRegistry` throws a `RegistryError` with findings. Invalid solutions never throw.
- **Golden files** use Vitest file snapshots (`npx vitest run -u` updates them). The library version is replaced by a placeholder in golden results, so releases do not change them.

### Implementation notes (Iteration 2)

- **Verdicts and evidence.** Intent-level analyses report `{ intent, verdict, checks: [{ check, verdict, evidence }] }`. Evidence has a stable code, parameters and an English message, like findings, from a separate catalog. Checks that do not apply are left out.
- **Compatibility semantics.** A rule's `actions` must include the intent's action. A rule's `ports`, when listed, must include the intent's port; a rule without `ports` does not restrict the port, because which ports a component listens on belongs to the `endpoint` trait (connectivity). A numeric port matches a port id with that number.
- **Honest undecidability.** A type that omits `accepts` makes the check `undecidable` (with a warning), while `"accepts": []` accepts nothing (`fail`). Intents whose ends, types or purpose are invalid are `undecidable` without an extra finding, since `model-validity` already reports the cause.

### Implementation notes (Iteration 3)

- **Default policy.** `strict` is the default assumption policy, so a result never relies on a default unless the caller asks for `pack-defaults`. Both policies are covered by the golden files.
- **Dependencies between analyses.** An analysis can require others; `access` adds `connection-validity`, which reports compatibility failures, so the same failure is not reported twice.
- **Connectivity without zones.** Until the network traits exist, a component is not inside any private network: a private endpoint is unreachable (`fail`), and placed components are `undecidable`. A component without an endpoint is reached only through a forwarder's route.
- **Authorization paths.** A forwarder route that `authorizes` (for example an API Gateway integration), a principal's grant, or public access. Authorization is per action, so a port-only intent to an access-controlled target is `undecidable`.
- **Exposure** is computed for every component with an endpoint, whether or not an intent exists. Components of the core `external` category represent outside parties and are not reported.
- **Findings** name the decisive problem: failing checks for a failed intent, missing settings for an undecidable one. Evidence carries the full reasoning.
- **Releases in practice.** Pull requests opened by GitHub Actions need the repository setting that allows it. Until it was enabled (after 0.13.0), the release pull request was opened from release-please's branch by hand, with the `autorelease: pending` label, and release-please tagged and released it on merge; now release-please opens it itself. Iteration pull requests are rebase- or squash-merged, because release-please does not see commits that are older than the last release and only reachable through a merge commit (this hid Iteration 2's commits, so the 0.2.0 release commit was written by hand in release-please's format).

### Implementation notes (Iteration 4)

- **Signature.** `checkRequirements(model, analysis, task)` takes the model as well, because selectors need component types and categories. It reads intent verdicts from the `access` report and does not re-run analyses.
- **`not-reachable`** evaluates hypothetical direct access (forwarding, connectivity, authorization) between each matching source and target with the same checks and the assumption policy recorded in the analysis result. This is what "whether or not an intent exists" requires.
- **Provided components.** A missing or retyped provided component is a finding and makes the overall verdict `fail`, so removing the source cannot make a `not-reachable` requirement pass. `locked` is enforced by consumers (the demo does).
- **`collect`** merges the type's `meta` with the instance's, reports exposure and the most complete intent verdict, and sorts every list and key. It never interprets `meta`.

### Implementation notes (Iteration 5)

- **Trait vocabulary 2.** The network traits got their behavior. `router.zones` and `traffic-filter.targets` were added (Q15), `group.zones` was removed because placement already says where a group runs, and `endpoint.via` was added: a provider-managed endpoint (`via: "provider"`) is reached outside every zone even when the component is placed, so a function attached to a private network is still invoked through the provider's API while its outbound traffic goes through the network. The version 1 network parameters had no behavior, as documented, so no pack relied on them.
- **Logical routing.** Routes only distinguish `internet`; traffic inside a network uses the implicit local routes. Inbound internet traffic needs a `both` gateway attached to the network; outbound traffic may use an `outbound-only` gateway that is placed in a zone with such a route. Detailed addresses, route matching and other destinations (peering, VPN, private service endpoints) stay out of scope.
- **Filters** follow Q16. Zone filters apply to the zones the traffic leaves or enters, not to traffic that stays inside one zone. Component filters also apply to the members of a group they are attached to.
- **Honest verdicts.** An invalid placement, unset routes, targets or rules (under `strict`), or a port-limited filter when the port is unknown make connectivity `undecidable`, never `pass`.
- **Model validity** checks network wiring: routes to gateways, routers and gateways on zones, filters attached to the kinds their `attachTo` allows, and rule peers that exist.

### Implementation notes (Iteration 6)

- **The detailed level** adds the `address-plan` analysis and makes `access` use address spaces, address ranges and port ranges (Q18–Q20). `analyze(model, { level: "detailed" })` runs all four analyses by default; `address-plan` does not run at the logical level.
- **No new trait parameters.** `zone.addressSpace` already existed; rule peers and ports and route destinations accept more value forms. The `aws` pack 0.3.0 binds `cidrBlock` on VPCs and subnets and accepts IPv4 route destinations.
- **Logical results are unchanged** except that an address range other than `0.0.0.0/0` in a rule is `undecidable` at the logical level, where it was an unknown reference before.
- **IPv4 arithmetic** uses plain integers, so results are identical in every runtime.

### Implementation notes (Iteration 7)

- **Trait vocabulary 3** adds `gateway.services` (Q21). Route destinations may now name a service component; that route takes precedence over the internet route for traffic to the service, and its gateway must list the service. Gateway endpoints are modeled; interface endpoints (private DNS) are not.
- **New AWS types** use existing traits only: CloudFront and the Application Load Balancer are forwarders (a CloudFront origin with origin access control and an ALB target are authorized by their routes), EC2 is like a single instance of an Auto Scaling group, and RDS is a placed data store reached on database ports. Database credentials are not modeled, so RDS has no access control.
- **Known simplifications:** an internal ALB invoking a Lambda function needs an internet route in this model, because Lambda is reached at the provider; RDS accepts both database ports regardless of `engine`.

### Implementation notes (Iteration 8)

- **Trait vocabulary 4** adds `zone.failureDomain` and the `redundancy` trait (`managed`, `spread`), so packs say where failure domains are and which services the provider makes redundant (Q22).
- **The `availability` analysis** runs at both levels. It lists the failure domains of every running component, warns about single points of failure on the paths of passing intents (their ends and the gateways the access check routed them through), and about zones that reach the internet through an outbound-only gateway in another failure domain.
- **The `redundant` requirement** checks that every selected component is `managed` or `redundant`, so tasks can ask for high availability without naming a provider.
- **What it does not claim:** failover, health checks, capacity and recovery times are not modeled. An intent depends on its two ends and the gateways it passes; chains of intents are not followed.
- **AWS pack 0.5.0** binds a subnet's `availabilityZone` as its failure domain, marks the regional services as managed, and makes EC2 a single instance and RDS a single instance unless `multiAz` is set.

### Implementation notes (Iteration 9)

- **Trait vocabulary 5** (Q23) adds what Azure networking needs, as generic parameters:
  - `zone.directInternet`: public endpoints reach the internet through their own addresses, without gateway components (Azure public IP addresses and system routes);
  - `gateway.implicit`: a gateway that serves the zones it connects without a route (a NAT gateway associated with a subnet);
  - `traffic-filter.baseRules` and the `network` rule peer: the default security rules of a network security group;
  - a bindable `redundancy.managed` and `redundancy.domains`: zone redundancy as a setting, and availability zones chosen per resource rather than per subnet.
- **The `azure` pack 0.1.0** covers Functions, API Management, Cosmos DB, Blob Storage, virtual networks, subnets, network security groups, NAT gateways, virtual machines, scale sets and Application Gateway. Tasks that select by category work across the `aws` and `azure` packs; a test checks one task against both.
- **Known simplifications:** route tables (UDR), Azure Firewall, service endpoints and private endpoints are not modeled. A subnet's network security group does not filter traffic that stays inside the subnet. Security rules are checked in array order, so the array must follow rule priority. Outbound traffic in AWS networks still does not check whether the source has a public address, as before.

### Implementation notes (Iteration 10)

- **The `onprem` pack 0.1.0** covers networks (LANs), VLANs, firewalls, routers, servers, server clusters, load balancers and database servers. It needs no new traits (Q24):
  - The firewall is the network's implicit gateway in both directions, with one set of rules for traffic through it (`self`) and for the VLANs it protects (`zone`). Its default policy denies inbound and allows outbound traffic, so rules describe what each VLAN accepts.
  - A server is published to the internet through the firewall when its endpoint is `public`.
  - Racks, rooms and sites are failure domains that each component lists itself (`redundancy.domains`), as Azure availability zones are.
- **Cross-provider tasks:** a test checks one web tier task, selecting only by category, against an AWS, an Azure and an on-premises solution.
- **Known simplifications:** firewall rules name the peer and the ports, not the internal destination, so a rule that admits internet traffic admits it to every published server in the protected VLANs. Site-to-site VPNs, several sites in one network and host firewalls are not modeled.

### Implementation notes (Iteration 11)

- **IPv6 at the detailed level** (Q25). Trait vocabulary 6 adds `zone.ipv6AddressSpace` and `gateway.families`. Addresses are `bigint`s, so IPv4 and IPv6 share one exact implementation.
- **Address families:** IPv6 is opt-in per zone; every zone keeps IPv4. Traffic may use any family both ends have, each family is checked on its own, and one that works is enough (dual-stack clients fall back). Results without IPv6 address spaces do not change, and the logical level still checks IPv4 only.
- **Outbound-only gateways** that are not placed in a zone now reach the internet themselves (an egress-only internet gateway). Before, such a gateway could only exist as a NAT gateway without placement, which already failed as not attached. A gateway with `services` never carries internet traffic (`GATEWAY_SERVICES_ONLY`).
- **Packs:** `aws` 0.6.0 adds IPv6 CIDR blocks on VPCs and subnets, the egress-only internet gateway, and makes the NAT gateway IPv4-only; `onprem` 0.2.0 adds IPv6 prefixes on networks and VLANs. The `azure` pack has no IPv6 yet.
- **Known simplifications:** every zone is assumed to have IPv4 (IPv6-only subnets are not modeled); NAT64 and DNS64 are not modeled.

### Implementation notes (Iteration 12)

- **Terraform export** (Q26): `exportTerraform(model)` returns HCL, Terraform's JSON syntax and the resources as data. The mapping from types to Terraform resources is pack data (`terraform` on a type, and providers and variables on the pack), written in a small declarative language, so the engine stays provider-neutral.
- **Honest output:** the export never invents values. Arguments the model does not hold become input variables or notes, and rules, routes or associations the mapping cannot express are left out with a finding. It is a scaffold to complete, not a deployable configuration, and it does not run the analyses.
- **Packs:** `aws` 0.7.0 maps every type except CloudFront (VPCs, subnets, gateways, route tables with their associations, security groups with rules, instances, load balancers, functions, tables, buckets with public access blocks, databases); `azure` 0.2.0 maps every type (networks, subnets, security groups with numbered rules and subnet associations, NAT gateways with subnet associations, virtual machines, scale sets and the PaaS services); `onprem` has no Terraform resources.
- **Known simplifications:** an `internet` route or rule maps to `0.0.0.0/0` only; security group peers that name subnets, and route destinations that name services, are left out; network ACL rules, API routes, load balancer targets and IAM or role assignments are notes.

### Implementation notes (Iteration 13)

- **Role tags** (Q27): components get optional `roles`, tasks declare `roles`, and selectors get `role`, combinable with type, category and trait. `parseTask` checks that role selectors name declared roles (`TASK_ROLE_UNKNOWN`, `TASK_ROLE_DUPLICATE`); `checkRequirements` warns about declared roles no component has (`TASK_ROLE_UNASSIGNED`); `collect` returns each component's roles.
- **Honest verdicts:** a `not-reachable` requirement whose target is a role nobody has yet is `undecidable` (`ROLE_UNASSIGNED`), not vacuously met; with a type or category that matches nothing it still passes, because then nothing exists to reach.
- **No other meaning:** roles are labels for selection only; analyses ignore them.

### Implementation notes (Iteration 14)

- **Fixes from the first consumer** (ArchitectMate issues #41, #42, #45 and #29), none of which changes a decision:
  - `ROLE_UNASSIGNED` only when no component has the role at all, as Q27 says; a role ruled out by the rest of the selector leaves nothing to reach (#41).
  - The authorization check of a forwarder whose routes do not lead to the target says so (`FORWARDER_NOT_AUTHORIZED`), next to `NOT_PRINCIPAL`; verdicts do not change (#42).
  - `reachable` results carry their chain of intents as data (`chain`), so consumers can render it with labels (#45).
  - Every GitHub release has the built package attached, so released versions can be installed without npm (#29).
- **Waiting for the owner:** #43 (a `reachable` port when the intent states none) and #44 (API Gateway service integrations) change evaluation results; the others are new capabilities. See the roadmap.

### Implementation notes (Iteration 15)

- **Implied ports** (Q28, #43): a `reachable` requirement with a port accepts a last intent without a port when the target can be reached on that port only, from the pack's data; when the target has several ports, the port is not known and the requirement is `undecidable` rather than `fail`.
- **API Gateway service integrations** (Q29, #44): `aws` 0.8.0 lets DynamoDB tables and S3 buckets accept reads and writes from API Gateway. A route to the table or bucket stands for the integration and its execution role, as it already authorized the route's target.

### Implementation notes (Iteration 16)

- **Forbidding components** (Q30, #30): `uses` gets `max`; `min` defaults to 0 when `max` is given, so `max: 0` means "none". The evidence lists the matching components.
- **Paths through components** (Q31, #31): `reachable` gets `via`, an ordered list of selectors that intermediate components of the chain must match. The search tracks how many of them a chain has passed. A requirement whose only working chain bypasses them fails with `PATH_BYPASSES_VIA` and returns that chain, so consumers can show the shortcut. "Only through" is `via` together with `not-reachable` for the direct path.

### Implementation notes (Iteration 17)

- **New AWS types on the existing traits** (#33, #37): `aws` 0.9.0 adds ElastiCache (Redis, Valkey, Memcached; Multi-AZ setting), DAX (a read-through cache in front of DynamoDB: clients need a grant on the cluster, the cluster's role on the tables), ECS services (Fargate or EC2), EKS clusters and EFS file systems (regional or One Zone), with Terraform mappings.
- **Caches are data stores:** ElastiCache and DAX have the `data-store` category, so requirements about data stores include them; tasks that mean the cache select it by type or role.
- **Shared ports:** `core` 0.2.1 adds `redis`, `memcached` and `nfs`. As a consequence, exposure facts of components without endpoint ports now also list these ports when the filters allow them.
- **Not yet:** Kinesis needs the same modeling as message queues, so it waits for Q32. The Kubernetes control plane endpoint, ECS task definitions and EFS access points are not modeled.

### Implementation notes (Iteration 18)

- **Data flow** (Q32): action definitions get `flow: "reverse"`, and `core` 0.2.2 adds `send` and the reverse-flow `receive`. Intents keep the direction of the connection, so the network and permission checks are unchanged: a consumer opens the connection to the queue and needs permission to receive. Requirement chains follow the data instead, so a chain runs from the producer through the queue to the consumer, and `via` works on it. Chain steps of such intents carry `flow: "reverse"`.
- **Forwarders that receive:** the forwarding check does not apply to reverse-flow intents, because receiving from a source is not forwarding to it (Data Firehose reading a Kinesis stream).
- **New AWS types** (#32, #37): `aws` 0.10.0 adds SQS queues and Kinesis data streams (access-controlled endpoints with `send` and `receive`), SNS topics and EventBridge buses (forwarders whose subscriptions or rules deliver and authorize), and Data Firehose (a forwarder with a role that can receive from a stream). Lambda accepts deliveries from SNS and EventBridge, queues from topics and buses, S3 from Firehose, and permissions can grant `send` and `receive`.
- **Not modeled:** queue depth, retries, dead-letter queues, ordering and batching, which are runtime behavior; queue policies and event source mappings appear as Terraform notes.

### Implementation notes (Iteration 19)

- **Encryption** (#36, Q33): trait vocabulary 7 adds `encryption` with `atRest` (bindable) and an optional `key` reference. An unset key means a key the provider manages; it is a statement, not an unknown, as an unplaced component is outside every zone.
- **Keys in the access analysis:** a customer-managed key is a component that controls access to the same actions as the data (a KMS key: `decrypt` for reading and receiving, `encrypt-decrypt` also for writing and sending, because several services need both). A principal's grants on the data must be matched by a grant on the key; a forwarder's route stands for its role and covers the key; anonymous callers cannot use a key, so public access to data encrypted with one does not pass and is not exposure. A missing key grant gets its own finding, `ACCESS_KEY_PERMISSION_MISSING`.
- **The `encrypted` requirement** checks the trait for every selected component, optionally with a customer-managed key. Types without the trait are `undecidable`, never `pass`.
- **AWS:** `aws` 0.11.0 adds KMS keys and Secrets Manager secrets (`core` 0.2.3 adds the `security` category), and the encryption settings and keys of S3, DynamoDB, SQS, SNS, Kinesis, RDS, EFS and DAX (DAX only with a key AWS owns). ElastiCache encryption needs replication groups, which the pack does not model. Defaults follow the AWS API, not the console: RDS, EFS, SNS, Kinesis and DAX are unencrypted unless set.
- **Not modeled:** encryption in transit, key policies as separate documents (a grant stands for the key policy and the IAM policy together), key rotation beyond an informational setting, and other configuration checks of #36 such as versioning or logging.

### Implementation notes (Iteration 20)

- **Authenticated callers** (#35, Q34): trait vocabulary 8 adds `endpoint.authentication`, a reference to the component callers must sign in with, and the `authenticator` trait for components that can do that. An unset reference means no sign-in, as an unset key means the provider's key.
- **Exposure:** exposure is about anonymous callers, so an endpoint that requires a sign-in is `not-exposed`. Intents are not affected: the model does not say who holds an account, so a caller that should sign in is assumed to be able to.
- **The `authenticated` requirement** says that a target is reachable, and only through an endpoint that requires a sign-in. It fails with the chain that gets there without one. The chain search of `reachable` is now shared, with stages for `via` and for authentication.
- **AWS:** `aws` 0.12.0 adds Cognito user pools, an `authorizer` on API Gateway (a user pool or a Lambda authorizer), `authentication` on the Application Load Balancer, and the `authenticator` trait on Lambda functions. IAM authorization of API calls is not modeled here; it is the `access-controlled` grant model. Authorizers and listener actions are Terraform notes.
- **Fix:** the `aws` pack declared trait vocabulary 6 while 0.11.0 already used `encryption` (vocabulary 7). It now declares 8, and a test checks that the official packs declare the vocabulary of the traits and parameters they use.
- **Not modeled:** tokens, scopes and groups, per-route authorizers, and sessions.

### Implementation notes (Iteration 21)

- **Regions** (#38, Q35): trait vocabulary 9 adds a second level of failure domains. Zones name their region (`zone.region`: an AWS VPC, an Azure virtual network, an on-premises site), and components that are not placed name theirs (`redundancy.region`). Gateways that are not placed are in the region of the zones they are attached to. `redundancy.global` marks services that run in many regions.
- **Copies:** `redundancy.replicas`, `replicaOf` and `replicaRegions` name copies in other components or regions. `replicaOf` goes both ways, because a read replica and its primary hold the same data; `replicas` is one-way since Iteration 44 (Q64), because replication does not copy the destination's own writes back. Unset relations mean no copies, as with keys and authenticators. Copies must be of the same type.
- **Facts:** every availability fact gets `regional` (`global`, `redundant`, `single`, `undecidable`). A network or component without a region counts as one unnamed region, so a solution without regions stays `single`, not `undecidable`; only places whose regions might be the same make it `undecidable`. There are no region-level findings: a single region is normal. `collect` adds `regionalAvailability` and `regions`.
- **The `redundant` requirement** gets `level: "region"` and `together: true`; the latter also works at zone level (single instances in two zones).
- **Packs:** `aws` 0.13.0 (VPC and service regions, CloudFront global, S3 replication, RDS cross-region read replicas, DynamoDB global tables), `azure` 0.3.0 (virtual network and service locations, Cosmos DB additional locations) and `onprem` 0.3.0 (network sites), all on vocabulary 9.
- **Terraform:** AWS resources get `region` (AWS provider 6) where the model has one; resources placed in a VPC of another region need it too, which is a note. Azure uses `location` when set and `var.location` otherwise (the new `orVariable`).
- **Not modeled:** whether copies are current, failover and promotion, recovery objectives (RPO, RTO), and backups, which are the next iteration's subject.

### Implementation notes (Iteration 22)

- **DNS as a forwarder** (#34, Q36): a DNS record is a forwarder whose routes are its targets. Users call the record and the record calls the targets, so `reachable` and `via` follow chains through it ("a custom domain for the API"). In reality users connect to the target after resolving the name; the model's hop through the record stands for that.
- **Trait vocabulary 10:** `forwarder.healthCheckField` names a boolean field of a route; `true` means the forwarder stops sending traffic to the target while it fails. A route without it is not checked, as an unset relation means none. `forwarder.ordered` (bindable) means failover routing: traffic goes to the first healthy route. Otherwise it is spread over all healthy routes (weighted, latency or multivalue routing).
- **Requirement `failover`** with `level` `target` (default), `zone` or `region`. For each failure (a target, or a failure domain or region that one of the targets runs in), traffic must reach a target the failure does not affect, and no failed target may keep getting traffic because its health is not checked; with `ordered`, only targets before the first healthy one matter. At the zone and region levels the forwarder itself must survive the loss, and targets that survive it on their own (redundant, managed, global) never fail. Unknown failure domains give `undecidable`, never a guess.
- **Not modeled:** TTLs and resolver caching, how long failover takes, what health checks probe, and what a target depends on (an origin behind a CDN). The requirement reads the record's targets, not the chains behind them.
- **Pack:** `aws` 0.14.0 adds `aws.route53-record` (global; targets with health checks; `failover`). Hosted zones are not a type: the Terraform export takes the zone id from the variable `route53_zone_id`. A static site is reached through CloudFront, because S3 website endpoints serve HTTP only and are not modeled. Azure Traffic Manager and Front Door are not added yet.

### Implementation notes (Iteration 23)

- **Backups** (#38, Q37): trait vocabulary 11 adds `backup`: whether backups are taken, point-in-time recovery, retention days (0 keeps none) and the regions that hold copies. A type that does not declare `pointInTime` has none. A component with `covers` is a backup plan; its settings apply to the components it covers, which must be able to be backed up themselves. Unset copy regions and covers mean none, as other unset relations do.
- **Requirement `recoverable`** with `pointInTime`, `retentionDays` and `otherRegion`. Each component's sources of backups are its own and the plans that cover it; one source must meet every option, so a 7-day database is still recoverable for 30 days when a 90-day plan covers it. "Another region" means a region the component does not run in, from the availability facts; unknown regions give `undecidable`. A replica is not a backup: it copies deletions too.
- **Packs:** `core` 0.2.4 adds the `management` category, so backup plans are not data stores. `aws` 0.15.0: RDS automated backups (retention, cross-region copies), DynamoDB point-in-time recovery (recovery period), EFS automatic backups (35 days), S3 without backups of its own, and the AWS Backup plan type (resources, retention, continuous backups, copy regions). `azure` 0.4.0: Cosmos DB continuous backup; its retention is not modeled.
- **Terraform:** the plan exports `aws_backup_plan` with a rule and `aws_backup_selection`; its lifecycle and copy actions are notes, because blocks cannot nest. Two variables name the vault and the role.
- **Not modeled:** recovery point and recovery time objectives, schedules, whether a restore works, and on-demand backups.

### Implementation notes (Iteration 24)

- **Each port in `not-reachable`** (#64, released as 0.23.1): without a port, the hypothetical intent used to carry all of the target's endpoint ports at once, and a filter rule had to allow every one of them, so a security group that opened only the database port gave a wrong `pass`. Each port is now tried on its own, as `exposure` does, and access on any one port fails the requirement. Iteration 24 adds the optional `port`.
- **Default filters** (#65, Q38): trait vocabulary 12 adds `zone.defaultFilter`, a filter type and rules for the components in the zone that have no filter of that type attached, and the `members` rule peer: the components a filter applies to. The AWS VPC declares its default security group: inbound only from other members of the default group, all outbound. A component without a security group is therefore no longer unfiltered; members of the default group reach each other, and everything else is kept out. `members` also expresses a security group that allows traffic from itself.
- **Gateways that do not translate** (#66, Q38): `gateway.translates` (default true). The AWS internet gateway sets `false`: over IPv4, only components with a public endpoint of their own open connections through it; others need a NAT gateway (`GATEWAY_NEEDS_PUBLIC_ADDRESS`). An endpoint the provider serves does not count, so a Lambda function attached to a VPC needs a NAT gateway too, as in AWS. Traffic a NAT gateway translated, and IPv6 traffic, are not limited. Inbound traffic already needed a public endpoint.
- **Pack:** `aws` 0.16.0. Azure and on-premises packs do not change: an Azure subnet without a network security group is open within the virtual network, and its public IP addresses already decide internet access (`directInternet`).
- **Not modeled:** changes to the rules of the default security group, which the model treats as AWS creates them, and Elastic IP addresses apart from the public endpoint setting.

### Implementation notes (Iteration 25)

- **Azure DNS routing** (#34 for Azure, Q39): `azure` 0.5.0 adds the Traffic Manager profile, Front Door and the Azure DNS record, the counterparts of the Route 53 record and CloudFront. The `failover` requirement and `reachable` with `via` work with them unchanged.
- **Trait vocabulary 13:** `forwarder.healthChecks` (bindable) says that the forwarder checks the health of every target. Traffic Manager always monitors its endpoints, so it is constant; Front Door binds it to the origin group's health probes (on by default, as in the portal). A route's `healthCheckField` still counts on its own, so Route 53 is unchanged.
- **Routing:** Traffic Manager's priority routing method and Front Door's origin priorities are `ordered`; other methods spread traffic over the healthy targets. Front Door's origins are one origin group; its path patterns are informational, as CloudFront's are. An Azure DNS record has a single target (a CNAME or alias) and no health checks.
- **Access:** these types are not placed in a network, and their targets must be public. Front Door does not authorize its routes: a function app behind it must allow anonymous calls, and a blob container must allow anonymous reads, because Private Link origins are not modeled. Function apps and blob containers accept Front Door, appended after their existing `accepts` rules.
- **Terraform:** the profile, Front Door profile and endpoint, and the CNAME record are exported; endpoints, origin groups, origins, routes, DNS and monitor settings are notes. Without priority routing, Traffic Manager gets the Weighted method, which with equal weights spreads traffic as the model says. Two variables name the Front Door tier and the DNS zone.
- **Not modeled:** geographic, subnet and performance routing decisions, nested profiles, Traffic Manager's always-serve endpoints, Front Door's caching rules and WAF policies, and TTLs.
- **Load balancers** (released as 0.25.1, approved by the owner): the Application Load Balancer (`aws` 0.16.1) and Application Gateway (`azure` 0.5.1) set `healthChecks`. Target groups and backend pools always have health checks, so they stop sending requests to failed targets, and `failover` no longer reports them as unchecked. The on-premises load balancer is unchanged: appliance health monitors are configured, not implied.

### Implementation notes (Iteration 26)

- **Configuration controls** (#36, Q40 option A): settings that no analysis evaluates but a task may require. Packs define controls as they define actions and ports; `core` 0.2.5 defines `encryption-in-transit` (only encrypted connections are accepted), `versioning` (previous versions of stored objects are kept), `access-logging` (requests are logged) and `deletion-protection` (the component cannot be deleted while it is on). Tasks name controls, not property names, so a task stays provider-neutral, and a new control needs a pack release, not a library release.
- **Trait vocabulary 14:** the `controls` trait maps the controls a type supports to bindable booleans. A control the trait does not list is not modeled for the type. The registry checks that each id is a control a visible pack defines and that bound properties are booleans.
- **Requirement `configured`** with `select` and `controls`: it passes when every selected component has every control on (`CONTROL_ON`), fails when nothing matches or one is off (`CONTROL_OFF`), and is `undecidable` when a setting is unset under `strict` or a type does not model the control (`CONTROL_NOT_MODELED`). `parseTask` rejects unknown control ids. Option B, one trait parameter per setting, was not chosen: each new setting would have needed a library release.
- **Packs:** `aws` 0.17.0 and `azure` 0.6.0, both requiring `core` ^0.2.5. Defaults follow the provider's API, as for encryption at rest:
  - `aws`: encryption in transit for S3, SQS and SNS (a policy on `aws:SecureTransport`, default off), RDS (`rds.force_ssl` or `require_secure_transport`; no default, because it depends on the engine and version), ElastiCache (default off) and CloudFront (the viewer protocol policy, default off), and constant for DynamoDB, API Gateway and Lambda, whose endpoints accept only HTTPS; versioning for S3; access logs for S3, the Application Load Balancer, CloudFront and API Gateway; deletion protection for RDS, DynamoDB and the Application Load Balancer.
  - `azure`: secure transfer for blob storage (default on), HTTPS only for function apps (default off) and Front Door (no default: the portal and Terraform turn the redirect on, the API does not), constant for Cosmos DB; blob versioning; diagnostic settings as access logs for blob storage, function apps, Application Gateway, API Management and Front Door. Cosmos DB and Front Door are the counterparts of DynamoDB and CloudFront.
  - The on-premises pack is unchanged: appliance settings are configured, not implied.
- **Terraform:** deletion protection maps to `deletion_protection` (RDS), `deletion_protection_enabled` (DynamoDB) and `enable_deletion_protection` (ALB), and HTTPS only to `https_only` (function apps). Policies, parameter groups, versioning and logging resources and diagnostic settings are notes.
- **Not modeled:** account-wide audit trails such as CloudTrail (accounts are not modeled), log retention and analysis, TLS versions and cipher suites, and whether an intent's port is encrypted: the access analysis is unchanged.
- **Redundancy reasons** (#79, released as 0.26.1): when `redundant` finds that a component does not survive on its own, its evidence used to name only the outcome (`NOT_REDUNDANT`, `REDUNDANCY_UNKNOWN`). The availability fact's evidence now follows, so the result says why, for example that an RDS database placed in two zones runs one instance without Multi-AZ. The same holds at the region level, for `together: true` when it does not pass, and for `failover` when the forwarder or a target does not survive on its own. Verdicts do not change.
- **Key references** (#86, released as 0.28.1): `encrypted` with `customerManagedKey: true` passed when the key property named a component that is not a key, which model-validity rejects. Such a reference now counts as no customer-managed key, as in the access analysis: `KEY_NOT_A_KEY` explains it, and the requirement fails with `CUSTOMER_KEY_MISSING`, or passes with the provider's key without `customerManagedKey`. Model-validity and the requirement share one check.

### Implementation notes (Iteration 27)

- **Per-component results** (Q41): the requirements that check each matching component on its own (`redundant` without `together`, `failover`, `encrypted`, `recoverable` and `configured`) return `items`, one `{ component, verdict, evidence }` per match, sorted by id. The requirement's verdict combines theirs and its evidence is theirs in order, so the existing fields do not change; a comparison of every demo scenario's requirement verdicts and evidence before and after found no difference.
- **When there are no items:** nothing matches gives an empty list (and `fail`, as before). A requirement decided as a whole has none: `redundant` with `together: true`, a missing `availability` report, and the requirements about pairs of components or counts (`reachable`, `not-reachable`, `authenticated`, `uses`).
- **No scoring:** the items are facts. Whether two of three passing components earn partial credit is the consumer's decision, as the vision's open question on partly met requirements leaves it.
- **Demo:** the Task tab lists each component's verdict and evidence under such requirements and says how many pass.

### Implementation notes (Iteration 28)

- **Alternatives** (Q42): the `any-of` requirement groups two or more requirements of the other types. It passes when any of them passes, fails when all fail, and is `undecidable` otherwise: an alternative that cannot be decided might be met, so the three verdicts are never collapsed. Its evidence starts with `ANY_OF_MET`, `ANY_OF_NOT_MET` or `ANY_OF_UNDECIDABLE`, followed by the passing alternatives' evidence, or by every alternative's evidence when none passes. `members` holds each alternative's full result (with `chain` and `items`).
- **Counting:** only the group is a requirement of the task. Alternatives get no `REQUIREMENT_FAILED` findings and do not count in the summary, because a failing alternative is not a failure.
- **Ids and validation:** alternatives have ids in the task's namespace, so `TASK_ID_DUPLICATE` covers them, and `parseTask` checks their selectors, roles, actions, ports and controls with paths such as `/requirements/0/requirements/1/select/role`.
- **Not done:** nested groups and an `all-of` group. The task's own requirements are already all required, and "A and B, or C" can be written as two groups until a consumer needs more.
- **Demo:** an orders API whose task accepts a queue or a stream, and a point-in-time restore or a copy in another region.

### Proposals for ArchitectMate's issues #124 and #130–#135 (Q62–Q66, Decided: option A)

ArchitectMate reported seven issues against 0.31.0 to 0.42.0; all of them still applied to 0.43.0. Two are wording (#132, #135) and need no decision. The owner approved the recommended option of each of the others.

- **Q62, keys for data that does not control access (#124).** A key must control some of the actions the data controls (#97), but an RDS database and an EFS file system control none, so nothing qualified as their key, a KMS key included.
  - **Option A (recommended):** a component that controls no actions can use any component with the `key` trait. The `aws` pack marks the RDS and EFS keys as used by the service itself (`keyUsedBy: service`), as AWS does: their clients sign in with the database's or the file system's own credentials and need no grant on the key.
  - **Option B:** an `access-controlled` trait for RDS and EFS. Access to them is network-level, so this would model IAM rights that clients do not need.
- **Q63, the size of a group (#130).** `group.size` was informational, so a service with one task in two zones was `redundant`.
  - **Option A (recommended):** a group without members that runs one instance is `single` (`GROUP_ONE_INSTANCE`), and one with none is `single` too (`GROUP_EMPTY`), when its placement would make it `redundant`. Which failure domain the one instance runs in is not known, so the fact has no domains, and `together` is `undecidable` for it. An unset size takes the pack default under `pack-defaults` and is `undecidable` under `strict`. A group with members is described by its members, as before.
  - **Option B:** an opt-in per type. Every official group type means the number of instances by its size, so an opt-in would only add a parameter.
- **Q64, one-way replication (#131).** Copies went both ways, which is right for a read replica and its primary (`replicaOf`), and for multi-active replicas (`replicaRegions`), but not for S3 replication (`replicas`): the destination's own writes are not copied back.
  - **Option A (recommended):** the components `replicas` names hold this component's data, but are not credited with a copy themselves. Only the `aws` pack's S3 bucket binds `replicas`.
  - **Option B:** a direction parameter on `replicas`. No pack binds two-way replication to `replicas`.
- **Q65, allowed targets of a reference (#133).** A Route 53 record may name any component as its target, so `failover` passes with a function or a table as the standby. Keys (#86, #97) and authenticators have their own checks; routes have none.
  - **Option A (recommended):** a property-schema keyword, `x-component-types`, next to `x-component-ref`: the types, categories or traits a referenced component must have (any of them). Model validity reports another component with `NETWORK_REFERENCE_INVALID`, and the forwarder ignores a route to it, as the requirement checks ignore a key that is not a key (`ROUTE_TARGET_NOT_ALLOWED`). Packs use it for DNS records, Traffic Manager, Front Door and load balancers. Vocabulary 22.
  - **Option B:** a list of allowed targets on the `forwarder` binding only. It would not cover other references.
- **Q66, chains that survive a failure (#134).** `failover` checks a forwarder and its targets, not what a target depends on, and `reachable` passes through any one chain, so a standby API that calls a function in the failed region passes.
  - **Option A (recommended):** `reachable` with `survives: "zone"` or `"region"`: for each failure domain (or region) that a component of a working chain runs in, a working chain must remain without the components that its loss takes down. A forwarder keeps only the routes that `failover` counts: a surviving target, and a health check when the route is not the only one left. Evidence: `SURVIVES_FAILURE` per failure, or `CHAIN_LOST` for the failure that leaves no chain.
  - **Option B:** a `failover` option that follows each target's chain to a selector. It would duplicate `reachable`'s path search and its options (`via`, `private`).

### Proposals for Iterations 47–56 (Q67–Q76, Approved: option A)

After Iteration 46 the owner asked for ten more proposals and approved the recommended option of each in advance. Each one is an iteration of its own, in this order.

- **Q67, managed services reached through their placement (#142, Iteration 47).** A Regional EFS file system keeps its data in several zones, but clients reach it through mount targets in the subnets it is placed in. `redundant` passes for it with mount targets in one zone, or in none.
  - **Option A (recommended):** a type-level `redundancy.reachedThrough: "placement"` (vocabulary 23). A managed component of such a type is `managed` only when its placement spans two or more failure domains. With one, it is `single` (`REACHED_IN_ONE_DOMAIN`), and without placement, `undecidable`, as for other components that are not placed. The `aws` pack's EFS file system uses it.
  - **Option B:** say in the documentation that `redundant` covers the data only.
- **Q68, least privilege (Iteration 48).** Nothing checks that grants are no broader than the intents need, which is a common security exercise.
  - **Option A (recommended):** a `least-privilege` requirement for the selected principals. It fails when a grant names a resource that none of the principal's intents uses (`GRANT_UNUSED`). It also fails when a grant's level allows actions those intents do not perform while a narrower level of the same type would allow all of them (`GRANT_BROADER`). It is `undecidable` when the grants are not known. No new findings, so existing results do not change.
  - **Option B:** warnings in the `access` analysis. They would change existing results and are noisy for designs that grant broadly on purpose.
- **Q69, encryption in transit along a chain (Iteration 49).** The `encryption-in-transit` control can be required per component, but not for the hops of a chain.
  - **Option A (recommended):** port definitions gain `encrypted` (pack format, vocabulary 24; `core` marks `https`, `ssh`, `amqps` and `ldaps`, and `aws.dax-tls` too). `reachable` gains `encryptedInTransit: true`. Every intent of the chain must use an encrypted port, stated or implied by the target's only port, or reach a target whose `encryption-in-transit` control is on. A hop that does neither fails the requirement (`HOP_NOT_ENCRYPTED`); an unknown port or control makes it `undecidable`.
  - **Option B:** keep checking the control per component with `configured`.
- **Q70, what would decide an undecidable result (Iteration 50).** An undecidable requirement says why in its evidence, but consumers must collect the unset properties from the evidence's parameters.
  - **Option A (recommended):** requirement results and their items gain `missing`, the `{ component, property }` pairs whose unset values made the result `undecidable`, sorted and without repeats. Their source is the evidence `PROPERTY_UNSET`. Evidence and verdicts do not change.
  - **Option B:** document the evidence parameters instead.
- **Q71, Google Cloud security (Iteration 51).** The `gcp` pack has no keys or secrets, so `encrypted` with `customerManagedKey` cannot pass on Google Cloud.
  - **Option A (recommended):** `gcp.kms-key` (the `key` trait, IAM roles, rotation) and `gcp.secret` (Secret Manager). Cloud Storage, Firestore, Cloud SQL and Pub/Sub get customer-managed keys (CMEK). Google's services use them with their own service agents (`keyUsedBy: service`), so callers need no grant on the key.
  - **Option B:** no new types.
- **Q72, Google Cloud peering and hybrid connectivity (Iteration 52).** The other cloud packs connect networks; the `gcp` pack does not.
  - **Option A (recommended):** VPC Network Peering (a network link, not transitive), Cloud Router (learned routes), HA VPN tunnels over the internet and Cloud Interconnect attachments, with the existing `network-link` and `router` traits. The engine is unchanged.
  - **Option B:** leave hybrid designs to the other packs.
- **Q73, Google Cloud containers, caching and private endpoints (Iteration 53).**
  - **Option A (recommended):** a GKE cluster (a group whose nodes run in its zones; regional or zonal), Memorystore for Redis (the standard tier with a replica in another zone) and Private Service Connect endpoints (the `private-endpoint` trait). The engine is unchanged.
  - **Option B:** no new types.
- **Q74, AWS global services (Iteration 54).** Multi-region designs on AWS need a global entry point other than DNS and a relational database across regions.
  - **Option A (recommended):** AWS Global Accelerator, a global forwarder with health checks and one endpoint group per region, and an Aurora cluster: writer and readers spread over zones, a global database with secondary regions (`replicaRegions`), backups, encryption and controls. The engine is unchanged.
  - **Option B:** no new types.
- **Q75, Azure app hosting (Iteration 55).** `azure.function-app` stands for App Service as well, so a web app is modeled as a function app.
  - **Option A (recommended):** `azure.app-service`, a web app with VNet integration, private endpoints, zone redundancy and managed identity, and `azure.container-app`, an app in a Container Apps environment placed in a subnet. Existing traits only.
  - **Option B:** keep the function app for both.
- **Q76, on-premises storage and backups (Iteration 56).** The `onprem` pack has servers and databases, but no file storage or backup system.
  - **Option A (recommended):** a file server (NFS or SMB), a storage array that replicates to another site (`replicas`, one-way), and a backup server that covers other components (the `backup` trait, as AWS Backup does). Existing traits only.
  - **Option B:** no new types.

### Implementation notes (Iteration 51)

The owner approved the recommended option of Q71.

- **`gcp.kms-key`** (Cloud KMS key, category `security`): the `key` trait, managed in the location of its key ring, a `rotation` control (a rotation period is set), and the levels `decrypt` and `encrypt-decrypt`, as for the other providers' keys (the Decrypter and Encrypter/Decrypter roles). Terraform: `google_kms_crypto_key`; the key ring, the rotation period and the service agents' roles are notes.
- **`gcp.secret`** (Secret Manager secret, category `security`): `read`, `write` and `read-write` levels (Secret Accessor and Secret Version Adder), always encrypted, global with automatic replication (the default) or in one `location`, and a `rotation` control for a rotation schedule. Terraform: `google_secret_manager_secret`.
- **Customer-managed keys:** Firestore, Cloud Storage, Cloud SQL, Pub/Sub topics and secrets gain a `kmsKey` reference, limited to Cloud KMS keys (`x-component-types`). Their `encryption` uses `keyUsedBy: "service"`: Google's services encrypt and decrypt through their service agents, so callers need no grant on the key, and `least-privilege` counts a caller's grant on it as unused. The service agent's role on the key is not modeled. Terraform: `kms_key_name` on topics, `encryption_key_name` on Cloud SQL, and `encryption` and `cmek_config` blocks on buckets and Firestore databases, only when a key is set.
- **Results:** no fixture or demo uses the new types or properties; only pack versions change.

### Implementation notes (Iteration 50)

The owner approved the recommended option of Q70.

- **`missing`** on `undecidable` requirement results and items: `{ component, property }` pairs, sorted and without repeats. It is present on every undecidable result, empty when no unset property explains it (a failure domain that is not known, a role that nobody has), and absent otherwise. Evidence and verdicts do not change.
- **Sources:** the result's `PROPERTY_UNSET` evidence (items' evidence included), the `PROPERTY_UNSET` evidence of the checks of the chain's undecidable intents, which the requirement's own evidence only names by intent, and the `missing` of an `any-of` group's undecidable alternatives. The alternatives that fail are left out, since setting their properties cannot decide the group.
- **Demo:** the Task tab lists them under an undecidable requirement ("To decide it, set: ...").

### Implementation notes (Iteration 49)

The owner approved the recommended option of Q69.

- **Encrypted ports** (vocabulary 24, not 23 as proposed, which Iteration 47 took): a port definition may say `encrypted: true` or `false`. `core` 0.2.9 marks `https`, `ssh`, `amqps` and `ldaps` as encrypted and `http` and `amqp` as not. The database, cache, file and `kafka` and `ldap` ports stay unset, because the server decides whether they use TLS. `aws` 0.27.0 marks `aws.dax-tls` and `aws.dax`, and `azure` 0.17.0 marks `azure.redis-tls`. `core` stays on 0.2.x, as it did when it gained ports and controls, so the packs' caret ranges keep working.
- **`encryptedInTransit: true`** on `reachable` is a constraint on each intent of the chain, as `private` is: the chain search skips intents that are not surely encrypted, and then only those that surely are not. An intent is encrypted when its port is `encrypted`, stated or implied by the target's only port, or when its target has the `core` pack's `encryption-in-transit` control on. That control means the target accepts only encrypted connections; when it is off, a port that may be encrypted counts as not encrypted, since nothing ensures it. A port marked as not encrypted fails whatever the target accepts.
- **Provider endpoints:** a function invoked through the provider's API has no port. The `aws` pack's Lambda function already declares `encryption-in-transit` as on, so such an intent counts as encrypted; other types without ports and without the control are `undecidable`.
- **Evidence:** `CHAIN_ENCRYPTED` on a pass; `HOP_NOT_ENCRYPTED`, with the intents and the evidence of the settings read, when only chains with unencrypted intents are left; `HOP_ENCRYPTION_UNKNOWN` with the unset settings. With `private` as well, a failing chain reports both its internet and its unencrypted intents.
- **Results:** no fixture or demo result changes. The "Hardened settings" demo gains a requirement that every hop to the site is encrypted.

### Implementation notes (Iteration 48)

The owner approved the recommended option of Q68.

- **`least-privilege`** takes a `select` and checks each matching component on its own, with `items`. A grant is needed when one of the component's intents goes to its resource, whatever the intent's verdict: an intent that fails for another reason still states what the design needs. This is broader than the proposal's "passing or undecidable intents", which would have called a grant unused because, say, a route is missing.
- **Keys.** A grant on a customer-managed key is needed when an intent goes to a store that the key encrypts and the caller needs the key (`encryptionKey`, now exported from the access checks, as in the authorization check). With `keyUsedBy: "service"` the caller needs no grant on the key, so one counts as unused.
- **Broader levels.** The actions a grant's level allows come from the resource's `access-controlled` levels. A level is narrower when it allows a strict subset of them and still every action the intents perform. The narrowest one (fewest actions, then by name) is named in `GRANT_BROADER`. A level the resource does not define allows nothing, so it is not called broader; the access analysis already fails the intent.
- **Not judged:** several grants on one resource are judged one by one, so a grant that another one covers is not reported. Routes that authorize forwarders are not grants.
- **No new findings:** the access analysis is unchanged, so existing results stay the same.
- **Demo:** "Encrypted orders" gains a least-privilege requirement that fails, since the handler only writes orders but has read-write access.

### Implementation notes (Iteration 47)

The owner approved the recommended option of Q67 (#142).

- **`redundancy.reachedThrough: "placement"`** (vocabulary 23) marks a managed type that clients reach through the zones it is placed in. When `managed` is `true`, the availability analysis also reads the component's placement, as for a component that is not managed. With two or more failure domains the fact stays `managed` and adds `REACHED_THROUGH`. With one it is `single` in that domain (`REACHED_IN_ONE_DOMAIN`), so `redundant` fails and `survives` counts it as down when that domain fails. Without placement it is `undecidable` (`NOT_PLACED`), as for components that are not managed. A domain that is not known keeps it `undecidable` too.
- **The `aws` pack 0.26.0** uses it for the EFS file system: its placement stands for its mount targets. One Zone storage (`regional: false`) is unchanged.
- **Results:** the demos and fixtures with a file system place it in two zones, so they only gain `REACHED_THROUGH`.

### Implementation notes (Iteration 46)

The owner approved the recommended option of Q66 (#134).

- **`survives: "zone"` or `"region"`** on `reachable`. When the requirement would pass, it also looks for a chain after each failure that the `availability` report names: every failure domain (or region) of a `single` or `redundant` fact, in order. A failure takes down the components that are `single` there. `managed`, `global` and `redundant` components survive it; a component that is `undecidable`, or `single` in a domain or region that is not known, may be down.
- **Each failure** gets `CHAIN_SURVIVES` with the chain that is left, `CHAIN_SURVIVAL_UNKNOWN` when only chains through components that may be down are left, or `CHAIN_LOST`. The requirement fails if any failure loses every chain. The `chain` is still the one without a failure. When no failure is named but some components' domains are not known, one failure "that is not known" is checked. A model that names none passes with `FAILURE_NONE_NAMED`.
- **Forwarders.** A forwarder that spreads the same traffic over its routes, recognized by a forwarder trait with `healthCheckField`, `healthChecks` or `ordered`, keeps only the routes that `failover` counts as left (`failoverTo`, now shared): an unchecked route to a target that is down takes the traffic there, and an ordered forwarder uses its first healthy target. Other forwarders, such as API routes by path and topic subscriptions, give each route its own traffic, so a target that is down only loses its own route. The `azure` 0.16.0 and `gcp` 0.4.0 DNS records and the `onprem` 0.8.0 load balancer declare `healthChecks: false`: they spread traffic without checking it, which only `survives` reads; `failover` results do not change.
- **Copies.** A store that is `redundant` across regions survives the loss of one, as in `redundant`. Whether the copy takes writes, and how fast, is not modeled.
- **The route resolution** of `failover` moved into `forwarderRoutes`, which `survives` uses too.
- **Results:** no fixture or demo result changes.
- **Demo:** "Region outage", the issue's shop, whose standby API still calls the function in the other region.

### Implementation notes (Iteration 45)

The owner approved the recommended option of Q65 (#133).

- **The keyword (vocabulary 22).** `x-component-types` on a string with `x-component-ref: true` lists the `types`, `categories` or `traits` of the components the reference may name; a component that has any of them qualifies. It is a property-schema keyword, not a trait parameter, so any reference can use it. The registry reports types, categories and traits that the pack and the packs it requires do not define (`PACK_REFERENCE_UNKNOWN`). A pack that uses it needs vocabulary 22.
- **Model validity** reports a reference to another component as `NETWORK_REFERENCE_INVALID`, with the allowed types in the message, as for keys and authenticators.
- **Forwarders.** A route whose target the forwarder's own route schema does not allow leads nowhere: the forwarding check fails with `ROUTE_TARGET_NOT_ALLOWED` instead of `ROUTE_MISSING`, the route does not authorize the forwarder, and `failover` does not count it as a target (the same evidence), as the requirement checks treat a key that is not a key.
- **Packs** (all with vocabulary 22):
  - `aws` 0.25.0: a Route 53 record's targets are load balancers, CloudFront distributions, API Gateway APIs, EC2 instances and S3 buckets (website hosting); an Application Load Balancer's targets are EC2 instances, Auto Scaling groups, ECS services, EKS clusters and Lambda functions. CloudFront origins and the messaging forwarders stay open: they take many kinds of targets.
  - `azure` 0.15.0: DNS records, Traffic Manager profiles, Front Door, Application Gateway and the load balancer.
  - `gcp` 0.3.0: Cloud DNS records and the load balancer.
  - `onprem` 0.7.0: the load balancer's pools are servers and server clusters.
- **API.** Consumers read the lists from the type's property schemas (`registry.getType(id).properties`), for example to offer only allowed targets in a select. No function was added.
- **Results:** no fixture or demo result changes, apart from the vocabulary and pack versions.

### Implementation notes (Iteration 44)

The owner approved the recommended options of Q62 to Q64 and the wording fixes for #132 and #135.

- **Keys (Q62, #124).** `qualifiesAsKey` accepts any component with the `key` trait for data that controls no actions. `aws` 0.24.0: the RDS database and the EFS file system use their keys themselves (`keyUsedBy: service`). The fix for #97 holds: data that controls actions still needs a key that controls some of them, and a store is still no key.
- **Group size (Q63, #130).** The availability analysis reads `group.size` of a group without members, when its placement or its own domains would make it `redundant`; a group in one failure domain stays as it was, whatever its size. A size of 1 makes it `single` without domains (`GROUP_ONE_INSTANCE`, which lists the failure domains it may run in), and 0 makes it `single` too (`GROUP_EMPTY`). The vocabulary is unchanged: `size` was there; only its meaning changed from informational.
- **A single fact without a domain fails (#130).** `redundant` was `undecidable` for a `single` component without a known failure domain or region, for example a storage account without zone redundancy (`NOT_MANAGED`) or a VM without a zone (`NO_FAILURE_DOMAIN`), though its evidence said that it runs in one. It fails now. With `together`, and in `failover`, an unknown domain still makes the result `undecidable`, because which domain fails with it is not known.
- **One-way replication (Q64, #131).** `copiesNaming` indexes `replicaOf` only. A bucket that names another in `replicateTo` is credited with the other's region; the other is not.
- **Wording (#132, #135).** `SINGLE_REGION` states the region as a fact, like `FAILURE_DOMAINS`: "Region of orders and any copies of it: eu-west-1." The `together` evidence names the matches as a list with "and" in a form that reads for one match too: "Together, the selected components (fn-eu and fn-us) run in eu-west-1 only." The parameters are unchanged.
- **Fixtures and demos** set the size of their groups, which `strict` needs now. The Terraform export of those fixtures gains `desired_capacity` and `instances`.
- **Results:** the multi-region demo's replication target is `single` across regions now, and the Azure serverless demo's storage account fails `redundant` instead of being `undecidable`, as its description says. No other result changes.
- **Packs:** `aws` 0.24.0. The vocabulary stays at 21.

### Implementation notes (Iteration 43)

The owner approved the recommended options of Q60 and Q61.

- **Filters for every component of a zone (Q60, vocabulary 21).** A filter type that declares `traffic-filter.zoneMembers: true` may name zones in its `targets`. Such a zone stands for every component placed in it, at any depth: the filter is one of each such component's own filters, so it is grouped and ordered by priority with the filters attached to the component itself (Q55). It is not a zone filter, so it does not apply to traffic that only crosses the zone.
  - **An opt-in, not every component filter.** The proposal let any filter that attaches only to components target a zone. Model validity rejects that today, for example an AWS security group that names a subnet, which AWS does not allow. A parameter keeps that check for the other packs, so no existing result changes.
  - **Google Cloud:** the firewall rule declares `zoneMembers`. A rule without target tags applies to every instance of its network; in the model it targets the network's subnets. It does not target the network itself, because a load balancer and a Cloud SQL instance with a private IP address are placed in the network, and firewall rules do not apply to them. The pack's descriptions say so.
- **Endpoints that private service access does not reach (Q61, vocabulary 21).** `endpoint.privateServiceAccess: false` is a type-level boolean. A zone's private service access does not reach such a component; the traffic needs a way out like other internet traffic, and its evidence starts with `PRIVATE_SERVICE_ACCESS_EXCLUDED`, whatever the way out decides.
  - **Google Cloud:** the Cloud SQL instance (its public IP address), the load balancer and the Cloud DNS record opt out. Cloud Run, Cloud Functions, Firestore, Cloud Storage and Pub/Sub are still reached through Private Google Access.
- **Packs:** `gcp` 0.2.0 needs vocabulary 21. The other official packs are unchanged.
- **Results:** no golden file or demo result changes, apart from the vocabulary and pack version. The only results that change are wrong passes of the `gcp` 0.1.0 pack: traffic from a subnet with Private Google Access, and no other way out, to a Cloud SQL public IP address, a load balancer or a DNS record outside every network fails now.
- **Fixtures:** the `allow-ssh` firewall rule in the Google Cloud fixture and demo sets its priority. Strict assumptions need it as soon as another rule applies to the same instance.

### Implementation notes (Iteration 35)

The owner approved Iteration 35 after deciding Q55 to Q59. Iteration 41 did the engine work it needed (Q55, Q56) and Iteration 42 the delivery trait (Q57), so this iteration adds only a pack. The engine is unchanged.

- **The `gcp` pack 0.1.0** needs vocabulary 20 and `core` ^0.2.8. It has 15 types:
  - networking: the VPC network, the subnet, the firewall rule and Cloud NAT;
  - compute: the Compute Engine instance, the Cloud Run service and the Cloud Function;
  - data: Firestore, the Cloud Storage bucket and the Cloud SQL instance;
  - messaging: the Pub/Sub topic and the Pub/Sub subscription;
  - edge: Cloud Load Balancing (an Application Load Balancer) and the Cloud DNS record.

  The Compute Engine instance is not in Q48's list, but firewall rules and Cloud NAT need instances to apply to, as the `aws` pack's security groups need EC2 instances. The subscription is a type of its own because it is where competing subscribers share messages: the topic is `every-receiver` and the subscription `one-receiver`.
- **Networks.** The VPC network is a global zone with `directInternet`: an instance with an external IP address (`endpoint: public`) reaches the internet and can be reached from it, as in an Azure virtual network. Subnets are regional zones in it, with the region, the IP range and Private Google Access (`zone.privateServiceAccess`, default false). Subnets span every zone of their region, so an instance names its zone (`redundancy.domains`).
- **Firewall rules** are filters that are attached to the components they target (`targets`, which stand for target tags and service accounts). They are stateful, have a `priority` (default 1000), may deny, and their default is the implied rules: deny inbound, allow outbound. All the rules that target an instance are evaluated together by priority (Q55). The same default is each subnet's `defaultFilter`, so an instance that no rule targets gets the implied rules. The default filter is on the subnet, not on the network, because a Cloud SQL instance with a private IP address and a load balancer are placed in the network itself, and firewall rules do not apply to them.
- **Cloud NAT** is an implicit, outbound-only, IPv4 gateway for the subnets it serves, like the Azure NAT gateway.
- **Serverless.** Cloud Run services and Cloud Functions are reached through the provider (`endpoint.via: provider`). Callers need the invoker role, unless `allowUnauthenticated` is on. Their service accounts' IAM roles are their grants (`iamRoles`). Placed in a subnet (Direct VPC egress), their outbound traffic goes through the network.
- **Data.** Firestore and Cloud Storage are reached at Google's API endpoint and need IAM roles; a bucket can allow public reads. Both are encrypted at rest; customer-managed keys are not modeled. Firestore has point-in-time recovery and delete protection; a bucket has versioning and data access logs. Cloud SQL is placed in its network with a private IP address, or left outside every network with only a public one; it has high availability, read replicas, backups with point-in-time recovery, SSL and deletion protection.
- **Edge.** The load balancer forwards to healthy backends only and is global and managed, with Cloud Armor as its web application firewall control. A Cloud DNS record forwards to its targets without health checks.
- **Terraform:** the `google` provider, with the variables `region`, `machine_type`, `container_image`, `sql_tier` and `dns_managed_zone`. What the model does not hold is a note: IAM bindings, the allow and deny blocks of firewall rules, a subscription's topic, and the proxies and forwarding rules of a load balancer.
- **Results:** no existing result changes. The `invalid-references` fixture and a requirement test named `gcp` as a pack that is not loaded; they name `example` now.
- **Two things did not fit yet** and were proposed as Q60 and Q61 below; Iteration 43 did both.
- **Demo:** a Google Cloud web tier: a load balancer, two instances in different zones, firewall rules with priorities, Private Google Access, Cloud NAT and Cloud SQL with a private IP address.

### Proposals after the Google Cloud pack (Q60, Q61, Decided: option A)

- **Q60, firewall rules for every instance of a network.** A Google Cloud firewall rule without target tags applies to every instance of its network. A filter attached to a zone applies only to traffic that crosses the zone, and it is grouped apart from the instance's own filters, so a network-wide rule and an instance's tagged rules would not be evaluated together by priority. Today such a rule lists every instance in `targets`.
  - **Option A (recommended):** a filter attached to components may name a zone in `targets`, which means every component placed in it, at any depth. It is then one of each such component's own filters and is grouped with them. Vocabulary 21. Model validity rejects such targets today, so only models that were invalid change.
  - **Option B:** keep listing the instances; the pack's description says so.
- **Q61, provider endpoints that private service access does not reach.** `zone.privateServiceAccess` reaches every component of the zone's pack outside every zone. Private Google Access reaches Google's APIs and services, but not a Cloud SQL instance's public IP address or an external load balancer. The analysis lets such traffic pass, which is a wrong `pass`; the pack's descriptions say so.
  - **Option A (recommended):** a type-level `endpoint.privateServiceAccess: false` for types whose public endpoints are not the provider's APIs. Vocabulary 21; it changes results only for those types.
  - **Option B:** keep it and leave the descriptions as they are.

### Implementation notes (Iteration 42)

The owner approved the recommendation for ArchitectMate's #99 (Q57).

- **The `messaging` trait (vocabulary 20)** has one parameter, `delivery`, which is bindable:
  - `one-receiver`: each message goes to one of the components that receive from it, as with a queue's competing consumers;
  - `every-receiver`: every receiver gets every message, as with a topic's subscriptions or a stream's readers.

  The proposal named this "a messaging trait", and no existing trait fitted, so the trait is new. `access-controlled` is about who may use a component, not how it delivers messages.
- **Receivers** of a component are the components that its intents carry data to: the targets of its forward intents, and the sources of `receive` intents, whose data flows in reverse. Receivers whose intents fail do not count, because they cannot take messages. A receiver with several intents counts once.
- **`everyMessage` on `reachable`.** While the chain is searched, the step out of a component is left out when the component splits its messages:
  - for a passing chain, when its delivery is not `every-receiver` and two or more components may receive from it (through passing or undecidable intents);
  - for a possible chain, when its delivery is `one-receiver` and two or more components surely receive from it (through passing intents).

  If no possible chain is left but a passing chain exists without the option, the requirement fails with `MESSAGES_SPLIT`, naming the first component on that chain that splits. Otherwise the result is the same as without the option. A pass says `PATH_EVERY_MESSAGE`, and an undecidable result names the components that may split (`MESSAGES_MAY_SPLIT`), with the reason when their delivery is not known. `viaEvery`'s bypass searches are not affected.
- **Packs:**
  - `aws` 0.23.0: SQS is `one-receiver`; SNS, Kinesis and EventBridge are `every-receiver`.
  - `azure` 0.14.0: the Service Bus queue is `one-receiver`; the Service Bus topic, Event Hubs and the Event Grid topic are `every-receiver`.
  - `onprem` 0.6.0: the message broker binds `delivery` to a new property without a default. A broker can work both ways (a RabbitMQ queue, or Kafka consumers in their own consumer groups), so an unset delivery with several consumers is undecidable.

  All three packs now need vocabulary 20.
- **Results:** no existing result changes, because only the new option reads the trait.
- **Demo:** the #99 fan-out, with one queue shared by two functions, whose task fails until each function gets a queue of its own.

### Implementation notes (Iteration 41)

The owner approved the recommended options of Q55 to Q59 together. Iteration 41 does the engine work that Iteration 35 (Google Cloud) waited for and the 0.x part of Q58. Iteration 42 does Q57, and Iteration 35 follows. Q59 applies when 1.0 is released.

- **Filters of one type together (Q55, vocabulary 19).** The filters a party's own component has are grouped by type. The zone filters of the zones the traffic crosses are grouped by type and by the innermost crossed zone each one is attached to. A group of one filter is evaluated as before. A larger group is evaluated as one filter (`FILTERS_COMBINED`):
  - the rules of all its filters, ordered by the new `traffic-filter.priority` (an integer property, lower first), then deny before allow, then by filter id and rule order; the first rule that matches decides;
  - then the type's base rules and its `default` policy (`FILTERS_DEFAULT_ALLOWS`, `FILTERS_DEFAULT_DENIES`), which are the same for every filter of the type;
  - filters without a priority have equal priorities, so the rules of AWS security groups form one list and traffic passes when any group allows it;
  - a group whose priority or rules are unknown is undecidable, as each filter was before.

  A zone's default filter applies only where no filter of its type is attached, so it is never grouped. `self` filters are a component's own filter and are not grouped either. Filters at different places still each have to allow the traffic: a network security group on a subnet and one on a network interface, or a security group and a network ACL.
- **Results.** Only components with several filters of one type change. Traffic that one of their filters allowed and another did not mention passes now. No golden file and no demo scenario has such a component, so all of them give the same results as 0.39.0, apart from the vocabulary number.
- **Private service access (Q56, vocabulary 19).** `zone.privateServiceAccess` is a bindable boolean, and the nearest zone of a component's chain that declares it decides, as for `directInternet`. With it, outbound traffic to a component outside every zone needs no route or gateway (`PRIVATE_SERVICE_ACCESS`), and the traffic is private. The filters still apply. A route that names the service still comes first. The service has to be defined by the same pack as the zone, because a zone reaches its own provider's services, not other providers' services or the internet (which is also a component outside every zone, from `core`).
- **Names (Q58).** `ParseSolutionResult` is the result type of `parseSolution`. `ParseResult` stays as a deprecated alias until 1.0. `ComponentType`, `TerraformBlock` and `TerraformBlockOutput` keep their names.
- **Pack versions at 1.0 (Q59).** When the library is released as 1.0, the official packs are released as 1.0.0 with it; [versioning.md](versioning.md#before-10) says so.

### Implementation notes (Iteration 37)

Approved with the recommended options (Q50). Done last of Iterations 32 to 40, so that the review covers their additions. Releasing 1.0 stays a separate decision. The owner then decided the review's naming and version questions, Q58 and Q59, with option A.

- **Names.** The entry points are verbs (`parseSolution`, `parseTask`, `createRegistry`, `analyze`, `checkRequirements`, `collect`, `exportTerraform`, `listFindings`, `renderMessage`). Their results are `*Result`, `*Report` and `*Fact` types. The format schemas are TypeBox values with the same name as their types (`Solution`, `Task`, `Pack`, `Requirement`). One gap was fixed: five requirement schemas were not exported (`AuthenticatedRequirement`, `FailoverRequirement`, `EncryptedRequirement`, `RecoverableRequirement`, `ConfiguredRequirement`); they are now. A test pins the list of runtime exports, so removing or renaming one fails a test. Three names do not follow the pattern, and renaming them would break consumers; Q58 asks the owner what to do with them.
- **Stability rules** for the library, the solution and task formats, the trait vocabulary and pack versions are in [versioning.md](versioning.md). They apply from 1.0; until then, the notes there for 0.x apply. A finding of the review: a caret range on a 0.x pack accepts only patch releases, so a custom pack that requires an official pack must raise its `requires` with every minor release of that pack (Q59).
- **Migration guide:** [migration.md](migration.md) lists the changes since 0.1.0 that need action from consumers or pack authors: result fields that were added, verdicts that fixes changed, the trait vocabulary, and `requires` ranges.
- **Large models.** `test/large-models.test.ts` copies the web tier fixture up to 60 times. Each copy has 20 components and 9 intents behind one internet. The test checks that the results scale with the copies, that they are the same again for an equal model and for both assumption policies, and that requirements, facts and the Terraform export work at that size. Measured on the development container, the analyses grew quadratically: with 1,521 components and 720 intents, the logical analysis took 1.1 s and the requirement check 0.4 s. Several searches ran over every component again for each intent or zone: the filters and their attachments, routers, implicit gateways, network links, private endpoints, and the components that name a replica. The availability analysis also repeated the access analysis. These searches are now done once per model (or, where the assumption policy matters, once per analysis), and `analyze` shares the access analysis with the availability analysis. The same model now takes 62 ms and 8 ms, and 3,041 components take about 0.1 s. Every golden file and every demo scenario gives exactly the same result as before, evidence included. The test does not measure time, because timings differ between machines.

### Proposal for names before 1.0 (Q58, Decided: option A)

Three public names do not follow the pattern of the others. Renaming any of them breaks consumers, so the owner decides.

- `ParseResult`, the result of `parseSolution`, while `parseTask` returns `ParseTaskResult`.
- `ComponentType`, the registry's view of a type, while the other registry views are `ActionInfo`, `CategoryInfo`, `ControlInfo`, `PackInfo` and `PortInfo`.
- `TerraformBlock`, a block in a mapping (a schema), next to `TerraformBlockOutput`, a block in the export (data), while a resource in the export is `TerraformResource`.

Options:

- **A (recommended):** add `ParseSolutionResult` now, keep `ParseResult` as a deprecated alias, and remove the alias at 1.0. Keep `ComponentType` and the Terraform names: they are descriptive and documented, and the pattern breaks only slightly.
- **B:** at 1.0, rename all three (`ParseSolutionResult`, `TypeInfo`, `TerraformBlockMapping`), with deprecated aliases in the last 0.x release.
- **C:** keep every name as it is.

### Proposal for official pack versions at 1.0 (Q59, Decided: option A)

The official packs are 0.x versions. A caret range on a 0.x version accepts only patch releases, so a custom pack that requires `aws` `^0.21.0` stops loading when `aws` 0.22.0 adds types (see [versioning.md](versioning.md#before-10)).

- **A (recommended):** release `core`, `aws`, `azure` and `onprem` as 1.0.0 together with the library's 1.0. Caret ranges then accept the minor releases that add types, and breaking pack changes get a major version.
- **B:** keep the packs at 0.x after the library's 1.0, and document that custom packs must follow each minor release.

### Implementation notes (Iteration 39)

Approved with the recommended options (Q53). The export still does not guess: a note becomes a block or a resource only where the model holds every value it needs, and arguments it does not hold stay input variables or notes.

- **Mapping language** (additions only, so existing mappings keep their output):
  - nested `blocks` inside a block, up to two levels deep, which see the same item; `requireAny` can name nested blocks, so a block or a resource that would be empty is left out;
  - `{ "item": true }` for blocks over arrays of plain values, such as regions;
  - `{ "typeOf": …, "map": … }`: a value chosen by the type of the component a field names, such as an SNS subscription's protocol;
  - extra resources over arrays of objects (named by position), `index` that counts extra resources, and `where` on extra resources and on blocks without `each` (string or boolean values).
- **`aws` 0.22.0:** network ACL rules become `ingress` and `egress` blocks numbered 100, 200 and so on in their order (a rule whose peer has no address range is left out with a finding); DynamoDB replica regions become `replica` blocks; an S3 bucket with a KMS key gets an `aws_s3_bucket_server_side_encryption_configuration`, and one with versioning an `aws_s3_bucket_versioning`; a backup plan's rule gets its `lifecycle` (`delete_after`); SNS subscriptions to queues and functions become `aws_sns_topic_subscription` resources.
- **`azure` 0.13.0:** a Cosmos DB account gets a `geo_location` block for each additional location, with failover priorities in their order, and its main location from the property; Event Grid subscriptions to Service Bus and Event Hubs become `azurerm_eventgrid_event_subscription` resources; forwarding subscriptions of a Service Bus topic become `azurerm_servicebus_subscription` resources, with the new input variable `servicebus_max_delivery_count`; Traffic Manager endpoints that are function apps become `azurerm_traffic_manager_azure_endpoint` resources with priorities in their order and equal weights.
- **Still notes:** what needs values the model does not hold (schedules, destination vaults, event patterns, function names, host names), policy documents (queue and bucket policies), and resources that would have to refer to each other's extra resources (API Gateway routes and integrations, load balancer pools and listeners, Front Door origins, VPN static routes).
- **Demo:** no change; the Terraform tab shows the fuller export.

### Implementation notes (Iteration 40)

Approved with the recommended options (Q54). Packs only: the existing traits express both types, so the trait vocabulary stays at version 18. Done before Iteration 39, which did not touch the `onprem` pack (it has no Terraform mappings).

- **`core` 0.2.8:** ports `amqp` (5672), `amqps` (5671), `kafka` (9092), `ldap` (389) and `ldaps` (636).
- **`onprem.message-broker`** (category `messaging`; RabbitMQ, ActiveMQ or Kafka on the site's servers): a private endpoint on the AMQP, AMQPS and Kafka ports; it accepts `send`, `receive` and `connect` from compute. A consumer opens the connection and the messages flow to it, as with the cloud queues (`receive`). `locations` are its failure domains, as for the database; `tlsOnly` is the `encryption-in-transit` control and `deadLetterQueue` the `dead-letter-queue` control, both off by default. The broker's own credentials are not modeled, so it has no `access-controlled` trait.
- **`onprem.directory`** (category `security`; Active Directory or an LDAP server): a private endpoint on the LDAP ports and an `authenticator`. It accepts `read` and `connect` from compute and edge components, which look up users and groups; it accepts no `write`. `locations` are the domain controllers' failure domains; `ldapsOnly` is the `encryption-in-transit` control.
- **Signing in:** `onprem.load-balancer` and `onprem.server` get an optional `authentication` property (`endpoint.authentication`) that names the directory whose users must sign in, as Cognito or Entra ID do for the cloud packs. A load balancer that refers to the directory uses it, so the directory is not reported as unconnected.
- **Demo:** "On-premises messaging and sign-in": the firewall does not allow LDAPS to the data VLAN, the load balancer does not ask users to sign in, and the broker runs in one rack without TLS.

### Implementation notes (Iteration 38)

Approved with the recommended options (Q52). Library only. Done before Iteration 37, the API review, so that the review covers it.

- **What counts as connected:** a component that intents can name (its type has an `endpoint` or is a `principal`) is connected when an intent names it or another such component refers to it, through any component reference in its properties: an API's route, a forwarder's target, a store's key, an endpoint's authenticator. A filter, a zone or a backup plan that refers to it does not use it, so an instance with a security group and no intent is still reported. Any other component (zones, filters, routers, gateways, links, backup plans, private endpoints) is connected when it refers to another component, another component refers to it, or it is placed in a zone or holds one; a security group attached to nothing or a network with nothing in it is reported.
- **"No entry point reaches it":** not a separate finding. Components that only intents among themselves connect, such as a scheduled function that writes a table, are a common design, so a chain that starts nowhere is not reported.
- **Finding:** `COMPONENT_UNCONNECTED`, a warning of the `connection-validity` analysis, one per component, sorted like the other findings. It does not change any verdict.
- **Demo:** no new scenario: the finding shows in the existing ones where a component is not yet used, for example the security group of the private endpoint scenario before it is attached, or the vault and Entra ID in the Azure firewall scenario before they are used.

### Implementation notes (Iteration 36)

Approved with the recommended options (Q49). Packs only; Iteration 35 waits for Q55 and Q56 (see "Proposal after the check for Iteration 35").

- **Controls:** `core` 0.2.7 defines `web-application-firewall` (requests are inspected before the component serves them), `dead-letter-queue` (messages or events that fail are kept) and `rotation` (keys and secrets are rotated automatically, #100). As with the other controls, `configured` requirements check them and no analysis evaluates them.
- **Web application firewalls:** API Gateway, the Application Load Balancer and CloudFront (`webAcl`, an associated AWS WAF web ACL), Application Gateway (the WAF_v2 tier with a policy) and Front Door (a security policy), all off by default. The firewall's rules are not modeled; a boolean is what a task can check.
- **Dead-letter queues:** SQS (a redrive policy) and Lambda (asynchronous invocations), off by default; Service Bus queues and topics always have a dead-letter subqueue; Event Grid topics dead-letter to storage when set. SNS subscriptions and EventBridge targets have dead-letter queues per subscription or target, which the model does not hold, so their types do not model the control.
- **Rotation:** KMS keys, Secrets Manager secrets and Key Vault keys; their `rotation` properties are no longer informational. Key Vault secrets have no rotation of their own.
- **Terraform:** the web ACLs, redrive policies, dead-letter configurations and rotation policies are notes; KMS key rotation was exported before.
- **Packs:** `core` 0.2.7, `aws` 0.21.0 and `azure` 0.12.0.
- **Demo:** orders through API Gateway and SQS whose task asks for the three safety nets.

### Proposal after the check for Iteration 35 (Q55, Q56, Decided: option A)

Iteration 35 was to check first whether Google Cloud's networks fit the existing traits. They mostly do: a VPC network is a zone with direct internet access for components with an external address (like an Azure virtual network), subnets are regional zones, Cloud NAT is an implicit outbound-only gateway, Cloud Run and Cloud Functions are reached through the provider and use a network for their outbound traffic when connected to one. Two things do not fit, so the iteration waits for these decisions:

- **Q55, several filters of one type on one component.** Google Cloud firewall rules are separate resources that apply to the instances with a target tag or service account, or to every instance of the network, and all rules that apply to an instance are evaluated together, by priority. The engine evaluates every attached filter on its own and requires each one to allow the traffic, which is right for filters at different places (an Azure network security group on the subnet and one on the interface) but not for filters of the same type on the same component. The same applies to AWS today: an instance with two security groups, one for HTTPS and one for SSH, has its HTTPS traffic denied by the second group, although AWS allows traffic that any of its groups allows. That is a wrong `fail` in existing results.
  - **Option A (recommended):** filters of the same type attached to the same component (or zone) are evaluated as one: their rules together, in the order of a new bindable `traffic-filter.priority` (lower first; for equal priorities deny before allow, then by component id and rule order). Without a priority, as for security groups, the rules of all of them form one list, so traffic passes when any of them allows it. Vocabulary 19. It changes results only where a component has several filters of one type: those that one group allowed and another did not mention now pass.
  - **Option B:** keep each filter on its own and model a Google Cloud firewall as one component that holds every rule for its targets. Firewall rules that overlap on an instance would then have to be merged by hand, and the security group error stays.
- **Q56, Private Google Access.** A subnet setting lets components without an external address reach Google's APIs and services (Cloud Storage, Pub/Sub, Firestore) without Cloud NAT. No trait expresses a zone that reaches provider services without a way out.
  - **Option A (recommended):** a bindable `zone.privateServiceAccess`: components placed in the zone reach provider services outside every zone without a route or gateway; filters still apply. Vocabulary 19, with Q55.
  - **Option B:** leave it out; components without an external address then need Cloud NAT in the model, which fails solutions that rely on Private Google Access.

### Proposal for #99 (Q57, Decided: the recommendation)

ArchitectMate's #99 asks that a task can require every message to reach each of several receivers: a queue gives each message to one receiver (competing consumers), so two functions on one queue each miss messages, while a topic or a stream gives every subscriber or reader all of them. `reachable` cannot tell the two apart. The recommendation is a trait parameter for types whose messages each go to one receiver (`access-controlled` is not the place; for example a new `delivery: "one-receiver"` parameter of a messaging trait), and a `reachable` option, for example `everyMessage: true`, that fails when a chain passes such a component that more than one component receives from. It is a new kind of check, so it needs the owner's approval before it is scheduled.

### Implementation notes (Iteration 34)

Approved with the recommended options (Q47). Pack only: the existing traits were enough.

- **Route tables:** `azure.route-table` is a router for the subnets it is associated with. Its routes override the system routes, so a route for the internet through Azure Firewall takes the place of default outbound access and of a NAT gateway, as in Azure. Without a route for a destination, the system routes stay; peering and virtual network gateway routes stay implicit. Routes that drop traffic (next hop `None`) are not modeled.
- **Azure Firewall:** a gateway in both directions (it has its own public address) and a stateful filter of the traffic through it (`self`), denying what no network rule allows, like the on-premises firewall. It is placed in its own subnet. DNAT rules (publishing inbound) are not modeled: in an Azure network, a component with a public address of its own takes inbound traffic directly. Application (FQDN) rules are not modeled either.
- **Azure Load Balancer:** a layer 4 forwarder with health probes; its endpoint has no fixed ports. It is placed in a subnet of its backends' network, also with a public frontend, so the access analysis sees it in that network; the subnet's network security group applies to its traffic, and the backends' groups see it as the caller. Backend pools are routes.
- **AKS:** the counterpart of EKS: a group in subnets, with workload identities' role assignments and node zones. Container Apps is not added: one container platform was proposed, and AKS fits the existing traits without new questions.
- **Backups:** a Recovery Services vault is a backup plan that protects virtual machines and file shares, with daily recovery points (no point in time) and cross-region restore as a copy region. Virtual machines now have the `backup` trait with no backups of their own, so a vault can cover them; virtual machines have no location in the model, so a copy in another region is undecidable for them.
- **Microsoft Entra ID:** an authenticator, like a Cognito user pool. Function apps (App Service authentication) and API Management (a validate-jwt policy) can name it. It has no Terraform mapping, because it belongs to another provider (`azuread`), which every Azure export would otherwise declare.
- **Terraform:** route tables with their associations (the next hop is a note), the firewall with its subnet, the load balancer, the cluster with its default node pool, and the vault with its protected virtual machines and file shares.
- **Packs:** `azure` 0.11.0.
- **Demo:** a web tier behind a load balancer whose subnets reach the internet through Azure Firewall, with an AKS cluster, a vault and Entra ID.

### Implementation notes (Iteration 33)

Approved with the recommended options (Q46). The proposal expected a pack-only iteration; one trait parameter turned out to be needed:

- **Keys the service uses (vocabulary 18):** Azure services that encrypt with a customer-managed Key Vault key (Cosmos DB, Storage, Service Bus, Event Hubs, Azure SQL) use it with their own managed identity, so whoever reads or writes the data needs no access to the key, unlike S3 or SQS with a KMS key. `encryption.keyUsedBy: "service"` says so, and the access analysis then asks no grant on the key. The service identity's own access to the key is not modeled; the Terraform notes say it is needed.
- **Messaging:** a Service Bus queue and an event hub are like SQS and Kinesis: senders send, receivers receive with a role assignment, and the data flows to the receiver. A Service Bus topic and an Event Grid topic are forwarders like SNS and EventBridge: topic subscriptions that forward to a queue or topic (auto-forwarding) and Event Grid subscriptions are routes that also authorize the topic on the target. Receivers that receive from a Service Bus subscription get receive access on the topic. Namespaces are not components: network access, zone redundancy, the location and the key are set on each queue, topic or event hub, and the Terraform export notes that they belong to the namespace.
- **Data:** Azure SQL Database (port `mssql`, always encrypted, point-in-time restore with its retention), Azure Cache for Redis (port 6380 over TLS, `azure.redis-tls`; the non-TLS port is not modeled) and Azure file shares (port `smb`). Clients authenticate with credentials the model does not hold, so these types are not `access-controlled`, as RDS, ElastiCache and EFS are not.
- **Key Vault:** keys have the `key` trait and the levels of a KMS key, for applications that encrypt with them directly; secrets are read with a role assignment. The vault is not a component; its network access is set on each key and secret.
- **Principals:** role assignments of function apps, virtual machines and scale sets also take `send`, `receive`, `send-receive`, `decrypt` and `encrypt-decrypt`.
- **Network access:** every new type has `networkAccess` (default `public`), so private endpoints from Iteration 32 work with all of them; with `strict` assumptions an unset value is undecidable, as for Blob Storage and Cosmos DB.
- **Ports:** `core` 0.2.6 adds `mssql` (1433) and `smb` (445). Exposure facts of components without endpoint ports list them too.
- **Packs:** `azure` 0.10.0 (vocabulary 18, `core` ^0.2.6). Cosmos DB and Blob Storage take a customer-managed key as well.
- **Demo:** orders on Azure: a Service Bus queue with a Key Vault key, Azure SQL and an Event Grid topic that delivers to an event hub.

### Implementation notes (Iteration 32)

The owner approved Iteration 32 together with Iterations 33 to 40, with the recommended options. These decisions were taken on that basis:

- **A new trait, not a gateway (vocabulary 17):** an interface endpoint is placed in subnets and is found through DNS, not through routes, so it is a trait of its own, `private-endpoint`, with `services` (a reference or references) and a bindable `resolves` for private DNS (default `true`). A `gateway` with `services` (Iteration 3) stays for route-based gateway endpoints.
- **DNS decides:** when a service's name resolves to an endpoint in the source's network, the traffic goes to the endpoint, even when a NAT gateway also leads out. Filters are checked with the endpoint as the peer: the source's outbound filters and the endpoint's inbound ones (its security groups, otherwise its network's default security group, and its zone's filters). One of the endpoint's placements that allows the traffic is enough. An endpoint with private DNS off is not used and says so (`PRIVATE_ENDPOINT_NOT_RESOLVED`): the model cannot know whether a client uses the endpoint's own names.
- **Only its own network:** components in other networks, linked or not, do not use an endpoint; sharing private DNS with spokes or a data center is not modeled.
- **Public network access off:** a service outside every zone with a `private` endpoint is reached only through private endpoints (`SERVICE_PRIVATE`). Azure Blob Storage and Cosmos DB get a `networkAccess` property (`public` by default) bound to their endpoint's visibility; under `strict` an unset value is undecidable, so the Azure demo scenarios and fixtures now set it. AWS services have no such switch; a private API Gateway API (`endpoint: private`) is reached through an interface endpoint.
- **Availability:** private endpoints are running components; an intent through one depends on it, so an interface endpoint in one subnet is a single point of failure. Azure private endpoints are zone-redundant (`redundancy.managed`).
- **Keys (#97):** a new `key` trait marks the components that can be customer-managed keys. A store or function whose access levels overlap the data's actions no longer counts as one (`NETWORK_REFERENCE_INVALID`, `KEY_NOT_A_KEY`). The `aws` pack sets it on KMS keys.
- **Routes and keys (#104):** the rule that a forwarder's route also covers the target's key (`KEY_COVERED_BY_ROUTE`) stays; `formats.md` and the `aws` pack now say why: the route stands for the integration's execution role, which has no grants of its own in the model, while a function behind the route uses its own role.
- **Terraform:** `aws_vpc_endpoint` of type `Interface` with its subnets, security groups and private DNS (`service_name` is a note), `azurerm_private_endpoint` with a `private_service_connection` (`subresource_names` and the DNS zone group are notes), and `public_network_access_enabled` for Cosmos DB.
- **Packs:** `aws` 0.20.0 (interface VPC endpoints; the `key` trait on KMS keys) and `azure` 0.9.0 (private endpoints; network access of Blob Storage and Cosmos DB). Both need vocabulary 17.
- **Demo:** a function in a private subnet that processes an SQS queue: with no way out, a NAT gateway (internet) or an interface endpoint (private).

### Implementation notes (Iteration 31)

The design is in "Design for Iteration 31" below; these notes record what the implementation decided on top of it.

- **Follow-up fixes (released as 0.31.1):**
  - **Filters on provider endpoints** (#98): a component reached through the provider (`via: provider`) had the traffic filters attached to it applied to traffic it receives, so a function's security group blocked its invocations. They now apply to its own outbound traffic only, as `formats.md` already said of its placement.
  - **DAX ports** (#101): the `aws` pack (0.19.1) defines the ports `aws.dax` (8111) and `aws.dax-tls` (9111), and a DAX cluster's endpoint lists both. Whether the cluster reaches its tables without a route from its subnets, which the issue also asks, is not changed: the AWS documentation does not say so.

- **Trait vocabulary 16:** `network-link.hub`, `ends`, `overInternet` and `transit`, a bindable `implicit`, a single network in `networks` (or the placement's network without it), `router.propagates`, and a single failure domain in `redundancy.domains`. Two binding kinds were added for the single values (`reference-or-references`, `string-or-strings`).
- **Groups:** a hub and the links attached to it form one group; a link whose hub has a hub of its own is not attached (`NETWORK_REFERENCE_INVALID`). The evidence `NETWORKS_LINKED_BY_HUB` names the hub and the link each side uses. AWS VPN CloudHub follows: two sites on one virtual private gateway reach each other.
- **Routes on each side:** a route counts when its gateway is the link that names the side's network or a device the link ends on in that network; a router that `propagates` the link has its routes (`ROUTE_PROPAGATED`). Unset `ends` mean none, so a VPN without a device is not undecidable.
- **Gateway transit:** only hubs that other links attach to are shared, and networks that joined through transit do not reach each other or the network they joined from through the hub. Its value is not repeated in the link evidence.
- **VPN and the internet:** with Direct Connect and a VPN as backup, `network` is `internet` and `private: true` fails, as designed; the demo shows the trade-off.
- **Availability:** network links are running components, so they get availability facts. A link is in the region of its first network, or of its hub's. Between linked networks, the intent depends on what every working connection uses (and, for a public endpoint, every working internet path), which leaves Iteration 30 results unchanged; a new warning, `AVAILABILITY_LINKS_SHARE_DOMAIN`, names connections that back each other up but share one failure domain.
- **Terraform:** a new `orProperty` value option exports the address space of an on-premises network that a route or a local network gateway names. The VPN's customer gateway is the component's main resource and the VPN connection an extra one, so that the connection can refer to it; the Azure VPN's pre-shared key is the input variable `vpn_shared_key`. Public IP addresses of virtual network gateways, static VPN routes, Direct Connect gateways and ExpressRoute peerings are notes.
- **Packs:** `aws` 0.19.0 (virtual private gateway, Site-to-Site VPN connection, Direct Connect connection, route propagation), `azure` 0.8.0 (virtual network gateway, site-to-site VPN connection, ExpressRoute circuit, gateway transit on peerings) and `onprem` 0.4.0 (WAN link; a firewall can be the end of a VPN). All three need vocabulary 16.
- **Demo:** a VPC that reaches a database in the data center through a VPN, with the route and the firewall rule missing at first, then Direct Connect and the VPN as backup.

### Implementation notes (Iteration 30)

The design is in "Design for Iteration 30" below; these notes record what the implementation decided on top of it.

- **Trait vocabulary 15:** the `network-link` trait (`networks`, `implicit`) and the `connected` rule peer. A route's gateway may now be a link; model-validity still rejects other components there.
- **Which routes count:** a route through the link counts when its destination names the other network, or a zone that contains the other side (a subnet of the other VPC), or is `0.0.0.0/0`. Other address ranges are matched at the detailed level only; at the logical level they make the hop `undecidable` (`LINK_ROUTE_NEEDS_DETAILED`), as address ranges in rules do. The Terraform export writes a route that names a VPC or subnet with that resource's `cidr_block`.
- **Several links:** when more than one link connects the same two networks, one that works is enough. Traffic between two networks that are linked only through a third is reported with `LINK_NOT_TRANSITIVE` when the connection fails.
- **Public endpoints in linked networks:** reached over the link or through the internet, one way being enough. With both working, the intent's `network` is `internet` (Iteration 29: traffic may take either way); a private endpoint keeps it on the link.
- **Overlaps:** `LINKED_NETWORKS_OVERLAP` replaces the `NETWORK_OVERLAP` warning for networks that a link connects.
- **Availability:** links are managed (`redundancy.managed`) and not part of the components an intent depends on, so they are never a single point of failure. Region failures of the networks they connect already cover their ends.
- **Packs:** `aws` 0.18.0 adds `aws.vpc-peering` (two VPCs, the requester first) and `aws.transit-gateway` (attached VPCs, one Terraform attachment each), and route tables export routes through them. `azure` 0.7.0 adds `azure.vnet-peering` (`implicit`, two Terraform resources, one per direction); network security groups' base rules now use `connected`, so peered virtual networks can talk by default, as in Azure. Both packs need vocabulary 15.
- **Terraform mapping:** two small additions to the mapping format: `at` picks one id of a reference list (the second network of a peering), and `orReference` refers to a component's resource attribute when a property names a component (a route to another VPC's `cidr_block`).
- **Not done:** as designed, transit gateway route tables, Virtual WAN, gateway transit and VPNs (Q44), PrivateLink (Q45), security group references across regions, name resolution across a peering and peering limits. A transit gateway as the default route for central internet egress is not modeled either: a link carries traffic only between its networks.
- **Demo:** two VPCs share a database in a third one through peering; the route back is missing at first, and the development VPC cannot reach the app because peering is not transitive.

### Implementation notes (Iteration 29)

- **Every chain through `via`** (Q51, #87): with `viaEvery: true`, `reachable` also searches for a chain that reaches the target before it has passed all the `via` selectors, in order. A passing one fails the requirement, whether or not a chain through `via` exists; one through undecidable intents makes a passing requirement `undecidable`. `authenticated` already checked every chain the same way. `viaEvery` without `via` is a task error.
- **Off the internet** (Q51, #88): the access analysis now says, for each intent whose connectivity does not fail, whether its traffic is `private` or goes through the `internet` (`network` on the intent's verdict). `reachable` with `private: true` only uses intents whose traffic is private. A gateway endpoint for S3 passes; a NAT gateway, a public endpoint and a function outside the VPC do not.
- **Why a fact and not evidence codes:** the requirement could have read the connectivity evidence (`PRIVATE_SERVICE_ROUTE`, `NAT_ROUTE`), but evidence explains and is not meant to be parsed. The network engine marks the steps of a path instead, and consumers get the same fact.
- **Between components outside every network:** a function that is not attached to a VPC reaches S3 and SQS through their public endpoints, so its traffic counts as `internet`, as ArchitectMate's C6 intends. API Gateway calling a function counts as `internet` too; a component that has no endpoint and is reached through a forwarder counts as `private`.
- **Families and several ends:** traffic may take any family or end that works, so one through the internet makes the intent `internet`.
- **Not done:** a `private` option on `not-reachable` or `authenticated`, and private endpoints (Iteration 32, Q45), which will add private routes to more services.
- **Demo:** an orders API whose task requires that orders reach the table only through the queue, and a report writer in a private subnet that must reach S3 without the internet.

### Proposals for Iterations 27–40 (Q41–Q54, Approved)

The owner asked for a proposal for the next ten iterations after Iteration 26 and approved recording it; Iterations 27 to 30 were approved one by one. Iteration 29 was added later for two of ArchitectMate's issues, which moved the others one number down. After Iteration 30 the owner approved Iteration 31 with the recommended decisions, and then "the next ten proposed iterations": Iterations 32 to 37 below and the three alternatives, recorded as Iterations 38 to 40 (Q52–Q54). Each one follows its recommended options; a decision that would change existing results is recorded in its implementation notes. None of them adds scoring, cost, capacity, runtime simulation, policy documents, Terraform import or AI.

- **Iteration 27, per-component results (Q41, done):** requirements that select components (`redundant`, `encrypted`, `recoverable`, `configured`, `failover`) also return, as data, each matching component's verdict and evidence. Consumers can then credit a partly met requirement themselves; the library still does not score. Library only.
- **Iteration 28, alternatives in tasks (Q42, done):** a requirement group that passes when any of its requirements passes, fails when all fail, and is `undecidable` otherwise, so that a task can accept different approaches ("Multi-AZ RDS or DynamoDB"). Library only.
- **Iteration 29, path constraints (Q51, done):** added after ArchitectMate's #87 and #88, and moved before the network iterations because two of its challenges wait for it. `reachable` gets two options: `viaEvery: true` fails when a chain that reaches the target bypasses the `via` components (#87), and `private: true` fails when a hop of the chain goes through the internet (#88). Library only.
- **Iteration 30, peering and transit (Q43, done):** VPC peering, Transit Gateway and Azure virtual network peering: routes to other networks, links that connect networks, peering that is not transitive, and, at the detailed level, overlapping address spaces. Engine and packs. The design is in "Design for Iteration 30".
- **Iteration 31, hybrid connectivity (Q44, done):** site-to-site VPN, Direct Connect and ExpressRoute, with the on-premises firewall as the VPN end and networks that span sites, so that on-premises and cloud components can reach each other. Builds on Q43. The design is in "Design for Iteration 31".
- **Iteration 32, private endpoints (Q45, done):** AWS interface endpoints (PrivateLink), Azure private endpoints, and services whose public network access is off; for example, a Lambda function in a VPC that reaches SQS without a NAT gateway.
- **Iteration 33, Azure data and messaging (Q46, done):** Service Bus, Event Hubs, Event Grid, Azure SQL Database, Azure Cache for Redis, Azure Files and Key Vault keys and secrets, with the existing traits. Pack only, as far as known; in the end it also needed `encryption.keyUsedBy` (see the Iteration 33 notes).
- **Iteration 34, Azure identity, routing and containers (Q47, done):** Entra ID, route tables (UDR), Azure Firewall, Azure Load Balancer, AKS or Container Apps and the Backup vault.
- **Iteration 35, Google Cloud pack (Q48, done after Q55 and Q56):** Cloud Run, Cloud Functions, Firestore, Cloud Storage, Pub/Sub, Cloud SQL, VPC networks and firewall rules, Cloud NAT, Cloud Load Balancing and Cloud DNS. A global network with regional subnets and firewall rules that apply by target tags test the provider neutrality of the traits; whether they fit without a new trait is to be checked first.
- **Iteration 36, more controls (Q49, done):** web application firewalls in front of public entry points, dead-letter queues and key rotation, in packs only.
- **Iteration 37, API review before 1.0 (Q50, done):** names of the public API, stability rules for pack, vocabulary and schema versions, a migration guide and a check with large models. Releasing 1.0 stays a separate decision.
- **Iteration 38, unconnected components (Q52, done):** findings for components that no intent reaches or uses and that no entry point reaches, so that a forgotten component shows up. Library only.
- **Iteration 39, a fuller Terraform export (Q53, done):** nested blocks and resources that are notes today, where the model holds the values.
- **Iteration 40, more on-premises types (Q54, done):** a message broker and a directory service for the `onprem` pack.

### Design for Iteration 31 (Q44, Decided)

Today a site's network (the `onprem` pack) and a cloud network reach each other only through the internet. A private database in the data center is therefore unreachable from a VPC, and two sites cannot be connected at all. This design connects them with the network links of Iteration 30, as a site-to-site VPN, AWS Direct Connect, Azure ExpressRoute or a WAN line between sites does. The owner approved it with the recommended option (A) of each decision.

**Model** (trait vocabulary 16)

- **Links attached to a hub:** a new `network-link` parameter, `hub`: the link this link attaches to. Examples are a VPN connection that ends on a virtual private gateway, on a transit gateway or on an Azure virtual network gateway.
  - A hub and the links attached to it act as one link: all their networks reach each other. This matches a transit gateway, and AWS VPN CloudHub for several sites on one virtual private gateway.
  - Each network routes through the link that names it. A VPC's route table names the virtual private gateway; the site's router names the VPN connection, or the device it ends on (below).
  - A hub may name only one network of its own, since the attached links bring the others. Model validity counts the attached links' networks.
- **The cloud end:** a link that is placed in a zone and has no `networks` belongs to that zone's network, as a gateway without `connects` does. This covers an Azure virtual network gateway, which is placed in the virtual network's GatewaySubnet. `networks` may also be a single reference, such as the one VPC of a virtual private gateway.
- **The site end:** a new parameter, `ends`: the devices the link ends on, such as the on-premises firewall that is the customer gateway.
  - Their `self` traffic filters apply to the traffic over the link, as they do for a gateway the traffic passes. Traffic that enters the device's network is inbound, and traffic that leaves it is outbound.
  - An end must be placed in, or connect, one of the link's networks; otherwise `NETWORK_REFERENCE_INVALID`.
- **Learned routes:** `implicit` becomes bindable, so a connection with dynamic routing (BGP) can learn its routes. The hub and the attached link each decide for their own networks.
  - A VPC needs a route through its virtual private gateway, or route propagation.
  - Azure adds the routes to a virtual network itself.
  - The site learns its routes when the connection uses BGP. Otherwise it needs a route (decision 3).
- **Route propagation:** a new `router` parameter, `propagates`: the links whose routes the router learns, as an AWS route table that propagates the routes of a virtual private gateway.
- **Over the internet:** a new parameter, `overInternet` (bindable boolean, default `false`): the link's traffic crosses the internet in an encrypted tunnel, as a VPN's does (decision 2).

**Reachability**

- The rules of Iteration 30 stay:
  - routes both ways, unless they are learned;
  - private and public endpoints;
  - the filters on both sides;
  - no transit between links, except within a hub.
- AWS does not route from one connection of a VPC to another, so a peered VPC cannot use another VPC's VPN. Such a case fails with `LINK_NOT_TRANSITIVE`.
- **Over the internet:** traffic over a link with `overInternet` has `network: "internet"` and the evidence `LINK_OVER_INTERNET`, so `private: true` fails with `PATH_THROUGH_INTERNET`.
  - With Direct Connect and a VPN as its backup, the intent's `network` is `internet`, because traffic may take either way, as in Iteration 29.
  - A plain internet path to a private endpoint is impossible, so `reachable` alone is met only by a VPN or a private line.
- **`connected`:** this peer also covers networks connected through a hub, as Azure's VirtualNetwork service tag covers the on-premises ranges behind a virtual network gateway.
- **Azure gateway transit:** a new parameter, `transit` (bindable boolean), lets the other networks of a peering use the hub links of its first network. This is the hub-and-spoke case: a spoke virtual network reaches the data center through the hub's VPN or ExpressRoute gateway (decision 5).
- **Detailed level:** linked networks must not overlap. This error from Iteration 30 now covers sites too.

**Availability** (decision 4)

- A link, with its ends, becomes a dependency of the intents that go over it. Some links run in one failure domain:
  - a Direct Connect connection at one location;
  - an ExpressRoute circuit at one peering location;
  - a WAN line without a second circuit;
  - an end device at one site.

  Such a link becomes an `AVAILABILITY_SINGLE_POINT`.
- **Several working links between the same networks back each other up.** None of them is a single point alone.
  - A device that all of them end on is still a dependency.
  - Links that each run in one failure domain, all the same one, get a new warning, `AVAILABILITY_LINKS_SHARE_DOMAIN`. An example is two Direct Connect connections at one location.
- **Managed links never become single points.** These are peerings, transit gateways, virtual private gateways, the provider side of VPN tunnels and virtual network gateways. Results of Iteration 30 models do not change.

**Packs**

- **`aws` 0.19.0:**
  - **`aws.vpn-gateway`** (virtual private gateway):
    - one VPC, as in AWS; a hub; managed;
    - routes are needed, or propagation;
    - Terraform `aws_vpn_gateway`.
  - **`aws.vpn-connection`** (site-to-site VPN connection with its customer gateway):
    - `gateway`: a virtual private gateway or a transit gateway;
    - `site`: the on-premises network;
    - `device`: the firewall or router it ends on;
    - `customerGatewayAddress`, `bgpAsn`, and `dynamicRouting` (default `true`, as in the AWS API).
    - It crosses the internet, and its two tunnels are managed on the AWS side.
    - Terraform: `aws_customer_gateway` and `aws_vpn_connection`.
  - **`aws.direct-connect`** (a dedicated connection with a private virtual interface):
    - `gateway`: a virtual private gateway;
    - `site`, `device`, `bandwidth`;
    - `location`: the Direct Connect location, its failure domain.
    - Routing is always dynamic.
    - Terraform: `aws_dx_connection` and `aws_dx_private_virtual_interface`.
    - A transit gateway needs a Direct Connect gateway and a transit virtual interface; the export writes them as a note.
  - **Route tables:**
    - `propagatingGateways` (Terraform `propagating_vgws`);
    - routes through a virtual private gateway (`gateway_id`);
    - a route that names a site exports the site's address space.
- **`azure` 0.8.0:**
  - **`azure.virtual-network-gateway`:**
    - `gatewayType`: `Vpn` or `ExpressRoute`; `sku`;
    - placed in the GatewaySubnet; a hub; managed; Azure adds the routes;
    - Terraform: `azurerm_virtual_network_gateway`, with an `azurerm_public_ip` for a VPN gateway.
  - **`azure.vpn-connection`** (with its local network gateway):
    - `gateway`, `site`, `device`, `deviceAddress`;
    - `bgp` (default `false`, as in Azure, so the site needs a route to the virtual network).
    - It crosses the internet.
    - Terraform: `azurerm_local_network_gateway` and `azurerm_virtual_network_gateway_connection`. The shared key is a Terraform input variable, never a property.
  - **`azure.expressroute-circuit`** (with its connection):
    - `gateway`, `site`, `device`, `serviceProvider`, `bandwidth`;
    - `peeringLocation`: its failure domain.
    - Routing is always dynamic.
    - Terraform: `azurerm_express_route_circuit` and `azurerm_virtual_network_gateway_connection`. The private peering's addresses are a note.
  - **`azure.vnet-peering`:**
    - `gatewayTransit`: the first virtual network shares its gateway with the second;
    - Terraform: `allow_gateway_transit` on the first peering and `use_remote_gateways` on the other.
- **`onprem` 0.4.0:**
  - **`onprem.wan-link`** (a leased line, MPLS or SD-WAN connection between sites):
    - `networks`, `devices`;
    - `dynamicRouting` (default `true`);
    - `redundantCircuit` (default `false`, so a single line is a single point of failure).
  - A firewall can be the end of a VPN, and its rules apply to the traffic that comes through it.

**Requirements:** `reachable`, `not-reachable`, `redundant` and `uses` work unchanged. For example, a task can ask:
- that the application reaches the on-premises database (`reachable`);
- that it does so without the internet (`private: true`, which a VPN does not meet);
- that the connection to the data center has no single point of failure.

**Demo:**
- A VPC with an application and a data center with a database, connected by a VPN that ends on the data center's firewall.
- At first the VPC's route table has no route to the data center, and the firewall has no rule for the VPC.
- Adding a Direct Connect connection shows the single location, and keeping the VPN as backup removes the warning.

**Not proposed:**
- Direct Connect gateways and transit virtual interfaces, beyond the note;
- public virtual interfaces and Microsoft peering;
- Azure Virtual WAN;
- point-to-site and client VPNs;
- which of several links BGP prefers (AS paths, route priorities);
- tunnel options, bandwidth and latency, MACsec;
- device configuration beyond routes and filters;
- transit gateway route tables;
- Azure route tables (Q47);
- Terraform for on-premises devices.

**Decisions (option A approved by the owner):**

1. **Hub and connection.**
   - **A (recommended):** two components, as in the providers. A gateway sits on the cloud network (virtual private gateway, transit gateway or Azure virtual network gateway), and connections to sites attach to it (`hub`). Route tables name the gateway, several connections share it, and the Terraform export matches.
   - **B:** one component per connection, naming the cloud network and the site. There are fewer components, but two connections to one VPC would export two virtual private gateways, which AWS does not allow, and a VPN to a transit gateway could not be expressed.
2. **VPN and the internet.**
   - **A (recommended):** a VPN's traffic counts as going through the internet, as AWS and Azure describe it. `private: true` then asks for Direct Connect or ExpressRoute.
   - **B:** a VPN counts as private. `private: true` then cannot tell it from a private line.
   - **C:** a third `network` value for tunnels. This is more precise, but it changes a field released in 0.29.0.
3. **Routes on the site.**
   - **A (recommended):** with static routing, the site needs a route to the cloud network, through the connection or its device. With BGP, it learns the route.
   - **B:** the site never needs a route, because the device's configuration is not modeled. This is simpler, but it can pass a static VPN whose site side is not set up.
4. **Availability of links.**
   - **A (recommended):** links and their ends become dependencies, as described above. A single Direct Connect location or a single firewall at the site is reported.
   - **B:** links stay outside the availability analysis, as in Iteration 30.
5. **Azure gateway transit.**
   - **A (recommended):** included now, since Iteration 30 left it to this iteration and hub-and-spoke is the usual Azure design.
   - **B:** later.
6. **Networks that span sites.**
   - **A (recommended):** `onprem.wan-link` connects the networks of two sites, so each site keeps its own network and region.
   - **B:** one network with VLANs at several sites, which would need a region per VLAN and cannot show a single line between sites.

### Design for Iteration 30 (Q43, Decided)

Today traffic between two networks only goes through the internet: a private endpoint in another network is unreachable (`ENDPOINT_PRIVATE`), and a route's destination is `internet`, an address range or a provider service. The owner asked for a detailed design before work starts and approved it with the recommended decisions. It lets networks be connected privately, as with VPC peering, a transit gateway or Azure virtual network peering.

**Model**

- **A new trait, `network-link`** (trait vocabulary 15): a component that connects networks privately.
  - `networks`: binding to the networks it connects. A zone placed in another stands for its network. Any two of the networks can exchange traffic over the link.
  - `implicit` (default `false`): the networks use the link without routes, as Azure adds system routes for a peering. Otherwise each side needs a route.
  - The link is not placed in a zone. The provider runs it, so packs declare `redundancy.managed`.
  - Why not `gateway`: a gateway is a way out of a network, to the internet or to provider services, with a direction, address translation and services. A link has none of these, and one trait with two meanings would make both harder to read. The site-to-site connections of Q44 can use the same trait.
- **Routes to other networks:** at the logical level, a route's destination may name a network, or a zone in it: `{ "destination": "shared-vpc", "gateway": "peering" }`. At the detailed level, an address range also selects the route when it contains the target zone's address space, as in a real route table. A range that covers only part of it is `undecidable`.

**Reachability**

- **Routes both ways.** Traffic between two networks that a link connects needs a route from the source's zone to the target's network through the link, and a route back from the target's zone to the source's network, because the replies need it. A route on one side only is a common mistake, and the evidence says which side lacks it. An `implicit` link needs neither. The traffic filters on both sides apply, as today.
- **Not transitive.** A link carries traffic only between the networks it names. A to C through B over two peerings fails, and the evidence names B, as in AWS and Azure. A transit gateway connects all its networks with each other, because it is one link.
- **Endpoints.** A private endpoint in a linked network becomes reachable. A public endpoint may be reached over the link or over the internet, and either path is enough.
- **Filter peers.** The rule peer `internet` keeps meaning anything outside the protected side's network, so it also covers linked networks, as `0.0.0.0/0` does in AWS. A new peer, `connected`, means the network and the networks linked to it, like Azure's VirtualNetwork service tag. The base rules of Azure network security groups move from `network` to `connected`, so peered virtual networks can talk by default, as in Azure. Without links the two peers mean the same, so existing results do not change.
- **Detailed level.** Networks that a link connects must not overlap. This is an error, because AWS and Azure refuse such a peering. Other overlapping networks stay a warning (`NETWORK_OVERLAP`).
- **Model validity.** A link must name at least two different networks.
- **Availability.** A link is managed, so it is not a single point of failure.

**Packs**

- `aws`:
  - `aws.vpc-peering`: two VPCs; routes are needed.
  - `aws.transit-gateway`: any number of VPCs; routes are needed.
  - Terraform: `aws_vpc_peering_connection`, and `aws_ec2_transit_gateway` with one `aws_ec2_transit_gateway_vpc_attachment` per VPC. The attachment's subnets are a note. A route to a linked network gets that network's CIDR block.
- `azure`:
  - `azure.vnet-peering`: two virtual networks; `implicit`.
  - Terraform: two `azurerm_virtual_network_peering` resources, one per direction.
- `onprem`: unchanged until Q44.

**Requirements:** `reachable`, `not-reachable` and `authenticated` work unchanged. A task can ask that the application reaches a database in a shared-services network, or that a development network cannot reach production.

**Demo:** an application VPC peered with a shared-services VPC that holds the database, with the route back missing. A third VPC is peered only with the shared one, to show that peering is not transitive.

**Not proposed:**
- transit gateway route tables, which could keep some attachments apart (all attachments reach each other);
- Azure Virtual WAN;
- gateway transit and VPNs (Q44);
- PrivateLink (Q45);
- security group references across regions;
- name resolution across a peering;
- peering limits and costs.

**Decisions (approved by the owner):**
1. A new `network-link` trait, not more parameters on `gateway`.
2. Routes are needed on both sides, not only on the source's side.
3. `internet` keeps covering everything outside the network, and a new peer `connected` is added. Widening `network` to linked networks was rejected: it would also open AWS network ACL rules that name it to peered traffic, which AWS does not do.

## 11. Out of scope for the first version
## 11. Out of scope for the first version

- Scoring, weighting and complexity metrics (consumers build these; see [§7](#7-requirements-metadata-and-facts))
- Terraform import (an export exists since Iteration 12)
- Policy documents (IAM, RBAC), cost estimation and runtime simulation
- AI of any kind
- ArchitectMate itself (separate repository)

## 12. Open questions

| ID | Question | Status | Where |
|---|---|---|---|
| Q1 | First pack scope: minimal AWS serverless (API Gateway, Lambda, DynamoDB, S3); network types next. | Decided (initial) | [roadmap.md](roadmap.md) |
| Q2 | Analyses in the first version: model validity, connection validity and logical access; the detailed level comes later. | Decided (initial) | §6 |
| Q3 | Policy for unspecified settings: `strict` / `pack-defaults`. | Decided (initial) | §5 |
| Q4 | How requirements select components: provided ids, types, categories or traits. | Decided (initial) | §7 |
| Q5 | Requirement checks stay in the library, without any scoring. | Decided (initial) | §7 |
| Q6 | npm name `solution-validator`; license AGPL-3.0. | Decided | §10 |
| Q7 | Tooling choices. | Decided (initial) | §10 |
| Q8 | Demo sandbox scope, scenario format, tech and timing. | Decided (initial) | §9 |
| Q9 | Iteration plan. | Decided (initial) | [roadmap.md](roadmap.md) |
| Q10 | Trait vocabulary, type definition and pack format. | Decided (initial) | [component-model.md](component-model.md) |
| Q11 | Pack distribution: official packs ship inside the `solution-validator` package as subpath exports (`solution-validator/packs/aws`); custom packs are any JSON the consumer loads. Split them into separate npm packages only if their release cycles diverge. | Decided (initial) | [component-model.md §3](component-model.md#3-packs) |
| Q12 | Shape of the metadata and facts query. | Decided (initial) | §7 |
| Q13 | Build tool: tsup's README says it is no longer actively maintained and recommends tsdown. Keep tsup 9 (with TypeScript 6) for now; switch to tsdown when the build needs more than tsup offers, or before TypeScript 6 stops being supported. | Decided | §10 |
| Q14 | SPDX license identifier in `package.json`: `AGPL-3.0-only`, as implemented (not `AGPL-3.0-or-later`). | Decided | §10 |
| Q15 | How traffic filters and routers are attached: the filter or router lists what it applies to (`traffic-filter.targets`, `router.zones`), keeping all network wiring in the network traits; this matches how AWS associates network ACLs and route tables. | Decided | [formats.md](formats.md#trait-parameters) |
| Q16 | Filter rule vocabulary: `direction`, `peer` (`any`, `internet` or the id of a component, zone or filter), optional `ports` and `effect`; rules in order, first match decides, then the default policy; stateless filters also check the return traffic. | Decided | [formats.md](formats.md#trait-parameters) |
| Q17 | Groups and multiple placements: an intent through a group or a component in several zones passes only if every member or placement passes. | Decided | [formats.md](formats.md#access-checks-logical-level) |
| Q18 | Address family for the detailed level: IPv4 first; IPv6 followed in Iteration 11. | Superseded by Q25 | §6 |
| Q19 | Return traffic through stateless filters at the detailed level uses the ephemeral ports 1024–65535; a rule must cover the whole range. | Decided | [formats.md](formats.md#detailed-level) |
| Q20 | Matching address ranges when an address is unknown (parties outside every zone, or a range that covers part of a zone): `undecidable`, never a guess; route choice for internet traffic is `undecidable` when a more specific public route leads elsewhere. | Decided | [formats.md](formats.md#detailed-level) |
| Q21 | Private access to provider services (VPC endpoints): a gateway lists the services it reaches (`gateway.services`), and a route whose destination is such a service sends that traffic through it, without the internet. | Decided | [formats.md](formats.md#trait-parameters) |
| Q22 | Availability: zones name their failure domain (`zone.failureDomain`); types say whether the provider makes them redundant (`redundancy.managed`) or run one instance whatever their placement (`redundancy.spread: false`). A component is redundant in two or more failure domains; findings are warnings, and the library does not score them. | Decided | [formats.md](formats.md#availability) |
| Q23 | Azure networking with generic parameters: zones with direct internet access for public endpoints, implicit gateways associated with zones, base rules of traffic filter types with a `network` peer, and failure domains and zone redundancy as component settings. | Decided | [formats.md](formats.md#trait-parameters) |
| Q24 | On-premises infrastructure on the existing traits: the firewall is an implicit gateway with its own filter for traffic through it and for the VLANs it protects (inbound denied, outbound allowed by default); published servers have public endpoints; racks, rooms and sites are failure domains listed per component. | Decided | Iteration 10 notes above |
| Q25 | IPv6: optional per zone (`zone.ipv6AddressSpace`), every zone keeps IPv4; each address family both ends have is checked on its own and one working family is enough; ranges, default routes (`::/0`) and gateways (`families`) apply to their own family; the logical level stays IPv4. | Decided | [formats.md](formats.md#detailed-level) |
| Q26 | Terraform export: pack-level declarative mappings (values, properties, references, blocks, extra resources, variables), output as HCL and Terraform JSON; never guess, so unknown arguments become variables or notes and inexpressible items are reported. | Decided | [formats.md](formats.md#terraform-export) |
| Q27 | Role tags: tasks declare roles, solvers tag components with `roles`, selectors match `role`; a role nobody has makes `not-reachable` undecidable and is reported. | Decided | [formats.md](formats.md#task) |
| Q28 | A `reachable` port when the last intent states none: use the target's only port; with several, `undecidable`. | Decided | [formats.md](formats.md#task) |
| Q29 | API Gateway AWS service integrations: DynamoDB and S3 accept `read` and `write` from API Gateway; the route stands for the execution role. | Decided | Iteration 15 notes above |
| Q30 | Forbidding components: `uses` with `max` (and `min` defaulting to 0 then). | Decided | [formats.md](formats.md#task) |
| Q31 | Paths through components: `reachable` with `via`, an ordered list of selectors for intermediate components; a bypassing chain fails with its own evidence. | Decided | [formats.md](formats.md#task) |
| Q32 | Messaging and streams: core actions `send` and `receive`; actions may flow in reverse (`flow: "reverse"`), and requirement chains follow the data while intents keep the connection's direction; queues and streams are access-controlled endpoints, topics and event buses forwarders whose subscriptions or rules deliver. | Decided | Iteration 18 notes |
| Q33 | Encryption at rest: trait `encryption` (`atRest`, optional customer-managed `key`); data encrypted with a customer-managed key also needs a grant on the key for the same action; a forwarder's route covers it, public access cannot use it; requirement `encrypted` with optional `customerManagedKey`. | Decided | Iteration 19 notes |
| Q34 | Authenticated callers: `endpoint.authentication` names an `authenticator`; such endpoints are not exposure; requirement `authenticated`: reachable, and every chain passes an endpoint that requires a sign-in. Accounts are not modeled. | Decided | Iteration 20 notes |
| Q35 | Regions: a second failure-domain level (`zone.region`, `redundancy.region`, `global`); copies in other regions (`replicas`, `replicaOf`, `replicaRegions`), both ways; `regional` facts; `redundant` with `level: "region"` and `together`. Recovery objectives are not computed. | Decided | Iteration 21 notes |
| Q36 | DNS routing: a record is a `forwarder` with health-checked routes (`healthCheckField`) and failover order (`ordered`); the `failover` requirement checks that a target is left after the loss of a target, zone or region. TTLs and failover time are not modeled. | Decided | Iteration 22 notes |
| Q37 | Backups: the `backup` trait (own backups or a plan's `covers`; point-in-time recovery, retention, copy regions) and the `recoverable` requirement; no RPO or RTO. | Decided | Iteration 23 notes |
| Q38 | Network defaults: a zone's default filter for members without one (`zone.defaultFilter`, the `members` peer), as the AWS default security group; gateways that do not translate private addresses (`gateway.translates`), as the AWS internet gateway; `not-reachable` checks each port and takes an optional `port`. | Decided | Iteration 24 notes |
| Q39 | Azure DNS routing: Traffic Manager, Front Door and Azure DNS records in the azure pack; `forwarder.healthChecks` for forwarders that check every target, also set on the Application Load Balancer and Application Gateway. | Decided | Iteration 25 notes |
| Q40 | Configuration settings of #36 (encryption in transit, versioning, access logging, deletion protection): named controls in the `core` pack, a `controls` trait and a `configured` requirement (option A, chosen), or one trait parameter per setting (option B). | Decided | Iteration 26 notes |
| Q41 | Per-component results for requirements that select components, as data for consumers that credit partly met requirements: `items` with each match's verdict and evidence. | Decided | Iteration 27 notes |
| Q42 | Alternatives in tasks: the `any-of` requirement, which passes when any alternative passes, fails when all fail and is undecidable otherwise; no nesting. | Decided | Iteration 28 notes |
| Q43 | Network peering and transit gateways: a `network-link` trait, routes to other networks on both sides, non-transitive links, a `connected` filter peer, overlapping linked networks. | Decided (Iteration 30, done) | Design for Iteration 30, Implementation notes (Iteration 30) |
| Q44 | Hybrid connectivity: site-to-site VPN, Direct Connect, ExpressRoute, networks that span sites. | Decided (Iteration 31, done) | Design for Iteration 31, Implementation notes (Iteration 31) |
| Q45 | Private endpoints (PrivateLink, Azure private endpoints) and services without public network access. | Decided (Iteration 32, done) | Proposals for Iterations 27–37 |
| Q46 | Azure data and messaging types (Service Bus, Event Hubs, Event Grid, Azure SQL, Redis, Files, Key Vault). | Decided (Iteration 33, done) | Proposals for Iterations 27–37 |
| Q47 | Azure identity, routing and container types (Entra ID, UDR, Azure Firewall, Load Balancer, AKS, Backup vault). | Decided (Iteration 34, done) | Proposals for Iterations 27–37 |
| Q48 | A Google Cloud pack, and whether its networks and firewall rules fit the existing traits. | Decided (Iteration 35, done) | Proposals for Iterations 27–37 |
| Q49 | More controls in packs: web application firewalls, dead-letter queues, key rotation. | Decided (Iteration 36, done) | Proposals for Iterations 27–37 |
| Q50 | API review before 1.0: names, version stability rules, migration guide, large models. | Decided (Iteration 37, done) | Proposals for Iterations 27–37 |
| Q51 | Path constraints in `reachable`: every chain through `via` (`viaEvery`, #87) and no hop through the internet (`private`, #88). | Decided (Iteration 29) | Proposals for Iterations 27–37 |
| Q52 | Findings for components that nothing reaches or uses. | Decided (Iteration 38, done) | Proposals for Iterations 27–40 |
| Q53 | A fuller Terraform export: nested blocks and resources that are notes today. | Decided (Iteration 39, done) | Proposals for Iterations 27–40 |
| Q54 | More on-premises types: a message broker and a directory service. | Decided (Iteration 40, done) | Proposals for Iterations 27–40 |
| Q55 | Several traffic filters of one type on one component: evaluated together, with a priority (AWS security groups, Google Cloud firewall rules). | Decided: option A (Iteration 41, done) | Proposal after the check for Iteration 35 |
| Q56 | Private Google Access: a zone whose components reach provider services without a way out. | Decided: option A (Iteration 41, done) | Proposal after the check for Iteration 35 |
| Q57 | Messages that reach each of several receivers (#99): queues with competing consumers. | Decided: the recommendation (Iteration 42, done) | Proposal for #99 |
| Q58 | Three public names that do not follow the pattern (`ParseResult`, `ComponentType`, `TerraformBlock`). | Decided: option A (Iteration 41, done) | Proposal for names before 1.0 |
| Q59 | Official packs as 1.0.0 with the library's 1.0, so that caret ranges of custom packs keep working. | Decided: option A | Proposal for official pack versions at 1.0 |
| Q60 | Firewall rules for every instance of a network: a component filter whose targets name a zone. | Decided: option A (Iteration 43, done) | Proposals after the Google Cloud pack |
| Q61 | Provider endpoints that private service access does not reach, such as a Cloud SQL public IP address. | Decided: option A (Iteration 43, done) | Proposals after the Google Cloud pack |
| Q62 | Keys for data that controls no actions, such as an RDS database (#124). | Decided: option A (Iteration 44, done) | Proposals for ArchitectMate's issues #124 and #130–#135 |
| Q63 | The size of a group in the availability analysis (#130). | Decided: option A (Iteration 44, done) | Proposals for ArchitectMate's issues #124 and #130–#135 |
| Q64 | One-way replication to the components `replicas` names (#131). | Decided: option A (Iteration 44, done) | Proposals for ArchitectMate's issues #124 and #130–#135 |
| Q65 | Allowed targets of a component reference, such as a DNS record's targets (#133). | Decided: option A (Iteration 45, done) | Proposals for ArchitectMate's issues #124 and #130–#135 |
| Q66 | `reachable` chains that survive the loss of a failure domain or region (#134). | Decided: option A (Iteration 46, done) | Proposals for ArchitectMate's issues #124 and #130–#135 |
| Q67 | Managed services that clients reach through their placement, such as EFS mount targets (#142). | Decided: option A (Iteration 47, done) | Proposals for Iterations 47–56 |
| Q68 | A `least-privilege` requirement: grants no broader than the intents need. | Decided: option A (Iteration 48, done) | Proposals for Iterations 47–56 |
| Q69 | Encryption in transit along a chain: encrypted ports and `reachable` with `encryptedInTransit`. | Decided: option A (Iteration 49, done) | Proposals for Iterations 47–56 |
| Q70 | `missing` on requirement results: the unset properties that made them undecidable. | Decided: option A (Iteration 50, done) | Proposals for Iterations 47–56 |
| Q71 | Google Cloud keys and secrets, and customer-managed keys for its stores. | Decided: option A (Iteration 51, done) | Proposals for Iterations 47–56 |
| Q72 | Google Cloud peering, Cloud Router, HA VPN and Cloud Interconnect. | Decided: option A (Iteration 52) | Proposals for Iterations 47–56 |
| Q73 | Google Cloud GKE, Memorystore and Private Service Connect. | Decided: option A (Iteration 53) | Proposals for Iterations 47–56 |
| Q74 | AWS Global Accelerator and Aurora. | Decided: option A (Iteration 54) | Proposals for Iterations 47–56 |
| Q75 | Azure App Service web apps and Container Apps. | Decided: option A (Iteration 55) | Proposals for Iterations 47–56 |
| Q76 | On-premises file servers, storage arrays and backup servers. | Decided: option A (Iteration 56) | Proposals for Iterations 47–56 |
