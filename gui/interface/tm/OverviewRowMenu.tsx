import { style } from 'one'
import * as UI from 'one/ui'
import { column } from '~/interface/layout'
import { memo, type ReactElement } from 'react'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { renderMenuActions, type MenuAction } from './menuActions'
import { multipleSelectionEnabled, selectMultipleSession } from './mobile/multiSelection'
import { sessionMenuSections } from './sessionMenuSections'
import { useMenuOpen } from './useMenuOpen'

// a row's long-press menu builds its items only while open (UIKit's willShow opens
// it and updates the visible menu), so scrolling the list and live session updates
// never build a 15-item menu tree per row
const CLOSED_POPUP = (
  <UI.ContextMenu.Popup className="tm-menu">
    {renderMenuActions([{ id: 'loading', title: 'Loading…', disabled: true, onSelect: () => {} }])}
  </UI.ContextMenu.Popup>
)

const rowTrigger = style(column, { alignSelf: 'stretch' })

export const OverviewRowMenu = memo(function OverviewRowMenu({
  session,
  chatTarget = false,
  getSessionMenuActions,
  onChangeIcon,
  children,
}: {
  session: SessionRow
  chatTarget?: boolean
  getSessionMenuActions?: (session: SessionRow, chatTarget: boolean) => readonly MenuAction[] | undefined
  // a bot's row can change its icon
  onChangeIcon?: () => void
  children: ReactElement
}) {
  const { open, root, trigger } = useMenuOpen()
  if (!getSessionMenuActions) return children
  const sessionActions = open ? getSessionMenuActions(session, chatTarget) : undefined
  const actions = sessionActions && onChangeIcon
    ? sessionActions.map((action) => action.kind === 'submenu' && action.id === 'organize-session'
      ? { ...action, items: [...action.items, { id: 'change-icon', title: 'Change Icon…', onSelect: onChangeIcon }] }
      : action)
    : sessionActions
  return (
    <UI.ContextMenu.Root {...root}>
      <UI.ContextMenu.Trigger {...rowTrigger} {...trigger}>{children}</UI.ContextMenu.Trigger>
      {actions?.length ? (
        <UI.ContextMenu.Popup className="tm-menu">
          {renderMenuActions(sessionMenuSections(actions, multipleSelectionEnabled()
            ? { prepend: [{ id: 'select-session', title: 'Select', onSelect: () => selectMultipleSession(session.id) }] }
            : undefined))}
        </UI.ContextMenu.Popup>
      ) : CLOSED_POPUP}
    </UI.ContextMenu.Root>
  )
})
