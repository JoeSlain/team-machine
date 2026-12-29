use std::collections::{HashMap, HashSet};
use std::io;
use std::mem::{MaybeUninit, size_of};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::process_env::{
    markers_session, process_arguments, process_markers, proven_session_wrapper,
};
use crate::process_hygiene::PsRow;
use crate::session::SessionRecord;
use crate::windows::{self, WindowKind, WindowState};

use super::{comm_base, is_tm_control_base};

// xnu's proc_info_private.h. unlike getpriority, this reports the target's
// external bit independently of any self-imposed background policy.
const INTERNAL_BACKGROUND: u32 = 0x8000;
const EXTERNAL_BACKGROUND: u32 = 0x10000;
const PROC_PIDT_BSDINFOWITHUNIQID: libc::c_int = 18;

#[repr(C)]
struct ProcessInfo {
    bsd: libc::proc_bsdinfo,
    executable_uuid: [u8; 16],
    unique_id: u64,
    original_parent: u64,
    pid_version: i32,
    original_parent_version: i32,
    reserved: [u64; 2],
}

impl ProcessInfo {
    fn read(pid: u32) -> Option<Self> {
        let mut info = MaybeUninit::<Self>::uninit();
        let size = size_of::<Self>() as libc::c_int;
        let read = unsafe {
            libc::proc_pidinfo(
                pid as libc::c_int,
                PROC_PIDT_BSDINFOWITHUNIQID,
                0,
                info.as_mut_ptr().cast(),
                size,
            )
        };
        if read != size {
            return None;
        }
        let info = unsafe { info.assume_init() };
        (info.bsd.pbi_uid == unsafe { libc::geteuid() }
            && info.unique_id != 0
            && !crate::session::bsdinfo_is_defunct(&info.bsd))
        .then_some(info)
    }

    fn started_us(&self) -> u64 {
        self.bsd.pbi_start_tvsec * 1_000_000 + self.bsd.pbi_start_tvusec
    }

    fn change(&self, from_us: u64) -> Change {
        Change {
            pid: self.bsd.pbi_pid,
            started_us: self.started_us(),
            from_us,
            session_leader: self.session_id() == self.bsd.pbi_pid,
        }
    }

    fn session_id(&self) -> u32 {
        unsafe { libc::getsid(self.bsd.pbi_pid as libc::pid_t) }
            .try_into()
            .unwrap_or(0)
    }
}

#[derive(Deserialize, Serialize)]
struct Change {
    pid: u32,
    started_us: u64,
    from_us: u64,
    session_leader: bool,
}

impl Change {
    fn set_background(&self, unique_id: u64, background: bool) -> Result<bool> {
        let Some(info) = ProcessInfo::read(self.pid) else {
            anyhow::ensure!(
                !windows::holder_alive(self.pid, self.started_us / 1_000),
                "pid {} priority unavailable",
                self.pid
            );
            return Ok(false);
        };
        if info.unique_id != unique_id || info.started_us() != self.started_us {
            return Ok(false);
        }
        let flags = info.bsd.pbi_flags;
        if (background && flags & (INTERNAL_BACKGROUND | EXTERNAL_BACKGROUND) != 0)
            || (!background && flags & EXTERNAL_BACKGROUND == 0)
        {
            return Ok(false);
        }
        let value = if background { libc::PRIO_DARWIN_BG } else { 0 };
        // the same operation as taskpolicy -b/-B -p without a helper process.
        if unsafe { libc::setpriority(libc::PRIO_DARWIN_PROCESS, self.pid, value) } != 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(libc::ESRCH) {
                return Err(error).with_context(|| format!("pid {} priority", self.pid));
            }
            return Ok(false);
        }
        Ok(true)
    }
}

#[derive(Deserialize, Serialize)]
struct Ledger {
    grant: String,
    boot_ms: u64,
    changed: HashMap<u64, Change>,
}

