import { useSyncExternalStore } from 'react'
import type { PipDeckActions } from '../../floatingPipStack'

// a floating card's content moved out of its card to fill the right half of a wide window,
// beside the chat. `room` is whether the window has the width, `covered` whether something
// else shows where the chat was, and `controls` what the chat's own bar does to it.
export type SidePaneControls = {
  close: () => void
  showAsCard: () => void
  actions: PipDeckActions | null
}
type SidePane = { room: boolean; covered: boolean; open: boolean; controls?: SidePaneControls }

let state: SidePane = { room: false, covered: false, open: false }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setSidePane(next: Partial<SidePane>) {
  if ((Object.keys(next) as (keyof SidePane)[]).every((key) => state[key] === next[key])) return
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

export const useSidePane = () => useSyncExternalStore(subscribe, () => state)
