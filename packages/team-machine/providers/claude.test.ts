import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HarnessScript, ScriptContext } from 'team-machine'
import agy from './agy'
import claude, { claudeUsageFromCapture, runProcess } from './claude'
import codex from './codex'
import grok, { encodeGrokSessionGroup } from './grok'
import muse from './muse'

const fixture = (name: string) => readFileSync(join(import.meta.dir, '../../../tests/fixtures/account-usage', name), 'utf8')
const render = (fiveHour: number, week: number) =>
  JSON.stringify({ rate_limits: { five_hour: { used_percentage: fiveHour, resets_at: 1791421200 }, seven_day: { used_percentage: week, resets_at: 1791846000 } } })

test('status line captures read both windows and the reset that frees the account', () => {
  // the weekly window is tighter (28% left vs 98%), so its reset matters
  expect(claudeUsageFromCapture(fixture('claude-statusline-oss.jsonl'))).toMatchObject({
    status: 'active', availablePrimaryPercent: 98, availableSecondaryPercent: 28,
    primaryResetAtMs: 1_800_000_000_000, secondaryResetAtMs: 1_800_600_000_000, resetAtMs: 1_800_600_000_000,
  })
  expect(claudeUsageFromCapture(fixture('claude-statusline-personal.jsonl'))).toMatchObject({
    status: 'quota_exceeded', availablePrimaryPercent: 100, availableSecondaryPercent: 0, resetAtMs: 1_800_200_000_000,
  })
  // pre-fetch renders name no window
  expect(claudeUsageFromCapture('{"session_id":"abc"}')).toBeUndefined()
  expect(claudeUsageFromCapture('')).toBeUndefined()
  // the newest render wins and a torn trailing line never shadows it
  expect(claudeUsageFromCapture(`${render(3, 9)}\n${render(4, 10)}\n{"rate_limits":`)).toMatchObject({
    availablePrimaryPercent: 96, availableSecondaryPercent: 90, resetAtMs: 1_791_846_000_000,
  })
  // a burst that spends the five hours points at the five-hour reset; ties go to the week
  expect(claudeUsageFromCapture(render(80, 10))?.resetAtMs).toBe(1_791_421_200_000)
  expect(claudeUsageFromCapture(render(50, 50))?.resetAtMs).toBe(1_791_846_000_000)
  expect(claudeUsageFromCapture(render(100, 50))?.status).toBe('rate_limited')
})

