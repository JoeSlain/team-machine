// published widget values as the blocks draw them. values carry numbers and
// timestamps, so ages, threshold tones and in-flight progress are computed here
// on every tick, the same way on iOS, macOS and web.
import type { WidgetChart, WidgetMetric, WidgetRow, WidgetValue } from '../../../packages/team-machine/src/plugins'
import type { PluginValueRow } from '~/features/tm/zeroSchema'
import type {
  WidgetChartData,
  WidgetDefinition,
  WidgetHistoryData,
  WidgetMetricData,
  WidgetOptions,
  WidgetRange,
  WidgetRowData,
  WidgetTone,
} from './widgetModel'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const UNITS: Record<string, number> = { s: 1000, m: MINUTE, h: HOUR, d: DAY }

// "90s", "5m", "1h" as milliseconds
export function parseDuration(text: string | undefined): number | undefined {
  const match = text?.match(/^(\d+)([smhd])$/)
  return match ? Number(match[1]) * UNITS[match[2]!]! : undefined
}

// a measured span: 45m, 1h 40m, 31h, 4d
export function durationLabel(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / MINUTE)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 10) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  if (hours < 48) return `${Math.round(minutes / 60)}h`
  return `${Math.round(minutes / 60 / 24)}d`
}

// how long ago, as a row's trailing figure: now, 2m, 18h, 4d
export function ageLabel(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

const ago = (ms: number) => (ms < MINUTE ? 'just now' : `${ageLabel(ms)} ago`)

function metricFigure(unit: WidgetMetric['unit'], value: number): string {
  if (unit === 'percent') return `${Math.round(value)}%`
  if (unit === 'duration' || unit === 'age') return durationLabel(value)
  return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1)
}

export function metricDisplay(
  metric: WidgetMetric,
  now: number,
  definition: Pick<WidgetDefinition, 'options'> = {},
  options: WidgetOptions = {},
  labels?: Labels,
): WidgetMetricData {
  const value = metric.unit === 'age' && metric.at_ms !== undefined ? now - metric.at_ms : metric.value
  const detail = metric.target === undefined ? undefined : `${metricFigure(metric.unit, metric.target)} target`
  const about = {
    label: metric.label,
    slug: metricSlug(metric.label),
    subtitle: metric.subtitle,
    detail,
    history: labels && historyDisplay(metric, value, definition, options, labels),
  }
  if (value === null) return { value: '–', ...about }
  return { value: metricFigure(metric.unit, value), ...about, tone: metricTone(metric, value) }
}

type Labels = { hour: (ms: number) => string; time: (ms: number) => string }

function historyDisplay(
  metric: WidgetMetric,
  current: number | null,
  definition: Pick<WidgetDefinition, 'options'>,
  options: WidgetOptions,
  labels: Labels,
): WidgetHistoryData | undefined {
  const picked = metric.history && pickRange(Object.keys(metric.history), definition, options)
  if (!picked) return undefined
  const { start_ms, bin_ms, values } = metric.history![picked.selection]!
  // the line ends at the figure beside it, which an age keeps moving between publishes
  const line = metric.unit === 'age' && current !== null ? [...values.slice(0, -1), current] : values
  const daily = bin_ms >= DAY
  const day = bin_ms * values.length > DAY ? (ms: number) => `${WEEKDAY.format(ms)} ` : () => ''
  return {
    values: line,
    target: metric.target || undefined,
    axis: axisLabels(start_ms, bin_ms, values.length, labels),
    value: (at) => metricFigure(metric.unit, at),
    time: (index) => {
      const ms = start_ms + index * bin_ms
      return index === line.length - 1 ? 'Now' : daily ? DATE.format(ms) : day(ms) + labels.time(ms)
    },
    ticks: (top) => scaleTicks(top, metric.unit === 'duration' || metric.unit === 'age' ? DURATION_STEPS : undefined),
    range: picked.range,
  }
}

