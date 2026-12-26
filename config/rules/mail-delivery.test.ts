import { expect, test } from 'bun:test'
import { decideMailDelivery, type MailDeliveryRequest, type MailDeliveryState } from './mail-delivery'

const baseState = (): MailDeliveryState => ({
  now_ms: 1_000,
  recipient: {
    id: 's1',
    slug: 'lead',
    agent: null,
    model: null,
    effort: null,
    state: 'idle',
    parent_id: null,
    human_launched: false,
    chat_throttle_ms: null,
    throttle_interval_ms: 60_000,
    configured_inbox: null,
    any_turn_seen: true,
    queued: 0,
    active_child_models: [],
  },
  sender: {
    origin: 'agent',
    source: null,
    id: 's2',
    slug: 'worker',
    agent: null,
    model: null,
    effort: null,
    is_ancestor: false,
    is_coordinator: false,
    in_reply_window: false,
  },
})

const req = (extra: Partial<MailDeliveryRequest> = {}): MailDeliveryRequest => ({
  operation: 'mail_delivery',
  priority: 'regular',
  automated: false,
  body_prefix: 'status update',
  ...extra,
})

test('regular agent mail throttles or waits for next wake, while priority and ancestor mail deliver immediately', () => {
  expect(decideMailDelivery(baseState(), req())).toMatchObject({ action: 'throttle', interval_ms: 60_000 })
  expect(decideMailDelivery(baseState(), req({ priority: 'priority' }))).toMatchObject({ action: 'immediate' })

  const ancestor = baseState()
  ancestor.sender.is_ancestor = true
  expect(decideMailDelivery(ancestor, req())).toMatchObject({ action: 'immediate' })

  const nextWake = baseState()
  nextWake.recipient.configured_inbox = { interval_ms: 120_000, release: 'next_wake' }
  expect(decideMailDelivery(nextWake, req())).toMatchObject({ action: 'next_wake' })
})
