use std::collections::BTreeMap;

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};

use crate::machine::MachineLoad;

#[derive(Serialize)]
pub(crate) struct Observation<'a> {
    pub machine_id: &'a str,
    pub label: &'a str,
    pub load: Load,
}

pub(crate) fn observations(
    machines: &[crate::commands::network::MachineInfo],
) -> Vec<Observation<'_>> {
    machines
        .iter()
        .map(|machine| Observation {
            machine_id: &machine.machine_id,
            label: &machine.label,
            load: machine.load.as_ref().map(Into::into).unwrap_or_default(),
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuietRunRecord {
    pub started_ms: u64,
    pub ended_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub(crate) struct QuietQueueFacts {
    pub held: bool,
    pub pending: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub background_heavy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oldest_pending_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_ended_ms: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub recent_runs: Vec<QuietRunRecord>,
    pub heavy_held: u32,
    pub local_active_sessions: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub admission_timeout_ms: Option<u64>,
}

#[derive(Default, Serialize)]
pub(crate) struct Load {
    pub cores: u64,
    pub load_1m: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_idle_percent: Option<f64>,
    pub io_stalled_processes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub io_full_avg60: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub free_disk_gib: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_free_disk_gib: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet_loan_until_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet_queue: Option<QuietQueueFacts>,
}

impl From<&MachineLoad> for Load {
    fn from(load: &MachineLoad) -> Self {
        let disk = crate::admission::Reading::of(load);
        Self {
            cores: load.cores,
            load_1m: Some(load.load_1m),
            cpu_idle_percent: load.cpu_idle_percent,
            io_stalled_processes: load.io_stalled_processes,
            io_full_avg60: load.io_full_avg60,
            free_disk_gib: disk.free_disk_gib,
            home_free_disk_gib: disk.home_free_disk_gib,
            quiet_loan_until_ms: load
                .windows
                .as_ref()
                .and_then(|windows| windows.quiet_loan_until_ms),
            quiet_queue: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Verdict {
    Allow,
    Wait,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum QuietVerdict {
    Allow,
    Wait,
    Refuse,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct QuietDecision {
    decision: QuietVerdict,
    reason: String,
    #[serde(default)]
    max_lease_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LoadPressure {
    pub value: f64,
    pub threshold: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Decision {
    decision: Verdict,
    reason: String,
    pub heavy_idle_percent: f64,
    pub(crate) narrow_idle_percent: Option<f64>,
    pub load_per_core_pressure: Option<LoadPressure>,
    quiet: Option<QuietDecision>,
    pub governor_recovery_idle_percent: Option<f64>,
    pub max_sessions: Option<u32>,
    pub maximum_io_stalled_processes: Option<u32>,
    pub maximum_load_per_core: Option<f64>,
    /// cores a heavy window reserves when neither `--cores` nor its profile names them.
    heavy_cores: Option<std::num::NonZeroU32>,
    /// added to the machine's configured `heavy_tier` when movable heavy work is ranked.
    #[serde(default)]
    pub heavy_tier: u32,
    /// a request given at least this priority starts through `decision: wait`; every other limit still holds it.
    pass_priority: Option<i32>,
    /// so does a request for at most this many cores.
    pass_cores: Option<u32>,
}

impl Default for Decision {
    fn default() -> Self {
        Self {
            decision: Verdict::Allow,
            reason: "no window policy configured".into(),
            heavy_idle_percent: 0.0,
            narrow_idle_percent: None,
            load_per_core_pressure: None,
            quiet: None,
            governor_recovery_idle_percent: None,
            max_sessions: None,
            maximum_io_stalled_processes: None,
            maximum_load_per_core: None,
            heavy_cores: None,
            heavy_tier: 0,
            pass_priority: None,
            pass_cores: None,
        }
    }
}

impl Decision {
    pub(crate) fn quiet_refusal(&self) -> Option<&str> {
        let quiet = self.quiet.as_ref()?;
        match quiet.decision {
            QuietVerdict::Refuse => Some(&quiet.reason),
            QuietVerdict::Allow | QuietVerdict::Wait => None,
        }
    }

    pub(crate) fn quiet_wait(&self) -> Option<&str> {
        let quiet = self.quiet.as_ref()?;
        match quiet.decision {
            QuietVerdict::Wait => Some(&quiet.reason),
            QuietVerdict::Allow | QuietVerdict::Refuse => None,
        }
    }

    pub(crate) fn quiet_max_lease_ms(&self) -> Option<u64> {
        self.quiet
            .as_ref()
            .and_then(|quiet| quiet.max_lease_ms)
            .filter(|&ms| ms > 0)
    }

    // a quiet request admitted once keeps that admission while it queues, so a
    // host loan that ends mid-wait does not refuse it; a scripted wait stays live.
    pub(crate) fn keep_quiet_admission(&mut self) {
        if self
            .quiet
            .as_ref()
            .is_some_and(|quiet| quiet.decision == QuietVerdict::Refuse)
        {
            self.quiet = None;
        }
    }

    pub(crate) fn idle_floor(&self, narrow: bool) -> f64 {
        if narrow {
            self.narrow_idle_percent.unwrap_or(self.heavy_idle_percent)
        } else {
            self.heavy_idle_percent
        }
    }

    /// a narrow or resource-sized probe is one bounded command and reserves one core.
    pub(crate) fn default_cores(&self, light: bool) -> u32 {
        if light {
            1
        } else {
            self.heavy_cores.map_or(1, std::num::NonZeroU32::get)
        }
    }

    pub(crate) fn wait(&self) -> Option<&str> {
        match self.decision {
            Verdict::Allow => None,
            Verdict::Wait => Some(&self.reason),
        }
    }

    pub(crate) fn heavy_hold(&self) -> Option<crate::machine::HeavyWindowHold> {
        self.wait().map(|reason| crate::machine::HeavyWindowHold {
            reason: reason.to_owned(),
            pass_priority: self.pass_priority,
            pass_cores: self.pass_cores,
        })
    }

    pub(crate) fn host_admission(&self) -> AdmitHeavyHostAdmission<'_> {
        AdmitHeavyHostAdmission {
            decision: self.decision,
            reason: &self.reason,
            heavy_idle_percent: self.heavy_idle_percent,
            narrow_idle_percent: self.narrow_idle_percent,
            pass_priority: self.pass_priority,
            pass_cores: self.pass_cores,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
pub(crate) struct AdmitHeavyHostAdmission<'a> {
    decision: Verdict,
    reason: &'a str,
    heavy_idle_percent: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    narrow_idle_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pass_priority: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pass_cores: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AdmitHeavyIdleAverage {
    pub cores: f64,
    pub observed_ms: u64,
    pub fresh_until_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AdmitHeavyIdleSample {
    pub at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idle_since_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub light_since_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub average: Option<AdmitHeavyIdleAverage>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AdmitHeavyEntry<'a> {
    pub id: &'a str,
    pub kind: crate::windows::WindowKind,
    pub cores: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub narrow: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub resource_sized: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub requires_console: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub movable: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub service: bool,
    pub holder_pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pgid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<&'a str>,
    pub command: &'a str,
    pub since_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet_wait: Option<crate::windows::QuietWait>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub noise_wait: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alone_since_ms: Option<u64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub unavailable: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub quiet_deferred: bool,
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub yielded: u32,
    #[serde(skip_serializing_if = "is_zero_i32")]
    pub priority: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub boost: Option<i32>,
    #[serde(skip_serializing_if = "is_zero_u64")]
    pub memory_mib: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_memory_mib: Option<u64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub memory_exempt: bool,
    #[serde(skip_serializing_if = "slice_is_empty")]
    pub scopes: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub successor_of: Option<&'a str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub hold_cores: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub quiet_yields_heavy: bool,
}

fn is_zero_i32(value: &i32) -> bool {
    *value == 0
}
fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}
fn is_zero_u64(value: &u64) -> bool {
    *value == 0
}
fn slice_is_empty(values: &&[String]) -> bool {
    values.is_empty()
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AdmitHeavyMeasured<'a> {
    pub now_ms: u64,
    pub cores: u64,
    pub governor_paused_jobs: u32,
    pub recovery_idle_percent: f64,
    pub cpu_idle_percent: Option<f64>,
    pub free_disk_gib: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub free_disk_volume: Option<String>,
    pub home_free_disk_gib: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home_free_disk_volume: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_disk_used_percent: Option<f64>,
    pub memory_pressure: Option<crate::machine::MemoryPressureLevel>,
    pub memory_available_bytes: Option<u64>,
    pub console_aqua: Option<bool>,
    pub host_admission: AdmitHeavyHostAdmission<'a>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AdmitHeavyPolicy {
    pub heavy_windows: u32,
    pub heavy_memory_mib: Option<u64>,
    pub heavy_unsized_memory_mib_per_core: Option<u64>,
    pub minimum_available_memory_mib: u64,
    pub minimum_free_disk_gib: f64,
    pub minimum_home_free_disk_gib: f64,
    pub maximum_external_disk_used_percent: f64,
    pub whole_host_idle_percent: Option<f64>,
    pub priority_aging_secs: u64,
    pub priority_aging_step: u32,
    pub priority_aging_ceiling: Option<i32>,
    pub heavy_backfill_secs: u64,
    pub quiet_admits_narrow: bool,
    pub quiet_exclusive_drain_secs: u64,
    pub quiet_noise_hold_secs: u64,
    pub idle_heavy_lend_ms: u64,
    pub idle_heavy_sample_ms: u64,
    pub heavy_limits: Option<crate::config_engine::HeavyLimits>,
    pub live_agents: Option<u32>,
}

impl AdmitHeavyEntry<'static> {
    pub(crate) fn probe() -> Self {
        AdmitHeavyEntry {
            id: "probe",
            kind: crate::windows::WindowKind::Heavy,
            cores: 1,
            narrow: false,
            resource_sized: false,
            requires_console: false,
            movable: false,
            service: false,
            holder_pid: 1,
            pgid: None,
            session: None,
            command: "probe",
            since_ms: 0,
            granted_ms: None,
            quiet_wait: None,
            noise_wait: false,
            alone_since_ms: None,
            unavailable: false,
            quiet_deferred: false,
            yielded: 0,
            priority: 0,
            boost: None,
            memory_mib: 0,
            expected_memory_mib: None,
            memory_exempt: false,
            scopes: &[],
            successor_of: None,
            hold_cores: false,
            quiet_yields_heavy: false,
        }
    }
}

#[derive(Default, Serialize)]
pub(crate) struct AdmitHeavyQueue<'a> {
    pub grants: Vec<AdmitHeavyEntry<'a>>,
    pub pending: Vec<AdmitHeavyEntry<'a>>,
    pub idle_samples: BTreeMap<&'a str, AdmitHeavyIdleSample>,
    pub cpu_repayments: &'a [crate::windows::CpuRepayment],
}

#[derive(Serialize)]
pub(crate) struct AdmitHeavyState<'a, Q> {
    #[serde(flatten)]
    pub queue: Q,
    pub measured: AdmitHeavyMeasured<'a>,
    pub policy: AdmitHeavyPolicy,
}

#[derive(Serialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
enum AdmitHeavyRequest<'a> {
    AdmitHeavy { entry: AdmitHeavyEntry<'a> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AdmitHeavyVerdict {
    Allow,
    Wait,
    Refuse,
    Unavailable,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AdmitHeavyDecision {
    pub decision: AdmitHeavyVerdict,
    pub reason: String,
    #[allow(dead_code)]
    pub charged_cores: u32,
    #[serde(default)]
    pub lend_from: Vec<String>,
    #[serde(default)]
    pub waits_on_cpu_idle: bool,
    #[serde(default)]
    pub draining_whole_host_head: Option<String>,
    #[serde(default)]
    pub quiet_blocker: Option<String>,
}

fn is_legacy_admit_heavy_reply(value: &serde_json::Value) -> bool {
    let Some(obj) = value.as_object() else {
        return true;
    };
    !obj.contains_key("charged_cores")
        || !obj.contains_key("lend_from")
        || obj.contains_key("launcher")
        || obj.contains_key("deadline_seconds")
        || obj.contains_key("pressure")
}

fn default_window_rule_path() -> Result<std::path::PathBuf> {
    Ok(crate::scripts::defaults_dir()?.join("rules/window.ts"))
}

pub(crate) fn admit_heavy(
    state: &AdmitHeavyState<'_, impl Serialize>,
    entry: AdmitHeavyEntry<'_>,
) -> Result<AdmitHeavyDecision> {
    let rule_path = crate::tree::rule("window")?;
    let default_path = default_window_rule_path()?;
    let input = serde_json::json!({
        "state": state,
        "request": AdmitHeavyRequest::AdmitHeavy { entry },
        "ctx": crate::scripts::script_context(std::path::Path::new("/")),
    });
    let timeout = std::time::Duration::from_secs(10);
    let custom_rule = rule_path != default_path;
    let raw =
        crate::scripts::run_module_json::<serde_json::Value>(&rule_path, input.clone(), timeout);
    let fallback = || -> Result<serde_json::Value> {
        static WARNED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
        WARNED.get_or_init(|| {
            tracing::warn!(
                path = %rule_path.display(),
                "rules/window.ts did not handle operation 'admit_heavy'; falling back to team-machine/defaults/rules/window"
            );
        });
        crate::scripts::run_module_json::<serde_json::Value>(&default_path, input.clone(), timeout)
    };
    let value = match raw {
        Ok(value) if custom_rule && is_legacy_admit_heavy_reply(&value) => fallback()?,
        Ok(value) => value,
        Err(_) if custom_rule => fallback()?,
        Err(error) => return Err(error),
    };
    let decision: AdmitHeavyDecision = serde_json::from_value(value).map_err(|error| {
        anyhow::anyhow!(
            "decode admit_heavy verdict from {}: {error}",
            rule_path.display()
        )
    })?;
    ensure!(
        !decision.reason.trim().is_empty(),
        "window policy returned an empty admit_heavy reason"
    );
    Ok(decision)
}

/// Detect a user-customized `rules/window.ts` that copied the legacy 2-branch template
/// without handling `operation: 'admit_heavy'`, so `tm context check` reports a clear warning.
pub(crate) fn legacy_window_rule_warning() -> Option<crate::config_engine::ConfigError> {
    let rule_path = crate::tree::rule("window").ok()?;
    let default_path = default_window_rule_path().ok()?;
    if rule_path == default_path {
        return None;
    }
    let probe_entry = AdmitHeavyEntry::probe();
    let default_admission = Decision::default();
    let probe_state = AdmitHeavyState {
        queue: AdmitHeavyQueue::default(),
        measured: AdmitHeavyMeasured {
            now_ms: 1_000,
            cores: 8,
            governor_paused_jobs: 0,
            recovery_idle_percent: 10.0,
            cpu_idle_percent: Some(90.0),
            free_disk_gib: Some(100.0),
            free_disk_volume: None,
            home_free_disk_gib: Some(100.0),
            home_free_disk_volume: None,
            external_disk_used_percent: None,
            memory_pressure: Some(crate::machine::MemoryPressureLevel::Normal),
            memory_available_bytes: Some(8 * 1024 * 1024 * 1024),
            console_aqua: Some(true),
            host_admission: default_admission.host_admission(),
        },
        policy: AdmitHeavyPolicy {
            heavy_windows: 4,
            heavy_memory_mib: None,
            heavy_unsized_memory_mib_per_core: None,
            minimum_available_memory_mib: 0,
            minimum_free_disk_gib: 10.0,
            minimum_home_free_disk_gib: 10.0,
            maximum_external_disk_used_percent: 0.0,
            whole_host_idle_percent: None,
            priority_aging_secs: 0,
            priority_aging_step: 1,
            priority_aging_ceiling: None,
            heavy_backfill_secs: 600,
            quiet_admits_narrow: false,
            quiet_exclusive_drain_secs: 300,
            quiet_noise_hold_secs: 300,
            idle_heavy_lend_ms: 0,
            idle_heavy_sample_ms: 0,
            heavy_limits: None,
            live_agents: None,
        },
    };
    let input = serde_json::json!({
        "state": probe_state,
        "request": AdmitHeavyRequest::AdmitHeavy { entry: probe_entry },
        "ctx": crate::scripts::script_context(std::path::Path::new("/")),
    });
    let reply = crate::scripts::run_module_json::<serde_json::Value>(
        &rule_path,
        input,
        std::time::Duration::from_secs(5),
    );
    let legacy = match reply {
        Ok(value) => is_legacy_admit_heavy_reply(&value),
        Err(_) => true,
    };
    legacy.then(|| {
        crate::config_engine::ConfigError::new(
            rule_path,
            "",
            "rules/window.ts does not handle operation 'admit_heavy' (falling back to team-machine/defaults/rules/window); delegate 'admit_heavy' to decideAdmitHeavy from 'team-machine/defaults/rules/window'",
        )
    })
}

#[derive(Serialize)]
struct State<'a> {
    observed_at_ms: u64,
    machines: &'a [Observation<'a>],
}

#[derive(Clone, Copy, Default, Serialize)]
pub(crate) struct Terms<'a> {
    pub profile: Option<&'a str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub include_quiet: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub include_governor_recovery: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub include_session_limit: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub include_window_limits: bool,
}

impl Terms<'_> {
    pub(crate) fn policy_projection() -> Self {
        Self {
            include_quiet: true,
            include_session_limit: true,
            include_window_limits: true,
            ..Default::default()
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
enum Request<'a> {
    Window {
        #[serde(flatten)]
        terms: Terms<'a>,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Response {
    machines: BTreeMap<String, Decision>,
}

pub(crate) fn evaluate(
    observed_at_ms: u64,
    machines: &[Observation<'_>],
    terms: Terms<'_>,
) -> Result<BTreeMap<String, Decision>> {
    if machines.is_empty() {
        return Ok(machines
            .iter()
            .map(|host| (host.machine_id.into(), Decision::default()))
            .collect());
    }
    let response: Response = crate::policy_command::decide(
        "window",
        &State {
            observed_at_ms,
            machines,
        },
        &Request::Window { terms },
    )?;
    ensure!(
        response.machines.len() == machines.len(),
        "window policy must answer for every observed machine"
    );
    for machine in machines {
        let Some(decision) = response.machines.get(machine.machine_id) else {
            anyhow::bail!("window policy omitted machine {}", machine.label);
        };
        ensure!(
            !decision.reason.trim().is_empty()
                && (!terms.include_quiet
                    || decision.quiet.as_ref().is_some_and(|quiet| {
                        !quiet.reason.trim().is_empty()
                            && quiet.max_lease_ms.is_none_or(|ms| ms > 0)
                    }))
                && (!terms.include_governor_recovery
                    || decision
                        .governor_recovery_idle_percent
                        .is_some_and(|idle| (0.0..=100.0).contains(&idle)))
                && (0.0..=100.0).contains(&decision.heavy_idle_percent)
                && decision
                    .narrow_idle_percent
                    .is_none_or(|idle| (0.0..=decision.heavy_idle_percent).contains(&idle))
                && decision.heavy_cores.is_none_or(|heavy| {
                    machine.load.cores == 0
                        || u64::from(heavy.get())
                            <= crate::admission::max_request_cores(
                                machine.load.cores,
                                decision.heavy_idle_percent,
                            )
                })
                && decision.load_per_core_pressure.is_none_or(|pressure| {
                    pressure.value.is_finite()
                        && pressure.threshold >= 0.0
                        && pressure.value > pressure.threshold
                }),
            "window policy returned an invalid verdict for {}",
            machine.label
        );
    }
    Ok(response.machines)
}

pub(crate) fn evaluate_local(
    machine: &crate::machine::Machine,
    observed_at_ms: u64,
    load: Load,
    terms: Terms<'_>,
) -> Result<Decision> {
    let mut decisions = evaluate(
        observed_at_ms,
        &[Observation {
            machine_id: machine.id(),
            label: machine.label(),
            load,
        }],
        terms,
    )?;
    Ok(decisions.remove(machine.id()).expect("observed machine"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_wait_survives_keep_quiet_admission() {
        let mut wait_decision: Decision = serde_json::from_value(serde_json::json!({
            "decision": "allow",
            "reason": "healthy",
            "heavy_idle_percent": 0.0,
            "quiet": {
                "decision": "wait",
                "reason": "debouncing quiet window",
                "max_lease_ms": 300000
            }
        }))
        .unwrap();
        assert!(wait_decision.quiet_refusal().is_none());
        assert_eq!(wait_decision.quiet_wait(), Some("debouncing quiet window"));
        assert_eq!(wait_decision.quiet_max_lease_ms(), Some(300_000));
        wait_decision.keep_quiet_admission();
        assert_eq!(wait_decision.quiet_wait(), Some("debouncing quiet window"));

        let mut refuse_decision: Decision = serde_json::from_value(serde_json::json!({
            "decision": "allow",
            "reason": "healthy",
            "heavy_idle_percent": 0.0,
            "quiet": {
                "decision": "refuse",
                "reason": "disabled"
            }
        }))
        .unwrap();
        assert_eq!(refuse_decision.quiet_refusal(), Some("disabled"));
        refuse_decision.keep_quiet_admission();
        assert!(refuse_decision.quiet_refusal().is_none());
    }

    #[test]
    fn admit_heavy_falls_back_cleanly_for_legacy_two_branch_window_rule() {
        crate::test_env::with_temp_team_machine_home(|home| {
            let rules_dir = home.join("config/rules");
            std::fs::create_dir_all(&rules_dir).unwrap();
            std::fs::write(
                rules_dir.join("window.ts"),
                r#"import { defineRule } from 'team-machine'
export default defineRule<'window'>((_ctx, request) =>
  request.operation === 'window'
    ? { machines: {} }
    : { decision: 'allow', reason: 'quiet window is clear', pressure: false, deadline_seconds: 30, launcher: ['taskpolicy', '-b'] },
)
"#,
            )
            .unwrap();
            crate::tree::forget();

            let mut me = crate::windows::WindowEntry {
                id: "h-1".into(),
                kind: crate::windows::WindowKind::Heavy,
                cores: 4,
                narrow: false,
                resource_sized: false,
                requires_console: false,
                movable: false,
                service: false,
                independent: None,
                holder_pid: 1,
                holder_started_ms: 0,
                pgid: None,
                maintenance_reserves_core: false,
                members: Vec::new(),
                session: None,
                command: "build".into(),
                job_kind: String::new(),
                expected_memory_mib: None,
                argv: Some(Vec::new()),
                since_ms: 1_000,
                granted_ms: None,
                lease_ms: None,
                borrowed_quiet: false,
                command_started_ms: None,
                waiting_for: None,
                quiet_blocker: None,
                quiet_wait: None,
                noise_wait: false,
                alone_since_ms: None,
                unavailable: false,
                quiet_deferred: false,
                yielded: 0,
                min_cpu_idle_percent: None,
                max_gpu_busy_percent: None,
                max_load_1m: None,
                hold_cores: false,
                priority: 0,
                boost: None,
                memory_mib: 0,
                memory_exempt: false,
                scopes: Vec::new(),
                successor_of: None,
                profile: None,
            };
            let policy = crate::config_engine::machine_policy(
                &Default::default(),
                &Default::default(),
                "test",
                "test",
            );
            let measured = crate::windows::Measured {
                host: crate::windows::MeasuredHost::default(),
                cores: 16,
                governor_paused_jobs: 0,
                recovery_idle_percent: 10.0,
                cpu_idle_percent: Some(90.0),
                gpu_busy_percent: None,
                free_disk_gib: Some(100.0),
                home_free_disk_gib: Some(100.0),
                memory_pressure: Some(crate::machine::MemoryPressureLevel::Normal),
                memory_available_bytes: Some(16 * 1024 * 1024 * 1024),
                load_1m: None,
                io_stalled_processes: None,
                now_ms: 2_000,
            };
            let state = crate::windows::WindowState {
                pending: vec![me.clone()],
                ..Default::default()
            };
            // must fall back to shipped default rule and grant 4 cores on 16c host
            assert_eq!(
                crate::windows::decide(&state, &me, &policy, &measured),
                crate::windows::Decision::Grant
            );
            // and refuse impossible 32-core request (proving the legacy 'allow' was NOT blindly trusted)
            me.cores = 32;
            assert!(matches!(
                crate::windows::decide(&state, &me, &policy, &measured),
                crate::windows::Decision::Refuse(_)
            ));
            // and tm context check flags the legacy rule with a clear warning
            let warning = legacy_window_rule_warning().expect("legacy warning");
            assert!(
                warning.message.contains("admit_heavy"),
                "{}",
                warning.message
            );
        });
    }
}
