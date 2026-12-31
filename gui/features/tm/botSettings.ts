import { useCallback, useSyncExternalStore } from 'react'
import { useMachineConfigCatalogGlobals } from '~/features/workspace/useWorkspace'
import { Alert } from '~/interface/platform/alert'
import { replaced, type BotChange, type BotEdits } from './botSettingsModel'
import { useSaveAgentSettings } from './modelSettings'
import { useLatestRef } from '~/interface/tm/useStableCallback'

let edits: BotEdits = new Map()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const readEdits = () => edits
function setEdit(bot: string, edit: { change: BotChange; over: string } | undefined) {
  const next = new Map(edits)
  if (edit) next.set(bot, edit)
  else next.delete(bot)
  edits = next
  listeners.forEach((listener) => listener())
}

export const useBotEdits = () => useSyncExternalStore(subscribe, readEdits, readEdits)

export function useSaveBot() {
  const send = useSaveAgentSettings()
  const rows = useLatestRef(useMachineConfigCatalogGlobals().rows)
  return useCallback((bot: string, next: BotChange) => {
    const agent = rows.current.flatMap((row) => row.agent_catalog.agents).find((item) => item.id === bot)
    if (!agent) return
    const change = { ...edits.get(bot)?.change, ...next }
    setEdit(bot, { change, over: replaced(agent, change) })
    send(agent.name, next, (error) => {
      setEdit(bot, undefined)
      Alert.alert(`Could not save ${agent.presentation.label}`, error.message)
    })
  }, [rows, send])
}
