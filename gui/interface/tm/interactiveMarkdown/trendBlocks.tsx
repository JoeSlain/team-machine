import { style, systemColor } from 'one'
import * as UI from 'one/ui'
import { Fragment, memo, useState, type ReactNode } from 'react'
import { IS_MOBILE } from '~/features/tm/platform'
import type { WidgetChartData, WidgetHistoryData, WidgetMetricData, WidgetRange, WidgetRowData, WidgetTone } from '~/features/widgets/widgetModel'
import { CheckCircle2, ChevronRight, Clock, TriangleAlert } from '~/interface/icons/lucide'
import { column, fill, lines, row, singleLine, textSize } from '~/interface/layout'
import { useSize } from '~/interface/useSize'
import { Segmented } from '../shellParts'
import { useWidgetInstance, useWidgetValue } from '../widgets/widgetData'
import { useWidgetAction, useWidgetOpen } from '../widgets/widgetTargets'

// a widget's metrics with their past: a row each with a small line, and one
// large on the page its row opens. every platform draws these from here.
const TINT = { accent: systemColor.systemBlue, positive: systemColor.systemGreen, warning: systemColor.systemOrange, danger: systemColor.systemRed } as const satisfies Record<WidgetTone, string>

// a metric held to a target is green while it meets it
const lineColor = (metric: WidgetMetricData) => TINT[metric.tone ?? (metric.history?.target ? 'positive' : 'accent')]

export const Trends = memo(function Trends({ data, limit }: { data: string; limit?: string }) {
  const metrics = useWidgetValue<readonly WidgetMetricData[]>(data)
  const instance = useWidgetInstance()
  const open = useWidgetOpen()
  if (!metrics?.length || !instance) return null
  const compact = instance.size === 'small'
  const shown = limit ? metrics.slice(0, Number(limit)) : metrics
  const pages = instance.definition.pages
  return (
    <div {...column}>
      {shown.map((metric, index) => {
        const item = pages?.[`item.${metric.slug}`] ?? pages?.item ? metric.slug : undefined
        const content = instance.redacted ? <TrendSkeleton /> : (
          <>
            <div {...rowText}>
              <span {...rowTitle}>{metric.label}</span>
              {metric.subtitle ? <span {...rowDetail}>{metric.subtitle}</span> : null}
            </div>
            {!compact && metric.history && measuredTwice(metric.history) ? <TrendLine metric={metric} history={metric.history} /> : null}
            <span {...rowValue} style={{ color: metric.tone && TINT[metric.tone], minWidth: compact ? undefined : VALUE_WIDTH }}>{metric.value}</span>
          </>
        )
        return (
          <Fragment key={metric.label}>
            {index ? <div {...hairline} /> : null}
            {item && !instance.redacted ? (
              <UI.Button {...trendButton} aria-label={[metric.label, metric.value, metric.subtitle].filter(Boolean).join(', ')} onClick={() => open({ item })}>
                {content}
              </UI.Button>
            ) : <div {...trendRow}>{content}</div>}
          </Fragment>
        )
      })}
    </div>
  )
})

const LINE_WIDTH = 76
const LINE_HEIGHT = 30
const VALUE_WIDTH = 68

function TrendLine({ metric, history }: { metric: WidgetMetricData; history: WidgetHistoryData }) {
  const { line, area, targetY } = plot(history, LINE_WIDTH, LINE_HEIGHT, peakOf(history))
  return (
    <svg width={LINE_WIDTH} height={LINE_HEIGHT} viewBox={`0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`} style={{ color: lineColor(metric), flexShrink: 0 }} aria-hidden>
      {targetY === undefined ? null : <TargetLine y={targetY} width={LINE_WIDTH} />}
      <path d={area} fill="currentColor" fillOpacity={0.14} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" />
    </svg>
  )
}

// a figure first measured just now has no line to draw yet
const measuredTwice = (history: WidgetHistoryData) => history.values.filter((value) => value !== null).length > 1

