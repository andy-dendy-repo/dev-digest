export const meta = {
  name: 'sdd-build',
  description: 'SDD build loop: per slice implement → architecture review ⇄ fix rounds → commit; then plan-verifier ⇄ gap fixes; then docs',
  whenToUse: 'Started by the /sdd skill after the user approved the spec and the plan. Not for direct use.',
  phases: [
    { title: 'Build', detail: 'test-writer for [TDD] tasks, then implementer — one slice at a time' },
    { title: 'Architecture review', detail: 'architecture-reviewer ⇄ implementer fix rounds until no verified blocker/major' },
    { title: 'Verify', detail: 'plan-verifier ⇄ implementer / test-writer gap fixes' },
    { title: 'Docs', detail: 'doc-writer: how it works now' },
  ],
}

// ---------------------------------------------------------------------------
// args (built by .claude/skills/sdd/SKILL.md):
// {
//   spec: 'specs/2026-12-09-foo.md', plan: 'specs/2026-12-09-foo.plan.md',
//   branch: 'feat/foo',
//   base: '<sha of the spec+plan commit — the feature range is base...HEAD>',
//   scope: 'foo',                                // conventional-commit scope
//   slices: [{ id: 'S1', title: '...', tasks: ['T1','T2'], tdd: ['T2'] }],  // remaining slices only
//   from: 'build' | 'verify' | 'docs',           // default 'build'
//   verifyTasks: ['T1','T2'],                    // optional: verify only these tasks (stacked branches); default: whole plan
//   maxReviewRounds: 3, maxVerifyRounds: 2, docs: true,
//   coAuthor: 'Co-Authored-By: ...'              // commit trailer from the main session
// }
// Every run starts from the live git state (HEAD, clean tree), so a new run after a human decision
// reviews only what it builds. Resume (resumeFromRunId) is only for a run that died mid-step.
// ---------------------------------------------------------------------------
const A = args || {}
const FROM = A.from || 'build'
if (!A.plan || !A.spec || !A.branch || !A.base) throw new Error('sdd-build: args.spec, args.plan, args.branch and args.base are required')
if (!['build', 'verify', 'docs'].includes(FROM)) throw new Error(`sdd-build: args.from must be build, verify or docs (got ${FROM})`)
const slices = A.slices || []
if (FROM === 'build' && !slices.length) throw new Error('sdd-build: args.slices is empty')
for (const s of slices) {
  if (!s.id || !s.title || !(s.tasks || []).length) throw new Error(`sdd-build: slice ${s.id || '?'} needs id, title and at least one task`)
}
const MAX_REVIEW = A.maxReviewRounds ?? 3
const MAX_VERIFY = A.maxVerifyRounds ?? 2
const SCOPE = A.scope || 'sdd'

