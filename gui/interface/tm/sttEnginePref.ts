import { useTeamMachineSpeechConfig } from '~/features/tm/store'
import { normalizeSttEngine, type SttEngineId } from './sttTypes'
import { uiState } from './uiState'

// this device's own choice. a device that never made one follows the account's.
const engine = uiState<SttEngineId | null>(
  'sttEngine',
  null,
  (stored): stored is SttEngineId => typeof stored === 'string' && normalizeSttEngine(stored) === stored,
)

export const setSttEngine = engine.set
const useOwnEngine = engine.use

export function useSttEngine(): SttEngineId {
  const shared = useTeamMachineSpeechConfig().stt_engine
  return useOwnEngine() ?? normalizeSttEngine(shared)
}
