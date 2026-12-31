import { SlackSocket, slackApi, type SlackEnvelope } from './slack-transport'

import { slackBindings, type SlackAccountConfig } from './config'
import { parseAnswerButton, type AnswerButton } from './protocol'
import { MessengerStateStore, type MessengerRoute } from './state'
import type { RecentMessage } from './team-machine'

export type SlackIdentity = { userId: string; botId: string }
export type { SlackEnvelope } from './slack-transport'
// who hears a message is still to be decided when a channel has routes, or they are not read yet
export type ChannelRouting = { routes?: Map<string, string | undefined>; scripted?: boolean }

const RECENT = 6
const spokenSubtype = (subtype: unknown) => subtype === undefined || subtype === 'bot_message' || subtype === 'file_share' || subtype === 'thread_broadcast'

function slackFiles(value: unknown) {
  return (Array.isArray(value) ? value : []).flatMap((file: unknown) => {
    const url = record(file) && (file.url_private_download ?? file.url_private)
    return record(file) && typeof url === 'string' ? [{ name: typeof file.name === 'string' ? file.name : 'file', url }] : []
  })
}

export function slackRoute(account: SlackAccountConfig, self: SlackIdentity, body: unknown, scripted = false): (Omit<MessengerRoute, 'status'> & { appMention: boolean }) | null {
  if (!record(body) || !record(body.event) || !Array.isArray(body.authorizations)) return null
  const authorized = body.authorizations.some((authorization) =>
    record(authorization) && authorization.team_id === account.teamId &&
    authorization.user_id === self.userId && authorization.is_bot === true,
  )
  if (!authorized) return null
  const event = body.event
  if ((event.type !== 'message' && event.type !== 'app_mention') || typeof event.channel !== 'string') return null
  if (account.owner) {
    if (event.type !== 'message' || event.channel_type !== 'im' || !/^D[A-Z0-9]+$/.test(event.channel) || event.user !== account.owner || event.bot_id) return null
  } else if (!/^[CG][A-Z0-9]+$/.test(event.channel)) return null
  if (!spokenSubtype(event.subtype)) return null
  if (event.user === self.userId || event.bot_id === self.botId) return null
  const authorTeamId = typeof event.user_team === 'string' ? event.user_team :
    record(event.bot_profile) && typeof event.bot_profile.team_id === 'string' ? event.bot_profile.team_id :
      typeof event.team_id === 'string' ? event.team_id :
        typeof event.source_team === 'string' ? event.source_team :
          typeof event.team === 'string' ? event.team :
            body.is_ext_shared_channel !== true && typeof body.team_id === 'string' ? body.team_id : undefined
  if (!authorTeamId || !/^T[A-Z0-9]+$/.test(authorTeamId)) return null
  if (account.owner && authorTeamId !== account.teamId) return null
  const authorId = typeof event.user === 'string' ? event.user : typeof event.bot_id === 'string' ? event.bot_id : undefined
  if (!authorId || !/^[UWB][A-Z0-9]+$/.test(authorId) || typeof event.text !== 'string' || event.text.length > 30_000) return null
  // only a channel's own function is given files
  const files = scripted ? slackFiles(event.files) : []
  if (!event.text.trim() && !files.length) return null
  if (!slackTimestamp(event.ts)) return null
  const threadId = event.thread_ts ?? event.ts
  if (!slackTimestamp(threadId)) return null
  return {
    accountId: account.id,
    platform: 'slack',
    appMention: event.type === 'app_mention' || event.text.includes(`<@${self.userId}>`),
    authorTeamId,
    authorId,
    channelId: event.channel,
    clientMessageId: `messenger:slack:${account.id}:${event.channel}:${event.ts}`,
    createdAtMs: Date.now(),
    messageId: event.ts,
    threadId,
    inboundText: event.text,
    ...(files.length ? { files } : {}),
  }
}

