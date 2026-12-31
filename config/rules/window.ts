import { defineRule } from 'team-machine'
export type QuietRunRecord = {
  started_ms: number
  ended_ms: number
}

export type QuietQueueFacts = {
  held: boolean
  pending: number
  background_heavy?: boolean
  oldest_pending_ms?: number
  last_ended_ms?: number
  recent_runs?: QuietRunRecord[]
  heavy_held: number
  local_active_sessions: number
  admission_timeout_ms?: number
}

export type WindowObservation = {
  machine_id: string
  label: string
  load: {
    cores: number
    cpu_idle_percent?: number
    io_stalled_processes?: number
    io_full_avg60?: number
    quiet_queue?: QuietQueueFacts
  }
}

export type QuietScheduleDecision = {
  decision: 'allow' | 'wait' | 'refuse'
  reason: string
  max_lease_ms?: number
}

export type WindowState = {
  observed_at_ms: number
  machines: WindowObservation[]
}

export type WindowRequest = {
  operation: 'window'
  profile: string | null
  include_quiet?: boolean
  include_governor_recovery?: boolean
  include_session_limit?: boolean
  include_window_limits?: boolean
}

export type WindowActivity = {
  grants: ({ kind?: string } | null)[]
  pending?: ({ kind?: string; quiet_deferred?: boolean; unavailable?: boolean; noise_wait?: boolean } | null)[]
  disk_pressure?: boolean
}

// the governor resumes paused work once a host is this idle
const RECOVERY_IDLE_PERCENT = 20

const DEFAULT_QUIET_MAX_LEASE_MS = 300_000
const QUIET_BATCH_GAP_MS = 90_000
const QUIET_DEBOUNCE_HEADROOM_MS = 10_000

export function quietBatchCooldownMs(pending: number): number {
  if (pending >= 6) return 60_000
  if (pending >= 4) return 180_000
  if (pending >= 2) return 300_000
  return 480_000
}

export function quietDebounceMs(pending: number): number {
  if (pending >= 3) return 15_000
  if (pending === 2) return 25_000
  return 45_000
}

export function decideQuietSchedule(
  nowMs: number,
  queue: QuietQueueFacts | undefined,
): QuietScheduleDecision {
  if (!queue) {
    return { decision: 'allow', reason: 'machine policy admits quiet windows' }
  }
  if (queue.local_active_sessions === 0 && queue.heavy_held === 0) {
    return {
      decision: 'allow',
      reason: 'host has no competing local sessions; admitting quiet window immediately',
      max_lease_ms: DEFAULT_QUIET_MAX_LEASE_MS,
    }
  }
  const pending = Math.max(1, queue.pending)
  const runs = queue.recent_runs ?? []
  const lastEnded = queue.last_ended_ms ?? runs.at(-1)?.ended_ms
  if (lastEnded !== undefined && nowMs >= lastEnded) {
    // count consecutive runs in the active burst while gaps stay within QUIET_BATCH_GAP_MS
    let batchRuns = 0
    let batchStarted = lastEnded
    let prevStart: number | undefined
    for (let i = runs.length - 1; i >= 0; i--) {
      const run = runs[i]!
      if (prevStart !== undefined && prevStart - run.ended_ms > QUIET_BATCH_GAP_MS) break
      batchRuns += 1
      batchStarted = run.started_ms
      prevStart = run.started_ms
    }
    const maxBatchRuns = pending >= 4 ? 3 : 2
    const maxBatchMs = pending >= 4 ? 600_000 : 420_000
    const sinceLast = nowMs - lastEnded
    if (
      batchRuns > 0
      && sinceLast <= QUIET_BATCH_GAP_MS
      && batchRuns < maxBatchRuns
      && nowMs - batchStarted < maxBatchMs
    ) {
      return {
        decision: 'allow',
        reason: `continuing quiet batch (${batchRuns + 1}/${maxBatchRuns}; ${pending} queued)`,
        max_lease_ms: DEFAULT_QUIET_MAX_LEASE_MS,
      }
    }
    const cooldownMs = quietBatchCooldownMs(pending)
    if (sinceLast < cooldownMs) {
      const remS = Math.max(1, Math.ceil((cooldownMs - sinceLast) / 1000))
      return {
        decision: 'wait',
        reason: `throttled between quiet batches (${remS}s left; ${pending} queued, ${Math.round(cooldownMs / 1000)}s cadence)`,
      }
    }
  }
  const rawDebounceMs = queue.background_heavy ? 0 : quietDebounceMs(pending)
  const debounceMs = queue.admission_timeout_ms !== undefined
    ? Math.min(rawDebounceMs, Math.max(0, queue.admission_timeout_ms - QUIET_DEBOUNCE_HEADROOM_MS))
    : rawDebounceMs
  if (debounceMs > 0 && queue.oldest_pending_ms !== undefined && nowMs >= queue.oldest_pending_ms) {
    const waited = nowMs - queue.oldest_pending_ms
    if (waited < debounceMs) {
      const remS = Math.max(1, Math.ceil((debounceMs - waited) / 1000))
      return {
        decision: 'wait',
        reason: `debouncing quiet window to batch requests (${remS}s left; ${pending} queued)`,
      }
    }
  }
  return {
    decision: 'allow',
    reason: `admitting dynamic quiet window (${pending} queued)`,
    max_lease_ms: DEFAULT_QUIET_MAX_LEASE_MS,
  }
}

export function diskWaitLimit(cores: number): number {
  return Math.max(3, Math.floor(cores / 8))
}

export function diskWaitReason(cores: number, stalled = 0): string | undefined {
  if (stalled > diskWaitLimit(cores)) return `${stalled} processes are stalled in disk wait`
}

// a heavy window that names no cores reserves half the machine, at most 16
export function heavyCores(cores: number): number {
  return Math.min(16, Math.max(1, Math.floor(cores / 2)))
}

// movable heavy work goes to any other machine that can start it first while this one's storage stalls.
const STALLED_PERCENT = 10
const STALLED_TIER = 10

