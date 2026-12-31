import { setTimeout } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import type { ScriptContext } from './contracts.js'

/** one question for the decision model: pick an option, or say how true something is */
export type DecisionQuestion =
  | { type: 'choice'; ask: string; options: Record<string, string> }
  | { type: 'yes_no'; ask: string; yes?: string; no?: string }

export type DecisionQuestions = Record<string, DecisionQuestion>

/** `confidence` and `yes` run from 0 to 1, on the model's own scale */
export type DecisionAnswerFor<Q> = Q extends { type: 'choice'; options: infer O }
  ? { choice: Extract<keyof O, string>; confidence: number }
  : { yes: number }

export type DecisionAnswers<Q extends DecisionQuestions = DecisionQuestions> = { [K in keyof Q]: DecisionAnswerFor<Q[K]> }

export interface DecisionRequest<Q extends DecisionQuestions = DecisionQuestions> {
  /** what is asking, such as `new-chat` or `channel` */
  use: string
  /** what the model should know to answer */
  state: Record<string, unknown>
  questions: Q
}

/** the `decision_model` section of the settings */
export interface DecisionModelSettings {
  model?: string
  account?: string
  key_file?: string
}

const TIMEOUT_MS = 8_000
const CLOUDFLARE: Record<string, string> = { clef: '@cf/cloudflare/clef', jev: 'typesafe/jev' }
const OPENROUTER: Record<string, string> = { jev: 'jev-latest' }

type Json = Record<string, any>

const wire = (questions: DecisionQuestions) => Object.fromEntries(Object.entries(questions).map(([id, question]) => [id,
  question.type === 'choice'
    ? { type: 'choice', instructions: question.ask, criteria: question.options }
    : { type: 'noul', instructions: question.ask, criteria: { true: question.yes ?? 'yes', false: question.no ?? 'no' } },
]))

function endpoint({ model = '', account }: DecisionModelSettings, body: Json): { url: string; body: Json } {
  const [service, name = ''] = model.split('/')
  if (service === 'cloudflare' && CLOUDFLARE[name]) {
    if (!account) throw new Error('decision_model.account is needed for a cloudflare model')
    return {
      url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run`,
      body: { model: CLOUDFLARE[name], input: body },
    }
  }
  if (service === 'openrouter' && OPENROUTER[name]) {
    return { url: 'https://openrouter.ai/api/v1/systemone', body: { model: OPENROUTER[name], ...body } }
  }
  throw new Error(`unknown decision_model.model \`${model}\`; use cloudflare/clef, cloudflare/jev or openrouter/jev, or answer in rules/decision-model.ts`)
}

/** Ask the configured model. A rules/decision-model.ts can call this after changing the request. */
export async function askDecisionModel<Q extends DecisionQuestions>(
  settings: DecisionModelSettings,
  request: DecisionRequest<Q>,
): Promise<DecisionAnswers<Q>> {
  if (!settings.key_file) throw new Error('decision_model.key_file is not set')
  const target = endpoint(settings, { state: request.state, questions: wire(request.questions) })
  const key = (await readFile(settings.key_file.replace(/^~(?=\/)/, process.env.TM_OWNER_HOME ?? homedir()), 'utf8')).trim()
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const post = () => fetch(target.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(target.body),
    signal,
  })
  let response = await post()
  if (response.status === 429 || response.status >= 500) {
    // one more try, soon enough to finish inside the same limit
    await setTimeout(Math.min(Number(response.headers.get('retry-after')) * 1000 || 1000, 3000))
    response = await post()
  }
  const reply = (await response.json().catch(() => ({}))) as Json
  if (!response.ok || reply.success === false) {
    const problem = reply.error?.message ?? reply.errors?.[0]?.message ?? 'no details'
    throw new Error(`the decision model answered ${response.status}: ${String(problem).slice(0, 200)}`)
  }
  // cloudflare wraps the model's own envelope in the api's
  return checkAnswers(request.questions, reply.result?.result?.answers ?? reply.result?.answers ?? reply.answers)
}

/** The answers in our shape, refusing an option that was never offered. */
export function checkAnswers<Q extends DecisionQuestions>(questions: Q, answers: unknown): DecisionAnswers<Q> {
  const given = (answers ?? {}) as Json
  return Object.fromEntries(Object.entries(questions).map(([id, question]) => {
    const answer = given[id]
    if (question.type === 'yes_no') {
      const yes = answer?.yes ?? answer?.noul
      if (typeof yes !== 'number' || !Number.isFinite(yes)) throw new Error(`the decision model did not answer \`${id}\``)
      return [id, { yes }]
    }
    if (typeof answer?.choice !== 'string' || !Object.hasOwn(question.options, answer.choice)) {
      throw new Error(`the decision model did not choose an option for \`${id}\``)
    }
    const confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? answer.confidence : 1
    return [id, { choice: answer.choice, confidence }]
  })) as DecisionAnswers<Q>
}

/** what a script's `ctx.decide` and the daemon run: your rules/decision-model.ts when there is one, else the configured model */
export default async function decide({ ctx, settings, rule, request }: {
  ctx: ScriptContext
  settings: DecisionModelSettings
  rule?: string
  request: DecisionRequest
}): Promise<DecisionAnswers> {
  if (!Object.keys(request.questions).length) return {}
  if (!rule) return askDecisionModel(settings, request)
  const custom = (await import(pathToFileURL(rule).href)).default
  return checkAnswers(request.questions, await custom.decide({ ...ctx, state: { settings } }, request))
}
