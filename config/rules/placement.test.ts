import { expect, test } from 'bun:test'
import { decidePlacement, type PlacementRequest, type PlacementState } from './placement'

const baseState = (): PlacementState => ({
  observed_at_ms: 100_000,
  machines: [
    {
      machine_id: 'mc-air',
      label: 'air-32',
      online: true,
      last_seen_ms: 99_000,
      load: {
        sampled_at_ms: 99_000,
        cores: 8,
        cpu_idle_percent: 45,
        active_sessions: 3,
        windows: { heavy_held: 0, heavy_waiting: 0, heavy_reserved_cores: 0 },
      },
    },
    {
      machine_id: 'mc-ci',
      label: 'ci-64',
      online: true,
      last_seen_ms: 99_000,
      load: { sampled_at_ms: 99_000, cores: 16, cpu_idle_percent: 80, active_sessions: 0 },
    },
  ],
  policies: {
    'mc-air': { placement: 'pool' },
    'mc-ci': { placement: 'excluded' },
  },
  execution_targets: {
    beast2: {
      label: 'beast2',
      hosts: [{ host: 'beast2', capacity: { cores: 64, load_per_core: 0.4, free_gib: 220, idle_cores: 38 } }],
    },
  },
})

const baseReq = (): PlacementRequest => ({
  source_machine_id: 'mc-air',
  in_place: false,
})

test('pool hosts admit local and healthy builder shells while excluded hosts are denied unless explicitly named', () => {
  const res = decidePlacement(baseState(), baseReq())
  expect(res.machines['mc-air']?.local?.decision).toBe('allow')
  expect(res.machines['mc-air']?.beast2?.decision).toBe('allow')
  expect(res.machines['mc-ci']?.local?.decision).toBe('deny')
  expect(res.machines['mc-ci']?.local?.reason).toContain('excluded')

  const explicit = decidePlacement(baseState(), { ...baseReq(), explicit_machine: 'ci-64' })
  expect(explicit.machines['mc-ci']?.local?.decision).toBe('allow')
})

test('replacement on the source machine bypasses low-idle refusal and frees its own seat', () => {
  const state = baseState()
  state.machines[0]!.load = {
    sampled_at_ms: 99_000,
    cores: 4, // seatCap = 6
    cpu_idle_percent: 3,
    active_sessions: 6,
  }
  expect(decidePlacement(state, baseReq()).machines['mc-air']?.local?.decision).toBe('deny')
  const replaced = decidePlacement(state, { ...baseReq(), replacement: true })
  expect(replaced.machines['mc-air']?.local?.decision).toBe('allow')
  expect(replaced.machines['mc-air']?.local?.remaining_seats).toBe(1)
})

test('requires_local_shell denies remote execution targets while keeping local shell eligible', () => {
  const res = decidePlacement(baseState(), { ...baseReq(), requires_local_shell: true })
  expect(res.machines['mc-air']?.local?.decision).toBe('allow')
  expect(res.machines['mc-air']?.beast2?.decision).toBe('deny')
})
