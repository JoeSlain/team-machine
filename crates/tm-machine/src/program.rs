use std::ffi::OsStr;
use std::process::Command;

/// a command for a program found on PATH, without a failed spawn for every folder that lacks it.
pub fn command(binary: impl AsRef<OsStr>) -> Command {
    command_with_path(binary.as_ref(), None)
}

pub(crate) fn command_with_path(binary: &OsStr, path: Option<&OsStr>) -> Command {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;
        let mut command = Command::new(resolve(binary, path).as_deref().unwrap_or(binary));
        command.arg0(binary);
        command
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Command::new(binary)
    }
}

// darwin spawns once per missed PATH entry. keep the first match, including
// a git guard, and let the OS handle relative entries and ambiguous lookups.
#[cfg(target_os = "macos")]
fn resolve(binary: &OsStr, path: Option<&OsStr>) -> Option<std::ffi::OsString> {
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::PermissionsExt;

    if binary.as_bytes().contains(&b'/') {
        return None;
    }
    let inherited;
    let path = match path {
        Some(path) => path,
        None => {
            inherited = std::env::var_os("PATH")?;
            &inherited
        }
    };
    for dir in std::env::split_paths(path) {
        if !dir.is_absolute() {
            return None;
        }
        let candidate = dir.join(binary);
        match candidate.metadata() {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Ok(meta) if meta.is_file() && meta.permissions().mode() & 0o111 == 0o111 => {
                return Some(candidate.into_os_string());
            }
            _ => return None,
        }
    }
    None
}
