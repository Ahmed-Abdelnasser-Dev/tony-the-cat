//! Small pictures for the File Explorer's grid. Files come from anywhere, so their size, pixel
//! count and the decoder's memory are limited, and nothing is kept.

use std::fs::File;
use std::io::{BufReader, Cursor};
use std::path::{Path, PathBuf};

use image::{DynamicImage, ImageDecoder as _, ImageFormat, ImageReader, Limits, metadata::Orientation};
use tokio::sync::Semaphore;

/// The longest side of a thumbnail.
const SIDE: u32 = 192;
const MAX_BYTES: u64 = 40 * 1024 * 1024;
const MAX_PIXELS: u64 = 80_000_000;
/// What a decoder may hold: the largest picture at four bytes a pixel.
const MAX_ALLOC: u64 = MAX_PIXELS * 4;
/// Each may hold a whole large picture, so only a few are made at once.
static SLOTS: Semaphore = Semaphore::const_new(4);

/// The bytes of a JPEG, or of a PNG when the picture has transparency.
#[tauri::command]
pub async fn thumbnail(path: PathBuf, modified_ms: Option<u64>) -> Result<tauri::ipc::Response, String> {
    // Tells the page's copies of a changed file apart. Nothing is kept here.
    let _ = modified_ms;
    in_a_slot(&SLOTS, move || make(&path)).await.map(tauri::ipc::Response::new)
}

/// Runs `work` off the main thread once a slot is free. The slot is held until the work ends,
/// however it ends.
async fn in_a_slot<T: Send + 'static>(
    slots: &'static Semaphore,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let slot = slots.acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        work()
    })
    .await
    .map_err(|e| e.to_string())?
}

fn make(path: &Path) -> Result<Vec<u8>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    // Asked before opening: opening a pipe waits for someone to write into it.
    let found = std::fs::metadata(path).map_err(|e| fail(&e))?;
    if !found.is_file() {
        return Err(fail(&"not a file"));
    }
    if found.len() > MAX_BYTES {
        return Err(fail(&"too large"));
    }
    let file = BufReader::new(File::open(path).map_err(|e| fail(&e))?);
    let mut reader = ImageReader::new(file).with_guessed_format().map_err(|e| fail(&e))?;
    // By what is in the file, whatever it is called.
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP | ImageFormat::Bmp)
    ) {
        return Err(fail(&"not a picture"));
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|e| fail(&e))?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS || decoder.total_bytes() > MAX_ALLOC {
        return Err(fail(&"too large"));
    }
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    // The first frame of an animation.
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|e| fail(&e))?;
    if width > SIDE || height > SIDE {
        picture = picture.thumbnail(SIDE, SIDE);
    }
    // After shrinking, so that no second copy of the whole picture is made.
    picture.apply_orientation(orientation);
    let (picture, format) = if picture.color().has_alpha() {
        (DynamicImage::from(picture.into_rgba8()), ImageFormat::Png)
    } else {
        (DynamicImage::from(picture.into_rgb8()), ImageFormat::Jpeg)
    };
    let mut bytes = Cursor::new(Vec::new());
    picture.write_to(&mut bytes, format).map_err(|e| fail(&e))?;
    Ok(bytes.into_inner())
}

#[cfg(test)]
mod tests {
    use image::codecs::gif::GifEncoder;
    use image::codecs::jpeg::JpegEncoder;
    use image::codecs::webp::WebPEncoder;
    use image::{DynamicImage, ExtendedColorType, Frame, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};

    use super::*;

    const RED: Rgba<u8> = Rgba([255, 0, 0, 255]);
    const BLUE: Rgba<u8> = Rgba([0, 0, 255, 255]);

    fn file(dir: &tempfile::TempDir, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn encoded(image: impl Into<DynamicImage>, format: ImageFormat) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        image.into().write_to(&mut bytes, format).unwrap();
        bytes.into_inner()
    }