test('runProcess reaps descendant processes in the process group on timeout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-probe-pgid-'))
  const pidFile = join(dir, 'child.pid')
  try {
    const result = await runProcess(
      'sh',
      ['-c', 'sleep 30 </dev/null >/dev/null 2>&1 & echo $! > "$1"; wait', 'sh', pidFile],
      {},
      dir,
      150,
    )
    expect(result.ok).toBe(false)
    expect(result.error).toContain('timed out')
    const descendantPid = Number(readFileSync(pidFile, 'utf8').trim())
    expect(Number.isInteger(descendantPid) && descendantPid > 0).toBe(true)
    await Bun.sleep(50)
    let alive = true
    try {
      process.kill(descendantPid, 0)
    } catch {
      alive = false
    }
    expect(alive).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('provider conversation scripts locate and rekey saved conversations across providers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tm-provider-conv-'))
  try {
    const ctx: ScriptContext = {
      loginHome: root,
      home: root,
      ownerHome: root,
      stateDir: join(root, '.tm'),
      cwd: '/Users/alex/soot',
      platform: 'darwin',
      arch: 'arm64',
      useKeychain: false,
    }
    expect(encodeGrokSessionGroup('/Users/alex/soot')).toBe('%2FUsers%2Falex%2Fsoot')

    // Claude
    const claudeDir = join(root, 'claude-work', 'projects', '-Users-alex-soot')
    mkdirSync(claudeDir, { recursive: true })
    writeFileSync(join(claudeDir, 'n1.jsonl'), 'thread\n')
    const claudeConv = await claude.conversation!({
      ctx, sessionId: 'c1', id: 'n1', home: join(root, 'claude-work'), cwd: '/Users/alex/soot', source: true, targetCwd: '/Users/bob/soot',
    })
    expect(claudeConv.canSwitchAccount).toBe(true)
    expect(claudeConv.files).toEqual([
      { path: join(claudeDir, 'n1.jsonl'), relativePath: 'projects/-Users-bob-soot/n1.jsonl' },
    ])

    // Codex
    const codexDir = join(root, 'codex-acct', 'sessions', '2026', '12')
    mkdirSync(codexDir, { recursive: true })
    writeFileSync(join(codexDir, 'rollout-123-t1.jsonl'), '{}')
    const codexConv = await codex.conversation!({
      ctx, sessionId: 'x1', id: 't1', home: join(root, 'codex-acct'), cwd: '/Users/alex/soot', source: true,
    })
    expect(codexConv.files[0]?.relativePath).toBe('sessions/2026/12/rollout-123-t1.jsonl')

    // Agy
    const agyHome = join(root, 'agy-acct', '.gemini', 'antigravity-cli')
    mkdirSync(join(agyHome, 'conversations'), { recursive: true })
    mkdirSync(join(agyHome, 'brain', 'g1'), { recursive: true })
    writeFileSync(join(agyHome, 'conversations', 'g1.db'), 'sqlite')
    writeFileSync(join(agyHome, 'conversations', 'g1.db-wal'), 'wal')
    writeFileSync(join(agyHome, 'brain', 'g1', 'plan.md'), 'plan')
    const agyConv = await agy.conversation!({
      ctx, sessionId: 'm1', id: 'g1', home: agyHome, cwd: '/Users/alex/soot', source: true,
    })
    expect(agyConv.canSwitchAccount).toBe(false)
    expect(agyConv.files.map((f) => f.relativePath)).toEqual([
      'conversations/g1.db',
      'conversations/g1.db-wal',
      'brain/g1/plan.md',
    ])

    // Grok & Muse
    const grokScript = grok as HarnessScript
    const museScript = muse as HarnessScript
    const grokDir = join(root, '.grok', 'sessions', '%2FUsers%2Falex%2Fsoot', 'gr1')
    mkdirSync(grokDir, { recursive: true })
    writeFileSync(join(grokDir, 'updates.jsonl'), '{}')
    const grokConv = await grokScript.conversation!({
      ctx, sessionId: 'k1', id: 'gr1', cwd: '/Users/alex/soot', source: true, targetCwd: '/Users/bob/soot',
    })
    expect(grokConv.files[0]?.relativePath).toBe('sessions/%2FUsers%2Fbob%2Fsoot/gr1/updates.jsonl')

    const museDir = join(root, 'muse-acct', 'data', 'muse', 'sessions', '2026', '12', '26', 'mu1')
    mkdirSync(museDir, { recursive: true })
    writeFileSync(join(museDir, 'thread.json'), '{}')
    const museConv = await museScript.conversation!({
      ctx, sessionId: 'u1', id: 'mu1', home: join(root, 'muse-acct'), cwd: '/Users/alex/soot', source: true,
    })
    expect(museConv.canSwitchAccount).toBe(false)
    expect(museConv.files[0]?.relativePath).toBe('data/muse/sessions/2026/12/26/mu1/thread.json')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('claude conversation forkBefore slices transcript at the closest matching human message and rewrites sessionId', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tm-claude-fork-'))
  try {
    const ctx: ScriptContext = {
      loginHome: root,
      home: root,
      ownerHome: root,
      stateDir: join(root, '.tm'),
      cwd: '/Users/alex/soot',
      platform: 'darwin',
      arch: 'arm64',
      useKeychain: false,
    }
    const home = join(root, 'claude-work')
    const projectDir = join(home, 'projects', '-Users-alex-soot')
    mkdirSync(projectDir, { recursive: true })
    const rows = [
      { type: 'user', sessionId: 'orig-1', timestamp: '2026-12-26T10:00:00.000Z', message: { content: 'retry' } },
      { type: 'assistant', sessionId: 'orig-1', timestamp: '2026-12-26T10:00:05.000Z', message: { content: 'first answer' } },
      { type: 'user', sessionId: 'orig-1', isMeta: true, timestamp: '2026-12-26T10:00:10.000Z', message: { content: 'retry' } },
      { type: 'user', sessionId: 'orig-1', toolUseResult: {}, timestamp: '2026-12-26T10:00:15.000Z', message: { content: 'retry' } },
      { type: 'user', sessionId: 'orig-1', timestamp: '2026-12-26T10:00:20.000Z', message: { content: '<system-reminder>retry</system-reminder>' } },
      { type: 'user', sessionId: 'orig-1', isSidechain: true, timestamp: '2026-12-26T10:00:59.000Z', message: { content: 'retry' } },
      { type: 'user', sessionId: 'orig-1', timestamp: '2026-12-26T10:01:00.000Z', message: { content: [{ type: 'text', text: '  retry  ' }] } },
      { type: 'assistant', sessionId: 'orig-1', timestamp: '2026-12-26T10:01:05.000Z', message: { content: 'second answer' } },
      { type: 'attachment', sessionId: 'orig-1', timestamp: '2026-12-26T10:02:00.000Z', attachment: { type: 'queued_command', prompt: 'queued follow-up' } },
    ]
    writeFileSync(join(projectDir, 'orig-1.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`)

    // Forking before the first message fails because no assistant answer precedes it
    expect(() =>
      claude.conversation!({
        ctx,
        sessionId: 'c1',
        id: 'orig-1',
        home,
        cwd: '/Users/alex/soot',
        source: true,
        forkBefore: { targetId: 'fork-empty', text: 'retry', tsMs: Date.parse('2026-12-26T10:00:00.500Z') },
      }),
    ).toThrow('nothing comes before that message; start a new chat instead')

    // Forking before the second 'retry' (disambiguated by tsMs, skipping isMeta/toolUseResult/system-reminder/subagent rows)
    const res = await claude.conversation!({
      ctx,
      sessionId: 'c1',
      id: 'orig-1',
      home,
      cwd: '/Users/alex/soot',
      source: true,
      forkBefore: { targetId: 'fork-2', text: 'retry', tsMs: Date.parse('2026-12-26T10:00:59.000Z') },
    })
    expect(res.forked).toBe(true)
    const sliced = readFileSync(join(projectDir, 'fork-2.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(sliced).toHaveLength(6)
    expect(sliced.every((r) => r.sessionId === 'fork-2')).toBe(true)

    // Forking before a queued_command attachment
    const queuedFork = await claude.conversation!({
      ctx,
      sessionId: 'c1',
      id: 'orig-1',
      home,
      cwd: '/Users/alex/soot',
      source: true,
      forkBefore: { targetId: 'fork-3', text: 'queued follow-up', tsMs: Date.parse('2026-12-26T10:02:00.000Z') },
    })
    expect(queuedFork.forked).toBe(true)
    const queuedSliced = readFileSync(join(projectDir, 'fork-3.jsonl'), 'utf8').trim().split('\n')
    expect(queuedSliced).toHaveLength(8)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
