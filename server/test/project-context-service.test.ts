import { describe, it, expect, vi } from 'vitest';
import type { Agent, Skill } from '@devdigest/shared';
import { ProjectContextService } from '../src/modules/project-context/service.js';
import type {
  ContextAttachmentsPort,
  ContextFilesPort,
  ContextReadResult,
} from '../src/modules/project-context/ports.js';
import type { RepoRecord } from '../src/modules/repos/ports.js';
import { ConflictError, NotFoundError, ValidationError } from '../src/platform/errors.js';

/**
 * SPEC-01 Project Context — T5: ProjectContextService over in-memory fakes of
 * its ports (no fs, no DB, no LLM port among the deps → AC-49 by construction).
 */

const WS = 'ws-1';
const NOW = new Date('2026-12-09T10:00:00.000Z');
const DEFAULT_ROOTS = ['**/{specs,docs,insights}/**/*.md'];

function repo(id: string, clonePath: string | null): RepoRecord {
  return {
    id,
    workspaceId: WS,
    owner: 'o',
    name: id,
    fullName: `o/${id}`,
    defaultBranch: 'main',
    clonePath,
    lastPolledAt: null,
    createdBy: null,
    createdAt: NOW,
  };
}

/** A fake working-copy tree: root → relative path → text, or a refusal reason. */
type Tree = Record<string, Record<string, string | { reason: Exclude<ContextReadResult, { ok: true }>['reason'] }>>;

function makeFiles(tree: Tree) {
  const list = vi.fn<ContextFilesPort['list']>(async (root, opts) => {
    const entries = tree[root];
    if (!entries) return null;
    return Object.entries(entries)
      .filter(([path]) => opts.match(path))
      .map(([path, v]) => ({ path, sizeBytes: typeof v === 'string' ? v.length : 0 }));
  });
  const read = vi.fn<ContextFilesPort['read']>(async (root, rel) => {
    const v = tree[root]?.[rel];
    if (v === undefined) return { ok: false, reason: 'missing' };
    if (typeof v === 'string') return { ok: true, text: v };
    return { ok: false, reason: v.reason };
  });
  const files: ContextFilesPort = { list, read };
  return { files, list, read };
}

function makeAttachments(init: {
  agents?: Record<string, string[]>;
  skills?: Record<string, string[]>;
  usedBy?: Record<string, number>;
} = {}) {
  const agents = { ...(init.agents ?? {}) };
  const skills = { ...(init.skills ?? {}) };
  const setAgentPaths = vi.fn(async (id: string, paths: string[]) => {
    agents[id] = [...paths];
  });
  const setSkillPaths = vi.fn(async (id: string, paths: string[]) => {
    skills[id] = [...paths];
  });
  const attachments: ContextAttachmentsPort = {
    getAgentPaths: async (id) => agents[id] ?? [],
    setAgentPaths,
    getSkillPaths: async (id) => skills[id] ?? [],
    setSkillPaths,
    skillPathsFor: async (ids) => new Map(ids.map((id) => [id, skills[id] ?? []])),
    usedByAgents: async (_ws, paths) => new Map(paths.map((p) => [p, init.usedBy?.[p] ?? 0])),
  };
  return { attachments, agents, skills, setAgentPaths, setSkillPaths };
}

interface Opts {
  repos?: RepoRecord[];
  tree?: Tree;
  attach?: Parameters<typeof makeAttachments>[0];
  roots?: string[];
  effectiveSkills?: { id: string; name: string }[];
}

function makeService(o: Opts = {}) {
  const repos = o.repos ?? [repo('repo-a', '/clones/a')];
  const f = makeFiles(o.tree ?? {});
  const a = makeAttachments(o.attach);
  const service = new ProjectContextService({
    repos: { getById: async (ws, id) => (ws === WS ? repos.find((r) => r.id === id) : undefined) },
    agents: {
      getById: async (ws, id) => (ws === WS && id === 'agent-1' ? ({ id } as unknown as Agent) : undefined),
    },
    skills: {
      getById: async (ws, id) =>
        ws === WS && (o.effectiveSkills ?? []).some((s) => s.id === id) ? ({ id } as unknown as Skill) : undefined,
      effectiveForAgent: async () => (o.effectiveSkills ?? []) as unknown as Skill[],
    },
    attachments: a.attachments,
    files: f.files,
    countTokens: (text: string) => text.length,
    roots: o.roots ?? DEFAULT_ROOTS,
    now: () => NOW,
  });
  return { service, ...f, ...a };
}

