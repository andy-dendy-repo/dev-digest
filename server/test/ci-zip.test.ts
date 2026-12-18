import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { writeZip, readSingleEntry } from '../src/modules/ci/zip.js';

/** T5 (specs/export-to-ci.plan.md) — AC-45, AC-80, AC-86. */
const NAME = 'devdigest-result.json';
const CAPS = { maxArchive: 1024 * 1024, maxEntry: 256 * 1024, name: NAME };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface RawEntry {
  name: string;
  method: 0 | 8;
  stored: Uint8Array; // bytes as stored in the archive
  declaredSize: number; // declared uncompressed size
  crc: number;
}

/** Hand-built archive so a test can lie about sizes/methods. */
function rawZip(entries: RawEntry[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(e.method, 8);
    lh.writeUInt32LE(e.crc, 14);
    lh.writeUInt32LE(e.stored.length, 18);
    lh.writeUInt32LE(e.declaredSize, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, Buffer.from(e.stored)]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.method, 10);
    ch.writeUInt32LE(e.crc, 16);
    ch.writeUInt32LE(e.stored.length, 20);
    ch.writeUInt32LE(e.declaredSize, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([ch, name]));
    parts.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, eocd]));
}

function stored(name: string, text: string): RawEntry {
  const data = Buffer.from(text);
  return { name, method: 0, stored: data, declaredSize: data.length, crc: crc32(data) };
}

function deflated(name: string, data: Buffer, declaredSize = data.length): RawEntry {
  return { name, method: 8, stored: deflateRawSync(data), declaredSize, crc: crc32(data) };
}

/** Central-directory entry names of an archive (independent of the codec under test). */
function entryNames(zip: Uint8Array): string[] {
  const b = Buffer.from(zip);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const nl = b.readUInt16LE(p + 28);
    const xl = b.readUInt16LE(p + 30);
    const cl = b.readUInt16LE(p + 32);
    names.push(b.subarray(p + 46, p + 46 + nl).toString());
    p += 46 + nl + xl + cl;
  }
  return names;
}

describe('writeZip', () => {
  it('keeps every path and contents (AC-45)', () => {
    const files = [
      { path: '.github/workflows/devdigest-review.yml', contents: 'name: DevDigest\n' },
      { path: '.devdigest/agents/security.json', contents: '{"é":"ünï"}\n' },
    ];
    const zip = writeZip(files);
    expect(zip).toBeInstanceOf(Uint8Array);
    expect(entryNames(zip)).toEqual(files.map((f) => f.path));

    // contents survive: a single-file archive reads back byte-for-byte
    const one = writeZip([{ path: NAME, contents: files[1]!.contents }]);
    expect(readSingleEntry(one, CAPS)).toEqual({ ok: true, text: files[1]!.contents });
  });
});

describe('readSingleEntry', () => {
  it('accepts a stored and a deflated entry with the right name', () => {
    const text = JSON.stringify({ agent: 'x' });
    expect(readSingleEntry(rawZip([stored(NAME, text)]), CAPS)).toEqual({ ok: true, text });
    expect(readSingleEntry(rawZip([deflated(NAME, Buffer.from(text))]), CAPS)).toEqual({
      ok: true,
      text,
    });
  });

  it('rejects an archive over the compressed cap (AC-80)', () => {
    const zip = rawZip([stored(NAME, 'x'.repeat(200))]);
    expect(readSingleEntry(zip, { ...CAPS, maxArchive: zip.length - 1 }).ok).toBe(false);
    expect(readSingleEntry(zip, { ...CAPS, maxArchive: zip.length }).ok).toBe(true);
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(zip);
    expect(readSingleEntry(big, CAPS)).toEqual({ ok: false });
  });

  it('rejects two entries and a wrong entry name (AC-80, AC-86)', () => {
    expect(readSingleEntry(rawZip([stored(NAME, '{}'), stored('b.txt', '{}')]), CAPS).ok).toBe(false);
    expect(readSingleEntry(rawZip([stored('other.json', '{}')]), CAPS).ok).toBe(false);
    expect(readSingleEntry(rawZip([stored('../devdigest-result.json', '{}')]), CAPS).ok).toBe(false);
  });

  it('rejects a declared size over the entry cap, even if the data is small', () => {
    const e = stored(NAME, '{}');
    expect(readSingleEntry(rawZip([{ ...e, declaredSize: CAPS.maxEntry + 1 }]), CAPS).ok).toBe(false);
  });

  it('rejects a deflate bomb that lies about its size (AC-80)', () => {
    // 1 MiB of zeros deflates to ~1 KB; the header claims it is tiny.
    const bomb = deflated(NAME, Buffer.alloc(1024 * 1024), 10);
    const zip = rawZip([bomb]);
    expect(zip.length).toBeLessThan(CAPS.maxArchive);
    expect(readSingleEntry(zip, CAPS)).toEqual({ ok: false });
  });

  it('rejects an unknown compression method', () => {
    const e = stored(NAME, '{}');
    const zip = rawZip([{ ...e, method: 9 as unknown as 0 }]);
    expect(readSingleEntry(zip, CAPS).ok).toBe(false);
  });

  it('rejects truncated and empty bytes without throwing', () => {
    const zip = rawZip([stored(NAME, '{"a":1}')]);
    expect(readSingleEntry(zip.subarray(0, zip.length - 10), CAPS)).toEqual({ ok: false });
    expect(readSingleEntry(zip.subarray(0, 20), CAPS)).toEqual({ ok: false });
    expect(readSingleEntry(new Uint8Array(0), CAPS)).toEqual({ ok: false });
  });
});
