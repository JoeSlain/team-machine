const HALF_HOUR_MS = 30 * 60_000
const DAYS = 14

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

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
  const times: { value: string; label: string }[] = []
  for (let half = 0; half < 48; half += 1) {
    const at = new Date(day).setHours(Math.floor(half / 2), (half % 2) * 30)
    if (at > now) times.push({ value: String(at), label: clock(at) })
  }
  return times
}

export function snoozeDays(now: number) {
  const days: { value: string; label: string }[] = []
  for (let ahead = now + HALF_HOUR_MS < startOfDay(now, 1) ? 0 : 1; ahead < DAYS; ahead += 1) {
    const day = startOfDay(now, ahead)
    days.push({
      value: String(day),
      label: ahead === 0 ? 'Today' : ahead === 1 ? 'Tomorrow' : new Date(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
    })
  }
  return days
}

export function snoozeLabel(until: number, now: number) {
  if (until < startOfDay(now, 1)) return clock(until)
  if (until < startOfDay(now, 2)) return `${clock(until)} tomorrow`
  return `${new Date(until).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(until)}`
}
