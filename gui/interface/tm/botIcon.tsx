import { BOT_SYMBOLS } from '~/interface/icons/botSymbols'

export const BOT_COLORS = ['orange', 'red', 'pink', 'purple', 'blue', 'green', 'yellow', 'gray'] as const
export type BotColor = (typeof BOT_COLORS)[number]
export type BotIconValue = { symbol: string; color: BotColor } | { emoji: string }

const EMOJI = /^\p{Extended_Pictographic}/u
const isColor = (value: string | undefined): value is BotColor => (BOT_COLORS as readonly (string | undefined)[]).includes(value)

// what a bot wears until someone picks its icon
const UNSET: BotIconValue = { symbol: 'sparkles', color: 'gray' }

// a profile's `icon` holds an emoji or a symbol with its color, as `rocket/orange`
export function readBotIcon(icon: string | undefined): BotIconValue {
  if (!icon) return UNSET
  if (EMOJI.test(icon)) return { emoji: icon }
  const [symbol = '', color] = icon.split('/')
  return Object.hasOwn(BOT_SYMBOLS, symbol) && isColor(color) ? { symbol, color } : UNSET
}

export const botColor = (color: BotColor) => `var(--${color}10)`

export function BotIcon({ icon, size }: { icon: string | undefined; size: number }) {
  const value = readBotIcon(icon)
  if ('emoji' in value) {
    return <span aria-hidden style={{ width: size, flexShrink: 0, textAlign: 'center', fontSize: size * 0.86, lineHeight: `${size}px` }}>{value.emoji}</span>
  }
  const Symbol = BOT_SYMBOLS[value.symbol]!
  return <Symbol size={size} color={botColor(value.color)} style={{ flexShrink: 0 }} />
}
