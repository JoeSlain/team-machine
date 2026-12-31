import { expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import codex, { codexUsageFromProbe, ensureCodexTrustedWithHome, type CodexProbe } from './codex'

const fixture = (name: string): CodexProbe =>
  JSON.parse(readFileSync(join(import.meta.dir, '../../../tests/fixtures/account-usage', name), 'utf8'))

const revoked = 'failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; body={"error":{"code":"token_revoked"},"status":401}'

test('auth failures read as signed out, other probe errors as unanswered', () => {
  for (const [field, message, status] of [
    ['rate_limits', revoked, 'signed_out'],
    ['rate_limits', 'upstream timeout', 'unknown'],
    ['account', 'workspace routing discovery unauthorized (401)', 'signed_out'],
    ['account', 'connection reset', 'unknown'],
  ] as const) {
    const probe: CodexProbe = {
      account: { result: { account: { type: 'chatgpt' } } },
      rate_limits: { result: { rateLimits: {} } },
      [field]: { error: { message } },
    }
    expect(codexUsageFromProbe(probe)).toEqual({ status, lastError: message, source: 'codex_app_server' })
  }
  expect(codexUsageFromProbe({ account: { result: { account: null } }, rate_limits: {} }).status).toBe('signed_out')
})

test('a single weekly window is also the weekly reading; two windows stay separate', () => {
  const weekly = codexUsageFromProbe(fixture('codex-personal.json'))
  expect(weekly).toMatchObject({
    status: 'active', availablePrimaryPercent: 89, availableSecondaryPercent: 89,
    secondaryResetAtMs: 1_800_000_000_000, secondaryWindowMs: 604_800_000,
  })
  const two = codexUsageFromProbe({
    account: { result: { account: { type: 'chatgpt' } } },
    rate_limits: { result: { rateLimits: {
      primary: { usedPercent: 6, resetsAt: 1782619333 },
      secondary: { usedPercent: 34, resetsAt: 1783188300 },
      rateLimitReachedType: null,
    } } },
  })
  expect(two).toMatchObject({ availablePrimaryPercent: 94, availableSecondaryPercent: 66, secondaryResetAtMs: 1_783_188_300_000 })
})

test('credits and ordinary usage come only from what the provider reports', () => {
  const work = fixture('codex-work.json')
  const limits = work.rate_limits.result.rateLimits
  const result = work.rate_limits.result
  expect(codexUsageFromProbe(work)).toMatchObject({ availablePrimaryPercent: 0, creditsBalance: undefined, availableUsageResets: undefined })
  limits.credits = { hasCredits: true, unlimited: false, balance: '100' }
  result.rateLimitResetCredits = { availableCount: 0 }
  expect(codexUsageFromProbe(work)).toMatchObject({ status: 'active', creditsBalance: 100, availableUsageResets: 0 })

  limits.primary.usedPercent = 0
  limits.rateLimitReachedType = null
  result.ordinaryUsageAllowed = true
  expect(codexUsageFromProbe(work).subscriptionUsageAllowed).toBe(true)
  for (const [key, value] of [['spendControlReached', true], ['individualLimit', { usedPercent: 100 }], ['rateLimitReachedType', 'rate_limit_reached']] as const) {
    expect(codexUsageFromProbe({ ...work, rate_limits: { result: { ...result, rateLimits: { ...limits, [key]: value } } } })
      .subscriptionUsageAllowed).toBe(false)
  }
  delete result.ordinaryUsageAllowed
  expect(codexUsageFromProbe(work).subscriptionUsageAllowed).toBeUndefined()
})

test('ensureCodexTrustedWithHome trusts target cwd, prunes confirmed-missing auto-trusted projects, and preserves custom config', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tm-codex-trust-'))
  try {
    const codexHome = join(root, 'codex-home')
    const existing = join(root, 'live-proj')
    const target = join(root, 'target-proj')
    const dead = join(root, 'gone-proj')
    const deadCustom = join(root, 'gone-custom')
    const deadUntrusted = join(root, 'gone-untrusted')
    const deadEmpty = join(root, 'gone-empty')
    mkdirSync(codexHome, { recursive: true })
    mkdirSync(existing, { recursive: true })
    mkdirSync(target, { recursive: true })

    const existingKey = realpathSync(existing)
    const targetKey = realpathSync(target)
    writeFileSync(
      join(codexHome, 'config.toml'),
      [
        '# mine',
        'model = "gpt-5.5"',
        'updated = 2026-12-26',
        `[projects.${JSON.stringify(existingKey)}]`,
        'trust_level = "trusted"',
        `[projects.${JSON.stringify(dead)}]`,
        'trust_level = "trusted"',
        `[projects.${JSON.stringify(deadCustom)}]`,
        'trust_level = "trusted"',
        'sandbox_mode = "read-only"',
        `[projects.${JSON.stringify(deadUntrusted)}]`,
        'trust_level = "untrusted"',
        `[projects.${JSON.stringify(deadEmpty)}]`,
        '',
      ].join('\n'),
    )

    await ensureCodexTrustedWithHome(target, codexHome)
    const written = readFileSync(join(codexHome, 'config.toml'), 'utf8')
    expect(written).toStartWith('# mine\nmodel = "gpt-5.5"\nupdated = 2026-12-26\n')
    const doc = Bun.TOML.parse(written) as Record<string, any>
    expect(doc.model).toBe('gpt-5.5')
    expect(doc.notice?.hide_rate_limit_model_nudge).toBe(true)
    expect(doc.projects?.[existingKey]?.trust_level).toBe('trusted')
    expect(doc.projects?.[targetKey]?.trust_level).toBe('trusted')
    expect(doc.projects?.[dead]).toBeUndefined()
    expect(doc.projects?.[deadCustom]).toEqual({ trust_level: 'trusted', sandbox_mode: 'read-only' })
    expect(doc.projects?.[deadUntrusted]).toEqual({ trust_level: 'untrusted' })
    expect(doc.projects?.[deadEmpty]).toEqual({})
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ensureCodexTrustedWithHome clears a legacy regular config.toml.lock file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tm-codex-legacy-lock-'))
  try {
    const codexHome = join(root, 'codex-home')
    const target = join(root, 'target-proj')
    mkdirSync(codexHome, { recursive: true })
    mkdirSync(target, { recursive: true })
    writeFileSync(join(codexHome, 'config.toml'), '')
    writeFileSync(join(codexHome, 'config.toml.lock'), '')

    await ensureCodexTrustedWithHome(target, codexHome)
    const doc = Bun.TOML.parse(readFileSync(join(codexHome, 'config.toml'), 'utf8')) as Record<string, any>
    expect(doc.projects?.[realpathSync(target)]?.trust_level).toBe('trusted')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a reset is asked for once per attempt id, and the soonest expiry is read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-reset-'))
  const path = process.env.PATH
  const asked = join(home, 'asked')
  const outcome = join(home, 'outcome')
  writeFileSync(join(home, 'codex'), `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs'
for await (const line of console) {
  const { id, method, params } = JSON.parse(line)
  if (method !== 'initialize') appendFileSync(${JSON.stringify(asked)}, method + ' ' + params.idempotencyKey + '\\n')
  console.log(JSON.stringify({ id, result: method === 'initialize' ? {} : { outcome: readFileSync(${JSON.stringify(outcome)}, 'utf8') } }))
}
`)
  chmodSync(join(home, 'codex'), 0o755)
  process.env.PATH = `${home}:${path}`
  const use = (answer: string) => {
    writeFileSync(outcome, answer)
    return codex.useReset!({ ctx: { loginHome: home, stateDir: home } as never, account: 'work', env: {}, attempt: 'tap-1' })
  }
  try {
    expect(await use('reset')).toBe('reset')
    expect(await use('alreadyRedeemed')).toBe('reset')
    expect(await use('nothingToReset')).toBe('nothing_to_reset')
    expect(await use('noCredit')).toBe('none_left')
    await expect(use('somethingNew')).rejects.toThrow('somethingNew')
    expect(new Set(readFileSync(asked, 'utf8').trim().split('\n'))).toEqual(new Set(['account/rateLimitResetCredit/consume tap-1']))
  } finally {
    process.env.PATH = path
    rmSync(home, { recursive: true, force: true })
  }
  const probe = fixture('codex-work.json')
  probe.rate_limits.result.rateLimitResetCredits = { availableCount: 2, credits: [
    { status: 'available', expiresAt: 1_800_000_900 }, { status: 'available', expiresAt: 1_800_000_000 }, { status: 'redeemed', expiresAt: 1_700_000_000 },
  ] }
  expect(codexUsageFromProbe(probe)).toMatchObject({ availableUsageResets: 2, usageResetExpiresAtMs: 1_800_000_000_000 })
})
