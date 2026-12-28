import type { SessionRow } from './zeroSchema'
import type { ApiSessionView } from './api'

const INVISIBLE_TITLE_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g
const PLACEHOLDER_TITLE_RE = /^[.\u2026\u22ef\u22ee\ufe19\u205d\u2022\u00b7\u2219\u22c5\u2807┃|*_—–\-\s]*$/u
const LEADING_SESSION_MARKERS_RE = /^[\s\u25a0\u25aa\u25ab\u25fc\u25fb\u25cf\u25cb\u2022\u00b7\u2219\u22c5]+/u

// above the 4096 live session window so large boards never thrash the cache per rebuild.
const SESSION_TITLE_CACHE_MAX = 8192
const cleanSessionLabelCache = new Map<string, string>()

export function cleanSessionLabel(title: string | null | undefined): string {
  if (!title) return ''
  const cached = cleanSessionLabelCache.get(title)
  if (cached !== undefined) return cached
  const cleaned = title
    .replace(INVISIBLE_TITLE_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LEADING_SESSION_MARKERS_RE, '')
    .trim()
  if (cleanSessionLabelCache.size >= SESSION_TITLE_CACHE_MAX) {
    cleanSessionLabelCache.clear()
  }
  cleanSessionLabelCache.set(title, cleaned)
  return cleaned
}

export function isMeaningfulSessionTitle(title: string | null | undefined): title is string {
  const trimmed = cleanSessionLabel(title)
  return !!trimmed && !PLACEHOLDER_TITLE_RE.test(trimmed)
}

export function chatName(session: SessionRow | ApiSessionView) {
  return session.chat_controls?.named ? session.title?.trim() : undefined
}
