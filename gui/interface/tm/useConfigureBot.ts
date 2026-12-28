import { useCallback, useSyncExternalStore } from 'react'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { useMachineConfigCatalogGlobals } from '~/features/workspace/useWorkspace'
import { isBot } from './overviewModel'
import { useLatestRef } from './useStableCallback'

// the bot being configured, and its chat, from whichever menu opened it
type BotSettingsTarget = { bot: string; session: SessionRow }

let target: BotSettingsTarget | undefined
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const read = () => target

export function setBotSettingsTarget(next: BotSettingsTarget | undefined) {
  target = next
  listeners.forEach((listener) => listener())
}

export const useBotSettingsTarget = () => useSyncExternalStore(subscribe, read, read)

// what a chat's menu runs to configure its bot, or nothing for any other chat
export function useConfigureBot() {
  const rows = useLatestRef(useMachineConfigCatalogGlobals().rows)
  return useCallback((session: SessionRow) => {
    const bot = session.agent
    const agent = bot ? rows.current.flatMap((row) => row.agent_catalog.agents).find((item) => item.id === bot) : undefined
    return bot && agent?.who && isBot(agent) ? () => setBotSettingsTarget({ bot, session }) : undefined
  }, [rows])
}
