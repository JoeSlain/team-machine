import { MoveUpRight, Pencil, Square, Type, Undo2 } from '~/interface/icons/lucide'
import { style, useSafeAreaInsets } from 'one'
import { Gestures, useGesture } from 'one/gestures'
import * as UI from 'one/ui'
import { useMemo, useRef, useState } from 'react'
import { IS_MOBILE } from '~/features/tm/platform'
import { column, cover, fill, row, smallButton, textSize } from '~/interface/layout'
import { useSize } from '~/interface/useSize'
import { DialogSurface } from '~/ui/Dialog'
import { useStableCallback } from '../useStableCallback'
import {
  dragLine,
  finishedMarks,
  inkCss,
  isLabel,
  linePath,
  MARK_COLORS,
  markupSpace,
  newLabel,
  startLine,
  type Line,
  type Mark,
  type Markup,
  type MarkTool,
  type Point,
} from './marks'

const TOOLS = [
  { id: 'pen', label: 'Pen', Icon: Pencil },
  { id: 'arrow', label: 'Arrow', Icon: MoveUpRight },
  { id: 'box', label: 'Box', Icon: Square },
  { id: 'label', label: 'Text', Icon: Type },
] as const

const page = style(column, fill, { width: '100%', height: '100%' })
const bar = style(row, { alignItems: 'center', gap: 8, paddingInline: 16, paddingBlock: 10 })
const primaryButton = style(smallButton, {
  color: 'var(--color1)',
  backgroundColor: { default: 'var(--color12)', active: 'var(--color11)' },
})
const roundButton = style(row, {
  width: 40,
  height: 40,
  borderRadius: 10,
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: { hover: 'var(--color3)', active: 'var(--color4)' },
  opacity: { default: 1, disabled: 0.35 },
})
const chosen = style({ backgroundColor: 'var(--color12)' })
const swatchRing = style(row, { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderStyle: 'solid', alignItems: 'center', justifyContent: 'center' })
const swatchDot = style({ width: 22, height: 22, borderRadius: 11 })
const labelField = style(textSize[4], fill, {
  minWidth: 0,
  height: 36,
  paddingInline: 12,
  border: 0,
  outline: 0,
  borderRadius: 10,
  color: 'var(--color12)',
  backgroundColor: 'var(--color3)',
  fontFamily: 'var(--f-family)',
})
const stage = style(column, fill, { minHeight: 0, alignItems: 'center', justifyContent: 'center', marginInline: 16 })
// android gives a gesture in a dialog only to an element without a position, so the picture sits inside the one that draws
const canvas = style({ touchAction: 'none', userSelect: 'none', cursor: 'crosshair' })
const picture = style({ position: 'relative', width: '100%', height: '100%', pointerEvents: 'none' })
const pictureImage = style(cover, { width: '100%', height: '100%', pointerEvents: 'none' })
const marksLayer = style(cover, { overflow: 'hidden', pointerEvents: 'none' })
const labelLine = style(row, { position: 'absolute', left: 0, right: 0, transform: 'translateY(-50%)' })
const labelPill = style(row, {
  flexShrink: 0,
  alignItems: 'center',
  whiteSpace: 'pre',
  fontFamily: 'var(--f-family)',
  fontWeight: '600',
})

/** mark up a picture before it is sent: pen, arrow, box and words. a large dialog on desktop, the whole screen on a phone. */
export function ImageMarkup({ src, markup, open, onClose, onSave }: {
  src: string
  markup?: Markup
  open: boolean
  onClose: () => void
  onSave: (markup: Markup | undefined) => void
}) {
  if (!IS_MOBILE) {
    return (
      <DialogSurface open={open} onOpenChange={(next) => { if (!next) onClose() }} size="large" steady label="Mark up picture" closeLabel={false}>
        <MarkupEditor src={src} markup={markup} onClose={onClose} onSave={onSave} />
      </DialogSurface>
    )
  }
  return (
    <UI.Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose() }} presentation="cover">
      <UI.Dialog.Viewport>
        <UI.Dialog.Backdrop />
        <UI.Dialog.Popup aria-label="Mark up picture" style={{ height: '100%', backgroundColor: 'var(--background)' }}>
          <MarkupEditor src={src} markup={markup} onClose={onClose} onSave={onSave} />
        </UI.Dialog.Popup>
      </UI.Dialog.Viewport>
    </UI.Dialog.Root>
  )
}

