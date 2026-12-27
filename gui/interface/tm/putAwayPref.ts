import { uiState } from './uiState'

const DAY_MS = 24 * 60 * 60_000

// how many quiet days put a finished chat away; 0 never does
export const PUT_AWAY_CHOICES = [0, 3, 7, 30] as const

const days = uiState<number>(
  'putAwayAfterDays',
  7,
  (stored): stored is number => PUT_AWAY_CHOICES.includes(stored as never),
)

export const usePutAwayDays = days.use
export const setPutAwayDays = days.set
export const putAwayBefore = (afterDays: number, now: number) => (afterDays ? now - afterDays * DAY_MS : 0)
