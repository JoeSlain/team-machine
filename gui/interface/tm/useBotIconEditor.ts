import { useState } from 'react'
import { BOT_SYMBOLS } from '~/interface/icons/botSymbols'
import { readBotIcon, type BotColor } from './botIcon'

const EMOJI = /\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*/u
const NAMES = Object.keys(BOT_SYMBOLS)
export const BOT_ICON_PROMPT = 'Search symbols or type an emoji'

export type BotIconEditorProps = { icon: string; onChange: (icon: string) => void }

// what the search field and the two pickers share on every platform
export function useBotIconEditor({ icon, onChange }: BotIconEditorProps) {
  const value = readBotIcon(icon)
  const [query, setQuery] = useState('')
  const [color, setColor] = useState('color' in value ? value.color : 'orange')
  const symbol = 'symbol' in value ? value.symbol : undefined
  const words = query.trim().toLowerCase()
  return {
    query,
    symbol,
    color,
    matches: words && !EMOJI.test(words) ? NAMES.filter((name) => name.includes(words.replaceAll(' ', '-'))) : NAMES,
    search(next: string) {
      setQuery(next)
      const emoji = EMOJI.exec(next)?.[0]
      if (emoji) onChange(emoji)
    },
    pickSymbol: (name: string) => onChange(`${name}/${color}`),
    pickColor(name: BotColor) {
      setColor(name)
      if (symbol) onChange(`${symbol}/${name}`)
    },
  }
}
