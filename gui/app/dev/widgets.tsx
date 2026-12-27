import { style, systemColor, useGlobalSearchParams, useSafeAreaInsets } from 'one'
import { useState } from 'react'
import { nowMs } from '~/features/tm/now'
import type { PluginValueRow } from '~/features/tm/zeroSchema'
import { metricSlug, publishedValues, widgetFreshness } from '~/features/widgets/widgetDisplay'
import { widgetId, type WidgetDefinition, type WidgetSize } from '~/features/widgets/widgetModel'
import fixture from '~/features/widgets/widgetsFixture.json'
import { column, row } from '~/interface/layout'
import { clockTime, hourLabel } from '~/interface/tm/textUtils'
import { WidgetBody } from '~/interface/tm/widgets/PlacedWidget'
import type { WidgetValues } from '~/interface/tm/widgets/widgetData'

// a hidden design board for widgets, captured by `scripts/capture.ts widgets`:
// two widgets as their collectors publish them, their timestamps moved so every age
// reads as it did when collected, at each size, in each freshness state, and as pages.
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const WIDGETS = Object.fromEntries((fixture.widgets as unknown as { definition: WidgetDefinition; values: PluginValueRow['values']; sources: PluginValueRow['sources'] }[])
  .map((widget) => [widget.definition.id, widget]))

// every timestamp in the snapshot, moved by `delta`
function shifted<T>(value: T, delta: number): T {
  if (Array.isArray(value)) return value.map((entry) => shifted(entry, delta)) as T
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    typeof entry === 'number' && key.endsWith('_ms') && key !== 'bin_ms' ? entry + delta : shifted(entry, delta),
  ])) as T
}

type Case = { id: string; caption: string; widget?: string; size?: WidgetSize; page?: string; item?: string; published?: number; run?: number; error?: string; failed?: string; asleep?: boolean; offline?: boolean }

const LIVE = { published: 2 * MINUTE, run: 2 * MINUTE }
const SIZES: Case[] = ['releases', 'beta'].flatMap((widget) => (['small', 'medium', 'large', 'tiny'] as const).map((size) => ({
  id: widget === 'releases' ? `widget-${size}` : `${widget}-${size}`, caption: size[0]!.toUpperCase() + size.slice(1), widget, size, ...LIVE,
})))
// each widget's page, and the page of every metric with a past
const PAGES: Case[] = Object.values(WIDGETS).flatMap(({ definition, values }) => [
  undefined,
  ...Object.values(values).flatMap((value) => Array.isArray(value) ? value.flatMap((entry) => 'history' in entry ? metricSlug(entry.label) : []) : []),
].map((item) => ({
  id: `page-${definition.id}${item ? `-${item}` : ''}`, caption: '', widget: definition.id, page: item ? `item.${item}` : 'page', item, ...LIVE,
})))
const STATES: Case[] = [
  { id: 'state-fresh', caption: 'Fresh', size: 'medium', published: 2 * MINUTE, run: 2 * MINUTE },
  { id: 'state-partial', caption: 'Partial: one source failed, others current', size: 'medium', published: 2 * MINUTE, run: 2 * MINUTE, failed: 'github' },
  { id: 'state-stale', caption: 'Stale: its machine is asleep, past the 15m target', size: 'medium', published: 19 * HOUR, run: 19 * HOUR, asleep: true },
  { id: 'state-down', caption: 'Collector down: its machine is up, no run in twice its cadence', size: 'medium', published: 3 * HOUR, run: 3 * HOUR },
  { id: 'state-failing', caption: 'Failing: the last run errored', size: 'medium', published: 9 * MINUTE, run: 4 * MINUTE, error: 'gh auth expired' },
  { id: 'state-offline', caption: 'Offline: this device cannot reach Zero', size: 'medium', published: 2 * MINUTE, run: 2 * MINUTE, offline: true },
  { id: 'state-waiting', caption: 'Waiting: nothing published yet', size: 'medium' },
]

function boardValues({ definition, values: collected, sources }: (typeof WIDGETS)[string], entry: Case, options: Record<string, string>, now: number): WidgetValues {
  const age = entry.published ?? 0
  const values = shifted(collected, now - age - fixture.collected_at_ms)
  const row: PluginValueRow | undefined = entry.published === undefined ? undefined : {
    id: widgetId(definition),
    plugin: definition.id,
    scope: definition.scope,
    machine_id: 'studio-64',
    values,
    sources: sources.map((source) => ({
      ...source,
      checked_at_ms: now - entry.run!,
      ...(source.id === entry.failed ? { ok: false, error: 'HTTP 503' } : {}),
    })),
    published_at_ms: now - age,
    run_at_ms: now - entry.run!,
    error: entry.error ?? null,
  }
  const freshness = widgetFreshness({
    row,
    definition,
    connected: !entry.offline,
    now,
    machine: { label: 'studio-64', online: !entry.asleep },
    clock: clockTime,
  })
  return {
    values: publishedValues(values, definition, options, now, { hour: hourLabel, time: clockTime }),
    freshness,
    redacted: !row,
    publisher: row?.machine_id,
  }
}

export default function WidgetsDesignRoute() {
  // `?cases=widget-large,state-stale` shows only those, for a full-screen native capture
  const { cases } = useGlobalSearchParams<{ cases?: string }>()
  return <WidgetsBoard cases={cases} />
}

// the Mac host has no route links, so a capture build renders this directly
export function WidgetsBoard({ cases }: { cases?: string }) {
  const now = nowMs()
  const shown = cases?.split(',')
  const visible = (entry: Case) => !shown || shown.includes(entry.id)
  const insets = useSafeAreaInsets()
  const [options, setOptions] = useState<Record<string, string>>({})
  const setOption = (name: string, value: string) => setOptions((current) => ({ ...current, [name]: value }))
  const draw = (entry: Case) => {
    const widget = WIDGETS[entry.widget ?? 'releases']!
    const pages = widget.definition.pages!
    return (
      <div key={entry.id} {...cell} data-testid={entry.id}>
        {entry.caption ? <div {...caption}>{entry.caption}</div> : null}
        <WidgetBody
          definition={widget.definition}
          size={entry.size}
          page={entry.page ? { source: pages[entry.page] ?? pages.item!, item: entry.item } : undefined}
          values={boardValues(widget, entry, options, now)}
          frame={entry.page ? 'page' : 'titled'}
          active
          setOption={setOption}
        />
      </div>
    )
  }
  return (
    <div {...scroll}>
      <div {...board} style={{ paddingTop: insets.top + 16 }}>
        {SIZES.filter(visible).map((entry) => entry.size === 'tiny' || entry.size === 'small' ? (
          <div key={entry.id} {...pair}>
            <div {...half}>{draw(entry)}</div>
            <div {...half} />
          </div>
        ) : draw(entry))}
        {STATES.filter(visible).map(draw)}
        {PAGES.filter(visible).map(draw)}
      </div>
    </div>
  )
}

const scroll = style(column, { flex: 1, overflowY: 'auto', backgroundColor: systemColor.systemGroupedBackground })
const board = style(column, { gap: 28, padding: '24px 16px 48px', width: '100%', maxWidth: 960, alignSelf: 'center' })
const pair = style(row, { gap: 12, alignItems: 'stretch' })
const half = style(column, { flex: 1, minWidth: 0 })
const cell = style(column, { gap: 8, flexGrow: 1 })
const caption = style({ fontSize: 13, lineHeight: '18px', color: systemColor.secondaryLabel, paddingInline: 4 })
