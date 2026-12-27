import patterns from './secret-patterns.json'

export type PastedKey = { label: string; name: string; value: string; text: string }

// the service redacts with the same list; only the kinds a person would paste carry a name
const KINDS = patterns.flatMap(({ regex, label, name }) => {
  if (!label || !name) return []
  const flags = /^\(\?([is]+)\)/.exec(regex)?.[1] ?? ''
  const source = regex.replace(/^\(\?[is]+\)/, '').replaceAll('(?-u:\\b)', '\\b')
  return [{ label, name, regex: new RegExp(source, `g${flags}`) }]
})
const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?:_[A-Z0-9]+)?)=(["']?)([^\s"'$<>{}]{12,})\2[ \t]*$/gm
// nothing here is shorter, so ordinary typing never runs the list
const LONG_WORD = /\S{20}|-----BEGIN /

export function findKeys(draft: string): PastedKey[] {
  if (!LONG_WORD.test(draft)) return []
  const found: PastedKey[] = []
  const add = (key: PastedKey) => {
    if (!found.some((other) => other.text.includes(key.value))) found.push(key)
  }
  for (const [text, name, , value] of draft.matchAll(ASSIGNMENT)) {
    if (!name!.startsWith('PUBLIC_') && !/^(VITE|NEXT_PUBLIC|EXPO_PUBLIC)_/.test(name!)) add({ label: name!, name: name!, value: value!, text: text.trim() })
  }
  for (const { label, name, regex } of KINDS) {
    for (const [value] of draft.matchAll(regex)) add({ label, name, value, text: value })
  }
  return found
}
