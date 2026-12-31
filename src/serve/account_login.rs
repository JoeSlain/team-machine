use super::*;
use crate::commands::account::{LoginTarget, login_command};
use reqwest::Url;
use std::os::unix::fs::PermissionsExt;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::net::unix::pipe;
use tokio::sync::oneshot;

const LIFETIME: Duration = Duration::from_secs(300);

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Request {
    MakeDefault {
        provider: String,
        account: String,
    },
    Remove {
        provider: String,
        account: String,
    },
    UseReset {
        provider: String,
        account: String,
        attempt: String,
    },
    Ask {
        provider: String,
        model: String,
        system: String,
        text: String,
    },
    /// answers questions with the machine's decision model
    Decide {
        r#use: String,
        state: serde_json::Map<String, Json>,
        questions: serde_json::Map<String, Json>,
    },
    Install {
        provider: String,
    },
    Start {
        provider: String,
        account: Option<String>,
    },
    Wait {
        id: String,
        callback: Option<String>,
    },
    Save {
        id: String,
    },
    Cancel {
        id: String,
    },
    /// the key an API key is sealed to, so nothing between the app and this machine can read it.
    SealingKey,
    SaveKey {
        provider: String,
        account: String,
        #[serde(default)]
        replace: bool,
        sealed: String,
    },
}

static SEALING_KEYS: std::sync::LazyLock<(zeroize::Zeroizing<[u8; 32]>, [u8; 32])> =
    std::sync::LazyLock::new(|| {
        crate::commands::secret::sealing_keys().expect("derive a public key")
    });

fn save_key(provider: &str, account: &str, replace: bool, sealed: &str) -> Result<()> {
    let (private_key, public_key) = &*SEALING_KEYS;
    let sealed = sealed.strip_prefix("sealed:").context("unsealed key")?;
    let context = format!("{provider}/{account}");
    let key = crate::commands::secret::open(private_key, public_key, &context, sealed)
        .map_err(|_| anyhow::anyhow!("The machine restarted. Try again."))?;
    let provider = crate::accounts::AccountProvider::parse(provider)?;
    LoginTarget::from_key(&provider, account, replace, &key)
}

struct Pending {
    owner: String,
    complete: watch::Receiver<bool>,
    callback: Option<Callback>,
    save: oneshot::Sender<oneshot::Sender<Option<Json>>>,
}

#[derive(Default, Clone)]
pub(super) struct Attempts(Arc<StdMutex<HashMap<String, Pending>>>);

struct Callback {
    redirect: Url,
    state: String,
}

impl Callback {
    fn parse(url: &Url) -> Option<Self> {
        let param = |name: &str| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        };
        let redirect = Url::parse(&param("redirect_uri")?).ok()?;
        let state = param("state")?;
        (redirect.scheme() == "http"
            && matches!(redirect.host_str(), Some("localhost" | "127.0.0.1"))
            && redirect.port()? > 1023
            && redirect.username().is_empty()
            && redirect.password().is_none()
            && redirect.query().is_none()
            && redirect.fragment().is_none()
            && !state.is_empty()
            && param("code_challenge").is_some())
        .then_some(Self { redirect, state })
    }

    // the phone returns only the query. the destination belongs to the provider process.
    async fn deliver(mut self, query: &str) -> Result<()> {
        self.redirect.set_query(Some(query));
        let mut states = self
            .redirect
            .query_pairs()
            .filter(|(key, _)| key == "state");
        anyhow::ensure!(
            states.next().is_some_and(|(_, value)| value == self.state) && states.next().is_none()
        );
        self.redirect.set_host(Some("127.0.0.1"))?;
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()?
            .get(self.redirect)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }
}

/// a link that carries its own code sends nothing back: the provider's command ends once it is approved.
fn approves_code(url: &Url) -> bool {
    let has = |names: &[&str]| {
        url.query_pairs()
            .any(|(key, value)| names.contains(&key.as_ref()) && !value.is_empty())
    };
    has(&["code", "user_code"]) && !has(&["redirect_uri"])
}

struct Profile {
    provider: crate::accounts::AccountProvider,
    account: Option<String>,
    directory: tempfile::TempDir,
    home: PathBuf,
}

impl Drop for Profile {
    fn drop(&mut self) {
        let _ = crate::scripts::harness_credentials(
            self.provider.as_str(),
            &crate::scripts::HarnessCredentialsRequest {
                action: Some(crate::scripts::HarnessCredentialsAction::CleanupKeychain),
                home: Some(&self.home),
                ..Default::default()
            },
        );
    }
}

