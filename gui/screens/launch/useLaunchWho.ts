import { useEffect, useState } from 'react'
import type { WhoMode } from '~/features/tm/launchWho'
import {
  hasAccountLaunchTargets,
  preferredAccountTarget,
  smartRoutingLaunchTargets,
  smartRoutingTargetId,
} from '~/features/tm/spawnModel'
import type { AgentLaunchTargetOption, AgentSpawnKind } from '~/features/tm/types'
import { useLaunchWhoModePref, writeLaunchWhoModePref } from '~/interface/tm/mobile/launchWhoModePref'

// Smart routing leads the account choice as if it were an account; it is not a
// real launch target.
export const SMART_ACCOUNT = 'smart-routing'

// who runs the chat: a group, or one provider's model on a routed or pinned account.
export function useLaunchWho({ open, resetKey, agent, targets, selectedId, preset, inFallbackMode, onTarget }: {
  open: boolean
  resetKey?: string
  agent: AgentSpawnKind
  targets: AgentLaunchTargetOption[]
  selectedId?: string
  // the sheet opens on a chosen provider, so the remembered Group mode does not apply
  preset: boolean
  inFallbackMode: boolean
  onTarget: (target: AgentLaunchTargetOption) => void
}) {
  // Smart Routing: collapse every per-account Claude/Codex row into a
  // single provider row that spawns with NO pinned account, so the daemon auto-routes
  // across healthy accounts and fails over the rate-limited ones. Off reveals the
  // individual accounts to pin one. Only meaningful when there are account targets.
  const [smart, setSmart] = useState(true)
  const [modeOverride, setModeOverride] = useState<WhoMode>()
  const rememberedMode = useLaunchWhoModePref()
  const hasAccounts = hasAccountLaunchTargets(targets)
  const smartActive = smart && hasAccounts
  const displayed = smartActive ? smartRoutingLaunchTargets(targets) : targets
  const fallbackId = displayed.find((target) => target.agent === agent && !target.account && !target.customAgent)?.id
    ?? displayed.find((target) => target.agent === agent)?.id
    ?? displayed[0]?.id
    ?? agent
  const requestedId = smartActive ? smartRoutingTargetId(selectedId ?? fallbackId) : selectedId ?? fallbackId
  const selected = displayed.find((target) => target.id === requestedId)
    ?? displayed.find((target) => target.id === fallbackId)
    ?? displayed[0]
  const providers = targets.filter((target) => target.kind === 'agent' && !target.customAgent)
  const accounts = targets.filter((target) => target.kind === 'account' && target.agent === agent)
  const groups = targets.filter((target) => target.kind === 'group')
  const groupSelected = selected?.kind === 'group'
  const hasGroups = groups.length > 0
  const defaultMode: WhoMode = !preset && rememberedMode === 'group' && hasGroups ? 'group' : 'model'
  const mode: WhoMode = modeOverride ?? (groupSelected && hasGroups ? 'group' : defaultMode)
  const group = groups.find((item) => item.id === (selected?.id ?? requestedId)) ?? groups[0]

  useEffect(() => {
    setSmart(true)
    setModeOverride(undefined)
  }, [open, resetKey])

  // align the underlying spawn target with the device's remembered Who mode
  // on fresh New Chat opens when no explicit override was set yet.
  useEffect(() => {
    if (!open || preset || modeOverride || inFallbackMode) return
    if (defaultMode === 'group' && hasGroups && !groupSelected) onTarget(groups[0]!)
  }, [open, preset, modeOverride, inFallbackMode, defaultMode, hasGroups, groupSelected])

  // discard an account choice when switching machines resets smart routing.
  useEffect(() => {
    if (!open || !smart || !selectedId) return
    const raw = targets.find((target) => target.id === selectedId)
    if (raw?.kind !== 'account') return
    const provider = targets.find((target) => target.kind === 'agent' && target.agent === raw.agent)
    if (provider) onTarget(provider)
  }, [targets, open, selectedId, smart])

  const targetFor = (provider: AgentLaunchTargetOption) =>
    smart ? provider : preferredAccountTarget(targets, provider.agent) ?? provider

  function setMode(next: WhoMode) {
    writeLaunchWhoModePref(next)
    setModeOverride(next)
    if (next === 'group') {
      if (group) onTarget(group)
      return
    }
    const provider = providers.find((item) => item.agent === agent) ?? providers[0]
    if (provider) onTarget(targetFor(provider))
  }

  return {
    mode,
    setMode,
    smart,
    // a recipe change returns account routing to Smart; an account picked
    // afterwards is the one that launches.
    routeSmart: () => setSmart(true),
    selected,
    group,
    groups,
    providers,
    accounts,
    account: smart ? SMART_ACCOUNT : selected?.id,
    pickGroup: (id: string) => {
      const target = groups.find((item) => item.agent === id)
      if (!target) return
      if (mode !== 'group') {
        writeLaunchWhoModePref('group')
        setModeOverride('group')
      }
      onTarget(target)
    },
    pickProvider: (id: string) => {
      const provider = providers.find((item) => item.agent === id)
      if (provider) onTarget(targetFor(provider))
    },
    // leaves a group for a model without touching which model
    leaveGroup: () => {
      if (mode === 'model') return
      writeLaunchWhoModePref('model')
      setModeOverride('model')
    },
    // picking a real account is what turns smart routing off: it pins that account.
    // smart routing on collapses onto the provider row, so the spawn pins no account
    // and the daemon routes across the healthy ones.
    pickAccount: (id: string) => {
      const account = accounts.find((item) => item.id === id)
      setSmart(!account)
      if (account) onTarget(account)
      else if (hasAccounts) {
        const provider = smartRoutingLaunchTargets(targets).find(
          (target) => target.kind === 'agent' && target.agent === (selected?.agent ?? agent),
        )
        if (provider) onTarget(provider)
      }
    },
  }
}

export type LaunchWho = ReturnType<typeof useLaunchWho>
