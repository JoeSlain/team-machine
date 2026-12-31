import { style, systemColor, useKeyboardValues, useSafeAreaInsets, useWindowSize } from 'one'
import { addAndroidBackHandler } from 'one/android/back'
import { Gestures, useGesture } from 'one/gestures'
import { useCurrent, useValue } from 'one/values'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { column, cover } from '~/interface/layout'
import { settle } from '~/interface/tm/ease'

export type Detent = 'medium' | 'large' | { height: number } | { fraction: number }

// a raised sheet drags by its top, so the lists under it keep their own scroll
const DRAG_TOP = 72
const FLING = 500

// the sheet that stays on screen and moves between heights, as SwiftUI's does with a
// selected detent. one/ui's Android sheet opens and closes but has no height to select.
export function DetentSheet({ detents, selected, onSelect, onDismiss, background, clearBehind, children }: {
  detents: readonly Detent[]
  selected: Detent
  onSelect: (detent: Detent) => void
  // absent when the sheet always stays up
  onDismiss?: () => void
  background?: string
  // the page behind stays live at the lowest height
  clearBehind: boolean
  children: ReactNode
}) {
  const { height: screen } = useWindowSize()
  const { top, bottom } = useSafeAreaInsets()
  const typing = useCurrent(useKeyboardValues().visible)
  const tall = screen - top - 8
  const heights = useMemo(() => detents.map((detent) =>
    detent === 'large' ? tall
      : detent === 'medium' ? screen / 2
        : 'fraction' in detent ? screen * detent.fraction : detent.height + bottom,
  ), [bottom, detents, screen, tall])
  const index = Math.max(0, detents.indexOf(selected))
  const resting = clearBehind && index === 0
  const height = heights[index]
  // typing covers the resting sheet, as the iPhone's keyboard does
  const target = resting && typing ? tall : tall - height
  const y = useValue(clearBehind ? target : tall)
  useEffect(() => {
    void y.setSource(settle(target, y.velocity()))
  }, [target, y])

  const lower = onDismiss ?? (() => onSelect(detents[0]))
  const lowerNow = useRef(lower)
  lowerNow.current = lower
  useEffect(() => (resting ? undefined : addAndroidBackHandler(() => lowerNow.current())), [resting])

  const start = useRef(0)
  const drag = useMemo(() => Gestures.pan({
    activeOffsetY: [-8, 8],
    maxPointers: 1,
    onPointersBeforeStart: ({ phase, changed }, control) => {
      if (!resting && phase === 'down' && changed[0] && changed[0].y > DRAG_TOP) control.fail()
    },
    onStart: () => {
      start.current = y.get()
    },
    onChange: ({ translation }) => y.set(Math.max(0, start.current + translation.y)),
    onEnd: ({ velocity }) => {
      const shown = tall - y.get() - velocity.y * 0.15
      const stops = onDismiss ? [0, ...heights] : heights
      const nearest = stops.reduce((best, stop, at) => (Math.abs(stop - shown) < Math.abs(stops[best] - shown) ? at : best), 0)
      const next = nearest - (onDismiss ? 1 : 0)
      if (next < 0 || (onDismiss && velocity.y > FLING && index === 0)) return lowerNow.current()
      if (next === index) void y.setSource(settle(target, velocity.y))
      else onSelect(detents[next])
    },
  }), [detents, heights, index, onDismiss, onSelect, resting, tall, target, y])
  const ref = useGesture(drag)

  return (
    <div {...layer}>
      {resting ? null : <button type="button" aria-label="Close" {...backdrop} onClick={lower} />}
      <div ref={ref} {...panel} style={{ height: tall, ...(background ? { backgroundColor: background } : null) }} motion={{ y }}>
        {/* a half-raised page ends at the screen's edge, not under it */}
        <div {...column} style={{ height: resting ? tall : height, position: 'relative' }}>{children}</div>
      </div>
    </div>
  )
}

const layer = style(cover, { pointerEvents: 'none', zIndex: 20, overflow: 'hidden' })
const backdrop = style(cover, { borderWidth: 0, pointerEvents: 'auto', backgroundColor: 'rgba(0, 0, 0, 0.32)' })
const panel = style(column, {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  pointerEvents: 'auto',
  overflow: 'hidden',
  borderTopLeftRadius: 28,
  borderTopRightRadius: 28,
  backgroundColor: systemColor.secondarySystemBackground,
})