export function decideWindow(state: WindowState, request: WindowRequest) {
  const machines: Record<string, Record<string, unknown>> = {}
  for (const machine of state.machines) {
    const reason = diskWaitReason(machine.load.cores, machine.load.io_stalled_processes)
    const entry: Record<string, unknown> = {
      decision: reason ? 'wait' : 'allow',
      reason: reason ?? 'Disk wait is within heavy-work limits',
      heavy_idle_percent: 0,
      ...(machine.load.cores ? { heavy_cores: heavyCores(machine.load.cores) } : {}),
      // a daemon that does not report the reading does not know this field either.
      ...((machine.load.io_full_avg60 ?? 0) > STALLED_PERCENT ? { heavy_tier: STALLED_TIER } : {}),
    }
    if (request.include_quiet) {
      entry.quiet = decideQuietSchedule(state.observed_at_ms, machine.load.quiet_queue)
    }
    if (request.include_governor_recovery) {
      entry.governor_recovery_idle_percent = RECOVERY_IDLE_PERCENT
    }
    if (request.include_session_limit) {
      entry.max_sessions = null
    }
    if (request.include_window_limits) {
      entry.maximum_io_stalled_processes = diskWaitLimit(machine.load.cores)
    }
    machines[machine.machine_id] = entry
  }
  return { machines }
}

export function decideWindowBackground(
  state: WindowActivity,
  request: { operation: 'quiet_defer' | 'maintenance' },
) {
  const maintenance = request.operation === 'maintenance'
  const activePendingQuiet = !!state.pending?.some(
    (entry) => entry?.kind === 'quiet' && !entry.quiet_deferred && !entry.unavailable,
  )
  const samplingQuiet = (!state.grants.some((entry) => entry?.kind === 'heavy') && activePendingQuiet)
    || !!state.pending?.some((entry) => entry?.kind === 'quiet' && entry.noise_wait)
  const quiet = state.grants.some((entry) => entry?.kind === 'quiet')
    || (maintenance ? activePendingQuiet : samplingQuiet)
  const pressure = maintenance && state.disk_pressure === true
  if (quiet && !pressure) {
    return { decision: 'wait', reason: 'quiet window active' }
  }
  return {
    decision: 'allow',
    reason: pressure ? 'disk pressure needs maintenance' : 'quiet window is clear',
    pressure,
    deadline_seconds: pressure ? 120 : 30,
    launcher: pressure ? ['nice', '-n', '19'] : ['taskpolicy', '-b'],
  }
}

export type AdmitHeavyIdleAverage = {
  cores: number
  observed_ms: number
  fresh_until_ms: number
}

export type AdmitHeavyIdleSample = {
  at_ms: number
  idle_since_ms?: number | null
  light_since_ms?: number | null
  average?: AdmitHeavyIdleAverage | null
}

export type AdmitHeavyCpuRepayment = {
  id: string
  cores: number
  until_ms: number
}

export type AdmitHeavyEntry = {
  id: string
  kind: 'heavy' | 'quiet'
  cores: number
  narrow?: boolean
  resource_sized?: boolean
  requires_console?: boolean
  movable?: boolean
  service?: boolean
  holder_pid: number
  pgid?: number | null
  session?: string | null
  command: string
  since_ms: number
  granted_ms?: number | null
  quiet_wait?: { timeout_ms?: number | null } | null
  noise_wait?: boolean
  alone_since_ms?: number | null
  unavailable?: boolean
  quiet_deferred?: boolean
  yielded?: number
  priority?: number
  boost?: number | null
  memory_mib?: number
  expected_memory_mib?: number | null
  memory_exempt?: boolean
  scopes?: string[]
  successor_of?: string | null
  hold_cores?: boolean
  quiet_yields_heavy?: boolean
}

export type AdmitHeavyHostAdmission = {
  decision: 'allow' | 'wait'
  reason: string
  heavy_idle_percent: number
  narrow_idle_percent?: number | null
  pass_priority?: number | null
  pass_cores?: number | null
}

export type AdmitHeavyMeasured = {
  now_ms: number
  cores: number
  governor_paused_jobs: number
  recovery_idle_percent: number
  cpu_idle_percent?: number | null
  free_disk_gib?: number | null
  free_disk_volume?: string | null
  home_free_disk_gib?: number | null
  home_free_disk_volume?: string | null
  external_disk_used_percent?: number | null
  memory_pressure?: 'normal' | 'warning' | 'critical' | null
  memory_available_bytes?: number | null
  console_aqua?: boolean | null
  host_admission: AdmitHeavyHostAdmission
}

export type AdmitHeavyPolicy = {
  heavy_windows: number
  heavy_memory_mib?: number | null
  heavy_unsized_memory_mib_per_core?: number | null
  minimum_available_memory_mib: number
  minimum_free_disk_gib: number
  minimum_home_free_disk_gib: number
  maximum_external_disk_used_percent: number
  whole_host_idle_percent?: number | null
  priority_aging_secs: number
  priority_aging_step: number
  priority_aging_ceiling?: number | null
  heavy_backfill_secs: number
  quiet_admits_narrow: boolean
  quiet_exclusive_drain_secs: number
  quiet_noise_hold_secs: number
  idle_heavy_lend_ms: number
  idle_heavy_sample_ms: number
  heavy_limits?: { max_jobs: number; max_live_agents: number } | null
  live_agents?: number | null
}

export type AdmitHeavyState = {
  grants: AdmitHeavyEntry[]
  pending: AdmitHeavyEntry[]
  idle_samples?: Record<string, AdmitHeavyIdleSample>
  cpu_repayments?: AdmitHeavyCpuRepayment[]
  measured: AdmitHeavyMeasured
  policy: AdmitHeavyPolicy
}

export type AdmitHeavyRequest = {
  operation: 'admit_heavy'
  entry: AdmitHeavyEntry
}

export type AdmitHeavyDecision = {
  decision: 'allow' | 'wait' | 'refuse' | 'unavailable'
  reason: string
  charged_cores: number
  lend_from: string[]
  waits_on_cpu_idle?: boolean
  draining_whole_host_head?: string | null
  quiet_blocker?: string
}

const HEAVY_CPU_AVERAGE_MS = 120_000
const SMALL_HEAVY_OVERDUE_MS = 20_000
const MAX_QUIET_YIELDS = 1
const WHOLE_BUDGET_NOISE = 0.1
const MIB = 1024 * 1024

function askedPriority(entry: AdmitHeavyEntry): number {
  const priority = entry.priority ?? 0
  return entry.boost != null ? Math.max(priority, entry.boost) : priority
}

