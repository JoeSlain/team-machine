import { BOT_SYMBOLS } from '~/interface/icons/botSymbols'

// in spectrum order, two picker rows of eight. one value reads on both light and dark
const COLORS = {
  red: '#ff3b30', orange: '#ff8000', amber: '#ffa800', yellow: '#ffd000', lime: '#9bd60a', green: '#30b950', mint: '#1fd6a0', teal: '#12a594',
  cyan: '#22bfe6', blue: '#0a84ff', indigo: '#5856e6', purple: '#a550e8', magenta: '#e03fd8', pink: '#ff4f8b', brown: '#a67c52', gray: '#8e8e93',
} as const
export type BotColor = keyof typeof COLORS
export const BOT_COLORS = Object.keys(COLORS) as BotColor[]
export const BOT_ICON_COLUMNS = 8
export type BotIconValue = { symbol: string; color: BotColor } | { emoji: string }

const EMOJI = /^\p{Extended_Pictographic}/u
const isColor = (value: string | undefined): value is BotColor => value !== undefined && Object.hasOwn(COLORS, value)

// what a bot wears until someone picks its icon
const UNSET: BotIconValue = { symbol: 'sparkles', color: 'gray' }

// a profile's `icon` holds an emoji or a symbol with its color, as `rocket/orange`
export function readBotIcon(icon: string | undefined): BotIconValue {
  if (!icon) return UNSET
  if (EMOJI.test(icon)) return { emoji: icon }
  const [symbol = '', color] = icon.split('/')
  return Object.hasOwn(BOT_SYMBOLS, symbol) && isColor(color) ? { symbol, color } : UNSET
}

export const botColor = (color: BotColor) => COLORS[color]

export function BotIcon({ icon, size }: { icon: string | undefined; size: number }) {
  const value = readBotIcon(icon)
  if ('emoji' in value) {
    return <span aria-hidden style={{ width: size, flexShrink: 0, textAlign: 'center', fontSize: size * 0.86, lineHeight: `${size}px` }}>{value.emoji}</span>
  }
  const Symbol = BOT_SYMBOLS[value.symbol]!
  return <Symbol size={size} color={botColor(value.color)} style={{ flexShrink: 0 }} />
}
