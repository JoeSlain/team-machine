import { attachmentSourceMetadata, storeAttachment, type StoreAttachmentInput } from '~/features/tm/api'
import { randomID } from '~/features/tm/encryption/random'
import { pendingSessionLaunch, waitForPendingSession } from '~/features/tm/pendingSessionLaunch'
import { messageWithAttachments, type Attachment } from './composerModel'
import { getComposerDraft } from './composerDrafts'
import { MARKUP_MIME, type Markup } from './markup/marks'

const uploads = new Map<string, Promise<Attachment>>()

export async function stageComposerAttachment(input: StoreAttachmentInput): Promise<Attachment> {
  const pending = pendingSessionLaunch(input.sessionId)
  if (!pending) return storeAttachment(input)
  if (pending.sessionId) return storeAttachment({ ...input, sessionId: pending.sessionId })
  const id = randomID()
  const { name, type } = attachmentSourceMetadata(input)
  return {
    id,
    kind: type.startsWith('image/') ? 'image' : 'file',
    name,
    path: input.uri ?? `pending-attachment:${id}`,
    previewUri: input.uri,
    mimeType: type,
    pendingUpload: { ...input, name, type },
  }
}

async function finishAttachment(sessionId: string, attachment: Attachment): Promise<Attachment> {
  const stored = attachment.pendingUpload ? await uploadPending(sessionId, attachment) : attachment
  const marked = attachment.markup ? await drawMarkup(sessionId, stored, attachment.markup) : stored
  return { ...marked, marker: attachment.marker }
}

function uploadPending(sessionId: string, attachment: Attachment) {
  const key = attachment.id!
  let upload = uploads.get(key)
  if (!upload) {
    upload = waitForPendingSession(sessionId)
      .then((id) => storeAttachment({ ...attachment.pendingUpload!, sessionId: id }))
    uploads.set(key, upload)
    void upload.catch(() => uploads.delete(key))
  }
  return upload
}

async function drawMarkup(sessionId: string, picture: Attachment, markup: Markup) {
  const marked = await storeAttachment({
    sessionId, name: picture.name, type: MARKUP_MIME, text: JSON.stringify({ source: picture.id, ...markup }),
  })
  if (marked.kind !== 'image') throw new Error('Update Team Machine on this chat’s machine to send a marked up picture.')
  return marked
}

// delivery owns the identity handoff: never send placeholder ids or local paths.
export async function sendComposerMessage(
  sessionId: string,
  text: string,
  attachments: Attachment[],
  draftAttachments: Attachment[],
  submitter: (sessionId: string, text: string) => Promise<void> | void,
  beforeSubmit?: (sessionId: string, draftAttachments: Attachment[]) => void,
) {
  const targetId = pendingSessionLaunch(sessionId) ? await waitForPendingSession(sessionId) : sessionId
  let deliveredDraftAttachments = draftAttachments
  if (targetId !== sessionId) {
    const migrated = getComposerDraft(targetId)
    if (migrated.attachments.length === attachments.length && migrated.attachments.every((attachment, i) => attachment === attachments[i])) {
      deliveredDraftAttachments = migrated.attachments
    }
  }
  const uploaded = attachments.some((attachment) => attachment.pendingUpload || attachment.markup)
    ? await Promise.all(attachments.map((attachment) => finishAttachment(targetId, attachment)))
    : attachments
  const payload = messageWithAttachments(text, uploaded)
  beforeSubmit?.(targetId, deliveredDraftAttachments)
  await submitter(targetId, payload)
}