const TargetLine = ({ y, width }: { y: number; width: number }) => (
  <line x1={0} y1={y} x2={width} y2={y} stroke="currentColor" strokeOpacity={0.45} strokeWidth={1} strokeDasharray="2 3" />
)

const peakOf = (history: WidgetHistoryData) => Math.max(history.target ?? 0, ...history.values.map((value) => value ?? 0)) || 1

// the line and the area under it, broken where nothing was measured
function plot(history: WidgetHistoryData, width: number, height: number, top: number) {
  const inset = 2
  const x = (index: number) => (index / Math.max(1, history.values.length - 1)) * width
  const y = (value: number) => height - inset - (value / top) * (height - inset * 2)
  let line = ''
  let area = ''
  let from: number | undefined
  history.values.forEach((value, index) => {
    if (value === null) return
    const point = `${x(index).toFixed(1)} ${y(value).toFixed(1)}`
    line += `${from === undefined ? 'M' : 'L'}${point}`
    area += from === undefined ? `M${x(index).toFixed(1)} ${height}L${point}` : `L${point}`
    from ??= index
    if (index === history.values.length - 1 || history.values[index + 1] === null) {
      area += `L${x(index).toFixed(1)} ${height}Z`
      from = undefined
    }
  })
  return { line, area, x, y, targetY: history.target === undefined ? undefined : y(history.target) }
}

// one metric large, over the range its page picked. dragging across it reads any moment
export const Trend = memo(function Trend({ data, range }: { data: string; range?: string }) {
  const metric = useWidgetValue<WidgetMetricData>(data)
  const instance = useWidgetInstance()
  const [at, setAt] = useState<number>()
  if (!metric || !instance) return null
  const { history } = metric
  const read = at === undefined ? undefined : history?.values[at]
  return (
    <div {...trendBlock}>
      <div {...trendHead}>
        <div {...headText}>
          <span {...hero} style={{ color: metric.tone && read === undefined ? TINT[metric.tone] : undefined }}>
            {read === undefined || read === null ? metric.value : history!.value(read)}
          </span>
          <span {...headDetail}>{read === undefined || read === null ? metric.subtitle : history!.time(at!)}</span>
        </div>
        {range && history?.range ? (
          <RangePicker range={history.range} onChange={(next) => { setAt(undefined); instance.setOption(history.range!.option, next) }} />
        ) : null}
      </div>
      {history ? <TrendChart metric={metric} history={history} at={read === undefined || read === null ? undefined : at} onRead={setAt} /> : null}
    </div>
  )
})

function RangePicker({ range, onChange }: { range: WidgetRange; onChange: (next: string) => void }) {
  return (
    <div {...rangeBox}>
      <Segmented
        accessibilityLabel="Range"
        options={range.options.map((option) => ({ value: option.value, label: option.short ?? option.label }))}
        value={range.selection}
        onChange={onChange}
      />
    </div>
  )
}

const CHART_HEIGHT = 168
const SCALE_WIDTH = 52

