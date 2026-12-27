import { readFileSync } from "node:fs";

type Json = Record<string, unknown>;

const webTier = JSON.parse(
  readFileSync(new URL("../fixtures/solutions/valid-web-tier.json", import.meta.url), "utf8"),
) as { packs: string[]; components: Json[]; intents: Json[] };

/** Replaces ids of one cell with suffixed ones and moves its addresses to 10.<cell>.0.0/16. */
function rename(value: unknown, ids: ReadonlySet<string>, cell: number): unknown {
  if (typeof value === "string") {
    if (ids.has(value)) return `${value}-${cell}`;
    return value.startsWith("10.0.") ? `10.${cell}.${value.slice(5)}` : value;
  }
  if (Array.isArray(value)) return value.map((entry) => rename(entry, ids, cell));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, rename(entry, ids, cell)]),
    );
  }
  return value;
}

/**
 * A large solution for the large-model check: `cells` copies of the web tier fixture (a VPC
 * with subnets, gateways, route tables, security groups, a load balancer, an Auto Scaling
 * group, a database, a function and tables), all behind one shared internet, 20 components and
 * 9 intents per copy. Deterministic: the same `cells` give the same solution.
 */
export function largeSolution(cells: number): Json {
  const shared = webTier.components.filter((component) => component.type === "core.internet");
  const own = webTier.components.filter((component) => component.type !== "core.internet");
  const ids = new Set(own.map((component) => component.id as string));
  const components: unknown[] = [...shared];
  const intents: unknown[] = [];
  for (let cell = 0; cell < cells; cell++) {
    components.push(...own.map((component) => rename(component, ids, cell)));
    intents.push(
      ...webTier.intents.map((intent) => {
        const renamed = rename(intent, ids, cell) as Json;
        return { ...renamed, id: `${intent.id as string}-${cell}` };
      }),
    );
  }
  return { schemaVersion: 1, packs: webTier.packs, components, intents };
}
