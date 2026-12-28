import type { ApiSessionView } from './api'
import * as FIXTURE_MOCK from './mock'
import { sessionParticipant } from './sessionView'
import type { ActivityItem, TeamMachineViewModel, ChangedFile, Msg, Participant } from './types'
import type { SessionRow, ShareItemRow } from './zeroSchema'
import { getConformanceScenario, type ConformanceScenario } from './conformanceScenario'
import { fixtureSessions, fixtureSessionScale } from './fixtureRows'
import { DEMO_FIXTURE, FIXTURE_MESSAGE_SCALE } from './storeConfig'
import { cloneModel, EMPTY_MODEL } from './storeRuntime'
import { frozenDemo } from './frozenDemo'
import type { SummarySession } from '../session/timelineModel'
import { shareItemsFromRows } from '../share/shareItems'
import { PHONE_CHAT_DRAFT, PHONE_CHAT_LIVE_ID } from '~/interface/tm/mobile/phoneChatFixture'

// the offscreen parity/capture window paints its FIRST frame and then (on macOS, when
// invisible) gets no further frame callbacks, so data that arrives via a later setModel
// never paints. seeding the model synchronously from the static mock puts the whole
// fixture in that first frame. live builds are untouched (they start from EMPTY_MODEL).
export function buildFixtureModel(
  mock: typeof FIXTURE_MOCK,
  messageScale = FIXTURE_MESSAGE_SCALE,
  shareRows: readonly ShareItemRow[] = [],
): TeamMachineViewModel {
  const {
    ACTIVITY,
    ACTIVITY_BY_SESSION,
    CHANGED_FILES,
    CONVERSATION,
    SESSION_GIT_ACTIVITY,
    SESSIONS,
    TREES,
  } = mock

  const originals = fixtureSessions(SESSIONS)
  const scale = mock === FIXTURE_MOCK ? fixtureSessionScale() : 0
  const sessions = scale && scale !== originals.length
    ? originals.concat(fixtureSessions(SESSIONS, scale))
    : originals
  const ids = sessions.map(({ session }) => session.id)

  const messagesBySession: Record<string, Msg[]> = {}
  for (const id of ids) {
    messagesBySession[id] = CONVERSATION
  }
  messagesBySession['s-overview'] = CONVERSATION

  const changedFilesBySession: Record<string, ChangedFile[]> = {}
  for (const id of ids) {
    changedFilesBySession[id] = CHANGED_FILES
  }

  // per-session activity for the Feed fixture (single-select / multi-stage
  // questions + summary posts), falling back to the shared ACTIVITY array.
  const activityBySession: Record<string, ActivityItem[]> = {}
  for (const { session: { id }, seedId } of sessions) {
    // FIXTURE_MESSAGE_SCALE (TM_PERF_MESSAGE_COUNT) repeats the seed activity
    // to a deterministic long feed for scroll/perf conformance; 0 keeps the
    // authored sizes. fixture models only — live builds start from EMPTY_MODEL.
    const source = FIXTURE_MOCK.scaleActivity(
      ACTIVITY_BY_SESSION[seedId] ?? ACTIVITY,
      messageScale,
    )
    activityBySession[id] = source.map((item) => ({
      ...item,
      id: `${id}:${item.id}`,
    }))
  }
  for (const share of shareItemsFromRows(shareRows)) {
    if (!share.sessionId) continue
    activityBySession[share.sessionId]?.push({
      id: `${share.sessionId}:share:${share.id}`,
      kind: 'share',
      title: share.title,
      tsMs: share.createdAtMs,
      share,
    })
  }

  return {
    timelineBySession: {},
    timelineNextSeqBySession: {},
    conversationReplayCursorBySession: Object.fromEntries(
      ids.map((id) => [id, 0])
    ),
    messagesBySession,
    sessionContextLoadedBySession: Object.fromEntries(ids.map((id) => [id, true])),
    zeroConversationLoadedBySession: Object.fromEntries(ids.map((id) => [id, true])),
    activityBySession,
    streamingBySession: activityBySession[PHONE_CHAT_LIVE_ID]
      ? { [PHONE_CHAT_LIVE_ID]: PHONE_CHAT_DRAFT }
      : {},
    turnEndBySession: {},
    changedFilesBySession,
    changedFilesByTree: Object.fromEntries(Object.keys(TREES).map((id) => [id, CHANGED_FILES])),
    changedFilesLoadedByTree: Object.fromEntries(Object.keys(TREES).map((id) => [id, true])),
    sessionGitActivityBySession: Object.fromEntries(
      Object.entries(SESSION_GIT_ACTIVITY).map(([id, activity]) => [id, { status: 'ready' as const, activity }])
    ),
  }
}

// synchronous seed for the initial useState (fixture/parity only) — see buildFixtureModel.
export function fixtureModelSync(): TeamMachineViewModel {
  if (frozenDemo) return cloneModel(frozenDemo.model)
  if (DEMO_FIXTURE) return buildFixtureModel(DEMO_FIXTURE.mock, 0, DEMO_FIXTURE.shareItems)
  return fixtureModelForScenario(getConformanceScenario())
}

