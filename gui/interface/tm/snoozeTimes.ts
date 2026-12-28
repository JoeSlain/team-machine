const HALF_HOUR_MS = 30 * 60_000
const DAYS = 14

const clockFormat = { hour: 'numeric', minute: '2-digit' } as const
const dateFormat = { weekday: 'short', month: 'short', day: 'numeric' } as const

function startOfDay(now: number, daysAhead: number) {
  const date = new Date(now)
  date.setDate(date.getDate() + daysAhead)
  return date.setHours(0, 0, 0, 0)
}

export function tomorrowMorning(now: number) {
  return new Date(startOfDay(now, 1)).setHours(9)
}

// where the picker opens: a few hours from now, on the hour
export function snoozeStart(now: number) {
  return new Date(now + 3 * 60 * 60_000).setMinutes(0, 0, 0)
}

// every half hour of a day that is still ahead
export function snoozeTimes(day: number, now: number) {
  const clock = new Intl.DateTimeFormat(undefined, clockFormat)
  const times: { value: string; label: string }[] = []
  for (let half = 0; half < 48; half += 1) {
    const at = new Date(day).setHours(Math.floor(half / 2), (half % 2) * 30)
    if (at > now) times.push({ value: String(at), label: clock.format(at) })
  }
  return times
}

export function snoozeDays(now: number) {
  const date = new Intl.DateTimeFormat(undefined, dateFormat)
  const days: { value: string; label: string }[] = []
  for (let ahead = now + HALF_HOUR_MS < startOfDay(now, 1) ? 0 : 1; ahead < DAYS; ahead += 1) {
    const day = startOfDay(now, ahead)
    days.push({
      value: String(day),
      label: ahead === 0 ? 'Today' : ahead === 1 ? 'Tomorrow' : date.format(day),
    })
  }
  return days
}

export function snoozeLabel(until: number, now: number) {
  const date = new Date(until)
  const clock = date.toLocaleTimeString(undefined, clockFormat)
  if (until < startOfDay(now, 1)) return clock
  if (until < startOfDay(now, 2)) return `${clock} tomorrow`
  return `${date.toLocaleDateString(undefined, dateFormat)}, ${clock}`
}
