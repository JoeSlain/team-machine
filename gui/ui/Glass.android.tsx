import { style } from 'one'
import { column } from '~/interface/layout'
import type { GlassProps } from './Glass.types'

const surface = style(column, {
  position: 'relative',
  overflow: 'hidden',
  // android has no material that blurs what passes behind it
  backgroundColor: 'var(--color2)',
  border: '1px solid color-mix(in srgb, var(--color12) 10%, transparent)',
})

export function Glass({ children, radius = 0, tintColor, style: callerStyle }: GlassProps) {
  return (
    <div {...surface} style={{ borderRadius: radius, ...callerStyle }}>
      {tintColor ? <div style={{ position: 'absolute', inset: 0, backgroundColor: tintColor, pointerEvents: 'none' }} /> : null}
      {children}
    </div>
  )
}
