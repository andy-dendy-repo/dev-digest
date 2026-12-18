import { inflateRawSync } from 'node:zlib';

/**
 * Minimal ZIP codec for the CI export (STORE entries) and the ingest of a
 * single-entry GitHub artifact. Pure: bytes in, bytes out, nothing touches disk.
 */

export interface ZipFile {
  path: string;
  contents: string | Uint8Array;
}

export interface ReadCaps {
  /** Largest accepted archive, in bytes (inclusive). */
  maxArchive: number;
  /** Largest accepted entry, declared and actual (inclusive). */
  maxEntry: number;
  /** The only entry name accepted. */
  name: string;
}

export type ReadResult = { ok: true; text: string } | { ok: false };

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const EOCD_MIN = 22;
const EOCD_MAX_COMMENT = 0xffff;
/** DOS date 1980-01-01, time 00:00 — keeps the output deterministic. */
const DOS_DATE = 0x0021;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Writes a ZIP with STORE entries, in input order. */
export function writeZip(files: ZipFile[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = enc.encode(file.path);
    const data = typeof file.contents === 'string' ? enc.encode(file.contents) : file.contents;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);

    const head = Buffer.alloc(46);
    head.writeUInt32LE(CENTRAL_SIG, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(UTF8_FLAG, 8);
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(0, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);

    chunks.push(local, name, data);
    central.push(head, name);
    offset += local.length + name.length + data.length;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = Buffer.alloc(EOCD_MIN);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...chunks, ...central, eocd]));
}

function findEocd(b: Buffer): number {
  const lowest = Math.max(0, b.length - EOCD_MIN - EOCD_MAX_COMMENT);
  for (let i = b.length - EOCD_MIN; i >= lowest; i--) {
    if (b.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function readEntry(b: Buffer, caps: ReadCaps): string | null {
  const eocd = findEocd(b);
  if (eocd < 0) return null;
  if (b.readUInt16LE(eocd + 10) !== 1) return null;

  const cd = b.readUInt32LE(eocd + 16);
  if (cd + 46 > b.length || b.readUInt32LE(cd) !== CENTRAL_SIG) return null;

  const method = b.readUInt16LE(cd + 10);
  const crc = b.readUInt32LE(cd + 16);
  const compressedSize = b.readUInt32LE(cd + 20);
  const declaredSize = b.readUInt32LE(cd + 24);
  const nameLen = b.readUInt16LE(cd + 28);
  const localOffset = b.readUInt32LE(cd + 42);

  if (cd + 46 + nameLen > b.length) return null;
  if (b.subarray(cd + 46, cd + 46 + nameLen).toString('utf8') !== caps.name) return null;
  if (method !== 0 && method !== 8) return null;
  if (declaredSize > caps.maxEntry) return null;

  if (localOffset + 30 > b.length || b.readUInt32LE(localOffset) !== LOCAL_SIG) return null;
  const start = localOffset + 30 + b.readUInt16LE(localOffset + 26) + b.readUInt16LE(localOffset + 28);
  const end = start + compressedSize;
  if (end > b.length) return null;
  const raw = b.subarray(start, end);

  const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: caps.maxEntry });
  if (data.length !== declaredSize || data.length > caps.maxEntry) return null;
  if (crc32(data) !== crc) return null;
  return data.toString('utf8');
}

/** Reads the one allowed entry of an archive; never throws. */
export function readSingleEntry(bytes: Uint8Array, caps: ReadCaps): ReadResult {
  if (bytes.length > caps.maxArchive) return { ok: false };
  try {
    const text = readEntry(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), caps);
    return text === null ? { ok: false } : { ok: true, text };
  } catch {
    return { ok: false };
  }
}
