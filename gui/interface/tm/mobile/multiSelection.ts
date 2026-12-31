import { useSyncExternalStore } from 'react'

export type PendingReparent = {
  sourceIds: readonly string[]
  invalidTargetIds: ReadonlySet<string>
}

let selected: readonly string[] = []
let enabled = false
let pendingMention: readonly string[] = []
let mentionGeneration = 0
let pendingReparent: PendingReparent | null = null
let reparentGeneration = 0
let landing: { parentId: string } | undefined
const listeners = new Set<() => void>()

// rows stay out of the list's own selection for a moment after a choice ends, so
// neither that touch nor a quick second tap opens the chat.
const CHOICE_SETTLE_MS = 700
let choosing = false
let settle: ReturnType<typeof setTimeout> | undefined

function emit() {
  const active = selected.length > 0 || pendingReparent !== null
  if (active) {
    clearTimeout(settle)
    settle = undefined
    choosing = true
  } else if (choosing && !settle) {
    settle = setTimeout(() => {
      settle = undefined
      choosing = false
      emit()
    }, CHOICE_SETTLE_MS)
  }
  listeners.forEach((listener) => listener())
}

function setSelected(next: readonly string[]) {
  selected = next
  emit()
}

export function selectMultipleSession(id: string) {
  if (pendingReparent) {
    pendingReparent = null
    reparentGeneration += 1
  }
  if (!selected.includes(id)) setSelected([...selected, id])
}

export function removeMultipleSession(id: string) {
  setSelected(selected.filter((item) => item !== id))
}

export function clearMultipleSessions() {
  if (!selected.length) return
  setSelected([])
}

export function getMultipleSessions() {
  return selected
}

export function setMultipleSelectionEnabled(value: boolean) {
  enabled = value
  if (!value) {
    cancelMultipleMention()
    cancelReparentSession()
    clearMultipleSessions()
  }
}

export function multipleSelectionEnabled() {
  return enabled
}

// a cancelled move puts back the chats that were selected for it
export function beginReparentSession(sourceIds: readonly string[], invalidTargetIds: ReadonlySet<string>) {
  const previous = selected
  selected = []
  pendingReparent = { sourceIds, invalidTargetIds }
  const generation = ++reparentGeneration
  emit()
  return () => {
    if (generation !== reparentGeneration) return
    if (enabled) selected = previous
    cancelReparentSession()
  }
}

export function cancelReparentSession() {
  if (!pendingReparent) return
  pendingReparent = null
  reparentGeneration += 1
  emit()
}

// the list opens the parent chats just moved under, so they show where they landed
export function showMovedUnder(parentId: string) {
  landing = { parentId }
  emit()
}

export function useMovedUnder() {
  return useSyncExternalStore(subscribe, () => landing)
}

export function getPendingReparent() {
  return pendingReparent
}

export function usePendingReparent() {
  return useSyncExternalStore(subscribe, getPendingReparent)
}

export function beginMultipleMention() {
  pendingMention = selected
  const generation = ++mentionGeneration
  clearMultipleSessions()
  return () => {
    if (generation === mentionGeneration) cancelMultipleMention()
  }
}

export function cancelMultipleMention() {
  pendingMention = []
  mentionGeneration += 1
}

export function takeMultipleMention() {
  const result = pendingMention
  cancelMultipleMention()
  return result
}

export function choiceSettling() {
  return settle !== undefined
}

export function useChoosingSessions() {
  return useSyncExternalStore(subscribe, () => choosing)
}

export function useMultipleSessions() {
  return useSyncExternalStore(subscribe, getMultipleSessions)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// a row reads only its own mark, so a selection change re-renders the rows it
// touches plus every row when select mode turns on or off.
export function useMultipleSelectionMark(id: string): 'off' | 'unchecked' | 'checked' {
  return useSyncExternalStore(subscribe, () => (!selected.length ? 'off' : selected.includes(id) ? 'checked' : 'unchecked'))
}