    fn thumb(bytes: &[u8]) -> (ImageFormat, RgbaImage) {
        let dir = tempfile::tempdir().unwrap();
        let out = make(&file(&dir, "picture", bytes)).unwrap();
        (image::guess_format(&out).unwrap(), image::load_from_memory(&out).unwrap().into_rgba8())
    }

    fn is_red(pixel: &Rgba<u8>) -> bool {
        pixel[0] > 200 && pixel[1] < 60 && pixel[2] < 60 && pixel[3] > 200
    }

    #[test]
    fn every_listed_format_is_shrunk_to_192_on_the_longest_side() {
        for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::Gif, ImageFormat::WebP, ImageFormat::Bmp] {
            let picture = RgbImage::from_pixel(800, 400, Rgb([255, 0, 0]));
            let (_, small) = thumb(&encoded(picture, format));
            assert_eq!(small.dimensions(), (192, 96), "{format:?}");
            assert!(is_red(small.get_pixel(90, 40)), "{format:?}");
        }
    }

    #[test]
    fn a_small_picture_keeps_its_size() {
        let (_, small) = thumb(&encoded(RgbImage::new(20, 10), ImageFormat::Png));
        assert_eq!(small.dimensions(), (20, 10));
    }

    #[test]
    fn photos_become_jpeg_and_transparency_is_kept() {
        let (format, _) = thumb(&encoded(RgbImage::new(400, 400), ImageFormat::Jpeg));
        assert_eq!(format, ImageFormat::Jpeg);
        let clear = RgbaImage::from_pixel(400, 400, Rgba([255, 0, 0, 0]));
        let (format, small) = thumb(&encoded(clear, ImageFormat::Png));
        assert_eq!(format, ImageFormat::Png);
        assert_eq!(small.get_pixel(10, 10)[3], 0);
    }

    /// A JPEG whose EXIF data says to turn it a quarter clockwise, as a phone held upright does.
    fn turned_jpeg() -> Vec<u8> {
        // Stored lying down: red on the left, which is the top once turned.
        let stored = RgbImage::from_fn(400, 200, |x, _| if x < 200 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) });
        let mut jpeg = Vec::new();
        JpegEncoder::new(&mut jpeg).encode_image(&stored).unwrap();
        let tiff: &[u8] = &[
            b'I', b'I', 42, 0, 8, 0, 0, 0, // header, first directory at 8
            1, 0, // one entry
            0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, // orientation: 6
            0, 0, 0, 0, // no next directory
        ];
        let mut exif = vec![0xFF, 0xE1, 0, (2 + 6 + tiff.len()) as u8];
        exif.extend_from_slice(b"Exif\0\0");
        exif.extend_from_slice(tiff);
        jpeg.splice(2..2, exif);
        jpeg
    }

    #[test]
    fn a_phone_photo_is_turned_the_way_its_exif_says() {
        let (_, small) = thumb(&turned_jpeg());
        assert_eq!(small.dimensions(), (96, 192));
        assert!(is_red(small.get_pixel(48, 20)));
        assert!(!is_red(small.get_pixel(48, 170)));
    }

    #[test]
    fn an_animated_gif_gives_its_first_frame() {
        let mut gif = Vec::new();
        GifEncoder::new(&mut gif)
            .encode_frames([RED, BLUE].map(|color| Frame::new(RgbaImage::from_pixel(40, 40, color))))
            .unwrap();
        assert!(is_red(thumb(&gif).1.get_pixel(20, 20)));
    }

    #[test]
    fn an_animated_webp_gives_its_first_frame() {
        fn chunk(name: &[u8], data: &[u8]) -> Vec<u8> {
            let mut out = [name, &(data.len() as u32).to_le_bytes(), data].concat();
            if data.len() % 2 == 1 {
                out.push(0);
            }
            out
        }
        let size = |n: u32| n.to_le_bytes()[..3].to_vec();
        let frames = [RED, BLUE].map(|color| {
            let picture = RgbaImage::from_pixel(40, 40, color);
            let mut still = Vec::new();
            WebPEncoder::new_lossless(&mut still).encode(&picture, 40, 40, ExtendedColorType::Rgba8).unwrap();
            // Its picture chunk, after "RIFF", the length and "WEBP".
            let header = [size(0), size(0), size(39), size(39), size(100), vec![0]].concat();
            chunk(b"ANMF", &[header.as_slice(), &still[12..]].concat())
        });
        let body = [
            b"WEBP".to_vec(),
            chunk(b"VP8X", &[[2, 0, 0, 0].to_vec(), size(39), size(39)].concat()),
            chunk(b"ANIM", &[0; 6]),
            frames.concat(),
        ]
        .concat();
        assert!(is_red(thumb(&chunk(b"RIFF", &body)).1.get_pixel(20, 20)));
    }

    #[test]
    fn a_file_over_40_mb_is_refused_unread() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(&dir, "big.png", &encoded(RgbImage::new(4, 4), ImageFormat::Png));
        let big = std::fs::File::options().write(true).open(&path).unwrap();
        big.set_len(MAX_BYTES + 1).unwrap();
        assert!(make(&path).unwrap_err().contains("too large"));
        big.set_len(MAX_BYTES).unwrap();
        assert!(make(&path).is_ok());
    }

    #[test]
    fn a_picture_over_80_megapixels_is_refused_before_decoding() {
        // Only the header of a 10000 x 9000 bitmap: decoding it would fail another way.
        let mut bmp = encoded(RgbImage::new(1, 1), ImageFormat::Bmp);
        bmp[18..22].copy_from_slice(&10_000i32.to_le_bytes());
        bmp[22..26].copy_from_slice(&9_000i32.to_le_bytes());
        let dir = tempfile::tempdir().unwrap();
        let error = make(&file(&dir, "huge.bmp", &bmp)).unwrap_err();
        assert!(error.contains("too large"), "{error}");
    }

    #[test]
    fn other_files_and_broken_ones_are_errors() {
        let dir = tempfile::tempdir().unwrap();
        assert!(make(&file(&dir, "a.svg", b"<svg/>")).is_err());
        assert!(make(&file(&dir, "a.png", b"\x89PNG\r\n\x1a\nnonsense")).is_err());
        assert!(make(dir.path()).is_err());
        assert!(make(&dir.path().join("gone.png")).is_err());
    }

    /// Opening a pipe would wait for a writer and keep its slot.
    #[cfg(unix)]
    #[test]
    fn a_pipe_is_refused_without_opening_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pipe.png");
        assert!(std::process::Command::new("mkfifo").arg(&path).status().unwrap().success());
        assert!(make(&path).is_err());
    }

    #[tokio::test]
    async fn a_panic_in_a_decoder_gives_its_slot_back() {
        static SLOT: Semaphore = Semaphore::const_new(1);
        for _ in 0..3 {
            let failed = in_a_slot::<()>(&SLOT, || panic!("bad picture")).await;
            assert!(failed.is_err());
        }
        assert_eq!(SLOT.available_permits(), 1);
        assert_eq!(in_a_slot(&SLOT, || Ok(7)).await, Ok(7));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn no_more_run_at_once_than_there_are_slots() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static SLOTS: Semaphore = Semaphore::const_new(2);
        static RUNNING: AtomicUsize = AtomicUsize::new(0);
        static MOST: AtomicUsize = AtomicUsize::new(0);
        let jobs: Vec<_> = (0..8)
            .map(|_| {
                tokio::spawn(in_a_slot(&SLOTS, || {
                    MOST.fetch_max(RUNNING.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    RUNNING.fetch_sub(1, Ordering::SeqCst);
                    Ok(())
                }))
            })
            .collect();
        for job in jobs {
            job.await.unwrap().unwrap();
        }
        assert_eq!(MOST.load(Ordering::SeqCst), 2);
    }
}