const FILES = { type: 'array', items: { type: 'string' }, description: 'Every repo-relative path you created, changed or deleted — including rsync and generated output' }
const IMPL = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'partial', 'blocked', 'clarification'] },
    summary: { type: 'string' },
    files_changed: FILES,
    checks_failed: { type: 'array', items: { type: 'string' }, description: 'Checks that are red. Not checks skipped because Docker or dependencies are missing' },
    deviations: { type: 'array', items: { type: 'string' } },
    not_done: { type: 'array', items: { type: 'string' } },
    insight_candidates: { type: 'array', items: { type: 'string' } },
    report: { type: 'string', description: 'The full report in your output template' },
  },
  required: ['status', 'summary', 'files_changed', 'checks_failed', 'deviations', 'not_done', 'insight_candidates', 'report'],
}
const TESTS = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked', 'clarification'] },
    summary: { type: 'string' },
    files_changed: FILES,
    bugs_found: { type: 'array', items: { type: 'string' } },
    needs_from_implementer: { type: 'array', items: { type: 'string' }, description: 'Production-code changes the tests need (test ids, exports, mocks)' },
    insight_candidates: { type: 'array', items: { type: 'string' } },
    report: { type: 'string' },
  },
  required: ['status', 'summary', 'files_changed', 'bugs_found', 'needs_from_implementer', 'insight_candidates', 'report'],
}
const REVIEW = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['clean', 'findings', 'clarification'] },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          kind: { type: 'string', enum: ['verified', 'suspected', 'pre-existing'] },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          rule: { type: 'string' },
          where: { type: 'string', description: 'path:line' },
          fix: { type: 'string' },
        },
        required: ['id', 'title', 'kind', 'severity', 'rule', 'where', 'fix'],
      },
    },
    fitness_failed: { type: 'array', items: { type: 'string' }, description: 'Fitness functions that fail because of this range. Not failures that already exist at the range start, not checks you could not run' },
    not_verifiable: { type: 'array', items: { type: 'string' }, description: 'Fitness functions you could not run, with the reason' },
    report: { type: 'string', description: 'The full review in your output template' },
  },
  required: ['verdict', 'findings', 'fitness_failed', 'not_verifiable', 'report'],
}
const VERIFY = {
  type: 'object',
  properties: {
    requirements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['met', 'partial', 'not_met', 'not_verifiable', 'not_planned'] },
          evidence: { type: 'string' },
        },
        required: ['id', 'status', 'evidence'],
      },
    },
    gaps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Requirement id (R<step>…, AC-<n>)' },
          task: { type: 'string', description: 'The plan task T<n> that owns it (traceability matrix), or "none"' },
          what: { type: 'string' },
          owner: { type: 'string', enum: ['implementer', 'test-writer', 'human'] },
        },
        required: ['id', 'task', 'what', 'owner'],
      },
    },
    unplanned_changes: { type: 'array', items: { type: 'string' } },
    report: { type: 'string', description: 'The full verification in your output template' },
  },
  required: ['requirements', 'gaps', 'unplanned_changes', 'report'],
}
const DOCS = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked', 'clarification'] },
    files_changed: FILES,
    pages: { type: 'array', items: { type: 'string' } },
    suggested_edits: { type: 'array', items: { type: 'string' }, description: 'Edits outside your folders (README, AGENTS.md, …) for the human' },
    report: { type: 'string' },
  },
  required: ['status', 'files_changed', 'pages', 'suggested_edits', 'report'],
}
const GIT_STATE = {
  type: 'object',
  properties: {
    branch: { type: 'string' },
    head: { type: 'string' },
    dirty: { type: 'array', items: { type: 'string' } },
    changed: { type: 'array', items: { type: 'string' } },
  },
  required: ['branch', 'head', 'dirty', 'changed'],
}
const COMMIT = {
  type: 'object',
  properties: {
    committed: { type: 'boolean' },
    sha: { type: 'string', description: 'Full HEAD sha after the step' },
    leftover: { type: 'array', items: { type: 'string' }, description: 'Changed paths not in the expected list' },
    error: { type: 'string' },
  },
  required: ['committed', 'sha', 'leftover'],
}

const ctx = `Spec: ${A.spec}\nPlan: ${A.plan}\nBranch: ${A.branch}`
const insights = []
const advisories = new Map() // minor / suspected architecture findings: reported once, never looped on
const unverifiable = new Set()
const history = []
let head = A.base

function stop(stage, detail) {
  log(`needs human at ${stage}`)
  return { status: 'needs_human', stage, detail, head, history, advisories: [...advisories.values()], unverifiable: [...unverifiable], insights }
}
const uniq = (xs) => [...new Set((xs || []).filter(Boolean))]
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim()
const implProblem = (r) =>
  !r ? 'agent died' : r.status !== 'done' ? `status: ${r.status}` : (r.checks_failed || []).length ? `checks red: ${r.checks_failed.join('; ')}` : null

// Read-only git step.
function gitState(label, phaseName) {
  return agent(
    `Read-only git step of the /sdd build workflow. In the repository root, run exactly these and report:
- branch: \`git rev-parse --abbrev-ref HEAD\`
- head: \`git rev-parse HEAD\`
- dirty: each path from \`git status --porcelain -uall\` (path only; for a rename, the new path)
- changed: each line of \`git diff --name-only ${A.base}...HEAD\`
Change nothing.`,
    { label, phase: phaseName, schema: GIT_STATE, model: 'haiku', effort: 'low' },
  )
}

