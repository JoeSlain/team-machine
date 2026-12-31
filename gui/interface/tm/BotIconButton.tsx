import { style } from 'one'
import * as UI from 'one/ui'
import { useState } from 'react'
import { useSaveBot } from '~/features/tm/botSettings'
import { column } from '~/interface/layout'
import { PopoverPanel } from '~/interface/PopoverPanel'
import { BotIcon } from './botIcon'
import { BotIconEditor } from './BotIconEditor'

const button = style(column, { borderRadius: 6, opacity: { default: 1, hover: 0.75, active: 0.5 } })

export type BotIconButtonProps = { bot: string; name: string; icon: string | undefined; size: number }

// a bot's icon on its row. pressing it changes it, in a popover beside the row.
export function BotIconButton({ bot, name, icon, size }: BotIconButtonProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState<string>()
  const save = useSaveBot()
  const close = () => {
    // trying several icons is one change
    if (draft && draft !== icon) save(bot, { icon: draft })
    setDraft(undefined)
  }
  return (
    <>
      <UI.Button
        ref={setAnchor}
        {...button}
        aria-label={`Change ${name}’s icon`}
        data-testid={`bot-icon:${bot}`}
        onClick={() => setDraft(icon ?? '')}
      >
        <BotIcon icon={draft || icon} size={size} />
      </UI.Button>
      {draft !== undefined && anchor ? (
        <UI.Popover.Root open onOpenChange={(next) => { if (!next) close() }} anchor={anchor}>
          <PopoverPanel width={320} gap="0px" data-testid="bot-icon-editor">
            <BotIconEditor icon={draft} onChange={setDraft} />
          </PopoverPanel>
        </UI.Popover.Root>
      ) : null}
    </>
  )
}
