import { style, systemColor, useSafeAreaInsets, useWindowSize } from 'one'
import * as UI from 'one/ui'
import { memo, useState } from 'react'
import { column } from '~/interface/layout'
import { WidgetEditor } from '../../../widgets/WidgetEditor'
import { WidgetSurfaceView } from '../../../widgets/WidgetSurfaceView'
import { NO_WIDGETS, useSurfaceWidgets } from '../../../widgets/widgetLayout'
import { useCoverDisplay } from '../../coverDisplay'
import { DOCK_SHEET_MIN_HEIGHT } from '../DockSheet.native'
import { TabStack } from '../TabStack.native'
import { useDockBesideChat } from '../dockSheetColumn'
import { SheetStack } from '../SheetStack.native'

// the Dashboard: the owner's widgets, each titled and opening its page, with Edit
// under the last one. a long press on a widget sizes or removes it.
export const WidgetDashboard = memo(function WidgetDashboard({ active, title }: { active: boolean; title?: string }) {
  // the open Duo's sheet is only as wide as its list
  const inColumn = useDockBesideChat() && !title
  const page = <DashboardPage active={active} inColumn={inColumn} underHeader={!!title} />
  return title ? <TabStack title={title}>{page}</TabStack> : <SheetStack>{page}</SheetStack>
})

// reads its insets inside the stack, which already keeps a sheet's page clear of the Duo's side column
function DashboardPage({ active, inColumn, underHeader }: { active: boolean; inColumn: boolean; underHeader: boolean }) {
  const insets = useSafeAreaInsets()
  const lanes = useWindowSize().width >= 768 && !inColumn ? 2 : 1
  const coverDisplay = useCoverDisplay()
  const empty = useSurfaceWidgets('dashboard').length === 0
  const [editing, setEditing] = useState(false)
  return (
    <>
      {/* a list's inset, not padding, lets the header stay clear until content reaches it */}
      <UI.VirtualList
        data-testid={active ? 'widget-dashboard' : undefined}
        items={NO_ROWS}
        itemKey={String}
        renderItem={() => null}
        estimatedRowHeight={1}
        contentInset={{ top: (underHeader ? insets.top : 0) + 8, bottom: insets.bottom }}
        contentStyle={{ paddingLeft: insets.left + EDGE, paddingRight: insets.right + EDGE, paddingBottom: DOCK_SHEET_MIN_HEIGHT + 24 }}
        header={
          <div {...pageRoot}>
            {empty ? <div {...emptyText}>{NO_WIDGETS}</div> : null}
            <WidgetSurfaceView surface="dashboard" frame="titled" active={active} lanes={lanes} stacked={coverDisplay || inColumn} />
            <button type="button" {...editButton} aria-label="Edit Widgets" onClick={() => setEditing(true)}>Edit</button>
          </div>
        }
      />
      <WidgetEditor surface="dashboard" open={editing} onClose={() => setEditing(false)} />
    </>
  )
}

const NO_ROWS: readonly string[] = []
// with a widget's own 16 its text starts on the page title's edge
const EDGE = 4
const pageRoot = style(column, { gap: 40 })
const emptyText = style({ paddingInline: 4, paddingTop: 24, fontSize: 17, lineHeight: '22px', color: systemColor.secondaryLabel })
const editButton = style({
  alignSelf: 'center',
  minHeight: 44,
  paddingInline: 16,
  borderWidth: 0,
  backgroundColor: 'transparent',
  fontSize: 17,
  lineHeight: '22px',
  color: systemColor.systemBlue,
  opacity: { default: 1, active: 0.5 },
})
