import { compareFacetValues, type ChatFacetId, type FacetValue, type ReadChatFacet } from './chatFacets'
import { DETACHED_SHELLS_ID, PUT_AWAY_ID, RECENTLY_CLOSED_ID } from './overviewGridNativeModel'
import type { OverviewListCardItem, OverviewListItem, OverviewListWorkflowItem } from './overviewGridNativeTypes'
import type { OverviewCard } from './overviewModel'

// groups that say where a chat went rather than what it is
const KEPT_GROUPS: ReadonlySet<string> = new Set([DETACHED_SHELLS_ID, PUT_AWAY_ID, RECENTLY_CLOSED_ID])

const depthOf = (item: OverviewListItem) => ('depth' in item ? item.depth : 0)

// the header no longer names the project, so the row does. a status header also says what
// the wave did, which leaves only a mark that says more: a limit or a failure
function groupedRow(item: OverviewListCardItem, facet: ChatFacetId): OverviewListCardItem {
  const mark = item.attentionMark
  const said = facet === 'status' && mark !== 'limit' && mark !== 'error'
  return { ...item, showProject: true, attentionMark: said ? undefined : mark }
}

// the board's rows under another facet than their project. a chat moves with everything
// under it, and rows keep the board's own order inside a group.
export function groupItemsByFacet(
  items: readonly OverviewListItem[],
  facet: ChatFacetId,
  cards: readonly OverviewCard[],
  read: ReadChatFacet,
  collapsed: ReadonlySet<string> = new Set(),
): OverviewListItem[] {
  const workflowValue = (item: OverviewListWorkflowItem) => {
    const card = cards.find(({ session }) => session.workflow?.run_id === item.runId)
    return card && read(facet, card)
  }
  const groups = new Map<string, { value: FacetValue; themeName: OverviewCard['themeName']; blocks: OverviewListItem[][] }>()
  const keptAt = items.findIndex((item) => item.type === 'group' && KEPT_GROUPS.has(item.id))
  const chats = (keptAt < 0 ? items : items.slice(0, keptAt)).filter((item) => item.type !== 'group')
  for (let start = 0; start < chats.length; ) {
    let end = start + 1
    while (end < chats.length && depthOf(chats[end]!) > 0) end++
    const block = chats.slice(start, end)
    start = end
    const root = block[0]!
    const value = root.type === 'card' ? read(facet, root.card) : root.type === 'workflow' ? workflowValue(root) : undefined
    if (!value || (root.type !== 'card' && root.type !== 'workflow')) continue
    const group = groups.get(value.id)
    if (group) group.blocks.push(block)
    else groups.set(value.id, { value, themeName: root.type === 'card' ? root.card.themeName : root.themeName, blocks: [block] })
  }
  const out: OverviewListItem[] = []
  for (const { value, themeName, blocks } of [...groups.values()].sort((a, b) => compareFacetValues(facet, a.value, b.value))) {
    const key = `${facet}:${value.id}`
    const closed = collapsed.has(key)
    out.push({
      type: 'group', id: key, name: value.name, themeName, workspaceGroupKey: key,
      collapsed: closed, count: closed ? blocks.length : undefined,
    })
    if (!closed) for (const [root, ...rest] of blocks) out.push(root!.type === 'card' ? groupedRow(root!, facet) : root!, ...rest)
  }
  return keptAt < 0 ? out : out.concat(items.slice(keptAt))
}
