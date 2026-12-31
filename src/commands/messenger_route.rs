//! `route` in `channels/<account>.ts`: a function of the owner's that says who hears each message.
//! every choice is recorded here, by the daemon that ran the function, so the bridge can only
//! deliver to who was chosen, and who was chosen may answer in that thread.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::commands::messenger_ingress::MessengerRoute;
use crate::commands::workflow::{self, ScriptRunOptions};

const TIMEOUT: Duration = Duration::from_secs(15);
const KEEP_MS: u64 = 30 * 24 * 60 * 60 * 1000;
const KEEP: usize = 5_000;
static RECORD: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChannelMessage {
    pub channel: String,
    pub thread: String,
    pub author: String,
    pub text: String,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub mentions_bot: bool,
    #[serde(default)]
    pub recent: Vec<RecentMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RecentMessage {
    pub author: String,
    pub text: String,
    pub seconds_before: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Choice {
    account: String,
    channel: String,
    thread: String,
    /// none when nobody hears it
    pub session: Option<String>,
    /// the run it was delivered to
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// why it went to the channel's own session instead
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub at_ms: u64,
}

type Choices = BTreeMap<String, Choice>;

fn load() -> Result<Choices> {
    let path = crate::paths::state_dir()?.join("messenger-choices.json");
    match std::fs::read(&path) {
        Ok(bytes) => {
            serde_json::from_slice(&bytes).with_context(|| format!("parse {}", path.display()))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Choices::new()),
        Err(error) => Err(error).with_context(|| format!("read {}", path.display())),
    }
}

/// changes the record under its lock. `change` returns what the caller needs from it.
fn update<T>(change: impl FnOnce(&mut Choices) -> T) -> Result<T> {
    let _guard = RECORD.lock().unwrap_or_else(|error| error.into_inner());
    let mut choices = load()?;
    let out = change(&mut choices);
    let oldest = crate::session::now_ms().saturating_sub(KEEP_MS);
    choices.retain(|_, choice| choice.at_ms >= oldest);
    if choices.len() > KEEP {
        let mut times: Vec<u64> = choices.values().map(|choice| choice.at_ms).collect();
        times.sort_unstable();
        let cut = times[choices.len() - KEEP];
        choices.retain(|_, choice| choice.at_ms >= cut);
    }
    crate::paths::atomic_write_json_private(
        &crate::paths::state_dir()?.join("messenger-choices.json"),
        &choices,
    )?;
    Ok(out)
}

pub(crate) fn chosen(message_id: &str) -> Option<Choice> {
    load().ok()?.remove(message_id)
}

/// the sessions this account's function has chosen lately
pub(crate) fn chosen_sessions(account: &str) -> Vec<String> {
    let mut sessions: Vec<String> = load()
        .unwrap_or_default()
        .into_values()
        .filter(|choice| choice.account == account)
        .filter_map(|choice| choice.session)
        .collect();
    sessions.sort();
    sessions.dedup();
    sessions
}

/// everyone chosen for one thread, who may all answer in it
pub(crate) fn thread_choices(account: &str, channel: &str, thread: &str) -> Vec<Choice> {
    load()
        .unwrap_or_default()
        .into_values()
        .filter(|c| c.account == account && c.channel == channel && c.thread == thread)
        .filter(|c| c.session.is_some())
        .collect()
}

pub(crate) fn delivered(message_id: &str, session: &str, session_id: &str) -> Result<()> {
    update(|choices| {
        if let Some(choice) = choices.get_mut(message_id) {
            choice.session = Some(session.to_owned());
            choice.session_id = Some(session_id.to_owned());
        }
    })
}

/// who hears the message, or none for nobody. asking again about the same message gives the
/// same answer: slack sends a message that tags the bot twice.
pub(crate) fn choose(
    account: &str,
    script: &Path,
    usual: &str,
    message_id: &str,
    message: &ChannelMessage,
) -> Result<Option<String>> {
    let choices = load()?;
    if let Some(choice) = choices.get(message_id) {
        return Ok(choice.session.clone());
    }
    let holder = choices
        .values()
        .filter(|c| {
            c.account == account && c.channel == message.channel && c.thread == message.thread
        })
        .filter(|c| c.session.is_some())
        .max_by_key(|c| c.at_ms)
        .and_then(|c| c.session.as_deref())
        .map(|session| session.strip_prefix("global:").unwrap_or(session));
    let mut request = serde_json::to_value(message)?;
    if let Some(holder) = holder {
        request["holder"] = holder.into();
    }
    let (session, note) = match run(script, request) {
        Ok(Value::Null) => (None, None),
        Ok(Value::String(name)) if !name.trim().is_empty() => (Some(qualified(name.trim())), None),
        Ok(other) => {
            let note = format!("the channel's route function returned {other}, which names nobody");
            (Some(usual.to_owned()), Some(note))
        }
        Err(error) => {
            let reason = format!("{error:#}");
            let reason = reason.lines().next().unwrap_or_default();
            let note = format!("the channel's route function failed: {reason}");
            (Some(usual.to_owned()), Some(note))
        }
    };
    if let Some(note) = &note {
        eprintln!("[tm serve] channel {account}: {note}");
    }
    let choice = Choice {
        account: account.to_owned(),
        channel: message.channel.clone(),
        thread: message.thread.clone(),
        session,
        session_id: None,
        note,
        at_ms: crate::session::now_ms(),
    };
    update(|choices| {
        let kept = choices.entry(message_id.to_owned()).or_insert(choice);
        kept.session.clone()
    })
}

/// an agent this fleet configures goes by its full name, so it can be started on demand
fn qualified(name: &str) -> String {
    let configured = crate::tree::global().is_ok_and(|tree| tree.agents.contains_key(name));
    if configured {
        format!("global:{name}")
    } else {
        name.to_owned()
    }
}

fn run(script: &Path, request: Value) -> Result<Value> {
    let cwd = std::env::temp_dir();
    let env = Default::default();
    let output = workflow::run_bun_module(
        script,
        None,
        serde_json::json!({
            "ctx": crate::scripts::script_context(Path::new("/")),
            "request": request,
        }),
        &ScriptRunOptions {
            cwd: &cwd,
            timeout: TIMEOUT,
            env: &env,
            background: false,
            clean_schedule_env: false,
            scheduled_id: None,
            hook_id: None,
            hook_event: None,
            session_id: None,
        },
        None,
    )?;
    output
        .result
        .map_err(|error| anyhow::anyhow!("{}", error.trim_start_matches("Error: ")))
}

/// what the agent reads above the message: how to answer, and why it came here if that is not plain
pub(crate) fn instructions(route: &MessengerRoute, note: Option<&str>) -> String {
    let mut lines = Vec::new();
    if let Some(note) = note {
        lines.push(format!("This came to you because {note}."));
    }
    if let Some(channel) = &route.channel_id {
        lines.push(format!(
            "To reply in this Slack thread, run `tm app messenger post {} --channel {channel} --thread {} --text-stdin` with the reply on stdin.",
            route.account_id, route.thread_id
        ));
    }
    lines.join("\n")
}
