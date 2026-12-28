import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useStableCallback } from './useStableCallback'
import { useMovedUnder } from './mobile/multiSelection'
import { overviewParents, type OverviewCard } from './overviewModel'
import {
  DEFAULT_COLLAPSED_GROUP_IDS,
  overviewListItemKey,
  sectionedOverviewItems,
  sessionChildrenCollapseId,
  withAttentionMarks,
  withAttentionSection,
  withFoldedNeeds,
} from './overviewGridNativeModel'
import type { OverviewGridProps, OverviewListItem, OverviewListSlotItem } from './overviewGridNativeTypes'
import { useHeldOverviewCards } from './useHeldOverviewCards'
import { searchOverview } from './overviewSearchModel'
import { useHeldValue } from './mobile/useStableMenuActions'
import { useAttentionPlacement } from './attentionPref'
import { filterChats, hasChatFilters, readChatFacets, type ChatFilters } from './chatFacets'
import { useChatGrouping } from './chatView'
import { groupItemsByFacet } from './overviewFacetGroups'
import { putAwayBefore, usePutAwayDays } from './putAwayPref'
import { nowMs } from '~/features/tm/now'
import { useSharedLinks } from '~/features/tm/access/links'
import { sharedOverviewItems } from './sharedOverviewItems'
import { uiState } from './uiState'

const isIds = (stored: unknown): stored is string[] => Array.isArray(stored) && stored.every((id) => typeof id === 'string')
// a bot starts folded and stays as the person leaves it, across restarts of the app and the bot
const openBots = uiState<string[]>('openBots', [], isIds)
const useOpenBots = openBots.use
// so do groups and the chats under a chat
const collapsedGroups = uiState<string[]>('collapsedGroups', [...DEFAULT_COLLAPSED_GROUP_IDS], isIds)
const useCollapsedGroups = collapsedGroups.use
const toggled = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id])

function sameOverviewListItem(a: OverviewListItem, b: OverviewListItem): boolean {
  if (a === b) return true
  if (a.type !== b.type) return false
  switch (a.type) {
    case 'card': {
      const o = b as typeof a
      return (
        a.card === o.card &&
        a.hasChildren === o.hasChildren &&
        a.childrenCollapsed === o.childrenCollapsed &&
        a.childCount === o.childCount &&
        a.needs === o.needs &&
        a.jobs === o.jobs &&
        a.dimmed === o.dimmed &&
        a.opacity === o.opacity &&
        a.attention === o.attention &&
        a.attentionMark === o.attentionMark &&
        a.showProject === o.showProject
      )
    }
    case 'child': {
      const o = b as typeof a
      return (
        a.card === o.card &&
        a.hasChildren === o.hasChildren &&
        a.childrenCollapsed === o.childrenCollapsed &&
        a.childCount === o.childCount &&
        a.needs === o.needs &&
        a.depth === o.depth &&
        a.underBot === o.underBot &&
        a.jobs === o.jobs &&
        a.attentionMark === o.attentionMark
      )
    }
    case 'group': {
      const o = b as typeof a
      return (
        a.id === o.id &&
        a.name === o.name &&
        a.themeName === o.themeName &&
        a.projectId === o.projectId &&
        a.owner === o.owner &&
        a.workspaceGroupKey === o.workspaceGroupKey &&
        a.collapsed === o.collapsed &&
        a.count === o.count
      )
    }
    case 'slot': {
      const o = b as typeof a
      return (
        a.id === o.id &&
        a.laneId === o.laneId &&
        a.number === o.number &&
        a.depth === o.depth &&
        a.title === o.title &&
        a.detail === o.detail &&
        a.paused === o.paused &&
        a.pausedCount === o.pausedCount &&
        a.group === o.group &&
        a.effort === o.effort &&
        a.more === o.more
      )
    }
    case 'shared': {
      const o = b as typeof a
      return a.id === o.id && a.title === o.title && a.detail === o.detail && a.retry === o.retry
    }
    case 'workflow': {
      const o = b as typeof a
      return (
        a.id === o.id &&
        a.runId === o.runId &&
        a.workflowId === o.workflowId &&
        a.title === o.title &&
        a.ownerSessionId === o.ownerSessionId &&
        a.depth === o.depth &&
        a.sessionCount === o.sessionCount &&
        a.activeCount === o.activeCount &&
        a.askingCount === o.askingCount &&
        a.status === o.status &&
        a.tsMs === o.tsMs &&
        a.workspaceGroupKey === o.workspaceGroupKey &&
        a.projectId === o.projectId &&
        a.projectName === o.projectName &&
        a.themeName === o.themeName &&
        a.dimmed === o.dimmed &&
        a.opacity === o.opacity
      )
    }
  }
}

