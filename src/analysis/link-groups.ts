import { compareStrings } from "../util/compare";

/** A network link, with what its parameters resolved to. */
export interface LinkInput {
  id: string;
  /** The networks (outermost zones) it names, or the network it is placed in, in order. */
  networks: readonly string[];
  /** The id of the link it attaches to. */
  hub?: string;
  /** Its other networks may use the hub links of its first network (gateway transit). */
  transit: boolean;
}

/** A network in a group of links, and the link it routes through. */
interface Membership {
  network: string;
  link: string;
  /** Joined through gateway transit over this peering, from this network. */
  transitFrom?: string;
}

/** A way between two networks: the group of links, and the link each side routes through. */
export interface LinkConnection {
  /** The hub, or the link itself when it has none. */
  group: string;
  /** The link the source's network routes through. */
  from: string;
  /** The link the target's network routes through. */
  to: string;
}

/**
 * Network links grouped by hub. A hub and the links attached to it act as one link: all their
 * networks reach each other, and each network routes through the link that names it. A link
 * with `transit` adds its other networks to the hubs that name its first network.
 */
export class LinkGroups {
  readonly #groups: [string, Membership[]][];

  constructor(inputs: readonly LinkInput[]) {
    const byId = new Map(inputs.map((input) => [input.id, input]));
    const rootOf = (input: LinkInput): string => {
      const hub = input.hub === undefined ? undefined : byId.get(input.hub);
      return hub && hub.id !== input.id && hub.hub === undefined ? hub.id : input.id;
    };
    const groups = new Map<string, Membership[]>();
    for (const input of inputs) {
      const root = rootOf(input);
      const list = groups.get(root) ?? [];
      for (const network of input.networks) {
        if (!list.some((item) => item.network === network && item.link === input.id)) {
          list.push({ network, link: input.id });
        }
      }
      groups.set(root, list);
    }
    for (const input of inputs) {
      const [first, ...others] = input.networks;
      if (!input.transit || first === undefined) continue;
      for (const [root, list] of groups) {
        const hub = byId.get(root);
        if (root === rootOf(input) || !hub?.networks.includes(first)) continue;
        // Only hubs that other links attach to have something to share.
        if (!list.some((item) => item.link !== root)) continue;
        for (const network of others) {
          if (!list.some((item) => item.network === network)) {
            list.push({ network, link: input.id, transitFrom: first });
          }
        }
      }
    }
    this.#groups = [...groups].sort(([a], [b]) => compareStrings(a, b));
  }

  /** The ways between two different networks, by group, then by the links each side uses. */
  connections(from: string, to: string): LinkConnection[] {
    const found: LinkConnection[] = [];
    if (from === to) return found;
    for (const [group, list] of this.#groups) {
      const pairs: LinkConnection[] = [];
      for (const a of list) {
        if (a.network !== from) continue;
        for (const b of list) {
          if (b.network !== to || !reaches(a, b)) continue;
          if (pairs.some((pair) => pair.from === a.link && pair.to === b.link)) continue;
          pairs.push({ group, from: a.link, to: b.link });
        }
      }
      pairs.sort((x, y) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to));
      found.push(...pairs);
    }
    return found;
  }

  /** The networks a network reaches over links, sorted. */
  linkedTo(network: string): string[] {
    const linked = new Set<string>();
    for (const [, list] of this.#groups) {
      for (const a of list) {
        if (a.network !== network) continue;
        for (const b of list) if (b.network !== network && reaches(a, b)) linked.add(b.network);
      }
    }
    return [...linked].sort(compareStrings);
  }

  /** Whether a link names the network, or joins a group for it. */
  names(link: string, network: string): boolean {
    return this.#groups.some(([, list]) =>
      list.some((item) => item.link === link && item.network === network),
    );
  }
}

/**
 * Whether two members of a group reach each other. A network that joined through gateway
 * transit reaches the hub's other networks, but not the network it joined from, which its
 * peering connects already, nor other networks that joined the same way.
 */
function reaches(a: Membership, b: Membership): boolean {
  if (a.network === b.network) return false;
  if (a.transitFrom !== undefined && b.transitFrom !== undefined) return false;
  return a.transitFrom !== b.network && b.transitFrom !== a.network;
}
