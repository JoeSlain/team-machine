import { IS_MOBILE } from '~/features/tm/platform'
import { One } from 'one'
import { Alert } from '~/interface/platform/alert'
import type { TeamMachineBoardRows, TeamMachineCommands } from '~/features/tm/store'
import { startQuickHandoff } from '~/features/tm/pendingSessionLaunch'
import { openPeopleSheet } from './access/PeopleSheet'
import { isLive, sessionTitle } from '~/features/tm/sessionView'
import type { MachineRow, SessionRow } from '~/features/tm/zeroSchema'
import type { MenuAction } from './menuActions'
import type { FloatingPipApi } from './FloatingPip'
import { sessionDisplaySlug } from './workspaceModel'
import { hideFeedback, showFeedback } from '~/interface/platform/toastFeedback'
import { askAgent } from './askAgent'
import { chooseHandoff } from './handoffChoice'
import { closeSessions } from './closeSessions'
import { setSessionPaused } from './agentPause'
import { machineMoveTargets, projectMoveTargets } from './mobile/sessionPlacementTargets'

type SessionMenuCommands = Pick<
  TeamMachineCommands,
  | 'stopSession'
  | 'restartSession'
  | 'resumeSession'
  | 'sendMessageToSession'
  | 'detachSession'
  | 'organizeSession'
  | 'moveSessionToMachine'
  | 'respawnSession'
  | 'renameSession'
  | 'handoffReplaceSession'
  | 'setSessionFinalUpdates'
  | 'pauseSession'
  | 'sendToSession'
>

// resuming can come back under a new id, which the caller opens.
export function resumeSessionWithFeedback(
  commands: Pick<TeamMachineCommands, 'resumeSession'>,
  session: SessionRow,
  onResumed?: (sessionId: string) => void,
) {
  void One.Haptics.impact('soft')
  showFeedback(`Resuming ${sessionDisplaySlug(session)}`, { durationMs: 60_000 })
  return commands.resumeSession(session).then(
    (result) => {
      hideFeedback()
      if (result) onResumed?.(result.new_id)
    },
    (err) => {
      hideFeedback()
      Alert.alert('Could not resume session', err instanceof Error ? err.message : String(err))
    },
  )
}

function runSessionActionWithFeedback(
  run: () => Promise<unknown>,
  failureTitle: string,
) {
  void One.Haptics.impact('soft')
  run().catch((err) => {
    Alert.alert(failureTitle, err instanceof Error ? err.message : String(err))
  })
}

export type SessionMenuTopAction = {
  id: string
  title: string
  onSelect: () => void
}

export type SessionMenuOptions = {
  session: SessionRow
  commands: SessionMenuCommands
  openCloseReason: FloatingPipApi['openCloseReason']
  topAction?: SessionMenuTopAction
  taskAction?: SessionMenuTopAction
  // the Handoff submenu: Quick runs here, the other two open the launch sheet.
  handoffSheet?: { onReplacement: () => void; onAdditional: () => void }
  addChildAction?: SessionMenuTopAction
  // a bot's own settings, for a chat that is one
  configureBot?: () => void
  relaunchAvailable?: boolean
  // all visible sessions, read when the menu needs them, so a row's menu
  // does not change when the fleet does.
  getSessions: () => readonly SessionRow[]
  getMachines: () => readonly MachineRow[]
  // shows the chat when its menu was opened from somewhere else.
  onAsked?: () => void
  getProjects: () => Pick<TeamMachineBoardRows, 'projectRows' | 'worktreeRows'>
  onAfterClose?: () => void
  onAfterRestart?: (newSessionId: string) => void
  // Organize belongs on Home: callers that support Home selection pass onOrganize.
  onOrganize?: () => void
}

