import { expect, test } from 'bun:test'
import { facetOptions, filterChats, readChatFacets } from './chatFacets'
import type { OverviewListItem } from './overviewGridNativeTypes'
import { groupItemsByFacet } from './overviewFacetGroups'
import { PUT_AWAY_ID } from './overviewGridNativeModel'
import type { OverviewCard } from './overviewModel'

const card = (id: string, machine: string, status = 'idle', hasUnseenMessage = false, parent_id?: string) => ({
  sessionId: id, status, hasUnseenMessage, attentionStatus: '', themeName: 'blue', workspaceGroupKey: 'name:a', projectName: 'a',
  machine: { label: machine }, session: { machine_id: machine, parent_id },
}) as unknown as OverviewCard
const cards = [
  card('read', 'mini'), card('lead', 'studio'), card('helper', 'mini', 'working', false, 'lead'),
  card('asks', 'studio', 'working'), card('unread', 'mini', 'idle', true),
]
const read = readChatFacets(cards, [{ card: cards[3]!, kind: 'question' }])
const header = (id: string) => ({ type: 'group', id, name: id, themeName: 'blue', workspaceGroupKey: id }) as OverviewListItem
const items: OverviewListItem[] = [
  header('name:a'),
  ...cards.map((entry) => (entry.sessionId === 'helper' ? { type: 'child', depth: 1, card: entry } : { type: 'card', card: entry }) as OverviewListItem),
  header(PUT_AWAY_ID), { type: 'card', card: card('old', 'mini') },
]
const names = (list: OverviewListItem[]) => list.map((item) => (item.type === 'group' ? `# ${item.name}` : 'card' in item ? item.card.sessionId : item.id))

test('chats group and filter by the same values, helpers stay with their lead', () => {
  expect(names(groupItemsByFacet(items, 'status', cards, read))).toEqual([
    '# Needs you', 'asks', '# Ready to review', 'unread', '# Working', 'lead', 'helper', '# Done', 'read', `# ${PUT_AWAY_ID}`, 'old',
  ])
  expect(names(groupItemsByFacet(items, 'machine', cards, read, new Set(['machine:mini'])))).toEqual([
    '# mini', '# studio', 'lead', 'helper', 'asks', `# ${PUT_AWAY_ID}`, 'old',
  ])
  expect(facetOptions('machine', cards).map(({ id }) => id)).toEqual(['mini', 'studio'])
  const kept = (filters: Parameters<typeof filterChats>[1]) => filterChats(cards, filters, read).map(({ sessionId }) => sessionId)
  expect(kept({ status: ['working'] })).toEqual(['lead', 'helper'])
  expect(kept({ status: ['done', 'needs-you'] })).toEqual(['read', 'asks'])
  expect(kept({ machine: ['mini'] })).toEqual(['read', 'lead', 'helper', 'unread'])
  expect(kept({ machine: ['studio'], status: ['needs-you'] })).toEqual(['asks'])
  expect(kept({ project: ['gone'] })).toEqual([])
})
