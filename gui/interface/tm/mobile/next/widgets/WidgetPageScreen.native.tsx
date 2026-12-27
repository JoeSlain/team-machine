import { Stack, style, systemColor, useHeaderHeight, useSafeAreaInsets } from 'one'
import * as UI from 'one/ui'
import { column, fill } from '~/interface/layout'
import { useWidgetPage, WidgetPage } from '../../../widgets/WidgetPage'
import { DOCK_SHEET_MIN_HEIGHT } from '../DockSheet.native'

// a widget's page on the phone, pushed from the Dashboard under the system's bar
export function WidgetPageScreen({ id, item, active }: { id: string; item?: string; active: boolean }) {
  const insets = useSafeAreaInsets()
  const top = useHeaderHeight()
  const { definition, title } = useWidgetPage(id, item)
  return (
    <div {...screen}>
      <Stack.Screen options={{ title: title ?? '' }} />
      <UI.VirtualList
        data-testid="widget-page"
        items={NO_ROWS}
        itemKey={String}
        renderItem={() => null}
        estimatedRowHeight={1}
        contentInset={{ top: top + 16, bottom: insets.bottom }}
        contentStyle={{ paddingLeft: insets.left + 20, paddingRight: insets.right + 20, paddingBottom: DOCK_SHEET_MIN_HEIGHT + 24 }}
        header={definition ? <WidgetPage definition={definition} item={item} active={active} /> : null}
      />
    </div>
  )
}

const NO_ROWS: readonly string[] = []
const screen = style(column, fill, { backgroundColor: systemColor.systemGroupedBackground })
