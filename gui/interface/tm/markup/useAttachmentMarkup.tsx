import { useState } from 'react'
import type { Attachment } from '../composerModel'
import { ImageMarkup } from './ImageMarkup'
import type { Markup } from './marks'

// one picture of a draft at a time, open for marking up
export function useAttachmentMarkup(onMarkUp: (attachment: Attachment, markup: Markup | undefined) => void) {
  const [target, setTarget] = useState<{ attachment: Attachment; open: boolean }>()
  const close = () => setTarget((current) => current && { ...current, open: false })
  return {
    open: (attachment: Attachment) => setTarget({ attachment, open: true }),
    editor: target ? (
      <ImageMarkup
        src={target.attachment.previewUri!}
        markup={target.attachment.markup}
        open={target.open}
        onClose={close}
        onSave={(markup) => {
          close()
          onMarkUp(target.attachment, markup)
        }}
      />
    ) : null,
  }
}
