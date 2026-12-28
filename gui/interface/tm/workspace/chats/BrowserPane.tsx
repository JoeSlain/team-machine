import { style, systemColor } from 'one'
import * as UI from 'one/ui'
import { useRef, useState, type ReactNode } from 'react'
import { useSites } from '~/features/site/useSite'
import { siteProxyUrl } from '~/features/tm/sites'
import { isLoopbackUrl, sameShareUrlServer } from '~/features/tm/shareUrl'
import { IS_MACOS } from '~/features/tm/platform'
import { useTeamMachineConnection } from '~/features/tm/store'
import { ArrowLeft, ArrowRight, RefreshCw, SquareMousePointer } from '~/interface/icons/lucide'
import { column, fill, row, textSize } from '~/interface/layout'
import { useSize } from '~/interface/useSize'
import { getComposerDraft, stashComposerDraft } from '../../composerDrafts'
import { uiState } from '../../uiState'
import { isSafeWebviewUrl } from '../paneRegistry'
import { focusSplitSide } from '../splitState'
import { describePicked, type PickedElement } from './pagePicker'
import { CAN_PICK, SitePage } from './SitePage'
import type { SitePageHandle } from './sitePageContract'

const root = style(column, fill, { minHeight: 0, minWidth: 0 })
const bar = style(row, fill, { appRegion: 'no-drag', alignItems: 'center', gap: 2, minWidth: 0 })
const ownRow = style(row, { height: 40, flexShrink: 0, alignItems: 'center', paddingInline: 16 })
const barButton = style(row, {
  width: 28,
  height: 28,
  flexShrink: 0,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 6,
  borderWidth: 0,
  backgroundColor: { default: 'transparent', hover: 'light-dark(rgba(0, 0, 0, 0.06), rgba(255, 255, 255, 0.09))' },
  color: 'var(--color10)',
})
const barButtonActive = style(barButton, { backgroundColor: 'light-dark(rgba(0, 0, 0, 0.06), rgba(255, 255, 255, 0.09))' })
const address = style(fill, {
  height: 28,
  minWidth: 0,
  marginInline: 4,
  paddingInline: 10,
  borderRadius: 6,
  borderWidth: 0,
  outline: 'none',
  backgroundColor: 'light-dark(rgba(0, 0, 0, 0.045), rgba(255, 255, 255, 0.06))',
  color: 'var(--color12)',
  fontSize: 13,
  fontFamily: 'var(--f-family)',
})
const empty = style(column, fill, { alignItems: 'center', justifyContent: 'center', padding: 24 })
const emptyText = style(textSize[3], { color: 'var(--color10)', textAlign: 'center', maxWidth: 300 })

// below this the address no longer fits beside the split's own buttons, which the Mac keeps
// in the window's toolbar
const ONE_ROW_WIDTH = IS_MACOS ? 260 : 464

const isAddresses = (value: unknown): value is Record<string, string> =>
  !!value && typeof value === 'object' && Object.values(value).every((entry) => typeof entry === 'string')
const addresses = uiState<Record<string, string>>('browserAddresses', {}, isAddresses)

const shown = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

// a bare host is a local server unless it names a real domain
function typedUrl(text: string): string | undefined {
  const value = text.trim()
  if (!value) return undefined
  const url = /^https?:\/\//i.test(value) ? value : `${isLoopbackUrl(`http://${value}`) ? 'http' : 'https'}://${value}`
  return isSafeWebviewUrl(url) ? url : undefined
}

// a chat's local site beside it. each chat keeps its own address, and starts on the site it shared
export function BrowserPane({ sessionId, header, trailing }: { sessionId: string; header(identity: ReactNode): ReactNode; trailing: number }) {
  const { sites } = useSites()
  const { connection } = useTeamMachineConnection()
  const url = addresses.use()[sessionId] ?? sites.find((site) => site.sessionId === sessionId)?.url
  const page = useRef<SitePageHandle>(null)
  // where links inside the page have gone since the address was set
  const [current, setCurrent] = useState<string>()
  const [text, setText] = useState<string>()
  const [picking, setPicking] = useState(false)
  const [tight, setTight] = useState(false)
  const measure = useSize((width) => setTight(width - trailing < ONE_ROW_WIDTH))

  // the service's own Mac reaches the site directly; any other goes through the service
  const site = url ? sites.find((candidate) => sameShareUrlServer(candidate.url, url)) : undefined
  const source = url && site && !isLoopbackUrl(connection.url) ? siteProxyUrl(connection, site, url) ?? url : url

  const open = (next: string) => {
    setText(undefined)
    setCurrent(undefined)
    setPicking(false)
    if (next === url) page.current?.reload()
    else addresses.set({ ...addresses.get(), [sessionId]: next })
  }
  const pick = (element: PickedElement) => {
    setPicking(false)
    const draft = getComposerDraft(sessionId)
    const before = draft.draft && !/\s$/.test(draft.draft) ? `${draft.draft} ` : draft.draft
    stashComposerDraft(sessionId, { ...draft, draft: `${before}${describePicked(element, current ?? url ?? '')} ` })
    focusSplitSide('primary')
  }

  const controls = (
    <div {...bar}>
      {CAN_PICK ? (
        <>
          <UI.Button {...barButton} aria-label="Back" disabled={!source} onClick={() => page.current?.goBack()}><ArrowLeft size={15} /></UI.Button>
          <UI.Button {...barButton} aria-label="Forward" disabled={!source} onClick={() => page.current?.goForward()}><ArrowRight size={15} /></UI.Button>
        </>
      ) : null}
      <UI.Button {...barButton} aria-label="Reload" disabled={!source} onClick={() => page.current?.reload()}><RefreshCw size={14} /></UI.Button>
      <input
        {...address}
        type="text"
        aria-label="Address"
        data-testid="browser-address"
        placeholder="localhost:3000"
        value={text ?? shown(current ?? url ?? '')}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          const next = event.key === 'Enter' ? typedUrl(event.currentTarget.value) : undefined
          if (next) open(next)
          else if (event.key === 'Escape') setText(undefined)
        }}
      />
      {CAN_PICK ? (
        <UI.Button
          {...(picking ? barButtonActive : barButton)}
          aria-label="Point at something"
          aria-pressed={picking}
          data-testid="browser-point"
          disabled={!source}
          onClick={() => setPicking(!picking)}
        >
          <SquareMousePointer size={15} color={picking ? systemColor.systemBlue : undefined} />
        </UI.Button>
      ) : null}
    </div>
  )

  return (
    <div {...root} ref={measure}>
      {header(tight ? null : controls)}
      {tight ? <div {...ownRow}>{controls}</div> : null}
      {source ? (
        <SitePage key={source} ref={page} url={source} picking={picking} onPick={pick} onNavigate={(next) => { if (source === url) setCurrent(next) }} />
      ) : (
        <div {...empty}><span {...emptyText}>Type your local site's address above, such as localhost:3000.</span></div>
      )}
    </div>
  )
}
