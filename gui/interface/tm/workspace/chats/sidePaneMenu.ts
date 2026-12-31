import type { SFSymbolName } from 'one'
import { useCurrent, Values, type Value } from 'one/values'
import { useLayoutEffect } from 'react'
import type { MenuAction } from '../../menuActions'
import type { CustomPaneSpec } from '../paneRegistry'
import { CHAT_BOARD_TITLES } from './ChatBoardPane'
import { openInSideSplit, type SecondaryPane } from '../splitState'

// the Mac window's toolbar draws the open side pane's switcher and close button, in the
// same glass as the chat's own menu. the pane publishes what they show.
type SidePaneMenu = { icon: SFSymbolName; label: string; actions: readonly MenuAction[] }

const sidePaneMenu: Value<SidePaneMenu | null> = Values.value(null)
export const useSidePaneMenu = () => useCurrent(sidePaneMenu)

const PANES = {
  terminal: { icon: 'terminal', label: 'Terminal' },
  diff: { icon: 'plus.forwardslash.minus', label: 'Diff' },
  browser: { icon: 'globe', label: 'Browser' },
} as const satisfies Record<string, { icon: SFSymbolName; label: string }>
const CHAT = { icon: 'bubble.left', label: 'Chat' } as const
const OTHER: SFSymbolName = 'sidebar.right'

export function usePublishSidePaneMenu(
  pane: SecondaryPane,
  chats: readonly { id: string; title: string }[],
  customPanes: readonly CustomPaneSpec[],
  enabled: boolean,
) {
  const current = pane.kind === 'chat' ? CHAT : pane.kind in PANES ? PANES[pane.kind as keyof typeof PANES] : undefined
  const custom = pane.kind === 'custom' ? customPanes.find((item) => item.id === pane.paneId) : undefined
  // the roster changes constantly and the toolbar only when these do
  const key = JSON.stringify([pane, chats, customPanes.map((item) => [item.id, item.title])])
  useLayoutEffect(() => {
    if (!enabled) return
    const actions: MenuAction[] = [
      {
        kind: 'submenu', id: 'chat', title: CHAT.label, icon: CHAT.icon, disabled: !chats.length,
        items: chats.map((chat) => ({
          id: chat.id, title: chat.title, checked: pane.kind === 'chat' && pane.sessionId === chat.id,
          onSelect: () => openInSideSplit({ kind: 'chat', sessionId: chat.id }),
        })),
      },
      ...(['terminal', 'diff', 'browser'] as const).map((kind): MenuAction => ({
        id: kind, title: PANES[kind].label, icon: PANES[kind].icon, checked: pane.kind === kind,
        onSelect: () => openInSideSplit({ kind }),
      })),
      {
        kind: 'section', id: 'custom', items: [
          ...customPanes.map((item): MenuAction => ({
            id: item.id, title: item.title, checked: pane.kind === 'custom' && pane.paneId === item.id,
            onSelect: () => openInSideSplit({ kind: 'custom', paneId: item.id }),
          })),
          { id: 'add-custom', title: 'Pin Custom Pane', icon: 'plus', onSelect: () => openInSideSplit({ kind: 'add-custom' }) },
        ],
      },
    ]
    sidePaneMenu.set({
      icon: current?.icon ?? OTHER,
      label: current?.label ?? custom?.title ?? (pane.kind === 'board' ? CHAT_BOARD_TITLES[pane.board] : pane.kind === 'share' ? 'Share' : 'Custom'),
      actions,
    })
  }, [enabled, key])
  useLayoutEffect(() => () => sidePaneMenu.set(null), [])
}