export function effectivePriority(
  entry: Pick<AdmitHeavyEntry, 'priority' | 'boost' | 'since_ms'>,
  policy: Pick<AdmitHeavyPolicy, 'priority_aging_secs' | 'priority_aging_step' | 'priority_aging_ceiling'>,
  nowMs: number,
): number {
  const base = askedPriority(entry as AdmitHeavyEntry)
  const periods = policy.priority_aging_secs === 0
    ? 0
    : Math.floor(Math.max(0, nowMs - entry.since_ms) / (policy.priority_aging_secs * 1000))
  const aged = base + periods * policy.priority_aging_step
  return policy.priority_aging_ceiling != null
    ? Math.min(aged, Math.max(policy.priority_aging_ceiling, base))
    : aged
}

function lightHeavy(entry: AdmitHeavyEntry): boolean {
  return entry.kind === 'heavy' && (!!entry.narrow || !!entry.resource_sized)
}

function heavyBarrier(entry: AdmitHeavyEntry): boolean {
  return entry.kind === 'heavy' && !entry.unavailable && !lightHeavy(entry)
}

function quietBarrier(entry: AdmitHeavyEntry): boolean {
  return entry.kind === 'quiet' && !entry.unavailable && !entry.quiet_deferred
}

function quietWaitRemainingMs(
  quiet: AdmitHeavyEntry,
  policy: AdmitHeavyPolicy,
  nowMs: number,
): number | undefined {
  const limitMs = quiet.quiet_wait?.timeout_ms != null
    ? quiet.quiet_wait.timeout_ms
    : policy.quiet_exclusive_drain_secs > 0
      ? policy.quiet_exclusive_drain_secs * 1000
      : undefined
  if (limitMs === undefined) return undefined
  return Math.max(0, limitMs - Math.max(0, nowMs - quiet.since_ms))
}

function queuedQuiet(entry: AdmitHeavyEntry, policy: AdmitHeavyPolicy, nowMs: number): boolean {
  return quietBarrier(entry) && quietWaitRemainingMs(entry, policy, nowMs) !== 0
}

function quietNoiseHoldLapsed(
  aloneSinceMs: number | null | undefined,
  policy: AdmitHeavyPolicy,
  nowMs: number,
): boolean {
  return policy.quiet_noise_hold_secs > 0
    && aloneSinceMs != null
    && Math.max(0, nowMs - aloneSinceMs) >= policy.quiet_noise_hold_secs * 1000
}

function countedHeavy(grants: readonly AdmitHeavyEntry[]): AdmitHeavyEntry[] {
  return grants.filter((grant) => grant.kind === 'heavy')
}

function quietYieldsToHeavy(
  grants: readonly AdmitHeavyEntry[],
  quiet: AdmitHeavyEntry,
  policy: AdmitHeavyPolicy,
  nowMs: number,
): boolean {
  return !!quiet.noise_wait
    && !quietNoiseHoldLapsed(quiet.alone_since_ms, policy, nowMs)
    && (quiet.yielded ?? 0) < MAX_QUIET_YIELDS
    && !countedHeavy(grants).some((grant) =>
      quiet.successor_of !== grant.id
      && (grant.granted_ms == null || grant.granted_ms >= quiet.since_ms),
    )
}

function quietBlocksLaterHeavy(
  grants: readonly AdmitHeavyEntry[],
  quiet: AdmitHeavyEntry,
  heavy: AdmitHeavyEntry,
  policy: AdmitHeavyPolicy,
  nowMs: number,
): boolean {
  if (quiet.quiet_yields_heavy) {
    return !(lightHeavy(heavy) && !!quiet.noise_wait)
      && (!!heavy.movable || !quietYieldsToHeavy(grants, quiet, policy, nowMs))
  }
  const fullSizeHeld = countedHeavy(grants).some(
    (grant) => !lightHeavy(grant) && !grant.service && quiet.successor_of !== grant.id,
  )
  return !(lightHeavy(heavy) && (!!quiet.noise_wait || fullSizeHeld))
    && (!!heavy.movable || !quietYieldsToHeavy(grants, quiet, policy, nowMs))
}

function measuredHeavyCores(
  idleSamples: Record<string, AdmitHeavyIdleSample>,
  grant: AdmitHeavyEntry,
  nowMs: number,
): number | undefined {
  if (grant.hold_cores) return undefined
  const avg = idleSamples[grant.id]?.average
  if (!avg || avg.observed_ms < HEAVY_CPU_AVERAGE_MS || nowMs > avg.fresh_until_ms) return undefined
  return avg.cores
}

export function chargedHeavyCores(
  idleSamples: Record<string, AdmitHeavyIdleSample>,
  grant: AdmitHeavyEntry,
  nowMs: number,
  cpuIdlePercent?: number | null,
): number {
  const reserved = grant.cores
  const avg = measuredHeavyCores(idleSamples, grant, nowMs)
  if (avg === undefined) return reserved
  const floor = Math.ceil(reserved / 4)
  if (avg <= reserved / 4) return floor
  if (cpuIdlePercent == null || cpuIdlePercent < 20) return reserved
  if (avg <= reserved / 2) return Math.ceil(avg)
  if (cpuIdlePercent <= 30) return reserved
  // with room to spare, ramp back to the full charge between half and three quarters of the booking.
  return Math.min(reserved, Math.max(Math.ceil(avg), Math.floor(2 * avg - reserved / 2)))
}

function reservedHeavyCoresMode(
  grants: readonly AdmitHeavyEntry[],
  idleSamples: Record<string, AdmitHeavyIdleSample>,
  cpuRepayments: readonly AdmitHeavyCpuRepayment[],
  nowMs: number,
  useMeasured: boolean,
  cpuIdlePercent?: number | null,
): number {
  const heavy = countedHeavy(grants)
  let total = 0
  for (const grant of heavy) {
    if (grant.id.startsWith('maintenance-') && grant.pgid == null) continue
    total += useMeasured ? chargedHeavyCores(idleSamples, grant, nowMs, cpuIdlePercent) : grant.cores
  }
  for (const debt of cpuRepayments) {
    if (debt.until_ms > nowMs && heavy.every((grant) => grant.id !== debt.id)) {
      total += debt.cores
    }
  }
  return total
}

