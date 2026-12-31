import { useMemo } from 'react'
import { checkoutChoices, checkoutSelection, chooseCheckout, NO_PROJECT, shortRef, type LaunchCheckout } from '~/features/launch/launchCheckout'
import {
  compactOptions,
  compactRange,
  groupChoice,
  modelChoice,
  parseWhoChoice,
  type ChooseLaunch,
  type LaunchChoices,
  type LaunchField,
  type LaunchFieldId,
  type LaunchFields,
} from '~/features/launch/launchFields'
import { machineLaunchNotice, type MachineCardOption } from '~/features/launch/machinePicker'
import type { ApiAgent, ApiAgentCatalog, ApiExecutionTarget } from '~/features/tm/api'
import {
  axisOptions,
  compactRouteSummary,
  constrainLaunchSelection,
  resolveLaunchSelection,
  type LaunchSelection,
} from '~/features/tm/launchSelection'
import { groupMaxCompactAt, groupMembersPreview, orderedEffortLevels } from '~/features/tm/launchWho'
import { effortOptionsForAgent, modelOptionsForAgent } from '~/features/tm/spawnModel'
import { confirmSessionSpeed } from '~/interface/tm/SessionSpeedMark'
import type { WorkspaceMenuItem } from '~/interface/tm/WorkspaceMenu'
import { useStableValue } from '~/interface/tm/mobile/useStableMenuActions'
import { useStableCallback } from '~/interface/tm/useStableCallback'
import { SMART_ACCOUNT, type LaunchWho } from './useLaunchWho'

export const AUTO_MACHINE = 'auto'
export const SESSION_SHELL = 'session-machine'

type LaunchFieldsInput = {
  who: LaunchWho
  catalog: ApiAgentCatalog
  agent: string
  model?: string
  effort?: string
  effortLevel?: string
  harness?: string
  serviceTier: string
  speedOptions: { id: string; label: string }[]
  approval?: string
  approvalOptions: { id: string; label: string }[]
  // tokens chosen by the person; undefined keeps the runner's configured limit
  compactAt?: number
  compactWindow?: { max_compact_at: number; compact_at: number }
  inFallbackMode: boolean
  profiles: ApiAgent[]
  profileId?: string
  workspaces: WorkspaceMenuItem[]
  workspaceId?: string
  // a chat that is not a child or a handoff may start without a project
  offerNoProject: boolean
  machines: MachineCardOption[]
  machineId?: string
  autoMachine: boolean
  shellLabel?: string
  shells: ApiExecutionTarget[]
  shellId?: string
  checkout: LaunchCheckout
  createTree: boolean
  canCreateTree: boolean
  task?: string
  tasks: { id: string; label: string }[]
  onWorkspace: (id: string) => void
  onMachine: (id: string | undefined) => void
  onShell: (id: string | undefined) => void
  onProfile: (id: string | undefined) => void
  onModel: (model: string | undefined, provider: string) => void
  onEffort: (effort: string | undefined) => void
  onEffortLevel: (effort: string | undefined) => void
  onHarness: (harness: string | undefined) => void
  onSpeed: (speed: string) => void
  onApproval: (approval: string) => void
  onCompactAt: (tokens: number | undefined) => void
  onCreateTree: (createTree: boolean) => void
  onTask: (id: string | undefined) => void
}

type SettableField = LaunchField & { set: (id: string) => void }