// The orchestrator's git step: agents never commit. Commits exactly the paths the step's agents reported.
async function commit(message, label, expected, phaseName) {
  const files = uniq(expected)
  const r = await agent(
    `You are the git step of the /sdd build workflow. In the repository root:
1. \`git rev-parse --abbrev-ref HEAD\` must print \`${A.branch}\`. Otherwise change nothing; return committed=false with error.
2. \`git status --porcelain -uall\` → the changed paths (for a rename, both paths). None → return committed=false, leftover=[], sha=\`git rev-parse HEAD\`.
3. Expected paths (reported by this step's agents):
${files.length ? files.map((f) => `   - ${f}`).join('\n') : '   (none)'}
   Every changed path not in that list goes to leftover. If leftover is not empty: change nothing; return committed=false and leftover.
4. If a changed path is a secret — \`.env\` or \`.env.*\` (except \`.env.example\`, \`.env.sample\`, \`.env.template\`), \`*.pem\`, \`*.key\`, \`id_rsa*\` — or lies under \`node_modules/\` or \`server/clones/\`: change nothing; return committed=false with the paths in error.
5. \`git add -A -- <each changed path, single-quoted>\`, then run this exactly (the quoted heredoc keeps the message literal):
git commit -F - <<'SDD_COMMIT_MSG'
${oneLine(message)}

${A.coAuthor || ''}
SDD_COMMIT_MSG
6. Return committed=true, leftover=[] and the new \`git rev-parse HEAD\`.
Never push, amend, rebase, switch branches, stash or pass --no-verify.`,
    { label, phase: phaseName, schema: COMMIT, model: 'haiku', effort: 'low' },
  )
  if (!r) return { ok: false, error: 'git step died' }
  if ((r.leftover || []).length) return { ok: false, error: 'files changed that no agent reported (edited during the run, or missed by the agent)', leftover: r.leftover }
  if (!r.committed && r.error) return { ok: false, error: r.error }
  head = r.sha || head
  history.push({ step: label, committed: r.committed, sha: head })
  return { ok: true }
}

const blockingOf = (rev) =>
  (rev.findings || []).filter((f) => f.kind === 'verified' && (f.severity === 'blocker' || f.severity === 'major'))

// Architecture review ⇄ fix rounds over <from>...HEAD. Returns null when clean, or a stop() object.
async function reviewLoop(from, name, tasks) {
  const P = 'Architecture review'
  let prevKeys = null
  for (let round = 0; ; round++) {
    const rev = await agent(
      `${ctx}\nReview the range \`${from}...HEAD\` (${name}). Use the plan's *Architecture review hotspots*.
Return your normal report in \`report\` and every finding in \`findings\` (kind: verified / suspected / pre-existing).
\`fitness_failed\`: only fitness functions that fail because of this range (they pass at \`${from}\`). A failure that already exists at \`${from}\` is a pre-existing finding; a check you could not run goes to \`not_verifiable\`.`,
      { agentType: 'architecture-reviewer', label: `review:${name}#${round + 1}`, phase: P, schema: REVIEW },
    )
    if (!rev) return stop('architecture-review', { name, error: 'reviewer died' })
    if (rev.verdict === 'clarification') return stop('architecture-review', { name, review: rev.report })
    const blocking = blockingOf(rev)
    for (const f of rev.findings || []) {
      if (!blocking.includes(f) && f.kind !== 'pre-existing') advisories.set(`${f.rule}|${f.where}`, { name, ...f })
    }
    for (const c of rev.not_verifiable || []) unverifiable.add(c)
    const fitness = rev.fitness_failed || []
    history.push({ step: `review ${name} #${round + 1}`, blocking: blocking.length, fitness_failed: fitness })
    if (!blocking.length && !fitness.length) {
      log(`${name}: architecture clean after ${round} fix round(s)`)
      return null
    }
    const keys = new Set([...blocking.map((f) => `${f.rule}|${f.where}`), ...fitness.map((c) => `fitness|${c}`)])
    if (round >= MAX_REVIEW) return stop('architecture-review', { name, reason: `still failing after ${MAX_REVIEW} fix rounds`, findings: blocking, fitness_failed: fitness, review: rev.report })
    if (prevKeys && keys.size >= prevKeys.size && [...keys].every((k) => prevKeys.has(k)))
      return stop('architecture-review', { name, reason: 'no progress: the same findings came back after a fix round', findings: blocking, fitness_failed: fitness, review: rev.report })
    prevKeys = keys

    log(`${name}: ${blocking.length} finding(s), ${fitness.length} failing check(s) — fix round ${round + 1}/${MAX_REVIEW}`)
    const list = blocking.map((f) => `- [${f.id}] ${f.title} · ${f.severity} · ${f.where}\n  Rule: ${f.rule}\n  Proposed fix: ${f.fix}`).join('\n')
    const failed = fitness.map((c) => `- fitness function fails: ${c}`).join('\n')
    const fix = await agent(
      `${ctx}\nTasks: ${tasks.join(', ')} (already implemented).\nArchitecture-review fix round ${round + 1} for ${name}. Fix only these, then rerun the module checks:\n${list}\n${failed}\n\nEach *Proposed fix* is the reviewer's proposal, not an order. If a fix needs something the plan doesn't allow (a file the plan doesn't name, a different design, a contract change), stop and report Blocked with options instead.`,
      { agentType: 'implementer', label: `fix:${name}#${round + 1}`, phase: P, schema: IMPL },
    )
    const bad = implProblem(fix)
    if (bad) return stop('architecture-fix', { name, reason: bad, impl: fix && fix.report })
    insights.push(...(fix.insight_candidates || []))
    const c = await commit(`refactor(${SCOPE}): address architecture review of ${name} (round ${round + 1})`, `commit:fix-${name}#${round + 1}`, fix.files_changed, P)
    if (!c.ok) return stop('commit', c)
  }
}

