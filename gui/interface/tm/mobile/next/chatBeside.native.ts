import { useSyncExternalStore } from 'react'
import type { FocusedChatController } from './FocusedChatColumn.native'
import type { VoiceMode } from '~/features/voice/voiceMode'

type ChatColumns = 'automatic' | 'all' | 'doubleColumn' | 'detailOnly'

// the list screen owns which chat is beside it and whether the list shows. the tab's split
// view and the page in its other column draw from here.
type ChatBeside = {
  chat?: FocusedChatController
  voice?: VoiceMode
  active: boolean
  columns: ChatColumns
  onColumns?: (next: ChatColumns) => void
  // set while the list hides behind the chat of an upright window
  onShowList?: () => void
}

let state: ChatBeside = { active: false, columns: 'detailOnly' }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setChatBeside(next: ChatBeside) {
  if ((Object.keys({ ...state, ...next }) as (keyof ChatBeside)[]).every((key) => state[key] === next[key])) return
  state = next
  listeners.forEach((listener) => listener())
}

export const useChatBeside = () => useSyncExternalStore(subscribe, () => state)
export const useChatColumns = () => useSyncExternalStore(subscribe, () => state.columns)
export const changeChatColumns = (next: ChatColumns) => state.onColumns?.(next)
