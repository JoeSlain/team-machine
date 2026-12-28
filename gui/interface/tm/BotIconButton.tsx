import { style } from 'one'
import * as UI from 'one/ui'
import { useState } from 'react'
import { column } from '~/interface/layout'
import { PopoverPanel } from '~/interface/PopoverPanel'
import { BotIcon } from './botIcon'
import { BotIconEditor } from './BotIconEditor'
import { openBotIcon, useBotIcon, useBotIconTarget, useCloseBotIcon, type BotIconTarget } from './botIconEdit'

const button = style(column, { borderRadius: 6, opacity: { default: 1, hover: 0.75, active: 0.5 } })

// a bot's icon on its row. pressing it changes it, in a popover beside the row.
export function BotIconButton({ target, size }: { target: BotIconTarget; size: number }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const editing = useBotIconTarget()
  const open = editing?.bot === target.bot
  const close = useCloseBotIcon()
  const icon = useBotIcon(target.bot, target.icon)
  return (
    <>
      <UI.Button
        ref={setAnchor}
        {...button}
        aria-label={`Change ${target.name}’s icon`}
        data-testid={`bot-icon:${target.bot}`}
        onClick={() => openBotIcon(target)}
      >
        <BotIcon icon={icon} size={size} />
      </UI.Button>
      {open && anchor ? (
        <UI.Popover.Root open onOpenChange={(next) => { if (!next) close() }} anchor={anchor}>
          <PopoverPanel width={320} gap="0px" data-testid="bot-icon-editor">
            <BotIconEditor target={editing} />
          </PopoverPanel>
        </UI.Popover.Root>
      ) : null}
    </>
  )
}

export function BotIconSheetHost() {
  return null
}