// ---------------------------------------------------------------- Preflight
const start = await gitState('git:start', FROM === 'build' ? 'Build' : FROM === 'verify' ? 'Verify' : 'Docs')
if (!start) return stop('preflight', { error: 'git step died' })
if (start.branch !== A.branch) return stop('preflight', { reason: `on branch ${start.branch}, expected ${A.branch}` })
if ((start.dirty || []).length) return stop('preflight', { reason: 'working tree is not clean — commit or stash first', dirty: start.dirty })
head = start.head

// ---------------------------------------------------------------- Build
if (FROM === 'build') {
  for (const s of slices) {
    phase('Build')
    const sliceBase = head
    const tasks = s.tasks
    const tdd = s.tdd || []
    let tw = null
    if (tdd.length) {
      tw = await agent(
        `${ctx}\nWrite the failing tests first for the [TDD] tasks ${tdd.join(', ')} of slice ${s.id} (${s.title}). Derive cases from their ACs. They must fail now for the right reason (Red by design).`,
        { agentType: 'test-writer', label: `tdd:${s.id}`, phase: 'Build', schema: TESTS },
      )
      if (!tw || tw.status !== 'done') return stop('tdd', { slice: s.id, report: tw && tw.report })
      insights.push(...(tw.insight_candidates || []))
    }
    const needs = tw && (tw.needs_from_implementer || []).length ? `\ntest-writer needs these from the production code:\n${tw.needs_from_implementer.map((n) => `- ${n}`).join('\n')}` : ''
    const impl = await agent(
      `${ctx}\nImplement slice ${s.id} — ${s.title}: tasks ${tasks.join(', ')}.${tdd.length ? ` Failing tests for ${tdd.join(', ')} already exist (written by test-writer): make them pass, don't weaken them.` : ''}${needs}`,
      { agentType: 'implementer', label: `impl:${s.id}`, phase: 'Build', schema: IMPL },
    )
    const bad = implProblem(impl)
    if (bad) return stop('implement', { slice: s.id, reason: bad, report: impl && impl.report })
    insights.push(...(impl.insight_candidates || []))
    history.push({ step: `implement ${s.id}`, deviations: impl.deviations, not_done: impl.not_done })

    const c = await commit(`feat(${SCOPE}): ${s.title} (${tasks.join(', ')})`, `commit:${s.id}`, [...((tw && tw.files_changed) || []), ...impl.files_changed], 'Build')
    if (!c.ok) return stop('commit', { slice: s.id, ...c })

    const r = await reviewLoop(sliceBase, `slice ${s.id}`, tasks)
    if (r) return r
  }
}

