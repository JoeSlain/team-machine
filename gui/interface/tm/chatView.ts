import type { StackScreenOptions } from 'one'
import { Values, type Value } from 'one/values'
import { startTransition, useCallback, useMemo, useState } from 'react'
import {
  CHAT_FACETS,
  facetOptions,
  hasChatFilters,
  readChatFacets,
  toggleChatFilter,
  type ChatFacetId,
  type ChatFilters,
  type FacetValue,
} from './chatFacets'
import type { MenuAction } from './menuActions'
import { useStableMenuActions, useStableValue } from './mobile/useStableMenuActions'
import type { OverviewCard } from './overviewModel'
import { uiState } from './uiState'

const grouping = uiState<ChatFacetId>('chatGrouping', 'project', (stored): stored is ChatFacetId => CHAT_FACETS.some(({ id }) => id === stored))
export const useChatGrouping = grouping.use

// filters last until the app closes, so a chat is never missing for a reason set days ago
let lastFilters: ChatFilters = {}
export function useChatFilters() {
  const [filters, set] = useState(lastFilters)
  const setFilters = useCallback((next: ChatFilters) => {
    lastFilters = next
    startTransition(() => set(next))
  }, [])
  return [filters, setFilters] as const
}

// the sidebar's menu, for the bar above its list to draw
export const sidebarChatView: Value<{ actions: readonly MenuAction[]; summary: string }> = Values.value({ actions: [], summary: '' })

type Facet = { id: ChatFacetId; title: string; options: FacetValue[] }

const pickedNames = ({ id, options }: Facet, filters: ChatFilters) =>
  options.filter((option) => filters[id]?.includes(option.id)).map(({ name }) => name).join(', ')

// what the list is narrowed to, empty when it shows every chat
const filterSummary = (facets: readonly Facet[], filters: ChatFilters) =>
  facets.map((facet) => pickedNames(facet, filters)).filter(Boolean).join(', ') || (hasChatFilters(filters) ? 'Filtered' : '')

function viewActions(facets: readonly Facet[], groupBy: ChatFacetId, filters: ChatFilters, setFilters: (next: ChatFilters) => void): MenuAction[] {
  const clear: MenuAction[] = hasChatFilters(filters)
    ? [{ kind: 'separator', id: 'clear-line' }, { id: 'clear', title: 'Clear Filters', onSelect: () => setFilters({}) }]
    : []
  return [
    {
      kind: 'submenu',
      id: 'group',
      title: 'Group By',
      icon: 'rectangle.grid.1x2',
      subtitle: facets.find(({ id }) => id === groupBy)?.title,
      items: facets.map(({ id, title }) => ({ id, title, checked: id === groupBy, onSelect: () => grouping.set(id) })),
    },
    {
      kind: 'submenu',
      id: 'filter',
      title: 'Filter By',
      icon: 'line.3.horizontal.decrease',
      subtitle: filterSummary(facets, filters) || undefined,
      items: [
        ...facets.map((facet): MenuAction => ({
          kind: 'submenu',
          id: facet.id,
          title: facet.title,
          subtitle: pickedNames(facet, filters) || undefined,
          items: facet.options.map((option) => ({
            id: option.id,
            title: option.name,
            checked: filters[facet.id]?.includes(option.id) ?? false,
            onSelect: () => setFilters(toggleChatFilter(filters, facet.id, option.id)),
          })),
        })),
        ...clear,
      ],
    },
  ]
}

const NO_ACTIONS: readonly MenuAction[] = []

// how a chat list is grouped and filtered, as the one menu every platform draws
export function useChatView(
  cards: readonly OverviewCard[],
  filters: ChatFilters,
  setFilters: (next: ChatFilters) => void,
  more: readonly MenuAction[] = NO_ACTIONS,
) {
  const groupBy = useChatGrouping()
  // a facet every chat shares neither groups nor filters
  const facets = useStableValue(useMemo(
    () => {
      const read = readChatFacets(cards)
      return CHAT_FACETS.map((facet): Facet => ({ ...facet, options: facetOptions(facet.id, cards, read) }))
        .filter(({ id, options }) => options.length > 1 || id === groupBy || filters[id]?.length)
    },
    [cards, filters, groupBy],
  ))
  const actions = useStableMenuActions(useMemo(
    () => [...viewActions(facets, groupBy, filters, setFilters), ...more],
    [facets, filters, groupBy, more, setFilters],
  ))
  return { actions, summary: filterSummary(facets, filters) }
}

type HeaderItem = ReturnType<NonNullable<StackScreenOptions['unstable_headerRightItems']>>[number]
type HeaderMenuItems = Extract<HeaderItem, { type: 'menu' }>['menu']['items']

function headerMenuItems(actions: readonly MenuAction[]): HeaderMenuItems {
  return actions.flatMap((action): HeaderMenuItems => {
    if (action.kind === 'separator') return []
    if (action.kind === 'section') return headerMenuItems(action.items)
    if (action.kind === 'submenu') return [{ type: 'submenu', label: action.title, items: headerMenuItems(action.items) }]
    return [{ type: 'action', label: action.title, state: action.checked ? 'on' : 'off', onClick: action.onSelect }]
  })
}

// the same menu as data, because android's bar holds menus and not components
export const chatViewHeaderItem = (actions: readonly MenuAction[]): HeaderItem =>
  ({ type: 'menu', label: 'Group and filter', menu: { items: headerMenuItems(actions) } })
