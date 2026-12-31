use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Start Git without inherited repository routing or locale for an explicit target.
pub fn command(binary: impl AsRef<OsStr>) -> Command {
    command_with_path(binary.as_ref(), None)
}

pub fn command_with_path(binary: &OsStr, path: Option<&OsStr>) -> Command {
    let mut command = crate::program::command_with_path(binary, path);
    if let Some(path) = path {
        command.env("PATH", path);
    }
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_CONFIG",
        "GIT_PREFIX",
        "GIT_NAMESPACE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ] {
        command.env_remove(key);
    }
    // callers match git's english diagnostics (ref locks, rejected pushes)
    command.env("LC_ALL", "C");
    command
}

/// a checkout as git's own files describe it. the daemon asks this of every session, server and
/// project it lists, so it must not start a process; what these files cannot say is git's to answer.
pub struct Checkout {
    pub root: PathBuf,
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
}

pub enum Head {
    Branch(String),
    Detached(String),
}

fn is_object_id(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

impl Checkout {
    pub fn find(path: &Path) -> Option<Self> {
        let path = std::fs::canonicalize(path).ok()?;
        for dir in path.ancestors() {
            // a git directory or a bare repository has no checkout around it
            if dir.join("HEAD").is_file()
                && dir.join("objects").is_dir()
                && dir.join("refs").is_dir()
            {
                return None;
            }
            let marker = dir.join(".git");
            let Ok(stat) = std::fs::metadata(&marker) else {
                continue;
            };
            let git_dir = if stat.is_dir() {
                marker
            } else {
                let pointer = std::fs::read_to_string(&marker).ok()?;
                dir.join(pointer.trim().strip_prefix("gitdir:")?.trim())
            };
            // git looks past an empty `.git` directory, but not past a broken pointer
            if !git_dir.join("HEAD").is_file() {
                if stat.is_dir() {
                    continue;
                }
                return None;
            }
            let git_dir = std::fs::canonicalize(git_dir).ok()?;
            let common_dir = match std::fs::read_to_string(git_dir.join("commondir")) {
                Ok(common) => std::fs::canonicalize(git_dir.join(common.trim())).ok()?,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => git_dir.clone(),
                Err(_) => return None,
            };
            return Some(Self {
                root: dir.to_path_buf(),
                git_dir,
                common_dir,
            });
        }
        None
    }

    pub fn head(&self) -> Option<Head> {
        let raw = std::fs::read_to_string(self.git_dir.join("HEAD")).ok()?;
        let raw = raw.trim();
        match raw.strip_prefix("ref: refs/heads/") {
            Some(branch) => Some(Head::Branch(branch.to_string())),
            None => is_object_id(raw).then(|| Head::Detached(raw.to_string())),
        }
    }

    /// the commit `HEAD` names. a loose ref is newer than its packed copy, and packing writes the
    /// packed copy before it removes the loose one.
    pub fn commit(&self) -> Option<String> {
        let branch = match self.head()? {
            Head::Detached(commit) => return Some(commit),
            Head::Branch(branch) => format!("refs/heads/{branch}"),
        };
        if let Ok(loose) = std::fs::read_to_string(self.common_dir.join(&branch)) {
            let loose = loose.trim();
            return is_object_id(loose).then(|| loose.to_string());
        }
        std::fs::read_to_string(self.common_dir.join("packed-refs"))
            .ok()?
            .lines()
            .filter_map(|line| line.split_once(' '))
            .find(|(commit, name)| *name == branch && is_object_id(commit))
            .map(|(commit, _)| commit.to_string())
    }

    /// `None` for a submodule or a worktree of a bare repository, whose primary only git knows
    pub fn primary(&self) -> Option<&Path> {
        if self.git_dir == self.root.join(".git") {
            return Some(&self.root);
        }
        (self.git_dir != self.common_dir && self.common_dir.ends_with(".git"))
            .then(|| self.common_dir.parent())
            .flatten()
    }
}
