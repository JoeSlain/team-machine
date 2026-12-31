import { One } from 'one'
import { createContext, memo, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Alert } from '~/interface/platform/alert'
import { useTeamMachineCommands, type TeamMachineCommands } from '~/features/tm/store'
import type { SessionRow } from '~/features/tm/zeroSchema'
import type { OverviewCard } from './overviewModel'

export type AgentPauseCard = Pick<OverviewCard, 'sessionId' | 'title'> & { session: SessionRow }

export type AgentPauseControl = { paused: boolean; toggle: () => void }

type TogglePause = (sessionId: string, label: string, paused: boolean) => void
// rows subscribe to their own session, so a change to one card leaves the others alone
type PauseCards = {
  cards: ReadonlyMap<string, AgentPauseCard>
  listeners: Set<() => void>
  subscribe: (listener: () => void) => () => void
}
const NO_PAUSE_CARDS: PauseCards = { cards: new Map(), listeners: new Set(), subscribe: () => () => {} }
const AgentPauseContext = createContext<{ store: PauseCards; toggle: TogglePause } | null>(null)

// the pause control for one live session row's swipe and menu.
export function useAgentPauseControl(sessionId: string, row?: AgentPauseCard): AgentPauseControl | undefined {
  const context = useContext(AgentPauseContext)
  const store = context?.store ?? NO_PAUSE_CARDS
  // a row that brings its own card only needs to know the session is registered
  const read = () => (row ? store.cards.has(sessionId) : store.cards.get(sessionId))
  const registered = useSyncExternalStore(store.subscribe, read, read)
  const card = registered ? (row ?? (registered === true ? undefined : registered)) : undefined
  const paused = card?.session.paused === true
  const title = card?.title
  const live = card && card.session.state !== 'exited' && !card.session.exited_at_ms
  const toggle = context?.toggle
  return useMemo(
    () => live && toggle && title !== undefined
      ? { paused, toggle: () => toggle(sessionId, title, !paused) }
      : undefined,
    [live, paused, sessionId, title, toggle],
  )
}

// every pause explains itself first: it holds input, it never stops the agent.
// resuming needs no confirmation.
export function setSessionPaused(
  { pauseSession, sendToSession }: Pick<TeamMachineCommands, 'pauseSession' | 'sendToSession'>,
  sessionId: string,
  label: string,
  paused: boolean,
) {
  const apply = (compact = false) => {
    void One.Haptics.selection()
    const work = compact
      ? sendToSession(sessionId, '/compact').then(() => pauseSession(sessionId, 'pause'))
      : pauseSession(sessionId, paused ? 'pause' : 'resume')
    work.catch((error: unknown) => {
      Alert.alert(
        paused ? `Couldn't pause ${label}` : `Couldn't resume ${label}`,
        error instanceof Error ? error.message : String(error),
      )
    })
  }
  if (!paused) return apply()
  Alert.alert(`Pause ${label}?`, 'The agent keeps running and still gets your messages, but nothing automated reaches it until you resume it.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Pause', onPress: () => apply() },
    { text: 'Pause and compact', onPress: () => apply(true) },
  ])
}

// every live session pauses in place: the session stays up and its row dims,
// while the daemon holds what would reach it. an agent's
// pause is keyed by the agent, so a relaunch stays paused too.
export const AgentPauseProvider = memo(function AgentPauseProvider({ cards, children }: { cards: readonly AgentPauseCard[]; children: ReactNode }) {
  const { pauseSession, sendToSession } = useTeamMachineCommands()
  const toggle = useCallback<TogglePause>(
    (sessionId, label, paused) => setSessionPaused({ pauseSession, sendToSession }, sessionId, label, paused),
    [pauseSession, sendToSession],
  )

  const [store] = useState((): PauseCards => {
    const listeners = new Set<() => void>()
    return {
      cards: new Map(),
      listeners,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
  })
  // children rendered in this pass read the new cards; rows outside it hear below
  store.cards = useMemo(() => new Map(cards.map((card) => [card.sessionId, card])), [cards])
  useLayoutEffect(() => {
    for (const listener of store.listeners) listener()
  }, [cards, store])
  const value = useMemo(() => ({ store, toggle }), [store, toggle])
  return <AgentPauseContext.Provider value={value}>{children}</AgentPauseContext.Provider>
})

// a flat, filled play mark.
export function PlayGlyph({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ color }} aria-hidden>
      <path d="M7 4.6c0-1.1 1.2-1.8 2.2-1.2l11.1 7.4c.9.6.9 1.9 0 2.4L9.2 20.6C8.2 21.2 7 20.5 7 19.4z" fill="currentColor" />
    </svg>
  )
}
