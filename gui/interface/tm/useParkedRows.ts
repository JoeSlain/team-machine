import { useMemo } from 'react'
import { useFixtureRows } from '~/features/tm/conformanceScenarioContext'
import { mobileParkedSessionRoster } from '~/features/tm/data/session/queries'
import { parkedAgents } from '~/features/tm/spawnModel'
import { useQuery } from '~/features/tm/zeroClient'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { useHeldValue } from './mobile/useStableMenuActions'

const NO_SESSION_ROWS: readonly SessionRow[] = []

// parked agents keep their latest ended session on the board: ids from the published
// catalogs, rows from the windowless parked roster query. an agent with a live session
// shows that row, never its parked history.
export function useParkedRows(
  catalogRows: Parameters<typeof parkedAgents>[0],
  liveRows: readonly SessionRow[],
  active = true,
): { parkedRows: readonly SessionRow[]; parkedAsking: boolean } {
  const agents = useMemo(() => parkedAgents(catalogRows), [catalogRows])
  const [roster, result] = useQuery(mobileParkedSessionRoster, { agents }, { enabled: active && agents.length > 0 })
  const fixtureRows = useFixtureRows()
  const fixtureClosed = useMemo(
    () => fixtureRows?.sessions.filter((session) => session.exited_at_ms != null && !!session.agent && agents.includes(session.agent)),
    [agents, fixtureRows],
  )
  // coming back to the board asks again. until the whole answer is in, the last one stands:
  // a partial one drops a closed agent's row and sends the chats under it to another group.
  const parkedAsking = !fixtureRows && agents.length > 0 && result.type === 'unknown'
  const answer = useHeldValue<typeof roster>(
    (previous) => previous?.length && parkedAsking ? previous : roster,
    [parkedAsking, roster],
  )
  const parkedRows = useHeldValue<readonly SessionRow[]>(
    (previous) => {
      if (previous && !active) return previous
      const closed = fixtureClosed ?? answer?.map((row): SessionRow => row.metadata)
      if (!closed?.length) return NO_SESSION_ROWS
      const liveAgents = new Set(liveRows.map((session) => session.agent?.trim()))
      const seen = new Set<string>()
      const rows: SessionRow[] = []
      for (const session of closed) {
        const agent = session.agent?.trim()
        if (!agent || seen.has(agent) || liveAgents.has(agent)) continue
        seen.add(agent)
        rows.push(session)
      }
      if (!rows.length) return NO_SESSION_ROWS
      return previous?.length === rows.length && rows.every((row, i) => row === previous[i]) ? previous : rows
    },
    [active, answer, fixtureClosed, liveRows],
  )
  return { parkedRows, parkedAsking }
}
