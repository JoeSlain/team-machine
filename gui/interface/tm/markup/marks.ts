// the marks a person makes on a picture, in a space that covers the whole of it whatever
// its size. the service draws them into the picture the agent gets (src/markup.rs).

export type Point = [number, number]
export type Ink = [number, number, number]
export type Line = { points: Point[]; width: number; color: Ink }
export type Label = { text: string; at: Point; size: number; color: Ink; ink: Ink }
export type Mark = Line | Label
export type Markup = { width: number; height: number; marks: Mark[] }
export type MarkTool = 'pen' | 'arrow' | 'box' | 'label'

export const MARKUP_MIME = 'application/vnd.team-machine.markup'

export const MARK_COLORS: { name: string; color: Ink; ink: Ink }[] = [
  { name: 'Red', color: [255, 59, 48], ink: [255, 255, 255] },
  { name: 'Yellow', color: [255, 204, 0], ink: [0, 0, 0] },
  { name: 'Green', color: [52, 199, 89], ink: [255, 255, 255] },
  { name: 'Blue', color: [0, 122, 255], ink: [255, 255, 255] },
]

// a mark keeps the same weight against the picture's area, so it reads the same on any shape
const SPACE = 1000
const LINE_WIDTH = 10
const LABEL_SIZE = 40
const ARROW_HEAD = 44
const ARROW_ANGLE = 0.5
const PEN_STEP = 3

export function markupSpace(width: number, height: number) {
  const scale = SPACE / Math.sqrt(width * height)
  return { width: width * scale, height: height * scale }
}

export const inkCss = ([r, g, b]: Ink) => `rgb(${r}, ${g}, ${b})`

export const isLabel = (mark: Mark): mark is Label => 'text' in mark

// a label starts at the point, and its whole height stays in the picture
export function newLabel(space: { height: number }, [x, y]: Point, { color, ink }: { color: Ink; ink: Ink }): Label {
  const half = LABEL_SIZE * 0.8
  return { text: '', at: [x, Math.max(half, Math.min(space.height - half, y))], size: LABEL_SIZE, color, ink }
}

export function startLine(at: Point, color: Ink): Line {
  return { points: [at], width: LINE_WIDTH, color }
}

export function dragLine(tool: MarkTool, line: Line, to: Point): Line {
  const from = line.points[0]!
  if (tool === 'arrow') return { ...line, points: arrow(from, to) }
  if (tool === 'box') return { ...line, points: [from, [to[0], from[1]], to, [from[0], to[1]], from] }
  const last = line.points.at(-1)!
  return Math.hypot(to[0] - last[0], to[1] - last[1]) < PEN_STEP ? line : { ...line, points: [...line.points, to] }
}

function arrow(from: Point, to: Point): Point[] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1])
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
  const head = Math.min(ARROW_HEAD, length * 0.6)
  const wing = (side: number): Point => [
    to[0] - head * Math.cos(angle + side * ARROW_ANGLE),
    to[1] - head * Math.sin(angle + side * ARROW_ANGLE),
  ]
  return [from, to, wing(1), to, wing(-1)]
}

export function linePath({ points }: Line) {
  const [first, ...rest] = points
  // a dot is a line to itself: its round ends draw it
  return `M${first} ${(rest.length ? rest : [first]).map((point) => `L${point}`).join(' ')}`
}

export function finishedMarks(marks: readonly Mark[]) {
  return marks.filter((mark) => !isLabel(mark) || mark.text.trim())
}
