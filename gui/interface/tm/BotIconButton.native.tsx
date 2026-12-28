import { BotIcon } from './botIcon'
import type { BotIconButtonProps } from './BotIconButton'

// on the phone a row is one target that opens its chat, so the bot's settings change the icon
export function BotIconButton({ icon, size }: BotIconButtonProps) {
  return <BotIcon icon={icon} size={size} />
}
