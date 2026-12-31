//! the last step before a runner's process starts, shared by terminal and app sessions: everything it needs from this machine and checkout, whichever way we talk to it.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};

use crate::harness::Harness;

/// describes the wrapper itself, never the runner it starts.
const WRAPPER_ENV: &[&str] = &[
    crate::reboot_recovery::REBOOT_ADOPTION_ENV,
    crate::process_env::PROCESS_LIFETIME_ENV,
    crate::authorization::LAUNCH_ACTOR_KIND_ENV,
    crate::commands::spawn::HARNESS_HOME_PREPARED_ENV,
    crate::session::ROSTER_HIDDEN_ENV,
    // an outer agy session's shell hook belongs to it; this launch sets its own.
    crate::activity::AGY_SHELL_HOOK_ENV,
    "TM_EXECUTION_ID",
    "TM_EXECUTION_OUTPUT_DIRECTORY",
];

/// who a session's record says launched it. a non-human resume preserves the last deliberate launch's provenance.
pub(crate) fn recorded_actor_kind(
    launch_actor: &crate::authorization::Actor,
    adopt_id: Option<&str>,
) -> Result<Option<crate::authorization::ActorKind>> {
    let caller_kind = crate::authorization::wrapper_launch_actor_kind(
        launch_actor,
        std::env::var(crate::authorization::LAUNCH_ACTOR_KIND_ENV)
            .ok()
            .as_deref(),
    )?;
    if (!caller_kind.is_human()
        || std::env::var_os(crate::startup_recovery::RECOVERY_AUTO_RESUME_ENV).is_some())
        && let Some(id) = adopt_id
    {
        return Ok(crate::session::load_record(id)?.launch_actor_kind);
    }
    Ok(Some(caller_kind))
}

pub(crate) struct PreparedLaunch {
    /// the provider account's own variables.
    pub account_env: BTreeMap<String, String>,
    /// fallback defaults (`GIT_EDITOR`, `PAGER`, auto-update opt-out); explicit runner/launch env overrides them.
    pub defaults: Vec<(String, OsString)>,
    /// ours for the runner; set after `account_env` and `launch.env`.
    pub env: Vec<(String, OsString)>,
    remove: Vec<String>,
    base_path: Option<OsString>,
    /// dropping it removes the repository's linked skills once no other session uses them.
    pub workspace: Option<crate::bundle::Materialization>,
}

pub(crate) fn prepare(harness: Harness, cwd: &Path, headless: bool) -> Result<PreparedLaunch> {
    // first, so the agent and every tool it runs inherit it; a config that fails to load fails the launch itself.
    if let Ok(config) = crate::config::Config::load()
        && config.session.agent_nice > 0
    {
        // SAFETY: setpriority on the calling process has no memory effects.
        unsafe { libc::setpriority(libc::PRIO_PROCESS, 0, config.session.agent_nice) };
    }
    let mut account_env = crate::session::capture_provider_env();
    let mut remove = prepare_home(harness, cwd, &mut account_env);
    remove.extend(
        WRAPPER_ENV
            .iter()
            .chain(crate::process_env::CLAUDE_PARENT_IDENTITY_ENV)
            .map(|key| (*key).to_string()),
    );

    let mut defaults = Vec::new();
    for &(key, value) in harness.autoupdate_opt_out() {
        defaults.push((key.to_string(), value.into()));
    }
    if harness == Harness::Muse {
        // muse 1.5.4 and 1.5.5 never draw a contributor model whose session runs in a separate process.
        defaults.push((
            "MUSE_EXPERIMENTAL_TUI_SESSION_PROCESS".to_string(),
            "off".into(),
        ));
    }
    let mut default = |key: &str, value: &str, inherited: bool| {
        if !account_env.contains_key(key) && !(inherited && std::env::var_os(key).is_some()) {
            defaults.push((key.to_string(), value.into()));
        }
    };
    if harness != Harness::Shell {
        // an agent must never open an interactive editor on the user's desktop.
        default("GIT_EDITOR", "true", false);
        default("GIT_MERGE_AUTOEDIT", "no", false);
    }
    if headless || harness != Harness::Shell {
        // nobody pages through output here: a headless `git diff` sat an hour at less's `:` prompt.
        default("GIT_PAGER", "cat", true);
        default("PAGER", "cat", true);
    }

    let machine = crate::machine::Machine::load_or_init()
        .context("load process ownership machine identity")?;
    let mut env = vec![(
        crate::process_env::PROCESS_MACHINE_ENV.to_string(),
        OsString::from(machine.id().to_string()),
    )];
    if harness == Harness::Muse {
        // the macOS keychain holds one Meta credential per user, so its backend makes every profile the same account (see `accounts::muse_profile_env`).
        env.push(("TBH_CREDENTIAL_BACKEND".to_string(), "file".into()));
    }
    // every agent's git runs through the shared-checkout guard. shims go first so tool shells resolve the cwd's pinned toolchain; `program` resolves the runner itself without them.
    let base_path = account_env
        .get("PATH")
        .map(OsString::from)
        .or_else(|| std::env::var_os("PATH"));
    let shimmed = crate::process_env::prepend_mise_shims(base_path.clone());
    env.extend(crate::process_env::session_tool_env(
        cwd,
        shimmed.as_deref(),
    )?);

    let workspace = crate::bundle::Materialization::apply(harness, cwd).unwrap_or_else(|error| {
        crate::tm_eprintln!("warning: could not link this repository's skills: {error:#}");
        None
    });
    Ok(PreparedLaunch {
        account_env,
        defaults,
        env,
        remove,
        base_path,
        workspace,
    })
}