impl Profile {
    fn prepare(
        provider: crate::accounts::AccountProvider,
        account: Option<String>,
    ) -> Result<(Self, Command, String)> {
        let directory = tempfile::tempdir()?;
        let root = directory.path();
        let name = account.as_deref().unwrap_or("pending");
        let profile_path =
            crate::commands::account::account_path_for_provider(&provider, name, None)?;
        crate::account_credentials::validate_portable_home(&profile_path)?;
        let home = root.join(&profile_path[2..]);
        fs::create_dir_all(&home)?;
        let (mut command, origin) =
            login_command(&provider, name, home.to_str().context("profile")?, true)?
                .context("browser unavailable")?;
        let origin = origin.context("browser unavailable")?;
        // some providers give their browser the redirect but print only a manual sign-in link.
        let opener = root.join("open");
        fs::write(
            &opener,
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$TM_BROWSER_PIPE\"\n",
        )?;
        fs::set_permissions(&opener, fs::Permissions::from_mode(0o700))?;
        std::os::unix::fs::symlink(&opener, root.join("xdg-open"))?;
        let fifo = root.join("browser");
        let path = std::ffi::CString::new(fifo.as_os_str().as_encoded_bytes())?;
        if unsafe { libc::mkfifo(path.as_ptr(), 0o600) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let path = command
            .get_envs()
            .find(|(k, _)| *k == "PATH")
            .and_then(|(_, v)| v.map(ToOwned::to_owned))
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        let path = std::env::join_paths(
            std::iter::once(root.to_path_buf()).chain(std::env::split_paths(&path)),
        )?;
        let login_home = command
            .get_envs()
            .find(|(key, _)| *key == "HOME")
            .and_then(|(_, value)| value.map(PathBuf::from))
            .filter(|path| path.starts_with(root))
            .unwrap_or_else(|| root.to_path_buf());
        command
            .current_dir(root)
            .env("PATH", path)
            .env("BROWSER", &opener)
            .env("TM_BROWSER_PIPE", fifo)
            .env("HOME", login_home)
            .env("TMPDIR", root)
            .env("NO_COLOR", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        Ok((
            Self {
                provider,
                account,
                directory,
                home,
            },
            command,
            origin,
        ))
    }
}

async fn begin(
    profile: &Profile,
    command: Command,
    origin: &str,
) -> Result<(tokio::process::Child, Url, Option<Callback>)> {
    let path = profile.directory.path().join("browser");
    let mut browser = BufReader::new(pipe::OpenOptions::new().open_receiver(&path)?).lines();
    let _keep_open = pipe::OpenOptions::new().open_sender(path)?;
    let mut child = tokio::process::Command::from(command)
        .kill_on_drop(true)
        .spawn()?;
    let mut stdout = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut stderr = BufReader::new(child.stderr.take().unwrap()).lines();
    loop {
        let line = tokio::select! {
            Ok(Some(line)) = browser.next_line() => line,
            Ok(Some(line)) = stdout.next_line() => line,
            Ok(Some(line)) = stderr.next_line() => line,
            exit = child.wait() => {
                provider_exit(exit);
                bail!("sign-in exited")
            },
        };
        for part in line.split_whitespace() {
            let Some(offset) = part.find(origin) else {
                continue;
            };
            let raw = part[offset..].split('\x1b').next().unwrap();
            if let Ok(url) = Url::parse(raw)
                && url.origin().ascii_serialization() == origin
            {
                let callback = Callback::parse(&url);
                if callback.is_none() && !approves_code(&url) {
                    continue;
                }
                // keep draining both pipes after the link, without sending output to a session.
                tokio::spawn(async move {
                    tokio::join!(
                        async { while let Ok(Some(_)) = stdout.next_line().await {} },
                        async { while let Ok(Some(_)) = stderr.next_line().await {} }
                    );
                });
                return Ok((child, url, callback));
            }
        }
    }
}

fn expired() -> ApiError {
    ApiError {
        status: StatusCode::GONE,
        message: "Sign-in expired.".into(),
    }
}

fn provider_exit(result: std::io::Result<std::process::ExitStatus>) {
    let exit_code = result.ok().and_then(|status| status.code());
    tracing::warn!(
        stage = "provider_exited",
        ?exit_code,
        "account sign-in failed"
    );
}

fn stage_error(stage: &'static str, message: &'static str) -> ApiError {
    tracing::warn!(stage, "account sign-in failed");
    ApiError::bad_request(message)
}

fn failed() -> ApiError {
    ApiError::bad_request("The provider could not finish sign-in.")
}

pub(super) async fn handle(
    State(state): State<AppState>,
    Extension(actor): Extension<crate::authorization::Actor>,
    Extension(attempts): Extension<Attempts>,
    axum::Json(request): axum::Json<Request>,
) -> Result<impl IntoResponse, ApiError> {
    // whoever may speak to a chat may have what they said understood
    let action = match request {
        Request::Decide { .. } => crate::authorization::Action::SpeechTranscribe,
        _ => crate::authorization::Action::AccountWrite,
    };
    require_actor(
        &actor,
        action,
        &crate::authorization::Resource::machine(state.machine_id.as_ref()),
    )?;
    let reply = |data| ([(header::CACHE_CONTROL, "no-store")], axum::Json(data));
    let owned = |p: &&mut Pending| p.owner == actor.id;
    let remove = matches!(request, Request::Remove { .. });
    match request {
        Request::Remove { provider, account } | Request::MakeDefault { provider, account } => {
            tokio::task::spawn_blocking(move || {
                crate::commands::account::change_account(&provider, &account, remove)
            })
            .await
            .map_err(|_| ApiError::internal("Account update failed."))?
            .map_err(|_| {
                ApiError::bad_request(
                    "Could not update the account. Check your connection to the fleet.",
                )
            })?;
            *state.reference_projection_next_reconcile.lock().await = Instant::now();
            mirror_accounts_to_sync(&state).await;
            Ok(reply(Json::Null))
        }
        Request::UseReset {
            provider,
            account,
            attempt,
        } => {
            let outcome = tokio::task::spawn_blocking(move || {
                crate::commands::account::use_reset(&provider, &account, &attempt)
            })
            .await
            .map_err(|_| ApiError::internal("Account update failed."))?
            .map_err(|_| ApiError::bad_request("Could not use a reset on this account."))?;
            mirror_accounts_to_sync(&state).await;
            Ok(reply(serde_json::json!({ "outcome": outcome })))
        }
        Request::Ask {
            provider,
            model,
            system,
            text,
        } => {
            let text = tokio::task::spawn_blocking(move || {
                crate::commands::account::ask(&provider, &model, &system, &text)
            })
            .await
            .map_err(|_| ApiError::internal("The model did not answer."))?
            .map_err(|error| {
                tracing::warn!("ask a small model: {error:#}");
                ApiError::bad_request("The model did not answer.")
            })?;
            Ok(reply(serde_json::json!({ "text": text })))
        }
        Request::Decide {
            r#use,
            state: facts,
            questions,
        } => {
            let request =
                serde_json::json!({ "use": r#use, "state": facts, "questions": questions });
            let answers = tokio::task::spawn_blocking(move || crate::decision_model::ask(&request))
                .await
                .map_err(|_| ApiError::internal("The decision model did not answer."))?
                .map_err(|error| {
                    tracing::warn!("ask the decision model: {error:#}");
                    ApiError::bad_request(format!("The decision model did not answer: {error}"))
                })?;
            Ok(reply(serde_json::json!({ "answers": answers })))
        }
        Request::Install { provider } => {
            if !actor.has_operator_tier_authority() {
                require_actor(
                    &actor,
                    crate::authorization::Action::MachineAdmin,
                    &crate::authorization::Resource::machine(state.machine_id.as_ref()),
                )?;
            }
            tokio::task::spawn_blocking(move || crate::scripts::install_harness(&provider))
                .await
                .map_err(|_| failed())?
                .map_err(|_| ApiError::bad_request("Could not install the provider."))?;
            *state.reference_projection_next_reconcile.lock().await = Instant::now();
            Ok(reply(Json::Null))
        }
        Request::Start { provider, account } => {
            let (profile, command, origin) = tokio::task::spawn_blocking(move || {
                let provider =
                    crate::accounts::AccountProvider::parse(&provider).map_err(|_| failed())?;
                if let Some(name) = &account {
                    LoginTarget::existing(provider.as_str(), name).map_err(|_| failed())?;
                } else {
                    crate::account_credentials::guided_login_saves_to_vault()
                        .map_err(|_| ApiError::bad_request("The account store is locked."))?;
                }
                Profile::prepare(provider, account).map_err(|_| {
                    stage_error(
                        "prepare",
                        "Browser sign-in is unavailable for this provider.",
                    )
                })
            })
            .await
            .map_err(|_| failed())??;
            let (mut child, url, callback) =
                time::timeout(Duration::from_secs(25), begin(&profile, command, &origin))
                    .await
                    .map_err(|_| {
                        stage_error(
                            "link_not_found",
                            "The provider did not open a sign-in page.",
                        )
                    })?
                    .map_err(|_| {
                        stage_error(
                            "link_not_found",
                            "Could not get the provider’s sign-in page.",
                        )
                    })?;
            let id = format!("{:032x}", rand::random::<u128>());
            let (complete, receiver) = watch::channel(false);
            let (save, mut decision) = oneshot::channel();
            let response =
                serde_json::json!({"url":url.as_str(), "id":id, "expires_in":LIFETIME.as_secs()});
            attempts.0.lock().unwrap().insert(
                id.clone(),
                Pending {
                    owner: actor.id,
                    complete: receiver,
                    callback,
                    save,
                },
            );
            tokio::spawn(async move {
                let deadline = time::sleep(LIFETIME);
                tokio::pin!(deadline);
                let success = tokio::select! {
                    _ = &mut deadline => false,
                    _ = &mut decision => false,
                    exit = child.wait() => {
                        if exit.as_ref().is_ok_and(|status| status.success()) {
                            true
                        } else {
                            provider_exit(exit);
                            false
                        }
                    },
                };
                let commit = if success {
                    complete.send_replace(true);
                    tokio::select! {
                        _ = &mut deadline => None,
                        result = decision => result.ok(),
                    }
                } else {
                    let _ = child.kill().await;
                    None
                };
                attempts.0.lock().unwrap().remove(&id);
                drop(complete);
                tokio::task::spawn_blocking(move || {
                    if let Some(done) = commit {
                        let _ = done.send(
                            LoginTarget::from_browser(
                                &profile.provider,
                                profile.account.as_deref(),
                                &profile.home,
                            )
                            .ok(),
                        );
                    }
                    drop(profile);
                })
                .await
                .ok();
            });
            Ok(reply(response))
        }
        Request::Wait { id, callback } => {
            let (mut complete, destination) = {
                let mut map = attempts.0.lock().unwrap();
                let attempt = map.get_mut(&id).filter(owned).ok_or_else(expired)?;
                let destination = callback.is_some().then(|| attempt.callback.take());
                (attempt.complete.clone(), destination.flatten())
            };
            if let Some(query) = callback {
                let destination = destination.ok_or_else(expired)?;
                destination.deliver(&query).await.map_err(|_| {
                    stage_error(
                        "return_rejected",
                        "The provider’s sign-in response was rejected. Try again.",
                    )
                })?;
            }
            complete
                .wait_for(|done| *done)
                .await
                .map_err(|_| failed())?;
            Ok(reply(Json::Null))
        }
        Request::SealingKey => {
            use base64::Engine;
            let public_key =
                base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(SEALING_KEYS.1);
            Ok(reply(serde_json::json!({ "public_key": public_key })))
        }
        Request::SaveKey {
            provider,
            account,
            replace,
            sealed,
        } => {
            tokio::task::spawn_blocking(move || save_key(&provider, &account, replace, &sealed))
                .await
                .map_err(|_| failed())?
                // the outermost message only: it says why the provider or the name was refused.
                .map_err(|error| ApiError::bad_request(error.to_string()))?;
            *state.reference_projection_next_reconcile.lock().await = Instant::now();
            mirror_accounts_to_sync(&state).await;
            Ok(reply(Json::Null))
        }
        Request::Cancel { id } => {
            let mut map = attempts.0.lock().unwrap();
            if map.get_mut(&id).filter(owned).is_some() {
                map.remove(&id);
            }
            Ok(reply(Json::Null))
        }
        Request::Save { id } => {
            let (tx, rx) = oneshot::channel();
            {
                let mut map = attempts.0.lock().unwrap();
                let pending = map.get_mut(&id).filter(owned).ok_or_else(expired)?;
                if !*pending.complete.borrow() {
                    return Err(failed());
                }
                map.remove(&id)
                    .unwrap()
                    .save
                    .send(tx)
                    .map_err(|_| expired())?;
            }
            let saved = rx.await.ok().flatten().ok_or_else(|| {
                stage_error(
                    "save_failed",
                    "The account could not be saved. Check which email you signed in with.",
                )
            })?;
            *state.reference_projection_next_reconcile.lock().await = Instant::now();
            mirror_accounts_to_sync(&state).await;
            Ok(reply(saved))
        }
    }
}
