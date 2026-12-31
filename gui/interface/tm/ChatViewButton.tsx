import { style, systemColor } from 'one'
import * as UI from 'one/ui'
import { memo, type ReactNode } from 'react'
import { row } from '~/interface/layout'
import { menuPopup, renderMenuActions, type MenuAction } from './menuActions'
import { ModernFilterIcon } from './mobile/ModernFilterIcon'

const trigger = style(row, {
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  padding: 0,
  borderWidth: 0,
  backgroundColor: 'transparent',
  opacity: { default: 1, active: 0.55 },
})

export const ChatViewButton = memo(function ChatViewButton({ actions, filtered, size, iconSize, color = 'color12', children }: {
  actions: readonly MenuAction[]
  filtered: boolean
  size: number
  iconSize: number
  color?: string
  children?: ReactNode
}) {
  return (
    <UI.Menu.Root>
      <UI.Menu.Trigger
        {...trigger}
        data-testid="chat-view-menu"
        aria-label={filtered ? 'Group and filter chats, filtered' : 'Group and filter chats'}
        style={{ width: children ? undefined : size, minWidth: size, height: size }}
      >
        {children ?? <ModernFilterIcon size={iconSize} color={filtered ? systemColor.systemBlue : color} />}
      </UI.Menu.Trigger>
      {menuPopup({ children: renderMenuActions(actions) })}
    </UI.Menu.Root>
  )
})