impl PreparedLaunch {
    /// call before this launch's own env goes on: it drops inherited wrapper markers and parent agent identity, and an agy launch then sets its own shell hook.
    pub fn scrub(&self, mut remove: impl FnMut(&str)) {
        self.remove.iter().for_each(|key| remove(key));
    }

    /// the runner's own binary, which its PATH named before our tool shims went first. raw commands resolve through the shims.
    pub fn program(&self, harness: Harness, argv0: &OsStr, cwd: &Path) -> OsString {
        if matches!(harness, Harness::Shell | Harness::Other) {
            return argv0.to_owned();
        }
        crate::process_env::resolve_harness_argv0(argv0, self.base_path.as_deref(), cwd)
    }

    /// release linked skills and any managed worktree this session owned, unless host shutdown or a same-id replacement already took over.
    pub fn finish(mut self, record: &crate::session::SessionRecord, host_shutdown: bool) {
        if !host_shutdown && !session_replaced_by_relaunch(record) {
            drop(self.workspace.take());
            cleanup_managed_worktree(record);
        } else {
            std::mem::forget(self.workspace.take());
        }
    }
}

/// prepare a provider's profile home and workspace trust settings through `providers/<name>.ts`.
pub(crate) fn prepare_provider_home(
    harness: Harness,
    cwd: Option<&Path>,
    env: &mut BTreeMap<String, String>,
    dry_run: bool,
) -> Result<Option<crate::scripts::HarnessPrepareHomeResult>> {
    let (name, home) = match harness {
        Harness::Agy => {
            let mut agy_env = env.clone();
            for (key, value) in std::env::vars() {
                agy_env.entry(key).or_insert(value);
            }
            ("agy", Some(crate::activity::agy_home(&agy_env)))
        }
        Harness::Claude => (
            "claude",
            env.get("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)),
        ),
        Harness::Codex => (
            "codex",
            env.get("CODEX_HOME")
                .map(PathBuf::from)
                .or_else(|| std::env::var_os("CODEX_HOME").map(PathBuf::from)),
        ),
        _ => return Ok(None),
    };
    if !crate::scripts::has_account_harness(name) {
        return Ok(None);
    }
    let prepared = crate::scripts::harness_prepare_home(
        name,
        home.as_deref(),
        cwd,
        crate::scripts::HarnessPreparePurpose::Launch,
        dry_run,
    )?;
    if let Some(prepared) = &prepared {
        env.retain(|key, _| !prepared.env_remove.contains(key));
        env.extend(prepared.env.clone());
    }
    Ok(prepared)
}

/// a launch that came through `tm run` already prepared its home; a bare `_session` has not. returns the variables the provider wants gone.
fn prepare_home(harness: Harness, cwd: &Path, env: &mut BTreeMap<String, String>) -> Vec<String> {
    if std::env::var_os(crate::commands::spawn::HARNESS_HOME_PREPARED_ENV).is_some() {
        return Vec::new();
    }
    match prepare_provider_home(harness, Some(cwd), env, false) {
        Ok(Some(prepared)) => prepared.env_remove,
        Ok(None) => Vec::new(),
        Err(error) => {
            crate::tm_eprintln!(
                "warning: could not prepare {} home: {error:#}",
                harness.as_str()
            );
            Vec::new()
        }
    }
}

/// whether a same-id replacement already owns `record`'s id (the live record carries a different launch receipt); reads without repairing, so a fresh replacement that has not bound its socket is never archived by asking.
pub(crate) fn session_replaced_by_relaunch(record: &crate::session::SessionRecord) -> bool {
    let Some(receipt) = record.launch_receipt.as_ref() else {
        return false;
    };
    crate::session::load_record_readonly(&record.id)
        .ok()
        .and_then(|current| current.launch_receipt)
        .is_some_and(|current| current != *receipt)
}

fn cleanup_managed_worktree(record: &crate::session::SessionRecord) {
    let cwd = std::env::var("TM_MANAGED_WORKTREE_PATH")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| record.cwd.clone());
    if let Err(error) = crate::worktree_lifecycle::on_session_exit(&record.id, Path::new(&cwd)) {
        crate::note!("could not release managed worktree {cwd}: {error:#}");
    }
    cleanup_review_settings();
}

fn cleanup_review_settings() {
    let Ok(settings) = std::env::var("TM_REVIEW_SETTINGS") else {
        return;
    };
    let settings = PathBuf::from(settings);
    let expected_settings_dir = crate::paths::state_dir()
        .ok()
        .map(|dir| dir.join("review-sandboxes"));
    if settings.parent() == expected_settings_dir.as_deref() {
        let _ = std::fs::remove_file(settings);
    }
}
