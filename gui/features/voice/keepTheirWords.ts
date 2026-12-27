const FILLER = new Set(['um', 'uh', 'uhm', 'umm', 'uhh', 'erm', 'hmm'])
const TAKE_BACK = /\b(scratch that|strike that|no wait|wait no|never ?mind that|correction)\b/
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
const sound = (word: string) =>
  bare(word).replace(/x/g, 'ks').replace(/ph/g, 'f').replace(/[cq]/g, 'k').replace(/z/g, 's').replace(/(.)\1+/g, '$1').replace(/(?!^)[aeiouyhw']/g, '')
const endsSentence = (word: string) => /[.!?…]["')\]]*$/.test(word)

type Step = { kind: 'same' | 'cut' | 'add'; from?: string; to?: string }

function align(a: string[], b: string[]): Step[] {
  const x = a.map(bare), y = b.map(bare)
  const size = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1))
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      size[i]![j] = x[i] === y[j] ? size[i + 1]![j + 1]! + 1 : Math.max(size[i + 1]![j]!, size[i]![j + 1]!)
  const steps: Step[] = []
  let i = 0, j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) steps.push({ kind: 'same', from: a[i++], to: b[j++] })
    else if (j >= y.length || (i < x.length && size[i + 1]![j]! >= size[i]![j + 1]!)) steps.push({ kind: 'cut', from: a[i++] })
    else steps.push({ kind: 'add', to: b[j++] })
  }
  return steps
}

// a model may only fix punctuation and capitals, drop filler and stutters, honor a spoken take-back,
// and swap in a known name that sounds the same. anything else it changed goes back to what was said.
export function keepTheirWords(said: string, suggested: string, names: readonly string[]): string {
  const known = new Map(names.map((name) => [name.toLowerCase(), name]))
  const steps = align(said.split(/\s+/).filter(Boolean), suggested.split(/\s+/).filter(Boolean))
  const out: string[] = []
  let restored = false
  let lastSame: Step | undefined
  const push = (word: string) => out.push(word)
  for (let at = 0; at < steps.length;) {
    const step = steps[at]!
    if (step.kind === 'same') {
      const from = step.from!, to = step.to!
      // a capital that only followed from a cut we refused goes back to how it was said.
      push(restored && !known.has(bare(to)) ? from.slice(0, 1) + to.slice(1) : to)
      restored = false
      lastSame = step
      at++
      continue
    }
    const cuts: string[] = [], adds: string[] = []
    while (at < steps.length && steps[at]!.kind !== 'same') {
      const next = steps[at++]!
      if (next.kind === 'cut') cuts.push(next.from!)
      else adds.push(next.to!)
    }
    if (!adds.length && TAKE_BACK.test(cuts.map(bare).join(' '))) continue
    const plain = cuts.map(bare).filter((word) => !FILLER.has(word)), run = plain.join(' ')
    const before = out.slice(out.length - plain.length).map(bare).join(' ')
    const ahead = steps.slice(at, at + plain.length).map((next) => bare(next.from ?? '')).join(' ')
    if (!plain.length || run === before || run === ahead) continue
    // the punctuation beside words we are putting back belonged to the shorter sentence.
    if (!adds.length && lastSame) out[out.length - 1] = lastSame.from!
    const after = steps[at]?.from
    cuts.forEach((word, index) => {
      const next = cuts[index + 1] ?? after
      if (FILLER.has(bare(word))) return
      if (next && bare(next) === bare(word) && bare(word)) return
      const name = adds.find((add) => known.has(bare(add)) && sound(add) === sound(word))
      if (name) push(name)
      else { push(word); restored = true }
    })
  }
  return out.map((word, index) => {
    const start = index === 0 || endsSentence(out[index - 1]!)
    return start ? word.replace(/^(["'(\[]*)(\p{Ll})/u, (_, lead, letter) => lead + letter.toUpperCase()) : word
  }).join(' ')
}
