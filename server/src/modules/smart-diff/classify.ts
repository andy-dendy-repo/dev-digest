import type { SmartDiffRole } from '@devdigest/shared';
import { CLASSIFY_RULES } from './constants.js';

const escapeLiteral = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** One path segment: `*` stays inside the segment. */
const segmentToSource = (segment: string): string =>
  segment.split('*').map(escapeLiteral).join('[^/]*');

interface CompiledGlob {
  basenameOnly: boolean;
  re: RegExp;
}

/**
 * Compile a glob to a linear regex (no nested quantifiers over overlapping classes).
 * No `/` → basename match at any depth; otherwise anchored at the repo root, where `**` is
 * zero or more whole segments.
 */
function globToRegExp(glob: string): CompiledGlob {
  if (!glob.includes('/')) {
    return { basenameOnly: true, re: new RegExp(`^${segmentToSource(glob)}$`) };
  }
  const segments = glob.split('/');
  let source = '';
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '**') source += last ? '.*' : '(?:[^/]+/)*';
    else source += segmentToSource(segment) + (last ? '' : '/');
  });
  return { basenameOnly: false, re: new RegExp(`^${source}$`) };
}

const COMPILED = CLASSIFY_RULES.map((rule) => ({
  role: rule.role,
  globs: rule.globs.map(globToRegExp),
}));

/** Role of a changed file. Pure: path in, role out; first matching rule wins, `core` otherwise. */
export function classifyFile(path: string): SmartDiffRole {
  const base = path.slice(path.lastIndexOf('/') + 1);
  for (const rule of COMPILED) {
    if (rule.globs.some((g) => g.re.test(g.basenameOnly ? base : path))) return rule.role;
  }
  return 'core';
}
