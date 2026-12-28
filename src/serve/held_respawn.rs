//! replacements that wait for the turn they were asked in to end. each is one file on the machine
//! that runs the session, so a held one outlives this daemon and the app that asked for it.

use super::*;
use crate::commands::respawn::{HeldRespawn, RespawnDaemonRequest, RespawnResult};
use crate::commands::wait::ActiveWait;

/// a session goes idle for a moment between a turn and the queued message that starts the next.
const SETTLED_MS: u64 = 3_000;

#[derive(Serialize, Deserialize)]
struct Held {
    session_id: String,
    held_at_ms: u64,
    fidelity: HeldRespawn,
    actor: crate::authorization::Actor,
    body: RespawnDaemonRequest,
    /// the summary is written into `body` once, so a retry after a restart is the same request.
    #[serde(default)]
    summarized: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn dir() -> Result<PathBuf> {
    Ok(paths::state_dir()?.join("held-respawns"))
}

fn save(held: &Held) -> Result<()> {
    let dir = dir()?;
    fs::create_dir_all(&dir)?;
    paths::atomic_write_json_private(&dir.join(format!("{}.json", held.session_id)), held)
}

fn remove(session_id: &str) -> Result<()> {
    match fs::remove_file(dir()?.join(format!("{session_id}.json"))) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

fn load() -> Vec<Held> {
    let Ok(entries) = dir().and_then(|dir| Ok(fs::read_dir(dir)?)) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| {
            let read =
                || Ok::<Held, anyhow::Error>(serde_json::from_slice(&fs::read(entry.path())?)?);
            read()
                .inspect_err(|error| tracing::warn!("read held respawn: {error:#}"))
                .ok()
        })
        .collect()
}

fn is_held(session_id: &str) -> bool {
    dir().is_ok_and(|dir| dir.join(format!("{session_id}.json")).exists())
}

/// hold `body` until the session's turn ends, replacing one already held, or cancel that one.
pub(super) fn hold(
    session_id: &str,
    mut body: RespawnDaemonRequest,
    actor: crate::authorization::Actor,
    held: HeldRespawn,
) -> Result<RespawnResult> {
    if held == HeldRespawn::Cancel {
        remove(session_id)?;
    } else {
        body.at_turn_end = None;
        body.request_id
            .get_or_insert_with(session::mint_launch_token);
        save(&Held {
            session_id: session_id.to_string(),
            held_at_ms: session::now_ms(),
            fidelity: held,
            actor,
            body,
            summarized: false,
            error: None,
        })?;
    }
    Ok(RespawnResult {
        resume_check: None,
        old_id: None,
        new_id: session_id.to_string(),
        resumed: true,
        brief_resent: false,
    })
}

/// a held replacement shows in the chat as one of its waits.
pub(super) fn waits() -> Vec<ActiveWait> {
    load()
        .into_iter()
        .map(|held| ActiveWait {
            id: format!("held-respawn-{}", held.session_id),
            label: match held.error {
                Some(error) => format!("Handoff failed: {error}")
                    .chars()
                    .take(100)
                    .collect(),
                None => "Handing off at the end of this turn".into(),
            },
            session_id: held.session_id,
            started_at_ms: held.held_at_ms,
        })
        .collect()
}

fn turn_ended(record: &session::SessionRecord) -> bool {
    !matches!(
        record.state,
        crate::state::State::Running
            | crate::state::State::Thinking
            | crate::state::State::ToolCall
    ) && session::now_ms().saturating_sub(record.last_state_change_ms) >= SETTLED_MS
}

/// write the summary of the finished turn; `None` while the turn runs or once the session is gone.
fn due(mut held: Held) -> Result<Option<Held>> {
    let Ok(record) = session::load_record_readonly(&held.session_id) else {
        remove(&held.session_id)?;
        return Ok(None);
    };
    if !session::is_record_live(&record) {
        // a session lost to a reboot keeps an open record until startup recovery resumes it.
        if record.exited_at_ms.is_some() {
            remove(&held.session_id)?;
        }
        return Ok(None);
    }
    if !turn_ended(&record) {
        return Ok(None);
    }
    if !held.summarized {
        let prompt = session_control::build_handoff_prompt_response(
            &held.session_id,
            session_control::default_handoff_lines(),
            held.fidelity == HeldRespawn::Full,
            held.body.handoff.take(),
        )?;
        // canceled while the summary was being written.
        if !is_held(&held.session_id) {
            return Ok(None);
        }
        held.body.handoff = Some(prompt.prompt);
        held.summarized = true;
        save(&held)?;
    }
    Ok(Some(held))
}

/// start every held replacement whose turn has ended.
pub(super) async fn run_due(state: &AppState, running: &Arc<std::sync::Mutex<HashSet<String>>>) {
    let held = tokio::task::spawn_blocking(load).await.unwrap_or_default();
    for mut entry in held.into_iter().filter(|entry| entry.error.is_none()) {
        let id = entry.session_id.clone();
        if !running
            .lock()
            .expect("held respawn lock")
            .insert(id.clone())
        {
            continue;
        }
        let (state, running) = (state.clone(), running.clone());
        tokio::spawn(async move {
            let failed = Held {
                session_id: id.clone(),
                held_at_ms: entry.held_at_ms,
                fidelity: entry.fidelity,
                actor: entry.actor.clone(),
                body: entry.body.clone(),
                summarized: entry.summarized,
                error: None,
            };
            // the person was authorized when they asked; the turn can outlast that ticket.
            entry.actor.issued_at_ms = session::now_ms();
            entry.actor.expires_at_ms = entry.actor.issued_at_ms
                + crate::session_move::MOVE_REQUEST_TIMEOUT.as_millis() as u64;
            let outcome = async {
                let due = tokio::task::spawn_blocking(move || due(entry)).await??;
                let Some(held) = due else {
                    return Ok::<_, anyhow::Error>(());
                };
                launch::execute_local_respawn(
                    &state,
                    held.session_id.clone(),
                    held.body,
                    held.actor,
                )
                .await
                .map_err(|error| anyhow::anyhow!(error.message))?;
                remove(&held.session_id)
            }
            .await;
            if let Err(error) = outcome {
                tracing::warn!(session_id = id, "held respawn failed: {error:#}");
                let failed = Held {
                    error: Some(format!("{error:#}")),
                    ..failed
                };
                if let Err(error) = save(&failed) {
                    tracing::warn!(session_id = id, "record held respawn failure: {error:#}");
                }
            }
            running.lock().expect("held respawn lock").remove(&id);
        });
    }
}
