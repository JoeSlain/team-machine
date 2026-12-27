import { router, style, useParams, type Href } from 'one'
import * as UI from 'one/ui'
import { useState } from 'react'
import { useSize } from '~/interface/useSize'
import { IS_MACOS } from '~/features/tm/platform'
import { widgetPageHref } from '~/features/widgets/widgetModel'
import { ChevronLeft } from '~/interface/icons/lucide'
import { clearingTabBar, column, fill, quietScroll, row, scrollY, smallButton, textSize } from '~/interface/layout'
import { WidgetEditor } from '~/interface/tm/widgets/WidgetEditor'
import { WidgetEditorList } from '~/interface/tm/widgets/WidgetEditorList'
import { useWidgetPage, WidgetPage } from '~/interface/tm/widgets/WidgetPage'
import { WidgetSurfaceView } from '~/interface/tm/widgets/WidgetSurfaceView'
import { NO_WIDGETS, useSurfaceWidgets } from '~/interface/tm/widgets/widgetLayout'
import { useWorkspaceInsets } from '~/interface/tm/workspace/insets'

// web and macOS: the Dashboard of widgets, the twin of the native page
// (mobile/next/widgets/WidgetDashboard.native.tsx). a wide window keeps the
// widget lists in the sidebar, and a narrow one edits them in a dialog.
export function DashboardSidebar() {
  const { top } = useWorkspaceInsets()
  return (
    <div {...sidebarScroll} data-testid="dashboard-sidebar">
      <div {...sidebarBody} style={top ? { paddingTop: top } : undefined}>
        <WidgetEditorList surface="dashboard" />
      </div>
    </div>
  )
}

export function DashboardDetail() {
  const { id, item } = useParams<{ id?: string; item?: string }>()
  return id ? <DashboardWidgetPage id={id} item={item} /> : <Dashboard />
}

// a widget's page, or one of its metrics'
function DashboardWidgetPage({ id, item }: { id: string; item?: string }) {
  const { top, active, wide } = useWorkspaceInsets()
  const { definition, title: name } = useWidgetPage(id, item)
  const parent = item && definition?.pages?.page
    ? { label: definition.title, href: widgetPageHref(definition) }
    : { label: 'Dashboard', href: '/dashboard' }
  return (
    <div {...scrollY} data-testid="widget-page">
      <div {...scrollContent} style={top > 0 ? { paddingTop: top } : undefined}>
        <div {...widgetPage}>
          <div {...pageHead}>
            {/* the Mac's toolbar has its own back button */}
            {IS_MACOS && wide ? null : (
              <UI.Button {...backButton} onClick={() => void router.navigate(parent.href as Href)}>
                <ChevronLeft size={14} color="color10" />
                {parent.label}
              </UI.Button>
            )}
            <span {...title}>{name}</span>
          </div>
          {definition ? <WidgetPage definition={definition} item={item} active={active ?? true} /> : null}
        </div>
      </div>
    </div>
  )
}

function Dashboard() {
  const { top, active, wide } = useWorkspaceInsets()
  const [editing, setEditing] = useState(false)
  const empty = useSurfaceWidgets('dashboard').length === 0
  // one lane holds a medium widget or two small ones side by side
  const [lanes, setLanes] = useState(1)
  const measure = useSize((width) => setLanes(Math.max(1, Math.floor((width + LANE_GAP) / (LANE_WIDTH + LANE_GAP)))))
  return (
    <div {...scrollY}>
      <div {...scrollContent} style={top > 0 ? { paddingTop: top } : undefined}>
        <div {...page} ref={measure}>
          {IS_MACOS && wide ? null : (
            <div {...header}>
              <span {...title}>Dashboard</span>
              {wide ? null : <UI.Button {...smallButton} onClick={() => setEditing(true)}>Edit</UI.Button>}
            </div>
          )}
          {empty && !wide ? <span {...emptyText}>{NO_WIDGETS}</span> : null}
          <WidgetSurfaceView surface="dashboard" frame="titled" active={active ?? true} lanes={lanes} gap={LANE_GAP} />
        </div>
      </div>
      <WidgetEditor surface="dashboard" open={editing} onClose={() => setEditing(false)} />
    </div>
  )
}

const sidebarScroll = style(scrollY, quietScroll, fill, { minHeight: 0 })
const sidebarBody = style(column, { padding: '0 var(--c-space-3) 16px' })
const scrollContent = style(column, { alignItems: 'center', paddingBottom: clearingTabBar(48) })
const LANE_WIDTH = 420
const LANE_GAP = 24
const page = style(column, {
  width: '100%',
  maxWidth: 1400,
  paddingLeft: 'var(--c-space-5)',
  paddingRight: 'var(--c-space-5)',
  paddingTop: 'var(--c-space-4)',
  gap: 'var(--c-space-5)',
})
// one readable column, its charts and rows sharing both edges
const widgetPage = style(page, { maxWidth: 760 })
const pageHead = style(column, { gap: 4 })
const backButton = style(textSize[2], row, {
  alignSelf: 'flex-start',
  alignItems: 'center',
  gap: 4,
  // the chevron's own side bearing would push it off the page's left edge
  marginLeft: -4,
  color: 'var(--color10)',
  backgroundColor: 'transparent',
  opacity: { default: 1, active: 0.6 },
})
const header = style(row, { alignItems: 'center', gap: 'var(--c-space-3)' })
const title = style(textSize[7], fill, { fontWeight: '700' })
const emptyText = style(textSize[3], { color: 'var(--color10)' })
