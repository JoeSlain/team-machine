//! a new chat that carries on from just before an earlier message, leaving the original as it was.

use std::io::{BufRead, BufReader};
use std::path::Path;

use anyhow::{Context, Result};

use crate::activity::Activity;
use crate::events::Event;
use crate::harness::Harness;
use crate::session::{self, SessionRecord};

/// the message a fork stops before, as this session recorded it.
struct Cut {
    text: String,
    ts_ms: u64,
    /// events that come before the turn it opened.
    events: u64,
    /// the native conversation it was sent to.
    conversation: Option<String>,
}

/// `event_seq` is the message's own event. `request_id` names one fork: repeating it returns the chat the first call made.
pub(crate) fn fork_before(
    source: &SessionRecord,
    event_seq: u64,
    request_id: &str,
) -> Result<SessionRecord> {
    let native = native_id(&source.id, request_id);
    let _lock = crate::session_id::FileLock::acquire(
        &crate::paths::state_dir()?
            .join("fork-locks")
            .join(format!("{native}.lock")),
    )?;
    if let Some(made) = session::resolve_harness_session_id(&native)? {
        return session::load_record_readonly(&made);
    }
    let cut = find_cut(&source.events_path, event_seq)?;
    let mut owner = source.clone();
    if cut.conversation.is_some() {
        owner.harness_session_id.clone_from(&cut.conversation);
    }
    crate::session_move::fork_native_conversation(&owner, &native, &cut.text, cut.ts_ms)?;
    let (mut fork, _) = crate::checkpoint::copy_session(source, cut.events)?;
    fork.harness_session_id = Some(native.clone());
    if source.harness == Harness::Claude {
        fork.claude_session_uuids = vec![native];
    }
    let path = crate::paths::archived_record_path(&fork.scope, &fork.id)?;
    session::write_record_at(&path, &fork).with_context(|| format!("write {}", path.display()))?;
    Ok(fork)
}

fn native_id(source: &str, request_id: &str) -> String {
    let hash = crate::federation::sha256_hex(format!("fork:{source}:{request_id}").as_bytes());
    format!(
        "{}-{}-4{}-8{}-{}",
        &hash[..8],
        &hash[8..12],
        &hash[13..16],
        &hash[17..20],
        &hash[20..32]
    )
}

fn open(path: &Path) -> Result<BufReader<std::fs::File>> {
    let file = std::fs::File::open(path).with_context(|| format!("open {}", path.display()))?;
    Ok(BufReader::new(file))
}