function stabilizeOverviewListItems(
  previous: readonly OverviewListItem[],
  next: OverviewListItem[],
): OverviewListItem[] {
  if (previous.length === 0) return next
  let prevByKey: Map<string, OverviewListItem> | undefined
  let allSame = previous.length === next.length
  for (let i = 0; i < next.length; i++) {
    const candidate = next[i]!
    const prevAtIndex = i < previous.length ? previous[i] : undefined
    let held: OverviewListItem | undefined
    if (prevAtIndex && overviewListItemKey(prevAtIndex) === overviewListItemKey(candidate)) {
      held = prevAtIndex
    } else {
      if (!prevByKey) {
        prevByKey = new Map<string, OverviewListItem>()
        for (let j = 0; j < previous.length; j++) {
          prevByKey.set(overviewListItemKey(previous[j]!), previous[j]!)
        }
      }
      held = prevByKey.get(overviewListItemKey(candidate))
    }
    if (held && sameOverviewListItem(held, candidate)) {
      next[i] = held
    }
    if (allSame && previous[i] !== next[i]) allSame = false
  }
  return allSame ? (previous as OverviewListItem[]) : next
}

const withoutProjects = (collapsed: ReadonlySet<string>): ReadonlySet<string> =>
  new Set([...collapsed].filter((id) => !/^(name|project|pinned):/.test(id)))

const NO_FILTERS: ChatFilters = {}

type UseOverviewGridDataParams = Pick<
  OverviewGridProps,
  | 'cards'
  | 'recentlyClosedCards'
  | 'stuckCards'
  | 'filters'
  | 'searchQuery'
  | 'orderResetKey'
  | 'emptyProjects'
  | 'slotLanes'
  | 'attention'
>

