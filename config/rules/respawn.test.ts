import { expect, test } from 'bun:test'
import { decideRespawnPolicy, type RespawnPolicyRequest, type RespawnPolicyState } from './respawn'

const state = (extra: Partial<RespawnPolicyState> = {}): RespawnPolicyState => ({
  session_id: 's1',
  session_state: 'idle',
  has_conversation_turns: true,
  actor_kind: 'agent_session',
  speaks_for_a_person: false,
  handoff: false,
  before: { model: 'sonnet', model_rank: 2, account: 'work', provider: 'claude' },
  after: { model: 'sonnet', model_rank: 2, account: 'work', provider: 'claude', inherited_successor: false },
  ...extra,
})

const req = (extra: Partial<RespawnPolicyRequest> = {}): RespawnPolicyRequest => ({
  operation: 'respawn_policy',
  confirm_model_change: false,
  has_account_authority: false,
  ...extra,
})

test('agent respawns require explicit confirmation for model or same-provider account changes unless wedged or human', () => {
  expect(
    decideRespawnPolicy(
      state({ after: { model: 'opus', model_rank: 3, account: 'work', provider: 'claude', inherited_successor: false } }),
      req(),
    ),
  ).toMatchObject({ decision: 'deny' })
  expect(
    decideRespawnPolicy(
      state({ after: { model: 'opus', model_rank: 3, account: 'work', provider: 'claude', inherited_successor: false } }),
      req({ confirm_model_change: true }),
    ),
  ).toMatchObject({ decision: 'allow' })

  expect(
    decideRespawnPolicy(
      state({ after: { model: 'sonnet', model_rank: 2, account: 'oss', provider: 'claude', inherited_successor: false } }),
      req(),
    ),
  ).toMatchObject({ decision: 'deny' })
  expect(
    decideRespawnPolicy(
      state({
        session_state: 'limit_wedged',
        after: { model: 'sonnet', model_rank: 2, account: 'oss', provider: 'claude', inherited_successor: false },
      }),
      req(),
    ),
  ).toMatchObject({ decision: 'allow' })
})
