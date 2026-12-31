#!/usr/bin/env bun
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

type Author = { author: { login: string } | null; authorAssociation: string; url: string }
type PullRequest = {
  title: string
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  baseRefName: string
  comments: { nodes: (Author & { createdAt: string })[] }
  reviews: { nodes: (Author & { state: string; submittedAt: string | null })[] }
  commits: { nodes: { commit: { oid: string; statusCheckRollup: Rollup | null } }[] }
}
type Rollup = {
  state: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED'
  contexts: { nodes: { name?: string; context?: string; conclusion?: string | null; state?: string; detailsUrl?: string; targetUrl?: string }[] }
}
// what this session was last told, kept between waits so nothing is missed while it works
type Seen = { commit: string; failed: string[]; passed: boolean; conflict: boolean; spoke: string }

const query = `query($owner: String!, $repo: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    title url state mergeable baseRefName
    comments(last: 30) { nodes { url createdAt authorAssociation author { login } } }
    reviews(last: 30) { nodes { url state submittedAt authorAssociation author { login } } }
    commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(last: 100) { nodes {
      ... on CheckRun { name conclusion detailsUrl }
      ... on StatusContext { context state targetUrl }
    } } } } } }
  } }
}`
const FAILED = /^(failure|error|timed_out|action_required|startup_failure)$/i
const REVIEWED: Record<string, string> = { APPROVED: 'approved it', CHANGES_REQUESTED: 'asked for changes' }
const MOST_FAILED_READS = 8

function gh(args: string[]) {
  const result = Bun.spawnSync(['gh', ...args], { env: { ...process.env, GH_PROMPT_DISABLED: '1' }, timeout: 30_000 })
  if (!result.success) throw Error(result.stderr.toString().trim().slice(0, 400) || `gh ${args[0]} failed`)
  return result.stdout.toString()
}

const [wanted, ...extra] = process.argv.slice(2)
if (extra.length) throw Error('usage: bun scripts/watch/pr.ts [number|url|branch]')
const link = new URL(JSON.parse(gh(['pr', 'view', ...(wanted ? [wanted] : []), '--json', 'url'])).url)
const [, owner, repo, , number] = link.pathname.split('/')
const folder = join(process.env.TM_HOME ?? join(homedir(), '.team-machine'), 'state/pull-requests')
const file = join(folder, `${process.env.TM_SESSION ?? 'shell'}-${owner}-${repo}-${number}.json`)

function read() {
  const args = ['api', 'graphql', '--hostname', link.hostname, '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `repo=${repo}`, '-F', `number=${number}`]
  const { viewer, repository } = JSON.parse(gh(args)).data
  return { me: viewer.login as string, pr: repository.pullRequest as PullRequest }
}

function remembered(): Seen | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
}

function compare(pr: PullRequest, me: string, last: Seen | undefined): { seen: Seen; news: string[]; busy: boolean } {
  const { oid, statusCheckRollup: rollup } = pr.commits.nodes[0]!.commit
  const failed = (rollup?.contexts.nodes ?? []).filter((check) => FAILED.test(check.conclusion || check.state || ''))
    .map((check) => ({ name: check.name ?? check.context ?? 'A check', url: check.detailsUrl ?? check.targetUrl }))
  const before = last?.commit === oid ? last : undefined
  const spoken = [
    ...pr.comments.nodes.map((item) => ({ ...item, at: item.createdAt, did: 'commented' })),
    // a comment on the code always belongs to a review, replies included
    ...pr.reviews.nodes.filter((item) => item.submittedAt)
      .map((item) => ({ ...item, at: item.submittedAt!, did: REVIEWED[item.state] ?? 'commented on the code' })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  // a commit's first read before its checks report is neither passed nor failed
  const passed = rollup?.state === 'SUCCESS'
  const seen = {
    commit: oid,
    failed: failed.map((check) => check.name),
    passed,
    conflict: pr.mergeable === 'UNKNOWN' ? (last?.conflict ?? false) : pr.mergeable === 'CONFLICTING',
    spoke: spoken.at(-1)?.at ?? last?.spoke ?? '',
  }
  const news = failed.filter((check) => !before?.failed.includes(check.name))
    .map((check) => `Check failed: ${check.name}${check.url ? ` ${check.url}` : ''}`)
  if (passed && last && !before?.passed) news.push('All checks passed.')
  if (seen.conflict && !last?.conflict) news.push(`It conflicts with ${pr.baseRefName}.`)
  // the words stay on GitHub: anyone may comment on a public pull request, and this wakes an agent
  if (last) {
    for (const item of spoken) {
      if (item.at <= last.spoke || item.author?.login === me) continue
      news.push(`@${item.author?.login ?? 'ghost'} (${item.authorAssociation.toLowerCase().replaceAll('_', ' ')}) ${item.did}: ${item.url}`)
    }
  }
  return { seen, news, busy: rollup?.state === 'PENDING' || rollup?.state === 'EXPECTED' }
}

let last = remembered()
let misses = 0
while (true) {
  let wait = 120_000
  try {
    const { me, pr } = read()
    misses = 0
    const title = `#${number} ${pr.title}\n${pr.url}`
    if (pr.state !== 'OPEN') {
      rmSync(file, { force: true })
      console.log(`${title}\nIt was ${pr.state === 'MERGED' ? 'merged' : 'closed without merging'}. There is nothing left to watch.`)
      process.exit(0)
    }
    const { seen, news, busy } = compare(pr, me, last)
    if (JSON.stringify(seen) !== JSON.stringify(last)) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(file, JSON.stringify(seen))
      last = seen
    }
    if (news.length) {
      console.log(`${title}\n${news.map((line) => `- ${line}`).join('\n')}\nRun tm wait --pr ${pr.url} again to keep watching.`)
      process.exit(0)
    }
    if (busy) wait = 60_000
  } catch (error) {
    if (++misses === MOST_FAILED_READS) throw error
  }
  await Bun.sleep(wait)
}
