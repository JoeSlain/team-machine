import { style, systemColor, useHeaderHeight, useSafeAreaInsets } from 'one'
import type { ReactNode } from 'react'
import { IS_ANDROID } from '~/features/tm/platform'
import { column, fill } from '~/interface/layout'

// iphone's header bar floats over the page, which pads itself clear of it. android's stands
// above the page.
export const BAR_FLOATS = !IS_ANDROID

export function usePageBarInset() {
  const height = useHeaderHeight()
  return BAR_FLOATS ? height : 0
}

// the space a page keeps clear at its top, for its bar or, without one, the status bar
export function usePageTop() {
  const { top } = useSafeAreaInsets()
  const header = useHeaderHeight()
  if (BAR_FLOATS) return Math.max(top, header ?? 0)
  return header === undefined ? top : 0
}

const ground = style(column, fill, { backgroundColor: systemColor.systemGroupedBackground })

// android's stack draws no ground behind a page, which would show the window's gray in dark
export function PageGround({ children }: { children: ReactNode }) {
  return BAR_FLOATS ? children : <div {...ground}>{children}</div>
}
