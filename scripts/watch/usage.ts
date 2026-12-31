#!/usr/bin/env bun
type Account = {
  account: string
  available_primary_percent?: number | null
  available_secondary_percent?: number | null
  primary_reset_at_ms?: number | null
  secondary_reset_at_ms?: number | null
  secondary_window_ms?: number | null
  last_success_ms?: number | null
}
type Machine = { providers: { provider: string; accounts: Account[] }[] }
type Reading = { left: number; resetAt?: number; span?: number; label: string; readAt: number }

const SHORT_WINDOW_MS = 5 * 3_600_000
const MOST_FAILED_READS = 8

const [tm, until, ...extra] = process.argv.slice(2)
const percent = until === 'pace' ? undefined : Number(until?.replace(/%$/, ''))
if (!tm || !until || extra.length || (percent !== undefined && !(percent >= 0 && percent < 100))) {
  throw Error('usage: bun scripts/watch/usage.ts <tm> <percent left|pace>')
}
const session = process.env.TM_SESSION
if (!session) throw Error('tm wait --usage reads the account of the session it runs in; run it from an agent')

function json(args: string[]) {
  const result = Bun.spawnSync([tm!, ...args, '--json'], { timeout: 60_000 })
  if (!result.success) throw Error(result.stderr.toString().trim().slice(0, 400) || `tm ${args[0]} failed`)
  return JSON.parse(result.stdout.toString())
}

// the account's newest reading from any machine, as the app shows it: the week, or the short window without one
function read(): Reading | undefined {
  const shown = json(['show', 'record', session!])
  const { provider, name } = (shown.record ?? shown).launch_account ?? {}
  if (!provider || !name) throw Error('this session runs on no account that has limits')
  return (json(['account', 'status']) as Machine[])
    .flatMap((machine) => machine.providers.filter((row) => row.provider === provider).flatMap((row) => row.accounts))
    .filter((row) => row.account === name)
    .flatMap((row): Reading[] => {
      const week = row.available_secondary_percent
      const left = week ?? row.available_primary_percent
      if (left == null) return []
      return [{
        left, readAt: row.last_success_ms ?? 0, label: week == null ? 'five hours' : 'week',
        resetAt: (week == null ? row.primary_reset_at_ms : row.secondary_reset_at_ms) ?? undefined,
        span: (week == null ? SHORT_WINDOW_MS : row.secondary_window_ms) ?? undefined,
      }]
    })
    .sort((a, b) => b.readAt - a.readAt)[0]
}

function finish(line: string, { left, label, resetAt, readAt }: Reading): never {
  const reset = resetAt ? ` It resets ${new Date(resetAt).toLocaleString()}.` : ''
  console.log(`${line} ${Math.round(left)}% of this account's ${label} is left, read ${Math.round((Date.now() - readAt) / 60_000)} minutes ago.${reset}`)
  process.exit(0)
}

let first: Reading | undefined
let misses = 0
while (true) {
  let now: Reading | undefined
  try {
    now = read()
    misses = 0
  } catch (error) {
    if (!first || ++misses === MOST_FAILED_READS) throw error
  }
  if (!first && !now) throw Error('this account reports no usage limits')
  if (now) {
    first ??= now
    if (first.resetAt && now.resetAt && now.resetAt - first.resetAt > 3_600_000) {
      finish(`The ${now.label} started over before you reached the limit you were given, so stop here unless you were told to go on.`, now)
    }
    if (percent !== undefined) {
      if (now.left <= percent) finish(`You reached the limit you were given, ${percent}% left, so stop here.`, now)
    } else {
      if (!now.resetAt || !now.span) throw Error('this account does not say when its limit resets, so it has no pace')
      const even = ((now.resetAt - Date.now()) / now.span) * 100
      if (now.left <= even) finish('This account is on pace: nothing is left to spare, so stop here.', now)
    }
  }
  await Bun.sleep(120_000)
}
