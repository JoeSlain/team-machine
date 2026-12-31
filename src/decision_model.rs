use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result};
use serde::Serialize;
use serde_json::Value;

use crate::commands::workflow::{self, ScriptRunOptions};
use crate::config_engine::DecisionModelSettings;

const TIMEOUT: Duration = Duration::from_secs(12);
const RULE: &str = "decision-model";

/// what a script needs to ask the decision model
#[derive(Debug, Clone, Serialize)]
pub(crate) struct DecisionModel {
    module: PathBuf,
    pub(crate) settings: DecisionModelSettings,
    /// the owner's `rules/decision-model.ts`, which answers in the model's place
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) rule: Option<PathBuf>,
}

/// the configured decision model, or none when neither a model nor a rule is set.
pub(crate) fn configured() -> Option<DecisionModel> {
    let settings = crate::config_engine::runtime_global_snapshot()
        .ok()
        .and_then(|snapshot| Some(snapshot.engine.as_ref()?.value.decision_model.clone()))
        .unwrap_or_default();
    let rule = crate::tree::global()
        .ok()
        .and_then(|tree| tree.rules.get(RULE).cloned());
    if settings.model.is_none() && rule.is_none() {
        return None;
    }
    let module = crate::scripts::package_dir().ok()?.join("src/decide.ts");
    Some(DecisionModel {
        module,
        settings,
        rule,
    })
}

/// Answers `request` in a process of its own: the warm rule worker is shared by placement, windows
/// and mail, which must never wait on a network call.
pub(crate) fn ask(request: &Value) -> Result<Value> {
    let model = configured().context("no decision model is set up")?;
    let cwd = std::env::temp_dir();
    let env = Default::default();
    let output = workflow::run_bun_module(
        &model.module,
        None,
        serde_json::json!({
            "ctx": crate::scripts::script_context(Path::new("/")),
            "settings": model.settings,
            "rule": model.rule,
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
    // the reason, without the script's stack
    output.result.map_err(|error| {
        let reason = error.lines().next().unwrap_or_default();
        anyhow::anyhow!("{}", reason.trim_start_matches("Error: ").to_owned())
    })
}
