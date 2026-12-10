import { z } from 'zod';

/**
 * Project Context — pure domain (Domain ring): search roots as globs, the
 * document type derived from a path, attach-path validation, ordering, cap and
 * de-duplication. No I/O, no dependencies beyond zod.
 */

export type DocType = 'specs' | 'docs' | 'insights';

/** Default search roots: any `.md` under a specs/, docs/ or insights/ folder. */
export const DEFAULT_CONTEXT_ROOTS: readonly string[] = ['**/{specs,docs,insights}/**/*.md'];

/** A listing shows at most this many documents (AC-66). */
export const CONTEXT_LISTING_CAP = 1000;

/** Listing order of the document types (AC-65). */
export const DOC_TYPE_ORDER = ['specs', 'docs', 'insights'] as const satisfies readonly DocType[];

const MAX_ATTACHED_PATHS = 200;
const MAX_PATH_CHARS = 512;

/** Split a comma-separated root list at top-level commas only (outside `{}`). */
export function splitRoots(raw: string): string[] {
  const roots: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of raw) {
    if (ch === '{') depth++;
    else if (ch === '}' && depth > 0) depth--;
    if (ch === ',' && depth === 0) {
      roots.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  roots.push(current);
  return roots.map((r) => r.trim()).filter((r) => r.length > 0);
}

const REGEX_SPECIAL = /[.+^$()|[\]\\{}]/;

/** Translate one glob (`**`, `*`, `?`, `{a,b}`) to an anchored RegExp. Everything else is literal. */
function globToRegExp(glob: string): RegExp {
  let out = '';
  let braceDepth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      braceDepth++;
      out += '(?:';
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      out += ')';
    } else if (ch === ',' && braceDepth > 0) {
      out += '|';
    } else if (REGEX_SPECIAL.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  while (braceDepth-- > 0) out += ')';
  return new RegExp(`^${out}$`);
}

export function compileRoots(roots: readonly string[]): RegExp[] {
  return roots.map(globToRegExp);
}

export function matchesRoots(path: string, roots: readonly string[]): boolean {
  return compileRoots(roots).some((re) => re.test(path));
}

/** Deepest directory segment that is a type folder; `docs` when there is none (AC-4, AC-70). */
export function docTypeOf(path: string): DocType {
  const dirs = path.split('/').slice(0, -1);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const seg = dirs[i]!;
    if ((DOC_TYPE_ORDER as readonly string[]).includes(seg)) return seg as DocType;
  }
  return 'docs';
}

function isValidAttachPath(path: string, compiled: RegExp[]): boolean {
  if (path.length === 0 || path.includes('\0') || path.includes('\\') || path.startsWith('/')) return false;
  if (path.split('/').some((seg) => seg === '.' || seg === '..' || seg === '')) return false;
  if (!path.endsWith('.md')) return false;
  return compiled.some((re) => re.test(path));
}

/** The paths that may not be attached, in input order (AC-37). Empty means all are valid. */
export function validateAttachPaths(paths: readonly string[], roots: readonly string[]): string[] {
  const compiled = compileRoots(roots);
  return paths.filter((p) => !isValidAttachPath(p, compiled));
}

/** Sort by type order, then path; cap at CONTEXT_LISTING_CAP (AC-65, AC-66). */
export function sortDocuments<T extends { path: string; type: DocType }>(
  docs: readonly T[],
): { documents: T[]; truncated: boolean } {
  const rank = (t: DocType) => DOC_TYPE_ORDER.indexOf(t);
  const sorted = [...docs].sort(
    (a, b) => rank(a.type) - rank(b.type) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  return {
    documents: sorted.slice(0, CONTEXT_LISTING_CAP),
    truncated: sorted.length > CONTEXT_LISTING_CAP,
  };
}

/** Drop later duplicates; the first position wins (AC-60). */
export function dedupeFirst<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/** PUT body of an agent's or skill's attachments. Strict against mass assignment. */
export const SetContextAttachmentsBody = z
  .object({
    paths: z
      .array(z.string().max(MAX_PATH_CHARS))
      .max(MAX_ATTACHED_PATHS)
      .refine((p) => new Set(p).size === p.length, { message: 'paths must be unique' }),
  })
  .strict();
export type SetContextAttachmentsBody = z.infer<typeof SetContextAttachmentsBody>;