function nominalOvercommitBlocker(
  nominal: number,
  requested: number,
  totalCores: number,
): string | undefined {
  if (totalCores === 0) return undefined
  const cap = totalCores + Math.max(1, Math.floor(totalCores / 2))
  if (nominal + requested > cap) {
    return `${nominal} cores reserved of ${totalCores} cores, under the ${requested} requested`
  }
}

function commandPreview(command: string): string {
  const chars = [...command]
  const truncated = chars.length > 120 ? `${chars.slice(0, 120).join('')}…` : command
  return truncated.trim().split(/\s+/).join(' ')
}

function holderLabel(entry: AdmitHeavyEntry): string {
  const command = commandPreview(entry.command)
  return entry.session ? `${entry.session}: ${command}` : `pid ${entry.holder_pid}: ${command}`
}

function formatAge(nowMs: number, sinceMs: number): string {
  const secs = Math.floor(Math.max(0, nowMs - sinceMs) / 1000)
  return secs >= 60 ? `${Math.floor(secs / 60)}m` : `${secs}s`
}

function heldQuietSummary(grants: readonly AdmitHeavyEntry[], nowMs: number): string {
  const held = grants
    .filter((grant) => grant.kind === 'quiet')
    .map((grant) =>
      grant.granted_ms != null
        ? `${holderLabel(grant)} for ${formatAge(nowMs, grant.granted_ms)}`
        : `${holderLabel(grant)} (held age unknown)`,
    )
  if (held.length === 0) return 'a quiet window is held'
  if (held.length === 1) return `a quiet window is held by ${held[0]}`
  return `quiet windows are held by ${held.join('; ')}`
}

function heldHeavySummary(grants: readonly AdmitHeavyEntry[], nowMs: number): string {
  const held = [...grants].sort((a, b) => {
    const aNone = a.granted_ms == null ? 1 : 0
    const bNone = b.granted_ms == null ? 1 : 0
    if (aNone !== bNone) return aNone - bNone
    return (a.granted_ms ?? 0) - (b.granted_ms ?? 0)
  })
  if (held.length === 0) return 'no heavy window is held'
  const parts = held.map((grant) =>
    grant.granted_ms != null
      ? `${holderLabel(grant)} for ${formatAge(nowMs, grant.granted_ms)}`
      : `${holderLabel(grant)} (held age unknown)`,
  )
  return `${held.length} heavy window(s) held: ${parts.join('; ')}`
}

function earlierQuietReason(
  grants: readonly AdmitHeavyEntry[],
  quiet: AdmitHeavyEntry,
  policy: AdmitHeavyPolicy,
  nowMs: number,
): string {
  const remaining = quietWaitRemainingMs(quiet, policy, nowMs)
  const deadline = remaining !== undefined
    ? `, admission deadline in ${formatAge(remaining, 0)}`
    : ', admission deadline unset'
  return `an earlier quiet request goes first (${holderLabel(quiet)}, waiting ${formatAge(nowMs, quiet.since_ms)}, draining ${heldHeavySummary(countedHeavy(grants), nowMs)}${deadline})`
}

function heavyQuietWait(grants: readonly AdmitHeavyEntry[], nowMs: number): string | undefined {
  if (grants.some((grant) => grant.kind === 'quiet')) {
    return heldQuietSummary(grants, nowMs)
  }
}

function scopeParts(scope: string): [string, string | undefined] {
  const eq = scope.indexOf('=')
  return eq >= 0 ? [scope.slice(0, eq), scope.slice(eq + 1)] : [scope, undefined]
}

function scopeWait(
  grants: readonly AdmitHeavyEntry[],
  pending: readonly AdmitHeavyEntry[],
  me: AdmitHeavyEntry,
): string | undefined {
  const myScopes = me.scopes ?? []
  if (myScopes.length === 0) return undefined
  const shared = (other: AdmitHeavyEntry) => {
    const otherScopes = other.scopes ?? []
    for (const scope of myScopes) {
      const [name, group] = scopeParts(scope)
      for (const candidate of otherScopes) {
        const [otherName, otherGroup] = scopeParts(candidate)
        if (name === otherName && (group === undefined || otherGroup === undefined || group !== otherGroup)) {
          return scope
        }
      }
    }
    return undefined
  }
  const rival = (other: AdmitHeavyEntry) => other.id !== me.id && me.successor_of !== other.id
  for (const grant of grants) {
    if (!rival(grant)) continue
    const scope = shared(grant)
    if (scope !== undefined) return `scope ${scope} is held by ${holderLabel(grant)}`
  }
  for (const entry of pending) {
    if (entry.id === me.id) break
    if (!rival(entry) || entry.unavailable || entry.quiet_deferred) continue
    if (lightHeavy(me) && entry.kind === 'quiet' && entry.noise_wait) continue
    const scope = shared(entry)
    if (scope !== undefined) return `scope ${scope} is claimed by an earlier request (${holderLabel(entry)})`
  }
  return undefined
}

function memoryReservation(
  entry: AdmitHeavyEntry,
  budget: number,
  policy: AdmitHeavyPolicy,
): number {
  if (entry.memory_exempt) return 0
  const memMib = entry.memory_mib ?? 0
  const asked = entry.kind === 'heavy' && !lightHeavy(entry) && memMib === 0
    ? policy.heavy_unsized_memory_mib_per_core != null
      ? Math.min(budget, policy.heavy_unsized_memory_mib_per_core * Math.max(1, entry.cores))
      : budget
    : memMib
  return entry.expected_memory_mib != null ? Math.min(entry.expected_memory_mib, asked) : asked
}

function availableMemoryFloor(me: AdmitHeavyEntry, policy: AdmitHeavyPolicy): number {
  if (me.memory_exempt || policy.minimum_available_memory_mib === 0) return 0
  const memMib = me.memory_mib ?? 0
  const extra = me.successor_of == null
    ? me.expected_memory_mib != null ? Math.min(me.expected_memory_mib, memMib) : memMib
    : 0
  return policy.minimum_available_memory_mib + extra
}

