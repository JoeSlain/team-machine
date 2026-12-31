import { style, systemColor, useSafeAreaInsets } from 'one'
import { usePageTop } from '~/interface/platform/pageBar'
import type { JSX } from 'one/jsx'
import { Android } from 'one/android'
import type { iOS as SwiftUI } from 'one/ios'
import * as UI from 'one/ui'
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react'
import { useSize } from '~/interface/useSize'
import { cover, column, fill, row, scrollY, singleLine } from '~/interface/layout'
import { showToast } from '~/interface/platform/toast'
import { renderMenuActions, type MenuAction } from '~/interface/tm/menuActions'
import { useShadowScheme } from '~/interface/tm/style'
import { Canvas, Path, Shading } from './canvas'
import { DetentSheet, type Detent } from './detentSheet'
import { materialSymbol } from './symbols'

// the phone's shared screens (.native.tsx) name SwiftUI's controls from `one/ios`.
// one.config.ts points that import here on Android, so each control those screens
// use is drawn once, with Material's symbols and One's Android controls.

type Props<Name extends keyof typeof SwiftUI> = (typeof SwiftUI)[Name] extends ComponentType<infer P> ? P : never
type CSSProperties = NonNullable<JSX.IntrinsicElements['div']['style']>
type SwiftStyle = NonNullable<ComponentProps<typeof SwiftUI.Text>['swiftStyle']>

const FONT: Record<string, readonly [size: number, line: number, weight?: number]> = {
  largeTitle: [32, 40],
  title: [28, 36],
  title2: [22, 28],
  title3: [20, 26],
  headline: [17, 24, 600],
  body: [16, 24],
  callout: [16, 22],
  subheadline: [15, 21],
  footnote: [13, 18],
  caption: [12, 16],
  caption2: [11, 15],
}
const WEIGHT: Record<string, number> = { light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800 }
const ALIGN: Record<string, string> = { leading: 'flex-start', top: 'flex-start', trailing: 'flex-end', bottom: 'flex-end', firstTextBaseline: 'baseline', lastTextBaseline: 'baseline' }
const NAMED: Record<string, string> = { primary: 'label', secondary: 'secondaryLabel', tertiary: 'tertiaryLabel' }

function color(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  // SwiftUI's half-strength secondary is the tertiary label
  if (typeof value === 'object') return 'kind' in value ? systemColor.tertiaryLabel : undefined
  const name = String(value)
  const role = NAMED[name] ?? `system${name.charAt(0).toUpperCase()}${name.slice(1)}`
  return role in systemColor ? systemColor[role as keyof typeof systemColor] : name
}

type Held<Value> = Value | { get(): Value }
const read = <Value,>(value: Held<Value>): Value =>
  typeof value === 'object' && value !== null && 'get' in value ? value.get() : (value as Value)

const length = (held: Held<number> | null | undefined) => {
  const value = read(held ?? undefined)
  return value === undefined ? undefined : Number.isFinite(value) ? value : '100%'
}

