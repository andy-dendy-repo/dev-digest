import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The half of the transport boundary dependency-cruiser cannot see.
 *
 * `.dependency-cruiser.cjs` forbids a tool from importing `node:http`, undici
 * or anything like it — but `fetch` is a global, not an import, so a tool could
 * call the API directly and the layer check would still pass. This test closes
 * that gap by reading the source. Delete one and the other stops meaning
 * anything; they are a pair.
 */

const TOOLS_DIR = fileURLToPath(new URL('../src/tools/', import.meta.url));
const FORBIDDEN = [/\bfetch\s*\(/, /\bnew\s+Request\s*\(/, /\bnew\s+WebSocket\s*\(/, /\bEventSource\b/];

describe('src/tools performs no I/O of its own', () => {
  const files = readdirSync(TOOLS_DIR).filter((f) => f.endsWith('.ts'));

  it('finds the tool sources (a moved folder must not silently pass)', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(files)('%s does not reach for the network', (file) => {
    const source = readFileSync(join(TOOLS_DIR, file), 'utf8');
    for (const pattern of FORBIDDEN) {
      expect(
        pattern.test(source),
        `${file} matches ${pattern}. HTTP belongs in src/api/client.ts — a tool receives an ApiClient.`,
      ).toBe(false);
    }
  });

  it('only src/api/client.ts calls fetch', () => {
    const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
    const callers: string[] = [];
    const walk = (dir: string, prefix = ''): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(join(dir, entry.name), rel);
        else if (entry.name.endsWith('.ts')) {
          if (/\bfetch\s*\(/.test(readFileSync(join(dir, entry.name), 'utf8'))) callers.push(rel);
        }
      }
    };
    walk(srcDir);
    expect(callers).toEqual(['api/client.ts']);
  });
});
