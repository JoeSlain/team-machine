import { useImperativeHandle, useState } from 'react'
import { MiniWebView } from '../../MiniWebView'
import type { SitePageProps } from './sitePageContract'

// a browser keeps a page from another address closed to the app around it, so only the
// Mac app points at elements
export const CAN_PICK = false

export function SitePage({ ref, url }: SitePageProps) {
  const [reloads, setReloads] = useState(0)
  useImperativeHandle(ref, () => ({
    goBack: () => {},
    goForward: () => {},
    reload: () => setReloads((count) => count + 1),
  }), [])
  return <MiniWebView url={url} reloadKey={reloads} />
}
