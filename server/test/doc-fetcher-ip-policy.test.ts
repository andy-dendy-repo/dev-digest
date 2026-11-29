import { describe, it, expect } from 'vitest';
import { isBlockedAddress } from '../src/adapters/doc-fetcher/ip-policy.js';

/**
 * M3 Step 5 — SSRF address policy (spec Notes, "SSRF"). `isBlockedAddress(ip)`
 * takes a textual IPv4/IPv6 address (as given by `dns.lookup` or an URL host)
 * and says whether DocFetcher must refuse to connect to it.
 */
describe('isBlockedAddress', () => {
  it.each([
    ['loopback v4', '127.0.0.1'],
    ['loopback v4 (other host in /8)', '127.8.9.10'],
    ['RFC1918 10/8', '10.0.0.1'],
    ['RFC1918 172.16/12 low edge', '172.16.0.1'],
    ['RFC1918 172.16/12 high edge', '172.31.255.255'],
    ['RFC1918 192.168/16', '192.168.1.1'],
    ['link-local / cloud metadata', '169.254.169.254'],
    ['0.0.0.0/8', '0.0.0.0'],
    ['0.0.0.0/8 other', '0.1.2.3'],
    ['CGNAT 100.64/10 low edge', '100.64.0.1'],
    ['CGNAT 100.64/10 high edge', '100.127.255.254'],
    ['multicast 224/4', '224.0.0.1'],
    ['multicast 224/4 high edge', '239.255.255.255'],
    ['reserved 240/4', '240.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['loopback v6', '::1'],
    ['unspecified v6', '::'],
    ['ULA fc00::/7', 'fc00::1'],
    ['ULA fc00::/7 (fd)', 'fd12:3456:789a::1'],
    ['link-local fe80::/10', 'fe80::1'],
    ['link-local fe80::/10 high edge', 'febf::1'],
    ['multicast ff00::/8', 'ff02::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['IPv4-mapped RFC1918', '::ffff:10.0.0.1'],
    ['IPv4-mapped metadata', '::ffff:169.254.169.254'],
    ['IPv4-mapped loopback, hex form (as the URL parser normalises it)', '::ffff:7f00:1'],
    ['IPv4-mapped RFC1918, hex form', '::ffff:a00:1'],
    ['IPv4-mapped, uppercase', '::FFFF:127.0.0.1'],
    ['loopback v6, expanded', '0:0:0:0:0:0:0:1'],
    ['NAT64 embedding loopback', '64:ff9b::7f00:1'],
    ['NAT64 embedding metadata', '64:ff9b::a9fe:a9fe'],
    ['NAT64 dotted form', '64:ff9b::127.0.0.1'],
    ['6to4 embedding loopback', '2002:7f00:1::'],
    ['6to4 embedding RFC1918', '2002:a00:1::1'],
    ['IPv4-compatible loopback', '::127.0.0.1'],
    ['IPv4-compatible RFC1918, hex form', '::a00:1'],
  ])('blocks %s (%s)', (_label, ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    ['public v4', '8.8.8.8'],
    ['public v4 (docs host)', '140.82.112.3'],
    ['just below 100.64/10', '100.63.255.255'],
    ['just above 100.64/10', '100.128.0.1'],
    ['just below 172.16/12', '172.15.255.255'],
    ['just above 172.16/12', '172.32.0.1'],
    ['just below 224/4', '223.255.255.255'],
    ['public v6', '2606:4700:4700::1111'],
    ['public v6 (google)', '2001:4860:4860::8888'],
    ['IPv4-mapped public', '::ffff:8.8.8.8'],
    ['IPv4-mapped public, hex form', '::ffff:808:808'],
    ['NAT64 embedding a public v4', '64:ff9b::808:808'],
    ['6to4 embedding a public v4', '2002:808:808::'],
    ['IPv4-compatible public', '::8.8.8.8'],
  ])('allows %s (%s)', (_label, ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it('treats an unparseable address as blocked (fail closed)', () => {
    expect(isBlockedAddress('not-an-ip')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });
});
