import { expect, test } from 'bun:test'
import { keepTheirWords } from './keepTheirWords'

const names = ['Claude', 'Codex', 'Tamagui', 'Orez']
const cases: [string, string, string, string][] = [
  ['filler, stutters and punctuation', 'uh can you can you check the the landing line and um tell me', 'Can you check the landing line and tell me?', 'Can you check the landing line and tell me?'],
  ['a spoken take-back', 'tell the lead to wait scratch that tell the lead to go', 'Tell the lead to go.', 'Tell the lead to go.'],
  ['a name that sounds the same', 'ask cloud to look and then codecs', 'Ask Claude to look, and then Codex.', 'Ask Claude to look, and then Codex.'],
  ['a name that does not', 'testing the newest contrast app on slipfare', 'Testing the newest Tamagui app on Orez.', 'Testing the newest contrast app on slipfare'],
  ['words it tried to drop or change', 'I just wanna like maybe look at it, you know', 'I want to look at it.', 'I just wanna like maybe look at it, you know'],
  ['an answer instead of a cleanup', 'what is a privacy plugin', 'A privacy plugin hides personal data.', 'What is a privacy plugin'],
]
for (const [what, said, suggested, kept] of cases) {
  test(what, () => expect(keepTheirWords(said, suggested, names)).toBe(kept))
}
