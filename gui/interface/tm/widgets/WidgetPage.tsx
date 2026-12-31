import { useState } from 'react'
import { widgetId, widgetPageHref, type WidgetDefinition } from '~/features/widgets/widgetModel'
import { WidgetBody } from './PlacedWidget'
import { metricSlug } from '~/features/widgets/widgetDisplay'
import { useWidgetValues } from './widgetData'
import { useWidget } from './widgetLayout'

// the page a widget opens, or the page of one of its metrics. it reads the same
// values as the widget, with its own choice of range.
export function useWidgetPage(id: string, item?: string) {
  const definition = useWidget(id)
  return { definition, title: definition && pageTitle(definition, item) }
}

// the widget page a route names, when it is one of this widget's own
export function widgetPageAt(route: string, definition: WidgetDefinition) {
  const [path, query] = route.split('?')
  if (path !== widgetPageHref(definition)) return undefined
  const item = new URLSearchParams(query).get('item') ?? undefined
  return { id: widgetId(definition), item, title: pageTitle(definition, item) }
}

// a metric is named by its label's slug, so its label comes from the values that carry it
function pageTitle(definition: WidgetDefinition, item?: string) {
  if (!item) return definition.title
  for (const value of Object.values(definition.preview ?? {})) {
    if (!Array.isArray(value)) continue
    const metric = value.find((entry) => 'unit' in entry && metricSlug(entry.label) === item)
    if (metric && 'label' in metric) return metric.label
    const row = value.find((entry) => 'open' in entry && entry.open && 'item' in entry.open && entry.open.item === item)
    if (row && 'title' in row) return row.title
  }
  return definition.title
}

export function WidgetPage({ definition, item, active, inSheet = false }: { definition: WidgetDefinition; item?: string; active: boolean; inSheet?: boolean }) {
  const [options, setOptions] = useState<Record<string, string>>({})
  const values = useWidgetValues(definition, options, active)
  const source = item ? definition.pages?.[`item.${item}`] ?? definition.pages?.item : definition.pages?.page
  if (!source) return null
  return (
    <WidgetBody
      definition={definition}
      page={{ source, item }}
      values={values}
      frame={inSheet ? 'sheet-page' : 'page'}
      active={active}
      setOption={(name, value) => setOptions((current) => ({ ...current, [name]: value }))}
    />
  )
}
