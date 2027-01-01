/**
 * The key a connection is counted under for per-address limits. PURE; used by the Node server and the Cloudflare
 * Worker. The address itself is never stored, logged or sent to anyone.
 */

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEX16 = /^[0-9a-fA-F]{1,4}$/;

function v4Octets(s: string): number[] | null {
  const m = V4.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

/** The eight 16-bit groups of an IPv6 address (zone id dropped, embedded IPv4 tail allowed), or null. */
function v6Groups(input: string): number[] | null {
  let s = input;
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  const lastColon = s.lastIndexOf(':');
  if (lastColon < 0) return null;
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const o = v4Octets(tail);
    if (!o) return null;
    s = `${s.slice(0, lastColon + 1)}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (h: string): string[] | null => {
    if (h === '') return [];
    const g = h.split(':');
    return g.every((x) => HEX16.test(x)) ? g : null;
  };
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  if (!head || !rest) return null;
  const given = head.length + rest.length;
  if (halves.length === 2 ? given > 7 : given !== 8) return null;
  const groups = [...head, ...Array<string>(8 - given).fill('0'), ...rest];
  return groups.map((g) => parseInt(g, 16));
}

/**
 * One household or machine usually owns a whole IPv6 /64 and can send from any address inside it, so IPv6 is counted
 * by its /64; an IPv4-mapped IPv6 address (::ffff:a.b.c.d) is the IPv4 address it carries; IPv4 is counted as is.
 * Anything that is not an address is returned unchanged.
 */
export function addressKey(address: string): string {
  if (v4Octets(address)) return address;
  const g = address.includes(':') ? v6Groups(address) : null;
  if (!g) return address;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.');
  }
  return `${g.slice(0, 4).map((n) => n.toString(16)).join(':')}::/64`;
}