function TrendChart({ metric, history, at, onRead }: { metric: WidgetMetricData; history: WidgetHistoryData; at?: number; onRead: (at: number | undefined) => void }) {
  const [width, setWidth] = useState(0)
  const ref = useSize((next) => setWidth(Math.floor(next)))
  const ticks = history.ticks(peakOf(history))
  const top = Math.max(peakOf(history), ticks.at(-1) ?? 0)
  const { line, area, x, y, targetY } = plot(history, width, CHART_HEIGHT, top)
  const readAt = (event: { clientX: number; currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect()
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width)))
    onRead(Math.round(share * (history.values.length - 1)))
  }
  const value = at === undefined ? undefined : history.values[at]
  return (
    <div {...chart}>
      <div {...chartRow}>
        <div
          ref={ref}
          {...chartPlot}
          onPointerDown={readAt}
          onPointerMove={readAt}
          onPointerUp={(event) => { if (event.pointerType !== 'mouse') onRead(undefined) }}
          onPointerCancel={() => onRead(undefined)}
          onPointerLeave={() => onRead(undefined)}
        >
          {width ? (
            <svg width={width} height={CHART_HEIGHT} viewBox={`0 0 ${width} ${CHART_HEIGHT}`} style={{ color: lineColor(metric), pointerEvents: 'none' }} aria-hidden>
              <g style={{ color: systemColor.separator }}>
                {ticks.map((tick) => <line key={tick} x1={0} y1={y(tick)} x2={width} y2={y(tick)} stroke="currentColor" strokeWidth={0.5} />)}
              </g>
              <path d={area} fill="currentColor" fillOpacity={0.14} />
              {targetY === undefined ? null : <TargetLine y={targetY} width={width} />}
              <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
              {value === undefined || value === null ? null : (
                <>
                  <line x1={x(at!)} y1={0} x2={x(at!)} y2={CHART_HEIGHT} stroke="currentColor" strokeOpacity={0.6} strokeWidth={1} />
                  <circle cx={x(at!)} cy={y(value)} r={4} fill="currentColor" />
                </>
              )}
            </svg>
          ) : null}
        </div>
        <div {...scale}>
          {ticks.map((tick) => <span key={tick} {...tickLabel} style={{ top: y(tick) - TICK_HEIGHT / 2 }}>{history.value(tick)}</span>)}
        </div>
      </div>
      <div {...axis}>
        {history.axis.map((label, index) => <span key={label + index} {...axisLabel}>{label}</span>)}
      </div>
    </div>
  )
}

function TrendSkeleton() {
  return (
    <>
      <div {...rowText} style={{ gap: 6 }}>
        <div {...bone} style={{ width: '45%', height: 14 }} />
        <div {...bone} style={{ width: '65%', height: 11 }} />
      </div>
      <div {...bone} style={{ width: LINE_WIDTH, height: 20 }} />
    </>
  )
}

// a titled part of a widget's page, its rows in a card with room for whole sentences
export function PageRows({ rows, title, empty }: { rows: readonly WidgetRowData[]; title?: string; empty?: string }) {
  const flat = useWidgetInstance()?.frame === 'sheet-page'
  if (!rows.length && !empty) return null
  return (
    <PageSection title={title}>
      <div {...(flat ? column : card)}>
        {rows.length ? rows.map((entry, index) => (
          <Fragment key={entry.id}>
            {index ? <div {...(flat ? hairline : cardHairline)} /> : null}
            <PageRow entry={entry} flat={flat} />
          </Fragment>
        )) : <span {...emptyRow} style={flat ? FLAT : undefined}>{empty}</span>}
      </div>
    </PageSection>
  )
}

// a page's bar chart, its total beside its title
export function PageChart({ value }: { value: WidgetChartData }) {
  const instance = useWidgetInstance()
  const { range } = value
  const period = range?.options.find((option) => option.value === range.selection)?.label
  const peak = Math.max(1, ...value.bins.map((bin) => bin.y))
  return (
    <PageSection
      // the picker beside it already names the period
      title={range && instance ? value.caption.replace(/ in$/, '') : [value.caption, period].filter(Boolean).join(' ')}
      trailing={range && instance
        ? <RangePicker range={range} onChange={(next) => instance.setOption(range.option, next)} />
        : <span {...sectionFigure}>{value.count}</span>}
    >
      <div {...bars}>
        {value.bins.map((bin) => <div key={bin.x} {...bar} style={{ height: `${Math.max(1, (bin.y / peak) * 100)}%` }} />)}
      </div>
      {value.axis ? <div {...barAxis}>{value.axis.map((label, index) => <span key={label + index} {...axisLabel}>{label}</span>)}</div> : null}
    </PageSection>
  )
}

