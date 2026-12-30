import { X as XIcon } from '~/interface/icons/lucide'
import { style, systemColor, useSafeAreaInsets } from 'one'
import { iOS } from 'one/ios'
import * as UI from 'one/ui'
import type { ReactNode } from 'react'
import { Sheet } from '~/interface/Sheet'
import { column, fill, row, singleLine, smallButton, textSize } from '~/interface/layout'
import type { DialogAction, DialogProps } from '~/interface/tm/dialogTypes'
import { NativeFormSheet } from '~/interface/tm/NativeFormSheet.native'

export type { DialogAction, DialogProps } from '~/interface/tm/dialogTypes'

const sheetColumn = style(column, { position: 'relative' })
const sheetBody = style(column, {
  gap: 'var(--c-space-3)',
  paddingInline: 'var(--c-space-4)',
  paddingTop: 'var(--c-space-3)',
  paddingBottom: 'var(--c-space-5)',
})
const headerColumn = style(column, { gap: 'var(--c-space-1-5)' })
const headerRow = style(row, { alignItems: 'center', gap: 'var(--c-space-2-5)', minHeight: 28 })
const headerTitle = style(textSize[6], fill, singleLine, { minWidth: 0, color: 'var(--color12)', fontWeight: '600' })
const closeButton = style(row, {
  width: 30,
  height: 30,
  borderRadius: 'var(--c-radius-10)',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: { default: 'var(--color3)', active: 'var(--color4)' },
})
const headerSubtitle = style(textSize[3], { color: 'var(--color10)', fontWeight: '500', lineHeight: '20px' })
const footerRow = style(row, { alignItems: 'center', gap: 'var(--c-space-2)' })
const footerSpacer = style(fill)
const primaryButton = style(smallButton, {
  color: 'var(--color1)',
  backgroundColor: { default: 'var(--color12)', active: 'var(--color11)' },
})
const destructiveButton = style(smallButton, { color: 'white', backgroundColor: 'var(--red9)' })

const Swift = iOS

const TITLE_MENU_HEIGHT = 36
const titleLabel = style(row, { width: '100%', height: TITLE_MENU_HEIGHT, alignItems: 'center', justifyContent: 'center', gap: 5 })

// a dialog that opts into nativeSheet presents as a real sheet whose body is itself
// native (a SwiftUI Form). every other dialog keeps the shared sheet.
export function Dialog(props: DialogProps) {
  const { nativeSheet, primary } = props
  if (!nativeSheet || !primary) return <SheetDialog {...props} />
  const { open, onOpenChange, onClosed, children, closeLabel, title } = props
  const { titleMenu, action } = nativeSheet
  const confirm = { label: primary.label, disabled: !!primary.disabled, onPress: primary.onPress }
  return (
    <NativeFormSheet
      open={open}
      onOpenChange={onOpenChange}
      onDismiss={onClosed}
      title={title}
      closeLabel={closeLabel}
      confirm={confirm}
      action={action}
      principal={
        titleMenu ? (
          <Swift.Slot width={action ? 192 : 240} height={TITLE_MENU_HEIGHT}>
            <Swift.Menu
              accessibilityLabel={title}
              items={titleMenu.options.map((option) => ({
                type: 'action',
                id: option.value,
                title: option.label,
                systemImage: option.value === titleMenu.selection ? 'checkmark' : undefined,
              }))}
              onAction={titleMenu.onSelect}
              style={{ width: '100%', height: TITLE_MENU_HEIGHT }}
            >
              <div {...titleLabel}>
                <Swift.Text
                  text={title}
                  style={{ minWidth: 0, flexShrink: 1 }}
                  swiftStyle={{
                    fontSize: 17,
                    fontWeight: 'semibold',
                    lineLimitWithOptionalInt: 1,
                    truncationMode: 'tail',
                    foregroundStyle: systemColor.label,
                  }}
                />
                <Swift.Image systemName="chevron.down.circle.fill" style={{ width: 18, height: 18, flexShrink: 0 }} />
              </div>
            </Swift.Menu>
          </Swift.Slot>
        ) : undefined
      }
    >
      {children}
    </NativeFormSheet>
  )
}

function SheetDialog({ open, onOpenChange, onClosed, title, subtitle, icon, children, primary, secondary, leading, closeLabel = 'Close' }: DialogProps) {
  const insets = useSafeAreaInsets()
  return (
    <Sheet open={open} onOpenChange={onOpenChange} onClosed={onClosed} contentPadding={false} showsVerticalScrollIndicator={false}>
      <div {...sheetColumn}>
        <div {...sheetBody} style={{ paddingBottom: (insets.bottom || 12) + 8 }}>
          <div {...headerColumn}>
            <div {...headerRow}>
              {icon}
              <span {...headerTitle}>{title}</span>
              <UI.Button {...closeButton} aria-label={closeLabel} onClick={() => onOpenChange(false)}>
                <XIcon size={16} color="color10" />
              </UI.Button>
            </div>
            {subtitle ? <span {...headerSubtitle}>{subtitle}</span> : null}
          </div>
          {children}
          {primary || secondary || leading ? (
            <div {...footerRow}>
              {leading ? <SheetButton action={leading} /> : null}
              <div {...footerSpacer} />
              {secondary ? <SheetButton action={secondary} /> : null}
              {primary ? <SheetButton action={primary} primary /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </Sheet>
  )
}

// a dialog surface that draws its own content (Dialog.tsx) is the plain sheet on a phone
export function DialogSurface({ open, onOpenChange, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return <Sheet open={open} onOpenChange={onOpenChange}>{children}</Sheet>
}

function SheetButton({ action, primary }: { action: DialogAction; primary?: boolean }) {
  return (
    <UI.Button
      {...(action.destructive ? destructiveButton : primary ? primaryButton : smallButton)}
      disabled={action.disabled}
      onClick={action.onPress}
    >
      {action.label}
    </UI.Button>
  )
}