impl Ledger {
    fn read(path: &Path, boot_ms: u64) -> Result<Option<Self>> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let ledger: Self = serde_json::from_slice(&bytes)?;
        if ledger.boot_ms != boot_ms {
            std::fs::remove_file(path)?;
            return Ok(None);
        }
        Ok(Some(ledger))
    }

    fn persist(&self, path: &Path) -> Result<()> {
        crate::paths::atomic_write_private(path, &serde_json::to_vec(self)?)
    }

    fn inherit(&mut self, processes: &[ProcessInfo]) -> bool {
        let previous = self.changed.len();
        let sessions: HashMap<_, _> = processes
            .iter()
            .filter_map(|info| {
                let change = self.changed.get(&info.unique_id)?;
                change
                    .session_leader
                    .then_some((change.pid, change.from_us))
            })
            .collect();
        // original parent survives launchd adoption. visit parents first so
        // one scan covers new generations, including inside a proven session
        // where an intermediate parent already exited.
        for info in processes {
            if info.bsd.pbi_flags & EXTERNAL_BACKGROUND != 0
                && !self.changed.contains_key(&info.unique_id)
                && (self
                    .changed
                    .get(&info.original_parent)
                    .is_some_and(|parent| info.started_us() > parent.from_us)
                    || (!sessions.is_empty()
                        && sessions
                            .get(&info.session_id())
                            .is_some_and(|from| info.started_us() > *from)))
            {
                self.changed
                    .insert(info.unique_id, info.change(info.started_us()));
            }
        }
        self.changed.len() != previous
    }

    fn restore(&mut self, path: &Path) -> Result<()> {
        // a final scan after clearing the parents catches forks that raced
        // release. persist the new identities before clearing their bit.
        for _ in 0..2 {
            let processes = census(crate::process_env::same_user_pids()?);
            if self.inherit(&processes) {
                self.persist(path)?;
            }
            let mut first_error = None;
            let mut changes: Vec<_> = self.changed.iter().collect();
            changes.sort_unstable_by_key(|(unique_id, _)| *unique_id);
            for (&unique_id, change) in changes {
                if let Err(error) = change.set_background(unique_id, false) {
                    first_error.get_or_insert(error);
                }
            }
            if let Some(error) = first_error {
                return Err(error);
            }
        }
        if self.inherit(&census(crate::process_env::same_user_pids()?)) {
            self.persist(path)?;
            anyhow::bail!("new descendants inherited quiet priority during release");
        }
        Ok(std::fs::remove_file(path)?)
    }
}

fn census(pids: impl IntoIterator<Item = u32>) -> Vec<ProcessInfo> {
    let mut infos: Vec<_> = pids
        .into_iter()
        .filter(|&pid| pid > 1)
        .filter_map(ProcessInfo::read)
        .collect();
    infos.sort_unstable_by_key(|info| info.unique_id);
    infos
}

/// this user's processes at darwin background priority: e-cores only, throttled io.
pub(crate) fn background(rows: &[PsRow]) -> HashSet<u32> {
    let uid = unsafe { libc::geteuid() };
    census(rows.iter().filter(|row| row.uid == uid).map(|row| row.pid))
        .into_iter()
        .filter(|info| info.bsd.pbi_flags & (INTERNAL_BACKGROUND | EXTERNAL_BACKGROUND) != 0)
        .map(|info| info.bsd.pbi_pid)
        .collect()
}

fn boot_ms() -> Result<u64> {
    crate::startup_recovery::platform_boot_time_ms().context("OS boot time unavailable")
}

// noise_wait is set by the admission gate only after the queue and resource
// checks pass. a heavy backfill must restore normal priority.
// on a host opted into `quiet_background_heavy`, one bounded short quiet walk
// (`<= 120s`) may also lower eligible managed work while those grants yield.
fn waiting_with(
    state: &WindowState,
    id: &str,
    policy: &crate::config_engine::MachinePolicy,
    grant_yields: impl Fn(&windows::WindowEntry) -> bool,
) -> bool {
    let Some(entry) = state.pending.iter().find(|entry| {
        entry.id == id
            && entry.kind == WindowKind::Quiet
            && !entry.unavailable
            && !entry.quiet_deferred
            && windows::holder_alive(entry.holder_pid, entry.holder_started_ms)
    }) else {
        return false;
    };
    if state.grants.is_empty() {
        return entry.noise_wait;
    }
    !state
        .grants
        .iter()
        .any(|grant| grant.kind == WindowKind::Quiet)
        && windows::quiet_may_yield_heavy(entry, policy)
        && entry.alone_since_ms.is_some()
        && !windows::quiet_is_draining_with(state, entry, policy, grant_yields)
}

fn waiting(state: &WindowState, id: &str, policy: &crate::config_engine::MachinePolicy) -> bool {
    waiting_with(state, id, policy, grant_yields_to_quiet)
}

pub(crate) fn prepare(id: &str) -> bool {
    windows::configured_local_policy().is_ok_and(|policy| {
        policy.quiet_background_jobs
            && windows::snapshot().is_ok_and(|state| waiting(&state, id, &policy))
    })
}

fn held_with(
    state: &WindowState,
    id: &str,
    policy: &crate::config_engine::MachinePolicy,
    grant_yields: impl Fn(&windows::WindowEntry) -> bool,
) -> bool {
    state.grants.iter().any(|entry| {
        entry.kind == WindowKind::Quiet
            && entry.id == id
            && windows::holder_alive(entry.holder_pid, entry.holder_started_ms)
    }) || waiting_with(state, id, policy, grant_yields)
}

fn held(state: &WindowState, id: &str, policy: &crate::config_engine::MachinePolicy) -> bool {
    held_with(state, id, policy, grant_yields_to_quiet)
}

