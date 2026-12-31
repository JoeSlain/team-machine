import { DARK_CODE_THEME, LIGHT_CODE_THEME, type CodeTheme } from 'one/code'
import { IS_MOBILE } from '~/features/tm/platform'

// added and removed lines tint the page lightly; the changed words carry the color.
// a phone's black page would swallow the light tint, so it keeps One's own
export const DIFF_THEME: Record<'light' | 'dark', CodeTheme> = IS_MOBILE ? { light: LIGHT_CODE_THEME, dark: DARK_CODE_THEME } : {
  light: {
    ...LIGHT_CODE_THEME,
    insertedBackground: 'rgba(26, 127, 55, 0.07)',
    insertedHighlight: 'rgba(26, 127, 55, 0.18)',
    deletedBackground: 'rgba(207, 34, 46, 0.06)',
    deletedHighlight: 'rgba(207, 34, 46, 0.16)',
  },
  dark: {
    ...DARK_CODE_THEME,
    insertedBackground: 'rgba(48, 164, 108, 0.09)',
    insertedHighlight: 'rgba(48, 164, 108, 0.28)',
    deletedBackground: 'rgba(229, 72, 77, 0.09)',
    deletedHighlight: 'rgba(229, 72, 77, 0.26)',
  },
}
