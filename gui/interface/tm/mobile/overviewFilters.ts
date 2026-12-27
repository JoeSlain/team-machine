import type { StackScreenOptions } from 'one'
import type { OverviewModelCompany, OverviewSessionModel } from '../modelLogoData'
import {
  OVERVIEW_ALL_ID,
  overviewFilterIsAll,
  type OverviewAccount,
  type OverviewMachine,
  type OverviewSortMode,
  type OverviewWorkspace,
} from '../overviewModel'

export type OverviewFilterProps = {
  workspaces: OverviewWorkspace[]
  workspaceActive: string
  onWorkspaceSelect: (id: string) => void
  workspaceTotal: number
  machines: OverviewMachine[]
  selectedMachineIds: readonly string[]
  onMachineSelect: (id: string) => void
  onClearMachines: () => void
  companies?: OverviewModelCompany[]
  selectedCompany?: string
  onCompanySelect?: (id: string) => void
  models?: OverviewSessionModel[]
  selectedModel?: string
  onModelSelect?: (id: string) => void
  accounts?: OverviewAccount[]
  selectedAccount?: string
  onAccountSelect?: (id: string) => void
  sortMode?: OverviewSortMode
  onSortChange?: (mode: OverviewSortMode) => void
  activeOnly: boolean
  onToggleActiveOnly?: () => void
  onClearAll: () => void
  following: boolean
  onToggleFollow: () => void
}

export type OverviewFilterId = 'provider' | 'model' | 'account' | 'workspace' | 'machine'

export const OVERVIEW_FILTER_ALL: Record<OverviewFilterId, string> = {
  provider: 'All providers',
  model: 'All models',
  account: 'All accounts',
  workspace: 'All Workspaces',
  machine: 'All machines',
}

type FilterOption = { id: string; label: string; checked: boolean; sessions?: number; select: () => void }
type OverviewFilter = { id: OverviewFilterId; title: string; value: string; options: FilterOption[] }

export const sessionCount = (count: number) => (count === 1 ? '1 session' : `${count} sessions`)

// the filters and their choices, for the filter button's menu and for android's bar menu
export function overviewFilters(props: OverviewFilterProps): { filters: OverviewFilter[]; hasFilter: boolean } {
  const pick = (
    id: OverviewFilterId,
    title: string,
    rows: readonly { id: string; name: string; count: number }[] | undefined,
    selected: string | undefined,
    select: ((id: string) => void) | undefined,
  ): OverviewFilter[] => {
    if (!rows?.length) return []
    const all = !selected || selected === 'all'
    return [{
      id,
      title,
      value: all ? OVERVIEW_FILTER_ALL[id] : selected,
      options: [
        { id: `all-${id}s`, label: `All ${title}s`, checked: all, select: () => select?.('all') },
        ...rows.map((row) => ({
          id: row.id,
          label: row.name,
          checked: selected === row.id,
          sessions: row.count,
          select: () => select?.(row.id),
        })),
      ],
    }]
  }
  const { workspaces, workspaceActive, machines, selectedMachineIds } = props
  const filters: OverviewFilter[] = [
    ...pick('provider', 'Provider', props.companies, props.selectedCompany, props.onCompanySelect),
    ...pick('model', 'Model', props.models, props.selectedModel, props.onModelSelect),
    ...pick('account', 'Account', props.accounts, props.selectedAccount, props.onAccountSelect),
    {
      id: 'workspace',
      title: 'Workspace',
      value: workspaces.find(({ id }) => id === workspaceActive)?.name ?? OVERVIEW_FILTER_ALL.workspace,
      options: [
        {
          id: OVERVIEW_ALL_ID,
          label: 'All Workspaces',
          checked: workspaceActive === OVERVIEW_ALL_ID,
          sessions: props.workspaceTotal,
          select: () => props.onWorkspaceSelect(OVERVIEW_ALL_ID),
        },
        ...workspaces.map((workspace) => ({
          id: workspace.id,
          label: workspace.name,
          checked: workspaceActive === workspace.id,
          sessions: workspace.count,
          select: () => props.onWorkspaceSelect(workspace.id),
        })),
      ],
    },
  ]
  if (machines.length > 0) {
    const chosen = machines.filter(({ machineId }) => selectedMachineIds.includes(machineId))
    filters.push({
      id: 'machine',
      title: 'Machine',
      value: selectedMachineIds.length === 0 ? OVERVIEW_FILTER_ALL.machine : chosen.map(({ label }) => label).join(', '),
      options: [
        { id: 'all-machines', label: 'All Machines', checked: selectedMachineIds.length === 0, select: props.onClearMachines },
        ...machines.map((machine) => ({
          id: machine.machineId,
          label: machine.label,
          checked: selectedMachineIds.includes(machine.machineId),
          sessions: machine.agentCount,
          select: () => props.onMachineSelect(machine.machineId),
        })),
      ],
    })
  }
  const narrowed = (value: string | undefined) => Boolean(value) && value !== 'all'
  return {
    filters,
    hasFilter:
      !overviewFilterIsAll({ workspaceId: workspaceActive, machineIds: selectedMachineIds }) ||
      props.activeOnly ||
      narrowed(props.selectedCompany) ||
      narrowed(props.selectedModel) ||
      narrowed(props.selectedAccount),
  }
}

// what the list is narrowed to, empty when it shows every chat
export function overviewFilterTitle(props: OverviewFilterProps): string {
  const narrowed = overviewFilters(props).filters.filter(({ id, value }) => value !== OVERVIEW_FILTER_ALL[id])
  return [...narrowed.map(({ value }) => value), ...(props.activeOnly ? ['Active only'] : [])].join(', ')
}

type HeaderItem = ReturnType<NonNullable<StackScreenOptions['unstable_headerRightItems']>>[number]

// the same menu as data, because android's bar holds menus and not components
export function overviewFilterHeaderItem(props: OverviewFilterProps): HeaderItem {
  const { filters, hasFilter } = overviewFilters(props)
  const row = (label: string, checked: boolean, onClick: () => void) =>
    ({ type: 'action', label, state: checked ? 'on' : 'off', onClick }) as const
  const { sortMode = 'created' } = props
  return {
    type: 'menu',
    label: 'Filter & Sort',
    menu: {
      items: [
        row('Active Only', props.activeOnly, () => props.onToggleActiveOnly?.()),
        ...filters.map((filter) => ({
          type: 'submenu' as const,
          label: filter.title,
          items: filter.options.map(({ label, checked, select }) => row(label, checked, select)),
        })),
        {
          type: 'submenu',
          label: 'Sorting',
          items: [
            row('Recent Activity', sortMode === 'updated', () => props.onSortChange?.('updated')),
            row('Workspace Order', sortMode === 'created', () => props.onSortChange?.('created')),
          ],
        },
        row('Tour Chats', props.following, props.onToggleFollow),
        ...(hasFilter ? [{ type: 'action' as const, label: 'Clear All Filters', destructive: true, onClick: props.onClearAll }] : []),
      ],
    },
  }
}
