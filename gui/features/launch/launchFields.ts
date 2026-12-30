export type LaunchFieldOption = {
  id: string
  label: string
  // what tells two options apart beyond their label, such as a path or a group's models
  detail?: string
  disabled?: boolean
}

export type LaunchFieldId =
  | 'project'
  | 'machine'
  | 'checkout'
  | 'base'
  | 'shell'
  | 'profile'
  | 'who'
  | 'effort'
  | 'account'
  | 'harness'
  | 'speed'
  | 'approval'
  | 'compactAt'
  | 'task'

// one launch setting: what it is called, what it can be and what it is. every create
// screen draws its controls from these, and the decision model is asked them.
export type LaunchField = {
  id: LaunchFieldId
  label: string
  options: LaunchFieldOption[]
  value?: string
}

export type LaunchFields = Partial<Record<LaunchFieldId, LaunchField>>

const COMPACT_AT_STEP_TOKENS = 50_000
const COMPACT_AT_MIN_TOKENS = 100_000

export type CompactRange = { min: number; max: number; step: number }

export type LaunchChoices = {
  fields: LaunchFields
  compact?: CompactRange & { value: number }
  // why the chosen provider, model and account cannot run together
  routeMessage?: string
  routable: boolean
}

export type ChooseLaunch = (id: LaunchFieldId, value: string) => void

export function compactRange(maxCompactAt: number): CompactRange {
  const step = COMPACT_AT_STEP_TOKENS
  return {
    min: COMPACT_AT_MIN_TOKENS,
    max: Math.max(COMPACT_AT_MIN_TOKENS + step, Math.floor(maxCompactAt / step) * step),
    step,
  }
}

export function compactOptions({ min, max, step }: CompactRange): LaunchFieldOption[] {
  return Array.from({ length: (max - min) / step + 1 }, (_, index) => {
    const tokens = min + index * step
    return { id: String(tokens), label: `${tokens / 1000}k tokens` }
  })
}

// a model is named by its provider and id together: two providers can offer the same id
export const groupChoice = (group: string) => `group:${group}`
export const modelChoice = (provider: string, model: string | undefined) => `${provider}/${model ?? ''}`

export function parseWhoChoice(id: string): { group: string } | { provider: string; model?: string } {
  if (id.startsWith('group:')) return { group: id.slice('group:'.length) }
  const split = id.indexOf('/')
  return { provider: id.slice(0, split), model: id.slice(split + 1) || undefined }
}