function slackAnswerRoute(account: SlackAccountConfig, body: unknown): Omit<MessengerRoute, 'status'> | null {
  if (!account.owner || !record(body) || body.type !== 'block_actions' ||
    !record(body.team) || body.team.id !== account.teamId ||
    !record(body.user) || body.user.id !== account.owner ||
    !record(body.channel) || typeof body.channel.id !== 'string' || !/^D[A-Z0-9]+$/.test(body.channel.id) ||
    !record(body.container) || body.container.type !== 'message' || body.container.channel_id !== body.channel.id ||
    !Array.isArray(body.actions) || body.actions.length !== 1) return null
  const action: unknown = body.actions[0]
  if (!record(action) || action.type !== 'button' ||
    typeof action.action_id !== 'string' || !/^answer-\d+$/.test(action.action_id) ||
    !slackTimestamp(action.action_ts) || !slackTimestamp(body.container.message_ts)) return null
  const answer = parseAnswerButton(action.value)
  if (!answer) return null
  return {
    accountId: account.id,
    platform: 'slack',
    sessionReference: account.session,
    authorTeamId: account.teamId,
    authorId: account.owner,
    channelId: body.channel.id,
    clientMessageId: `messenger:slack:${account.id}:${body.channel.id}:${action.action_ts}`,
    createdAtMs: Date.now(),
    messageId: action.action_ts,
    threadId: body.container.message_ts,
    inboundText: answer,
  }
}

async function slackRoutes(account: SlackAccountConfig, self: SlackIdentity, body: unknown, state: MessengerStateStore, routing?: ChannelRouting) {
  const message = slackRoute(account, self, body, routing?.scripted)
  if (!message) return []
  const { appMention, ...route } = message
  const bindings = slackBindings(account, route.channelId)
  const bots = bindings.filter((b) => b.mention)
  const reply = route.threadId !== route.messageId && bots.length > 0
  const participants = reply ? Object.values(state.state.routes).filter((r) =>
    r.accountId === route.accountId && r.channelId === route.channelId && r.threadId === route.threadId && r.status !== 'completed') : []
  const posts = reply ? await state.postedThreads() : {}
  const tags = new Set(Array.from(route.inboundText.matchAll(/(?<![\p{L}\p{N}_.@<+-])@([a-z0-9][a-z0-9_-]*)(?![\p{L}\p{N}_-])/giu), (m) => m[1]!.toLowerCase()))
  return bindings.flatMap(({ session, mention }) => {
    // a channel with its own agents already says who hears it
    if (routing && routing.routes?.size !== 0 && !account.channelAgents[route.channelId!]) {
      return [{ ...route, ...(appMention || account.owner ? { mentionsBot: true } : {}) }]
    }
    if (!mention) return [{ ...route, sessionReference: session }]
    // the app's native Slack mention is unambiguous only for a single named bot.
    const tagged = tags.has(mention) || (appMention && bots.length === 1)
    const joined = participants.some((r) => r.sessionReference === session && r.clientMessageId.endsWith(`:${mention}`)) ||
      (posts[`${account.id}:${route.channelId}:${route.threadId}:${mention}:${session}`] ?? 0) > Date.now()
    if (!tagged && !joined) return []
    return [{ ...route, sessionReference: session, clientMessageId: `${route.clientMessageId}:${mention}` }]
  })
}

export async function acceptSlackEnvelope(
  envelope: SlackEnvelope,
  account: SlackAccountConfig,
  self: SlackIdentity,
  state: MessengerStateStore,
  deliver: (route: MessengerRoute) => Promise<void>,
  resolveReply?: (text: string) => Promise<string | undefined>,
  routing?: ChannelRouting,
) {
  const answer = envelope.type === 'interactive' && slackAnswerRoute(account, envelope.body)
  const routes = envelope.type === 'events_api' ? await slackRoutes(account, self, envelope.body, state, routing) : answer ? [answer] : []
  const [first] = routes as Omit<MessengerRoute, 'status'>[]
  if (first && envelope.type === 'events_api' && !state.state.routes[first.clientMessageId]) {
    const reply = account.owner ? await resolveReply?.(first.inboundText) : undefined
    if (reply) Object.assign(first, { inboundText: reply, sessionReference: account.session })
  }
  if (routes.length) await state.beginInbound(...routes)
  await envelope.ack()
  await Promise.all(routes.map(async ({ clientMessageId }) => {
    const stored = state.state.routes[clientMessageId]
    if (stored?.status === 'pending') await deliver(stored)
  }))
}

