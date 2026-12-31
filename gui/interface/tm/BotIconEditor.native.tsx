import { style, systemColor } from 'one'
import { iOS } from 'one/ios'
import * as UI from 'one/ui'
import { BOT_SYMBOLS } from '~/interface/icons/botSymbols'
import { column } from '~/interface/layout'
import { NativeNote, NativeSection, NativeTextField } from '~/ui/NativeChoice.native'
import { BOT_COLORS, BOT_ICON_COLUMNS, botColor } from './botIcon'
import { BOT_ICON_PROMPT, useBotIconEditor, type BotIconEditorProps } from './useBotIconEditor'

const Swift = iOS
// eight columns, shared by the colors and the symbols, whose outer glyphs meet the
// form's text margins while their touch targets reach past them
const CELL = 40
const GLYPH = 22
const ROW = 44
const grid = style({
  display: 'grid', gridTemplateColumns: `repeat(${BOT_ICON_COLUMNS}, ${CELL}px)`, gridAutoRows: `${ROW}px`,
  justifyContent: 'space-between', marginInline: -(CELL - GLYPH) / 2,
})
const cell = style(column, {
  width: CELL, height: CELL, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', borderRadius: 10,
  backgroundColor: { default: 'transparent', active: systemColor.tertiarySystemFill },
})
const chosenCell = style(cell, { backgroundColor: systemColor.tertiarySystemFill })
// each row of dots stands as tall as the field above it
const DOT_ROW = 36
const dotGrid = style(grid, { gridAutoRows: `${DOT_ROW}px` })
const dotCell = style(cell, { height: DOT_ROW })
const DOT = { width: GLYPH, height: GLYPH, borderRadius: GLYPH / 2 } as const

// the picker's rows, for the form that holds them
export function BotIconEditor(props: BotIconEditorProps) {
  const { query, symbol, color, matches, search, pickSymbol, pickColor } = useBotIconEditor(props)
  return (
    <>
      <NativeSection>
        <NativeTextField prompt={BOT_ICON_PROMPT} text={query} onChange={search} />
      </NativeSection>
      <NativeSection>
        <Swift.Slot height={Math.ceil(BOT_COLORS.length / BOT_ICON_COLUMNS) * DOT_ROW}>
          <div {...dotGrid}>
            {BOT_COLORS.map((name) => {
              const chosen = !!symbol && name === color
              return (
                <UI.Button key={name} {...dotCell} aria-label={name} aria-pressed={chosen} data-testid={`bot-icon-color:${name}`} onClick={() => pickColor(name)}>
                  <div style={{ ...DOT, backgroundColor: botColor(name), outline: chosen ? '2px solid var(--color12)' : undefined, outlineOffset: 2 }} />
                </UI.Button>
              )
            })}
          </div>
        </Swift.Slot>
      </NativeSection>
      <NativeSection>
        {matches.length ? (
          <Swift.Slot height={Math.ceil(matches.length / BOT_ICON_COLUMNS) * ROW}>
            <div {...grid}>
              {matches.map((name) => {
                const Symbol = BOT_SYMBOLS[name]!
                const chosen = name === symbol
                return (
                  <UI.Button key={name} {...(chosen ? chosenCell : cell)} aria-label={name.replaceAll('-', ' ')} aria-pressed={chosen} data-testid={`bot-icon-symbol:${name}`} onClick={() => pickSymbol(name)}>
                    <Symbol size={GLYPH} color={chosen ? botColor(color) : 'color12'} />
                  </UI.Button>
                )
              })}
            </div>
          </Swift.Slot>
        ) : <NativeNote text="No symbol matches." />}
      </NativeSection>
    </>
  )
}