describe('ProjectContextService.list', () => {
  it('lists type, tokens via countTokens, used_by, totals; sorted (AC-5, AC-7, AC-8, AC-9, AC-11, AC-65)', async () => {
    const { service, list } = makeService({
      tree: {
        '/clones/a': {
          'docs/b.md': 'bbbb',
          'insights/i.md': 'ii',
          'specs/s.md': 'sssssss',
          'src/ignored.md': 'xxxxxxxxxx',
          'README.md': 'nope',
        },
      },
      attach: { usedBy: { 'specs/s.md': 3, 'docs/b.md': 1 } },
    });
    const listing = await service.list(WS, 'repo-a');

    expect(listing.documents.map((d) => [d.path, d.type, d.tokens, d.used_by_agents])).toEqual([
      ['specs/s.md', 'specs', 7, 3],
      ['docs/b.md', 'docs', 4, 1],
      ['insights/i.md', 'insights', 2, 0],
    ]);
    expect(listing.documents[0]?.size_bytes).toBe(7);
    expect(listing.files_total).toBe(3);
    expect(listing.tokens_total).toBe(13);
    expect(listing.truncated).toBe(false);
    expect(listing.cloning).toBe(false);
    expect(listing.roots).toEqual(DEFAULT_ROOTS);
    expect(new Date(listing.scanned_at).getTime()).toBe(NOW.getTime());

    // Scans the repo's clone directory and never walks the folders the index skips (AC-3).
    const [root, opts] = list.mock.calls[0]!;
    expect(root).toBe('/clones/a');
    expect([...opts.excludedDirs]).toEqual(expect.arrayContaining(['node_modules', '.git', 'vendor']));
  });

  it('a document that cannot be read is listed with tokens null and left out of the total', async () => {
    const { service } = makeService({
      tree: { '/clones/a': { 'docs/ok.md': 'abc', 'docs/bin.md': { reason: 'unreadable' }, 'docs/big.md': { reason: 'over_limit' } } },
    });
    const listing = await service.list(WS, 'repo-a');
    const byPath = Object.fromEntries(listing.documents.map((d) => [d.path, d.tokens]));
    expect(byPath).toEqual({ 'docs/ok.md': 3, 'docs/bin.md': null, 'docs/big.md': null });
    expect(listing.files_total).toBe(3);
    expect(listing.tokens_total).toBe(3);
  });

  it('a custom-root document under no type folder is listed as docs (AC-70)', async () => {
    const { service } = makeService({
      roots: ['rfcs/**/*.md'],
      tree: { '/clones/a': { 'rfcs/a.md': 'rfc', 'docs/ignored.md': 'zzz' } },
    });
    const listing = await service.list(WS, 'repo-a');
    expect(listing.documents.map((d) => [d.path, d.type])).toEqual([['rfcs/a.md', 'docs']]);
    expect(listing.roots).toEqual(['rfcs/**/*.md']);
  });

  it('truncates at 1,000 documents (AC-66)', async () => {
    const entries: Record<string, string> = {};
    for (let i = 0; i < 1001; i++) entries[`docs/f${String(i).padStart(4, '0')}.md`] = 'x';
    const { service } = makeService({ tree: { '/clones/a': entries } });
    const listing = await service.list(WS, 'repo-a');
    expect(listing.documents).toHaveLength(1000);
    expect(listing.documents.at(-1)?.path).toBe('docs/f0999.md');
    expect(listing.truncated).toBe(true);
    expect(listing.files_total).toBe(1000);
    expect(listing.tokens_total).toBe(1000);
  });

  it('empty listing returns the roots in use (AC-16)', async () => {
    const { service } = makeService({ tree: { '/clones/a': { 'src/a.ts': 'x' } } });
    const listing = await service.list(WS, 'repo-a');
    expect(listing.documents).toEqual([]);
    expect(listing.files_total).toBe(0);
    expect(listing.tokens_total).toBe(0);
    expect(listing.roots).toEqual(DEFAULT_ROOTS);
    expect(listing.cloning).toBe(false);
  });

  it('cloning when clonePath is null: empty listing, no scan (AC-17)', async () => {
    const { service, list } = makeService({ repos: [repo('repo-a', null)] });
    const listing = await service.list(WS, 'repo-a');
    expect(listing.cloning).toBe(true);
    expect(listing.documents).toEqual([]);
    expect(listing.roots).toEqual(DEFAULT_ROOTS);
    expect(list).not.toHaveBeenCalled();
  });

  it('clone directory gone → ConflictError; foreign repo → NotFoundError', async () => {
    const gone = makeService({ tree: {} }); // list() returns null for an unknown root
    await expect(gone.service.list(WS, 'repo-a')).rejects.toBeInstanceOf(ConflictError);
    const { service } = makeService();
    await expect(service.list(WS, 'repo-zzz')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.list('other-ws', 'repo-a')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectContextService.document', () => {
  it('returns content, type, tokens and used_by for a listed path (AC-5, AC-11)', async () => {
    const { service } = makeService({
      tree: { '/clones/a': { 'specs/s.md': '# Spec' } },
      attach: { usedBy: { 'specs/s.md': 2 } },
    });
    expect(await service.document(WS, 'repo-a', 'specs/s.md')).toMatchObject({
      path: 'specs/s.md',
      type: 'specs',
      tokens: 6,
      content: '# Spec',
      used_by_agents: 2,
    });
  });

  it('NotFoundError for a path outside the roots (never read) and for an unreadable or gone file (AC-18)', async () => {
    const { service, read } = makeService({
      tree: { '/clones/a': { 'src/secret.md': 'x', 'docs/gone.md': { reason: 'missing' } } },
    });
    await expect(service.document(WS, 'repo-a', 'src/secret.md')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.document(WS, 'repo-a', '../etc/passwd.md')).rejects.toBeInstanceOf(NotFoundError);
    expect(read).not.toHaveBeenCalled();
    await expect(service.document(WS, 'repo-a', 'docs/gone.md')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.document(WS, 'repo-zzz', 'docs/gone.md')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectContextService attachments (AC-37)', () => {
  it('stores the ordered list and returns it; get returns the saved order', async () => {
    const { service } = makeService();
    expect(await service.setAgentPaths(WS, 'agent-1', ['specs/b.md', 'docs/a.md'])).toEqual({
      paths: ['specs/b.md', 'docs/a.md'],
    });
    expect(await service.getAgentPaths(WS, 'agent-1')).toEqual({ paths: ['specs/b.md', 'docs/a.md'] });
  });

  it('set with ../x.md rejects the whole request and keeps the previous paths', async () => {
    const { service, agents, setAgentPaths } = makeService({ attach: { agents: { 'agent-1': ['docs/old.md'] } } });
    const err = await service
      .setAgentPaths(WS, 'agent-1', ['docs/ok.md', 'docs/../x.md', '/abs.md'])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(JSON.stringify((err as ValidationError).details)).toContain('docs/../x.md');
    expect(JSON.stringify((err as ValidationError).details)).toContain('/abs.md');
    expect(setAgentPaths).not.toHaveBeenCalled();
    expect(agents['agent-1']).toEqual(['docs/old.md']);
  });

  it('validates against the current roots', async () => {
    const { service } = makeService({ roots: ['rfcs/**/*.md'], effectiveSkills: [{ id: 'skill-1', name: 's' }] });
    await expect(service.setSkillPaths(WS, 'skill-1', ['docs/a.md'])).rejects.toBeInstanceOf(ValidationError);
    expect(await service.setSkillPaths(WS, 'skill-1', ['rfcs/a.md'])).toEqual({ paths: ['rfcs/a.md'] });
  });

  it('a foreign agent or skill is NotFoundError and nothing is written', async () => {
    const { service, setAgentPaths, setSkillPaths } = makeService();
    await expect(service.getAgentPaths(WS, 'agent-x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setAgentPaths(WS, 'agent-x', ['docs/a.md'])).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setAgentPaths('other-ws', 'agent-1', ['docs/a.md'])).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.getSkillPaths(WS, 'skill-x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setSkillPaths(WS, 'skill-x', ['docs/a.md'])).rejects.toBeInstanceOf(NotFoundError);
    expect(setAgentPaths).not.toHaveBeenCalled();
    expect(setSkillPaths).not.toHaveBeenCalled();
  });
});

describe('ProjectContextService.forRun', () => {
  const skills = [
    { id: 'skill-1', name: 'sk1' },
    { id: 'skill-2', name: 'sk2' },
  ];

  it('orders agent → skills in agent order, keeps a duplicate once at its first position (AC-40, AC-60)', async () => {
    const { service } = makeService({
      effectiveSkills: skills,
      attach: {
        agents: { 'agent-1': ['docs/a.md', 'specs/b.md'] },
        skills: { 'skill-1': ['specs/b.md', 'docs/c.md'], 'skill-2': ['docs/a.md', 'docs/d.md'] },
      },
      tree: { '/clones/a': { 'docs/a.md': 'aa', 'specs/b.md': 'bbb', 'docs/c.md': 'c', 'docs/d.md': 'dddd' } },
    });
    const { docs, skipped } = await service.forRun(WS, 'repo-a', 'agent-1');
    expect(docs.map((d) => d.path)).toEqual(['docs/a.md', 'specs/b.md', 'docs/c.md', 'docs/d.md']);
    expect(docs[0]).toMatchObject({ from: 'agent', text: 'aa' });
    expect(docs[1]).toMatchObject({ from: 'agent' });
    expect(docs[2]).toMatchObject({ from: 'skill', skillName: 'sk1' });
    expect(docs[3]).toMatchObject({ from: 'skill', skillName: 'sk2' });
    // Per-document tokens equal the listing number: countTokens(raw text) (cost transparency).
    expect(docs.map((d) => d.tokens)).toEqual([2, 3, 1, 4]);
    expect(skipped).toEqual([]);
  });

  it('records missing / over_limit / unreadable / not_file / outside_repo and keeps the readable docs (AC-44, AC-50, AC-62)', async () => {
    const big = 'x'.repeat(100_000);
    const { service } = makeService({
      attach: {
        agents: {
          'agent-1': [
            'docs/ok1.md',
            'docs/gone.md',
            'docs/huge.md',
            'docs/bin.md',
            'docs/dir.md',
            'docs/link.md',
            'docs/ok2.md',
            'docs/ok3.md',
          ],
        },
      },
      tree: {
        '/clones/a': {
          'docs/ok1.md': big,
          'docs/huge.md': { reason: 'over_limit' },
          'docs/bin.md': { reason: 'unreadable' },
          'docs/dir.md': { reason: 'not_file' },
          'docs/link.md': { reason: 'outside_repo' },
          'docs/ok2.md': big,
          'docs/ok3.md': big,
        },
      },
    });
    const { docs, skipped } = await service.forRun(WS, 'repo-a', 'agent-1');
    // No section budget: all three large readable documents go in.
    expect(docs.map((d) => d.path)).toEqual(['docs/ok1.md', 'docs/ok2.md', 'docs/ok3.md']);
    expect(skipped).toEqual([
      { path: 'docs/gone.md', reason: 'missing' },
      { path: 'docs/huge.md', reason: 'over_limit' },
      { path: 'docs/bin.md', reason: 'unreadable' },
      { path: 'docs/dir.md', reason: 'not_file' },
      { path: 'docs/link.md', reason: 'outside_repo' },
    ]);
  });

  it('resolves paths against the given repository, not another one (AC-61)', async () => {
    const { service, read } = makeService({
      repos: [repo('repo-a', '/clones/a'), repo('repo-b', '/clones/b')],
      attach: { agents: { 'agent-1': ['docs/only-a.md', 'docs/both.md'] } },
      tree: {
        '/clones/a': { 'docs/only-a.md': 'from A', 'docs/both.md': 'A both' },
        '/clones/b': { 'docs/both.md': 'B both' },
      },
    });
    const b = await service.forRun(WS, 'repo-b', 'agent-1');
    expect(b.docs.map((d) => [d.path, d.text])).toEqual([['docs/both.md', 'B both']]);
    expect(b.skipped).toEqual([{ path: 'docs/only-a.md', reason: 'missing' }]);
    expect(read.mock.calls.every(([root]) => root === '/clones/b')).toBe(true);

    const a = await service.forRun(WS, 'repo-a', 'agent-1');
    expect(a.docs.map((d) => d.text)).toEqual(['from A', 'A both']);
    expect(a.skipped).toEqual([]);
  });

  it('no clone: every attached path is skipped as missing and nothing is read', async () => {
    const { service, read } = makeService({
      repos: [repo('repo-a', null)],
      effectiveSkills: skills,
      attach: { agents: { 'agent-1': ['docs/a.md'] }, skills: { 'skill-1': ['docs/b.md', 'docs/a.md'] } },
    });
    const { docs, skipped } = await service.forRun(WS, 'repo-a', 'agent-1');
    expect(docs).toEqual([]);
    expect(skipped).toEqual([
      { path: 'docs/a.md', reason: 'missing' },
      { path: 'docs/b.md', reason: 'missing' },
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it('nothing attached → empty result, no reads (AC-48 input)', async () => {
    const { service, read } = makeService({ effectiveSkills: skills, tree: { '/clones/a': { 'docs/a.md': 'x' } } });
    expect(await service.forRun(WS, 'repo-a', 'agent-1')).toEqual({ docs: [], skipped: [] });
    expect(read).not.toHaveBeenCalled();
  });
});
