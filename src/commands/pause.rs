//! `tm session pause` / `tm session pause --off`: hold everything automated for a session, or let it flow again.
//! Both go through the daemon route the app uses, so the session row updates at once.

use anyhow::Result;

use crate::pause::{PauseOp, PauseResult};
use crate::session;

#[derive(Debug, Clone)]
pub struct PauseRequest {
    /// Session id, slug, alias, or agent id.
    pub session: String,
    pub op: PauseOp,
    pub json: bool,
}

pub fn run(request: PauseRequest) -> Result<i32> {
    let result = match pause_session(&request) {
        Err(error) if crate::commands::federated::names_no_session(&error) => {
            pause_agent_here(&request)?.ok_or(error)?
        }
        result => result?,
    };
    if request.json {
        println!("{}", serde_json::to_string_pretty(&result)?);
    } else if result.session.contains(':') {
        println!(
            "{} {}: no session holds it, so only its desired state changed",
            if result.paused { "paused" } else { "resumed" },
            result.session
        );
    } else if result.paused {
        println!(
            "paused {}: nothing automated reaches it; {} message(s) held. resume with: tm session pause {} --off",
            result.session, result.backlog, request.session
        );
    } else if result.backlog > 0 {
        println!(
            "resumed {}: {} held message(s) wait in the app to send or clear",
            result.session, result.backlog
        );
    } else {
        println!(
            "resumed {}: {} held message(s) delivered",
            result.session, result.delivered
        );
    }
    Ok(0)
}

fn pause_session(request: &PauseRequest) -> Result<PauseResult> {
    let id = crate::succession::current(&session::resolve_id(&request.session)?)?;
    crate::commands::federated::DaemonClient::load_for_session(&id)?.post_json(
        &crate::commands::federated::session_path(&id, "pause"),
        &serde_json::json!({ "op": request.op }),
    )
}

/// a machine or project agent keeps its state here. a network agent's host answers through
/// the daemon, so reaching this point means it did not.
fn pause_agent_here(request: &PauseRequest) -> Result<Option<PauseResult>> {
    let cwd = std::env::current_dir()?;
    let Ok(agent) = crate::agents::resolve_control_target(&cwd, &request.session) else {
        return Ok(None);
    };
    if crate::agents::remote_owner(&agent, &cwd)?.is_some() {
        return Ok(None);
    }
    crate::pause::apply_unheld(&agent, request.op).map(Some)
}