export async function startSlack(
  account: SlackAccountConfig,
  state: MessengerStateStore,
  deliver: (route: MessengerRoute) => Promise<void>,
  resolveReply: (text: string) => Promise<string | undefined>,
  routing: ChannelRouting,
) {
  const identity = await slackApi(account.botToken, 'auth.test')
  if (identity.team_id !== account.teamId || !identity.user_id || !identity.bot_id) {
    throw new Error('Slack token does not match the configured installation')
  }
  const self = { userId: identity.user_id as string, botId: identity.bot_id as string }
  const socket = new SlackSocket(account.appToken, (envelope) =>
    acceptSlackEnvelope(envelope, account, self, state, deliver, resolveReply, routing).catch(() => {
      console.error(`[team-machine messenger] Slack ${account.id}: inbound not accepted; inspect local queue and binding`)
    }), () => console.error(`[team-machine messenger] Slack ${account.id}: transport error`))
  try {
    await socket.start()
  } catch {
    await socket.disconnect()
    throw new Error('Slack Socket Mode connection failed')
  }
  let ownerChannel: string | undefined
  const privateChannel = async () => {
    if (ownerChannel) return ownerChannel
    if (!account.owner) throw new Error('Slack account needs a private chat')
    const result = await slackApi(account.botToken, 'conversations.open', { users: account.owner })
    const id = result.channel?.id
    if (!id || !/^D[A-Z0-9]+$/.test(id)) throw new Error('Slack did not open a private DM')
    ownerChannel = id
    return id
  }
  return {
    socket,
    recent: (route: MessengerRoute) => slackRecent(account.botToken, self, route),
    async postPrivate(text: string, file?: { name: string; bytes: ArrayBuffer }, thread?: string, buttons: AnswerButton[] = []) {
      const channel = await privateChannel()
      if (file) {
        const upload = await slackApi(account.botToken, 'files.getUploadURLExternal', { filename: file.name, length: file.bytes.byteLength })
        if (typeof upload.upload_url !== 'string' || typeof upload.file_id !== 'string') throw new Error('Slack upload URL missing')
        const response = await fetch(upload.upload_url, { method: 'POST', body: file.bytes, redirect: 'error', signal: AbortSignal.timeout(30_000) })
        if (!response.ok) throw new Error(`Slack file upload failed (HTTP ${response.status})`)
        await slackApi(account.botToken, 'files.completeUploadExternal', { files: [{ id: upload.file_id }], channel_id: channel, initial_comment: text })
      } else {
        let blocks: object[] | undefined;
        if (buttons.length > 0) {
          blocks = []
          const characters = Array.from(text)
          for (let start = 0; start < characters.length; start += 3000) {
            blocks.push({ type: 'section', text: { type: 'plain_text', text: characters.slice(start, start + 3000).join('') } })
          }
          for (let start = 0; start < buttons.length; start += 25) {
            blocks.push({ type: 'actions', elements: buttons.slice(start, start + 25).map((button, index) => ({
              type: 'button',
              action_id: `answer-${start + index}`,
              text: { type: 'plain_text', text: Array.from(button.label).slice(0, 75).join('') },
              value: button.value,
            })) })
          }
        }
        await slackApi(account.botToken, 'chat.postMessage', { channel, text, blocks, thread_ts: thread, mrkdwn: false, unfurl_links: false, unfurl_media: false });
      }
    },
  }
}

// the messages just before this one: of its thread, or of the channel when it starts one
export async function slackRecent(token: string, self: SlackIdentity, route: MessengerRoute, base?: string): Promise<RecentMessage[]> {
  const inThread = route.threadId !== route.messageId
  const result = await slackApi(token, inThread ? 'conversations.replies' : 'conversations.history', new URLSearchParams({
    channel: route.channelId!, latest: route.messageId, inclusive: 'false',
    // a thread is read from its start, a channel from its end
    ...(inThread ? { ts: route.threadId, limit: '1000' } : { limit: '20' }),
  }), base)
  const listed: unknown[] = Array.isArray(result.messages) ? result.messages : []
  const messages = listed.filter((message): message is Record<string, any> =>
    record(message) && spokenSubtype(message.subtype) && typeof message.text === 'string' && !!message.text &&
    slackTimestamp(message.ts) && Number(message.ts) < Number(route.messageId))
  return messages.sort((a, b) => Number(a.ts) - Number(b.ts)).slice(-RECENT).map((message) => ({
    author: message.user === self.userId || message.bot_id === self.botId ? 'bot' : String(message.user ?? message.bot_id ?? 'unknown'),
    text: message.text,
    secondsBefore: Math.round(Number(route.messageId) - Number(message.ts)),
  }))
}

function slackTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32 && /^\d+\.\d+$/.test(value)
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