fn eligible_managed_session(record: &SessionRecord, machine: Option<&str>) -> bool {
    record.headless
        && (record.launch_actor_kind.is_some() || agent_launch_receipt(record, machine))
        && !crate::authorization::human_launched(record)
        && !super::user_owned_session_command(record)
        && record
            .machine_id
            .as_deref()
            .is_none_or(|id| Some(id) == machine)
}

fn grant_command_parts(grant: &windows::WindowEntry) -> (String, String) {
    if let Some(argv) = grant.argv.as_deref()
        && let Some(first) = argv.first()
        && !first.is_empty()
    {
        return (comm_base(first), argv.join(" "));
    }
    let first = grant.command.split_whitespace().next().unwrap_or("");
    (comm_base(first), grant.command.clone())
}

fn grant_protected(grant: &windows::WindowEntry, protection: &super::Protection) -> bool {
    let (base, args) = grant_command_parts(grant);
    protection.protects_command(&base, &args)
}

fn grant_yields_to_quiet_with_record(
    grant: &windows::WindowEntry,
    record: Option<&SessionRecord>,
    machine: Option<&str>,
    protection: &super::Protection,
) -> bool {
    if !windows::grant_eligible_to_yield_structurally(grant) {
        return false;
    }
    if grant_protected(grant, protection) {
        return false;
    }
    let Some(record) = record else {
        return false;
    };
    if !eligible_managed_session(record, machine) || proven_session_wrapper(record).is_none() {
        return false;
    }
    if process_markers(grant.holder_pid).is_some_and(|markers| markers.user_owned) {
        return false;
    }
    if let Some(pgid) = grant.pgid
        && pgid != grant.holder_pid
        && process_markers(pgid).is_some_and(|markers| markers.user_owned)
    {
        return false;
    }
    true
}

pub(crate) fn grant_yields_to_quiet(grant: &windows::WindowEntry) -> bool {
    if !windows::grant_eligible_to_yield_structurally(grant) {
        return false;
    }
    let Some(session_id) = grant.session.as_deref() else {
        return false;
    };
    let Ok(record) = crate::session::load_record_readonly(session_id) else {
        return false;
    };
    let machine = crate::machine::this_machine_id();
    let protection = super::Protection::from_settings(&super::load_governor_settings());
    grant_yields_to_quiet_with_record(grant, Some(&record), machine.as_deref(), &protection)
}

fn preserved_grant_pids(
    state: &WindowState,
    rows: &[PsRow],
    sessions: &[SessionRecord],
    machine: Option<&str>,
    protection: &super::Protection,
) -> HashSet<u32> {
    let by_id: HashMap<&str, &SessionRecord> = sessions
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    let mut protected = HashSet::new();
    for grant in state
        .grants
        .iter()
        .filter(|grant| grant.kind == WindowKind::Heavy)
    {
        let record = grant
            .session
            .as_deref()
            .and_then(|id| by_id.get(id).copied());
        if grant_yields_to_quiet_with_record(grant, record, machine, protection) {
            continue;
        }
        if grant.holder_pid > 1 {
            protected.insert(grant.holder_pid);
        }
        if let Some(pgid) = grant.pgid {
            for row in rows {
                if row.pgid == pgid {
                    protected.insert(row.pid);
                }
            }
        }
        for &(pid, start) in &grant.members {
            if pid > 1 && windows::process_started_ms(pid) == Some(start) {
                protected.insert(pid);
            }
        }
    }
    if !protected.is_empty() {
        loop {
            let count = protected.len();
            for row in rows {
                if protected.contains(&row.ppid) {
                    protected.insert(row.pid);
                }
            }
            if protected.len() == count {
                break;
            }
        }
    }
    protected
}

