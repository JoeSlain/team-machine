import { useState } from 'react'
import { useStableCallback } from '~/interface/tm/useStableCallback'
import { useMachineConfigCatalogRow } from '~/features/workspace/useWorkspace'
import { activeCloudBootstrapMachineID, cloudConnectionMode } from './cloud/cloudConnectionRuntime'
import { useTeamMachineMachineRowsSelector } from './store'
import { useAccountCommand } from './useAccountCommand'

const LABELS: Record<string, string> = {
  'cloudflare/clef': 'Clef on Cloudflare',
  'cloudflare/jev': 'Jev on Cloudflare',
  'openrouter/jev': 'Jev on OpenRouter',
}

export type DecisionModelCheck = { state: 'idle' | 'asking' } | { state: 'answered'; ms: number } | { state: 'failed'; reason: string }

// the connected machine's decision model, and a question to see that it answers
export function useDecisionModel() {
  const self = useTeamMachineMachineRowsSelector((rows) => rows.find((row) => row.role === 'self')?.machine_id)
  const { row } = useMachineConfigCatalogRow(cloudConnectionMode() === 'edge' ? activeCloudBootstrapMachineID() : self, undefined)
  const configured = row?.agent_catalog.decision_model
  const { command } = useAccountCommand()
  const [check, setCheck] = useState<DecisionModelCheck>({ state: 'idle' })
  // stable, so a page that asks once on opening asks once
  const ask = useStableCallback(async () => {
    setCheck({ state: 'asking' })
    const started = Date.now()
    try {
      await command({
        action: 'decide', use: 'check', state: { request: 'the blue one' },
        questions: { color: { type: 'choice', ask: 'Which color was asked for?', options: { red: 'red', blue: 'blue' } } },
      })
      setCheck({ state: 'answered', ms: Date.now() - started })
    } catch (error) {
      setCheck({ state: 'failed', reason: error instanceof Error ? error.message : String(error) })
    }
  })
  return {
    configured: !!configured,
    label: configured?.custom ? 'Your own script' : configured?.model ? LABELS[configured.model] ?? configured.model : undefined,
    channels: Object.entries(configured?.channels ?? {}),
    check,
    ask,
  }
}
