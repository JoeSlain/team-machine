import { Stack, style, systemColor, useHeaderHeight, useSafeAreaInsets } from 'one'
import * as UI from 'one/ui'
import { column, fill } from '~/interface/layout'
import { useWidgetPage, WidgetPage } from '../../../widgets/WidgetPage'
import { DOCK_SHEET_MIN_HEIGHT } from '../DockSheet.native'

// a widget's page on a route of its own, under the system's bar
export function WidgetPageScreen({ id, item, active }: { id: string; item?: string; active: boolean }) {
  const top = useHeaderHeight()
  const { title } = useWidgetPage(id, item)
  return (
    <div {...screen}>
      <Stack.Screen options={{ title: title ?? '' }} />
      <WidgetPageList id={id} item={item} active={active} top={top + 16} />
    </div>
  )
}

// a widget's page as it scrolls, on its own route or inside a sheet
export function WidgetPageList({ id, item, active, top, inSheet }: { id: string; item?: string; active: boolean; top: number; inSheet?: boolean }) {
  const insets = useSafeAreaInsets()
  const { definition } = useWidgetPage(id, item)
  return (
    <UI.VirtualList
      data-testid="widget-page"
      items={NO_ROWS}
      itemKey={String}
      renderItem={() => null}
      estimatedRowHeight={1}
      contentInset={{ top, bottom: insets.bottom }}
      contentStyle={{ paddingLeft: insets.left + 20, paddingRight: insets.right + 20, paddingBottom: DOCK_SHEET_MIN_HEIGHT + 24 }}
      header={definition ? <WidgetPage definition={definition} item={item} active={active} inSheet={inSheet} /> : null}
    />
  )
}

const NO_ROWS: readonly string[] = []
const screen = style(column, fill, { backgroundColor: systemColor.systemGroupedBackground })