export function useLaunchFields(input: LaunchFieldsInput): { choices: LaunchChoices; choose: ChooseLaunch } {
  const { who, catalog, agent, model, effort, harness, inFallbackMode, checkout } = input
  const selected = who.selected
  // a configured launch alias pins its own model and effort (via its config env),
  // so the per-agent launch controls don't apply to it.
  const launchControls = !inFallbackMode && agent !== 'shell' && !selected?.customAgent && who.mode === 'model'
  const recipeControls = launchControls && selected?.kind !== 'group' && selected?.kind !== 'runner'
  const pinned = who.smart ? undefined : selected?.account
  const route = useMemo(() => {
    const selection: LaunchSelection = {
      machineId: input.machineId || 'local',
      providerId: agent,
      harnessId: harness,
      modelId: model,
      accountId: pinned,
      accountStrategy: who.smart ? 'smart' : 'explicit',
      reasoning: effort,
    }
    return {
      harnesses: axisOptions(catalog, selection, 'harness'),
      resolution: recipeControls ? resolveLaunchSelection(catalog, constrainLaunchSelection(catalog, selection)) : undefined,
    }
  }, [agent, catalog, effort, harness, input.machineId, model, pinned, recipeControls, who.smart])
  const { harnesses, resolution } = route
  const routable = resolution?.status !== 'unsupported'
  const routeMessage = !routable
    ? resolution?.reason || 'No launch route supports these settings. Choose another provider, model, or account.'
    // an unprobed route is the daemon's bookkeeping, not something to warn a person about
    : resolution?.status === 'degraded'
      ? resolution.reason ?? compactRouteSummary(resolution.candidates[0]).reason
      : undefined

  const list: (SettableField | false | undefined)[] = [
    {
      id: 'project',
      label: 'Project',
      options: [
        ...input.workspaces.map((item) => ({ id: item.id, label: item.title, detail: item.subtitle, disabled: item.disabled })),
        ...(input.offerNoProject ? [{ id: NO_PROJECT.id, label: NO_PROJECT.title }] : []),
      ],
      value: checkout.folder === NO_PROJECT.folder ? NO_PROJECT.id : input.workspaceId,
      set: (id) => id === NO_PROJECT.id ? checkout.useFolder(NO_PROJECT.folder) : input.onWorkspace(id),
    },
    {
      id: 'machine',
      label: 'Machine',
      options: [
        { id: AUTO_MACHINE, label: 'Auto', detail: 'Lets placement choose the machine' },
        ...input.machines.flatMap((item) => item.id
          ? [{ id: item.id, label: item.label, detail: machineLaunchNotice(item)?.reason ?? item.detail, disabled: item.disabled }]
          : []),
      ],
      value: input.autoMachine ? AUTO_MACHINE : input.machineId,
      set: (id) => input.onMachine(id === AUTO_MACHINE ? undefined : id),
    },
    {
      id: 'checkout',
      label: 'Checkout',
      options: checkoutChoices({
        checkout, canCreateTree: input.canCreateTree, machines: input.machines, selectedMachineId: input.machineId,
      }).map((item) => ({ id: item.id, label: item.title, detail: item.subtitle, disabled: item.disabled })),
      value: checkoutSelection({ checkout, createTree: input.createTree }),
      set: (id) => chooseCheckout({ checkout, onCreateTreeChange: input.onCreateTree }, id),
    },
    input.createTree && {
      id: 'base',
      label: 'From',
      options: checkout.bases.map((ref) => ({ id: ref, label: shortRef(ref) })),
      value: checkout.base,
      set: checkout.onBaseChange,
    },
    (input.shells.length > 0 || !!input.shellId) && {
      id: 'shell',
      label: 'Shell',
      options: [
        { id: SESSION_SHELL, label: input.shellLabel ?? 'Local' },
        ...input.shells.map((item) => ({ id: item.id, label: item.label })),
      ],
      value: input.shellId ?? SESSION_SHELL,
      set: (id) => input.onShell(id === SESSION_SHELL ? undefined : id),
    },
    input.profiles.length > 0 && {
      id: 'profile',
      label: 'Profile',
      options: [
        { id: '', label: 'Default' },
        ...input.profiles.map((profile) => ({ id: profile.id, label: profile.presentation.label || profile.name })),
      ],
      value: input.profileId ?? '',
      set: (id) => input.onProfile(id || undefined),
    },
    !inFallbackMode && {
      id: 'who',
      label: 'Model or group',
      options: [
        ...who.groups.map((item) => ({
          id: groupChoice(item.agent), label: item.label, detail: groupMembersPreview(catalog, item.agent), disabled: item.available === false,
        })),
        ...who.providers.flatMap((item) => {
          const models = modelOptionsForAgent(catalog, item.agent)
          return (models.length ? models : [{ id: '', label: 'Default' }]).map((option) => ({
            id: modelChoice(item.agent, option.id), label: option.label, detail: item.label, disabled: item.available === false,
          }))
        }),
      ],
      value: who.mode === 'group' ? who.group && groupChoice(who.group.agent) : modelChoice(agent, model),
      set: (id) => {
        const choice = parseWhoChoice(id)
        if ('group' in choice) return who.pickGroup(choice.group)
        who.leaveGroup()
        who.routeSmart()
        input.onModel(choice.model, choice.provider)
      },
    },
    !inFallbackMode && who.mode === 'group' ? {
      id: 'effort',
      label: 'Effort',
      options: orderedEffortLevels(catalog.effort_levels).map((item) => ({ id: item.value, label: item.label })),
      value: input.effortLevel ?? 'standard',
      set: input.onEffortLevel,
    } : recipeControls && {
      id: 'effort',
      label: 'Effort',
      options: effortOptionsForAgent(catalog, agent, model),
      value: effort,
      set: (id) => {
        who.routeSmart()
        input.onEffort(id || undefined)
      },
    },
    !inFallbackMode && who.mode === 'model' && who.accounts.length > 0 && {
      id: 'account',
      label: 'Account',
      options: [
        { id: SMART_ACCOUNT, label: 'Smart' },
        ...who.accounts.map((item) => ({
          id: item.id,
          label: item.account ? `${item.account.charAt(0).toUpperCase()}${item.account.slice(1)}` : item.label,
          disabled: item.available === false,
        })),
      ],
      value: who.account,
      set: who.pickAccount,
    },
    recipeControls && (harnesses.length > 1 || (!!harness && !harnesses.some((option) => option.id === harness))) && {
      id: 'harness',
      label: 'Harness',
      options: harnesses.map((item) => ({ id: item.id, label: item.label })),
      value: harness ?? resolution?.selection?.harnessId,
      set: (id) => {
        who.routeSmart()
        input.onHarness(id)
      },
    },
    launchControls && input.speedOptions.length > 1 && {
      id: 'speed',
      label: 'Speed',
      options: input.speedOptions,
      value: input.serviceTier,
      set: (id) => {
        if (id !== input.serviceTier) confirmSessionSpeed(id, () => input.onSpeed(id))
      },
    },
    launchControls && input.approvalOptions.length > 1 && {
      id: 'approval',
      label: 'Mode',
      options: input.approvalOptions,
      value: input.approval,
      set: input.onApproval,
    },
    {
      id: 'task',
      label: 'Task',
      options: [{ id: '', label: 'None' }, ...input.tasks],
      value: input.task ?? '',
      set: (id) => input.onTask(id || undefined),
    },
  ]

  const { compactWindow, compactAt } = input
  const groupLimit = !inFallbackMode && who.mode === 'group' ? groupMaxCompactAt(catalog, who.group?.agent) : undefined
  const range = groupLimit ? compactRange(groupLimit) : launchControls && compactWindow ? compactRange(compactWindow.max_compact_at) : undefined
  // each member of a group has its own default, so a group shows no size until one is chosen
  const compactValue = compactAt ?? (groupLimit ? undefined : compactWindow?.compact_at)
  if (range) {
    list.push({
      id: 'compactAt',
      label: 'Compact at',
      options: compactOptions(range),
      value: compactValue === undefined ? undefined : String(compactValue),
      set: (id) => input.onCompactAt(!groupLimit && Number(id) === compactWindow?.compact_at ? undefined : Number(id)),
    })
  }
  const compact = range && compactValue !== undefined ? { ...range, value: compactValue } : undefined

  const fields: LaunchFields = {}
  const setters: Partial<Record<LaunchFieldId, SettableField['set']>> = {}
  for (const item of list) {
    if (!item) continue
    const { set, ...field } = item
    fields[field.id] = field
    setters[field.id] = set
  }
  return {
    choices: useStableValue({ fields, compact, routeMessage, routable }),
    choose: useStableCallback((id: LaunchFieldId, value: string) => setters[id]?.(value)),
  }
}
