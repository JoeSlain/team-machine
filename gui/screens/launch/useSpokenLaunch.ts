import { useEffect, useState } from 'react'
import type { ChooseLaunch, LaunchChoices, LaunchFieldId } from '~/features/launch/launchFields'
import { answeredChoices, heardNothing, launchQuestions, LEADING, settledAnswers, type LaunchAnswers } from '~/features/launch/spokenLaunch'
import { useAccountCommand } from '~/features/tm/useAccountCommand'
import { useLatestRef, useStableCallback } from '~/interface/tm/useStableCallback'

const SETTLE_MS = 3_000
const FLASH_MS = 1_200
const NONE: readonly LaunchFieldId[] = []
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

// fills the launch form from what someone said. a choice can change what the next one offers,
// so each is made against the form as the last one left it.
export function useSpokenLaunch({ choices, choose, loading }: {
  choices: LaunchChoices
  choose: ChooseLaunch
  // another machine's or project's options are still arriving
  loading: boolean
}) {
  const { command } = useAccountCommand()
  const latest = useLatestRef({ choices, loading })
  const [filling, setFilling] = useState(false)
  const [filled, setFilled] = useState(NONE)
  // options that were asked for but cannot be used
  const [unavailable, setUnavailable] = useState<readonly string[]>([])
  // what was just filled in, lit long enough to notice
  const [flash, setFlash] = useState(NONE)
  useEffect(() => {
    if (!flash.length) return
    const timer = setTimeout(() => setFlash(NONE), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])

  const settle = async () => {
    const until = Date.now() + SETTLE_MS
    do await frame()
    while (latest.current.loading && Date.now() < until)
  }
  const ask = async (said: string) => {
    const { answers } = await command<{ answers: LaunchAnswers }>({
      action: 'decide', use: 'new-chat', state: { request: said }, questions: launchQuestions(latest.current.choices),
    })
    return answers
  }

  // the reason when it had nothing to change
  const fill = useStableCallback(async (said: string): Promise<string | undefined> => {
    setFilling(true)
    setFilled(NONE)
    setUnavailable([])
    const done: LaunchFieldId[] = []
    const refused: string[] = []
    const apply = async (answers: LaunchAnswers, only: (id: LaunchFieldId) => boolean) => {
      for (const id of answeredChoices(latest.current.choices, answers).map((choice) => choice.id).filter(only)) {
        // read again: the choice before may have changed this setting's options
        const next = answeredChoices(latest.current.choices, answers).find((choice) => choice.id === id)
        if (!next) continue
        if (next.unavailable) {
          refused.push(next.unavailable)
          continue
        }
        choose(id, next.value)
        done.push(id)
        await settle()
      }
    }
    try {
      const leads = (id: LaunchFieldId) => LEADING.includes(id)
      const answers = await ask(said)
      if (heardNothing(answers)) return 'Nothing you said matched an option.'
      await apply(answers, leads)
      await apply(done.length ? settledAnswers(answers, await ask(said)) : answers, (id) => !leads(id))
      setFilled(done)
      setFlash(done)
      setUnavailable(refused)
    } finally {
      setFilling(false)
    }
    return done.length + refused.length ? undefined : 'Those options are already set.'
  })

  return { fill, filling, filled, flash, unavailable }
}
