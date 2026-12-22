//! Clipboard access for pasting: copied files, text, or a picture saved as a PNG file.

use std::fs;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;

const IMAGE_PREFIX: &str = "tony-paste-";
const MAX_IMAGES: usize = 50;
const MAX_IMAGE_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// Another program can hold the clipboard for a moment, mostly on Windows.
const BUSY_ATTEMPTS: u32 = 8;
const BUSY_WAIT: Duration = Duration::from_millis(25);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PasteContent {
    Files { paths: Vec<String> },
    Text { text: String },
    Image { path: String },
    Empty,
}

pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// What can be read from a clipboard. `Ok(None)` means it does not hold that kind.
trait ClipboardSource {
    fn files(&mut self) -> Result<Option<Vec<PathBuf>>, String>;
    fn text(&mut self) -> Result<Option<String>, String>;
    fn picture(&mut self) -> Result<Option<Picture>, String>;
}

struct SystemClipboard(arboard::Clipboard);

fn read<T>(mut get: impl FnMut() -> Result<T, arboard::Error>) -> Result<Option<T>, String> {
    let mut attempt = 1;
    loop {
        match get() {
            Ok(v) => return Ok(Some(v)),
            Err(arboard::Error::ContentNotAvailable) => return Ok(None),
            Err(arboard::Error::ClipboardOccupied) if attempt < BUSY_ATTEMPTS => {
                attempt += 1;
                std::thread::sleep(BUSY_WAIT);
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

impl ClipboardSource for SystemClipboard {
    fn files(&mut self) -> Result<Option<Vec<PathBuf>>, String> {
        read(|| self.0.get().file_list())
    }
    fn text(&mut self) -> Result<Option<String>, String> {
        read(|| self.0.get_text())
    }
    fn picture(&mut self) -> Result<Option<Picture>, String> {
        let Some(image) = read(|| self.0.get_image())? else {
            return Ok(None);
        };
        Ok(Some(Picture {
            width: u32::try_from(image.width).map_err(|e| e.to_string())?,
            height: u32::try_from(image.height).map_err(|e| e.to_string())?,
            rgba: image.bytes.into_owned(),
        }))
    }
}

/// Files win over text because file managers also offer the names as text. Text wins over a
/// picture because office programs also offer a picture of the copied text.
/// `image_dir` is `None` when the caller cannot use a picture.
fn read_for_paste(
    source: &mut dyn ClipboardSource,
    image_dir: Option<&Path>,
) -> Result<PasteContent, String> {
    let mut failure = None;
    match source.files() {
        Ok(Some(files)) => {
            let paths: Vec<String> = files
                .into_iter()
                .filter(|p| p.is_absolute() && p.exists())
                .filter_map(|p| p.into_os_string().into_string().ok())
                .collect();
            if !paths.is_empty() {
                return Ok(PasteContent::Files { paths });
            }
        }
        Ok(None) => {}
        Err(e) => failure = Some(e),
    }
    match source.text() {
        Ok(Some(text)) if !text.is_empty() => return Ok(PasteContent::Text { text }),
        Ok(_) => {}
        Err(e) => failure = failure.or(Some(e)),
    }
    if let Some(dir) = image_dir {
        match source.picture() {
            Ok(Some(picture)) => {
                let path = save_picture(dir, picture)?;
                return Ok(PasteContent::Image {
                    path: path.display().to_string(),
                });
            }
            Ok(None) => {}
            Err(e) => failure = failure.or(Some(e)),
        }
    }
    failure.map_or(Ok(PasteContent::Empty), Err)
}

fn save_picture(dir: &Path, mut picture: Picture) -> Result<PathBuf, String> {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    create_private_dir(dir).map_err(|e| e.to_string())?;
    prune_pictures(dir, MAX_IMAGES - 1, SystemTime::now());

    // Some Windows programs leave the alpha channel at zero, which would save as invisible.
    let (pixels, _) = picture.rgba.as_chunks_mut::<4>();
    if pixels.iter().all(|p| p[3] == 0) {
        pixels.iter_mut().for_each(|p| p[3] = 255);
    }
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("{IMAGE_PREFIX}{millis}-{n}.png"));
    let written = write_png(&path, &picture);
    if written.is_err() {
        let _ = fs::remove_file(&path);
    }
    written.map(|()| path)
}

fn write_png(path: &Path, picture: &Picture) -> Result<(), String> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path).map_err(|e| e.to_string())?;
    let mut encoder = png::Encoder::new(BufWriter::new(file), picture.width, picture.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer
        .write_image_data(&picture.rgba)
        .map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

/// Removes saved pictures that are too old, then the oldest ones beyond `keep`.
fn prune_pictures(dir: &Path, keep: usize, now: SystemTime) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut pictures: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(IMAGE_PREFIX))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    pictures.sort_by(|a, b| b.cmp(a));
    for (i, (modified, path)) in pictures.iter().enumerate() {
        let too_old = now
            .duration_since(*modified)
            .is_ok_and(|age| age > MAX_IMAGE_AGE);
        if i >= keep || too_old {
            let _ = fs::remove_file(path);
        }
    }
}

fn image_dir() -> Option<PathBuf> {
    Some(dirs::cache_dir()?.join("tony-the-cat").join("pasted-images"))
}

/// Startup sweep, so old pictures go away even when nothing is pasted.
pub fn prune_saved_pictures() {
    if let Some(dir) = image_dir() {
        prune_pictures(&dir, MAX_IMAGES, SystemTime::now());
    }
}

/// Reads the clipboard once and says what to paste. Pictures are saved only when `images` is set.
#[tauri::command]
pub async fn clipboard_read_paste(images: bool) -> Result<PasteContent, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
        let dir = if images { image_dir() } else { None };
        read_for_paste(&mut SystemClipboard(clipboard), dir.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Goes through the plugin, whose clipboard lives as long as the app: on Linux the copied text
/// is served by the program that copied it.
#[tauri::command]
pub async fn clipboard_write_text(text: String, app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut attempt = 1;
        loop {
            match app.clipboard().write_text(text.as_str()) {
                Ok(()) => return Ok(()),
                Err(_) if attempt < BUSY_ATTEMPTS => {
                    attempt += 1;
                    std::thread::sleep(BUSY_WAIT);
                }
                Err(e) => return Err(e.to_string()),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Fake {
        files: Option<Vec<PathBuf>>,
        text: Option<String>,
        picture: Option<Vec<u8>>,
        text_error: bool,
    }

    impl ClipboardSource for Fake {
        fn files(&mut self) -> Result<Option<Vec<PathBuf>>, String> {
            Ok(self.files.clone())
        }
        fn text(&mut self) -> Result<Option<String>, String> {
            if self.text_error {
                return Err("busy".into());
            }
            Ok(self.text.clone())
        }
        fn picture(&mut self) -> Result<Option<Picture>, String> {
            Ok(self.picture.clone().map(|rgba| Picture {
                width: 2,
                height: 1,
                rgba,
            }))
        }
    }

    fn decode(path: &str) -> Vec<u8> {
        let file = std::io::BufReader::new(fs::File::open(path).unwrap());
        let mut reader = png::Decoder::new(file).read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut buf).unwrap();
        buf
    }

    #[test]
    fn a_screenshot_becomes_a_private_png_file() {
        let dir = tempfile::tempdir().unwrap();
        let images = dir.path().join("images");
        let rgba = vec![1, 2, 3, 255, 4, 5, 6, 255];
        let mut source = Fake { picture: Some(rgba.clone()), ..Fake::default() };
        let PasteContent::Image { path } = read_for_paste(&mut source, Some(&images)).unwrap() else {
            panic!("expected a picture");
        };
        assert_eq!(decode(&path), rgba);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(Path::new(&path)), 0o600);
            assert_eq!(mode(&images), 0o700);
        }
    }

    #[test]
    fn a_picture_without_alpha_is_saved_visible() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = Fake { picture: Some(vec![1, 2, 3, 0, 4, 5, 6, 0]), ..Fake::default() };
        let PasteContent::Image { path } = read_for_paste(&mut source, Some(dir.path())).unwrap() else {
            panic!("expected a picture");
        };
        assert_eq!(decode(&path), vec![1, 2, 3, 255, 4, 5, 6, 255]);
    }

    #[test]
    fn files_win_over_text_and_text_wins_over_a_picture() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        fs::write(&file, "x").unwrap();
        let mut source = Fake {
            files: Some(vec![file.clone(), dir.path().join("missing")]),
            text: Some("a.txt".into()),
            picture: Some(vec![0; 8]),
            ..Fake::default()
        };
        assert_eq!(
            read_for_paste(&mut source, Some(dir.path())).unwrap(),
            PasteContent::Files { paths: vec![file.display().to_string()] }
        );
        source.files = None;
        assert_eq!(
            read_for_paste(&mut source, Some(dir.path())).unwrap(),
            PasteContent::Text { text: "a.txt".into() }
        );
    }

    #[test]
    fn a_text_field_does_not_save_a_picture() {
        let mut source = Fake { picture: Some(vec![0; 8]), ..Fake::default() };
        assert_eq!(read_for_paste(&mut source, None).unwrap(), PasteContent::Empty);
    }

    #[test]
    fn an_error_is_reported_only_when_nothing_could_be_read() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = Fake { text_error: true, ..Fake::default() };
        assert_eq!(read_for_paste(&mut source, Some(dir.path())), Err("busy".into()));
        source.picture = Some(vec![9; 8]);
        assert!(matches!(
            read_for_paste(&mut source, Some(dir.path())),
            Ok(PasteContent::Image { .. })
        ));
    }

    #[test]
    fn pruning_keeps_the_newest_and_leaves_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let make = |name: &str, age: u64| {
            let path = dir.path().join(name);
            let file = fs::File::create(&path).unwrap();
            file.set_modified(now - Duration::from_secs(age)).unwrap();
            path
        };
        let newest = make("tony-paste-3.png", 1);
        let middle = make("tony-paste-2.png", 2);
        let oldest = make("tony-paste-1.png", 3);
        let expired = make("tony-paste-0.png", 8 * 24 * 60 * 60);
        let other = make("mine.png", 99 * 24 * 60 * 60);
        prune_pictures(dir.path(), 2, now);
        assert!(newest.exists() && middle.exists() && other.exists());
        assert!(!oldest.exists() && !expired.exists());
        prune_pictures(dir.path(), 50, now + Duration::from_secs(8 * 24 * 60 * 60));
        assert!(!newest.exists() && other.exists());
    }
}