function memoryWait(
  grants: readonly AdmitHeavyEntry[],
  me: AdmitHeavyEntry,
  policy: AdmitHeavyPolicy,
): string | undefined {
  const budget = policy.heavy_memory_mib
  if (budget == null) return undefined
  const requested = memoryReservation(me, budget, policy)
  if (requested === 0) return undefined
  const exclusive = me.kind === 'heavy'
    && (me.memory_mib ?? 0) === 0
    && me.expected_memory_mib == null
    && policy.heavy_unsized_memory_mib_per_core == null
  let held = 0
  for (const grant of grants) {
    if (grant.id === me.id || me.successor_of === grant.id) continue
    if (exclusive && grant.service) continue
    held += memoryReservation(grant, budget, policy)
  }
  if (held + requested > budget) {
    return `${held} MiB reserved of the ${budget} MiB budget, under the ${requested} MiB requested`
  }
}

function gibPair(sample: number, floor: number): [string, string] {
  for (let places = 0; places <= 3; places++) {
    const a = sample.toFixed(places)
    const b = floor.toFixed(places)
    if (a !== b) {
      const trim = (text: string) => text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
      return [trim(a), trim(b)]
    }
  }
  return [String(sample), String(floor)]
}

function diskBlocker(measured: AdmitHeavyMeasured, policy: AdmitHeavyPolicy): string | undefined {
  const needed = policy.minimum_free_disk_gib
  if (measured.free_disk_gib != null && measured.free_disk_gib < needed) {
    const on = measured.free_disk_volume ? ` on ${measured.free_disk_volume}` : ''
    const [shown, floor] = gibPair(measured.free_disk_gib, needed)
    return `free disk ${shown} GiB${on} is under the ${floor} GiB a new job needs`
  }
  if (
    policy.maximum_external_disk_used_percent > 0
    && measured.external_disk_used_percent != null
    && measured.external_disk_used_percent >= policy.maximum_external_disk_used_percent
  ) {
    const on = measured.free_disk_volume ? ` ${measured.free_disk_volume}` : ''
    return `external volume${on} is ${measured.external_disk_used_percent.toFixed(1)}% used, at or over the ${policy.maximum_external_disk_used_percent}% cap`
  }
  if (
    policy.minimum_home_free_disk_gib > 0
    && measured.home_free_disk_gib != null
    && measured.home_free_disk_gib < policy.minimum_home_free_disk_gib
  ) {
    const on = measured.home_free_disk_volume ? ` on ${measured.home_free_disk_volume}` : ''
    const [shown, floor] = gibPair(measured.home_free_disk_gib, policy.minimum_home_free_disk_gib)
    return `HOME free disk ${shown} GiB${on} is under the ${floor} GiB floor`
  }
}

function maxRequestCores(totalCores: number, idlePercent: number): number {
  return Math.ceil(totalCores * (1 - idlePercent / 100))
}

function heavyBlocker(
  measured: AdmitHeavyMeasured,
  policy: AdmitHeavyPolicy,
  me: AdmitHeavyEntry,
  idleFloor: number,
  cpuIdlePercent: number | null | undefined,
  heldCores: number,
  requestedCores: number,
): string | undefined {
  const pressure = me.memory_exempt ? 'normal' : measured.memory_pressure
  if (pressure === 'critical') return 'memory pressure is critical'
  const memFloor = availableMemoryFloor(me, policy)
  if (memFloor > 0) {
    if (measured.memory_available_bytes == null) return 'available memory sample is missing'
    if (measured.memory_available_bytes < memFloor * MIB) {
      return `available memory ${Math.floor(measured.memory_available_bytes / MIB)} MiB is under the ${memFloor} MiB heavy-work requirement`
    }
  }
  const disk = diskBlocker(measured, policy)
  if (disk) return disk
  if (policy.minimum_home_free_disk_gib > 0 && measured.home_free_disk_gib == null) {
    return 'HOME free disk sample is missing'
  }
  if (cpuIdlePercent != null && cpuIdlePercent < idleFloor) {
    return `CPU idle ${cpuIdlePercent.toFixed(0)}% is under the ${idleFloor.toFixed(0)}% heavy-work floor`
  }
  if (pressure == null) return 'memory pressure sample is missing'
  if (cpuIdlePercent == null || !Number.isFinite(cpuIdlePercent)) return 'CPU idle sample is missing'
  if (measured.free_disk_gib == null) return 'free disk sample is missing'
  const total = measured.cores
  const used = Math.max(((100 - cpuIdlePercent) / 100) * total, heldCores)
  const budget = total * (1 - idleFloor / 100)
  const available = Math.max(0, budget - used)
  if (used >= total && requestedCores === 0) {
    return `CPU ${(100 - cpuIdlePercent).toFixed(0)}% busy on ${total} cores leaves none free for work without a size`
  }
  if (
    policy.whole_host_idle_percent != null
    && requestedCores >= budget
    && requestedCores <= Math.ceil(budget)
  ) {
    if (heldCores > 0) {
      return `${heldCores} cores reserved by other work; a whole-host request starts with none`
    }
    if (cpuIdlePercent < policy.whole_host_idle_percent) {
      return `CPU ${cpuIdlePercent.toFixed(0)}% idle, under the ${policy.whole_host_idle_percent.toFixed(0)}% a whole-host request needs to start`
    }
    return undefined
  }
  const needed = requestedCores <= Math.ceil(budget)
    ? Math.min(requestedCores, budget * (1 - WHOLE_BUDGET_NOISE))
    : requestedCores
  if (available < needed) {
    return `${available.toFixed(1)} cores free (CPU ${(100 - cpuIdlePercent).toFixed(0)}% busy, ${heldCores} reserved, of ${total} cores, ${idleFloor.toFixed(0)}% idle floor), under the ${requestedCores} requested`
  }
}

function hostAdmissionWaitAt(
  admission: AdmitHeavyHostAdmission,
  priority: number,
  cores: number,
): string | undefined {
  if (admission.decision !== 'wait') return undefined
  if (admission.pass_priority != null && priority >= admission.pass_priority) return undefined
  if (admission.pass_cores != null && cores <= admission.pass_cores) return undefined
  return admission.reason
}

