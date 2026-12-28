import { createContext, useContext } from 'react'

export const WorkspaceInsets = createContext<{ top: number; wide: boolean; nativeSplit: boolean; active?: boolean }>({
  top: 0,
  wide: false,
  nativeSplit: false,
  active: true,
})

export function useWorkspaceInsets() {
  return useContext(WorkspaceInsets)
}

// a side pane's header sits in the Mac window's title bar, level with the chat's own title
export const macTitlebarHeight = (top: number) => top || 44

// what the window's own toolbar keeps at the trailing edge: the pane's switcher, the chat's
// menu and the close button, and the tab strip while the sidebar is hidden
export const macTitlebarTrailing = (sidebarCollapsed: boolean) => (sidebarCollapsed ? 486 : 170)