// past target is a warning, past danger (twice the target by default) is danger
function metricTone(metric: WidgetMetric, value: number): WidgetTone | undefined {
  const { target } = metric
  if (target === undefined) return undefined
  const higher = metric.better === 'higher'
  const danger = metric.danger ?? (higher ? target / 2 : target * 2)
  if (higher ? value >= target : value <= target) return undefined
  return (higher ? value <= danger : value >= danger) ? 'danger' : 'warning'
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function axisLabels(start: number, bin: number, count: number, labels: Pick<Labels, 'hour'>) {
  const span = bin * count
  const label = span > 8 * DAY ? (ms: number) => DATE.format(ms) : span > 2 * DAY ? (ms: number) => WEEKDAY.format(ms) : labels.hour
  return [label(start), label(start + span / 2), 'Now']
}

const DURATION_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200, 14400].map((minutes) => minutes * MINUTE)

// two to four even steps that reach the top, in clock steps for a duration
function scaleTicks(top: number, steps?: readonly number[]): number[] {
  const size = 10 ** Math.floor(Math.log10(Math.max(1, top)))
  const step = (steps ?? [1, 2, 5, 10, 20, 50].map((share) => Math.max(1, (share * size) / 10)))
    .find((entry) => top / entry <= 4) ?? top / 4
  return Array.from({ length: Math.ceil(top / step) }, (_, index) => (index + 1) * step)
}

// the range the placement's option picked, among those the values carry
function pickRange(keys: readonly string[], definition: Pick<WidgetDefinition, 'options'>, options: WidgetOptions) {
  const [name, option] = Object.entries(definition.options ?? {}).find(([, entry]) =>
    keys.every((key) => Object.hasOwn(entry.choices, key))) ?? []
  const picked = (name && options[name]) || option?.default
  const selection = picked && keys.includes(picked) ? picked : keys[0]
  if (!selection) return undefined
  const range: WidgetRange | undefined = name && option && keys.length > 1
    ? {
        option: name,
        selection,
        options: keys.map((key) => ({ value: key, label: option.choices[key]!, short: shortChoice(option.choices[key]!) })),
      }
    : undefined
  return { selection, range }
}

export function chartDisplay(
  chart: WidgetChart,
  definition: Pick<WidgetDefinition, 'options'>,
  options: WidgetOptions,
  labels: Labels,
): WidgetChartData | undefined {
  const picked = pickRange(Object.keys(chart.ranges), definition, options)
  if (!picked) return undefined
  const range = chart.ranges[picked.selection]!
  const width = Math.max(0, ...range.counts.map((series) => series.length))
  const bins = Array.from({ length: width }, (_, x) => ({
    x,
    y: range.counts.reduce((sum, series) => sum + Math.max(0, series[x] ?? 0), 0),
  }))
  return {
    caption: chart.caption,
    count: bins.reduce((sum, bin) => sum + bin.y, 0).toLocaleString(),
    unit: chart.unit,
    bins,
    stacks: chart.series.length > 1
      ? chart.series.map((series, index) => ({ color: series.color, bins: range.counts[index] ?? [] }))
      : undefined,
    legend: chart.series,
    axis: axisLabels(range.start_ms, range.bin_ms, width, labels),
    range: picked.range,
  }
}

// "24 hours" -> "24h", "7 days" -> "7d", for a segmented control
function shortChoice(label: string) {
  const match = label.match(/^(\d+)\s*([a-z])/i)
  return match ? `${match[1]}${match[2]!.toLowerCase()}` : label
}

// a progress object advances from its start toward its ETA between publishes,
// and holds at 95% once the ETA passes so a slow run never reads as done
export function rowProgress(progress: WidgetRow['progress'], now: number): { value?: number; note?: string } {
  if (progress === undefined) return {}
  if (typeof progress === 'number') return { value: progress }
  const span = Math.max(1, progress.eta_ms - progress.started_ms)
  const value = Math.min(0.95, Math.max(0, (now - progress.started_ms) / span))
  const left = progress.eta_ms - now
  const remaining = left >= MINUTE ? `about ${durationLabel(left)} left` : undefined
  const note = [progress.step, remaining].filter(Boolean).join(', ')
  return { value, note: note ? note[0]!.toUpperCase() + note.slice(1) : undefined }
}

export function rowDisplay(row: WidgetRow, definition: Pick<WidgetDefinition, 'actions'>, now: number): WidgetRowData {
  const progress = rowProgress(row.progress, now)
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    trailing: row.at_ms === undefined ? row.trailing : row.tone ? ago(now - row.at_ms) : ageLabel(now - row.at_ms),
    tone: row.tone,
    color: row.color,
    progress: progress.value,
    note: progress.note,
    session: row.open && 'session' in row.open ? row.open.session : undefined,
    open: row.open,
    actions: (row.actions ?? []).flatMap((id) => {
      const action = definition.actions?.[id]
      return action ? [{ ...action, id, args: { row: row.id } }] : []
    }),
  }
}

