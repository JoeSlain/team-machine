import type { ApiAgent } from './api'

// what a person can change about a bot, as the machine that owns the config stores it
export type BotSettings = { label: string; icon: string; who: string[]; effort_level: string; always: boolean }
export type BotChange = Partial<BotSettings>

// a saved change shows at once, over the settings it replaces, until the catalog brings newer ones
type Edit = { change: BotChange; over: string }
export type BotEdits = ReadonlyMap<string, Edit>

const configured = (agent: ApiAgent): BotSettings => ({
  label: agent.presentation.label,
  icon: agent.presentation.icon?.trim() ?? '',
  who: agent.who ?? [],
  effort_level: agent.effort_level ?? '',
  always: agent.lifecycle.activation === 'always',
})
export const replaced = (agent: ApiAgent, change: BotChange) => {
  const now = configured(agent)
  return JSON.stringify((Object.keys(change) as (keyof BotSettings)[]).sort().map((key) => now[key]))
}

export function botSettings(agent: ApiAgent, saved: BotEdits): BotSettings {
  const edit = saved.get(agent.id)
  return edit && edit.over === replaced(agent, edit.change) ? { ...configured(agent), ...edit.change } : configured(agent)
}
