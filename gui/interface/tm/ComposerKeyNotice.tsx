import type { CSSProperties } from 'react'
import type { KeyNotice } from './useKeyNotice'
import './mobile-composer-chrome.css'

export function ComposerKeyNotice({ notice, style, colors }: {
  notice: KeyNotice
  style?: CSSProperties
  colors: { text: string; action: string; quiet: string }
}) {
  return (
    <div className="tm-composer-notice" data-testid="composer-key-notice" role="status" style={{ ...style, color: colors.text }}>
      <span>{notice.text}</span>
      <button type="button" className="tm-composer-text-button" aria-label="Hide the key from the chat" disabled={notice.hiding} style={{ color: notice.hiding ? colors.quiet : colors.action }} onClick={notice.hide}>
        {notice.hiding ? 'Hiding…' : 'Hide from chat'}
      </button>
      <button type="button" className="tm-composer-text-button" aria-label="Leave the key in the message" style={{ color: colors.quiet }} onClick={notice.ignore}>
        Ignore
      </button>
    </div>
  )
}
