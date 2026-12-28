# Roadmap

> **Status:** Approved (initial) · 2026-11-10 · **Current iteration: 52** (Iterations 0–51 are done; 52–56 are approved; releasing 1.0 is a separate decision)
>
> Iterations 0–4 are approved. Only the current iteration is a commitment. The scope of later iterations may still change and is confirmed before each one starts. Open questions (Q1, Q2, …) are listed in [design.md](design.md#12-open-questions).

## Principles

- An iteration starts only after its scope is approved and the open questions it depends on are decided.
- Every iteration ends with:
  - code with tests, including golden-file tests;
  - updated documentation, including the list of finding codes;
  - the new capability visible in the demo sandbox;
  - green CI and a release through release-please.
- Releases stay at `0.x` (one minor version per iteration) until the public API is declared stable. `1.0.0` is a separate decision, most likely after ArchitectMate has integrated the library.
- Anything not listed in an approved iteration is out of scope for that iteration.
- The engine stays provider-neutral throughout. Provider knowledge goes into packs, never into engine code.

## Direction

The engine is generic: component types are JSON configuration in loadable packs, composed from a fixed set of traits (see [component-model.md](component-model.md)).

Following the product owner's suggestion, the first pack describes a minimal AWS serverless application: API Gateway, Lambda, DynamoDB and S3, plus `core.internet` from the core pack. The first traits implemented are the ones this pack needs: `endpoint`, `forwarder`, `principal` and `access-controlled`.

Why serverless first:

- It needs the fewest traits.
- The canvas needs no nested containers.
- It still shows the vision's core point. A connection does not prove access: an API route, a function permission or a bucket's public access setting decides it.

Trade-off: the vision's own example (network placement, Security Group and ACL roles) and the network concerns the product owner named (firewalls, scaling groups) need the network traits. They are the first candidate after the first version (Iteration 5).

| # | Iteration | Version | Depends on | Status |
|---|---|---|---|---|
| 0 | Foundations | — | — | Done |
| 1 | Core model, pack format, serverless pack | 0.1.0 | Q10, Q11 | Done |
| 2 | Connection validity | 0.2.0 | — | Done |
| 3 | Logical access analysis | 0.3.0 | — | Done |
| 4 | Requirement checks and metadata query | 0.4.0 | Q4, Q5, Q12 | Done |
| 5 | Network traits | 0.5.0 | Q15, Q16, Q17 | Done |
| 6 | Detailed level (IPv4) | 0.6.0 | Q18, Q19, Q20 | Done |
| 7 | More AWS types | 0.7.0 | Q21 | Done |
| 8 | Availability analysis | 0.8.0 | Q22 | Done |
| 9 | Azure pack | 0.9.0 | Q23 | Done |
| 10 | On-premises pack | 0.10.0 | Q24 | Done |
| 11 | IPv6 for the detailed level | 0.11.0 | Q25 | Done |
| 12 | Terraform export | 0.12.0 | Q26 | Done |
| 13 | Role-tag selectors | 0.13.0 | Q27 | Done |
| 14 | Fixes from the first consumer | 0.14.0 | — | Done |
| 15 | Implied ports and API Gateway integrations | 0.15.0 | Q28, Q29 | Done |
| 16 | Forbidding components and paths through components | 0.16.0 | Q30, Q31 | Done |
| 17 | Caching, containers and file storage | 0.17.0 | — | Done |
| 18 | Messaging and streams | 0.18.0 | Q32 | Done |
| 19 | Encryption and secrets | 0.19.0 | Q33 | Done |
| 20 | Authenticated callers | 0.20.0 | Q34 | Done |
| 21 | Regions and replication | 0.21.0 | Q35 | Done |
| 22 | DNS routing and failover | 0.22.0 | Q36 | Done |
| 23 | Backups and point-in-time recovery | 0.23.0 | Q37 | Done |
| 24 | Network defaults | 0.24.0 (0.23.1) | Q38 | Done |
| 25 | Azure DNS routing | 0.25.0 (0.25.1) | Q39 | Done |
| 26 | Configuration controls | 0.26.0 (0.26.1) | Q40 | Done |
| 27 | Per-component requirement results | 0.27.0 | Q41 | Done |
| 28 | Alternatives in tasks | 0.28.0 | Q42 | Done |
| 29 | Path constraints | 0.29.0 | Q51 | Done |
| 30 | Network peering and transit | 0.30.0 | Q43 | Done |
| 31 | Hybrid connectivity | 0.31.0 (0.31.1) | Q44 | Done |
| 32 | Private endpoints | 0.32.0 | Q45 | Done |
| 33 | Azure data and messaging | 0.33.0 | Q46 | Done |
| 34 | Azure identity, routing and containers | 0.34.0 | Q47 | Done |
| 35 | Google Cloud pack | 0.42.0 | Q48, Q55, Q56 | Done |
| 36 | More controls | 0.35.0 | Q49 | Done |
| 37 | API review before 1.0 | 0.39.0 | Q50 | Done |
| 38 | Unconnected components | 0.36.0 | Q52 | Done |
| 39 | Fuller Terraform export | 0.38.0 | Q53 | Done |
| 40 | More on-premises types | 0.37.0 | Q54 | Done |
| 41 | Filters of one type together and private service access | 0.40.0 | Q55, Q56, Q58 | Done |
| 42 | Messages for every receiver | 0.41.0 | Q57 | Done |
| 43 | Filters for every component of a zone and private service access limits | 0.43.0 | Q60, Q61 | Done |
| 44 | Fixes for ArchitectMate's availability and key issues | 0.44.0 | Q62, Q63, Q64 | Done |
| 45 | Allowed targets of references | 0.45.0 | Q65 | Done |
| 46 | Chains that survive a failure | 0.46.0 | Q66 | Done |
| 47 | Managed services reached through their placement | 0.47.0 | Q67 | Done |
| 48 | Least privilege | 0.48.0 | Q68 | Done |
| 49 | Encryption in transit along a chain | 0.49.0 | Q69 | Done |
| 50 | What would decide an undecidable result | 0.50.0 | Q70 | Done |
| 51 | Google Cloud security | 0.51.0 | Q71 | Done |
| 52 | Google Cloud peering and hybrid connectivity | 0.52.0 | Q72 | Approved |
| 53 | Google Cloud containers, caching and private endpoints | 0.53.0 | Q73 | Approved |
| 54 | AWS global services | 0.54.0 | Q74 | Approved |
| 55 | Azure app hosting | 0.55.0 | Q75 | Approved |
| 56 | On-premises storage and backups | 0.56.0 | Q76 | Approved |

### Iteration 0 — Foundations

- **Library:**
  - TypeScript project, build, tests, lint/format;
  - CI on pull requests;
  - Conventional Commits check;
  - release-please, with npm publishing from the first functional release;
  - the `LICENSE` file (AGPL-3.0).
- **Demo:** Vite app scaffold in `demo/`, deployed to GitHub Pages by a workflow. Shows a placeholder page.
- **Docs:** vision, design, component model, roadmap and `CLAUDE.md` in the repository. The `README.md` gets its first version, and the Commands section of `CLAUDE.md` is filled in.
- **Done when:** CI is green on a pull request, the Pages URL serves the demo scaffold, and a release PR can be produced.

### Iteration 1 — Core model, pack format and serverless pack (0.1.0)

- **Library:**
  - solution model schema (`schemaVersion`, `packs`, components, placement, properties, intents, `meta`);
  - pack schema: type definitions with the parameter schemas of all traits, categories, actions and port names;
  - registry: loading packs, validating them, version checks, namespace conflicts;
  - `parseSolution` with structured validation errors;
  - finding codes and English message templates;
  - the `core` pack, and an `aws` pack with API Gateway, Lambda, DynamoDB and S3 (types and properties; behavior comes in Iteration 3);
  - the analysis framework (`analyze` with options) and a first `model-validity` analysis (schema, ids, references, unknown types).
- **Demo:**
  - palette generated from the loaded packs;
  - canvas with intents;
  - property panel;
  - JSON view, import and export;
  - findings panel.
- **Done when:** the example models in `test/fixtures` validate as expected, and an invalid model shows its findings in the demo.

### Iteration 2 — Connection validity (0.2.0)

- **Library:** `connection-validity` analysis, driven by the packs' `accepts` rules. It checks which intents make sense between which types and actions. For example, API Gateway → Lambda `invoke` is valid; S3 → DynamoDB `write` is not accepted.
- **Demo:** invalid arrows are marked, with the finding's message.

### Iteration 3 — Logical access analysis (0.3.0)

- **Library:** `access` analysis at the logical level. It implements the `endpoint`, `forwarder`, `principal` and `access-controlled` traits, so every intent is verified as `pass`, `fail` or `undecidable`. It also covers:
  - evidence per intent;
  - exposure facts ("what is directly accessible from the internet");
  - the `strict` and `pack-defaults` assumption policies.
- **Demo:** arrows colored by verdict, evidence shown on selection, and exposure badges.

### Iteration 4 — Requirement checks and metadata query (0.4.0)

- **Library:**
  - task schema with provided components and selectors;
  - requirement types `reachable`, `not-reachable` and `uses`, each with a verdict and evidence;
  - an overall verdict;
  - the `collect` query for metadata and structural facts;
  - no scoring.
- **Demo:** scenarios that include a task, with a requirement checklist, plus a table of the collected metadata and facts.
- After this iteration ArchitectMate can start integrating the library.

### Iteration 5 — Network traits (0.5.0)

Implements `zone`, `gateway`, `router`, `traffic-filter` and `group` at the logical level. Adds the AWS network types to the `aws` pack: VPC, subnet, internet gateway, NAT gateway, route table, security group, network ACL and Auto Scaling group, plus Lambda placed in a VPC. This covers the vision's simple-mode example. The scope below was approved after Iteration 4, with the open questions decided as Q15–Q17 in [design.md](design.md#12-open-questions).

**Scope (approved):**

- **Library:** behavior for the network traits at the logical level.
  - Zones: membership through `placement`, nested zones (subnet in VPC). A private endpoint becomes reachable from components in the same network.
  - Gateways and routers: internet access only through a route to an internet gateway; `outbound-only` gateways (NAT) allow outbound connections but not inbound ones.
  - Traffic filters: rules with symbolic sources and destinations (`internet`, a zone, a component or a filter) and ports, stateful versus stateless, attached to components, zones or themselves.
  - Groups: an intent to or from a group stands for its members.
  - The connectivity check and the exposure facts use all of the above; the detailed level (CIDR, route matching) stays out.
- **Packs:** `aws` gains VPC, subnet, internet gateway, NAT gateway, route table, security group, network ACL and Auto Scaling group; Lambda can be placed in a VPC with security groups.
- **Demo:** zones drawn as nested areas; components dragged into them; filters shown on the components or zones they attach to.
- **Decisions:** (a) the filter or router lists what it applies to (Q15); (b) rules with `direction`, `peer` (`any`, `internet`, or an id), `ports` and `effect`, first match wins (Q16); (c) a verdict through a group or several placements requires every member or placement to pass (Q17). `endpoint.via` was added so that a function placed in a VPC is still invoked through the provider.

### Iteration 6 — Detailed level (0.6.0)

Chosen by the product owner from the backlog after Iteration 5.

- **Library:** the opt-in `detailed` analysis level for IPv4 (Q18):
  - the `address-plan` analysis: valid address spaces, subnets within their network, overlaps between sibling zones and between networks, invalid and shadowed route destinations;
  - `access` at the detailed level: address ranges as rule peers, matched against address spaces (Q20); port ranges; replies through stateless filters on the ephemeral ports (Q19); longest-prefix choice of the internet route.
- **Packs:** `aws` 0.3.0 with `cidrBlock` on VPCs and subnets and IPv4 route destinations.
- **Demo:** a level switch, address spaces on zones, address plan findings.

### Iteration 7 — More AWS types (0.7.0)

The product owner approved Iterations 7–10 in this order after Iteration 6.

- **Packs:** `aws` 0.4.0 adds CloudFront (with origin access control), Application Load Balancer, EC2, RDS and gateway VPC endpoints; `core` 0.2.0 adds the `ssh`, `postgresql` and `mysql` ports.
- **Library:** trait vocabulary 3 adds `gateway.services`: a gateway that reaches provider services privately, used by routes whose destination is the service (Q21).
- **Demo:** a three-tier web app scenario.

### Iteration 8 — Availability analysis (0.8.0)

- **Library:** trait vocabulary 4 adds `zone.failureDomain` and the `redundancy` trait (Q22). The `availability` analysis lists the failure domains each running component spans and warns about single points of failure on the paths of passing intents and about zones that depend on a gateway in another failure domain. Tasks get a `redundant` requirement, and `collect` returns each component's availability.
- **Packs:** `aws` 0.5.0 binds a subnet's `availabilityZone`, marks regional services as managed, and adds RDS `multiAz`.
- **Demo:** availability badges on the canvas and a high-availability scenario.

### Iteration 9 — Azure pack (0.9.0)

- **Packs:** `azure` 0.1.0 covers Functions, API Management, Cosmos DB, Blob Storage, virtual networks, subnets, network security groups, NAT gateways, virtual machines, scale sets and Application Gateway.
- **Library:** trait vocabulary 5 adds `zone.directInternet`, `gateway.implicit`, `traffic-filter.baseRules`, the `network` rule peer, a bindable `redundancy.managed` and `redundancy.domains` (Q23). AWS results do not change.
- **Tests:** one provider-neutral task is checked against an AWS and an Azure solution.
- **Demo:** two Azure scenarios with provider-neutral tasks.

### Iteration 10 — On-premises pack (0.10.0)

- **Packs:** `onprem` 0.1.0 covers networks, VLANs, firewalls, routers, servers, server clusters, load balancers and database servers, on the existing traits (Q24).
- **Tests:** one web tier task, selecting only by category, is checked against AWS, Azure and on-premises solutions.
- **Demo:** an on-premises web tier scenario.

### Iteration 11 — IPv6 for the detailed level (0.11.0)

The product owner approved the backlog items as Iterations 11–13, in this order, after Iteration 10.

- **Library:** trait vocabulary 6 adds `zone.ipv6AddressSpace` and `gateway.families`. The detailed level checks IPv6 address plans, matches IPv6 ranges in rules and routes, and checks each address family both ends have (Q25).
- **Packs:** `aws` 0.6.0 (IPv6 CIDR blocks, egress-only internet gateway, IPv4-only NAT gateway) and `onprem` 0.2.0 (IPv6 prefixes).
- **Demo:** zones show both address ranges; a dual-stack VPC scenario.

### Iteration 12 — Terraform export (0.12.0)

- **Library:** `exportTerraform(model)` writes HCL and Terraform JSON from pack-level mappings, with findings for what it cannot export or what is still needed (Q26).
- **Packs:** `aws` 0.7.0 and `azure` 0.2.0 get Terraform mappings.
- **Demo:** a Terraform tab with the configuration, a download and the notes.

### Iteration 13 — Role-tag selectors (0.13.0)

- **Library:** components get `roles`, tasks declare `roles`, selectors get `role` (Q27); role checks in `parseTask` and `checkRequirements`; `collect` returns roles.
- **Demo:** role checkboxes in the inspector, roles on the canvas and in the Task tab, and a role-tags scenario.

### Iteration 14 — Fixes from the first consumer (0.14.0)

ArchitectMate reported issues #29–#45. The owner asked to go ahead with what needs no further decision.

- **Fixes:** role selectors combined with other fields (#41); authorization evidence for a forwarder without a route (#42).
- **Additions:** the chain of a `reachable` result as data (#45); the built package attached to every GitHub release (#29).

### Iteration 15 — Implied ports and API Gateway integrations (0.15.0)

The owner approved the proposals for #43 and #44.

- **Library:** a `reachable` port is taken from the target when the last intent states none and the target has only one; with several, the requirement is `undecidable` (Q28, #43).
- **Packs:** `aws` 0.8.0: API Gateway integrates directly with DynamoDB and S3 (Q29, #44).

### Iteration 16 — Forbidding components and paths through components (0.16.0)

The owner approved the requirement extensions from the backlog.

- **Library:** `uses` with `max`, so tasks can forbid components (Q30, #30); `reachable` with `via`, so the chain must pass through given components (Q31, #31).
- **Demo:** the serverless orders task uses both.

### Iteration 17 — Caching, containers and file storage (0.17.0)

The owner approved the AWS types that the existing traits can express.

- **Packs:** `aws` 0.9.0 adds ElastiCache, DAX, ECS services, EKS clusters and EFS (#33, #37 without Kinesis); `core` 0.2.1 adds the `redis`, `memcached` and `nfs` ports.
- **Demo:** a containers-and-caches scenario whose task requires order reads to go through DAX.

### Iteration 18 — Messaging and streams (0.18.0)

The owner approved the Q32 proposal.

- **Library:** actions may flow in reverse; requirement chains follow the data (Q32). `core` 0.2.2 adds `send` and `receive`.
- **Packs:** `aws` 0.10.0 adds SQS, SNS, EventBridge, Kinesis and Data Firehose (#32, #37).
- **Demo:** a decoupled orders scenario with a topic, a queue, a stream and Firehose.

### Iteration 19 — Encryption and secrets (0.19.0)

The owner approved the encryption proposal for #36.

- **Library:** trait vocabulary 7 adds `encryption`; the access analysis requires grants on customer-managed keys; the `encrypted` requirement (Q33).
- **Packs:** `core` 0.2.3 adds the `security` category; `aws` 0.11.0 adds KMS keys, Secrets Manager secrets and the encryption settings of its stores, queues and streams.
- **Demo:** an encrypted orders scenario whose reporting job lacks its key grant.

### Iteration 20 — Authenticated callers (0.20.0)

The owner approved the proposal for #35.

- **Library:** trait vocabulary 8 adds `endpoint.authentication` and `authenticator`; endpoints that need a sign-in are not exposure; the `authenticated` requirement (Q34).
- **Packs:** `aws` 0.12.0 adds Cognito user pools, API Gateway authorizers and load balancer authentication, and declares vocabulary 8.
- **Demo:** a signed-in orders scenario with an open status API.

### Iteration 21 — Regions and replication (0.21.0)

The owner approved the first part of the proposal for #38.

- **Library:** trait vocabulary 9 adds regions and copies; availability facts get `regional`; `redundant` gets `level: "region"` and `together` (Q35); Terraform values get `orVariable`.
- **Packs:** `aws` 0.13.0, `azure` 0.3.0 and `onprem` 0.3.0 name regions, locations and sites, and the AWS and Azure copies.
- **Demo:** a warm standby in two regions, with a table that has no copy.

### Iteration 22 — DNS routing and failover (0.22.0)

The owner approved the proposal for #34.

- **Library:** trait vocabulary 10 adds health-checked routes and failover order to `forwarder`; the new `failover` requirement (Q36).
- **Pack:** `aws` 0.14.0 adds the Route 53 record.
- **Demo:** DNS failover between regions, to a static site, and a custom domain for an API.

### Iteration 23 — Backups and point-in-time recovery (0.23.0)

The owner approved the second part of the proposal for #38.

- **Library:** trait vocabulary 11 adds `backup`; the new `recoverable` requirement (Q37).
- **Packs:** `core` 0.2.4 (`management` category), `aws` 0.15.0 (RDS, DynamoDB, EFS and S3 backups, AWS Backup plans) and `azure` 0.4.0 (Cosmos DB continuous backup).
- **Demo:** backups and point-in-time recovery, with a table that keeps none.

### Iteration 24 — Network defaults (0.24.0)

The owner approved the fixes for #64, #65 and #66; #64 was released first as 0.23.1.

- **Library:** `not-reachable` checks each port of the target on its own (0.23.1) and takes an optional `port`; trait vocabulary 12 adds `zone.defaultFilter`, the `members` rule peer and `gateway.translates` (Q38).
- **Pack:** `aws` 0.16.0: the VPC's default security group, and an internet gateway that carries IPv4 connections only for components with public addresses.
- **Demo:** a default security group that keeps the load balancer out, and a private subnet routed to the internet gateway.

### Iteration 25 — Azure DNS routing (0.25.0)

The owner approved the next backlog item: DNS-based routing for Azure.

- **Library:** trait vocabulary 13 adds `forwarder.healthChecks`, for forwarders that check every target (Q39).
- **Pack:** `azure` 0.5.0 adds the Traffic Manager profile, Front Door and the Azure DNS record.
- **Demo:** an API in two regions behind Traffic Manager and a custom domain, and a website behind Front Door that falls back to a static site.
- **Follow-up (0.25.1):** the Application Load Balancer and Application Gateway check the health of their targets (`aws` 0.16.1, `azure` 0.5.1).

### Iteration 26 — Configuration controls (0.26.0)

The owner approved option A of Q40 for the rest of #36.

- **Library:** packs define controls; trait vocabulary 14 adds the `controls` trait; the `configured` requirement checks that selected components have controls on (Q40).
- **Packs:** `core` 0.2.5 defines `encryption-in-transit`, `versioning`, `access-logging` and `deletion-protection`; `aws` 0.17.0 and `azure` 0.6.0 bind them on their storage, database, messaging, compute and edge types.
- **Demo:** hardened settings for a site behind CloudFront and an orders API, whose API Gateway does not log requests.
- **Follow-up (0.26.1):** `redundant` and `failover` say why a component does not survive on its own (#79).

### Iteration 27 — Per-component requirement results (0.27.0)

The owner approved the first of the proposed Iterations 27–36.

- **Library:** requirements that check each matching component on its own return `items` with each component's verdict and evidence (Q41).
- **Demo:** the Task tab shows the items and how many components pass.

### Iteration 28 — Alternatives in tasks (0.28.0)

The owner approved the next proposed iteration.

- **Library:** the `any-of` requirement accepts different approaches: it passes when any alternative passes and keeps each alternative's result in `members` (Q42).
- **Demo:** an orders API whose task accepts a queue or a stream, and a restore or a copy in another region.

### Iteration 29 — Path constraints (0.29.0)

Added after ArchitectMate's #87 and #88, and approved before the network iterations.

- **Library:** `reachable` gets `viaEvery`, so that every chain must pass through `via` (#87), and `private`, so that no intent of the chain goes through the internet (#88). The access analysis says for each intent whether its traffic is `private` or goes through the `internet` (Q51).
- **Demo:** orders that must reach the table only through the queue, and reports that must reach S3 without the internet, with the network of each intent in the Inspector.

### Iteration 30 — Network peering and transit (0.30.0)

The owner approved the detailed design with the recommended decisions (Q43).

- **Library:** trait vocabulary 15 adds the `network-link` trait and the `connected` rule peer. Linked networks reach each other privately when both sides route through the link; links are not transitive; linked networks must not overlap at the detailed level.
- **Packs:** `aws` 0.18.0 adds VPC peering connections and transit gateways; `azure` 0.7.0 adds virtual network peering, and its network security groups allow peered networks by default. Both export to Terraform.
- **Demo:** two VPCs that share a database in a third one, with a missing route back and peering that is not transitive.


### Iteration 31 — Hybrid connectivity (0.31.0)

The owner approved the detailed design with the recommended decisions (Q44).

- **Library:** trait vocabulary 16 lets links attach to a hub, end on devices, learn their routes and cross the internet, adds gateway transit and route propagation, and makes links part of the availability analysis.
- **Packs:** `aws` 0.19.0 adds virtual private gateways, Site-to-Site VPN connections and Direct Connect connections; `azure` 0.8.0 adds virtual network gateways, site-to-site VPN connections, ExpressRoute circuits and gateway transit; `onprem` 0.4.0 adds WAN links between sites.
- **Demo:** a VPC that reaches a database in the data center, first through a VPN, then through Direct Connect with the VPN as backup.
- **Follow-up (0.31.1):** a function's security groups no longer filter its invocations (#98), and DAX clusters have their ports (#101).

### Iteration 32 — Private endpoints (0.32.0)

Approved with Iterations 33 to 40, with the recommended options (Q45).

- **Library:** trait vocabulary 17 adds the `private-endpoint` trait: a service's name resolves to a private address in a network, so its components reach the service without a way out, through the filters on the endpoint; services without public network access are reached only that way. Private endpoints count in the availability analysis. The `key` trait marks the components that can be encryption keys (#97).
- **Packs:** `aws` 0.20.0 adds interface VPC endpoints and marks KMS keys; `azure` 0.9.0 adds private endpoints and the network access of Blob Storage and Cosmos DB.
- **Docs:** why an API Gateway route covers the target's key (#104).
- **Demo:** a function in a private subnet that processes an SQS queue through an interface endpoint.

### Iteration 33 — Azure data and messaging (0.33.0)

Approved with the recommended options (Q46).

- **Library:** trait vocabulary 18 adds `encryption.keyUsedBy`: a service that uses its customer-managed key with its own identity, so callers need no grant on the key.
- **Packs:** `azure` 0.10.0 adds Service Bus queues and topics, event hubs, Event Grid topics, Azure SQL databases, Azure Cache for Redis, Azure file shares, and Key Vault keys and secrets, and customer-managed keys on Cosmos DB and Blob Storage; `core` 0.2.6 adds the `mssql` and `smb` ports.
- **Demo:** orders on Azure through a Service Bus queue, with an Event Grid topic that delivers to an event hub.

### Iteration 34 — Azure identity, routing and containers (0.34.0)

Approved with the recommended options (Q47).

- **Packs:** `azure` 0.11.0 adds route tables, Azure Firewall, Azure Load Balancer, AKS clusters, Recovery Services vaults and Microsoft Entra ID; function apps and API Management can require Entra ID sign-in, and vaults can back up virtual machines.
- **Demo:** a web tier whose subnets reach the internet through Azure Firewall.

### Iteration 36 — More controls (0.35.0)

Approved with the recommended options (Q49). Done before Iteration 35, which waits for Q55 and Q56.

- **Packs:** `core` 0.2.7 adds the `web-application-firewall`, `dead-letter-queue` and `rotation` controls (#100); `aws` 0.21.0 and `azure` 0.12.0 bind them on entry points, queues, functions, topics, keys and secrets.
- **Demo:** orders through API Gateway and SQS whose task asks for the three safety nets.

### Iteration 38 — Unconnected components (0.36.0)

Approved with the recommended options (Q52). Done before Iteration 37, so that the API review covers it.

- **Library:** `connection-validity` reports components that nothing connects to the rest of the solution (`COMPONENT_UNCONNECTED`, a warning): no intent names them and nothing uses them, or, for zones, filters and other network components, they refer to nothing and nothing refers to them.
- **Demo:** the existing scenarios show it where a component is not yet used.

### Iteration 37 — API review before 1.0 (0.39.0)

Approved with the recommended options (Q50). Done last, so that it covers Iterations 32 to 40. Releasing 1.0 stays a separate decision.

- **Library:** the five requirement schemas that were missing are exported, and a test pins the runtime exports. Searches that ran over every component for each intent run once per model, so large models are analyzed in linear time; results are unchanged.
- **Docs:** stability rules for every kind of version ([versioning.md](versioning.md)), a migration guide ([migration.md](migration.md)), and two open questions for 1.0: three names that do not follow the pattern (Q58) and the official packs' versions (Q59).
- **Tests:** a check with large models (up to 1,200 components).

### Iteration 39 — Fuller Terraform export (0.38.0)

Approved with the recommended options (Q53). Where the model holds every value, notes become blocks and resources.

- **Library:** the mapping language gains nested blocks, `item` and `typeOf` values, extra resources over arrays of objects, and `where` on extra resources.
- **Packs:** `aws` 0.22.0 exports network ACL rules, DynamoDB replicas, S3 KMS encryption and versioning, backup retention and SNS subscriptions; `azure` 0.13.0 exports Cosmos DB locations, Event Grid and Service Bus forwarding subscriptions and Traffic Manager endpoints.
- **Demo:** the Terraform tab shows the fuller export.

### Iteration 40 — More on-premises types (0.37.0)

Approved with the recommended options (Q54). Packs only; the trait vocabulary is unchanged.

- **Packs:** `core` 0.2.8 adds the AMQP, Kafka and LDAP ports. `onprem` 0.5.0 adds a message broker (`onprem.message-broker`: send and receive, failure domains, TLS only and dead-letter queue as controls) and a directory service (`onprem.directory`: an authenticator that servers look users up in over LDAP). Load balancers and servers can name the directory whose users must sign in.
- **Demo:** "On-premises messaging and sign-in", where the firewall, the sign-in and the broker's rack and TLS need fixing.

### Iteration 41 — Filters of one type together and private service access (0.40.0)

The owner approved the recommended options of Q55, Q56 and Q58. This iteration does the engine work that the Google Cloud pack (Iteration 35) needs.

- **Library:** trait vocabulary 19 adds `traffic-filter.priority` and `zone.privateServiceAccess`.
  - **Filters of one type together:** filters of one type attached to the same component, or to the same zone, are evaluated as one filter. Their rules are taken together and ordered by priority. This fixes a wrong `fail`: traffic passes two AWS security groups on one instance when either of them allows it.
  - **Private service access:** components in a zone with private service access reach their provider's services without a route or gateway, as with Private Google Access.
  - **Names:** `ParseSolutionResult` replaces `ParseResult`, which stays as a deprecated alias until 1.0.
- **Packs:** no changes. The official packs keep vocabulary 18; the Google Cloud pack will use vocabulary 19.
- **Tests:** security groups on one component, priorities, filters on zones, and private service access, with a test pack.

### Iteration 42 — Messages for every receiver (0.41.0)

The owner approved the recommendation for ArchitectMate's #99 (Q57). A queue gives each message to one receiver, while a topic or a stream gives every receiver all of them.

- **Library:** trait vocabulary 20 adds the `messaging` trait, whose `delivery` is `one-receiver` or `every-receiver`. The new `everyMessage` option of `reachable` fails when every working chain passes a component that gives each message to one of several receivers (`MESSAGES_SPLIT`).
- **Packs:** `aws` 0.23.0 and `azure` 0.14.0 mark their queues `one-receiver` and their topics and streams `every-receiver`. `onprem` 0.6.0 adds a `delivery` property to the message broker.
- **Demo:** an SNS fan-out whose two functions share one queue.

### Iteration 35 — Google Cloud pack (0.42.0)

Approved after the owner decided Q55 to Q59. Iterations 41 and 42 did the engine work, so this iteration adds only a pack.

- **Packs:** the new `gcp` pack 0.1.0: VPC networks, subnets with Private Google Access, firewall rules with priorities, Cloud NAT, Compute Engine instances, Cloud Run, Cloud Functions, Firestore, Cloud Storage, Cloud SQL, Pub/Sub topics and subscriptions, Cloud Load Balancing and Cloud DNS records, with Terraform mappings for the `google` provider.
- **Library:** the package exports `solution-validator/packs/gcp`. The engine is unchanged.
- **Demo:** a Google Cloud web tier.
- **Proposed:** Q60 (firewall rules for every instance of a network) and Q61 (provider endpoints that Private Google Access does not reach).

### Iteration 43 — Filters for every component of a zone and private service access limits (0.43.0)

The owner approved the recommended options of Q60 and Q61.

- **Library:** trait vocabulary 21 adds `traffic-filter.zoneMembers`, with which a filter that targets a zone applies to every component in it, together with the component's own filters, and `endpoint.privateServiceAccess`, with which a type opts out of private service access (`PRIVATE_SERVICE_ACCESS_EXCLUDED`).
- **Packs:** `gcp` 0.2.0: firewall rules may target subnets, and the Cloud SQL instance, the load balancer and the DNS record are not reached through Private Google Access.

### Iteration 44 — Fixes for ArchitectMate's availability and key issues (0.44.0)

The owner approved the recommended options of Q62 to Q64.

- **Library:** a key qualifies for data that controls no actions (#124); a group's size counts in the availability analysis (`GROUP_ONE_INSTANCE`, `GROUP_EMPTY`, #130); a `single` component without a known failure domain fails `redundant`; replication to the components `replicas` names is one-way (#131); clearer `SINGLE_REGION` (#132) and `together` (#135) evidence.
- **Packs:** `aws` 0.24.0: the RDS database and the EFS file system use their KMS keys themselves.

### Iteration 45 — Allowed targets of references (0.45.0)

Approved with the recommended option of Q65 (#133).

- **Library:** a property-schema keyword names the types, categories or traits that a referenced component must have; model validity checks it, and forwarders ignore routes to other components (`ROUTE_TARGET_NOT_ALLOWED`).
- **Packs:** DNS records, Traffic Manager, Front Door and load balancers name their allowed targets.

### Iteration 46 — Chains that survive a failure (0.46.0)

Approved with the recommended option of Q66 (#134).

- **Library:** `reachable` with `survives: "zone"` or `"region"` requires a working chain after the loss of each failure domain or region that the chains run in.
- **Demo:** a shop that survives the loss of a region.

### Iterations 47–56 (approved)

The owner approved the recommended option of Q67 to Q76 in advance; [design.md](design.md#proposals-for-iterations-4756-q67q76-approved-option-a) has the details. Each iteration gets its own section here when it is done.

- **47 (done):** a managed type that clients reach through its placement (`redundancy.reachedThrough`); the EFS file system (#142).
- **48 (done):** the `least-privilege` requirement (`GRANT_UNUSED`, `GRANT_BROADER`).
- **49 (done):** encrypted ports and `reachable` with `encryptedInTransit`.
- **50 (done):** `missing` on requirement results.
- **51 (done):** Cloud KMS keys, Secret Manager and customer-managed keys in the `gcp` pack.
- **52:** VPC Network Peering, Cloud Router, HA VPN and Cloud Interconnect in the `gcp` pack.
- **53:** GKE, Memorystore and Private Service Connect in the `gcp` pack.
- **54:** Global Accelerator and Aurora in the `aws` pack.
- **55:** App Service and Container Apps in the `azure` pack.
- **56:** file servers, storage arrays and backup servers in the `onprem` pack.

## Backlog (not scheduled; each item needs approval)

From ArchitectMate's issues and the owner's requests; see the issues for details.

- **Done out of order:** Iteration 35 (Q48) waited for Q55 and Q56, raised by its trait check. Iteration 36 went first and was released as 0.35.0, then Iteration 38 as 0.36.0, Iteration 40 as 0.37.0, Iteration 39 as 0.38.0, the API review (Iteration 37) as 0.39.0, Iteration 41 as 0.40.0, Iteration 42 as 0.41.0 and Iteration 35 as 0.42.0. Iteration 43 followed as 0.43.0.
- **Q59** applies when 1.0 is released.
- **Decided after the Google Cloud pack:** Q60 and Q61, done in Iteration 43. See [design.md](design.md#proposals-after-the-google-cloud-pack-q60-q61-decided-option-a).

- **Closed as not planned (earlier decisions):** cost, operational overhead and latency (#39: no scoring, no cost estimation); capacity and data distribution (#40: no runtime simulation). At most, packs could describe types (for example serverless or self-managed) through `meta`, and a narrow static check of declared capacity against a stated load could be proposed.
