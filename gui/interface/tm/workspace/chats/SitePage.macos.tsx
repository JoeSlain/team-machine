import { useEffect, useImperativeHandle, useRef } from 'react'
import { WebView, type WebViewHandle } from 'one/ui'
import { PAGE_PICKER, parsePicked, pickScript } from './pagePicker'
import type { SitePageProps } from './sitePageContract'

export const CAN_PICK = true

const page = { flex: 1, backgroundColor: '#fff' }

export function SitePage({ ref, url, picking, onPick, onNavigate }: SitePageProps) {
  const view = useRef<WebViewHandle>(null)
  useImperativeHandle(ref, () => ({
    goBack: () => view.current?.goBack(),
    goForward: () => view.current?.goForward(),
    reload: () => view.current?.reload(),
  }), [])
  useEffect(() => {
    view.current?.evaluate(pickScript(picking))
  }, [picking])
  return (
    <WebView
      ref={view}
      source={url}
      style={page}
      script={PAGE_PICKER}
      swipeNavigation
      onNavigate={(state) => onNavigate(state.url)}
      onMessage={(data) => {
        const element = parsePicked(data)
        if (element) onPick(element)
      }}
    />
  )
}
