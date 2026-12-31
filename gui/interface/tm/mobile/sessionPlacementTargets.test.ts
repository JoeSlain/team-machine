import { describe, expect, test } from 'bun:test'
import { fakeSession } from '~/features/tm/testRows'
import { descendantSessionIds, invalidParentIds } from './sessionPlacementTargets'

describe('descendantSessionIds', () => {
  test('collects the whole subtree across levels', () => {
    const sessions = [
      fakeSession('root'),
      fakeSession('child', { parent_id: 'root' }),
      fakeSession('grandchild', { parent_id: 'child' }),
      fakeSession('other'),
    ]
    expect([...descendantSessionIds('root', sessions)].sort()).toEqual(['child', 'grandchild'])
    expect([...descendantSessionIds('child', sessions)]).toEqual(['grandchild'])
    expect([...descendantSessionIds('other', sessions)]).toEqual([])
  })

  test('ignores cycles outside the selected subtree', () => {
    const sessions = [
      fakeSession('loopy', { parent_id: 'loopy' }),
      fakeSession('a', { parent_id: 'b' }),
      fakeSession('b', { parent_id: 'a' }),
      fakeSession('leaf', { parent_id: 'a' }),
    ]
    expect([...descendantSessionIds('root', sessions)]).toEqual([])
    expect([...descendantSessionIds('a', sessions)].sort()).toEqual(['b', 'leaf'])
  })
})

describe('invalidParentIds', () => {
  const sessions = [
    fakeSession('lead'),
    fakeSession('a', { parent_id: 'lead' }),
    fakeSession('b', { parent_id: 'lead' }),
    fakeSession('b-child', { parent_id: 'b' }),
    fakeSession('other'),
    fakeSession('sidecar', { kind: 'summarizer' }),
    fakeSession('dead', { state: 'exited', exited_at_ms: 10 }),
  ]

  test('rules out the moved chats, their subtrees, closed chats and the parent they share', () => {
    expect([...invalidParentIds(['a', 'b'], sessions)].sort()).toEqual(['a', 'b', 'b-child', 'dead', 'lead', 'sidecar'])
  })

  test('keeps a parent that only some of them are under', () => {
    expect(invalidParentIds(['a', 'other'], sessions).has('lead')).toBe(false)
  })
})
