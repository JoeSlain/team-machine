mod support;

use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

#[test]
fn pty_child_does_not_inherit_wrapper_independent_lifetime() {
    let root = tempfile::tempdir().expect("temp dir");
    let team_machine_home = root.path().join("home");
    fs::create_dir_all(&team_machine_home).expect("Team Machine home");

    let tm = Path::new(env!("CARGO_BIN_EXE_tm"));
    support::install_local_spawn_authority(&team_machine_home, "harness-fixture");
    let mut command = Command::new(tm);
    support::clear_tm_environment(&mut command);
    let output = command
        .current_dir(&team_machine_home)
        .env("HOME", &team_machine_home)
        .args([
            "_session",
            "--permissions",
            "global:harness-fixture",
            "--harness",
            "shell",
            "sh",
            "-c",
            "printf 'lifetime=%s\\n' \"${TM_PROCESS_LIFETIME-unset}\"",
        ])
        .env("TM_HOME", &team_machine_home)
        .env("TM_PROCESS_LIFETIME", "independent")
        .stdin(Stdio::null())
        .output()
        .expect("run lifetime probe");

    assert!(
        output.status.success(),
        "lifetime probe failed: {}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8_lossy(&output.stdout).replace('\r', "");
    assert!(
        stdout.contains("lifetime=unset"),
        "the PTY child inherited the wrapper lifetime contract: {stdout:?}"
    );
}

#[test]
fn an_app_session_records_who_launched_it() {
    let root = tempfile::tempdir().expect("temp dir");
    let home = root.path().join("home");
    fs::create_dir_all(&home).expect("Team Machine home");
    let tm = Path::new(env!("CARGO_BIN_EXE_tm"));
    support::install_local_spawn_authority(&home, "harness-fixture");
    let agent = home.join("agy");
    fs::write(
        &agent,
        "read -r _\necho '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}'\nread -r _\necho '{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"sessionId\":\"native\"}}'\n",
    )
    .expect("fixture agent");

    let launch = |kind: &str, adopt: Option<&str>| -> serde_json::Value {
        let mut command = Command::new(tm);
        support::clear_tm_environment(&mut command);
        command
            .current_dir(&home)
            .env("HOME", &home)
            .env("TM_HOME", &home)
            .env("TM_LAUNCH_ACTOR_KIND", format!("\"{kind}\""))
            .args(["_session", "--permissions", "global:harness-fixture"])
            .args(["--harness", "agy", "--embedded-engine", "acp"]);
        if let Some(id) = adopt {
            command.args(["--adopt-session-id", id]);
        }
        let output = command
            .arg("sh")
            .arg(&agent)
            .stdin(Stdio::null())
            .output()
            .expect("run app session");
        // a finished session's record moves under its scope.
        let records: Vec<serde_json::Value> = fs::read_dir(home.join("scopes"))
            .expect("scopes")
            .flatten()
            .filter_map(|scope| fs::read_dir(scope.path().join("sessions")).ok())
            .flat_map(|sessions| sessions.flatten())
            .filter_map(|entry| serde_json::from_slice(&fs::read(entry.path()).ok()?).ok())
            .collect();
        assert_eq!(records.len(), 1, "{output:?}");
        records.into_iter().next().unwrap()
    };

    let first = launch("service", None);
    assert_eq!(first["launch_actor_kind"], "service");
    let id = first["id"].as_str().expect("session id");
    assert_eq!(
        launch("agent_session", Some(id))["launch_actor_kind"],
        "service",
        "an automatic resume keeps the last deliberate launch"
    );
    assert_eq!(
        launch("human_device", Some(id))["launch_actor_kind"],
        "human_device"
    );
}
