import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SlackSocket } from './slack-transport'

import type { SlackAccountConfig } from './config'
import { acceptSlackEnvelope, slackRecent, slackRoute } from './slack'
import { MessengerStateStore, type MessengerRoute } from './state'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })))
})

const account: SlackAccountConfig = {
  id: 'triumph', platform: 'slack', session: 'project:triumph',
  botToken: 'xoxb-test', appToken: 'xapp-test',
  teamId: 'TWORKSPACE', allowChannelPosts: false, channelAgents: {},
}
const self = { userId: 'UWORKSPACEBOT', botId: 'BWORKSPACEBOT' }
const body = {
  authorizations: [{ team_id: 'TWORKSPACE', user_id: 'UWORKSPACEBOT', is_bot: true }],
  event: { type: 'message', channel: 'CPARTNER', team: 'TTRIUMPH', bot_id: 'BTRIUMPH', subtype: 'bot_message', ts: '100.001', text: 'Here is the repro' },
}

async function store() {
  const root = await mkdtemp(join(tmpdir(), 'team-machine-slack.'))
  roots.push(root)
  const path = join(root, 'state.json')
  return { path, state: await MessengerStateStore.open(path) }
}

describe('Slack Connect ingress authority and durability', () => {
  test('only the configured owner can reach a private DM account', () => {
    const owner = 'UOWNER'
    const privateAccount = { ...account, owner }
    const direct = { ...body, event: { type: 'message', text: 'answer question yes', channel: 'DPRIVATE', channel_type: 'im', user: owner, team: account.teamId, ts: '100.001' } }
    expect(slackRoute(privateAccount, self, direct)?.authorId).toBe(owner)
    expect(slackRoute(account, self, direct)).toBeNull()
    expect(slackRoute(privateAccount, self, { ...direct, event: { ...direct.event, user: 'UGUEST' } })).toBeNull()
    expect(slackRoute(privateAccount, self, { ...direct, event: { ...direct.event, channel: 'CSHARED' } })).toBeNull()
    expect(slackRoute(privateAccount, self, { ...direct, event: { ...direct.event, user_team: 'TEXTERNAL' } })).toBeNull()
  })

  test("a channel's own function gets files, tags and the messages before", async () => {
    const { state } = await store()
    const event = { type: 'message', subtype: 'file_share', ts: '100.001', thread_ts: '90.001', text: '', user: 'UPARTNER', team: 'TPARTNER', channel: 'CPARTNER', files: [{ name: 'log.txt', url_private_download: 'https://files.slack.com/log.txt' }] }
    const send = (more: object, scripted: boolean) => {
      const heard: MessengerRoute[] = []
      return acceptSlackEnvelope({ type: 'events_api', body: { ...body, event: { ...event, ...more } }, ack: async () => {} }, account, self, state,
        async (route) => { heard.push(route) }, undefined, { scripted, routes: new Map([[account.session, undefined]]) }).then(() => heard)
    }
    expect(await send({}, false)).toEqual([])
    const [file] = await send({}, true)
    expect(file).toMatchObject({ inboundText: '', files: [{ name: 'log.txt', url: 'https://files.slack.com/log.txt' }] })
    expect([file!.sessionReference, file!.mentionsBot]).toEqual([undefined, undefined])
    expect((await send({ ts: '101.001', text: '<@UWORKSPACEBOT> look' }, true))[0]!.mentionsBot).toBe(true)

    const asked: string[] = []
    const server = Bun.serve({ port: 0, async fetch(request) {
      asked.push(`${new URL(request.url).pathname} ${new URLSearchParams(await request.text()).get('ts')}`)
      const messages = Array.from({ length: 8 }, (_, n) => ({ ts: `${91 + n}.001`, user: 'UPARTNER', text: `m${n}` }))
      return Response.json({ ok: true, messages: [...messages, { ts: '99.001', user: 'UWORKSPACEBOT', text: 'on it' }, { ts: '99.5', subtype: 'channel_join', user: 'UX', text: 'joined' }, { ts: '100.001', user: 'UPARTNER', text: 'itself' }] })
    } })
    try {
      const recent = await slackRecent('xoxb-test', self, file!, `${server.url}`)
      expect(asked).toEqual(['/conversations.replies 90.001'])
      expect(recent.map((m) => m.text)).toEqual(['m3', 'm4', 'm5', 'm6', 'm7', 'on it'])
      expect(recent.at(-1)).toEqual({ author: 'bot', text: 'on it', secondsBefore: 1 })
    } finally {
      await server.stop(true)
    }
  })

  test('shares a channel with an inbox but wakes each named bot only for tags and its threads', async () => {
    const { state, path } = await store()
    const inbox = { session: account.session }
    const lead = { session: 'p123', mention: 'launch-lead' }
    const bindings = [inbox, lead, { session: 'global:docs', mention: 'docs' }]
    const shared = { ...account, channelAgents: { CPARTNER: bindings } }
    async function send(ts: string, text: string, thread_ts?: string, type = 'message') {
      const event = { type, ts, text, thread_ts, user: 'UPARTNER', team: 'TPARTNER', channel: 'CPARTNER' }
      const targets: string[] = []
      await acceptSlackEnvelope({ type: 'events_api', body: { ...body, event }, ack: async () => {} }, shared, self, state, async (route) => {
        targets.push(route.sessionReference!)
        await state.acceptInbound(route.clientMessageId)
      })
      return targets
    }
    expect(await send('1.1', 'hello, a@launch-lead.com @launch-leader')).toEqual([inbox.session])
    expect(await send('1.2', 'hello @Launch-Lead!')).toEqual([inbox.session, lead.session])
    expect(await send('1.3', 'follow-up', '1.2')).toEqual([inbox.session, lead.session])
    expect(await send('1.4', 'other thread', '1.1')).toEqual([inbox.session])
    expect(await send('1.5', '<@UWORKSPACEBOT> @docs')).toEqual([inbox.session, 'global:docs'])
    bindings.pop()
    expect(await send('1.6', '<@UWORKSPACEBOT> hello')).toEqual([inbox.session, lead.session])
    expect(await send('1.6', 'hello', undefined, 'app_mention')).toEqual([])
    expect(await send('1.7', 'hello', undefined, 'app_mention')).toEqual([inbox.session, lead.session])
    await writeFile(join(path, '..', 'messenger-threads.json'), JSON.stringify({ 'triumph:CPARTNER:2.0:launch-lead:p123': Date.now() + 60000 }))
    expect(await send('2.1', 'reply to an outbound post', '2.0')).toEqual([inbox.session, lead.session])
    lead.session = 'p456'
    expect(await send('2.2', 'after rebind', '2.0')).toEqual([inbox.session])
    const ignored = { ...account, ignoreInboundChannels: ['CPARTNER'] }
    const delivered: string[] = []
    let acked = false
    await acceptSlackEnvelope(
      { type: 'events_api', body: { ...body, event: { type: 'message', ts: '3.1', text: 'routed externally', user: 'UPARTNER', team: 'TPARTNER', channel: 'CPARTNER' } }, ack: async () => { acked = true } },
      ignored, self, state, async (route) => { delivered.push(route.sessionReference!) },
    )
    expect(acked).toBe(true)
    expect(delivered).toEqual([])
  })

  test.each(['bot_message', 'file_share'])('Socket Mode transport persists a %s message before ACK', async (subtype) => {
    const { path, state } = await store()
    let sendEvent: (() => void) | undefined
    let acknowledged: (() => void) | undefined
    let failed: ((error: unknown) => void) | undefined
    const result = new Promise<void>((resolve, reject) => { acknowledged = resolve; failed = reject })
    const server = Bun.serve({
      port: 0,
      fetch(request, server) {
        if (new URL(request.url).pathname === '/socket' && server.upgrade(request)) return
        return Response.json({ ok: true, url: `ws://127.0.0.1:${server.port}/socket` })
      },
      websocket: {
        open(socket) {
          socket.send(JSON.stringify({ type: 'hello' }))
          sendEvent = () => socket.send(JSON.stringify({ type: 'events_api', envelope_id: 'envelope-1', payload: { ...body, event: { ...body.event, subtype, files: [{ id: 'FSCREENSHOT' }] } } }))
        },
        async message(_socket, data) {
          try {
            expect(JSON.parse(String(data)).envelope_id).toBe('envelope-1')
            const disk = JSON.parse(await readFile(path, 'utf8'))
            expect(disk.routes['messenger:slack:triumph:CPARTNER:100.001'].status).toBe('pending')
            expect(disk.routes['messenger:slack:triumph:CPARTNER:100.001'].inboundText).toBe(body.event.text)
            acknowledged?.()
          } catch (error) { failed?.(error) }
        },
      },
    })
    const socket = new SlackSocket('xapp-fixture', (envelope) => {
      acceptSlackEnvelope(envelope, account, self, state, async () => {}).catch((error) => failed?.(error))
    }, undefined, `http://127.0.0.1:${server.port}/`)
    try {
      await socket.start()
      expect(sendEvent).toBeDefined()
      sendEvent?.()
      await result
    } finally {
      await socket.disconnect()
      server.stop(true)
    }
  })

  test.each(['bot_message', 'file_share'])('applies installation, channel, author and edit guards to %s messages', (subtype) => {
    const sample = { ...body, event: { ...body.event, subtype, files: [{ id: 'FSCREENSHOT' }] } }
    const route = slackRoute(account, self, sample)
    expect(route?.authorId).toBe('BTRIUMPH')
    expect(route?.clientMessageId).toBe('messenger:slack:triumph:CPARTNER:100.001')
    const connectedBot = { ...sample.event, team: account.teamId, bot_profile: { team_id: 'TTRIUMPH' } }
    expect(slackRoute(account, self, { ...sample, event: connectedBot })?.authorTeamId).toBe('TTRIUMPH')
    const otherChannel = slackRoute(account, self, { ...sample, event: { ...sample.event, channel: 'COTHER', team: 'TSUNSAMA' } })
    expect(otherChannel?.channelId).toBe('COTHER')
    expect(otherChannel?.clientMessageId).toBe('messenger:slack:triumph:COTHER:100.001')
    for (const event of [
      { ...sample.event, channel: 'D0123456789' },
      { ...sample.event, channel: undefined },
      { ...sample.event, team: 'tunknown' },
      { ...sample.event, team: undefined },
      { ...sample.event, bot_id: self.botId },
      { ...sample.event, user: self.userId },
      { ...sample.event, subtype: 'message_changed' },
      { ...sample.event, subtype: 'message_deleted' },
      { ...sample.event, text: '' },
      { ...sample.event, text: '   ' },
      { ...sample.event, bot_id: 'invalid' },
      { ...sample.event, ts: '1' + '0'.repeat(32) + '.1' },
      { ...sample.event, thread_ts: 'invalid' },
    ]) expect(slackRoute(account, self, { ...sample, event })).toBeNull()
    expect(slackRoute(account, self, { ...sample, authorizations: [{ team_id: 'TTRIUMPH', user_id: self.userId, is_bot: true }] })).toBeNull()
    expect(slackRoute(account, self, { ...sample, authorizations: [{ team_id: account.teamId, user_id: 'UOTHERBOT', is_bot: true }] })).toBeNull()
  })

  test('persists before ACK, deduplicates retries, and keeps unresolved 25-hour mail through restart', async () => {
    const { path, state } = await store()
    const order: string[] = []
    const envelope = {
      type: 'events_api', body,
      async ack() {
        const disk = JSON.parse(await readFile(path, 'utf8'))
        expect(disk.routes['messenger:slack:triumph:CPARTNER:100.001'].status).toBe('pending')
        order.push('ack')
      },
    }
    await acceptSlackEnvelope(envelope, account, self, state, async () => { order.push('delivery') })
    expect(order).toEqual(['ack', 'delivery'])
    const pending = state.pendingInboundRoutes()[0]!
    pending.createdAtMs -= 25 * 60 * 60 * 1000
    pending.sessionId = 'old-session'
    await state.flush()
    const restarted = await MessengerStateStore.open(path)
    expect(restarted.pendingInboundRoutes()).toHaveLength(1)
    expect(restarted.pendingInboundRoutes()[0]?.sessionReference).toBe(account.session)
    let deliveries = 0
    await acceptSlackEnvelope({ ...envelope, ack: async () => {} }, account, self, restarted, async (route) => {
      deliveries++
      await restarted.bindInbound(route.clientMessageId, 'replacement-session')
      await restarted.acceptInbound(route.clientMessageId)
    })
    await acceptSlackEnvelope({ ...envelope, ack: async () => {} }, account, self, restarted, async () => { deliveries++ })
    expect(deliveries).toBe(1)
    expect(restarted.state.routes[pending.clientMessageId]?.sessionId).toBe('replacement-session')
    const accepted = await MessengerStateStore.open(path)
    expect(accepted.state.routes[pending.clientMessageId]?.status).toBe('accepted')
    expect(accepted.state.routes[pending.clientMessageId]?.sessionId).toBe('replacement-session')
    const receipt = accepted.state.routes[pending.clientMessageId]!
    expect(receipt.acceptedAtMs).toBeGreaterThan(receipt.createdAtMs)
    receipt.acceptedAtMs! -= 8 * 24 * 60 * 60 * 1000
    await accepted.flush()
    const expired = await MessengerStateStore.open(path)
    expect(expired.state.routes[pending.clientMessageId]).toBeUndefined()
  })

  test('refuses queue capacity before ACK and preserves every pending route', async () => {
    const { state } = await store()
    const route = slackRoute(account, self, body)!
    for (let index = 0; index < 5000; index++) {
      const id = `pending-${index}`
      state.state.routes[id] = { ...route, clientMessageId: id, status: 'pending' }
    }
    let acknowledgements = 0
    let deliveries = 0
    await expect(acceptSlackEnvelope({ type: 'events_api', body, ack: async () => { acknowledgements++ } }, account, self, state, async () => { deliveries++ })).rejects.toThrow('queue is full')
    expect(acknowledgements).toBe(0)
    expect(deliveries).toBe(0)
    expect(state.pendingInboundRoutes()).toHaveLength(5000)
  })

  test('a failed durable write prevents ACK; the duplicate retries persistence before ACK', async () => {
    const { path, state } = await store()
    await rm(path)
    await mkdir(path)
    let acknowledgements = 0
    const envelope = { type: 'events_api', body, ack: async () => { acknowledgements++ } }
    await expect(acceptSlackEnvelope(envelope, account, self, state, async () => {})).rejects.toThrow()
    expect(acknowledgements).toBe(0)
    await rm(path, { recursive: true })
    await acceptSlackEnvelope(envelope, account, self, state, async () => {})
    expect(acknowledgements).toBe(1)
    const restarted = await MessengerStateStore.open(path)
    expect(restarted.pendingInboundRoutes()).toHaveLength(1)
  })

  test('ordinary and marked activity never becomes a Slack reply', async () => {
    const { state } = await store()
    const route = slackRoute(account, self, body)!
    await state.beginInbound(route)
    await state.bindInbound(route.clientMessageId, 'current-session')
    await state.acceptInbound(route.clientMessageId)
    state.handleFrame({ type: 'turn.start', session_id: 'current-session', turn_id: 'turn-1' })
    state.handleFrame({ type: 'activity.user_message', session_id: 'current-session', turn_id: 'turn-1', message_id: route.clientMessageId })
    expect(state.handleFrame({ type: 'activity.assistant_message', session_id: 'current-session', turn_id: 'turn-1', text: '@user secret internal output' })).toEqual([])
    expect(state.pendingReplies()).toEqual([])
    await state.flush()
  })
})
