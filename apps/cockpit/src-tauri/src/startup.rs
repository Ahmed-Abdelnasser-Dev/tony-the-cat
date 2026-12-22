//! Loading the saved **Workspaces** at startup, and recovering when they cannot be read.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::State;
use tony_daemon::persistence::WorkspaceConfigStore;

use crate::cockpit::CockpitManager;

/// A message for the user about something that happened before the window existed.
pub struct StartupNotice(pub Mutex<Option<String>>);

/// Returns the startup notice the first time it is called, then `None`.
#[tauri::command]
pub fn take_startup_notice(notice: State<'_, StartupNotice>) -> Option<String> {
    notice.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take()
}

/// Loads `config_path`. When it is damaged, starts fresh and moves it aside together with the
/// `set_aside` folders: their files belong to **Workspaces** that are no longer known, so the
/// startup cleanup would delete them, now or at the next start.
pub fn load_or_recover(
    config_path: &Path,
    set_aside: &[PathBuf],
    now_ms: u64,
) -> anyhow::Result<(CockpitManager, Option<String>)> {
    let load = || CockpitManager::load(WorkspaceConfigStore::new(config_path));
    let err = match load() {
        Ok(manager) => return Ok((manager, None)),
        Err(err) => err,
    };
    eprintln!("tony-the-cat: failed to load {}: {err}; starting fresh", config_path.display());
    std::fs::rename(config_path, with_suffix(config_path, &format!(".corrupt-{now_ms}")))?;
    for folder in set_aside.iter().filter(|f| f.exists()) {
        if let Err(e) = std::fs::rename(folder, with_suffix(folder, &format!(".recovered-{now_ms}"))) {
            eprintln!("tony-the-cat: could not keep {}: {e}", folder.display());
        }
    }
    let kept_in = config_path.parent().unwrap_or(config_path).display();
    let notice = format!(
        "Tony could not read its settings and started fresh. Your old settings and unsaved drafts were kept in {kept_in}."
    );
    Ok((load()?, Some(notice)))
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{TempDir, tempdir};

    fn damaged() -> (TempDir, PathBuf, PathBuf) {
        let dir = tempdir().unwrap();
        let config = dir.path().join("workspaces.toml");
        let drafts = dir.path().join("drafts");
        std::fs::write(&config, "not = [valid").unwrap();
        std::fs::create_dir(&drafts).unwrap();
        std::fs::write(drafts.join("ws-9__0.json"), "draft").unwrap();
        (dir, config, drafts)
    }

    fn read(path: PathBuf) -> String {
        std::fs::read_to_string(&path).unwrap_or_else(|e| format!("{}: {e}", path.display()))
    }

    #[test]
    fn damaged_config_and_drafts_are_kept_aside() {
        let (dir, config, drafts) = damaged();
        let (manager, notice) = load_or_recover(&config, std::slice::from_ref(&drafts), 1000).unwrap();
        assert_eq!(manager.workspaces().len(), 1);
        assert!(!drafts.exists());
        assert_eq!(read(dir.path().join("workspaces.toml.corrupt-1000")), "not = [valid");
        assert_eq!(read(dir.path().join("drafts.recovered-1000/ws-9__0.json")), "draft");
        let folder = dir.path().display();
        assert_eq!(
            notice.unwrap(),
            format!("Tony could not read its settings and started fresh. Your old settings and unsaved drafts were kept in {folder}.")
        );
    }

    #[test]
    fn a_second_recovery_keeps_the_first_backup() {
        let (dir, config, drafts) = damaged();
        load_or_recover(&config, std::slice::from_ref(&drafts), 1000).unwrap();
        std::fs::write(&config, "broken again [").unwrap();
        load_or_recover(&config, &[drafts], 2000).unwrap();
        assert_eq!(read(dir.path().join("workspaces.toml.corrupt-1000")), "not = [valid");
        assert_eq!(read(dir.path().join("workspaces.toml.corrupt-2000")), "broken again [");
    }

    #[test]
    fn a_valid_config_moves_nothing() {
        let (dir, config, drafts) = damaged();
        std::fs::remove_file(&config).unwrap();
        let (_, notice) = load_or_recover(&config, std::slice::from_ref(&drafts), 1000).unwrap();
        assert_eq!(notice, None);
        let (_, notice) = load_or_recover(&config, std::slice::from_ref(&drafts), 1001).unwrap();
        assert_eq!(notice, None);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_config_that_cannot_be_written_back_is_not_damaged() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let config = dir.path().join("workspaces.toml");
        std::fs::write(&config, "[[workspaces]]\nid = \"ws-7\"\nname = \"Mine\"\nroot_dir = \"/\"\n").unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
        let result = load_or_recover(&config, &[], 1000);
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        let (manager, notice) = result.unwrap();
        assert_eq!((manager.workspaces()[0].name.as_str(), notice), ("Mine", None));
    }
}
