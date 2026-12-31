import { expect, test } from 'bun:test'
import { decideFleetIdle, IDLE_ALERT_SETTINGS, type IdleMachine, type IdleState } from './fleet-idle'

const machine = (overrides: Partial<IdleMachine> = {}): IdleMachine => ({
  machine_id: 'mc-pro',
  label: 'pro-128',
  online: true,
  last_seen_ms: 700_000,
  sampled_at_ms: 700_000,
  cpu_idle_percent: 92,
  live_sessions: 1,
  memory_pressure_reported: true,
  quiet_held: false,
  excluded: false,
  ...overrides,
})

test('alerts only after continuous idle coverage over the 10-minute window and respects cooldown and quiet holds', () => {
  const windowMs = IDLE_ALERT_SETTINGS.idle_alert_window_seconds * 1000
  const samples: [number, number][] = []
  for (let t = 100_000; t < 100_000 + windowMs; t += 30_000) {
    samples.push([t, 90])
  }
  const now = 100_000 + windowMs
  const base: IdleState = {
    observed_at_ms: now,
    quota_healthy: true,
    machines: [machine({ last_seen_ms: now, sampled_at_ms: now })],
    history: { 'mc-pro': { samples, last_alert_ms: null, mean_idle_percent: 90 } },
  }

  // Quiet hold suppresses alert while still updating history
  const held = decideFleetIdle({ ...base, machines: [machine({ last_seen_ms: now, sampled_at_ms: now, quiet_held: true })] })
  expect(held.alerts).toHaveLength(0)

  // Healthy quota + uncovered holds fires alert and records last_alert_ms
  const fired = decideFleetIdle(base)
  expect(fired.alerts).toHaveLength(1)
  expect(fired.alerts[0]?.machine_id).toBe('mc-pro')
  expect(fired.history['mc-pro']?.last_alert_ms).toBe(now)

  // Cooldown suppresses immediate repeat alert
  const repeat = decideFleetIdle({
    ...base,
    observed_at_ms: now + 30_000,
    machines: [machine({ last_seen_ms: now + 30_000, sampled_at_ms: now + 30_000 })],
    history: fired.history,
  })
  expect(repeat.alerts).toHaveLength(0)
})
