import { useCallback, useSyncExternalStore } from 'react'
import { useSaveBotIcon } from '~/features/tm/modelSettings'
import { Alert } from '~/interface/platform/alert'

// the bot whose icon is being changed. one editor serves its row and its menu.
export type BotIconTarget = { bot: string; name: string; icon: string | undefined }
// a picked icon shows at once, over the one it replaces, until the catalog brings any newer one
type Picked = { icon: string; over: string | undefined }

let target: BotIconTarget | undefined
let picked: ReadonlyMap<string, Picked> = new Map()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const notify = () => listeners.forEach((listener) => listener())
const setPicked = (bot: string, next: Picked | undefined) => {
  const map = new Map(picked)
  if (next) map.set(bot, next)
  else map.delete(bot)
  picked = map
  notify()
}
const shown = (bot: string | undefined, icon: string | undefined) => {
  const pick = bot ? picked.get(bot) : undefined
  return pick && pick.over === icon ? pick.icon : icon
}

export function openBotIcon(next: BotIconTarget) {
  target = next
  notify()
}

export const useBotIconTarget = () => useSyncExternalStore(subscribe, () => target, () => target)

export function useBotIcon(bot: string | undefined, icon: string | undefined) {
  const read = () => shown(bot, icon)
  return useSyncExternalStore(subscribe, read, read)
}

export const pickBotIcon = ({ bot, icon }: BotIconTarget, next: string) => setPicked(bot, { icon: next, over: icon })

// closing the editor saves what it shows, so trying several icons is one change
function closeBotIcon(save: ReturnType<typeof useSaveBotIcon>) {
  const edited = target
  if (!edited) return
  target = undefined
  notify()
  const icon = shown(edited.bot, edited.icon)
  if (!icon || icon === edited.icon) return
  save(edited.bot.slice(edited.bot.indexOf(':') + 1), icon, (error) => {
    setPicked(edited.bot, undefined)
    Alert.alert('Could not save the icon', error.message)
  })
}

export function useCloseBotIcon() {
  const save = useSaveBotIcon()
  return useCallback(() => closeBotIcon(save), [save])
}
