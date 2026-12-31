import type { ApiGitReview } from './api'

export type PullRequest = NonNullable<ApiGitReview['pull_request']>
export type PullRequestCheck = { name: string; result: string; url?: string }

const FAILED = /^(failure|error|timed_out|cancelled|action_required|startup_failure|stale)$/i
const RUNNING = /^(pending|expected)?$/i

export function httpsUrl(value?: string | null) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.toString()
  } catch {}
}

export function readPullRequest(pr: PullRequest) {
  const checks = pr.statusCheckRollup.map((check): PullRequestCheck => ({
    name: check.name ?? check.context ?? 'Check',
    result: check.conclusion || check.state || '',
    url: httpsUrl(check.detailsUrl ?? check.targetUrl),
  }))
  const open = pr.state === 'OPEN'
  const failed = checks.filter((check) => FAILED.test(check.result))
  const status = pr.state === 'MERGED' ? 'Merged'
    : !open ? 'Closed'
    : failed.length ? `${failed.length} ${failed.length === 1 ? 'check' : 'checks'} failed`
    : checks.some((check) => RUNNING.test(check.result)) ? 'Checks running'
    : checks.length ? 'Checks passed' : 'Open'
  return { open, failed, status, title: `#${pr.number} ${pr.title}`, url: httpsUrl(pr.url) }
}

export const askAboutCheck = (pr: PullRequest, check: PullRequestCheck) =>
  `Can you investigate the ${check.name} check on PR #${pr.number}? It reported ${check.result}.${check.url ? `\n${check.url}` : ''}`

export const askToWatch = (pr: PullRequest) =>
  `Watch PR #${pr.number} until it merges, and fix what breaks. \`tm wait --pr ${pr.url}\` wakes you when a check fails, someone comments or it conflicts.`