function lentToHeavyIds(
  grants: readonly AdmitHeavyEntry[],
  idleSamples: Record<string, AdmitHeavyIdleSample>,
  measured: AdmitHeavyMeasured,
  policy: AdmitHeavyPolicy,
): string[] {
  if (policy.idle_heavy_lend_ms <= 0) return []
  if (measured.memory_pressure === 'warning' || measured.memory_pressure === 'critical') return []
  const freshMs = policy.idle_heavy_sample_ms * 2
  const out: string[] = []
  for (const grant of grants) {
    if (grant.kind !== 'heavy' || grant.hold_cores) continue
    const sample = idleSamples[grant.id]
    if (!sample) continue
    if (Math.max(0, measured.now_ms - sample.at_ms) > freshMs) continue
    const idleLends = sample.idle_since_ms != null
      && Math.max(0, sample.at_ms - sample.idle_since_ms) >= policy.idle_heavy_lend_ms
    const lightLends = sample.light_since_ms != null
      && Math.max(0, sample.at_ms - sample.light_since_ms) >= policy.idle_heavy_lend_ms
    if (idleLends || lightLends) out.push(grant.id)
  }
  return out
}

function heavyLimitBlocker(
  fullGrants: readonly AdmitHeavyEntry[],
  policy: AdmitHeavyPolicy,
  light: boolean,
  service: boolean,
): string | undefined {
  if (light) return undefined
  const limits = policy.heavy_limits
  if (!limits || limits.max_jobs === 0) return undefined
  if (policy.live_agents == null) return 'heavy admission counts are unavailable'
  if (policy.live_agents > limits.max_live_agents) {
    return `${policy.live_agents} live agents, over the ${limits.max_live_agents}-agent limit for heavy work`
  }
  const heldJobs = countedHeavy(fullGrants).filter(
    (grant) => !grant.service && !lightHeavy(grant) && !grant.id.startsWith('maintenance-'),
  ).length
  if (!service && heldJobs >= limits.max_jobs) {
    return `${heldJobs} heavy jobs held, at the ${limits.max_jobs}-job limit`
  }
}

type CoreVerdict = Pick<AdmitHeavyDecision, 'decision' | 'reason' | 'charged_cores' | 'quiet_blocker'> & {
  heavyLimitReached?: boolean
  scopeBlocked?: boolean
}

