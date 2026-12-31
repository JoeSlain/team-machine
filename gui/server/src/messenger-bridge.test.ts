import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { deliverInbound } from './messenger-bridge'
import { MessengerStateStore } from './messenger/state'
import type { TeamMachineClient } from './messenger/team-machine'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })))
})

type Runtime = Parameters<typeof deliverInbound>[1]

// synthetic daemon ingress: no network, a stubbed client and a real store.
async function setup(status: string, sessionId?: string) {
  const root = await mkdtemp(join(tmpdir(), 'team-machine-messenger-offline.'))
  roots.push(root)
  const state = await MessengerStateStore.open(join(root, 'state.json'))
  const clientMessageId = `messenger:telegram:acct:${status}`
  await state.beginInbound({
    accountId: 'acct',
    clientMessageId,
    createdAtMs: Date.now(),
    inboundText: 'flag answer',
    messageId: `m-${status}`,
    sessionReference: 'project:triumph',
    platform: 'telegram',
    threadId: 'th1',
  })
  const runtime = {
    account: { id: 'acct', platform: 'telegram', session: 'project:triumph', allowedChatIds: ['-100'], allowedUserIds: ['1'] },
    ready: true,
    routes: new Map(),
    deciding: new Map(),
  } as unknown as Runtime
  let accepts = 0
  const realAccept = state.acceptInbound.bind(state)
  state.acceptInbound = (async (id: string) => {
    accepts++
    return realAccept(id)
  }) as typeof state.acceptInbound
  const client = {
    send: async () => ({ status, reason: 'lease lapsed', sessionId }),
  } as unknown as TeamMachineClient
  return { state, runtime, client, route: () => state.state.routes[clientMessageId]!, accepts: () => accepts }
}

describe('messenger offline-queue delivery', () => {
  test('pending_offline binds the canonical target and accepts exactly once', async () => {
    const { state, runtime, client, route, accepts } = await setup('pending_offline', 's-canonical')
    await deliverInbound(client, runtime, route(), state, new Map())
    expect(route().status).toBe('accepted')
    expect(route().sessionId).toBe('s-canonical')
    expect(runtime.resolvedSessionId).toBe('s-canonical')
    expect(accepts()).toBe(1)
    // an accepted route leaves the retry queue, so the 30s retry never
    // re-sends an already accepted message.
    expect(state.pendingInboundRoutes()).toHaveLength(0)
  })

  test.each(['offline', 'bogus_future_status'])('%s stays pending on the retry route', async (status) => {
    const { state, runtime, client, route, accepts } = await setup(status)
    await deliverInbound(client, runtime, route(), state, new Map())
    expect(route().status).toBe('pending')
    expect(state.pendingInboundRoutes()).toHaveLength(1)
    expect(accepts()).toBe(0)
  })

  const message = (id: string, threadId: string, inboundText: string, authorId = '1') =>
    ({ accountId: 'acct', authorId, clientMessageId: id, createdAtMs: Date.now(), inboundText, messageId: id, platform: 'telegram' as const, threadId, mentionsBot: true })

  test('a routed message reaches its agent, its thread follows, and a failed choice uses the usual session', async () => {
    const { state, runtime, client } = await setup('delivered', 's-docs')
    runtime.routes = new Map([['global:docs', undefined]])
    let choose = async (): Promise<string | null> => 'global:docs'
    client.chooseRoute = () => choose()
    const hears = async (id: string, threadId: string, text: string) => {
      await state.beginInbound(message(id, threadId, text))
      await deliverInbound(client, runtime, state.state.routes[id]!, state, new Map())
      expect(state.state.routes[id]!.status).toBe('accepted')
      return state.state.routes[id]!.sessionReference
    }
    expect(await hears('c1', 'telegram:1:docs', 'the install page 404s')).toBe('global:docs')
    expect(runtime.routes.get('global:docs')).toBe('s-docs')
    choose = async () => { throw new Error('model down') }
    expect(await hears('c2', 'telegram:1:docs', 'and on mobile too')).toBe('global:docs')
    expect(await hears('c3', 'telegram:1:other', 'hello')).toBe('project:triumph')
    choose = async () => 'global:not-listed'
    expect(await hears('c4', 'telegram:1:third', 'hello')).toBe('project:triumph')
  })

  test("a channel's own function hears every message, can choose nobody, and is asked again when the daemon is away", async () => {
    const { state, runtime, client } = await setup('delivered', 's-web')
    runtime.scripted = true
    runtime.routes = new Map([['project:triumph', undefined]])
    const asked: Parameters<TeamMachineClient['chooseRoute']>[2][] = []
    let answer = async (): Promise<string | null> => 'web-bot'
    client.chooseRoute = (_account, _id, request) => { asked.push(request); return answer() }
    const deliver = async (id: string, text: string, authorId?: string) => {
      await state.beginInbound(message(id, 'telegram:1', text, authorId))
      await deliverInbound(client, runtime, state.state.routes[id]!, state, new Map())
      return state.state.routes[id]!
    }
    expect(await deliver('m1', 'the page is down\n\n[This message came from Telegram direct message from @a. Reply with @user.]')).toMatchObject({ status: 'accepted', sessionReference: 'web-bot', sessionId: 's-web' })
    answer = async () => null
    expect(await deliver('m2', 'thanks', '2')).toMatchObject({ status: 'completed' })
    expect(asked[1]).toEqual({ channel: '1', thread: 'telegram:1', author: '2', text: 'thanks', files: [], mentionsBot: true, recent: [{ author: '1', text: 'the page is down', secondsBefore: 0 }] })
    answer = async () => { throw new Error('daemon restarting') }
    expect(await deliver('m3', 'still down')).toMatchObject({ status: 'pending' })
    expect(state.state.routes.m3!.sessionReference).toBeUndefined()
    answer = async () => 'web-bot'
    expect(await deliver('m3', '')).toMatchObject({ status: 'accepted', sessionReference: 'web-bot' })
  })
})
