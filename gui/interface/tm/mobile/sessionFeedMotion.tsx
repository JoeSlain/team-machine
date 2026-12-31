import { style, type Value, useKeyboardValues } from 'one'
import { Values, useCurrent, useValue } from 'one/values'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { IS_MACOS } from '~/features/tm/platform'
import { column } from '~/interface/layout'
import { ease } from '../ease'
import { mobileComposerKeyboardLift } from './keyboardControl'

const COMPOSER_RESERVE_MS = 200
const JUMP_ENTER_MS = 160
const JUMP_EXIT_MS = 140
const JUMP_TRAVEL = 25

const jumpFrame = style(column, {
  pointerEvents: 'none',
  position: 'absolute',
  left: 0,
  right: 0,
  zIndex: 100,
  alignItems: 'center',
})
const jumpTarget = style(column, { pointerEvents: 'auto' })

export type FeedLiftOptions = {
  followComposerGrowth: boolean
  composerHeight: number
  keyboardDockedComposerHeight?: number
  keyboardGap: number
  keyboardRestingLift?: number
}

export function useFeedLift({
  composerHeight,
  keyboardDockedComposerHeight,
  keyboardGap,
  keyboardRestingLift,
}: FeedLiftOptions): Value<number> {
  const { height, visible } = useKeyboardValues()
  // the sizes ride values, so the lift keeps one identity for what follows it
  const restingLift = useSizeValue(keyboardRestingLift ?? 0)
  const releasedReserve = useSizeValue(Math.max(0, composerHeight - (keyboardDockedComposerHeight ?? composerHeight)))
  return useMemo(
    () => Values.subtract(releasedReserve, mobileComposerKeyboardLift(restingLift, height, visible, keyboardGap)),
    [height, keyboardGap, releasedReserve, restingLift, visible]
  )
}

function useSizeValue(size: number) {
  const value = useValue(size)
  useLayoutEffect(() => {
    value.set(size)
  }, [size, value])
  return value
}

export function useFeedReserve(reserve: number, _clearance: number): Value<number> {
  const animatedReserve = useValue(reserve)
  // the feed mounts on the composer's last height and learns this chat's a frame later:
  // that first answer lands in place, and only a later resize (a new line, a chip) glides
  const resized = useRef(-1)
  useLayoutEffect(() => {
    resized.current += 1
    if (resized.current < 2) animatedReserve.set(reserve)
    else void animatedReserve.setSource(ease(reserve, COMPOSER_RESERVE_MS))
  }, [animatedReserve, reserve])
  return useMemo(() => Values.max(0, animatedReserve), [animatedReserve])
}

function useStaticFeedTail(_reserve: Value<number>, restingReserve: number) {
  return { bottom: restingReserve, spacer: null }
}

function useAnimatedFeedTail(reserve: Value<number>, _restingReserve: number) {
  const bottom = useCurrent(reserve)
  return { bottom, spacer: null }
}

export const useFeedTail = IS_MACOS ? useStaticFeedTail : useAnimatedFeedTail

export function JumpToLatestFrame({
  atBottom,
  bottom,
  children,
}: {
  atBottom: Value<boolean>
  bottom: number
  children: ReactNode
}) {
  const visible = !useCurrent(atBottom)
  const [mounted, setMounted] = useState(visible)
  if (visible && !mounted) setMounted(true)
  const shown = useValue(0)
  const motion = useMemo(
    () => ({ opacity: shown, y: Values.interpolate(shown, [0, 1], [JUMP_TRAVEL, 0]) }),
    [shown]
  )
  useLayoutEffect(() => {
    if (!mounted) return
    let current = true
    void shown.setSource(ease(visible ? 1 : 0, visible ? JUMP_ENTER_MS : JUMP_EXIT_MS)).then((rested) => {
      if (current && rested && !visible) setMounted(false)
    })
    return () => {
      current = false
    }
  }, [mounted, shown, visible])
  if (!mounted) return null
  return (
    <div {...jumpFrame} style={{ bottom }} motion={motion}>
      <div {...jumpTarget}>{children}</div>
    </div>
  )
}
