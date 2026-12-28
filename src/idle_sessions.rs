//! daemon idle maintenance. receipts share the existing session/scope action logs.
use crate::{
    activity::Activity,
    config::SessionConfig,
    events::{self, Event},
    harness::Harness,
    inbox::{InboxItem, InboxKind},
    session::{self, SessionRecord},
    state::State,
};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const FINISH_REFUSED_PREFIX: &str =
    "[team-machine] Your tm finish was refused, so this session is still open.";

pub(crate) fn finish_refused_text(record: &SessionRecord) -> String {
    let reason = record
        .finish_refusal
        .as_ref()
        .map_or("", |refusal| refusal.reason.as_str());
    format!(
        "{FINISH_REFUSED_PREFIX} It said: {reason}\nFix what it names and run tm finish again, and read its exit before ending the turn (in Codex, give the exec call the default yield; a 1s yield backgrounds it)."
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IdleAction {
    Compact,
    FinishRefused,
}

pub(crate) fn supports_message(harness: Harness) -> bool {
    harness.requires_submit_confirmation()
}

pub(crate) fn supports_compact(harness: Harness) -> bool {
    matches!(harness, Harness::Claude | Harness::Codex)
}

pub(crate) fn eligible(record: &SessionRecord) -> bool {
    record.headless
        && matches!(record.kind, session::SessionKind::Worker)
        && session::runner_accepts_commands(record)
        && record
            .wrapper_protocol_version
            .is_some_and(|version| version >= session::WRAPPER_PROTOCOL_IDLE_MAINTENANCE)
        && (supports_message(record.harness) || supports_compact(record.harness))
}

pub(crate) fn idle_since(record: &SessionRecord) -> u64 {
    record
        .started_at_ms
        .max(record.last_state_change_ms)
        .max(record.last_action_ts_ms.unwrap_or(0))
        .max(record.last_agent_message_ts_ms.unwrap_or(0))
}

// compaction is maintenance; input, work, or relaunch starts a new epoch
pub(crate) fn input_epoch(record: &SessionRecord, rows: &[Event]) -> u64 {
    rows.iter()
        .filter_map(|row| {
            let (ts, text) = match row {
                Event::Send {
                    ts_ms,
                    text,
                    enter: true,
                    ..
                }
                | Event::Answer {
                    ts_ms,
                    text,
                    enter: true,
                    ..
                } => (*ts_ms, text),
                Event::Activity {
                    ts_ms,
                    activity: Activity::UserMessage { text, .. },
                    ..
                } => (*ts_ms, text),
                Event::Activity {
                    ts_ms,
                    activity:
                        Activity::ToolCall { .. }
                        | Activity::FileChange { .. }
                        | Activity::SessionDiff { .. },
                    ..
                }
                | Event::Action {
                    ts_ms,
                    action: events::SessionActionKind::Spawn,
                    ..
                } => return Some(*ts_ms),
                _ => return None,
            };
            (!text.trim().starts_with("/compact")
                && !crate::title::is_compaction_or_continuation(text)
                && !text.trim().starts_with(FINISH_REFUSED_PREFIX))
            .then_some(ts)
        })
        .max()
        .unwrap_or(record.started_at_ms)
}

// quiet PTYs can still look idle while a native request is open
pub(crate) fn has_open_turn(rows: &[Event]) -> bool {
    let mut open = std::collections::HashSet::new();
    for row in rows {
        match row {
            Event::TurnStart { turn_id, .. } => {
                open.insert(turn_id);
            }
            Event::TurnEnd { turn_id, .. } => {
                open.remove(turn_id);
            }
            _ => {}
        }
    }
    !open.is_empty()
}

fn already_attempted(rows: &[Event], action: IdleAction, epoch: u64, cfg: &SessionConfig) -> bool {
    let (mut attempts, mut refusals) = (0usize, 0usize);
    for row in rows {
        let Event::Action {
            detail: Some(detail),
            ..
        } = row
        else {
            continue;
        };
        if detail.get("idle_maintenance") != Some(&serde_json::json!(action))
            || detail
                .get("input_epoch_ms")
                .and_then(serde_json::Value::as_u64)
                != Some(epoch)
        {
            continue;
        }
        if detail.get("refused").is_some() {
            refusals += 1;
        } else {
            attempts += 1;
        }
    }
    attempts > refusals || refusals >= cfg.idle_refusal_limit.map_or(1, |limit| limit.get())
}

pub(crate) fn waiting_on_owner(record: &SessionRecord, items: &[InboxItem]) -> bool {
    items.iter().any(|item| {
        item.session_id.as_deref() == Some(&record.id)
            && (item.has_pending_decision() || (item.kind == InboxKind::Share && item.is_unread()))
    })
}

fn choose_compact(
    record: &SessionRecord,
    cfg: &SessionConfig,
    now: u64,
    rows: &[Event],
    continuing: bool,
) -> Option<IdleAction> {
    if !continuing
        || !eligible(record)
        || !supports_compact(record.harness)
        || record.finished_at_ms.is_some()
        || record.state != State::Idle
        || has_open_turn(rows)
        || cfg.idle_compact_minutes == 0
        || now.saturating_sub(idle_since(record)) < cfg.idle_compact_minutes.saturating_mul(60_000)
    {
        return None;
    }
    let epoch = input_epoch(record, rows);
    (!already_attempted(rows, IdleAction::Compact, epoch, cfg)).then_some(IdleAction::Compact)
}

/// pokes a session that went idle with no activity after a refused finish
fn choose_finish_refused(
    record: &SessionRecord,
    cfg: &SessionConfig,
    now: u64,
    rows: &[Event],
    unread_mail: bool,
) -> Option<IdleAction> {
    let refusal = record.finish_refusal.as_ref()?;
    let idle_ms = cfg.finish_refused_idle_ms?;
    if !eligible(record)
        || !supports_message(record.harness)
        || record.finished_at_ms.is_some()
        || record.state != State::Idle
        || has_open_turn(rows)
        || unread_mail
        || record.awaiting_answer
        || record.pending_question.is_some()
        || now.saturating_sub(idle_since(record)) < idle_ms
    {
        return None;
    }
    let epoch = input_epoch(record, rows);
    if refusal.at_ms < epoch {
        return None;
    }
    (!already_attempted(rows, IdleAction::FinishRefused, epoch, cfg))
        .then_some(IdleAction::FinishRefused)
}

// throttle full event-log scans across idle sessions to once per minute
const PASS_INTERVAL: Duration = Duration::from_secs(60);
static LAST_PASS: Mutex<Option<Instant>> = Mutex::new(None);

pub(crate) fn run(records: Vec<SessionRecord>, cfg: SessionConfig) {
    let Ok(mut last_pass) = LAST_PASS.try_lock() else {
        return;
    };
    if last_pass.is_some_and(|at| at.elapsed() < PASS_INTERVAL) {
        return;
    }
    *last_pass = Some(Instant::now());
    let threshold_ms =
        (cfg.idle_compact_minutes > 0).then(|| cfg.idle_compact_minutes.saturating_mul(60_000));
    if threshold_ms.is_none() && cfg.finish_refused_idle_ms.is_none() {
        return;
    }
    let items = crate::inbox::snapshot();
    for snapshot in records {
        let Some(threshold_ms) = [
            threshold_ms,
            snapshot
                .finish_refusal
                .as_ref()
                .and(cfg.finish_refused_idle_ms),
        ]
        .into_iter()
        .flatten()
        .min() else {
            continue;
        };
        if !eligible(&snapshot)
            || snapshot.finished_at_ms.is_some()
            || snapshot.state != State::Idle
            || session::now_ms().saturating_sub(idle_since(&snapshot)) < threshold_ms
        {
            continue;
        }
        if let Err(error) = step(&snapshot.id, &cfg, &items) {
            tracing::warn!(session_id = snapshot.id, %error, "idle maintenance refused");
        }
    }
}

pub(crate) fn step(
    id: &str,
    cfg: &SessionConfig,
    items: &[InboxItem],
) -> Result<Option<IdleAction>> {
    let mut record = session::load_record(id)?;
    if record
        .wrapper_protocol_version
        .is_none_or(|v| v < session::WRAPPER_PROTOCOL_IDLE_MAINTENANCE)
    {
        return Ok(None);
    }
    // keep polled logs out of the resident event cache
    let rows = events::with_peek_reads(|| events::read_all_shared(&record.events_path))?;
    session::enrich_delivery_state_from_rows(&mut record, &rows);
    session::enrich_live_activity(&mut record, &rows);
    let now = session::now_ms();
    let continuing =
        crate::commands::wait::has_open_wait(id, now) || waiting_on_owner(&record, items);
    let unread = !crate::mailbox::read_unread(&record.scope, id)?.is_empty();
    let Some(action) = choose_finish_refused(&record, cfg, now, &rows, unread)
        .or_else(|| choose_compact(&record, cfg, now, &rows, continuing))
    else {
        return Ok(None);
    };
    let epoch = input_epoch(&record, &rows);
    let idle_duration_ms = now.saturating_sub(idle_since(&record));
    // record attempt before injection to prevent duplicate writes on crash; finish checks delivery only
    record_maintenance(&record, action, epoch, idle_duration_ms, false, None)?;
    // spend the epoch on ambiguous transport failures; retry only proven refusals
    let refusal = crate::control::inject_idle_action(&record, action, epoch)?;
    if let Some(reply) = refusal {
        record_maintenance(
            &record,
            action,
            epoch,
            idle_duration_ms,
            false,
            Some(&reply),
        )?;
        anyhow::bail!("idle maintenance: {reply}");
    }
    record_maintenance(&record, action, epoch, idle_duration_ms, true, None)?;
    Ok(Some(action))
}

fn record_maintenance(
    record: &SessionRecord,
    action: IdleAction,
    epoch: u64,
    idle_duration_ms: u64,
    delivered: bool,
    refused: Option<&str>,
) -> Result<()> {
    let mut detail = serde_json::json!({
        "idle_maintenance": action,
        "input_epoch_ms": epoch,
        "delivered": delivered,
    });
    if let Some(reply) = refused {
        detail["refused"] = serde_json::json!(reply);
    }
    events::record_action(
        &record.id,
        &record.scope,
        &record.events_path,
        match action {
            IdleAction::Compact => events::SessionActionKind::Command,
            IdleAction::FinishRefused => events::SessionActionKind::Send,
        },
        events::ActionActor::system("idle_maintenance"),
        events::ActionCause::IdleTimeout { idle_duration_ms },
        Some(detail),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::Activity;
    use crate::events::{ActionActor, ActionCause, Confidence, Event, SessionActionKind};

    fn worker(harness: &str) -> SessionRecord {
        serde_json::from_value(serde_json::json!({
            "id": format!("idle-{harness}"),
            "pid": 1,
            "command": [harness],
            "cwd": "/tmp/idle-finish",
            "scope": "test",
            "harness": harness,
            "kind": "worker",
            "headless": true,
            "state": "idle",
            "started_at_ms": 1_000_000,
            "last_state_change_ms": 1_000_000,
            "wrapper_protocol_version": 7,
            "runner_mode": "control",
            "parent_id": "parent-1"
        }))
        .unwrap_or_else(|error| panic!("worker {harness}: {error}"))
    }

    #[test]
    fn idle_recovery_retries_only_once_until_new_input() {
        {
            let cfg = SessionConfig {
                finish_refused_idle_ms: Some(60_000),
                ..SessionConfig::default()
            };
            let mut record = worker("codex");
            let call = |ts_ms| Event::Activity {
                ts_ms,
                turn_id: None,
                source: "test".into(),
                confidence: Confidence::Exact,
                activity: Activity::ToolCall {
                    call_id: None,
                    tool: "exec".into(),
                    args_preview: "tm finish --handoff h.md".into(),
                    status: crate::activity::ToolStatus::Done,
                    result: None,
                    description: None,
                },
            };
            let rows = vec![call(1_000_500)];
            let now = 1_000_600 + 60_000;
            assert_eq!(
                choose_finish_refused(&record, &cfg, now, &rows, false),
                None
            );
            record.finish_refusal = Some(session::FinishRefusal {
                at_ms: 1_000_600,
                reason: "session idle-codex still owns open tasks".into(),
            });
            assert_eq!(
                choose_finish_refused(&record, &cfg, now, &rows, false),
                Some(IdleAction::FinishRefused)
            );
            assert!(finish_refused_text(&record).contains("still owns open tasks"));
            assert_eq!(choose_finish_refused(&record, &cfg, now, &rows, true), None);
            let mut told = rows.clone();
            told.push(Event::Action {
                ts_ms: now,
                action: SessionActionKind::Send,
                actor: ActionActor::system("idle_maintenance"),
                cause: ActionCause::IdleTimeout {
                    idle_duration_ms: 0,
                },
                detail: Some(serde_json::json!({
                    "idle_maintenance": "finish_refused",
                    "input_epoch_ms": 1_000_500,
                    "delivered": true,
                })),
            });
            assert_eq!(
                choose_finish_refused(&record, &cfg, now, &told, false),
                None
            );
            let mut worked = rows.clone();
            worked.push(call(1_000_700));
            assert_eq!(
                choose_finish_refused(&record, &cfg, now + 100, &worked, false),
                None
            );
        }
    }
}