export function PageSection({ title, trailing, children }: { title?: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div {...section}>
      {title ? <div {...sectionHead}><span {...sectionTitle}>{title}</span>{trailing}</div> : null}
      {children}
    </div>
  )
}

// a sheet draws no card, so its rows keep the edge of the title above them
const FLAT = { paddingLeft: 0, paddingRight: 0 }

function PageRow({ entry, flat }: { entry: WidgetRowData; flat: boolean }) {
  const open = useWidgetOpen()
  const action = useWidgetAction()
  const target = entry.open
  const content = (
    <>
      {entry.tone ? <ToneIcon tone={entry.tone} /> : null}
      <div {...pageRowText}>
        <div {...pageRowLine}>
          <span {...pageRowTitle}>{entry.title}</span>
          {entry.trailing ? <span {...pageRowTrailing}>{entry.trailing}</span> : null}
        </div>
        {entry.subtitle ? <span {...pageRowDetail}>{entry.subtitle}</span> : null}
        {entry.progress === undefined ? null : (
          <div {...track}><div {...trackFill} style={{ width: `${Math.max(1, Math.round(entry.progress * 100))}%` }} /></div>
        )}
        {entry.note ? <span {...pageRowDetail}>{entry.note}</span> : null}
      </div>
      {entry.actions?.map((item) => (
        <UI.Button key={item.id} {...actionButton} disabled={action.started(item)} onClick={() => action.start(item)}>
          {action.started(item) ? 'Started' : item.title}
        </UI.Button>
      ))}
      {target && !entry.actions?.length ? <ChevronRight size={14} color={systemColor.tertiaryLabel} /> : null}
    </>
  )
  if (!target || entry.actions?.length) return <div {...pageRow} style={flat ? FLAT : undefined}>{content}</div>
  return <UI.Button {...pageRowButton} style={flat ? FLAT : undefined} onClick={() => open(target)}>{content}</UI.Button>
}

function ToneIcon({ tone }: { tone: WidgetTone }) {
  const Icon = tone === 'danger' ? TriangleAlert : tone === 'warning' ? Clock : CheckCircle2
  return <Icon size={18} color={TINT[tone]} />
}

// phones read at the system's body and subheadline sizes
const body = IS_MOBILE ? style(singleLine, { fontSize: 17, lineHeight: '22px' }) : style(textSize[3], singleLine)
const detail = IS_MOBILE ? style(singleLine, { fontSize: 15, lineHeight: '20px' }) : style(textSize[2], singleLine)
const small = IS_MOBILE ? style(singleLine, { fontSize: 13, lineHeight: '18px' }) : style(textSize[1], singleLine)
const TICK_HEIGHT = IS_MOBILE ? 18 : 16
const label = { color: systemColor.label }
const secondary = { color: systemColor.secondaryLabel }
const figures = { fontVariantNumeric: 'tabular-nums', ...(IS_MOBILE ? { fontFamily: 'ui-rounded, -apple-system, sans-serif' } : {}) }

const trendRow = style(row, { alignItems: 'center', gap: 12, width: '100%', minHeight: IS_MOBILE ? 56 : 50 })
const trendButton = style(trendRow, {
  padding: 0,
  borderWidth: 0,
  textAlign: 'left',
  backgroundColor: { default: 'transparent', hover: IS_MOBILE ? 'transparent' : 'var(--color3)' },
  opacity: { default: 1, active: 0.5 },
})
const rowText = style(column, fill, { minWidth: 0 })
const rowTitle = style(body, label, { fontWeight: '500' })
const rowDetail = style(detail, secondary)
const rowValue = style(body, label, figures, { fontWeight: '600', textAlign: 'right', flexShrink: 0 })
const hairline = style({ height: 0.5, backgroundColor: systemColor.separator })

