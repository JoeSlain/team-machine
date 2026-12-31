import { router, style } from 'one'
import * as UI from 'one/ui'
import { useCallback } from 'react'
import { spawnIntentForSession } from '~/features/tm/spawnModel'
import { useTeamMachineBoardRowReader, useTeamMachineCommands, useTeamMachineMachineRows, useTeamMachineSessionsReader } from '~/features/tm/store'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { Ellipsis } from '~/interface/icons/lucide'
import { column } from '~/interface/layout'
import { useLaunchSheet } from './DesktopLaunchSheet'
import { useFloatingPip } from './FloatingPip'
import { menuPopup, renderMenuActions, type MenuAction } from './menuActions'
import { sessionMenuActions } from './sessionMenuActions'
import { sessionMenuSections } from './sessionMenuSections'
import { useConfigureBot } from './useConfigureBot'
import { useLatestRef } from './useStableCallback'
import { chatHref } from './workspace/chats/chatUrl'
import './one-ui-menu.css'

const trigger = style(column, {
  width: 28,
  height: 28,
  borderRadius: 14,
  alignItems: 'center',
  justifyContent: 'center',
  userSelect: 'none',
  backgroundColor: { default: 'transparent', hover: 'var(--color3)', active: 'var(--color4)' },
})

export function SessionMenu({ session, side }: {
  session: SessionRow
  side?: 'top' | 'bottom'
}) {
  const actions = useSessionMenuActions(session)
  return (
    <UI.Menu.Root>
      <UI.Menu.Trigger className="tm-menu-trigger" aria-label="Chat settings" data-testid="session-menu">
        <div {...trigger}>
          <Ellipsis size={16} color="color10" />
        </div>
      </UI.Menu.Trigger>
      {menuPopup({ side, children: renderMenuActions(sessionMenuSections(actions, { reverse: side === 'top' })) })}
    </UI.Menu.Root>
  )
}

// lazy builder shared by the chat header menu and desktop sidebar right-click menu;
// reads live machines and catalog through refs so sidebar rows keep a stable prop.
export function useSessionMenuActionsBuilder(): (session: SessionRow) => MenuAction[] {
  const commands = useTeamMachineCommands()
  const readSessions = useTeamMachineSessionsReader()
  const readBoard = useTeamMachineBoardRowReader()
  const machinesRef = useLatestRef(useTeamMachineMachineRows())
  const { openCloseReason } = useFloatingPip()
  const openLaunchSheet = useLaunchSheet()
  const configureBot = useConfigureBot()
  return useCallback((session: SessionRow) => {
    const sessionId = session.id
    return sessionMenuActions({
      session,
      commands,
      openCloseReason,
      relaunchAvailable: !!spawnIntentForSession(session),
      getSessions: readSessions,
      getMachines: () => machinesRef.current,
      getProjects: readBoard,
      handoffSheet: openLaunchSheet && {
        onReplacement: () => openLaunchSheet({ mode: 'handoff', sourceSessionId: sessionId, handoffMode: 'replace' }),
        onAdditional: () => openLaunchSheet({ mode: 'handoff', sourceSessionId: sessionId, handoffMode: 'additional' }),
      },
      configureBot: configureBot(session),
      addChildAction: openLaunchSheet && {
        id: 'add-child-session',
        title: 'New Child Session',
        onSelect: () => openLaunchSheet({ mode: 'child', sourceSessionId: sessionId }),
      },
      onAsked: () => void router.push(chatHref(sessionId)),
      onAfterRestart: (id) => void router.push(chatHref(id)),
    })
  }, [commands, configureBot, machinesRef, openCloseReason, openLaunchSheet, readBoard, readSessions])
}

// the chat's menu on web and the Mac, built by the same builder as the iPhone's
export function useSessionMenuActions(session: SessionRow): MenuAction[]
export function useSessionMenuActions(session: SessionRow | undefined): MenuAction[]
export function useSessionMenuActions(session: SessionRow | undefined): MenuAction[] {
  const build = useSessionMenuActionsBuilder()
  return session ? build(session) : []
}
