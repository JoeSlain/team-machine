import { groupChoice, type LaunchChoices, type LaunchField, type LaunchFieldId } from './launchFields'

export type LaunchQuestion = { type: 'choice'; ask: string; options: Record<string, string> }
export type LaunchAnswers = Record<string, { choice: string; confidence: number }>

const UNMENTIONED = 'unspecified'
// branch names and task titles are the person's own work, not launch settings to say out loud
const UNASKED = new Set<LaunchFieldId>(['base', 'task'])
// choosing one of these changes what the other settings can be
export const LEADING: readonly LaunchFieldId[] = ['project', 'machine', 'who']

const HINTS: Partial<Record<LaunchFieldId, string>> = {
  who: 'who runs the chat: a size, or one named model',
  effort: 'how hard it thinks, which is not how big or how fast the model is',
  shell: 'where its shell commands run, which counts only if the request says the word shell',
  compactAt: 'the context window size in tokens',
  approval: 'what it may do without asking',
}

// an option goes by its label, with what tells it apart only when two share one, so no ids are sent.
// ones that cannot be used now are offered too, or a request for one would land on its nearest neighbor.
function optionNames(field: LaunchField): Map<string, string> {
  const labels = field.options.map((option) => option.label)
  return new Map(field.options.map((option) => {
    const shared = labels.filter((label) => label === option.label).length > 1
    return [shared && option.detail ? `${option.label} (${option.detail})` : option.label, option.id]
  }))
}

export function launchQuestions({ fields }: LaunchChoices): Record<string, LaunchQuestion> {
  return Object.fromEntries(Object.values(fields).flatMap((field) => {
    const names = optionNames(field)
    if (UNASKED.has(field.id) || names.size < 2) return []
    const hint = HINTS[field.id]
    const details = new Map(field.options.map((option) => [option.id, option.detail]))
    return [[field.id, {
      type: 'choice' as const,
      ask: `Someone is setting up a new chat out loud. Speech recognition may have misheard names. Which option did they ask for? Setting: ${field.label}${hint ? `, ${hint}` : ''}.`,
      options: {
        [UNMENTIONED]: 'the request does not say anything about this',
        ...Object.fromEntries([...names].map(([name, id]) => [name, field.id === 'who' && details.get(id) ? id.startsWith(groupChoice('')) ? `a size or group, any of ${details.get(id)}` : `${name} (${details.get(id)})` : name])),
      },
    }]]
  }))
}

// a second pass runs once the project, machine or model changed what the rest offers. it settles
// settings the first pass heard, and ones that were not on the form yet unless their word was
// already spent: "large on auto" picks the Auto machine and must not also pick the Auto mode.
export function settledAnswers(first: LaunchAnswers, second: LaunchAnswers): LaunchAnswers {
  const spent = new Set(Object.values(first).map((answer) => answer.choice))
  return Object.fromEntries(Object.entries(second).filter(([id, answer]) =>
    first[id] ? first[id].choice !== UNMENTIONED : !spent.has(answer.choice)))
}

export const heardNothing = (answers: LaunchAnswers) => Object.values(answers).every((answer) => answer.choice === UNMENTIONED)

// what the answers change, in the order the settings depend on each other. `unavailable` names one
// that cannot be used now, which an earlier choice may still make usable. a word two settings share
// goes to the first one: "on auto" is the Auto machine, not the Auto mode.
export function answeredChoices({ fields }: LaunchChoices, answers: LaunchAnswers): { id: LaunchFieldId; value: string; unavailable?: string }[] {
  const rank = (id: LaunchFieldId) => LEADING.includes(id) ? LEADING.indexOf(id) : LEADING.length
  return Object.values(fields).flatMap((field) => {
    const answer = answers[field.id]
    if (!answer || answer.choice === UNMENTIONED) return []
    if (LEADING.slice(0, rank(field.id)).some((id) => fields[id] && answers[id]?.choice === answer.choice)) return []
    const value = optionNames(field).get(answer.choice)
    const option = field.options.find((item) => item.id === value)
    return !option || option.id === field.value ? [] : [{ id: field.id, value: option.id, unavailable: option.disabled ? option.label : undefined }]
  }).sort((a, b) => rank(a.id) - rank(b.id))
}