export function useOverviewGridData({
  cards,
  recentlyClosedCards = [],
  stuckCards = [],
  filters = NO_FILTERS,
  searchQuery = '',
  orderResetKey,
  emptyProjects = [],
  slotLanes,
  attention,
}: UseOverviewGridDataParams) {
  // one held order shared with the web grid: it holds slots in a ref, so a
  // re-sort costs one commit instead of a second pass to store the new order.
  const heldCards = useHeldOverviewCards(cards, orderResetKey)

  const collapsedIds = useCollapsedGroups()
  const collapsedGroupIds = useMemo<ReadonlySet<string>>(() => new Set(collapsedIds), [collapsedIds])
  const toggleGroupCollapsed = useCallback((id: string) => collapsedGroups.set(toggled(collapsedGroups.get(), id)), [])
  const opened = useOpenBots()
  const botBySession = useMemo(() => {
    const parents = overviewParents(heldCards)
    return new Map(heldCards.flatMap((card) => (card.bot && !parents.get(card.sessionId) ? [[card.sessionId, card.bot] as const] : [])))
  }, [heldCards])
  const toggleSessionChildren = useCallback((id: string) => {
    const bot = botBySession.get(id)
    if (!bot) return toggleGroupCollapsed(sessionChildrenCollapseId(id))
    openBots.set(toggled(openBots.get(), bot))
  }, [botBySession, toggleGroupCollapsed])
  const foldedBots = [...botBySession].filter(([, bot]) => !opened.includes(bot)).map(([id]) => sessionChildrenCollapseId(id)).join('\n')
  const foldedIds = useMemo<ReadonlySet<string>>(
    () => (foldedBots ? new Set([...collapsedGroupIds, ...foldedBots.split('\n')]) : collapsedGroupIds),
    [collapsedGroupIds, foldedBots],
  )

  const movedUnder = useMovedUnder()
  const openMovedParent = useStableCallback((parentId: string) => {
    if (foldedIds.has(sessionChildrenCollapseId(parentId))) toggleSessionChildren(parentId)
  })
  const shownMove = useRef(movedUnder)
  useEffect(() => {
    if (!movedUnder || shownMove.current === movedUnder) return
    shownMove.current = movedUnder
    openMovedParent(movedUnder.parentId)
  }, [movedUnder, openMovedParent])

  const isFiltered = !!hasChatFilters(filters)
  const readFacet = useMemo(() => readChatFacets(heldCards, attention), [attention, heldCards])
  const filterCards = useCallback(
    (cards: OverviewCard[]) => (isFiltered ? filterChats(cards, filters, readFacet) : cards),
    [filters, isFiltered, readFacet],
  )
  const filtered = useMemo(() => filterCards(heldCards), [filterCards, heldCards])
  const closed = useMemo(() => filterCards(recentlyClosedCards), [filterCards, recentlyClosedCards])
  const stuck = useMemo(() => filterCards(stuckCards), [filterCards, stuckCards])
  const visible = useMemo(() => searchOverview(filtered, searchQuery), [filtered, searchQuery])
  const visibleRecentlyClosed = useMemo(() => searchOverview(closed, searchQuery), [closed, searchQuery])
  const visibleStuckCards = useMemo(() => searchOverview(stuck, searchQuery), [stuck, searchQuery])
  // a search or filter narrows to sessions, so empty-project
  // headers only show on the unfiltered board.
  const visibleEmptyProjects = useMemo(
    () => (searchQuery.trim() || isFiltered ? [] : emptyProjects),
    [emptyProjects, isFiltered, searchQuery],
  )
  // a search shows every group open
  const effectiveCollapsed = searchQuery.trim() ? undefined : foldedIds
  const attentionPlacement = useAttentionPlacement()
  const grouping = useChatGrouping()
  const putAwayDays = usePutAwayDays()
  const sharedLinks = useSharedLinks()
  const visibleAttention = useMemo(() => {
    if (!attention?.length || searchQuery.trim()) return undefined
    if (!isFiltered) return attention
    const allowed = new Set(filtered.map((card) => card.sessionId))
    return attention.filter((entry) => allowed.has(entry.card.sessionId))
  }, [attention, filtered, isFiltered, searchQuery])
  const held = useHeldValue<{ items: OverviewListItem[]; collapsed?: ReadonlySet<string>; toggled: boolean }>((previous) => {
    let items = sectionedOverviewItems(
      visible,
      visibleRecentlyClosed,
      visibleStuckCards,
      // a project folded in the other grouping still has its chats in this one
      grouping !== 'project' && effectiveCollapsed ? withoutProjects(effectiveCollapsed) : effectiveCollapsed,
      grouping === 'project' ? visibleEmptyProjects : [],
      putAwayBefore(putAwayDays, nowMs()),
    )
    let nextItems = items = withFoldedNeeds(items, attention ?? [])
    if (!isFiltered && !searchQuery.trim()) {
      // a lane's next open seat sits under its lead's chat; running workers
      // already show as chats, and configuring the seat reveals the one after.
      const slotsByLead = new Map<string, Omit<OverviewListSlotItem, 'depth'>>()
      for (const { lane, rule, series, allSeats, occupied, paused, leadSession } of slotLanes ?? []) {
        if (!leadSession) continue
        const firstOpen = Math.trunc(occupied)
        const next = allSeats[firstOpen]
        if (!next && !paused) continue
        const holdDetail = next && (next.state === 'blocked' || next.state === 'waiting') ? next.detail : undefined
        slotsByLead.set(leadSession.id, {
          type: 'slot',
          id: lane.id,
          laneId: lane.id,
          number: next?.number ?? 1,
          title: paused ? undefined : next?.series?.task.title,
          detail: paused ? undefined : holdDetail,
          paused,
          pausedCount: paused ? Math.max(rule.max ?? 0, series.length) || undefined : undefined,
          group: rule.group || undefined,
          effort: next?.series?.effort || rule.effort || undefined,
          more: Math.max(0, allSeats.length - firstOpen - 1),
        })
      }
      if (slotsByLead.size) {
        const depth = (item: OverviewListItem) => (item.type === 'child' ? item.depth : item.type === 'card' ? 0 : -1)
        const placed: OverviewListItem[] = []
        for (let index = 0; index < items.length; index++) {
          const item = items[index]
          placed.push(item)
          const slot = (item.type === 'card' || item.type === 'child') && slotsByLead.get(item.card.sessionId)
          if (!slot) continue
          const leadDepth = depth(item)
          while (index + 1 < items.length && depth(items[index + 1]) > leadDepth) placed.push(items[++index])
          placed.push({ ...slot, depth: leadDepth + 1 })
        }
        nextItems = placed
      }
    }
    if (grouping !== 'project') {
      nextItems = groupItemsByFacet(withAttentionMarks(nextItems, visibleAttention ?? []), grouping, heldCards, readFacet, effectiveCollapsed)
    } else if (visibleAttention) {
      nextItems = attentionPlacement === 'inline'
        ? withAttentionMarks(nextItems, visibleAttention)
        : withAttentionSection(nextItems, visibleAttention, effectiveCollapsed)
    }
    if (sharedLinks.length && !isFiltered) {
      nextItems = [...nextItems, ...sharedOverviewItems(sharedLinks, effectiveCollapsed, searchQuery)]
    }
    return {
      items: previous ? stabilizeOverviewListItems(previous.items, nextItems) : nextItems,
      collapsed: effectiveCollapsed,
      // this change opened or closed a group, so the list animates it
      toggled: !!previous && previous.collapsed !== effectiveCollapsed,
    }
  }, [attention, attentionPlacement, effectiveCollapsed, grouping, heldCards, isFiltered, readFacet, putAwayDays, sharedLinks, visibleAttention, visibleRecentlyClosed, visible, visibleStuckCards, searchQuery, slotLanes, visibleEmptyProjects])
  const listItems = held.items

  return {
    heldCards,
    listItems,
    groupToggled: held.toggled,
    toggleGroupCollapsed,
    toggleSessionChildren,
  }
}
