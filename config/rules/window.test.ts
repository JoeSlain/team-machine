import { describe, expect, test } from 'bun:test'
import {
  chargedHeavyCores,
  decideAdmitHeavy,
  decideWindow,
  effectivePriority,
  type AdmitHeavyEntry,
  type AdmitHeavyMeasured,
  type AdmitHeavyPolicy,
  type AdmitHeavyState,
} from './window'

function basePolicy(overrides: Partial<AdmitHeavyPolicy> = {}): AdmitHeavyPolicy {
  return {
    heavy_windows: 4,
    heavy_memory_mib: null,
    heavy_unsized_memory_mib_per_core: null,
    minimum_available_memory_mib: 0,
    minimum_free_disk_gib: 10,
    minimum_home_free_disk_gib: 10,
    maximum_external_disk_used_percent: 0,
    whole_host_idle_percent: null,
    priority_aging_secs: 0,
    priority_aging_step: 1,
    priority_aging_ceiling: null,
    heavy_backfill_secs: 600,
    quiet_admits_narrow: false,
    quiet_exclusive_drain_secs: 300,
    quiet_noise_hold_secs: 300,
    idle_heavy_lend_ms: 0,
    idle_heavy_sample_ms: 0,
    heavy_limits: null,
    live_agents: null,
    ...overrides,
  }
}

function baseMeasured(overrides: Partial<AdmitHeavyMeasured> = {}): AdmitHeavyMeasured {
  return {
    now_ms: 1_000_000,
    cores: 16,
    governor_paused_jobs: 0,
    recovery_idle_percent: 10,
    cpu_idle_percent: 90,
    free_disk_gib: 200,
    home_free_disk_gib: 200,
    memory_pressure: 'normal',
    memory_available_bytes: 32 * 1024 * 1024 * 1024,
    console_aqua: true,
    host_admission: {
      decision: 'allow',
      reason: 'ok',
      heavy_idle_percent: 0,
    },
    ...overrides,
  }
}

function entry(id: string, overrides: Partial<AdmitHeavyEntry> = {}): AdmitHeavyEntry {
  return {
    id,
    kind: 'heavy',
    cores: 4,
    holder_pid: 100,
    command: 'build',
    since_ms: 1_000_000,
    ...overrides,
  }
}