const trendBlock = style(column, { gap: 16, width: '100%' })
const trendHead = style(row, { alignItems: 'flex-start', gap: 12 })
const headText = style(column, fill, { minWidth: 0 })
const hero = style(singleLine, label, figures, { fontSize: 34, lineHeight: '41px', fontWeight: '700' })
const headDetail = style(body, secondary)
const rangeBox = style(column, { width: IS_MOBILE ? 120 : undefined, flexShrink: 0, paddingTop: 4 })
const chart = style(column, { gap: 6 })
const chartRow = style(row, { width: '100%' })
const chartPlot = style(column, fill, { minWidth: 0, height: CHART_HEIGHT, touchAction: 'pan-y', cursor: 'crosshair' })
const scale = style(column, { position: 'relative', width: SCALE_WIDTH, height: CHART_HEIGHT, flexShrink: 0 })
const tickLabel = style(small, secondary, { position: 'absolute', right: 0, fontVariantNumeric: 'tabular-nums' })
const axis = style(row, { justifyContent: 'space-between', paddingRight: SCALE_WIDTH })
const axisLabel = style(small, secondary, { fontVariantNumeric: 'tabular-nums' })

const bars = style(row, { height: 88, alignItems: 'flex-end', gap: 3 })
const bar = style(fill, { minWidth: 0, backgroundColor: systemColor.systemBlue })
const barAxis = style(row, { justifyContent: 'space-between' })
const sectionHead = style(row, { alignItems: 'center', gap: 12, minHeight: 28 })
const sectionFigure = style(detail, secondary, { flexShrink: 0, fontVariantNumeric: 'tabular-nums' })
const section = style(column, { gap: 8, width: '100%' })
const sectionTitle = style(singleLine, fill, label, IS_MOBILE ? { fontSize: 20, lineHeight: '25px', fontWeight: '600' } : { fontSize: 'var(--f-size-5)', lineHeight: 'var(--f-lineHeight-5)', fontWeight: '600' })
const card = style(column, {
  borderRadius: IS_MOBILE ? 24 : 'var(--c-radius-4)',
  backgroundColor: IS_MOBILE ? systemColor.secondarySystemGroupedBackground : 'light-dark(rgba(0, 0, 0, 0.035), rgba(255, 255, 255, 0.055))',
  overflow: 'hidden',
})
const CARD_PADDING = 16
const cardHairline = style(hairline, { marginLeft: CARD_PADDING })
const pageRow = style(row, { alignItems: 'center', gap: 12, width: '100%', minHeight: 44, padding: `10px ${CARD_PADDING}px` })
const pageRowButton = style(pageRow, {
  borderWidth: 0,
  textAlign: 'left',
  backgroundColor: { default: 'transparent', hover: IS_MOBILE ? 'transparent' : 'var(--color3)' },
  opacity: { default: 1, active: 0.5 },
})
const pageRowText = style(column, fill, { minWidth: 0, gap: 2 })
const pageRowLine = style(row, { alignItems: 'baseline', gap: 12 })
const pageRowTitle = style(body, label, lines[2], fill, { whiteSpace: 'normal', minWidth: 0 })
const pageRowTrailing = style(detail, secondary, { flexShrink: 0, fontVariantNumeric: 'tabular-nums' })
const pageRowDetail = style(detail, secondary)
const emptyRow = style(detail, secondary, { padding: `12px ${CARD_PADDING}px` })
const track = style(row, { height: 4, marginTop: 6, marginBottom: 2, backgroundColor: systemColor.tertiarySystemFill })
const trackFill = style({ height: '100%', backgroundColor: systemColor.systemBlue })
const actionButton = style(detail, label, {
  flexShrink: 0,
  minHeight: 36,
  paddingInline: 14,
  borderWidth: 0,
  borderRadius: 18,
  fontWeight: '500',
  backgroundColor: { default: systemColor.tertiarySystemFill, active: systemColor.secondarySystemFill },
  opacity: { default: 1, disabled: 0.5 },
})
const bone = style({ borderRadius: 6, backgroundColor: systemColor.tertiarySystemFill })
