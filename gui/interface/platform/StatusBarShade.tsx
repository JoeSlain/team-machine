import { useSafeAreaInsets } from 'one'
import { IS_ANDROID } from '~/features/tm/platform'
import { useIsHardwareSkin } from '~/interface/skins/skinPref'

// iphone's scroll views fade what passes under the clock. android has no such edge, and the
// hardware skin draws its own.
export function StatusBarShade({ ground }: { ground: string }) {
  const { top } = useSafeAreaInsets()
  const hardware = useIsHardwareSkin()
  if (!IS_ANDROID || !top || hardware) return null
  return (
    <div aria-hidden style={{ ...shade, height: top + 8, backgroundImage: `linear-gradient(to bottom, ${ground} 65%, transparent)` }} />
  )
}

const shade = { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2, pointerEvents: 'none' } as const
