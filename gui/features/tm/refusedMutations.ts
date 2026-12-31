import type { ApiWsEvent } from './api'

type Refused = (error: { message: string }) => void
const waiting = new Map<string, Refused>()

// the service accepts a change before it does the work, so a refusal comes later as a live event
export function awaitRefusal(mutation: string, id: string, refused: Refused) {
  waiting.set(`${mutation}:${id}`, refused)
}

export function reportRefusal(frame: ApiWsEvent) {
  if (frame.type !== 'mutation.failed') return
  const { mutation, client_message_id, message } = frame as typeof frame & { mutation: string; client_message_id?: string; message: string }
  const key = `${mutation}:${client_message_id}`
  waiting.get(key)?.({ message })
  waiting.delete(key)
}
