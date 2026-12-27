import { useCallback, useState, useSyncExternalStore } from 'react'
import { storeAttachment } from '~/features/tm/api'
import { findKeys, type PastedKey } from '~/features/tm/pastedKeys'
import { resolvedPendingSessionId, waitForPendingSession } from '~/features/tm/pendingSessionLaunch'
import { FIXTURE_ONLY } from '~/features/tm/storeConfig'
import { getComposerDraft, subscribeComposerDraft, type ComposerDraft } from './composerDrafts'

// the service keeps this type in a private file instead of sharing it
const KEY_TYPE = 'application/vnd.team-machine.key'

export type KeyNotice = { text: string; hiding: boolean; hide: () => void; ignore: () => void }

// moves the keys out of the draft: the machine running the chat keeps each in a
// private file, and the message names the file.
async function hideKeys(sessionId: string, keys: readonly PastedKey[]): Promise<{ sessionId: string; draft: ComposerDraft }> {
  const owner = await waitForPendingSession(sessionId)
  const files = await Promise.all(keys.map(async (key) => FIXTURE_ONLY
    ? `~/.team-machine/private-keys/${key.name}`
    : (await storeAttachment({ sessionId: owner, text: key.value, type: KEY_TYPE, name: key.name })).path))
  const target = resolvedPendingSessionId(sessionId)
  const current = getComposerDraft(target)
  const attachments = [...current.attachments]
  let draft = current.draft
  keys.forEach((key, index) => {
    if (!draft.includes(key.value)) return
    const markers = new Set(attachments.map((item) => item.marker))
    let marker = `[key ${key.name}]`
    for (let n = 2; markers.has(marker); n += 1) marker = `[key ${key.name} ${n}]`
    draft = draft.split(key.text).join(marker).split(key.value).join(marker)
    attachments.push({ kind: 'key', path: files[index]!, name: key.name, marker })
  })
  return { sessionId: target, draft: { ...current, draft, attachments } }
}

// the keys in a chat's draft, as text so a keystroke elsewhere renders nothing.
function useDraftKeys(sessionId: string | undefined): PastedKey[] {
  const subscribe = useCallback((listener: () => void) => subscribeComposerDraft(sessionId, listener), [sessionId])
  const read = () => {
    const keys = sessionId ? findKeys(getComposerDraft(sessionId).draft) : []
    return keys.length ? JSON.stringify(keys) : ''
  }
  const keys = useSyncExternalStore(subscribe, read, read)
  return keys ? JSON.parse(keys) as PastedKey[] : []
}

// offers to hide a key found in the draft. `apply` writes the draft the way its
// composer does, and `hold` keeps a send waiting until the key is out of it.
export function useKeyNotice({ sessionId, apply, hold, onError }: {
  sessionId: string | undefined
  apply: (sessionId: string, draft: ComposerDraft) => void
  hold: (work: Promise<boolean>, sessionId: string) => void
  onError: (message: string) => void
}): KeyNotice | undefined {
  const [ignored, setIgnored] = useState<readonly string[]>([])
  const [hiding, setHiding] = useState<string>()
  const keys = useDraftKeys(sessionId).filter((key) => !ignored.includes(key.value))
  if (!sessionId || !keys.length) return undefined
  return {
    text: keys.length > 1 ? `${keys.length} keys in this message` : `${keys[0]!.label[0]!.toUpperCase()}${keys[0]!.label.slice(1)} in this message`,
    hiding: hiding === sessionId,
    ignore: () => setIgnored([...ignored, ...keys.map((key) => key.value)]),
    hide: () => {
      if (hiding === sessionId) return
      setHiding(sessionId)
      hold(hideKeys(sessionId, keys).then((hidden) => {
        apply(hidden.sessionId, hidden.draft)
        return true
      }).catch(() => {
        onError("Couldn't hide the key; it's still in your message")
        return false
      }).finally(() => setHiding(undefined)), sessionId)
    },
  }
}
