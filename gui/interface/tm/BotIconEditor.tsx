import { style } from 'one'
import * as UI from 'one/ui'
import { useState } from 'react'
import { IS_MACOS } from '~/features/tm/platform'
import { BOT_SYMBOLS } from '~/interface/icons/botSymbols'
import { ink } from '~/interface/ink'
import { column, row } from '~/interface/layout'
import { BOT_COLORS, botColor, readBotIcon, type BotColor } from './botIcon'
import { pickBotIcon, useBotIcon, type BotIconTarget } from './botIconEdit'

const EMOJI = /\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*/u
export const BOT_ICON_PROMPT = 'Search symbols or type an emoji'
const NAMES = Object.keys(BOT_SYMBOLS)

// a popover's glass swallows the system fills, so the Mac names its own, as its Saved panel does
const fill = IS_MACOS ? 'light-dark(rgba(0, 0, 0, 0.06), rgba(255, 255, 255, 0.1))' : ink.hover
const page = style(column, { gap: 12 })
const field = style({
  boxSizing: 'border-box', width: '100%', height: { default: 30, touch: 40 }, paddingBlock: 0, paddingInline: { default: 10, touch: 14 },
  borderWidth: 0, borderRadius: { default: 8, touch: 12 }, outline: 'none',
  fontSize: { default: 13, touch: 17 }, color: ink.label, backgroundColor: fill,
})
const symbols = style({
  display: 'grid', gridTemplateColumns: { default: 'repeat(8, 1fr)', touch: 'repeat(7, 1fr)' }, gap: 2,
  height: { default: 212, touch: 'auto' }, overflowY: { default: 'auto', touch: 'visible' }, alignContent: 'start',
})
const cell = style(column, {
  height: { default: 34, touch: 46 }, alignItems: 'center', justifyContent: 'center', borderRadius: { default: 8, touch: 12 },
  backgroundColor: { default: 'transparent', hover: fill, active: fill },
})
const chosenCell = style(cell, { backgroundColor: fill })
const none = style({ gridColumn: '1 / -1', paddingBlock: 8, fontSize: { default: 13, touch: 15 }, color: ink.secondary })
// the dots, not their larger targets, meet the edges above
const colors = style(row, { justifyContent: 'space-between', marginInline: { default: -4, touch: -10 } })
const colorButton = style(column, { width: { default: 28, touch: 40 }, height: { default: 28, touch: 40 }, alignItems: 'center', justifyContent: 'center', borderRadius: 999 })
const DOT = { width: 20, height: 20, borderRadius: 999 } as const

// what the search field and the two pickers share on every platform
export function useBotIconEditor(target: BotIconTarget) {
  const value = readBotIcon(useBotIcon(target.bot, target.icon))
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
      if (emoji) pickBotIcon(target, emoji)
    },
    pickSymbol: (name: string) => pickBotIcon(target, `${name}/${color}`),
    pickColor(name: BotColor) {
      setColor(name)
      if (symbol) pickBotIcon(target, `${symbol}/${name}`)
    },
  }
}

// a symbol and its color, or any emoji typed into the search field
export function BotIconEditor({ target }: { target: BotIconTarget }) {
  const { query, symbol, color, matches, search, pickSymbol, pickColor } = useBotIconEditor(target)
  return (
    <div {...page}>
      <input
        {...field}
        type="text"
        aria-label={BOT_ICON_PROMPT}
        placeholder={BOT_ICON_PROMPT}
        data-testid="bot-icon-search"
        value={query}
        onChange={(event) => search(event.currentTarget.value)}
      />
      <div {...colors}>
        {BOT_COLORS.map((name) => {
          const chosen = !!symbol && name === color
          return (
            <UI.Button
              key={name}
              {...colorButton}
              aria-label={name}
              aria-pressed={chosen}
              data-testid={`bot-icon-color:${name}`}
              onClick={() => pickColor(name)}
            >
              <div style={{ ...DOT, backgroundColor: botColor(name), outline: chosen ? '2px solid var(--color12)' : undefined, outlineOffset: 2 }} />
            </UI.Button>
          )
        })}
      </div>
      <div {...symbols}>
        {matches.map((name) => {
          const Symbol = BOT_SYMBOLS[name]!
          return (
            <UI.Button
              key={name}
              {...(name === symbol ? chosenCell : cell)}
              aria-label={name.replaceAll('-', ' ')}
              aria-pressed={name === symbol}
              data-testid={`bot-icon-symbol:${name}`}
              onClick={() => pickSymbol(name)}
            >
              <Symbol size={20} color={name === symbol ? botColor(color) : 'color11'} />
            </UI.Button>
          )
        })}
        {matches.length ? null : <span {...none}>No symbol matches.</span>}
      </div>
    </div>
  )
}
