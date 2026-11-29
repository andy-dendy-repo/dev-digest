import { isIPv4, isIPv6 } from 'node:net';

/**
 * Address policy for DocFetcher (SSRF). `isBlockedAddress` says whether a
 * textual IPv4/IPv6 address must never be connected to. It fails closed: an
 * address it cannot parse is blocked.
 */

function parseV4(ip: string): number[] | null {
  if (!isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : null;
}

function blockedV4([a, b]: number[]): boolean {
  if (a === undefined || b === undefined) return true;
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // RFC1918
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    a >= 224 // multicast 224/4, reserved 240/4, broadcast
  );
}

/** Eight 16-bit groups of an IPv6 address, or null when it cannot be parsed. */
type V6Groups = [number, number, number, number, number, number, number, number];

function parseV6(ip: string): V6Groups | null {
  if (!isIPv6(ip)) return null;
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);

  // A trailing dotted IPv4 (`::ffff:127.0.0.1`) stands for two 16-bit groups.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseV4(tail);
    if (!v4) return null;
    const hi = ((v4[0] ?? 0) << 8) | (v4[1] ?? 0);
    const lo = ((v4[2] ?? 0) << 8) | (v4[3] ?? 0);
    text = `${text.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...new Array<string>(fill).fill('0'), ...rest].map((g) => parseInt(g, 16));
  const valid = groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff);
  return groups.length === 8 && valid ? (groups as V6Groups) : null;
}

const v4FromGroups = (hi: number, lo: number): number[] => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];

function blockedV6(g: V6Groups): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (firstFiveZero && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: and ::1
  if (firstFiveZero && g5 === 0xffff) return blockedV4(v4FromGroups(g6, g7)); // IPv4-mapped
  if (firstFiveZero && g5 === 0) return blockedV4(v4FromGroups(g6, g7)); // IPv4-compatible
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return blockedV4(v4FromGroups(g6, g7)); // NAT64 well-known prefix
  }
  if (g0 === 0x2002) return blockedV4(v4FromGroups(g1, g2)); // 6to4
  return (
    (g0 & 0xfe00) === 0xfc00 || // ULA fc00::/7
    (g0 & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g0 & 0xff00) === 0xff00 // multicast ff00::/8
  );
}

export function isBlockedAddress(ip: string): boolean {
  const v4 = parseV4(ip);
  if (v4) return blockedV4(v4);
  const v6 = parseV6(ip);
  return v6 ? blockedV6(v6) : true;
}