function evaluateHeavyCore(
  state: AdmitHeavyState,
  me: AdmitHeavyEntry,
  viewGrants: readonly AdmitHeavyEntry[] = state.grants,
  viewPending: readonly AdmitHeavyEntry[] = state.pending,
  measured = state.measured,
): CoreVerdict {
  const { grants: fullGrants, pending: fullPending, policy } = state
  const idleSamples = state.idle_samples ?? {}
  const cpuRepayments = state.cpu_repayments ?? []
  const nowMs = measured.now_ms
  const heldCores = reservedHeavyCoresMode(viewGrants, idleSamples, cpuRepayments, nowMs, true, measured.cpu_idle_percent)
  const nominalHeld = reservedHeavyCoresMode(viewGrants, idleSamples, cpuRepayments, nowMs, false)
  const light = lightHeavy(me)

  const limitReason = heavyLimitBlocker(fullGrants, policy, light, !!me.service)
  if (limitReason) {
    return { decision: 'wait', reason: limitReason, charged_cores: heldCores, heavyLimitReached: true }
  }
  if (policy.heavy_memory_mib != null) {
    const requested = memoryReservation(me, policy.heavy_memory_mib, policy)
    if (requested > policy.heavy_memory_mib) {
      return {
        decision: 'refuse',
        reason: `${requested} MiB requested, over the machine's ${policy.heavy_memory_mib} MiB reservation budget`,
        charged_cores: heldCores,
      }
    }
  }
  const leavesRecoveryMargin = measured.cpu_idle_percent != null
    && measured.cores > 0
    && measured.cpu_idle_percent - (me.cores / measured.cores) * 100 >= measured.recovery_idle_percent
  if (!light && !leavesRecoveryMargin && measured.governor_paused_jobs > 0) {
    return {
      decision: 'wait',
      reason: `${measured.governor_paused_jobs} governor-paused jobs await recovery; the governor resumes jobs that fit spare CPU capacity above its floor (\`tm machine load\` names each job and its session)`,
      charged_cores: heldCores,
    }
  }
  if (me.requires_console && measured.console_aqua === false) {
    return {
      decision: 'unavailable',
      reason: 'console has no live Aqua session; restoring it needs a console login',
      charged_cores: heldCores,
    }
  }
  const disk = diskBlocker(measured, policy)
  if (disk) {
    return { decision: 'unavailable', reason: disk, charged_cores: heldCores }
  }
  if (policy.heavy_windows === 0) {
    return { decision: 'refuse', reason: 'this machine takes no heavy windows', charged_cores: heldCores }
  }
  if (measured.cores > 0 && me.cores > measured.cores) {
    return {
      decision: 'refuse',
      reason: `${me.cores} cores requested, over the machine's ${measured.cores}`,
      charged_cores: heldCores,
    }
  }
  const idleFloor = light
    ? (measured.host_admission.narrow_idle_percent ?? measured.host_admission.heavy_idle_percent)
    : measured.host_admission.heavy_idle_percent
  const largest = maxRequestCores(measured.cores, idleFloor)
  if (measured.cores > 0 && me.cores > largest) {
    return {
      decision: 'refuse',
      reason: `${me.cores} cores requested, over the ${largest} this machine can schedule with its ${idleFloor.toFixed(0)}% idle floor (of ${measured.cores} cores)`,
      charged_cores: heldCores,
    }
  }
  if (!(light && policy.quiet_admits_narrow)) {
    const quietHeld = heavyQuietWait(viewGrants, nowMs)
    if (quietHeld) {
      return { decision: 'wait', reason: quietHeld, charged_cores: heldCores }
    }
  }
  // same order as quiet_head in src/windows.rs
  let earlierQuiet: AdmitHeavyEntry | undefined
  for (const p of viewPending) {
    if (p.id === me.id) break
    if (queuedQuiet(p, policy, nowMs)) {
      if (!earlierQuiet || askedPriority(p) > askedPriority(earlierQuiet)) earlierQuiet = p
    } else if (earlierQuiet && p.kind === 'heavy' && (heavyBarrier(p) || p.scopes?.length)) {
      break
    }
  }
  const quietBlocker = earlierQuiet && quietBlocksLaterHeavy(viewGrants, earlierQuiet, me, policy, nowMs)
    ? earlierQuiet
    : undefined
  if (me.successor_of == null && !(light && policy.quiet_admits_narrow) && quietBlocker) {
    // a held scope would still block the job if the quiet request left.
    const heldScope = scopeWait(fullGrants, [], me)
    return {
      decision: 'wait',
      reason: heldScope ?? earlierQuietReason(viewGrants, quietBlocker, policy, nowMs),
      quiet_blocker: heldScope ? undefined : quietBlocker.id,
      scopeBlocked: !!heldScope,
      charged_cores: heldCores,
    }
  }

  const backfillPatienceMs = policy.heavy_backfill_secs * 1000
  const overdue = (entry: AdmitHeavyEntry) => {
    let patience = backfillPatienceMs * 2
    if (entry.cores > 0 && entry.cores * 4 <= measured.cores) {
      patience = Math.min(patience, SMALL_HEAVY_OVERDUE_MS)
    }
    return patience > 0 && Math.max(0, nowMs - entry.since_ms) >= patience
  }

  let aheadCores = 0
  let afterReleaseCores = 0
  let aheadMemory = 0

  const fitsBesideBlocked = (ahead: AdmitHeavyEntry): boolean => {
    // a declared probe yields only if it takes an overdue build's turn. barriers are never probes.
    if (light) {
      return me.cores < ahead.cores || !overdue(ahead)
        || nominalHeld + me.cores + ahead.cores <= measured.cores
        || evaluateHeavyCore(state, ahead, viewGrants, viewPending, measured).decision !== 'allow'
    }
    if (policy.heavy_backfill_secs === 0 || memoryWait(viewGrants, me, policy) !== undefined) {
      return false
    }
    // perf: reserve the next opening for overdue priority work. a 55s release
    // comparison waited 347s while smaller builds could take its cores.
    const patient = nowMs >= ahead.since_ms + backfillPatienceMs
      || (effectivePriority(ahead, policy, nowMs) > effectivePriority(me, policy, nowMs)
        && (overdue(ahead) || memoryWait(viewGrants, ahead, policy) !== undefined))
    const quietAllows = quietBlocker === undefined
    let memoryBeside = true
    if (policy.heavy_memory_mib != null) {
      const budget = policy.heavy_memory_mib
      const reserved = (entry: AdmitHeavyEntry) => memoryReservation(entry, budget, policy)
      let services = 0
      let nonServices = 0
      let maxNonService = 0
      for (const grant of viewGrants) {
        const res = reserved(grant)
        if (grant.service) services += res
        else {
          nonServices += res
          if (res > maxNonService) maxNonService = res
        }
      }
      const held = services + nonServices
      const drained = Math.max(0, held - maxNonService)
      const mine = reserved(me)
      const theirs = reserved(ahead)
      const fitsMem = (h: number, beside: number) => h + beside + theirs <= budget
      const together = aheadMemory + mine
      if (mine > 0 && !fitsMem(held, together)) {
        memoryBeside = !(fitsMem(held, 0) && fitsMem(drained, aheadMemory))
        const stillFits = fitsMem(drained, together)
          || !fitsMem(services, 0)
          || (aheadMemory > 0 && !fitsMem(drained, aheadMemory) && fitsMem(drained, mine))
        if (patient && !(quietAllows && stillFits)) return false
      }
      aheadMemory += theirs
    }
    const fitsUnder = (cores: number) =>
      heavyBlocker(measured, policy, me, idleFloor, measured.cpu_idle_percent, heldCores + aheadCores, cores) === undefined
      && nominalOvercommitBlocker(nominalHeld + aheadCores, cores, measured.cores) === undefined
    const fitsAfterRelease = (freed: number, extraCores: number, heldAfter: number) => {
      const cpuIdle = measured.cpu_idle_percent != null && measured.cores > 0
        ? Math.min(
            100,
            Math.max(
              0,
              ((measured.cores - (Math.max(0, ((100 - measured.cpu_idle_percent) / 100) * measured.cores - freed) + extraCores))
                / measured.cores)
                * 100,
            ),
          )
        : measured.cpu_idle_percent
      return heavyBlocker(measured, policy, me, idleFloor, cpuIdle, heldAfter + extraCores, ahead.cores) === undefined
    }
    const meFits = fitsUnder(me.cores)
    const aheadFits = fitsUnder(ahead.cores)
    const smallerFits = ahead.cores > me.cores && meFits && !aheadFits
    const viewHeavy = countedHeavy(viewGrants)
    const fitsBesideAfterRelease = (fits: (extra: number) => boolean) => {
      const afterBase = aheadCores + afterReleaseCores
      if (fits(afterBase + me.cores)) {
        afterReleaseCores += ahead.cores
        return true
      }
      return afterBase > 0 && !fits(afterBase) && fits(aheadCores + me.cores)
    }
    if (smallerFits) {
      if (!patient) return true
      if (quietAllows) {
        const drainable = viewHeavy.filter((grant) => !grant.service)
        // an overdue head can start on nominal cores even when outside CPU stays busy.
        // preserve that opening now or after even the smallest grant releases.
        if (overdue(ahead)) {
          const needed = nominalHeld + ahead.cores
          const release = needed > measured.cores && drainable.length > 0
            ? Math.min(...drainable.map((g) => g.cores))
            : 0
          const spare = measured.cores + release - needed
          if (fitsBesideAfterRelease((extra) => extra <= spare)) return true
          if (
            spare >= 0
            && memoryWait(viewGrants, ahead, policy) === undefined
            && heavyBlocker(measured, policy, ahead, 0, 100, 0, ahead.cores) === undefined
          ) return false
        }
        if (drainable.length === 0) return true
        const releasableCores = viewHeavy.reduce(
          (sum, grant) => sum + Math.max(measuredHeavyCores(idleSamples, grant, nowMs) ?? 0, grant.cores),
          0,
        )
        if (!fitsAfterRelease(releasableCores, 0, 0)) return true
      }
    }
    if (patient && quietAllows && smallerFits && viewHeavy.length > 0) {
      let largestGrant = viewHeavy[0]!
      let largestCharge = chargedHeavyCores(idleSamples, largestGrant, nowMs, measured.cpu_idle_percent)
      for (let i = 1; i < viewHeavy.length; i++) {
        const g = viewHeavy[i]!
        const c = chargedHeavyCores(idleSamples, g, nowMs, measured.cpu_idle_percent)
        if (c >= largestCharge) {
          largestGrant = g
          largestCharge = c
        }
      }
      const largestIdle = idleSamples[largestGrant.id]?.idle_since_ms != null
      const freed = measuredHeavyCores(idleSamples, largestGrant, nowMs) ?? (largestIdle ? 0 : largestGrant.cores)
      const nominalAfter = Math.max(0, nominalHeld - largestGrant.cores)
      return fitsBesideAfterRelease((extra) =>
        nominalOvercommitBlocker(nominalAfter + extra, ahead.cores, measured.cores) === undefined
        && fitsAfterRelease(freed, extra, Math.max(0, heldCores - largestCharge)))
    }
    const beside = (!patient || quietAllows)
      && memoryBeside
      && meFits
      && aheadFits
      && fitsUnder(ahead.cores + me.cores)
    if (beside) aheadCores += ahead.cores
    return beside
  }

  if (!me.resource_sized) {
    const heldByPolicy = (entry: AdmitHeavyEntry) =>
      hostAdmissionWaitAt(measured.host_admission, askedPriority(entry), entry.cores) !== undefined
    const mayStart = !heldByPolicy(me)
    const mine = effectivePriority(me, policy, nowMs)
    const myPlace = viewPending.findIndex((p) => p.id === me.id)
    for (let place = 0; place < viewPending.length; place++) {
      const p = viewPending[place]!
      if (!heavyBarrier(p) || p.id === me.id) continue
      if (
        myPlace >= 0
        && myPlace < place
        && viewPending.slice(myPlace + 1, place).some(
          (mid) => queuedQuiet(mid, policy, nowMs) && quietBlocksLaterHeavy(viewGrants, mid, p, policy, nowMs),
        )
      ) {
        continue
      }
      if (scopeWait(fullGrants, fullPending, p) !== undefined) continue
      if (mayStart && heldByPolicy(p)) continue
      const theirs = effectivePriority(p, policy, nowMs)
      if ((theirs > mine || (theirs === mine && (myPlace < 0 || place < myPlace))) && !fitsBesideBlocked(p)) {
        const kind = theirs > mine ? 'a higher-priority heavy request' : 'an earlier heavy request'
        return {
          decision: 'wait',
          reason: `${kind} goes first (${holderLabel(p)}, waiting ${formatAge(nowMs, p.since_ms)})`,
          charged_cores: heldCores,
        }
      }
    }
  }

  const scopeReason = scopeWait(fullGrants, fullPending, me)
  if (scopeReason) {
    return { decision: 'wait', reason: scopeReason, charged_cores: heldCores, scopeBlocked: true }
  }
  const memReason = memoryWait(viewGrants, me, policy)
  if (memReason) {
    return { decision: 'wait', reason: memReason, charged_cores: heldCores }
  }

  const normalHeavy = (held: number, nominal: number) =>
    heavyBlocker(measured, policy, me, idleFloor, measured.cpu_idle_percent, held, me.cores)
    ?? nominalOvercommitBlocker(nominal, me.cores, measured.cores)
  let blocker = normalHeavy(heldCores + aheadCores, nominalHeld + aheadCores)
  if (blocker !== undefined && overdue(me)) {
    const nominal = nominalHeld + aheadCores
    if (measured.cores > 0 && nominal + me.cores > measured.cores) {
      blocker = `${nominal} cores reserved of ${measured.cores} cores, under the ${me.cores} requested`
    } else {
      blocker = heavyBlocker(measured, policy, me, 0, 100, nominal, me.cores)
    }
  }
  if (!light && blocker === undefined) {
    const admissionReason = hostAdmissionWaitAt(measured.host_admission, askedPriority(me), me.cores)
    if (admissionReason) {
      return { decision: 'wait', reason: admissionReason, charged_cores: heldCores }
    }
  }
  if (blocker !== undefined) {
    return { decision: 'wait', reason: blocker, charged_cores: heldCores }
  }
  return { decision: 'allow', reason: 'heavy window admitted', charged_cores: heldCores }
}

