import { style } from 'one'
import * as UI from 'one/ui'
import { useRef, useState } from 'react'
import type { ApiAgentCatalog } from '~/features/tm/api'
import { useBotEdits, useSaveBot } from '~/features/tm/botSettings'
import { botSettings, type BotChange, type BotSettings } from '~/features/tm/botSettingsModel'
import { decodeWhoFallbacks, encodeWhoFallbacks, newFallbackId, suggestedNextFallback } from '~/features/tm/launchWho'
import { startQuickHandoff } from '~/features/tm/pendingSessionLaunch'
import { isLive } from '~/features/tm/sessionView'
import { useTeamMachineCommands } from '~/features/tm/store'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { useMachineConfigCatalogGlobals } from '~/features/workspace/useWorkspace'
import { column } from '~/interface/layout'
import { Dialog } from '~/ui/Dialog'
import { NativeForm, NativeSection, NativeTextField, NativeToggle } from '~/ui/NativeChoice'
import { BotIcon } from './botIcon'
import { BotIconEditor } from './BotIconEditor'
import { setBotSettingsTarget, useBotSettingsTarget } from './useConfigureBot'
import { chooseHandoff } from './handoffChoice'
import { LaunchFallbackStack } from './LaunchFallbackStack'

const ICON = 40
const HEADER = 76
const header = style(column, { height: HEADER, alignItems: 'center', justifyContent: 'center' })
const iconButton = style(column, { width: 64, height: 64, alignItems: 'center', justifyContent: 'center', borderRadius: 16, opacity: { default: 1, hover: 0.75, active: 0.5 } })

// everything a person can change about a bot, in one form on every platform
export function BotSettingsSheet() {
  const target = useBotSettingsTarget()
  const rows = useMachineConfigCatalogGlobals(!!target).rows
  const edits = useBotEdits()
  const catalog = rows.find((row) => row.agent_catalog.agents.some((agent) => agent.id === target?.bot))?.agent_catalog
  const agent = catalog?.agents.find((item) => item.id === target?.bot)
  if (!target || !catalog || !agent) return null
  return <BotSettingsForm key={target.bot} bot={target.bot} session={target.session} catalog={catalog} saved={botSettings(agent, edits)} />
}

function BotSettingsForm({ bot, session, catalog, saved: current }: { bot: string; session: SessionRow; catalog: ApiAgentCatalog; saved: BotSettings }) {
  const commands = useTeamMachineCommands()
  const save = useSaveBot()
  // the settings it opened with: a catalog update under an open form changes nothing typed
  const [saved] = useState(current)
  const [open, setOpen] = useState(true)
  const [label, setLabel] = useState(saved.label)
  const [icon, setIcon] = useState(saved.icon)
  const [pickingIcon, setPickingIcon] = useState(false)
  const [always, setAlways] = useState(saved.always)
  const [initial] = useState(() => decodeWhoFallbacks(saved.who, saved.effort_level, catalog))
  const [entries, setEntries] = useState(initial)
  const afterClose = useRef<() => void>(undefined)

  const runsOn = (list: typeof entries) => ({
    who: encodeWhoFallbacks(list, catalog),
    effort: list.find((entry) => entry.kind === 'group')?.effort,
  })
  const next = runsOn(entries)
  const modelsChanged = JSON.stringify(next) !== JSON.stringify(runsOn(initial))
  const change: BotChange = {
    ...(label.trim() !== saved.label ? { label: label.trim() } : {}),
    ...(icon !== saved.icon ? { icon } : {}),
    ...(modelsChanged ? { who: next.who, ...(next.effort ? { effort_level: next.effort } : {}) } : {}),
    ...(always !== saved.always ? { always } : {}),
  }
  const submit = () => {
    save(bot, change)
    if (modelsChanged && isLive(session)) {
      const replacement = { who: next.who, effortLevel: next.effort }
      afterClose.current = () => chooseHandoff(session, commands, {
        title: `Switch ${label.trim()} now?`,
        detail: 'Saved for the next time it starts. Switching now hands its work to a fresh chat.',
        now: () => startQuickHandoff(session.id, async (requestId) =>
          (await commands.handoffReplaceSession(session, { ...replacement, requestId }, 'summary', '')).sessionId),
        held: async () => ({ ...replacement, resume: false, atTurnEnd: 'summary' }),
        flags: [`--who ${next.who.join(',')}`, next.effort && `--effort-level ${next.effort}`].filter(Boolean).join(' '),
      })
    }
    setOpen(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => { if (!value) setOpen(false) }}
      onClosed={() => {
        setBotSettingsTarget(undefined)
        afterClose.current?.()
      }}
      title="Configure Bot"
      closeLabel="Cancel"
      width={440}
      nativeSheet={{}}
      primary={{ label: 'Save', disabled: !label.trim() || !entries.length || !Object.keys(change).length, onPress: submit }}
      secondary={{ label: 'Cancel', onPress: () => setOpen(false) }}
    >
      <NativeForm
        header={{
          height: HEADER,
          content: (
            <div {...header}>
              <UI.Button {...iconButton} aria-label="Change icon" aria-expanded={pickingIcon} data-testid="bot-settings-icon" onClick={() => setPickingIcon(!pickingIcon)}>
                <BotIcon icon={icon} size={ICON} />
              </UI.Button>
            </div>
          ),
        }}
      >
        {pickingIcon ? <BotIconEditor icon={icon} onChange={setIcon} /> : null}
        <NativeSection>
          <NativeTextField label="Name" prompt="Name" text={label} onChange={setLabel} />
        </NativeSection>
        <NativeSection title="Runs On">
          <LaunchFallbackStack
            catalog={catalog}
            entries={entries}
            onChange={setEntries}
            onAdd={() => setEntries([...entries, entries.length
              ? suggestedNextFallback(entries, catalog)
              : { id: newFallbackId(), kind: 'group', groupId: catalog.groups?.[0]?.id ?? 'md', effort: 'standard' }])}
          />
        </NativeSection>
        <NativeSection>
          <NativeToggle label="Always Running" isOn={always} onChange={setAlways} />
        </NativeSection>
      </NativeForm>
    </Dialog>
  )
}
