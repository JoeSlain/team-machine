import { useEffect } from 'react'
import { useDecisionModel, type DecisionModelCheck } from '~/features/tm/decisionModel'
import { SettingsScreenChrome } from './SettingsScreenChrome'
import { InfoRow, NavRow, Row, Section, settingsNote } from './SettingsScreenRows'
import { useOpenSettingsPage } from './settingsPanes'

const TITLE = 'Decision model'
const SETUP = 'Set decision_model in fleet.ts, or add rules/decision-model.ts to answer with your own script.'

export function DecisionModelRow() {
  const { label } = useDecisionModel()
  const open = useOpenSettingsPage()
  return <NavRow testID="settings-decision-model" title={TITLE} value={label ?? 'Not set up'} onPress={() => open('decision-model')} />
}

const checkLabel = (check: DecisionModelCheck) => check.state === 'answered' ? `Working, answered in ${(check.ms / 1000).toFixed(1)}s`
  : check.state === 'failed' ? 'Not answering' : 'Checking…'

// what is set up and whether it answers. changing it is a config edit.
export function DecisionModelSettings() {
  const { configured, label, channels, check, ask } = useDecisionModel()
  useEffect(() => {
    if (configured) void ask()
  }, [configured, ask])
  return (
    <SettingsScreenChrome detailTitle={TITLE} parent="models">
      <Section footer={SETUP}>
        <InfoRow testID="settings-decision-model-name" label="Model" value={label ?? 'Not set up'} />
        {configured ? <InfoRow testID="settings-decision-model-check" label="Status" value={checkLabel(check)} onPress={ask} /> : null}
        {check.state === 'failed' ? <Row><span {...settingsNote}>{check.reason}</span></Row> : null}
      </Section>
      <Section title={configured ? 'Used for' : 'Turns on'}>
        <InfoRow label="New Chat" value="Say the options" />
        <InfoRow label="Your scripts" value="ctx.decide" />
      </Section>
      {channels.map(([channel, routes]) => (
        <Section key={channel} title={`${channel} channel`}>
          {Object.entries(routes).map(([name, handles]) => <InfoRow key={name} label={name} value={handles} />)}
        </Section>
      ))}
    </SettingsScreenChrome>
  )
}
