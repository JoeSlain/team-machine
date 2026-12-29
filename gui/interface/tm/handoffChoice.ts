import { Alert } from '~/interface/platform/alert'
import { hideFeedback, showFeedback } from '~/interface/platform/toastFeedback'
import type { ApiRespawnRequest } from '~/features/tm/api'
import type { TeamMachineCommands } from '~/features/tm/store'
import { isLive } from '~/features/tm/sessionView'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { sessionDisplaySlug } from './workspaceModel'

type Commands = Pick<TeamMachineCommands, 'sendToSession' | 'respawnSession'>

// a handoff as the person set it up
export type HandoffPlan = {
  // starts it at once
  now: () => void
  // what the session's machine runs when the turn ends
  held: () => Promise<ApiRespawnRequest>
  // `tm session respawn` options for an agent that hands off by itself, and the person's note
  flags?: string
  note?: string
  // what the question asks, when it is not simply a handoff
  title?: string
  detail?: string
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error)

function askToHandOff({ flags, note }: HandoffPlan) {
  return [
    `Please hand off when you reach a good stopping point. Write a handoff file under 4 KB (goal, state, files and branch, exact next step), then run \`tm session respawn "$TM_SESSION"${flags ? ` ${flags}` : ''} --handoff <file>\`. The replacement keeps your name, tasks and children.`,
    note?.trim() ? `Put this in the handoff: ${note.trim()}` : '',
  ].filter(Boolean).join('\n\n')
}

export function cancelHeldHandoff(session: SessionRow, commands: Pick<Commands, 'respawnSession'>) {
  commands.respawnSession(session, { resume: false, atTurnEnd: 'cancel' }).then(
    () => showFeedback('Handoff canceled'),
    (error: unknown) => Alert.alert('Could not cancel the handoff', reason(error)),
  )
}

// when a handoff happens is the person's call: a working agent can be cut off, left
// to finish its turn, or asked to write its own.
export function chooseHandoff(session: SessionRow, commands: Commands, plan: HandoffPlan, onChosen?: () => void) {
  const live = isLive(session)
  const working = live && session.state !== 'idle'
  const chosen = (run: () => void) => () => {
    onChosen?.()
    run()
  }
  const atEndOfTurn = chosen(() => {
    showFeedback('Handing off when this turn ends', {
      durationMs: 5000,
      action: { label: 'Cancel', onPress: () => cancelHeldHandoff(session, commands) },
    })
    plan.held().then((request) => commands.respawnSession(session, request)).catch((error: unknown) => {
      hideFeedback()
      Alert.alert('Could not set up the handoff', reason(error))
    })
  })
  const ask = chosen(() => {
    commands.sendToSession(session.id, askToHandOff(plan)).then(
      () => showFeedback('Asked to hand off'),
      (error: unknown) => Alert.alert('Could not ask for a handoff', reason(error)),
    )
  })
  Alert.alert(
    plan.title ?? `Hand off ${sessionDisplaySlug(session)}?`,
    [plan.detail, working && 'It’s in the middle of a turn, and handing off immediately interrupts it.'].filter(Boolean).join(' ') || undefined,
    [
      { text: 'Immediately', style: working ? 'destructive' : 'default', onPress: chosen(plan.now) },
      ...(working ? [{ text: 'At End of Turn', onPress: atEndOfTurn }] : []),
      ...(live ? [{ text: 'Ask Agent', onPress: ask }] : []),
      { text: plan.title ? 'Not Now' : 'Cancel', style: 'cancel' },
    ],
  )
}
