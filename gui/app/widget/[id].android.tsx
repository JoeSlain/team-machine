import { Stack, style, useIsFocused, useSafeAreaInsets } from 'one'
import { column, fill } from '~/interface/layout'
import { WorkspaceInsets } from '~/interface/tm/workspace/insets'
import { DashboardDetail } from '~/screens/tabs/DashboardTab'

const page = style(column, fill, { backgroundColor: 'var(--color1)' })

// a widget's page on its own screen, so the phone's back button returns to the Dashboard
export default function WidgetRoute() {
  const { top } = useSafeAreaInsets()
  const active = useIsFocused()
  return (
    <div {...page} style={{ paddingTop: top }}>
      <Stack.Screen options={{ headerShown: false }} />
      <WorkspaceInsets.Provider value={{ top: 0, wide: false, nativeSplit: false, active }}>
        <DashboardDetail />
      </WorkspaceInsets.Provider>
    </div>
  )
}