pub(crate) fn apply(
    grant: &str,
    rows: &[PsRow],
    measured: &HashSet<u32>,
    sessions: &[SessionRecord],
) -> Result<usize> {
    let path = crate::home_layout::GOVERNOR_QUIET_PRIORITY.path()?;
    let boot_ms = boot_ms()?;
    let policy = windows::configured_local_policy()?;
    let uid = unsafe { libc::geteuid() };
    let processes = census(rows.iter().filter(|row| row.uid == uid).map(|row| row.pid));
    let machine = crate::machine::this_machine_id();
    let protection = super::Protection::from_settings(&super::load_governor_settings());
    let sessions_by_id: HashMap<&str, &SessionRecord> = sessions
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    let grant_yields = |entry: &windows::WindowEntry| {
        let record = entry
            .session
            .as_deref()
            .and_then(|id| sessions_by_id.get(id).copied());
        grant_yields_to_quiet_with_record(entry, record, machine.as_deref(), &protection)
    };
    windows::with_gate(|state| -> Result<usize> {
        let mut ledger = Ledger::read(&path, boot_ms)?;
        if let Some(previous) = &mut ledger
            && previous.grant != grant
        {
            if held_with(state, &previous.grant, &policy, grant_yields) {
                return Ok(0);
            }
            previous.restore(&path)?;
            ledger = None;
        }
        if !held_with(state, grant, &policy, grant_yields) {
            if let Some(previous) = &mut ledger
                && previous.grant == grant
            {
                previous.restore(&path)?;
            }
            return Ok(0);
        }
        let preserved =
            preserved_grant_pids(state, rows, sessions, machine.as_deref(), &protection);
        let candidates = owned_jobs(
            &processes,
            sessions,
            machine.as_deref(),
            measured,
            &preserved,
            &protection,
        );
        let mut ledger = ledger.unwrap_or_else(|| Ledger {
            grant: grant.into(),
            boot_ms,
            changed: HashMap::new(),
        });
        let inherited = ledger.inherit(&processes);
        let supervisors: HashSet<_> = state
            .pending
            .iter()
            .chain(&state.grants)
            .chain(&state.released)
            .map(|entry| (entry.holder_pid, entry.holder_started_ms))
            .chain(super::window_ancestors(state))
            .chain(windows::quiet_members(state))
            .collect();
        let mut additions = Vec::new();
        for info in candidates {
            let pid = info.bsd.pbi_pid;
            if supervisors.contains(&(pid, info.started_us() / 1_000))
                || ledger.changed.contains_key(&info.unique_id)
                || info.bsd.pbi_flags & (INTERNAL_BACKGROUND | EXTERNAL_BACKGROUND) != 0
            {
                continue;
            }
            additions.push(info);
        }
        if additions.is_empty() && !inherited {
            return Ok(0);
        }
        let from_us = u64::try_from(SystemTime::now().duration_since(UNIX_EPOCH)?.as_micros())?;
        for info in &additions {
            ledger.changed.insert(info.unique_id, info.change(from_us));
        }
        ledger.persist(&path)?;
        let planned = ledger.changed.len();
        let mut applied = 0usize;
        for info in additions.into_iter().rev() {
            let id = info.unique_id;
            match ledger.changed[&id].set_background(id, true) {
                Ok(true) => applied += 1,
                Ok(false) => {
                    ledger.changed.remove(&id);
                }
                Err(error) => {
                    ledger.changed.remove(&id);
                    tracing::warn!(%error, "cannot apply quiet window priority");
                }
            }
        }
        if ledger.changed.len() != planned {
            ledger.persist(&path)?;
        }
        Ok(applied)
    })?
}

// some headless workers retain the daemon's launch receipt but lack the actor stamp.
// use that evidence for temporary priority only, never for session control.
fn agent_launch_receipt(record: &SessionRecord, machine: Option<&str>) -> bool {
    let (Some(receipt), Some(spawner), Some(machine)) = (
        record.launch_receipt.as_ref(),
        record.spawner_id.as_deref(),
        machine,
    ) else {
        return false;
    };
    let parent = record.parent_id.as_deref().unwrap_or(spawner);
    record.kind == crate::session::SessionKind::Worker
        && record.harness.has_conversation_turns()
        && receipt.harness == record.harness.as_str()
        && receipt.machine_id == machine
        && record.machine_id.as_deref() == Some(machine)
        && crate::session_id::is_canonical(spawner)
        && crate::session_id::is_canonical(parent)
        && receipt.launch_parent.as_deref() == Some(parent)
}

fn wait_supervisor(pid: u32) -> bool {
    crate::session_resources::process_exe_path(pid)
        .is_some_and(|exe| is_tm_control_base(&comm_base(&exe)))
        && process_arguments(pid).is_ok_and(|args| {
            args.get(1).is_some_and(|arg| arg == b"wait")
                && args.get(2).is_some_and(|arg| arg == b"--supervise")
        })
}

fn process_args_text(pid: u32) -> Option<String> {
    let args = process_arguments(pid).ok()?;
    Some(
        args.iter()
            .map(|arg| String::from_utf8_lossy(arg))
            .collect::<Vec<_>>()
            .join(" "),
    )
}

