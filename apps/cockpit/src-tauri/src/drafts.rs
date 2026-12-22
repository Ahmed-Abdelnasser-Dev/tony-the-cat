//! Unsaved editor drafts. A draft is stored in the app data dir and is NEVER written over the
//! user's real file; the real file is only read (to detect that it changed under the draft).

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;

pub struct DraftStore {
    dir: PathBuf,
}

#[derive(Debug, Serialize)]
pub struct LoadedDraft {
    pub content: String,
    pub file_changed: bool,
}

#[derive(Serialize, Deserialize)]
struct DraftFile {
    file_path: String,
    base_hash: u64,
    content: String,
}

pub(crate) fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

fn sanitize(workspace_id: &str) -> String {
    workspace_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

#[must_use]
pub fn draft_file_name(workspace_id: &str, file_path: &str) -> String {
    format!("{}__{:016x}.json", sanitize(workspace_id), fnv1a64(file_path.as_bytes()))
}

/// Hash of the file currently on disk; 0 when it is missing or unreadable.
fn disk_hash(file_path: &str) -> u64 {
    std::fs::read(file_path).map_or(0, |b| fnv1a64(&b))
}

fn create_private_dir(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(dir)
    }
}

fn write_private_tmp(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(bytes)?;
    f.sync_all()
}

impl DraftStore {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn path_for(&self, workspace_id: &str, file_path: &str) -> PathBuf {
        self.dir.join(draft_file_name(workspace_id, file_path))
    }

