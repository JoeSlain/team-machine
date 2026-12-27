import { useId, type ReactNode } from 'react'

// SwiftUI's Canvas over svg: a draw call records its paths, and they render as shapes.

type Point = { x: number; y: number }
type Paint = { color: string } | { stops: readonly { color: string; location: number }[]; from: Point; to: Point }
type Stroke = { lineWidth?: number; dash?: readonly number[]; lineCap?: 'butt' | 'round' | 'square'; lineJoin?: 'miter' | 'round' | 'bevel' }
type Context = { fill(path: Path, paint: Paint): void; stroke(path: Path, paint: Paint, stroke?: Stroke): void }

export class Path {
  d = ''

  constructor(build?: (path: Path) => void) {
    build?.(this)
  }

  static ellipse({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
    const [rx, ry] = [width / 2, height / 2]
    const path = new Path()
    path.d = `M${x} ${y + ry}a${rx} ${ry} 0 1 0 ${width} 0a${rx} ${ry} 0 1 0 ${-width} 0Z`
    return path
  }

  move({ x, y }: Point) {
    this.d += `M${x} ${y}`
  }

  addLine({ x, y }: Point) {
    this.d += `L${x} ${y}`
  }

  addQuadCurve(to: Point, control: Point) {
    this.d += `Q${control.x} ${control.y} ${to.x} ${to.y}`
  }

  closeSubpath() {
    this.d += 'Z'
  }
}

export const Shading = {
  color: (color: string): Paint => ({ color }),
  linearGradient: ({ stops }: { stops: readonly { color: string; location: number }[] }, from: Point, to: Point): Paint => ({ stops, from, to }),
}

export function Canvas({ width, height, draw }: {
  width: number
  height: number
  draw: (context: Context, size: { width: number; height: number }) => void
}) {
  const id = useId()
  const gradients: ReactNode[] = []
  const shapes: ReactNode[] = []
  const paint = (value: Paint) => {
    if ('color' in value) return value.color
    const name = `${id}-${gradients.length}`
    gradients.push(
      <linearGradient key={name} id={name} gradientUnits="userSpaceOnUse" x1={value.from.x} y1={value.from.y} x2={value.to.x} y2={value.to.y}>
        {value.stops.map((stop) => <stop key={stop.location} offset={stop.location} stopColor={stop.color} />)}
      </linearGradient>,
    )
    return `url(#${name})`
  }
  draw({
    fill: (path, value) => void shapes.push(<path key={shapes.length} d={path.d} fill={paint(value)} />),
    stroke: (path, value, { lineWidth = 1, dash, lineCap, lineJoin } = {}) => void shapes.push(
      <path key={shapes.length} d={path.d} fill="none" stroke={paint(value)} strokeWidth={lineWidth} strokeDasharray={dash?.join(' ')} strokeLinecap={lineCap} strokeLinejoin={lineJoin} />,
    ),
  }, { width, height })
  if (!width || !height) return null
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      {gradients.length ? <defs>{gradients}</defs> : null}
      {shapes}
    </svg>
  )
}
