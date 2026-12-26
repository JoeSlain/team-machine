import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ScriptContext } from 'team-machine'
import muse, { museUsageFromObservation } from './muse'

const now = 1_789_771_153_179
// the block a live probe returned for a work account on 2026-09-18
const observed = {
  window: { usedPercent: 7, windowDurationMins: 300, resetsAtMs: 1_789_783_989_000 },
  weekly: { usedPercent: 2, resetsAtMs: 1_789_948_800_000 },
}

test('the short window is primary and the week secondary, clamped', () => {
  expect(museUsageFromObservation({ usage: observed }, now)).toMatchObject({
    status: 'active', availablePrimaryPercent: 93, availableSecondaryPercent: 98,
    primaryResetAtMs: 1_789_783_989_000, secondaryResetAtMs: 1_789_948_800_000, resetAtMs: 1_789_783_989_000,
  })
  const over = { window: { ...observed.window, usedPercent: 130 }, weekly: { ...observed.weekly, usedPercent: 100 } }
  expect(museUsageFromObservation({ usage: over }, now)).toMatchObject({
    status: 'quota_exceeded', availablePrimaryPercent: 0, availableSecondaryPercent: 0, resetAtMs: 1_789_948_800_000,
  })
  expect(() => museUsageFromObservation({ usage: { weekly: observed.weekly } }, now)).toThrow('no window')
})

test('a refused turn spends the window its reset names', () => {
  const soon = now + 3_600_000
  expect(museUsageFromObservation({ quotaResetsAtMs: soon }, now)).toEqual({
    status: 'quota_exceeded', availablePrimaryPercent: 0, primaryResetAtMs: soon, resetAtMs: soon, source: 'muse_subscription',
  })
  const later = now + 3 * 86_400_000
  expect(museUsageFromObservation({ quotaResetsAtMs: later }, now)).toMatchObject({ availableSecondaryPercent: 0, secondaryResetAtMs: later })
})

test('profile sign-in tracks file credentials and rejects keychain-migrated profiles with backup command', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tm-muse-signin-'))
  try {
    const ctx: ScriptContext = {
      loginHome: root,
      home: root,
      ownerHome: root,
      stateDir: join(root, '.team-machine'),
      cwd: root,
      platform: 'darwin',
      arch: 'arm64',
      useKeychain: false,
      machine: { id: 'mc-test', label: 'test' },
    }
    const work = join(root, 'work')
    expect(await muse.signedIn!({ ctx, home: work })).toMatchObject({ signedIn: false })

    mkdirSync(join(work, 'config/muse'), { recursive: true })
    writeFileSync(
      join(work, 'config/muse/auth.json'),
      JSON.stringify({ providers: { meta: { storage: 'keychain', user_email: 'old@example.com' } } }),
    )
    const keychain = await muse.signedIn!({ ctx, home: work })
    expect(keychain.signedIn).toBe(false)
    expect(keychain.identity).toBeNull()
    expect(keychain.reason).toContain('tm account env muse work')
    expect(keychain.reason).toContain('$MUSE_AUTH_PATH.keychain.')

    writeFileSync(
      join(work, 'config/muse/auth.json'),
      JSON.stringify({ providers: { meta: { storage: 'file', user_email: 'work@example.com' } } }),
    )
    expect(await muse.signedIn!({ ctx, home: work })).toMatchObject({
      signedIn: true,
      identity: { email: 'work@example.com' },
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
