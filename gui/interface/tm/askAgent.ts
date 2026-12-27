import { getComposerDraft, stashComposerDraft } from './composerDrafts'
import { requestComposerFocus } from './composerFocus'

// adds to what the chat's composer holds, for the person to read and send.
export function askAgent(sessionId: string, request: string) {
  const draft = getComposerDraft(sessionId)
  stashComposerDraft(sessionId, {
    ...draft,
    draft: [draft.draft, request].filter((text) => text.trim()).join('\n\n'),
  })
  requestComposerFocus(sessionId)
}
