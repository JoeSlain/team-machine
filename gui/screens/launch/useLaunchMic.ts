import { useState } from 'react'
import type { ChooseLaunch, LaunchChoices, LaunchFieldId } from '~/features/launch/launchFields'
import { LEADING } from '~/features/launch/spokenLaunch'
import { useTeamMachineCommands } from '~/features/tm/store'
import { micIsLive } from '~/interface/tm/voiceCaptureTypes'
import { useStableCallback } from '~/interface/tm/useStableCallback'
import { useVoiceTranscription } from '~/interface/tm/useVoiceTranscription'
import { AUTO_MACHINE } from './useLaunchFields'
import { useSpokenLaunch } from './useSpokenLaunch'

// one line under the microphone: what it hears, then what it set
export function launchMicNote(mic: LaunchMic | undefined, { fields }: LaunchChoices): string | undefined {
  if (!mic) return undefined
  if (mic.problem) return mic.problem
  if (mic.phase === 'listening') {
    const machine = fields.machine?.options.find((option) => option.id !== AUTO_MACHINE && !option.disabled)
    return mic.heard || `Listening. Say what you want, like “a large model ${machine ? `on ${machine.label}` : 'in a new worktree'}”.`
  }
  if (mic.phase === 'filling') return mic.heard || 'Working it out…'
  const set = mic.filled.flatMap((id) => {
    const field = fields[id]
    const option = field?.options.find((item) => item.id === field.value)
    return field && option ? [`${field.label}: ${option.label}`] : []
  })
  const missing = mic.unavailable.length ? `Not available now: ${mic.unavailable.join(', ')}` : ''
  return [set.length ? `Set ${set.join(', ')}` : '', missing].filter(Boolean).join('. ') || undefined
}

export type LaunchMic = {
  phase: 'idle' | 'listening' | 'filling'
  // the words so far, where the recorder reports them while it listens
  heard: string
  problem: string
  filled: readonly LaunchFieldId[]
  unavailable: readonly string[]
  // the settings to light up for a moment after they are filled in
  flash: readonly LaunchFieldId[]
  // starts listening, or stops and fills in what was said
  press: () => void
}

// the create form's own microphone: it sets the options, never the message
export function useLaunchMic(input: { enabled: boolean; choices: LaunchChoices; choose: ChooseLaunch; loading: boolean }): LaunchMic | undefined {
  const commands = useTeamMachineCommands()
  const [heard, setHeard] = useState('')
  const [problem, setProblem] = useState('')
  const spoken = useSpokenLaunch(input)
  const voice = useVoiceTranscription({
    sessionId: 'launch-form',
    // "AR32" is only a machine to a recognizer that knows its name
    expectedWords: LEADING.flatMap((id) => input.choices.fields[id]?.options.map((option) => option.label) ?? []),
    onTranscript: setHeard,
    onError: setProblem,
    transcribe: commands.transcribeVoice,
  })
  const press = useStableCallback(async () => {
    if (spoken.filling || voice.phase === 'stopping') return
    if (voice.phase === 'idle') {
      setHeard('')
      setProblem('')
      await voice.start()
      return
    }
    try {
      const said = (await voice.stop()).trim()
      // the recorder waits in its stopping state until the words are taken
      voice.reset()
      if (!said) return
      setHeard(said)
      setProblem((await spoken.fill(said)) ?? '')
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  })
  if (!input.enabled || !voice.available) return undefined
  return {
    phase: spoken.filling || voice.phase === 'stopping' ? 'filling'
      : micIsLive(voice.phase) || voice.phase === 'starting' ? 'listening' : 'idle',
    heard,
    problem,
    filled: spoken.filled,
    unavailable: spoken.unavailable,
    flash: spoken.flash,
    press: () => void press(),
  }
}