describe('decideAdmitHeavy', () => {
  test('caps measured-core overcommit at 150%, charges contention-throttled compilers full under saturation, and admits over-reserved JOBS=8 builds when host is idle', () => {
    const now = 1_000_000
    const active = entry('expo-16', { cores: 16 })
    const quietGrants = Array.from({ length: 10 }, (_, i) => entry(`quiet-${i}`, { cores: 16 }))
    const sample = (cores: number) => ({
      at_ms: now,
      average: { cores, observed_ms: 120_000, fresh_until_ms: now + 120_000 },
    })
    const idleSamples: NonNullable<AdmitHeavyState['idle_samples']> = { [active.id]: sample(5.7) }
    for (const g of quietGrants) idleSamples[g.id] = sample(2)
    // under saturation (<20% idle), active 5.7c compiler stays at full 16c; quiet 2c stays at 4c floor
    expect(chargedHeavyCores(idleSamples, active, now, 10)).toBe(16)
    expect(chargedHeavyCores(idleSamples, quietGrants[0]!, now, 10)).toBe(4)
    // with >=20% idle, 5.7c reflects actual demand (6c)
    expect(chargedHeavyCores(idleSamples, active, now, 60)).toBe(6)

    // 176 nominal cores on 128-core host (cap 192): +16 fits, +24 blocked by 150% nominal cap
    const measured = baseMeasured({ cores: 128, cpu_idle_percent: 60, now_ms: now })
    const grants = [active, ...quietGrants]
    const admit = (job: AdmitHeavyEntry, ...ahead: AdmitHeavyEntry[]) =>
      decideAdmitHeavy(
        { grants, pending: [...ahead, job], idle_samples: idleSamples, measured, policy: basePolicy() },
        { operation: 'admit_heavy', entry: job },
      )
    const req16 = entry('req-16', { cores: 16 })
    const res16 = admit(req16)
    expect(res16.decision).toBe('allow')
    expect(res16.charged_cores).toBe(46)

    const req24 = entry('req-24', { cores: 24 })
    const res24 = admit(req24)
    expect(res24.decision).toBe('wait')
    expect(res24.reason).toContain('176 cores reserved of 128 cores')
    const waiting = { ...req24, since_ms: 0 }
    expect(admit(req16, waiting).decision).toBe('wait')
    expect(admit(entry('req-8', { cores: 8 }), waiting).decision).toBe('allow')

    // beast 21:29Z replay: 96 cores at 55% idle with 3x24c JOBS=8 builds + 16c check (88 nominal, 32 charged) admits 4th 24c build
    const beastGrants = [
      entry('ck-1', { cores: 24 }),
      entry('ck-2', { cores: 24 }),
      entry('ck-3', { cores: 24 }),
      entry('gate-1', { cores: 16 }),
    ]
    const beastSamples: NonNullable<AdmitHeavyState['idle_samples']> = {
      'ck-1': sample(8),
      'ck-2': sample(8),
      'ck-3': sample(8),
      'gate-1': sample(8),
    }
    const ck4 = entry('ck-4', { cores: 24 })
    const beastRes = decideAdmitHeavy(
      {
        grants: beastGrants,
        pending: [ck4],
        idle_samples: beastSamples,
        measured: baseMeasured({ cores: 96, cpu_idle_percent: 55, now_ms: now }),
        policy: basePolicy(),
      },
      { operation: 'admit_heavy', entry: ck4 },
    )
    expect(beastRes.decision).toBe('allow')
    expect(beastRes.charged_cores).toBe(32)
  })

  test('priority aging lets waiting wide jobs overtake fresh narrow priority 15 loops', () => {
    const policy = basePolicy({
      priority_aging_secs: 600,
      priority_aging_step: 10,
      priority_aging_ceiling: 20,
    })
    const wide = entry('wide', { cores: 8, priority: 6, since_ms: 0 })
    const narrow = entry('narrow', { cores: 4, priority: 15, since_ms: 600_000 })
    expect(effectivePriority(wide, policy, 600_000)).toBe(16)
    expect(effectivePriority(narrow, policy, 600_000)).toBe(15)

    const res = decideAdmitHeavy(
      {
        grants: [entry('held', { cores: 10 })],
        pending: [wide, narrow],
        measured: baseMeasured({ cores: 16, now_ms: 600_000, cpu_idle_percent: 40 }),
        policy: basePolicy({ ...policy, heavy_backfill_secs: 0 }),
      },
      { operation: 'admit_heavy', entry: narrow },
    )
    expect(res.decision).toBe('wait')
    expect(res.reason).toContain('higher-priority heavy request')
  })

  test('core lending admits beside sustained idle grant and reports lend_from; disabled under memory pressure', () => {
    const now = 500_000
    const held = entry('idle-job', { cores: 16, granted_ms: 100_000 })
    const req = entry('build', { cores: 8, since_ms: now })
    const idleSamples = {
      [held.id]: { at_ms: now, idle_since_ms: now - 120_000 },
    }
    const policy = basePolicy({ idle_heavy_lend_ms: 60_000, idle_heavy_sample_ms: 10_000 })
    const admitted = decideAdmitHeavy(
      { grants: [held], pending: [req], idle_samples: idleSamples, measured: baseMeasured({ cores: 16, now_ms: now }), policy },
      { operation: 'admit_heavy', entry: req },
    )
    expect(admitted.decision).toBe('allow')
    expect(admitted.lend_from).toEqual(['idle-job'])

    const pressured = decideAdmitHeavy(
      {
        grants: [held],
        pending: [req],
        idle_samples: idleSamples,
        measured: baseMeasured({ cores: 16, now_ms: now, memory_pressure: 'warning' }),
        policy,
      },
      { operation: 'admit_heavy', entry: req },
    )
    expect(pressured.decision).toBe('wait')
    expect(pressured.lend_from).toEqual([])
  })

  test('flags waits_on_cpu_idle and draining_whole_host_head accurately', () => {
    const now = 1_000_000
    const req = entry('req', { cores: 4, since_ms: now })
    const cpuWait = decideAdmitHeavy(
      {
        grants: [],
        pending: [req],
        measured: baseMeasured({ cores: 16, cpu_idle_percent: 10, now_ms: now }),
        policy: basePolicy(),
      },
      { operation: 'admit_heavy', entry: req },
    )
    expect(cpuWait.decision).toBe('wait')
    expect(cpuWait.waits_on_cpu_idle).toBe(true)

    const wholeHead = entry('whole', { cores: 16, since_ms: now - 2_000_000 })
    const follower = entry('small', { cores: 4, since_ms: now })
    const headDrain = decideAdmitHeavy(
      {
        grants: [],
        pending: [wholeHead, follower],
        measured: baseMeasured({ cores: 16, cpu_idle_percent: 50, now_ms: now }),
        policy: basePolicy({ heavy_backfill_secs: 0 }),
      },
      { operation: 'admit_heavy', entry: follower },
    )
    expect(headDrain.decision).toBe('wait')
    expect(headDrain.draining_whole_host_head).toBe('whole')
  })

  test('blocks new narrow/one-core probes behind a yielding short quiet walk', () => {
    const now = 1_000_000
    const heldFull = entry('h-managed', { cores: 4, granted_ms: now - 30_000 })
    const quietYielding = entry('q-walk', {
      kind: 'quiet',
      cores: 0,
      priority: 5,
      since_ms: now - 5_000,
      quiet_yields_heavy: true,
    })
    const quietDraining = entry('q-drain', {
      kind: 'quiet',
      cores: 0,
      priority: 5,
      since_ms: now - 5_000,
      quiet_yields_heavy: false,
    })
    const preview = entry('preview-1c', {
      cores: 1,
      narrow: true,
      since_ms: now,
    })
    const blocked = decideAdmitHeavy(
      {
        grants: [heldFull],
        pending: [quietYielding, preview],
        measured: baseMeasured({ cores: 18, now_ms: now }),
        policy: basePolicy(),
      },
      { operation: 'admit_heavy', entry: preview },
    )
    expect(blocked.decision).toBe('wait')
    expect(blocked.quiet_blocker).toBe('q-walk')

    // when quiet is still waiting to drain full-size heavy grants, narrow probes keep existing bypass.
    const allowedWhileDraining = decideAdmitHeavy(
      {
        grants: [heldFull],
        pending: [quietDraining, preview],
        measured: baseMeasured({ cores: 18, now_ms: now }),
        policy: basePolicy(),
      },
      { operation: 'admit_heavy', entry: preview },
    )
    expect(allowedWhileDraining.decision).toBe('allow')
  })
})

test('a stalled machine ranks later, and a daemon without the reading gets no new field', () => {
  const state = [32.96, 2.7, undefined].map((io_full_avg60, at) => ({
    machine_id: `mc-${at}`,
    load: { cores: 128, ...(io_full_avg60 !== undefined && { io_full_avg60 }) },
  }))
  const { machines } = decideWindow({ observed_at_ms: 0, machines: state } as Parameters<typeof decideWindow>[0], {} as Parameters<typeof decideWindow>[1])
  expect(Object.values(machines).map((entry) => [entry.decision, 'heavy_tier' in entry && entry.heavy_tier])).toEqual([
    ['allow', 10], ['allow', false], ['allow', false],
  ])
})