fn owned_jobs<'a>(
    processes: &'a [ProcessInfo],
    records: &[SessionRecord],
    machine: Option<&str>,
    measured: &HashSet<u32>,
    preserved: &HashSet<u32>,
    protection: &super::Protection,
) -> Vec<&'a ProcessInfo> {
    let mut sessions = HashMap::new();
    let mut leaders = HashMap::new();
    let mut wrappers = HashSet::new();
    for record in records
        .iter()
        .filter(|record| eligible_managed_session(record, machine))
    {
        if let Some(wrapper) = proven_session_wrapper(record) {
            sessions.insert(record.id.as_str(), record);
            leaders.insert(record.pid, (record, wrapper));
            wrappers.insert(wrapper);
        }
    }
    if sessions.is_empty() {
        return Vec::new();
    }
    let mut lineage = HashMap::new();
    let mut waited = HashSet::new();
    let mut protected_tree = HashSet::new();
    processes
        .iter()
        .filter(|info| {
            let pid = info.bsd.pbi_pid;
            // `tm wait` marks its job independent so it outlives the session. it is
            // still that session's job. a service detaches from the live tree.
            let in_wait = waited.contains(&info.bsd.pbi_ppid) || wait_supervisor(pid);
            if in_wait {
                waited.insert(pid);
            }
            if measured.contains(&pid)
                || wrappers.contains(&pid)
                || preserved.contains(&pid)
                || protected_tree.contains(&info.original_parent)
            {
                if preserved.contains(&pid) || protected_tree.contains(&info.original_parent) {
                    protected_tree.insert(info.unique_id);
                }
                return false;
            }
            let markers = process_markers(pid);
            let record = match markers.as_ref() {
                Some(markers) if markers.user_owned => {
                    protected_tree.insert(info.unique_id);
                    None
                }
                Some(markers) if markers.independent && !in_wait => None,
                Some(markers) if markers.session.is_some() => {
                    markers_session(markers, machine).and_then(|id| sessions.get(id).copied())
                }
                // platform binaries can hide their environment from sysctl.
                _ => leaders
                    .get(&pid)
                    .filter(|(_, wrapper)| info.bsd.pbi_ppid == *wrapper)
                    .map(|(record, _)| *record)
                    .or_else(|| lineage.get(&info.original_parent).copied()),
            };
            let Some(record) = record else { return false };
            lineage.insert(info.unique_id, record);
            if pid == record.pid && record.harness != crate::harness::Harness::Shell {
                return false;
            }
            let Some(exe) = crate::session_resources::process_exe_path(pid) else {
                return false;
            };
            let base = comm_base(&exe);
            if exe.starts_with("/System/")
                || exe.starts_with("/usr/libexec/")
                || is_tm_control_base(&base)
                || !matches!(
                    crate::harness::Harness::detect(&[&base]),
                    crate::harness::Harness::Shell | crate::harness::Harness::Other
                )
            {
                return false;
            }
            let Some(args) = process_args_text(pid) else {
                return false;
            };
            if protection.protects_command(&base, &args) {
                protected_tree.insert(info.unique_id);
                return false;
            }
            !protection.passes_command(&base, &args)
        })
        .collect()
}

pub(crate) fn release(grant: &str) -> Result<()> {
    recover_ledger(Some(grant))
}

pub(crate) fn recover() -> Result<()> {
    recover_ledger(None)
}

