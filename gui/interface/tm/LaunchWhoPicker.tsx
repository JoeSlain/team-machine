import { FLASH_FILL } from './flashFill'
import { style } from 'one'
import type { ReactNode } from 'react'
import { ChevronDown } from '~/interface/icons/lucide'
import { parseWhoChoice, type ChooseLaunch, type LaunchField } from '~/features/launch/launchFields'
import { row } from '~/interface/layout'
import { effortDisplayLabel } from '~/features/tm/effort'
import { modelFullLabel } from '~/features/tm/spawnModel'
import { ComposerRecipePopUps } from './ComposerRecipePopUps'
import { IS_MACOS } from '~/features/tm/platform'
import { harnessBrand } from './modelLogoData'
import { HarnessLogo } from './modelLogos'
import { ModelChipLabel } from './ComposerModelChip'
import { RecipeMenu, type RecipeMenuOption } from './RecipeMenu'
import { SessionSpeedMark } from './SessionSpeedMark'

const macRow = style(row, { minHeight: 38, paddingInline: 12, paddingBlock: 6, alignItems: 'center' })

// the new chat's model row: the composer's model picker, offering every
// provider's models at once. the chip is the composer's own model chip; the Mac's
// form row uses native pop-ups.
export function LaunchWhoPicker({ who, effort: effortField, speed: speedField, approval: approvalField, onChoose, chip = false, flash = false }: {
  who?: LaunchField
  effort?: LaunchField
  speed?: LaunchField
  approval?: LaunchField
  onChoose: ChooseLaunch
  // drawn as the composer's model chip rather than a form row
  chip?: boolean
  // the chip lit for a moment, when speech set it
  flash?: boolean
}) {
  const byProvider = new Map<string, { label: string; options: RecipeMenuOption[] }>()
  for (const option of who?.options ?? []) {
    const choice = parseWhoChoice(option.id)
    // the form has its own Group control; the chip is the composer's only one
    if ('group' in choice && !chip) continue
    const [key, label] = 'group' in choice ? ['', 'Group'] : [choice.provider, option.detail ?? choice.provider]
    const group = byProvider.get(key) ?? { label, options: [] }
    group.options.push({ id: option.id, label: option.label, disabled: option.disabled })
    byProvider.set(key, group)
  }
  const groups = [...byProvider.values()]
  const selected = who?.value ?? ''
  const chosen = parseWhoChoice(selected)
  const provider = 'provider' in chosen ? chosen.provider : ''
  const model = 'provider' in chosen ? chosen.model : undefined
  const efforts = effortField?.options ?? []
  const effort = effortField?.value
  const speeds = speedField?.options ?? []
  const speed = speedField?.value ?? 'default'
  const approvals = approvalField?.options ?? []
  const approval = approvalField?.value
  const pickModel = (id: string) => onChoose('who', id)
  const onEffort = (id: string) => onChoose('effort', id)
  const onSpeed = (id: string) => onChoose('speed', id)
  const onApproval = (id: string) => onChoose('approval', id)
  const providerLabel = byProvider.get(provider)?.label ?? provider
  const modelName = groups.flatMap((group) => group.options).find((option) => option.id === selected)?.label
    ?? (model ? modelFullLabel(model) : providerLabel)
  const effortName = effortDisplayLabel(effort)

  if (IS_MACOS && !chip) {
    return (
      <div {...macRow}>
        <ComposerRecipePopUps
          models={groups.flatMap((group) => group.options)}
          efforts={efforts}
          speeds={speeds}
          model={selected}
          effort={effort}
          speed={speed}
          approvals={approvals}
          approval={approval}
          onApproval={onApproval}
          modelName={modelName}
          effortName={effortName}
          disabled={false}
          onModel={pickModel}
          onEffort={onEffort}
          onSpeed={onSpeed}
        />
      </div>
    )
  }

  const menu = (trigger: ReactNode, triggerClassName: string, side?: 'top') => (
    <RecipeMenu
      triggerClassName={triggerClassName}
      triggerLabel="Model"
      side={side}
      trigger={trigger}
      modelGroups={groups}
      model={selected}
      onModel={pickModel}
      efforts={efforts}
      effort={effort}
      onEffort={onEffort}
      speeds={speeds}
      speed={speed}
      onSpeed={onSpeed}
      settings={[{ key: 'mode', label: 'Mode', options: approvals, value: approval, onChange: onApproval }]}
    />
  )
  if (chip) {
    return menu(
      <div style={{ borderRadius: 999, backgroundColor: flash ? FLASH_FILL : undefined }}>
        <ModelChipLabel harness={provider} model={modelName} effort={effortName} speed={speed} hasChoice plain
          mode={approval === approvals[0]?.id ? undefined : approvals.find((option) => option.id === approval)?.label} />
      </div>,
      'tm-menu-trigger',
      'top',
    )
  }

  return (
    <div className="tm-form-row">
      <span className="tm-form-label">Model</span>
      <div className="tm-form-control">
        {menu(
          <>
            <HarnessLogo harness={provider} size={14} color={harnessBrand(provider)?.bare ?? 'color10'} />
            <span className="tm-select-value">
              {modelName}
              {effortName ? <span className="tm-select-detail"> {effortName}</span> : null}
            </span>
            {speed === 'fast' || speed === 'ultrafast' ? <SessionSpeedMark speed={speed} size={12} /> : null}
            <ChevronDown size={13} color="color10" />
          </>,
          'tm-select',
        )}
      </div>
    </div>
  )
}