export function decideAdmitHeavy(
  state: AdmitHeavyState,
  request: AdmitHeavyRequest,
): AdmitHeavyDecision {
  const me = request.entry
  const idleSamples = state.idle_samples ?? {}
  const { measured, policy } = state
  const lentIds = lentToHeavyIds(state.grants, idleSamples, measured, policy)
  const lentSet = new Set(lentIds)
  const viewGrants = lentIds.length > 0
    ? state.grants.filter((grant) => grant.kind !== 'heavy' || !lentSet.has(grant.id))
    : state.grants
  const viewPending = !lightHeavy(me)
    ? state.pending.map((entry) =>
        entry.kind === 'quiet' && entry.noise_wait && !quietYieldsToHeavy(state.grants, entry, policy, measured.now_ms)
          ? { ...entry, noise_wait: false }
          : entry,
      )
    : state.pending

  const result = evaluateHeavyCore(state, me, viewGrants, viewPending)
  const lendFrom = result.decision === 'allow' && lentIds.length > 0
    && evaluateHeavyCore(state, me).decision !== 'allow' ? lentIds : []
  const waitsOnCpuIdle = result.decision === 'wait' && !result.heavyLimitReached && !result.scopeBlocked
    && evaluateHeavyCore(state, me, viewGrants, viewPending, { ...measured, cpu_idle_percent: 100 }).decision === 'allow'

  let drainingWholeHostHead: string | null = null
  if (!waitsOnCpuIdle && result.decision === 'wait' && state.grants.length === 0) {
    const head = state.pending[0]
    if (
      head
      && head.id !== me.id
      && head.kind === 'heavy'
      && head.cores === measured.cores
      && effectivePriority(head, policy, measured.now_ms) >= effectivePriority(me, policy, measured.now_ms)
    ) {
      drainingWholeHostHead = head.id
    }
  }

  return {
    decision: result.decision,
    reason: result.reason,
    charged_cores: result.charged_cores,
    lend_from: lendFrom,
    waits_on_cpu_idle: waitsOnCpuIdle,
    draining_whole_host_head: drainingWholeHostHead,
    quiet_blocker: result.quiet_blocker,
  }
}

export default defineRule<'window'>((ctx, request) => {
  if (request.operation === 'window') {
    return decideWindow(ctx.state as WindowState, request as WindowRequest)
  }
  if (request.operation === 'admit_heavy') {
    return decideAdmitHeavy(ctx.state as AdmitHeavyState, request as AdmitHeavyRequest)
  }
  return decideWindowBackground(
    ctx.state as WindowActivity,
    request as { operation: 'quiet_defer' | 'maintenance' },
  )
})