fn recover_ledger(released: Option<&str>) -> Result<()> {
    let path = crate::home_layout::GOVERNOR_QUIET_PRIORITY.path()?;
    if !path.try_exists()? {
        return Ok(());
    }
    let policy = windows::configured_local_policy().ok();
    windows::with_gate(|state| -> Result<()> {
        if let Some(mut ledger) = Ledger::read(&path, boot_ms()?)?
            && (released == Some(ledger.grant.as_str())
                || policy
                    .as_ref()
                    .is_none_or(|policy| !held(state, &ledger.grant, policy)))
        {
            ledger.restore(&path)?;
        }
        Ok(())
    })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::num::NonZeroU64;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command, Stdio};

    struct GuardedChild(Child);

    impl Drop for GuardedChild {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    fn is_external_bg(pid: u32) -> bool {
        ProcessInfo::read(pid).is_some_and(|info| info.bsd.pbi_flags & EXTERNAL_BACKGROUND != 0)
    }

    fn fleet_protection() -> super::super::Protection {
        let rule = |command: Option<&str>, args: Option<&str>, unless: Option<&str>| {
            crate::config_engine::ProcessRule {
                command: command.map(str::to_string),
                args: args.map(str::to_string),
                unless_command: unless.map(str::to_string),
            }
        };
        let settings = crate::config_engine::LoadGovernorSettings {
            protect: vec![
                rule(
                    Some(r"^(?:sh|bash|node|bun)$"),
                    Some(r"(?:capture-cdp|lockstep-capture)\.(?:ts|sh)"),
                    None,
                ),
                rule(None, Some(r"(?:^|\s)capture-cdp\.ts(?:\s|$)"), None),
                rule(None, Some(r"(?:^|\s)--lockstep(?:\s|$)"), None),
            ],
            ..Default::default()
        };
        super::super::Protection::from_settings(&settings)
    }

    fn make_session(
        id: &str,
        pid: u32,
        wrapper_pid: u32,
        machine: &str,
        headless: bool,
        actor: Option<crate::authorization::ActorKind>,
    ) -> SessionRecord {
        let started_at_ms = windows::process_started_ms(wrapper_pid).unwrap();
        let mut record: SessionRecord = serde_json::from_value(serde_json::json!({
            "id": id,
            "pid": pid,
            "wrapper_pid": wrapper_pid,
            "machine_id": machine,
            "headless": headless,
            "launch_actor_kind": actor,
            "started_at_ms": started_at_ms,
            "harness": "shell",
            "kind": "worker",
            "cwd": "/tmp",
            "command": ["/bin/sh"],
        }))
        .expect("session record");
        record.pid = pid;
        record.wrapper_pid = Some(wrapper_pid);
        record
    }

    fn make_entry(id: &str, kind: WindowKind) -> windows::WindowEntry {
        let pid = std::process::id();
        windows::WindowEntry {
            id: id.into(),
            kind,
            cores: if kind == WindowKind::Heavy { 2 } else { 0 },
            resource_sized: false,
            requires_console: false,
            movable: false,
            service: false,
            independent: None,
            holder_pid: pid,
            holder_started_ms: windows::process_started_ms(pid).unwrap(),
            pgid: None,
            maintenance_reserves_core: false,
            members: Vec::new(),
            session: None,
            command: "test".into(),
            job_kind: String::new(),
            expected_memory_mib: None,
            argv: Some(vec!["test".into()]),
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
            narrow: false,
            hold_cores: false,
            priority: 0,
            boost: None,
            memory_mib: 0,
            memory_exempt: false,
            scopes: Vec::new(),
            successor_of: None,
            profile: None,
        }
    }

    #[test]
    fn short_quiet_walk_yields_managed_job_preserves_protected_verifies_identity_and_restores() {
        const HOLD_ENV: &str = "TM_QUIET_PRIORITY_TEST_HOLD";
        const CHILD_ENV: &str = "TM_QUIET_PRIORITY_TEST_CHILD";
        const TEST_NAME: &str = "governor::quiet_priority::tests::short_quiet_walk_yields_managed_job_preserves_protected_verifies_identity_and_restores";
        if std::env::var_os(HOLD_ENV).is_some() {
            use std::io::Read as _;
            let mut sub = if let Some(child_exe) = std::env::var_os(CHILD_ENV) {
                Some(
                    Command::new(child_exe)
                        .arg(TEST_NAME)
                        .env(HOLD_ENV, "1")
                        .env_remove(CHILD_ENV)
                        .stdin(Stdio::piped())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                        .expect("spawn nested child"),
                )
            } else {
                None
            };
            let _ = std::io::stdin().read(&mut [0]);
            if let Some(mut child) = sub.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            return;
        }

        let (_guard, home) = crate::test_env::EnvGuard::temp_state_home();
        let machine = crate::machine::Machine::load_or_init()
            .expect("init temp machine")
            .id()
            .to_string();
        let state_dir = crate::paths::state_dir().expect("state dir");

        // fake `tm _session` wrapper so proven_session_wrapper() sees argv[0]="tm", argv[1]="_session".
        let wrapper_bin = home.path().join("tm");
        std::os::unix::fs::symlink("/bin/sh", &wrapper_bin).expect("symlink sh");
        std::fs::write(home.path().join("_session"), "sleep 60\n").expect("write _session");
        let spawn_wrapper = || {
            GuardedChild(
                Command::new(&wrapper_bin)
                    .current_dir(home.path())
                    .arg("_session")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .expect("spawn fake wrapper"),
            )
        };
        let managed_wrapper = spawn_wrapper();
        let human_wrapper = spawn_wrapper();

        // use symlinks to this non-SIP test executable so XNU exposes env markers and argv.
        let current_exe = std::env::current_exe().expect("test executable");
        let worker_bin = home.path().join("worker");
        let bun_bin = home.path().join("bun");
        std::os::unix::fs::symlink(&current_exe, &worker_bin).expect("symlink worker");
        std::os::unix::fs::symlink(&current_exe, &bun_bin).expect("symlink bun");

        let spawn_job = |exe: &Path,
                         extra_arg: Option<&str>,
                         session: Option<&str>,
                         user_owned: bool,
                         spawn_sub: bool| {
            let mut cmd = Command::new(exe);
            cmd.arg(TEST_NAME);
            if let Some(arg) = extra_arg {
                cmd.arg(arg);
            }
            cmd.process_group(0)
                .env(HOLD_ENV, "1")
                .env("TM_HOME", &state_dir)
                .env("TM_MACHINE_ID", &machine)
                .env_remove(crate::process_env::PROCESS_LIFETIME_ENV)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            if spawn_sub {
                cmd.env(CHILD_ENV, &worker_bin);
            } else {
                cmd.env_remove(CHILD_ENV);
            }
            if let Some(session) = session {
                cmd.env("TM_SESSION", session);
            } else {
                cmd.env_remove("TM_SESSION");
            }
            if user_owned {
                cmd.env("USER_OWNED_DO_NOT_KILL", "1");
            } else {
                cmd.env_remove("USER_OWNED_DO_NOT_KILL");
            }
            GuardedChild(cmd.spawn().expect("spawn job"))
        };

        // 1. eligible managed worker job (plus nested child to verify inheritance + restore)
        let managed_job = spawn_job(&worker_bin, None, Some("s-managed"), false, true);
        // 2. release job running under the same headless worker session (priority 100)
        let release_job = spawn_job(&worker_bin, None, Some("s-managed"), false, false);
        // 3. capture job (and nested child) under the same headless worker session matching protect rule
        let capture_job = spawn_job(
            &bun_bin,
            Some("capture-cdp.ts"),
            Some("s-managed"),
            false,
            true,
        );
        // 4. human-launched session job
        let human_job = spawn_job(&worker_bin, None, Some("s-human"), false, false);
        // 5. user_owned process inside managed session
        let user_owned_job = spawn_job(&worker_bin, None, Some("s-managed"), true, false);
        // 6. unrelated unowned job (no TM_SESSION)
        let unrelated_job = spawn_job(&worker_bin, None, None, false, false);

        std::thread::sleep(std::time::Duration::from_millis(250));

        let managed_rec = make_session(
            "s-managed",
            managed_job.0.id(),
            managed_wrapper.0.id(),
            &machine,
            true,
            Some(crate::authorization::ActorKind::AgentSession),
        );
        let human_rec = make_session(
            "s-human",
            human_job.0.id(),
            human_wrapper.0.id(),
            &machine,
            true,
            Some(crate::authorization::ActorKind::LocalCli),
        );
        let sessions = vec![managed_rec.clone(), human_rec.clone()];
        let protection = fleet_protection();

        // grant-level eligibility: managed yields, release/human/capture/unrelated do not.
        let mut managed_grant = make_entry("h-managed", WindowKind::Heavy);
        managed_grant.priority = 6;
        managed_grant.session = Some("s-managed".into());
        managed_grant.holder_pid = managed_wrapper.0.id();
        managed_grant.holder_started_ms =
            windows::process_started_ms(managed_wrapper.0.id()).unwrap();
        managed_grant.pgid = Some(managed_job.0.id());
        managed_grant.command = "bun scripts/tmp/preview-cost/studio.ts".into();
        managed_grant.argv = Some(vec![
            "bun".into(),
            "scripts/tmp/preview-cost/studio.ts".into(),
        ]);
        assert!(grant_yields_to_quiet_with_record(
            &managed_grant,
            Some(&managed_rec),
            Some(&machine),
            &protection,
        ));

        let mut release_grant = managed_grant.clone();
        release_grant.id = "h-release".into();
        release_grant.priority = 100;
        release_grant.holder_pid = release_job.0.id();
        release_grant.holder_started_ms = windows::process_started_ms(release_job.0.id()).unwrap();
        release_grant.pgid = Some(release_job.0.id());
        assert!(!grant_yields_to_quiet_with_record(
            &release_grant,
            Some(&managed_rec),
            Some(&machine),
            &protection,
        ));

        let mut human_grant = managed_grant.clone();
        human_grant.id = "h-human".into();
        human_grant.session = Some("s-human".into());
        assert!(!grant_yields_to_quiet_with_record(
            &human_grant,
            Some(&human_rec),
            Some(&machine),
            &protection,
        ));

        let mut capture_grant = managed_grant.clone();
        capture_grant.id = "h-capture".into();
        capture_grant.command = "bun scripts/capture-cdp.ts".into();
        capture_grant.argv = Some(vec!["bun".into(), "scripts/capture-cdp.ts".into()]);
        assert!(!grant_yields_to_quiet_with_record(
            &capture_grant,
            Some(&managed_rec),
            Some(&machine),
            &protection,
        ));

        let mut unrelated_grant = managed_grant.clone();
        unrelated_grant.id = "h-unrelated".into();
        unrelated_grant.session = None;
        assert!(!grant_yields_to_quiet_with_record(
            &unrelated_grant,
            None,
            Some(&machine),
            &protection,
        ));

        // verify waiting_with enforces 120s bound, min_priority, and disabled-by-default.
        let mut policy = crate::config_engine::machine_policy(
            &Default::default(),
            &Default::default(),
            &machine,
            "studio-64",
        );
        policy.quiet_background_jobs = true;
        let mut quiet_walk = make_entry("q-walk", WindowKind::Quiet);
        quiet_walk.priority = 5;
        quiet_walk.lease_ms = Some(120_000);
        quiet_walk.alone_since_ms = Some(1_000);
        let state_with_managed = WindowState {
            grants: vec![managed_grant.clone()],
            pending: vec![quiet_walk.clone()],
            ..Default::default()
        };
        assert!(!waiting_with(
            &state_with_managed,
            "q-walk",
            &policy,
            |_| true
        ));

        policy.quiet_background_heavy = Some(crate::config_engine::QuietBackgroundHeavy {
            max_ms: NonZeroU64::new(120_000).unwrap(),
            min_priority: 5,
        });
        assert!(waiting_with(&state_with_managed, "q-walk", &policy, |_| {
            true
        }));

        // over 120s or under min_priority stays on full drain.
        let mut too_long = state_with_managed.clone();
        too_long.pending[0].lease_ms = Some(120_001);
        assert!(!waiting_with(&too_long, "q-walk", &policy, |_| true));
        let mut low_prio = state_with_managed.clone();
        low_prio.pending[0].priority = 0;
        assert!(!waiting_with(&low_prio, "q-walk", &policy, |_| true));

        // test real kernel PRIO_DARWIN_BG lowering, preservation, identity verification, and restore.
        let rows = crate::process_hygiene::scan_ps().expect("scan ps");
        let uid = unsafe { libc::geteuid() };
        let processes = census(rows.iter().filter(|row| row.uid == uid).map(|row| row.pid));
        let release_state = WindowState {
            grants: vec![managed_grant.clone(), release_grant.clone()],
            ..Default::default()
        };
        let preserved = preserved_grant_pids(
            &release_state,
            &rows,
            &sessions,
            Some(&machine),
            &protection,
        );
        assert!(preserved.contains(&release_job.0.id()));
        assert!(!preserved.contains(&managed_job.0.id()));

        let candidates = owned_jobs(
            &processes,
            &sessions,
            Some(&machine),
            &HashSet::new(),
            &preserved,
            &protection,
        );
        let candidate_pids: HashSet<u32> = candidates.iter().map(|i| i.bsd.pbi_pid).collect();
        let managed_children: Vec<u32> = rows
            .iter()
            .filter(|row| row.ppid == managed_job.0.id())
            .map(|row| row.pid)
            .collect();
        let capture_children: Vec<u32> = rows
            .iter()
            .filter(|row| row.ppid == capture_job.0.id())
            .map(|row| row.pid)
            .collect();
        assert!(!managed_children.is_empty());
        assert!(!capture_children.is_empty());
        assert!(
            candidate_pids.contains(&managed_job.0.id()),
            "managed_job pid={} missing from candidates; markers={:?} exe={:?} args={:?} preserved={} in_procs={}",
            managed_job.0.id(),
            process_markers(managed_job.0.id()),
            crate::session_resources::process_exe_path(managed_job.0.id()),
            process_args_text(managed_job.0.id()),
            preserved.contains(&managed_job.0.id()),
            processes
                .iter()
                .any(|p| p.bsd.pbi_pid == managed_job.0.id()),
        );
        for pid in &managed_children {
            assert!(candidate_pids.contains(pid));
        }
        assert!(!candidate_pids.contains(&release_job.0.id()));
        assert!(!candidate_pids.contains(&capture_job.0.id()));
        // descendants of a capture process must also be preserved.
        for pid in &capture_children {
            assert!(!candidate_pids.contains(pid));
        }
        assert!(!candidate_pids.contains(&human_job.0.id()));
        assert!(!candidate_pids.contains(&user_owned_job.0.id()));
        assert!(!candidate_pids.contains(&unrelated_job.0.id()));

        // apply real PRIO_DARWIN_BG to managed_job and verify ledger identity check + full restore.
        let ledger_path = crate::home_layout::GOVERNOR_QUIET_PRIORITY
            .path()
            .expect("ledger path");
        let boot = boot_ms().expect("boot ms");
        let managed_info = ProcessInfo::read(managed_job.0.id()).expect("managed info");
        let mut ledger = Ledger {
            grant: "q-walk".into(),
            boot_ms: boot,
            changed: HashMap::new(),
        };
        let from_us = managed_info.started_us().saturating_sub(1);
        ledger
            .changed
            .insert(managed_info.unique_id, managed_info.change(from_us));
        ledger.persist(&ledger_path).expect("persist ledger");
        assert!(
            ledger.changed[&managed_info.unique_id]
                .set_background(managed_info.unique_id, true)
                .expect("lower priority")
        );
        assert!(is_external_bg(managed_job.0.id()));

        // mismatched unique_id or started_us refuses to touch the process.
        let mut wrong_identity = managed_info.change(from_us);
        wrong_identity.started_us += 1;
        assert!(
            !wrong_identity
                .set_background(managed_info.unique_id, false)
                .expect("mismatched started_us")
        );
        assert!(
            !managed_info
                .change(from_us)
                .set_background(managed_info.unique_id + 1, false)
                .expect("mismatched unique_id")
        );
        assert!(is_external_bg(managed_job.0.id()));

        // crash/exit recovery restores priority and removes ledger when quiet holder is gone.
        recover().expect("recover ledger");
        assert!(!is_external_bg(managed_job.0.id()));
        assert!(!ledger_path.exists());
    }
}