// ---------------------------------------------------------------- Verify
let verification = null
if (FROM === 'build' || FROM === 'verify') {
  const P = 'Verify'
  const scope = (A.verifyTasks || []).length
    ? `Verify tasks ${A.verifyTasks.join(', ')} (task range) and the ACs they claim`
    : 'Verify the whole plan (its final Verify task) and every AC of the spec'
  for (let round = 0; ; round++) {
    const ver = await agent(
      `${ctx}\n${scope} against the code at HEAD. Range: \`${A.base}...HEAD\`. Changes to the spec and plan files themselves are expected.
Return your normal report in \`report\`. Put every open item in \`gaps\`, with \`task\` = the plan task (T<n>) that owns it from the traceability matrix, or "none", and an owner: implementer = production code, test-writer = a missing or weak test, human = a Human action, an item no task covers, or anything outside the agents' rights. An AC the plan left out (Not planned) is a requirement row with status not_planned, not a gap.`,
      { agentType: 'plan-verifier', label: `verify#${round + 1}`, phase: P, schema: VERIFY },
    )
    if (!ver) return stop('verify', { error: 'plan-verifier died' })
    verification = ver
    const isTask = (t) => /^T\d+$/.test(String(t || '').trim())
    const open = (ver.gaps || []).filter((g) => g.owner !== 'human' && isTask(g.task))
    history.push({ step: `verify #${round + 1}`, open: open.length, human: (ver.gaps || []).length - open.length })
    if (!open.length) break
    if (round >= MAX_VERIFY) return stop('verify', { reason: `gaps left after ${MAX_VERIFY} fix rounds`, gaps: ver.gaps, report: ver.report })

    const verifyBase = head
    const code = open.filter((g) => g.owner === 'implementer')
    const tests = open.filter((g) => g.owner === 'test-writer')
    const fmt = (gs) => gs.map((g) => `- ${g.id} (${g.task}): ${g.what}`).join('\n')
    const tasksOf = (gs) => uniq(gs.map((g) => g.task.trim()))
    log(`verify round ${round + 1}: ${code.length} code gap(s), ${tests.length} test gap(s)`)
    const expected = []
    let codeChanged = false
    if (code.length) {
      const fix = await agent(`${ctx}\nTasks: ${tasksOf(code).join(', ')}.\nplan-verifier reported these gaps. Close them, rerun the checks:\n${fmt(code)}`,
        { agentType: 'implementer', label: `gap-fix#${round + 1}`, phase: P, schema: IMPL })
      const bad = implProblem(fix)
      if (bad) return stop('gap-fix', { reason: bad, report: fix && fix.report })
      insights.push(...(fix.insight_candidates || []))
      expected.push(...fix.files_changed)
      codeChanged = true
    }
    if (tests.length) {
      const tw = await agent(`${ctx}\nTasks: ${tasksOf(tests).join(', ')}.\nplan-verifier reported these missing or weak tests. Write or strengthen them and prove each can fail:\n${fmt(tests)}`,
        { agentType: 'test-writer', label: `test-gap#${round + 1}`, phase: P, schema: TESTS })
      if (!tw || tw.status !== 'done') return stop('test-gap', { report: tw && tw.report })
      if ((tw.bugs_found || []).length) return stop('test-gap', { reason: 'new tests found bugs in production code', bugs: tw.bugs_found, report: tw.report })
      insights.push(...(tw.insight_candidates || []))
      expected.push(...tw.files_changed)
      if ((tw.needs_from_implementer || []).length) {
        const fix = await agent(
          `${ctx}\nTasks: ${tasksOf(tests).join(', ')}.\ntest-writer added tests for these gaps and needs these production-code changes to make them pass:\n${tw.needs_from_implementer.map((n) => `- ${n}`).join('\n')}\nMake only those changes; don't weaken the tests. Rerun the checks.`,
          { agentType: 'implementer', label: `test-needs#${round + 1}`, phase: P, schema: IMPL })
        const bad = implProblem(fix)
        if (bad) return stop('test-needs', { reason: bad, report: fix && fix.report })
        insights.push(...(fix.insight_candidates || []))
        expected.push(...fix.files_changed)
        codeChanged = true
      }
    }
    const c = await commit(`fix(${SCOPE}): close plan-verifier gaps (round ${round + 1})`, `commit:gaps#${round + 1}`, expected, P)
    if (!c.ok) return stop('commit', c)
    if (codeChanged) {
      const r = await reviewLoop(verifyBase, `gap fixes #${round + 1}`, uniq([...tasksOf(code), ...tasksOf(tests)]))
      if (r) return r
    }
  }
}

// ---------------------------------------------------------------- Docs
let docs = null
if (A.docs !== false) {
  phase('Docs')
  const st = await gitState('git:docs', 'Docs')
  if (!st) return stop('docs', { error: 'git step died' })
  const files = (st.changed || []).filter((f) => f !== A.spec && f !== A.plan)
  const d = await agent(
    `${ctx}\nDocument the feature as implemented on this branch: how it works now, diagrams, and an ADR for each decision in the plan's *Decisions* that is worth one.\nFiles the feature changed (read them; you have no git):\n${files.map((f) => `- ${f}`).join('\n')}`,
    { agentType: 'doc-writer', label: 'docs', phase: 'Docs', schema: DOCS },
  )
  if (!d || d.status !== 'done') return stop('docs', { report: d && d.report })
  const c = await commit(`docs(${SCOPE}): document ${SCOPE}`, 'commit:docs', d.files_changed, 'Docs')
  if (!c.ok) return stop('commit', c)
  docs = { pages: d.pages, suggested_edits: d.suggested_edits, report: d.report }
}

return {
  status: 'done',
  head,
  history,
  verification: verification && {
    requirements: verification.requirements,
    human_gaps: (verification.gaps || []).filter((g) => g.owner === 'human' || !/^T\d+$/.test(String(g.task || '').trim())),
    unplanned_changes: verification.unplanned_changes,
    report: verification.report,
  },
  advisories: [...advisories.values()],
  unverifiable: [...unverifiable],
  insights,
  docs,
}
