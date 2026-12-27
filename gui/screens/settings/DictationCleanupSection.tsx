import { useState } from 'react'
import { useTeamMachineSpeech } from '~/features/tm/store'
import { CLEANUP_HINT, useCleanupModels } from '~/features/voice/dictationCleanup'
import { MenuRow } from './ModelsSettings'
import { Row, Section, settingsError } from './SettingsScreenRows'

export function DictationCleanupSection() {
  const { speechConfig, saveSpeechConfig } = useTeamMachineSpeech()
  const models = useCleanupModels()
  const [error, setError] = useState('')
  const save = async (id: string) => {
    setError('')
    try {
      await saveSpeechConfig({ ...speechConfig, cleanup_model: id || null })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }
  return (
    <Section footer={CLEANUP_HINT}>
      <MenuRow
        testID="settings-dictation-cleanup"
        label="Clean up dictation"
        options={models}
        value={speechConfig.cleanup_model ?? ''}
        onChange={save}
      />
      {error ? <Row><span {...settingsError}>{error}</span></Row> : null}
    </Section>
  )
}
