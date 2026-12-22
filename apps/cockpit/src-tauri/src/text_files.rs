//! Reading and saving files for the Text Editor **Pane**.
//!
//! The editor always works with `\n`. This module remembers the file's own line endings, keeps
//! its permissions and symlink, and refuses to overwrite a version the user has not seen.

use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::drafts::fnv1a64;

const MAX_TEXT_FILE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineEnding {
    Lf,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TextFile {
    /// Text with `\n` line endings only.
    pub content: String,
    /// Identifies these exact bytes on disk.
    pub version: String,
    pub line_ending: LineEnding,
    /// The file mixes line endings; saving unifies them to `line_ending`.
    pub mixed_endings: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SaveOutcome {
    Saved { version: String },
    /// The file changed or disappeared since `expected_version`; nothing was written.
    Conflict,
}

fn version_of(bytes: &[u8]) -> String {
    format!("{:016x}", fnv1a64(bytes))
}

pub fn read_text(path: &Path) -> Result<TextFile, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("cannot open non-regular file (device, pipe, socket, or directory)".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX_TEXT_FILE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(format!("file exceeds {} MiB editor limit", MAX_TEXT_FILE_BYTES / (1024 * 1024)));
    }
    let version = version_of(&bytes);
    let raw = String::from_utf8(bytes).map_err(|_| "file is not valid UTF-8 text".to_string())?;

    let crlf = raw.matches("\r\n").count();
    let lf = raw.matches('\n').count() - crlf;
    let lone_cr = raw.matches('\r').count() - crlf;
    Ok(TextFile {
        // A text area would turn a lone `\r` into `\n` as well.
        content: if crlf + lone_cr > 0 { raw.replace("\r\n", "\n").replace('\r', "\n") } else { raw },
        version,
        line_ending: if crlf > lf { LineEnding::Crlf } else { LineEnding::Lf },
        mixed_endings: lone_cr > 0 || (crlf > 0 && lf > 0),
    })
}

/// Saves `content` (with `\n` endings) through a temp file, so a crash never leaves half a file.
/// `expected_version: None` overwrites whatever is there.
pub fn save_text(
    path: &Path,
    content: &str,
    line_ending: LineEnding,
    expected_version: Option<&str>,
) -> Result<SaveOutcome, String> {
    let is_link = std::fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink());
    // Follow symlinks, so the rename below replaces the real file and not the link.
    let target = match std::fs::canonicalize(path) {
        Ok(real) => real,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !is_link => path.to_path_buf(),
        Err(e) => return Err(e.to_string()),
    };
    let permissions = match std::fs::metadata(&target) {
        Ok(meta) => Some(meta.permissions()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    if permissions.as_ref().is_some_and(std::fs::Permissions::readonly) {
        return Err("file is read-only".into());
    }
    if permissions.is_some() {
        // The rename below needs only the folder's permission, so ask for the file's own first.
        std::fs::OpenOptions::new().write(true).open(&target).map_err(|e| e.to_string())?;
    }
    if let Some(expected) = expected_version {
        match std::fs::read(&target) {
            Ok(bytes) if version_of(&bytes) == expected => {}
            Ok(_) => return Ok(SaveOutcome::Conflict),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SaveOutcome::Conflict),
            Err(e) => return Err(e.to_string()),
        }
    }

    let bytes = match line_ending {
        LineEnding::Lf => content.as_bytes().to_vec(),
        LineEnding::Crlf => content.replace('\n', "\r\n").into_bytes(),
    };
    let tmp = temp_path_beside(&target);
    let written = (|| {
        let mut file = std::fs::File::create(&tmp)?;
        // Before the content goes in, so a private file is never readable by others.
        if let Some(permissions) = permissions {
            std::fs::set_permissions(&tmp, permissions)?;
        }
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, &target)
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(SaveOutcome::Saved { version: version_of(&bytes) })
}

fn temp_path_beside(target: &Path) -> PathBuf {
    let name = target.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    target.with_file_name(format!(".{name}.tony-{}-{nanos}.tmp", std::process::id()))
}

#[tauri::command(async)]
pub fn read_text_file(path: String) -> Result<TextFile, String> {
    read_text(&PathBuf::from(path))
}

#[tauri::command(async)]
pub fn write_text_file(
    path: String,
    content: String,
    line_ending: LineEnding,
    expected_version: Option<String>,
) -> Result<SaveOutcome, String> {
    save_text(&PathBuf::from(path), &content, line_ending, expected_version.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn saved(outcome: Result<SaveOutcome, String>) -> String {
        match outcome {
            Ok(SaveOutcome::Saved { version }) => version,
            other => panic!("expected a save, got {other:?}"),
        }
    }

    #[test]
    fn crlf_round_trips() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, "a\r\nb\r\n").unwrap();
        let file = read_text(&path).unwrap();
        assert_eq!(file.content, "a\nb\n");
        assert_eq!((file.line_ending, file.mixed_endings), (LineEnding::Crlf, false));

        let version = saved(save_text(&path, "a\nb\nc", file.line_ending, Some(&file.version)));
        assert_eq!(std::fs::read(&path).unwrap(), b"a\r\nb\r\nc");
        assert_eq!(read_text(&path).unwrap().version, version);
    }

    #[test]
    fn mixed_endings_are_reported() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.txt");
        for (raw, content, ending, mixed) in [
            ("a\r\nb\r\nc\n", "a\nb\nc\n", LineEnding::Crlf, true),
            ("a\r\nb\n", "a\nb\n", LineEnding::Lf, true),
            ("a\rb\n", "a\nb\n", LineEnding::Lf, true),
            ("a\nb\n", "a\nb\n", LineEnding::Lf, false),
            ("", "", LineEnding::Lf, false),
        ] {
            std::fs::write(&path, raw).unwrap();
            let file = read_text(&path).unwrap();
            assert_eq!((file.content.as_str(), file.line_ending, file.mixed_endings), (content, ending, mixed), "{raw:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn save_keeps_mode() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let path = dir.path().join("run.sh");
        std::fs::write(&path, "old").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        saved(save_text(&path, "new", LineEnding::Lf, None));
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o755);
    }

    #[cfg(unix)]
    #[test]
    fn save_through_symlink_keeps_link() {
        let dir = tempdir().unwrap();
        let real = dir.path().join("real.txt");
        let link = dir.path().join("link.txt");
        std::fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink("real.txt", &link).unwrap();
        saved(save_text(&link, "new", LineEnding::Lf, None));
        assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "new");
    }

    #[test]
    fn read_only_file_is_refused() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, "old").unwrap();
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&path, perms.clone()).unwrap();

        assert_eq!(save_text(&path, "new", LineEnding::Lf, None), Err("file is read-only".into()));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");

        // Windows cannot delete a read-only file when the temp dir is cleaned up.
        #[cfg(windows)]
        {
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            std::fs::set_permissions(&path, perms).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn file_only_others_may_write_is_refused() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, "old").unwrap();
        // Like a file owned by root: some write bit is set, but not for this user.
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o464)).unwrap();
        let inode = std::fs::metadata(&path).unwrap().ino();

        let error = save_text(&path, "new", LineEnding::Lf, None).unwrap_err();
        assert!(error.contains("ermission denied"), "{error}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
        assert_eq!(std::fs::metadata(&path).unwrap().ino(), inode);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "no temp files left");
    }

    #[test]
    fn changed_or_deleted_file_conflicts() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, "mine").unwrap();
        let opened = read_text(&path).unwrap().version;

        std::fs::write(&path, "agent edit").unwrap();
        assert_eq!(save_text(&path, "x", LineEnding::Lf, Some(&opened)), Ok(SaveOutcome::Conflict));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "agent edit");
        saved(save_text(&path, "forced", LineEnding::Lf, None));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "forced");

        std::fs::remove_file(&path).unwrap();
        assert_eq!(save_text(&path, "x", LineEnding::Lf, Some(&opened)), Ok(SaveOutcome::Conflict));
        assert!(!path.exists());
        saved(save_text(&path, "back", LineEnding::Lf, None));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "back");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "no temp files left");
    }

    #[test]
    fn binary_and_oversized_files_are_refused() {
        let dir = tempdir().unwrap();
        let binary = dir.path().join("photo.bin");
        std::fs::write(&binary, [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(read_text(&binary), Err("file is not valid UTF-8 text".into()));

        let large = dir.path().join("large.txt");
        std::fs::File::create(&large).unwrap().set_len(MAX_TEXT_FILE_BYTES + 1).unwrap();
        assert_eq!(read_text(&large), Err("file exceeds 16 MiB editor limit".into()));
        assert!(read_text(dir.path()).unwrap_err().contains("non-regular file"));
    }
}