export function fixtureModelForScenario(
  selected: ConformanceScenario | null,
): TeamMachineViewModel {
  if (selected?.core.model === 'empty') return cloneModel(EMPTY_MODEL)
  const model = buildFixtureModel(FIXTURE_MOCK, undefined, selected?.core.rows.shareItems)
  if (
    selected?.drive?.catalogId.startsWith('C')
    || selected?.drive?.catalogId.startsWith('R')
  ) {
    return {
      ...model,
      zeroConversationLoadedBySession:
        selected.drive.scenarioState === 'session-c01-missing-route-header'
          ? { ...model.zeroConversationLoadedBySession, 'conformance-missing': true }
          : model.zeroConversationLoadedBySession,
      activityBySession: {
        ...model.activityBySession,
        's-codex': [{
          id: `s-codex:${selected.drive.checkpointId}`,
          kind: 'notice',
          title: selected.drive.checkpointLabel,
          body: selected.drive.semanticAssertions.join(' '),
          status: selected.drive.stateId,
          tsMs: selected.nowMs,
        }],
      },
    }
  }
  switch (selected?.drive?.scenarioState) {
    case 'session-diff-loading':
      return {
        ...model,
        sessionGitActivityBySession: {
          ...model.sessionGitActivityBySession,
          's-codex': { status: 'loading' },
        },
      }
    case 'session-diff-empty':
      return {
        ...model,
        sessionGitActivityBySession: {
          ...model.sessionGitActivityBySession,
          's-codex': {
            status: 'ready',
            activity: { root_session_id: 's-codex', file_count: 0, sessions: [], commits: [] },
          },
        },
      }
    case 'session-diff-error':
      return {
        ...model,
        sessionGitActivityBySession: {
          ...model.sessionGitActivityBySession,
          's-codex': { status: 'error', message: 'Deterministic session diff failed' },
        },
      }
    default:
      return model
  }
}

export async function fixtureModel(): Promise<TeamMachineViewModel> {
  return fixtureModelSync()
}

export function keepStable<T>(prev: T | undefined, next: T): T {
  return prev !== undefined && structurallyEqual(prev, next, 0) ? prev : next
}

// identity-preserving reuse for the per-session fetch payloads (messages/activity/
// transcript/changedFiles/commits). unlike keepStable these arrays nest past the
// session record's depth cap (a Msg's ul/rows blocks bottom out ~5 levels deep), so
// this uses an uncapped deep-equal. the arrays are bounded (summary chunks / diff
// lines / commit links) and only rebuilt once per 5s poll, so the full walk is cheap
// relative to the React commit it prevents.
export function stablePayload<T>(prev: T | undefined, next: T): T {
  return prev !== undefined && deepEqual(prev, next) ? prev : next
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) {
      if (!deepEqual(a[index], b[index])) return false
    }
    return true
  }
  const aKeys = Object.keys(a as Record<string, unknown>)
  const bKeys = Object.keys(b as Record<string, unknown>)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
  }
  return true
}

function structurallyEqual(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true
  // session/tree records bottom out ~3 levels (controls/latestSummary/command);
  // anything deeper is treated as changed rather than walked forever.
  if (depth > 4 || !a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) {
      if (!structurallyEqual(a[index], b[index], depth + 1)) return false
    }
    return true
  }
  const aKeys = Object.keys(a as Record<string, unknown>)
  const bKeys = Object.keys(b as Record<string, unknown>)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!structurallyEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], depth + 1)) {
      return false
    }
  }
  return true
}

// REST peripherals not yet on Zero. The liveness poll refreshes the version
// string; structured rows like sites/share stay in leaf Zero hooks.
export function mergePeripherals(
  previous: TeamMachineViewModel,
  version?: string
): TeamMachineViewModel {
  // the liveness poll reports the same version every few seconds; keep the model.
  if (previous.version === version) return previous
  return {
    ...previous,
    version,
  }
}

export function summarySessionFromRow(row: SessionRow): SummarySession {
  const participant = sessionParticipant(row)
  const harness = (row.harness || 'other') as Participant['harness']
  return {
    participantIds: [participant.id],
    harness,
    awaitingAnswer: !!row.awaiting_answer,
    latestSummary: row.latest_summary_headline
      ? {
          seq: Number(row.latest_summary_seq || 0),
          tsMs: Number(row.latest_summary_ts_ms || row.last_state_change_ms || 0),
          headline: row.latest_summary_headline,
          slug: row.latest_summary_slug || undefined,
          deltaTitle: row.latest_summary_delta_title || undefined,
          body: row.latest_summary_body || undefined,
          suggestedReplies: row.latest_summary_suggested_replies || undefined,
          status: row.latest_summary_status || undefined,
          statusConfidence: row.latest_summary_status_confidence ?? undefined,
          waitingOn: row.latest_summary_waiting_on || undefined,
        }
      : undefined,
  }
}

// some legacy daemon responses wrap the SessionRecord under `record:` instead of
// returning a flat view. ApiSessionView is the flat shape (the new shape); this
// guard narrows safely without an `as` so we don't lose typing at the boundary.
function isWrappedSession(value: ApiSessionView): value is ApiSessionView & { record: ApiSessionView } {
  return 'record' in value && typeof (value as { record?: unknown }).record === 'object' && (value as { record?: unknown }).record !== null
}

export function flatSession(apiSession: ApiSessionView): ApiSessionView {
  return isWrappedSession(apiSession) ? apiSession.record : apiSession
}

export { sessionTitle as titleForSession } from './sessionView'
