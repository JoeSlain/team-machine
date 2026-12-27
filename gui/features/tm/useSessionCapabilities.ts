import { useAgentCatalog } from './useAgentCatalog'
import type { SessionRow } from './zeroSchema'

// what the agent behind a chat can do, as the chat's own machine reports it
export function useSessionCapabilities(session: SessionRow | undefined) {
  const { catalog } = useAgentCatalog(session?.machine_id ?? undefined, session?.project_id ?? undefined)
  const agent = catalog.provider_capabilities?.harness_descriptors?.find(({ harness }) => harness === session?.harness)
  return {
    // rewind or fork from one of the person's earlier messages
    fromMessage: agent?.history?.rewind?.boundary === 'message',
    // a new model, effort or mode reaches the turn that is already running
    changesRunningTurn: agent?.input?.settings?.boundary === 'turn',
  }
}