// the part of SwiftUI's modifiers these screens use, as css
function css(swift: SwiftStyle | undefined): CSSProperties {
  if (!swift) return {}
  const named = FONT[String(swift.textStyle ?? swift.font ?? '')]
  const size = read(swift.fontSize) ?? named?.[0]
  const weight = swift.fontWeight ?? named?.[2]
  const frame = swift.frameWithWidthAndHeightAndAlignment
  const flexible = swift.frameWithMinWidthAndIdealWidthAndMaxWidthAndMinHeightAndIdealHeightAndMaxHeightAndAlignment
  const lines = swift.lineLimitWithOptionalInt
  const out: CSSProperties = {
    color: color(swift.foregroundStyle ?? swift.foregroundColor),
    fontSize: size,
    lineHeight: size ? `${named && !swift.fontSize ? named[1] : Math.round(size * 1.35)}px` : undefined,
    fontWeight: weight === undefined ? undefined : (WEIGHT[String(weight)] ?? Number(weight)),
    fontVariantNumeric: swift.monospacedDigit ? 'tabular-nums' : undefined,
    opacity: read(swift.opacity),
    paddingTop: read(swift.paddingTop),
    paddingBottom: read(swift.paddingBottom),
    paddingLeft: read(swift.paddingLeading),
    paddingRight: read(swift.paddingTrailing),
    userSelect: swift.textSelection === 'enabled' ? 'text' : undefined,
  }
  if (typeof lines === 'number') Object.assign(out, { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' })
  if (frame) Object.assign(out, { width: length(frame.width), height: length(frame.height), flexShrink: 0 })
  if (flexible) {
    const { minWidth, maxWidth, minHeight, idealHeight } = flexible
    Object.assign(out, { minWidth: length(minWidth), minHeight: length(minHeight), height: length(idealHeight) })
    if (maxWidth === Infinity) Object.assign(out, { flexGrow: 1, flexShrink: 1, flexBasis: 0, justifyContent: ALIGN[String(flexible.alignment)] ?? 'center' })
  }
  for (const key of Object.keys(out) as (keyof CSSProperties)[]) if (out[key] === undefined) delete out[key]
  return out
}

const view = (value: unknown) => value as CSSProperties | undefined
const isOff = (swift: SwiftStyle | undefined) => swift?.disabled === true

// a list gives each control directly inside it a row of its own
const InList = createContext(false)

function ListRow({ swiftStyle, onPress, testID, children }: { swiftStyle?: SwiftStyle; onPress?: () => void; testID?: string; children: ReactNode }) {
  const bare = swiftStyle?.listRowSeparator?.visibility === 'hidden'
  return (
    <InList.Provider value={false}>
      {onPress ? (
        <button {...pressRow} type="button" data-testid={testID} disabled={isOff(swiftStyle)} onClick={onPress}>{children}</button>
      ) : <div {...(bare ? bareRow : listRow)} data-testid={testID}>{children}</div>}
    </InList.Provider>
  )
}

function asRow<P extends { swiftStyle?: SwiftStyle }>(Control: ComponentType<P>) {
  return function RowControl(props: P) {
    return useContext(InList) ? <ListRow swiftStyle={props.swiftStyle}><Control {...props} /></ListRow> : <Control {...props} />
  }
}

function Text({ text, swiftStyle, style: placed, testID }: Props<'Text'>) {
  return <span {...textBase} data-testid={testID} style={{ ...css(swiftStyle), ...view(placed) }}>{text}</span>
}

// compose takes a plain css color, and the shared colors are light-dark() pairs
function composeColor(value: CSSProperties['color'], dark: boolean): string {
  const css = String(value ?? systemColor.label)
  return css.startsWith('light-dark(') ? css.slice(11, -1).split(/,\s*/)[dark ? 1 : 0] : css
}

function Image({ systemName, uri, swiftStyle, style: placed, testID }: Props<'Image'>) {
  const { fontSize, fontWeight: _weight, lineHeight: _line, color: ink, ...box } = css(swiftStyle)
  if (uri) return <img alt="" src={uri} data-testid={testID} style={{ ...box, ...view(placed) }} />
  const size = Number(fontSize ?? 17) + 3
  const { name, filled } = materialSymbol(systemName ?? '')
  const dark = useShadowScheme() === 'dark'
  const turn = swiftStyle?.rotationEffect?.angle
  const angle = typeof turn === 'object' && 'degrees' in turn ? turn.degrees : 0
  return (
    <span {...symbolBox} data-testid={testID} aria-hidden style={{ width: size, height: size, ...box, ...view(placed), ...(angle ? { transform: `rotate(${angle}deg)` } : null) }}>
      <Android.Icon name={name} size={size} filled={filled} style={{ width: size, height: size }} composeStyle={{ foregroundColor: composeColor(ink, dark) }} />
    </span>
  )
}

function Label({ label, systemImage, swiftStyle, testID }: Props<'Label'>) {
  return (
    <span {...labelRow} data-testid={testID}>
      {systemImage ? <Image systemName={systemImage} swiftStyle={{ fontSize: 17, foregroundStyle: systemColor.systemBlue }} /> : null}
      <Text text={label} swiftStyle={swiftStyle} />
    </span>
  )
}

function HStack({ alignment = 'center', spacing = 8, swiftStyle, style: placed, testID, children }: Props<'HStack'>) {
  return <div {...stackRow} data-testid={testID} style={{ gap: spacing, alignItems: ALIGN[alignment] ?? 'center', ...css(swiftStyle), ...view(placed) }}>{children}</div>
}

function VStack({ alignment = 'center', spacing = 8, swiftStyle, style: placed, testID, children }: Props<'VStack'>) {
  // the stack that is a pushed page fills it, so a list inside has a size
  const paged = useContext(InPage)
  return <div {...(paged ? pageFill : stackColumn)} data-testid={testID} style={{ gap: spacing, alignItems: paged || alignment === 'leading' ? 'stretch' : (ALIGN[alignment] ?? 'center'), ...css(swiftStyle), ...view(placed) }}>{children}</div>
}

const Spacer = ({ minLength = 8, swiftStyle }: Props<'Spacer'>) => <div {...fill} style={{ minWidth: minLength, ...css(swiftStyle) }} />
const Divider = () => <div {...divider} />

function buttonLook(swift: SwiftStyle | undefined, listed: boolean) {
  const kind = String(swift?.buttonStyle ?? '')
  if (kind === 'borderedProminent') return prominentButton
  if (kind === 'bordered') return tonalButton
  return listed || kind === 'plain' || kind === 'borderless' ? plainButton : textButton
}

function Button({ label, systemImage, buttonRole, onPress, swiftStyle, style: placed, testID, accessibilityLabel, children }: Props<'Button'>) {
  const listed = useContext(InList)
  const toolbar = useContext(InToolbar)
  const kind = String(swiftStyle?.buttonStyle ?? '')
  const prominent = kind === 'borderedProminent'
  const ink = prominent ? '#ffffff' : (color(swiftStyle?.foregroundStyle ?? swiftStyle?.foregroundColor ?? swiftStyle?.tint) ?? (buttonRole === 'destructive' ? systemColor.systemRed : systemColor.systemBlue))
  const large = swiftStyle?.controlSize === 'large'
  const face = children ?? (
    <>
      {systemImage ? <Image systemName={systemImage} swiftStyle={{ fontSize: swiftStyle?.fontSize ?? (toolbar ? 21 : 17), foregroundStyle: ink }} /> : null}
      {label && !(toolbar && systemImage) ? <span {...textBase} style={{ color: ink, fontSize: read(swiftStyle?.fontSize) ?? 16, fontWeight: large || prominent ? 600 : 500 }}>{label}</span> : null}
    </>
  )
  const { color: _ink, fontSize: _size, fontWeight: _weight, lineHeight: _line, ...box } = css(swiftStyle)
  if (listed && (!kind || kind === 'plain')) {
    return <ListRow swiftStyle={swiftStyle} testID={testID} onPress={onPress}><div {...labelRow}>{face}</div></ListRow>
  }
  const button = (
    <button
      {...buttonLook(swiftStyle, listed)}
      type="button"
      data-testid={testID}
      aria-label={accessibilityLabel ?? label}
      disabled={isOff(swiftStyle)}
      onClick={onPress}
      style={{
        ...box,
        ...(large ? { minHeight: 52 } : null),
        ...(swiftStyle?.buttonBorderShape === 'circle' ? { width: 40, minHeight: 40, padding: 0 } : null),
        ...(prominent ? { backgroundColor: color(swiftStyle?.tint) ?? systemColor.systemBlue } : null),
        ...(toolbar ? { width: 48, minHeight: 48, padding: 0 } : null),
        ...view(placed),
      }}
    >
      {face}
    </button>
  )
  return listed ? <ListRow swiftStyle={swiftStyle}>{button}</ListRow> : button
}

function LabeledContent({ label, value, systemImage, swiftStyle, testID, children }: Props<'LabeledContent'>) {
  return (
    <div {...settingRow} data-testid={testID}>
      <Label label={label} systemImage={systemImage} />
      {children ?? <span {...settingValue} style={css(swiftStyle)}>{value}</span>}
    </div>
  )
}

// a list scrolls on the grouped ground, or sits clear on what holds it
const ListKind = createContext<'plain' | 'insetGrouped'>('plain')

function List({ listStyle = 'insetGrouped', swiftStyle, style: placed, testID, children }: Props<'List'>) {
  const plain = listStyle === 'plain'
  const margin = swiftStyle?.contentMarginsWithEdgesAndLengthAndPlacement
  const space = typeof margin?.length === 'number' ? margin.length : 0
  const clear = plain || swiftStyle?.scrollContentBackground === 'hidden'
  const { bottom } = useSafeAreaInsets()
  const top = usePageTop()
  return (
    <ListKind.Provider value={plain ? 'plain' : 'insetGrouped'}>
      <div {...scrollY} data-testid={testID} style={{ backgroundColor: clear ? undefined : systemColor.systemGroupedBackground, ...view(placed) }}>
        <div {...column} style={{ gap: plain ? 12 : 20, paddingTop: top + (margin?.edges === 'top' ? space : 0) + 8, paddingBottom: bottom + (margin?.edges === 'bottom' ? space : 0) + 24 }}>
          <InList.Provider value={true}>{children}</InList.Provider>
        </div>
      </div>
    </ListKind.Provider>
  )
}

function Section({ title, footer, children }: Props<'Section'>) {
  const grouped = useContext(ListKind) === 'insetGrouped'
  // a row that clears its own background sits on the list's ground
  const clear = Children.toArray(children).every((child) => isValidElement(child) && child.type === ViewSlot)
  return (
    <section {...column} style={{ paddingInline: grouped ? 16 : 20 }}>
      {title ? <span {...sectionTitle}>{title}</span> : null}
      <div {...(grouped && !clear ? sectionCard : column)}>{children}</div>
      {footer ? <span {...sectionFooter}>{footer}</span> : null}
    </section>
  )
}

function DisclosureGroup({ label, isExpanded, onIsExpandedChange, children }: Props<'DisclosureGroup'>) {
  return (
    <>
      <Button style={{ minHeight: 44 }} onPress={() => onIsExpandedChange(!isExpanded)}>
        <div {...settingRow}>
          <Text text={label} />
          <Image systemName={isExpanded ? 'chevron.down' : 'chevron.right'} swiftStyle={{ fontSize: 14, foregroundColor: 'secondary' }} />
        </div>
      </Button>
      {isExpanded ? children : null}
    </>
  )
}

type MenuItems = Props<'Menu'>['items']

// One's Android menu reads the same action model the app's other menus build
function menuActions(items: MenuItems, on: Pick<Props<'Menu'>, 'onAction' | 'onValueChange' | 'onPickerChange'>): MenuAction[] {
  return items.flatMap((item): MenuAction[] => {
    if (item.type === 'divider') return [{ kind: 'separator', id: item.id }]
    if (item.hidden) return []
    switch (item.type) {
      case 'action':
        return [{ id: item.id, title: item.title, subtitle: item.help, disabled: item.disabled, destructive: item.role === 'destructive', onSelect: () => on.onAction(item.id) }]
      case 'toggle': {
        const checked = item.values.every(Boolean)
        return [{ id: item.id, title: item.title, subtitle: item.help, disabled: item.disabled, checked, onSelect: () => on.onValueChange?.(item.id, !checked, 0) }]
      }
      case 'picker':
        return [{
          kind: 'submenu', id: item.id, title: item.title, subtitle: item.help, disabled: item.disabled,
          items: item.children.map((child) => ({ id: child.id, title: child.title, disabled: child.disabled, checked: child.id === item.selection, onSelect: () => on.onPickerChange?.(item.id, child.id) })),
        }]
      case 'submenu':
        return [{ kind: 'submenu', id: item.id, title: item.title, subtitle: item.help, disabled: item.disabled, items: menuActions(item.children, on) }]
      default:
        return [{ kind: 'section', id: item.id, title: item.title, items: menuActions(item.children, on) }]
    }
  })
}

function Menu({ items, onAction, onValueChange, onPickerChange, primaryAction, accessibilityLabel, disabled, style: placed, testID, children }: Props<'Menu'>) {
  const popup = renderMenuActions(menuActions(items, { onAction, onValueChange, onPickerChange }))
    if (primaryAction) {
    return (
      <UI.ContextMenu.Root>
        <UI.ContextMenu.Trigger><div {...menuTrigger} style={view(placed)} role="button" aria-label={accessibilityLabel} data-testid={testID} onClick={primaryAction}>{children}</div></UI.ContextMenu.Trigger>
        <UI.ContextMenu.Popup className="tm-menu">{popup}</UI.ContextMenu.Popup>
      </UI.ContextMenu.Root>
    )
  }
  return (
    <UI.Menu.Root>
      <UI.Menu.Trigger aria-label={accessibilityLabel} data-testid={testID} disabled={disabled} render={<div {...menuTrigger} style={view(placed)} />}>{children}</UI.Menu.Trigger>
      <UI.Menu.Popup className="tm-menu">{popup}</UI.Menu.Popup>
    </UI.Menu.Root>
  )
}

function Picker({ label, selection, onSelectionChange, swiftStyle, style: placed, testID, children }: Props<'Picker'>) {
  const options = Children.toArray(children).flatMap((child) => {
    if (!isValidElement<ComponentProps<typeof Text>>(child)) return []
    return [{ value: String(child.props.swiftStyle?.tag), label: child.props.text ?? '' }]
  })
  const current = options.find((option) => option.value === selection)
  if (swiftStyle?.pickerStyle === 'segmented') {
    return (
      <Android.SingleChoiceSegmentedButtonRow accessibilityLabel={label} style={SEGMENTS}>
        {options.map((option) => (
          <Android.SegmentedButton key={option.value} selected={option.value === selection} enabled={!isOff(swiftStyle)} onClick={() => onSelectionChange(option.value)}>
            <Android.Text text={option.label} />
          </Android.SegmentedButton>
        ))}
      </Android.SingleChoiceSegmentedButtonRow>
    )
  }
  const menu = (
    <UI.Menu.Root>
      <UI.Menu.Trigger {...menuTrigger} aria-label={`${label ?? ''} ${current?.label ?? ''}`} data-testid={testID} disabled={isOff(swiftStyle)}>
        <span {...settingValue}>{current?.label}</span>
        <Image systemName="chevron.up.chevron.down" swiftStyle={{ fontSize: 13, foregroundColor: 'secondary' }} />
      </UI.Menu.Trigger>
      <UI.Menu.Popup className="tm-menu">
        {renderMenuActions(options.map((option) => ({ id: option.value, title: option.label, checked: option.value === selection, onSelect: () => onSelectionChange(option.value) })))}
      </UI.Menu.Popup>
    </UI.Menu.Root>
  )
  if (swiftStyle?.labelsHidden) return <div style={view(placed)}>{menu}</div>
  return <div {...settingRow} style={view(placed)}>{label ? <Text text={label} /> : null}{menu}</div>
}

function Toggle({ label, systemImage, isOn, onIsOnChange, swiftStyle, testID }: Props<'Toggle'>) {
  return (
    <div {...settingRow} data-testid={testID}>
      <Label label={label} systemImage={systemImage} />
      <UI.Switch.Root aria-label={label} checked={read(isOn)} disabled={isOff(swiftStyle)} onCheckedChange={onIsOnChange} />
    </div>
  )
}

function Slider({ value, onValueChange, in: [min, max] = [0, 1], step, label, minimumValueLabel, maximumValueLabel, swiftStyle }: Props<'Slider'>) {
  return (
    <div {...stackRow} style={{ gap: 10, alignItems: 'center', ...css(swiftStyle) }}>
      {minimumValueLabel ? <span {...settingValue}>{minimumValueLabel}</span> : null}
      <UI.Slider.Root {...fill} aria-label={label} value={read(value)} min={min} max={max} step={step} onValueChange={(next) => onValueChange(Number(next))} />
      {maximumValueLabel ? <span {...settingValue}>{maximumValueLabel}</span> : null}
    </div>
  )
}

function Stepper({ value, onValueChange, in: [min, max] = [-Infinity, Infinity], step = 1, label, swiftStyle }: Props<'Stepper'>) {
  const now = read(value)
  const move = (by: number) => () => onValueChange(Math.min(max, Math.max(min, now + by)))
  return (
    <div {...settingRow}>
      {label && !swiftStyle?.labelsHidden ? <Text text={label} /> : null}
      <div {...stackRow} style={{ gap: 6 }}>
        <Button accessibilityLabel={`Decrease ${label ?? ''}`} systemImage="minus" swiftStyle={{ ...ROUND, disabled: now <= min }} onPress={move(-step)} />
        <Button accessibilityLabel={`Increase ${label ?? ''}`} systemImage="plus" swiftStyle={{ ...ROUND, disabled: now >= max }} onPress={move(step)} />
      </div>
    </div>
  )
}

type FieldProps = Omit<Props<'TextField'>, 'text'> & { text: Props<'TextField'>['text']; type?: 'password' }

function TextField({ text, onTextChange, onSubmit, prompt, label, axis, focused, onFocusChange, swiftStyle, testID, type }: FieldProps) {
  const range = swiftStyle?.lineLimitWithClosedRange?.limit
  const node = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => {
    if (focused === undefined) return
    if (focused) node.current?.focus()
    else node.current?.blur()
  }, [focused])
  const shared = {
    ...field,
    ref: node,
    value: read(text),
    placeholder: prompt ?? label,
    'aria-label': label ?? prompt,
    'data-testid': testID,
    autoCapitalize: swiftStyle?.textInputAutocapitalization === 'never' ? 'none' : undefined,
    autoCorrect: swiftStyle?.autocorrectionDisabled ? 'off' : undefined,
    onFocus: () => onFocusChange?.(true),
    onBlur: () => onFocusChange?.(false),
  }
  return axis === 'vertical' ? (
    <textarea {...shared} rows={range?.lower ?? 1} style={{ maxHeight: (range?.upper ?? 8) * 22 + 8 }} onChange={(event) => onTextChange(event.target.value)} />
  ) : (
    <input {...shared} type={type} onChange={(event) => onTextChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') onSubmit?.() }} />
  )
}

function ProgressView({ label, value, total = 1, style: placed, testID }: Props<'ProgressView'>) {
  if (value !== undefined) return <Gauge label={label} value={value} in={[0, total]} />
  return <div {...labelRow} data-testid={testID} style={{ justifyContent: 'center', ...view(placed) }}><UI.Spinner />{label ? <Text text={label} /> : null}</div>
}

const Gauge = ({ label, value = 0, in: [min, max] = [0, 1] }: Props<'Gauge'>) => (
  <UI.Progress.Root {...stackRow} aria-label={label} value={value} min={min} max={max}>
    <UI.Progress.Track {...gaugeTrack}><UI.Progress.Indicator {...gaugeFill} /></UI.Progress.Track>
  </UI.Progress.Root>
)

function ContentUnavailableView({ title, systemImage, description, actions, onAction, style: placed, testID }: Props<'ContentUnavailableView'>) {
  return (
    <div {...unavailable} data-testid={testID} style={view(placed)}>
      {systemImage ? <Image systemName={systemImage} swiftStyle={{ fontSize: 40, foregroundColor: 'secondary' }} /> : null}
      <Text text={title} swiftStyle={{ font: 'title3', fontWeight: 'semibold' }} />
      {description ? <span {...unavailableNote}>{description}</span> : null}
      {actions.map((action) => <Button key={action.id} label={action.label} swiftStyle={{ buttonStyle: 'bordered' }} onPress={() => onAction?.(action.id)} />)}
    </div>
  )
}

// a row's drag actions, read off its buttons
const SwipeActionsActions = (_props: ComponentProps<typeof SwiftUI.SwipeActions.Actions>) => null

function SwipeActionsRoot({ children }: Props<'SwipeActions'>) {
  const rows: ReactNode[] = []
  const edges: ReactElement[] = []
  for (const child of Children.toArray(children)) {
    if (!isValidElement<ComponentProps<typeof SwipeActionsActions>>(child) || child.type !== SwipeActionsActions) {
      rows.push(child)
      continue
    }
    const { edge = 'trailing', allowsFullSwipe, children: buttons } = child.props
    edges.push(
      <UI.Swipeable.Actions key={edge} edge={edge} fullSwipe={allowsFullSwipe}>
        {Children.toArray(buttons).map((button, index) => isValidElement<Props<'Button'>>(button) ? (
          <UI.Swipeable.Action
            key={index}
            destructive={button.props.buttonRole === 'destructive'}
            color={color(button.props.swiftStyle?.tint)}
            onAction={() => button.props.onPress?.()}
          >
            {button.props.label ?? ''}
          </UI.Swipeable.Action>
        ) : null)}
      </UI.Swipeable.Actions>,
    )
  }
  return <UI.Swipeable.Root>{rows}{edges}</UI.Swipeable.Root>
}

const SwipeActions = Object.assign(SwipeActionsRoot, { Actions: SwipeActionsActions })

function snapPoint(detent: NonNullable<Props<'Sheet'>['presentationDetents']>[number]) {
  if (detent === 'medium') return 0.5
  if (detent === 'large') return 0.94
  return 'fraction' in detent ? detent.fraction : detent.height
}

function Sheet({ isPresented, selectedDetent, onSelectedDetentChange, interactiveDismissDisabled, presentationBackgroundInteraction, onIsPresentedChange, onDismiss, presentationDetents, presentationDragIndicator, presentationContentInteraction, presentationBackground, children }: Props<'Sheet'>) {
  if (selectedDetent && presentationDetents) {
    if (!isPresented) return null
    return (
      <DetentSheet
        detents={presentationDetents as readonly Detent[]}
        selected={selectedDetent as Detent}
        onSelect={(next) => onSelectedDetentChange?.(next as typeof selectedDetent)}
        onDismiss={interactiveDismissDisabled ? undefined : () => onIsPresentedChange(false)}
        background={presentationBackground ? String(presentationBackground) : undefined}
        clearBehind={!!presentationBackgroundInteraction}
      >
        <InList.Provider value={false}>{children}</InList.Provider>
      </DetentSheet>
    )
  }
  return (
    <UI.Sheet.Root
      open={isPresented}
      onOpenChange={(next: boolean) => onIsPresentedChange(next)}
      onOpenChangeComplete={(next: boolean) => { if (!next) onDismiss?.() }}
      snapPoints={presentationDetents?.map(snapPoint)}
      defaultSnapPoint={presentationDetents?.[0] && snapPoint(presentationDetents[0])}
    >
      <UI.Sheet.Viewport nativeSheet={{ presentationDragIndicator, presentationContentInteraction }}>
        <UI.Sheet.Backdrop />
        <UI.Sheet.Popup {...sheetPage} style={presentationBackground ? { backgroundColor: String(presentationBackground) } : undefined}>
          <InList.Provider value={false}>{children}</InList.Provider>
        </UI.Sheet.Popup>
      </UI.Sheet.Viewport>
    </UI.Sheet.Root>
  )
}

const Slot = ({ width, height, children }: Props<'Slot'>) => {
  const paged = useContext(InPage)
  return <InPage.Provider value={false}><div {...(paged ? pageFill : column)} style={paged ? undefined : { width, height }}>{children}</div></InPage.Provider>
}

const InPage = createContext(false)
const InToolbar = createContext(false)
const BarTitle = createContext('')

// a stack's bar: its title between the leading and trailing toolbar items
function NavigationStack({ swiftStyle, style: placed, children }: Props<'NavigationStack'>) {
  const title = swiftStyle?.navigationTitleWithText
  const barHidden = swiftStyle?.toolbarVisibility?.visibility === 'hidden'
  const hasToolbar = Children.toArray(children).some((child) => isValidElement(child) && child.type === Toolbar)
  return (
    <div {...stackPage} style={view(placed)}>
      <BarTitle.Provider value={typeof title === 'string' ? title : ''}>
        {title && !hasToolbar && !barHidden ? <Bar title={String(title)} /> : null}
        {children}
      </BarTitle.Provider>
    </div>
  )
}

function Bar({ title, leading, principal, trailing }: { title?: string; leading?: ReactNode; principal?: ReactNode; trailing?: ReactNode }) {
  return (
    <div {...bar}>
      <InToolbar.Provider value={true}>
        <div {...barSide}>{leading}</div>
        <div {...barTitle}>{principal ?? <span {...singleLine}>{title}</span>}</div>
        <div {...barSide}>{trailing}</div>
      </InToolbar.Provider>
    </div>
  )
}

const LEADING = new Set(['cancellationAction', 'topBarLeading', 'navigation'])
type ToolbarChild = { placement?: string; children: ReactNode }

const flat = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && (child.type === Fragment || child.type === ToolbarContent) ? flat(child.props.children) : [child])

function ToolbarRoot({ children }: Props<'Toolbar'>) {
  const title = useContext(BarTitle)
  const items = flat(children).filter((child): child is ReactElement<ToolbarChild> => isValidElement(child))
  const leading = items.filter((item) => LEADING.has(item.props.placement ?? ''))
  const principal = items.find((item) => item.props.placement === 'principal')
  const trailing = items.filter((item) => item !== principal && !leading.includes(item))
  return <Bar title={title} leading={leading} principal={principal} trailing={trailing} />
}

const ToolbarContent = ({ children }: { children: ReactNode }) => <>{children}</>
const Toolbar = Object.assign(ToolbarRoot, { Content: ToolbarContent })
const ToolbarItem = ({ children }: ToolbarChild) => <>{children}</>

const ViewSlotContent = ({ children }: { children: ReactNode }) => <>{children}</>

function ViewSlotRoot({ children, ...slot }: Props<'ViewSlot'>) {
  const parts = Children.toArray(children)
  const content = parts.filter((child) => isValidElement(child) && child.type === ViewSlotContent)
  const host = parts.filter((child) => !content.includes(child))
  // the stack's page: it covers the stack, under a bar that leads back
  if (slot.name === 'navigationDestination' && 'isPresented' in slot.options) {
    const { value, onChange } = slot.options.isPresented as { value: boolean; onChange: (open: boolean) => void }
    return value ? <PushedPage onBack={() => onChange(false)}>{content}</PushedPage> : null
  }
  if (slot.name === 'containerBackground') return null
  return <>{host}</>
}

const ViewSlot = Object.assign(ViewSlotRoot, { Content: ViewSlotContent })

function PushedPage({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const page = Children.toArray(children)[0]
  const inner = isValidElement<{ children: ReactElement<{ swiftStyle?: SwiftStyle }> }>(page) ? page.props.children : undefined
  const title = inner?.props?.swiftStyle?.navigationTitleWithText
  return (
    <div {...pushedPage}>
      <Bar title={typeof title === 'string' ? title : ''} leading={<Button accessibilityLabel="Back" systemImage="arrow.left" swiftStyle={{ foregroundColor: 'primary' }} onPress={onBack} />} />
      <InPage.Provider value={true}><div {...pageFill}>{children}</div></InPage.Provider>
    </div>
  )
}

// a wide window shows the list beside the chat; a phone keeps to the list
const SplitSidebar = ({ children }: { children?: ReactNode }) => <div {...splitSide}>{children}</div>
const SplitDetail = ({ children }: { children?: ReactNode }) => <div {...splitDetail}>{children}</div>
const NavigationSplitView = Object.assign(
  ({ style: placed, columnVisibility, children }: Props<'NavigationSplitView'>) => {
    const listHidden = columnVisibility === 'detailOnly'
    return <div {...split} style={view(placed)}>{Children.toArray(children).filter((child) => !(listHidden && isValidElement(child) && child.type === SplitSidebar))}</div>
  },
  { Sidebar: SplitSidebar, Detail: SplitDetail },
)

const Page = ({ testID, children }: Props<'Page'>) => <div {...pagerPage} data-testid={testID}>{children}</div>

function Pager({ selection, onSelectionChange, style: placed, testID, children }: Props<'Pager'>) {
  const pages = Children.toArray(children).filter((child): child is ReactElement<Props<'Page'>> => isValidElement(child))
  const index = Math.max(0, pages.findIndex((page) => page.props.id === selection))
  const pager = useRef<UI.PagerRef>(null)
  const [initial] = useState(index)
  const shown = useRef(index)
  useEffect(() => {
    if (shown.current === index) return
    shown.current = index
    pager.current?.setPage(index)
  }, [index])
  return (
    <div {...pageFill} data-testid={testID} style={view(placed)}>
      <UI.Pager
        ref={pager}
        initialPage={initial}
        style={{ flex: 1 }}
        onPageSelected={({ nativeEvent: { position } }) => {
          shown.current = position
          const page = pages[position]
          if (page && page.props.id !== selection) onSelectionChange(page.props.id)
        }}
      >
        {pages}
      </UI.Pager>
    </div>
  )
}

function RoundedRectangle({ cornerRadius, fill: paint, swiftStyle }: Props<'RoundedRectangle'>) {
  return <div style={{ borderRadius: cornerRadius, backgroundColor: color(paint), flexShrink: 0, ...css(swiftStyle) }} />
}

const GlassEffectContainer = ({ children }: { children: ReactNode }) => <>{children}</>
const GlassEffect = ({ tint, cornerRadius = 999, swiftStyle, style: placed, children }: Props<'GlassEffect'>) => (
  <div {...glass} style={{ borderRadius: cornerRadius, ...css(swiftStyle), ...view(placed), ...(tint ? { backgroundColor: color(tint) } : null) }}>{children}</div>
)

function MeasuredCanvas({ children, swiftStyle, style: placed, accessibilityLabel }: { children: ComponentProps<typeof Canvas>['draw']; swiftStyle?: SwiftStyle; style?: unknown; accessibilityLabel?: string }) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const measure = useSize((width, height) => setSize({ width, height }))
  return (
    <div {...stackColumn} ref={measure} aria-label={accessibilityLabel} style={{ ...css(swiftStyle), ...view(placed) }}>
      <Canvas {...size} draw={children} />
    </div>
  )
}

function ScrollView({ axes, swiftStyle, children }: Props<'ScrollView'>) {
  return <div {...(axes === 'horizontal' ? scrollRow : scrollY)} style={css(swiftStyle)}>{children}</div>
}

// android has no preview of its own, so the file opens in the app that reads it
function QuickLook({ isPresented, items, onIsPresentedChange }: Props<'QuickLook'>) {
  const url = isPresented ? items?.[0]?.url : undefined
  const done = useRef(onIsPresentedChange)
  done.current = onIsPresentedChange
  useEffect(() => {
    if (!url) return
    Android.openFile(url)
      .catch((error: unknown) => showToast('Couldn’t open the file', { type: 'error', description: error instanceof Error ? error.message : undefined }))
      .finally(() => done.current(false))
  }, [url])
  return null
}

const VideoPlayer = ({ uri, style: placed }: { uri?: string; style?: unknown }) => <video src={uri} playsInline style={view(placed)} />

export const iOS = Object.freeze({
  Button,
  Canvas: MeasuredCanvas,
  ContentUnavailableView,
  DisclosureGroup,
  Divider,
  EmptyView: () => null,
  Gauge: asRow(Gauge),
  GlassEffect,
  GlassEffectContainer,
  HStack: asRow(HStack),
  Image: asRow(Image),
  Label: asRow(Label),
  LabeledContent: asRow(LabeledContent),
  List,
  Menu,
  NavigationSplitView,
  NavigationStack,
  Page,
  Pager,
  Path,
  Picker: asRow(Picker),
  ProgressView: asRow(ProgressView),
  QuickLook,
  RoundedRectangle,
  ScrollView,
  Section,
  SecureField: asRow((props: Props<'SecureField'>) => <TextField {...props} type="password" />),
  Shading,
  Sheet,
  Slider: asRow(Slider),
  Slot,
  Spacer,
  Stepper: asRow(Stepper),
  SwipeActions,
  Text: asRow(Text),
  TextField: asRow(TextField),
  Toggle: asRow(Toggle),
  Toolbar,
  ToolbarItem,
  ToolbarItemGroup: ToolbarItem,
  VideoPlayer,
  ViewSlot,
  VStack: asRow(VStack),
})

const ROUND = { buttonStyle: 'bordered', buttonBorderShape: 'circle' } as const
const SEGMENTS = { alignSelf: 'stretch', width: '100%' } as const
const textBase = style({ fontFamily: 'var(--f-family)', fontSize: 16, lineHeight: '22px', color: systemColor.label, whiteSpace: 'pre-wrap', textAlign: 'start', minWidth: 0 })
const symbolBox = style(row, { alignItems: 'center', justifyContent: 'center' })
const labelRow = style(row, { alignItems: 'center', gap: 12, flexShrink: 1, flexGrow: 1 })
const stackRow = style(row, { flexShrink: 1, minWidth: 0 })
const stackColumn = style(column, { flexShrink: 1, minWidth: 0 })
const scrollRow = style(row, { overflowX: 'auto', scrollbarWidth: 'none', flexShrink: 0 })
const divider = style({ alignSelf: 'stretch', width: 0.5, backgroundColor: systemColor.separator })
const listRow = style(column, { minHeight: 48, justifyContent: 'center', paddingBlock: 8, borderBottom: `0.5px solid ${systemColor.separator}`, marginBottom: -0.5, paddingInline: 'var(--phone-row-inset, 0px)' })
const bareRow = style(listRow, { minHeight: 32, paddingBlock: 4, borderBottomWidth: 0 })
const pressRow = style(listRow, {
  width: '100%', borderTopWidth: 0, borderLeftWidth: 0, borderRightWidth: 0, textAlign: 'start',
  backgroundColor: { default: 'transparent', active: systemColor.quaternarySystemFill }, opacity: { default: 1, disabled: 0.45 },
})
const settingRow = style(row, { alignItems: 'center', justifyContent: 'space-between', gap: 12, minWidth: 0, flexGrow: 1 })
const settingValue = style(textBase, { color: systemColor.secondaryLabel, flexShrink: 1, textAlign: 'end' })
const sectionTitle = style(textBase, { fontSize: 14, lineHeight: '20px', fontWeight: '600', color: systemColor.secondaryLabel, paddingBottom: 6 })
const sectionFooter = style(textBase, { fontSize: 13, lineHeight: '18px', color: systemColor.secondaryLabel, paddingTop: 6 })
const sectionCard = style(column, { overflow: 'hidden', borderRadius: 24, backgroundColor: systemColor.secondarySystemGroupedBackground, '--phone-row-inset': '16px' })
const button = style(row, { alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 0, borderRadius: 999, minHeight: 40, paddingInline: 16, userSelect: 'none', opacity: { default: 1, active: 0.6, disabled: 0.4 } })
const prominentButton = style(button)
const tonalButton = style(button, { backgroundColor: systemColor.secondarySystemFill })
const textButton = style(button, { backgroundColor: 'transparent', paddingInline: 0 })
const plainButton = style(button, { backgroundColor: 'transparent', minHeight: 0, paddingInline: 0 })
const menuTrigger = style(row, { alignItems: 'center', justifyContent: 'center', gap: 4 })
const field = style({ width: '100%', borderWidth: 0, padding: 0, backgroundColor: 'transparent', color: systemColor.label, fontFamily: 'var(--f-family)', fontSize: 16, lineHeight: '22px', outline: 'none' })
const gaugeTrack = style({ flexGrow: 1, height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: systemColor.tertiarySystemFill })
const gaugeFill = style({ height: 6, borderRadius: 3, backgroundColor: systemColor.systemGreen })
const unavailable = style(column, fill, { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 28 })
const unavailableNote = style(textBase, { color: systemColor.secondaryLabel, textAlign: 'center' })
const sheetPage = style(column, fill, { backgroundColor: systemColor.systemGroupedBackground })
const stackPage = style(column, fill, { position: 'relative', minHeight: 0 })
const pageFill = style(column, fill, { position: 'relative', minHeight: 0, overflow: 'hidden' })
const pushedPage = style(cover, column, { zIndex: 2, backgroundColor: systemColor.systemGroupedBackground })
const bar = style(row, { alignItems: 'center', height: 56, paddingInline: 4, gap: 4 })
const barSide = style(row, { alignItems: 'center', minWidth: 48 })
const barTitle = style(row, fill, { minWidth: 0, justifyContent: 'center', fontFamily: 'var(--f-family)', fontSize: 18, fontWeight: '600', color: systemColor.label })
const split = style(row, fill, { minHeight: 0 })
const splitSide = style(column, { position: 'relative', width: 380, borderRight: `0.5px solid ${systemColor.separator}` })
const splitDetail = style(column, fill, { position: 'relative', minWidth: 0 })
const pagerPage = style(column, { width: '100%', height: '100%' })
const glass = style(column, { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: systemColor.secondarySystemFill })