function MarkupEditor({ src, markup, onClose, onSave }: {
  src: string
  markup?: Markup
  onClose: () => void
  onSave: (markup: Markup | undefined) => void
}) {
  const insets = useSafeAreaInsets()
  const [tool, setTool] = useState<MarkTool>('pen')
  const [paint, setPaint] = useState(MARK_COLORS[0]!)
  const [space, setSpace] = useState(markup && { width: markup.width, height: markup.height })
  const [marks, setMarks] = useState<readonly Mark[]>(markup?.marks ?? [])
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  const measure = useSize((width, height) => setRoom({ width, height }))
  const drawing = useRef<{ tool: MarkTool; line: Line; moved: boolean } | null>(null)
  const scale = space ? Math.min(room.width / space.width, room.height / space.height) : 0
  const last = marks.at(-1)
  const editing = tool === 'label' && last && isLabel(last) ? last : undefined

  const pointAt = ({ x, y }: { x: number; y: number }): Point => {
    const within = (value: number, limit: number) => Math.round(Math.min(limit, Math.max(0, value / scale)) * 10) / 10
    return [within(x, space!.width), within(y, space!.height)]
  }
  const replaceLast = (mark: Mark) => setMarks((current) => [...current.slice(0, -1), mark])
  const beginLine = useStableCallback((at: { x: number; y: number }) => {
    if (!space || tool === 'label') return
    const line = startLine(pointAt(at), paint.color)
    drawing.current = { tool, line, moved: false }
    setMarks((current) => [...current, line])
  })
  const extendLine = useStableCallback((at: { x: number; y: number }) => {
    const active = drawing.current
    if (!active) return
    const line = dragLine(active.tool, active.line, pointAt(at))
    if (line === active.line) return
    active.moved = true
    // an arrow and a box are drawn again from where they started
    if (active.tool === 'pen') active.line = line
    replaceLast(line)
  })
  const finishLine = useStableCallback((at: { x: number; y: number }, finished: boolean) => {
    if (tool === 'label') {
      if (!space || !finished) return
      const label = newLabel(space, pointAt(at), paint)
      setMarks((current) => [...finishedMarks(current), label])
      return
    }
    const active = drawing.current
    drawing.current = null
    if (active && !active.moved && active.tool !== 'pen') setMarks((current) => current.slice(0, -1))
  })
  const draw = useGesture(useMemo(
    () => Gestures.pan({ minDist: 0, onBegin: beginLine, onChange: extendLine, onFinalize: finishLine }),
    [beginLine, extendLine, finishLine],
  ))
  const pickTool = (next: MarkTool) => {
    setTool(next)
    setMarks(finishedMarks)
  }

  return (
    <div
      {...page}
      style={IS_MOBILE ? { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right } : undefined}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || editing) return
        event.preventDefault()
        setMarks((current) => current.slice(0, -1))
      }}
    >
      <div {...bar}>
        <UI.Button {...smallButton} onClick={onClose}>Cancel</UI.Button>
        {editing ? (
          <input
            key={marks.length}
            {...labelField}
            autoFocus
            value={editing.text}
            placeholder="Text"
            aria-label="Text on the picture"
            onChange={(event) => replaceLast({ ...editing, text: event.currentTarget.value })}
            onKeyDown={(event) => { if (event.key === 'Enter') setMarks(finishedMarks) }}
          />
        ) : <div {...fill} />}
        <UI.Button {...roundButton} aria-label="Undo" disabled={!marks.length} onClick={() => setMarks((current) => current.slice(0, -1))}>
          <Undo2 size={20} color="color12" />
        </UI.Button>
        <UI.Button
          {...primaryButton}
          onClick={() => {
            const finished = finishedMarks(marks)
            onSave(space && finished.length ? { ...space, marks: finished } : undefined)
          }}
        >
          Done
        </UI.Button>
      </div>
      <div {...stage} ref={measure}>
        {failed ? <span {...textSize[3]}>This picture can't be opened.</span> : null}
        <div
          ref={draw}
          {...canvas}
          data-testid="markup-picture"
          style={space ? { width: space.width * scale, height: space.height * scale } : undefined}
        >
          <div {...picture}>
            <img
              {...pictureImage}
              src={src}
              alt=""
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget
                if (!space) setSpace(markupSpace(naturalWidth, naturalHeight))
              }}
              onError={() => setFailed(true)}
            />
            {space && scale ? <Marks space={space} marks={marks} scale={scale} /> : null}
          </div>
        </div>
      </div>
      <div {...bar} style={{ justifyContent: 'center', gap: 4 }}>
        {TOOLS.map(({ id, label, Icon }) => (
          <UI.Button key={id} {...(tool === id ? style(roundButton, chosen) : roundButton)} aria-label={label} aria-pressed={tool === id} onClick={() => pickTool(id)}>
            <Icon size={20} color={tool === id ? 'color1' : 'color12'} />
          </UI.Button>
        ))}
        <div style={{ width: 12 }} />
        {MARK_COLORS.map((choice) => (
          <UI.Button
            key={choice.name}
            {...roundButton}
            aria-label={choice.name}
            aria-pressed={paint === choice}
            onClick={() => {
              setPaint(choice)
              if (editing) replaceLast({ ...editing, color: choice.color, ink: choice.ink })
            }}
          >
            <div {...swatchRing} style={{ borderColor: paint === choice ? 'var(--color12)' : 'transparent' }}>
              <div {...swatchDot} style={{ backgroundColor: inkCss(choice.color) }} />
            </div>
          </UI.Button>
        ))}
      </div>
    </div>
  )
}

function Marks({ space, marks, scale }: { space: { width: number; height: number }; marks: readonly Mark[]; scale: number }) {
  return (
    <div {...marksLayer}>
      {marks.map((mark, index) => isLabel(mark) ? (
        <div key={index} {...labelLine} style={{ top: mark.at[1] * scale }}>
          {/* gives way when the words would run off the picture */}
          <div style={{ flexGrow: 0, flexShrink: 1, flexBasis: mark.at[0] * scale }} />
          <div
            {...labelPill}
            style={{
              height: mark.size * 1.6 * scale,
              paddingInline: mark.size * 0.8 * scale,
              borderRadius: mark.size * 0.8 * scale,
              backgroundColor: inkCss(mark.color),
              color: inkCss(mark.ink),
              fontSize: mark.size * scale,
            }}
          >
            {mark.text || ' '}
          </div>
        </div>
      ) : (
        <svg key={index} {...marksLayer} width={space.width * scale} height={space.height * scale} viewBox={`0 0 ${space.width} ${space.height}`} aria-hidden>
          <path d={linePath(mark)} fill="none" stroke={inkCss(mark.color)} strokeWidth={mark.width} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ))}
    </div>
  )
}
