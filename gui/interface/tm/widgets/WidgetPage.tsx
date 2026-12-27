import { useState } from 'react'
import type { WidgetDefinition } from '~/features/widgets/widgetModel'
import { WidgetBody } from './PlacedWidget'
import { metricSlug } from '~/features/widgets/widgetDisplay'
import { useWidgetValues } from './widgetData'
import { useWidget } from './widgetLayout'

// the page a widget opens, or the page of one of its metrics. it reads the same
// values as the widget, with its own choice of range.
export function useWidgetPage(id: string, item?: string) {
  const definition = useWidget(id)
  return { definition, title: definition && (item ? itemTitle(definition, item) : definition.title) }
}

// a metric is named by its label's slug, so its label comes from the values that carry it
function itemTitle(definition: WidgetDefinition, item: string) {
  for (const value of Object.values(definition.preview ?? {})) {
    if (!Array.isArray(value)) continue
    const metric = value.find((entry) => 'unit' in entry && metricSlug(entry.label) === item)
    if (metric && 'label' in metric) return metric.label
  }
  return definition.title
}

export function WidgetPage({ definition, item, active }: { definition: WidgetDefinition; item?: string; active: boolean }) {
  const [options, setOptions] = useState<Record<string, string>>({})
  const values = useWidgetValues(definition, options, active)
  const source = item ? definition.pages?.[`item.${item}`] ?? definition.pages?.item : definition.pages?.page
  if (!source) return null
  return (
    <WidgetBody
      definition={definition}
      page={{ source, item }}
      values={values}
      frame="page"
      active={active}
      setOption={(name, value) => setOptions((current) => ({ ...current, [name]: value }))}
    />
  )
}