export function sessionMenuActions({
  session,
  commands,
  openCloseReason,
  topAction,
  taskAction,
  handoffSheet,
  addChildAction,
  configureBot,
  relaunchAvailable = false,
  getSessions,
  getMachines,
  onAsked,
  getProjects,
  onAfterClose,
  onAfterRestart,
  onOrganize,
}: SessionMenuOptions): MenuAction[] {
  const sessionId = session.id
  const isClosed = session.exited_at_ms != null || session.state === 'exited'
  const canRestart = relaunchAvailable && !!session.cwd?.trim()
  const actions: MenuAction[] = []

  if (topAction) {
    actions.push({
      id: topAction.id,
      title: topAction.title,
      onSelect: topAction.onSelect,
    })
  }

  if (taskAction) {
    actions.push({
      id: taskAction.id,
      title: taskAction.title,
      onSelect: taskAction.onSelect,
    })
  }

  if (isLive(session)) {
    const paused = session.paused === true
    actions.push({
      id: 'pause-session',
      title: paused ? 'Resume' : 'Pause',
      onSelect: () => setSessionPaused(commands, sessionId, sessionTitle(session), !paused),
    })
  }

  if (configureBot) actions.push({ id: 'configure-bot', title: 'Configure…', onSelect: configureBot })

  // live sessions only: a child of an ended session would be an orphan.
  if (addChildAction && isLive(session)) {
    actions.push({
      id: addChildAction.id,
      title: addChildAction.title,
      onSelect: addChildAction.onSelect,
    })
  }

  const organize: MenuAction[] = []
  if (onOrganize) {
    organize.push(
      {
        id: 'detach-session',
        title: 'Detach',
        disabled: !session.parent_id?.trim(),
        onSelect: () => {
          runSessionActionWithFeedback(() => commands.detachSession(sessionId), 'Could not detach session')
        },
      },
      { id: 'reparent-session', title: 'Reparent', onSelect: onOrganize },
      {
        id: 'rename-session',
        title: 'Rename',
        onSelect: () => {
          Alert.prompt(
            'Rename session',
            undefined,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Rename',
                onPress: (name?: string) => {
                  const trimmed = (name ?? '').trim()
                  if (!trimmed) return
                  runSessionActionWithFeedback(
                    () => commands.renameSession(sessionId, trimmed),
                    'Could not rename session'
                  )
                },
              },
            ],
            'plain-text',
            sessionDisplaySlug(session)
          )
        },
      },
    )
  }
  if (isLive(session)) {
    organize.push({
      kind: 'submenu',
      id: 'move-to-machine',
      title: 'Move to Machine',
      items: [],
      loadItems: () => {
        const targets = machineMoveTargets(getMachines(), [session])
        if (!targets.length) {
          return [{ id: 'no-other-machines', title: 'No other machines online', disabled: true, onSelect: () => {} }]
        }
        return targets.map((target) => ({
          id: `move-to-machine-${target.id}`,
          title: target.title,
          onSelect: () => runSessionActionWithFeedback(
            () => commands.moveSessionToMachine(sessionId, target.id),
            'Could not move session to machine',
          ),
        }))
      },
    })
  }

  // a chat with no checkout started outside any project, and can continue inside one.
  if (session.cwd?.trim() && !session.worktree_id) {
    organize.push({
      kind: 'submenu',
      id: 'move-to-project',
      title: 'Move to Project',
      items: [],
      loadItems: () => {
        const unavailable = (title: string) => [{ id: 'move-to-project-unavailable', title, disabled: true, onSelect: () => {} }]
        if (!isClosed && session.state !== 'idle') return unavailable('Available when the agent is idle')
        const targets = projectMoveTargets(getProjects(), session.machine_id)
        if (!targets.length) return unavailable('No projects on this machine')
        return targets.map((target) => ({
          id: `move-to-project-${target.id}`,
          title: target.title,
          onSelect: () => runSessionActionWithFeedback(
            () => commands.respawnSession(session, { resume: true, cwd: target.id }).then((result) => onAfterRestart?.(result.new_id)),
            `Could not move this chat to ${target.title}`,
          ),
        }))
      },
    })
  }

  if (organize.length) {
    actions.push({ kind: 'submenu', id: 'organize-session', title: 'Organize', items: organize })
  }

  if (handoffSheet) {
    actions.push({
      kind: 'submenu',
      id: 'handoff-session',
      title: 'Handoff',
      items: [
        {
          id: 'handoff-quick',
          title: 'Quick Handoff',
          onSelect: () => {
            const handOff = () => {
              void One.Haptics.impact('soft')
              startQuickHandoff(sessionId, async (requestId) =>
                (await commands.handoffReplaceSession(session, { requestId }, 'summary', '')).sessionId,
              )
            }
            chooseHandoff(session, commands, { now: handOff, held: async () => ({ resume: false, atTurnEnd: 'summary' }) })
          },
        },
        { id: 'handoff-replacement', title: 'Replace', onSelect: handoffSheet.onReplacement },
        { id: 'handoff-additional', title: 'Fork', onSelect: handoffSheet.onAdditional },
      ],
    })
  }

  const more: MenuAction[] = []
  if (IS_MOBILE && isLive(session) && session.harness !== 'shell') {
    more.push({
      id: 'people',
      title: 'People…',
      onSelect: () => openPeopleSheet({
        id: sessionId,
        title: sessionTitle(session),
        kind: session.launch_receipt?.holder ? 'bot' : 'chat',
        helpers: getSessions().some(row => row.parent_id === sessionId),
      }),
    })
  }

  if (isLive(session)) {
    const keepWorking = (id: string, title: string, goal: string, until: string) => ({
      id: `keep-working-${id}`,
      title,
      onSelect: () => {
        askAgent(sessionId, `Keep working until this account ${goal}, then stop. \`tm wait --usage ${until}\` wakes you then.`)
        onAsked?.()
      },
    })
    more.push({
      kind: 'submenu',
      id: 'keep-working',
      title: 'Keep Working',
      items: [
        keepWorking('pace', 'Until on Pace', 'is on pace', 'pace'),
        ...[50, 30, 10].map((left) => keepWorking(`${left}`, `Until ${left}% Left`, `has ${left}% of its limit left`, `${left}`)),
      ],
    })
  }

  more.push({
    id: 'copy-session-id',
    title: 'Copy Session ID',
    onSelect: () => {
      void One.Clipboard.setString(sessionId)
      void One.Haptics.impact('soft')
    },
  })

  if (!isClosed && canRestart) more.push({
    id: 'restart-session',
    title: 'Restart Session',
    onSelect: () => {
      Alert.alert(
        'Restart session',
        'This restarts the agent in place with its conversation and context.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Restart',
            onPress: () => {
              void One.Haptics.impact('soft')
              commands.restartSession(session).then(
                (result) => {
                  onAfterRestart?.(result.new_id)
                },
                (err) => {
                  Alert.alert('Could not restart session', err instanceof Error ? err.message : String(err))
                }
              )
            },
          },
        ]
      )
    },
  })

  actions.push({ kind: 'submenu', id: 'more-session', title: 'More', items: more })

  if (isClosed) {
    actions.push({
      id: 'resume-session',
      title: 'Resume Session',
      onSelect: () => resumeSessionWithFeedback(commands, session, onAfterRestart),
    })
    actions.push({
      id: 'close-session',
      title: 'Close Session',
      destructive: true,
      onSelect: () => {
        void closeSessions(commands, [sessionId], getSessions(), openCloseReason, onAfterClose)
      },
    })
  } else {
    actions.push({
      id: 'close-session',
      title: 'End Session',
      destructive: true,
      onSelect: () => {
        void closeSessions(commands, [sessionId], getSessions(), openCloseReason, onAfterClose)
      },
    })
  }

  return actions
}
