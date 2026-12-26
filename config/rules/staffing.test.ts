import { expect, test } from 'bun:test'
import { staff, type Slots } from './staffing'

type Task = Slots['tasks'][number]

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  parent_id: null,
  status: 'open',
  blocked_by: [],
  labels: [],
  assignees: [],
  created_at: 1,
  ...extra,
})

const slots = (tasks: Task[], extra: Partial<Slots> = {}): Slots => ({
  lane: 't-lane',
  limit: 2,
  tasks,
  status: {},
  starting: [],
  workers: [],
  lead: { id: 's-lead', slug: 'lead' },
  live_slugs: [],
  launches: {},
  now_ms: 1_000_000,
  ...extra,
})

test('ready series order pieces by dependencies and skip blocked siblings', () => {
  const plan = staff(
    slots([
      task('t-lane', { assignees: ['lead'] }),
      task('t-series', { parent_id: 't-lane', assignees: ['worker'], slug: 'worker', released: true }),
      task('t-a', { parent_id: 't-series', blocked_by: ['t-z'] }),
      task('t-z', { parent_id: 't-series' }),
      task('t-manual', { parent_id: 't-series', status: 'blocked' }),
    ]),
  )
  expect(plan.ready).toHaveLength(1)
  expect(plan.ready[0]).toMatchObject({
    id: 't-series',
    slug: 'worker',
    children: ['t-z', 't-a'],
    automatic_shell: true,
  })
})

test('holds series for manual blocks, claims, invalid assignees, and recent launch failures', () => {
  const plan = staff(
    slots(
      [
        task('t-lane', { assignees: ['lead'] }),
        task('t-held', { parent_id: 't-lane', status: 'blocked', assignees: ['w1'], slug: 'w1' }),
        task('t-held-p', { parent_id: 't-held' }),
        task('t-claimed', { parent_id: 't-lane', assignees: ['w2'], slug: 'w2', claimed_by: 's-live' }),
        task('t-claimed-p', { parent_id: 't-claimed' }),
        task('t-bad-slug', { parent_id: 't-lane', assignees: ['r344740'], slug: null }),
        task('t-bad-p', { parent_id: 't-bad-slug' }),
        task('t-retry', { parent_id: 't-lane', assignees: ['w3'], slug: 'w3', released: true }),
        task('t-retry-p', { parent_id: 't-retry', labels: ['needs-mac'] }),
      ],
      {
        launches: { 't-retry': 950_000 },
        last_error: { series: 't-retry', message: 'worktree is already held' },
      },
    ),
  )
  expect(plan.held).toEqual([
    { task: 't-held', reason: 'series is manually blocked' },
    { task: 't-claimed', reason: 'series is claimed by s-live' },
    { task: 't-bad-slug', reason: 'series needs exactly one valid worker slug as assignee' },
  ])
  expect(plan.ready[0]).toMatchObject({
    id: 't-retry',
    reason: 'worktree is already held',
  })
})
