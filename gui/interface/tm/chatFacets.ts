import type { AttentionEntry } from './needsAttention'
import { sessionCompany, sessionModel } from './modelLogoData'
import { overviewParents, retainOverviewFamilies, sessionAccountName, type OverviewCard } from './overviewModel'

// what a chat can be grouped by and filtered by. one list, so whatever does one does both
export const CHAT_FACETS = [
  { id: 'project', title: 'Project' },
  { id: 'status', title: 'Status' },
  { id: 'machine', title: 'Machine' },
  { id: 'provider', title: 'Provider' },
  { id: 'model', title: 'Model' },
  { id: 'account', title: 'Account' },
] as const

export type ChatFacetId = (typeof CHAT_FACETS)[number]['id']
export type FacetValue = { id: string; name: string }
// the values picked for each facet: any of them within a facet, all of the facets together
export type ChatFilters = Readonly<Partial<Record<ChatFacetId, readonly string[]>>>
export type ReadChatFacet = (facet: ChatFacetId, card: OverviewCard) => FacetValue

const NEEDS_YOU = { id: 'needs-you', name: 'Needs you' }
const REVIEW = { id: 'review', name: 'Ready to review' }
const WORKING = { id: 'working', name: 'Working' }
const DONE = { id: 'done', name: 'Done' }
export const CHAT_STATUSES: readonly FacetValue[] = [NEEDS_YOU, REVIEW, WORKING, DONE]

const named = (name: string): FacetValue => ({ id: name, name })

const READ: Record<Exclude<ChatFacetId, 'status'>, (card: OverviewCard) => FacetValue> = {
  project: (card) => ({ id: card.workspaceGroupKey, name: card.projectName || 'No project' }),
  machine: ({ machine, session }) => ({
    id: session.machine_id ?? '',
    name: machine?.label || session.machine_id || 'No machine',
  }),
  provider: (card) => named(sessionCompany(card.session)),
  model: (card) => named(sessionModel(card.session)),
  account: (card) => named(sessionAccountName(card.session) ?? 'No account'),
}

// what a family needs most first
const STATUS_RANK = [NEEDS_YOU, WORKING, REVIEW, DONE]

// a chat and its helpers share one status: what the family needs most
function familyStatuses(cards: readonly OverviewCard[], attention: readonly AttentionEntry[]): Map<string, FacetValue> {
  const kinds = new Map(attention.map(({ card, kind }) => [card.sessionId, kind]))
  const parents = overviewParents(cards)
  for (const { sessionId, session } of cards) {
    const owner = session.workflow?.owner_session_id
    if (owner && !parents.get(sessionId)) parents.set(sessionId, owner)
  }
  const rootOf = (id: string) => {
    const seen = new Set([id])
    for (let parent = parents.get(id); parent && parents.has(parent) && !seen.has(parent); parent = parents.get(id)) {
      seen.add(parent)
      id = parent
    }
    return id
  }
  const roots = new Map(cards.map(({ sessionId }) => [sessionId, rootOf(sessionId)]))
  const families = new Map<string, FacetValue>()
  for (const card of cards) {
    const root = roots.get(card.sessionId)!
    const kind = kinds.get(card.sessionId)
    const own = kind && kind !== 'finished' ? NEEDS_YOU
      : card.status === 'working' || card.attentionStatus === 'watching' ? WORKING
      : root === card.sessionId && (kind || card.hasUnseenMessage) ? REVIEW
      : DONE
    const current = families.get(root) ?? DONE
    if (STATUS_RANK.indexOf(own) < STATUS_RANK.indexOf(current)) families.set(root, own)
  }
  return new Map(cards.map(({ sessionId }) => [sessionId, families.get(roots.get(sessionId)!) ?? DONE]))
}

export function readChatFacets(cards: readonly OverviewCard[], attention: readonly AttentionEntry[] = []): ReadChatFacet {
  const statuses = familyStatuses(cards, attention)
  return (facet, card) => (facet === 'status' ? statuses.get(card.sessionId) ?? DONE : READ[facet](card))
}

// statuses keep their own order, everything else is by name
export function compareFacetValues(facet: ChatFacetId, a: FacetValue, b: FacetValue): number {
  if (facet !== 'status') return a.name.localeCompare(b.name)
  const at = (value: FacetValue) => CHAT_STATUSES.findIndex(({ id }) => id === value.id)
  return at(a) - at(b)
}

export function facetOptions(facet: ChatFacetId, cards: readonly OverviewCard[], read = readChatFacets(cards)): FacetValue[] {
  if (facet === 'status') return [...CHAT_STATUSES]
  const options = new Map<string, FacetValue>()
  for (const card of cards) {
    if (card.pinned) continue
    const value = read(facet, card)
    options.set(value.id, value)
  }
  return [...options.values()].sort((a, b) => compareFacetValues(facet, a, b))
}

export const hasChatFilters = (filters: ChatFilters) => CHAT_FACETS.some(({ id }) => filters[id]?.length)

export function toggleChatFilter(filters: ChatFilters, facet: ChatFacetId, value: string): ChatFilters {
  const picked = filters[facet] ?? []
  return { ...filters, [facet]: picked.includes(value) ? picked.filter((id) => id !== value) : [...picked, value] }
}

// a match keeps the chats above and below it, so a helper never loses its lead
export function filterChats(cards: OverviewCard[], filters: ChatFilters, read: ReadChatFacet = readChatFacets(cards)): OverviewCard[] {
  let kept = cards
  for (const { id: facet } of CHAT_FACETS) {
    const picked = filters[facet]
    if (!picked?.length) continue
    const matches = kept.filter((card) => picked.includes(read(facet, card).id)).map((card) => card.sessionId)
    const families = retainOverviewFamilies(kept, new Set(matches))
    kept = kept.filter((card) => card.pinned || families.has(card.sessionId))
  }
  return kept
}
