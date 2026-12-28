import type { Pack, Solution, Task } from "solution-validator";
import awsPack from "solution-validator/packs/aws";
import azurePack from "solution-validator/packs/azure";
import corePack from "solution-validator/packs/core";
import gcpPack from "solution-validator/packs/gcp";
import onpremPack from "solution-validator/packs/onprem";
import alternativeDesigns from "./scenarios/alternative-designs.json";
import azureGlobalRouting from "./scenarios/azure-global-routing.json";
import azureHub from "./scenarios/azure-hub.json";
import azureMessaging from "./scenarios/azure-messaging.json";
import azureServerless from "./scenarios/azure-serverless.json";
import azureWebTier from "./scenarios/azure-web-tier.json";
import backups from "./scenarios/backups.json";
import connectionMistakes from "./scenarios/connection-mistakes.json";
import containersAndCaches from "./scenarios/containers-and-caches.json";
import decoupledOrders from "./scenarios/decoupled-orders.json";
import defaultSecurityGroup from "./scenarios/default-security-group.json";
import dnsFailover from "./scenarios/dns-failover.json";
import dualStack from "./scenarios/dual-stack.json";
import encryptedOrders from "./scenarios/encrypted-orders.json";
import fanOutOrders from "./scenarios/fan-out-orders.json";
import gcpWebTier from "./scenarios/gcp-web-tier.json";
import hardenedSettings from "./scenarios/hardened-settings.json";
import highAvailability from "./scenarios/high-availability.json";
import hybridConnectivity from "./scenarios/hybrid-connectivity.json";
import multiRegion from "./scenarios/multi-region.json";
import onpremServices from "./scenarios/onprem-services.json";
import onpremWebTier from "./scenarios/onprem-web-tier.json";
import pathConstraints from "./scenarios/path-constraints.json";
import peeredNetworks from "./scenarios/peered-networks.json";
import privateEndpoints from "./scenarios/private-endpoints.json";
import regionOutage from "./scenarios/region-outage.json";
import roleTags from "./scenarios/role-tags.json";
import safetyNets from "./scenarios/safety-nets.json";
import serverlessOrders from "./scenarios/serverless-orders.json";
import signedInOrders from "./scenarios/signed-in-orders.json";
import webAndWorkers from "./scenarios/web-and-workers.json";
import webTier from "./scenarios/web-tier.json";

/**
 * A scenario: the packs to load, a starting model and (from Iteration 4) a task. It reuses the
 * library's formats and adds no model of its own.
 */
export interface Scenario {
  id: string;
  title: string;
  description: string;
  packs: string[];
  solution: Solution;
  task?: Task;
}

/** The packs the demo can load, by id. */
export const PACKS: Record<string, Pack> = {
  core: corePack,
  aws: awsPack,
  azure: azurePack,
  onprem: onpremPack,
  gcp: gcpPack,
};

export const SCENARIOS: Scenario[] = [
  serverlessOrders as Scenario,
  connectionMistakes as Scenario,
  webAndWorkers as Scenario,
  webTier as Scenario,
  highAvailability as Scenario,
  defaultSecurityGroup as Scenario,
  containersAndCaches as Scenario,
  decoupledOrders as Scenario,
  fanOutOrders as Scenario,
  encryptedOrders as Scenario,
  signedInOrders as Scenario,
  multiRegion as Scenario,
  dnsFailover as Scenario,
  regionOutage as Scenario,
  backups as Scenario,
  hardenedSettings as Scenario,
  safetyNets as Scenario,
  alternativeDesigns as Scenario,
  pathConstraints as Scenario,
  peeredNetworks as Scenario,
  hybridConnectivity as Scenario,
  privateEndpoints as Scenario,
  azureMessaging as Scenario,
  azureHub as Scenario,
  dualStack as Scenario,
  azureServerless as Scenario,
  azureWebTier as Scenario,
  azureGlobalRouting as Scenario,
  gcpWebTier as Scenario,
  onpremWebTier as Scenario,
  onpremServices as Scenario,
  roleTags as Scenario,
];