const isChart = (value: WidgetValue): value is WidgetChart => !Array.isArray(value)
const isMetrics = (value: WidgetMetric[] | WidgetRow[]): value is WidgetMetric[] => !value.length || 'unit' in value[0]!

export function publishedValues(
  values: Readonly<Record<string, WidgetValue>>,
  definition: Pick<WidgetDefinition, 'options' | 'actions'>,
  options: WidgetOptions,
  now: number,
  labels: Labels,
): Record<string, unknown> {
  const display: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (isChart(value)) {
      const chart = chartDisplay(value, definition, options, labels)
      if (chart) display[key] = chart
    } else if (isMetrics(value)) {
      const metrics = value.map((metric) => metricDisplay(metric, now, definition, options, labels))
      display[key] = metrics
      // <Metric data="key#slug"> picks one figure by its label
      for (const metric of metrics) display[`${key}#${metric.slug}`] = metric
    } else {
      display[key] = value.map((row) => rowDisplay(row, definition, now))
    }
  }
  return display
}

export const metricSlug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// what the frame says about how current the values are. every state keeps
// the last values on screen; dim marks figures older than the stale target.
export type WidgetFreshnessState = 'fresh' | 'partial' | 'stale' | 'down' | 'failing' | 'offline' | 'waiting'
export type WidgetFreshness = {
  state: WidgetFreshnessState
  text: string
  tone?: 'warning' | 'danger'
  symbol?: 'exclamationmark.triangle.fill' | 'clock' | 'wifi.slash'
  dim: boolean
}

export function widgetFreshness({ row, definition, connected, now, machine, clock }: {
  row: Pick<PluginValueRow, 'published_at_ms' | 'run_at_ms' | 'error' | 'sources'> | undefined
  definition: Pick<WidgetDefinition, 'every' | 'staleAfter'>
  connected: boolean
  now: number
  // the publisher: a collector that stopped while its machine is up is down,
  // while one whose machine sleeps leaves values merely stale
  machine: { label: string; online: boolean }
  clock: (ms: number) => string
}): WidgetFreshness {
  if (!row || !row.run_at_ms) return { state: 'waiting', text: 'Waiting for the first run', dim: false }
  const every = parseDuration(definition.every)
  const staleAfter = parseDuration(definition.staleAfter) ?? (every ? every * 2 : undefined)
  const published = row.published_at_ms ? now - row.published_at_ms : Infinity
  const dim = staleAfter !== undefined && published > staleAfter
  if (!connected) {
    const at = row.published_at_ms || row.run_at_ms
    return { state: 'offline', text: `Offline, showing ${clock(at)}`, symbol: 'wifi.slash', dim: false }
  }
  if (row.error) {
    return {
      state: 'failing',
      text: `Last run failed ${ago(now - row.run_at_ms)}: ${row.error}`,
      tone: 'danger',
      symbol: 'exclamationmark.triangle.fill',
      dim,
    }
  }
  if (every && machine.online && now - row.run_at_ms > every * 2) {
    return {
      state: 'down',
      text: `Collector last ran ${ago(now - row.run_at_ms)} on ${machine.label}`,
      tone: 'danger',
      symbol: 'exclamationmark.triangle.fill',
      dim,
    }
  }
  if (dim) {
    return {
      state: 'stale',
      text: `Updated ${ago(published)}, target ${durationLabel(staleAfter!)}`,
      tone: 'warning',
      symbol: 'clock',
      dim,
    }
  }
  const failed = row.sources.filter((source) => !source.ok)
  if (failed.length) {
    const names = failed.map((source) => source.label)
    const since = Math.max(...failed.map((source) => now - source.checked_at_ms))
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
    return {
      state: 'partial',
      text: `${list} failed ${ago(since)}, other sources current`,
      tone: 'warning',
      symbol: 'exclamationmark.triangle.fill',
      dim: false,
    }
  }
  return { state: 'fresh', text: `Updated ${ago(published)}`, dim: false }
}