fn find_cut(events: &Path, event_seq: u64) -> Result<Cut> {
    let mut before = 0;
    let mut cut: Option<Cut> = None;
    for (seq, line) in (1..).zip(open(events)?.lines()) {
        let line = line?;
        if seq < event_seq {
            if !matches!(serde_json::from_str(&line), Ok(Event::TurnStart { .. })) {
                before = seq;
            }
            continue;
        }
        let message = match serde_json::from_str(&line) {
            Ok(Event::Send { ts_ms, text, .. }) => Some((ts_ms, text, None)),
            Ok(Event::Activity {
                ts_ms,
                activity:
                    Activity::UserMessage {
                        text, session_id, ..
                    },
                ..
            }) => Some((ts_ms, text, session_id)),
            _ => None,
        };
        match (&mut cut, message) {
            (None, Some((ts_ms, text, conversation))) if seq == event_seq => {
                cut = Some(Cut {
                    text: text.trim().to_string(),
                    ts_ms,
                    events: before,
                    conversation,
                });
            }
            (None, _) => break,
            (Some(cut), Some((_, _, conversation))) => cut.conversation = conversation,
            (Some(_), None) => {}
        }
        if cut.as_ref().is_some_and(|cut| cut.conversation.is_some()) {
            break;
        }
    }
    cut.context("that is not a message in this chat")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fork_before_delegates_transcript_slice_to_provider_and_refuses_unsupported_harnesses() {
        let _home = crate::machine::TempStateHome::new();
        let dir = tempfile::tempdir().unwrap();
        let claude_home = dir.path().join("claude-work");
        let project = claude_home.join("projects").join("-tmp-proj");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(
            project.join("orig-uuid.jsonl"),
            concat!(
                r#"{"type":"user","sessionId":"orig-uuid","timestamp":"2026-12-26T10:00:00.000Z","message":{"content":"first"}}"#,
                "\n",
                r#"{"type":"assistant","sessionId":"orig-uuid","timestamp":"2026-12-26T10:00:05.000Z","message":{"content":"answer"}}"#,
                "\n",
                r#"{"type":"user","sessionId":"orig-uuid","timestamp":"2026-12-26T10:01:00.000Z","message":{"content":"second"}}"#,
                "\n",
            ),
        )
        .unwrap();
        let events_path = dir.path().join("c1.events.jsonl");
        let pty_path = dir.path().join("c1.pty.log");
        let summary_path = dir.path().join("c1.md");
        std::fs::write(&pty_path, "").unwrap();
        std::fs::write(&summary_path, "").unwrap();
        let events = [
            Event::Activity {
                ts_ms: 1_798_279_200_000,
                turn_id: Some("t1".into()),
                confidence: crate::events::Confidence::Exact,
                source: "native".into(),
                activity: Activity::UserMessage {
                    text: "first".into(),
                    session_id: Some("orig-uuid".into()),
                    message_id: None,
                },
            },
            Event::Activity {
                ts_ms: 1_798_279_205_000,
                turn_id: Some("t1".into()),
                confidence: crate::events::Confidence::Exact,
                source: "native".into(),
                activity: Activity::AssistantMessage {
                    text: "answer".into(),
                    model: None,
                    effort: None,
                },
            },
            Event::Activity {
                ts_ms: 1_798_279_260_000,
                turn_id: Some("t2".into()),
                confidence: crate::events::Confidence::Exact,
                source: "native".into(),
                activity: Activity::UserMessage {
                    text: "second".into(),
                    session_id: Some("orig-uuid".into()),
                    message_id: None,
                },
            },
        ];
        let mut raw_events = String::new();
        for ev in &events {
            raw_events.push_str(&serde_json::to_string(ev).unwrap());
            raw_events.push('\n');
        }
        std::fs::write(&events_path, raw_events).unwrap();

        let source: SessionRecord = serde_json::from_value(serde_json::json!({
            "id": "c1",
            "pid": 1,
            "command": ["claude"],
            "cwd": "/tmp/proj",
            "scope": "proj",
            "harness": "claude",
            "harness_session_id": "orig-uuid",
            "claude_config_dir": claude_home.to_str().unwrap(),
            "state": "exited",
            "started_at_ms": 1,
            "socket_path": "/tmp/definitely-not-a-socket.sock",
            "pty_log_path": pty_path.to_str().unwrap(),
            "events_path": events_path.to_str().unwrap(),
            "summary_path": summary_path.to_str().unwrap(),
        }))
        .unwrap();

        let forked = fork_before(&source, 3, "req-1").expect("claude fork_before");
        let fork_native = forked.harness_session_id.as_deref().unwrap();
        assert_ne!(fork_native, "orig-uuid");
        let sliced = std::fs::read_to_string(project.join(format!("{fork_native}.jsonl"))).unwrap();
        assert_eq!(sliced.lines().count(), 2);
        assert!(sliced.contains(fork_native));

        // Repeat request_id returns the existing forked session record idempotently
        let repeated = fork_before(&source, 3, "req-1").expect("idempotent repeat");
        assert_eq!(repeated.id, forked.id);

        // Non-Claude harness is refused cleanly via provider conversation hook
        let mut codex_source = source;
        codex_source.id = "x1".into();
        codex_source.harness = Harness::Codex;
        let err = fork_before(&codex_source, 3, "req-codex").unwrap_err();
        assert!(
            err.to_string()
                .contains("only a Claude chat can go back to an earlier message"),
            "{err:#}"
        );
    }
}
