import * as UI from 'one/ui'
import type { ReactNode } from 'react'
import { IS_ANDROID } from '~/features/tm/platform'
import { overlayAbsoluteFill } from './overlayAbsoluteFill'

export const { Portal, PortalHost } = UI

// one's android gives no touches to a portal with a z-index of its own; there the later portal is the one on top.
export const portalLayer = (zIndex: number) => (IS_ANDROID ? undefined : { zIndex })

export function PortalProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PortalHost name="root" style={overlayAbsoluteFill} />
    </>
  )
}