    fn read_draft(path: &Path) -> io::Result<Option<DraftFile>> {
        match std::fs::read(path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).ok()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// `base_version` is the file version the text was edited from. `None` keeps the version the
    /// existing draft started from, or takes the one on disk for a new draft.
    pub fn save(
        &self,
        workspace_id: &str,
        file_path: &str,
        content: &str,
        base_version: Option<&str>,
    ) -> io::Result<()> {
        create_private_dir(&self.dir)?;
        let path = self.path_for(workspace_id, file_path);
        let base = base_version.and_then(|v| u64::from_str_radix(v, 16).ok());
        let base_hash = base.unwrap_or_else(|| match Self::read_draft(&path) {
            Ok(Some(existing)) => existing.base_hash,
            _ => disk_hash(file_path),
        });
        let draft = DraftFile {
            file_path: file_path.to_string(),
            base_hash,
            content: content.to_string(),
        };
        let bytes = serde_json::to_vec(&draft).map_err(io::Error::other)?;
        let tmp = path.with_extension("json.tmp");
        let result = write_private_tmp(&tmp, &bytes).and_then(|()| std::fs::rename(&tmp, &path));
        if result.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        result
    }

    pub fn load(&self, workspace_id: &str, file_path: &str) -> io::Result<Option<LoadedDraft>> {
        let path = self.path_for(workspace_id, file_path);
        Ok(Self::read_draft(&path)?.map(|d| LoadedDraft {
            file_changed: d.base_hash != disk_hash(file_path),
            content: d.content,
        }))
    }

    pub fn clear(&self, workspace_id: &str, file_path: &str) -> io::Result<()> {
        match std::fs::remove_file(self.path_for(workspace_id, file_path)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    pub fn clear_workspace(&self, workspace_id: &str) -> io::Result<()> {
        let prefix = format!("{}__", sanitize(workspace_id));
        let entries = match std::fs::read_dir(&self.dir) {
            Ok(e) => e,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            // Exactly `<prefix><16 hex>.json`, so workspace "a" never matches "a__b".
            let Some(rest) = name.strip_prefix(&prefix) else { continue };
            let Some(hash) = rest.strip_suffix(".json") else { continue };
            if hash.len() == 16 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        Ok(())
    }
    /// Startup sweep: removes drafts of workspaces that no longer exist (e.g. an editor flush
    /// that raced `remove_workspace`) and leftover `*.json.tmp` files.
    pub fn retain_workspaces(&self, known_workspace_ids: &[String]) -> io::Result<()> {
        let prefixes: Vec<String> =
            known_workspace_ids.iter().map(|id| format!("{}__", sanitize(id))).collect();
        let entries = match std::fs::read_dir(&self.dir) {
            Ok(e) => e,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.ends_with(".json.tmp") {
                let _ = std::fs::remove_file(entry.path());
                continue;
            }
            if !name.ends_with(".json") {
                continue;
            }
            let known = prefixes.iter().any(|p| {
                name.strip_prefix(p.as_str())
                    .and_then(|r| r.strip_suffix(".json"))
                    .is_some_and(|h| h.len() == 16 && h.chars().all(|c| c.is_ascii_hexdigit()))
            });
            if !known {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn draft_save(
    store: State<'_, DraftStore>,
    workspace_id: String,
    file_path: String,
    content: String,
    base_version: Option<String>,
) -> Result<(), String> {
    store.save(&workspace_id, &file_path, &content, base_version.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn draft_load(
    store: State<'_, DraftStore>,
    workspace_id: String,
    file_path: String,
) -> Result<Option<LoadedDraft>, String> {
    store.load(&workspace_id, &file_path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn draft_clear(
    store: State<'_, DraftStore>,
    workspace_id: String,
    file_path: String,
) -> Result<(), String> {
    store.clear(&workspace_id, &file_path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, DraftStore, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let store = DraftStore::new(t.path().join("drafts"));
        let file = t.path().join("real.txt");
        std::fs::write(&file, "original").unwrap();
        (t, store, file)
    }

    #[test]
    fn save_then_load_roundtrip() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("ws", fp, "draft text", None).unwrap();
        let d = s.load("ws", fp).unwrap().unwrap();
        assert_eq!(d.content, "draft text");
        assert!(!d.file_changed);
        s.clear("ws", fp).unwrap();
        assert!(s.load("ws", fp).unwrap().is_none());
    }

    #[test]
    fn draft_never_touches_real_file() {
        let (_t, s, f) = setup();
        s.save("ws", f.to_str().unwrap(), "draft", None).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "original");
    }

    #[test]
    fn file_changed_detected() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("ws", fp, "draft", None).unwrap();
        std::fs::write(&f, "changed elsewhere").unwrap();
        assert!(s.load("ws", fp).unwrap().unwrap().file_changed);
    }

    #[test]
    fn base_hash_kept_across_saves() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("ws", fp, "one", None).unwrap();
        std::fs::write(&f, "changed elsewhere").unwrap();
        s.save("ws", fp, "two", None).unwrap();
        let d = s.load("ws", fp).unwrap().unwrap();
        assert_eq!(d.content, "two");
        assert!(d.file_changed);
    }

    #[test]
    fn edit_made_between_opening_and_the_first_draft_is_detected() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        let opened = format!("{:016x}", fnv1a64(&std::fs::read(&f).unwrap()));
        std::fs::write(&f, "agent edit").unwrap();
        s.save("ws", fp, "draft", Some(&opened)).unwrap();
        assert!(s.load("ws", fp).unwrap().unwrap().file_changed);
    }

    #[test]
    fn same_file_two_workspaces_do_not_collide() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("ws1", fp, "from one", None).unwrap();
        s.save("ws2", fp, "from two", None).unwrap();
        assert_eq!(s.load("ws1", fp).unwrap().unwrap().content, "from one");
        assert_eq!(s.load("ws2", fp).unwrap().unwrap().content, "from two");
    }

    #[test]
    fn clear_workspace_removes_only_that_workspace() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("a", fp, "x", None).unwrap();
        s.save("a__b", fp, "y", None).unwrap();
        s.save("c", fp, "z", None).unwrap();
        s.clear_workspace("a").unwrap();
        assert!(s.load("a", fp).unwrap().is_none());
        assert!(s.load("a__b", fp).unwrap().is_some());
        assert!(s.load("c", fp).unwrap().is_some());
    }

    #[test]
    fn retain_workspaces_removes_unknown_and_tmp_only() {
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("a", fp, "keep", None).unwrap();
        s.save("a__b", fp, "orphan", None).unwrap();
        s.save("gone", fp, "orphan", None).unwrap();
        std::fs::write(s.dir.join("a__0000000000000000.json.tmp"), "x").unwrap();
        s.retain_workspaces(&["a".to_string()]).unwrap();
        assert!(s.load("a", fp).unwrap().is_some());
        assert!(s.load("a__b", fp).unwrap().is_none());
        assert!(s.load("gone", fp).unwrap().is_none());
        assert!(!s.dir.join("a__0000000000000000.json.tmp").exists());
    }

    #[test]
    fn retain_workspaces_missing_dir_is_ok() {
        let t = tempfile::tempdir().unwrap();
        let s = DraftStore::new(t.path().join("nope"));
        s.retain_workspaces(&[]).unwrap();
    }

    #[test]
    fn unwritable_dir_returns_err_not_panic() {
        let t = tempfile::tempdir().unwrap();
        let blocker = t.path().join("blocker");
        std::fs::write(&blocker, "file").unwrap();
        let s = DraftStore::new(blocker.join("drafts"));
        assert!(s.save("ws", "/nope", "x", None).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn private_permissions_on_unix() {
        use std::os::unix::fs::PermissionsExt;
        let (_t, s, f) = setup();
        let fp = f.to_str().unwrap();
        s.save("ws", fp, "x", None).unwrap();
        let dir_mode = std::fs::metadata(&s.dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700);
        let file_mode = std::fs::metadata(s.path_for("ws", fp)).unwrap().permissions().mode() & 0o777;
        assert_eq!(file_mode, 0o600);
    }
}
