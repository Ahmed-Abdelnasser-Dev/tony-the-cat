//! Small pictures for the File Explorer's grid. Files come from anywhere, so their size, pixel
//! count and the decoder's memory are limited, and nothing is kept.

mod webp;

use std::fs::File;
use std::io::{BufRead, BufReader, Cursor, Read as _, Seek};
use std::path::{Path, PathBuf};

use image::{DynamicImage, ImageDecoder as _, ImageFormat, ImageReader, Limits, metadata::Orientation};
use tokio::sync::Semaphore;

/// The longest side of a thumbnail.
const SIDE: u32 = 192;
const MAX_BYTES: u64 = 40 * 1024 * 1024;
/// The largest picture, and also all the pixels that may be in work at once, so that a few large
/// pictures together cannot hold more than one of them.
const MEGAPIXELS: u32 = 80;
const MAX_PIXELS: u64 = MEGAPIXELS as u64 * 1_000_000;
/// What a decoder may hold: the largest picture at four bytes a pixel.
const MAX_ALLOC: u64 = MAX_PIXELS * 4;
/// Each may hold a whole large picture, so only a few are made at once.
static SLOTS: Semaphore = Semaphore::const_new(4);
/// One permit for each megapixel in work.
static PIXELS: Semaphore = Semaphore::const_new(MEGAPIXELS as usize);

/// The bytes of a JPEG, or of a PNG when the picture has transparency.
#[tauri::command]
pub async fn thumbnail(path: PathBuf, modified_ms: Option<u64>) -> Result<tauri::ipc::Response, String> {
    // Tells the page's copies of a changed file apart. Nothing is kept here.
    let _ = modified_ms;
    in_a_slot(&SLOTS, move || make_within(&path, &PIXELS)).await.map(tauri::ipc::Response::new)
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

trait Source: BufRead + Seek {}
impl<T: BufRead + Seek> Source for T {}

/// Waits until `pixels` has room for the picture, so it must run off the main thread.
fn make_within(path: &Path, pixels: &'static Semaphore) -> Result<Vec<u8>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    // Asked before opening: opening a pipe waits for someone to write into it.
    let found = std::fs::metadata(path).map_err(|e| fail(&e))?;
    if !found.is_file() {
        return Err(fail(&"not a file"));
    }
    if found.len() > MAX_BYTES {
        return Err(fail(&"too large"));
    }
    let file: Box<dyn Source> = Box::new(BufReader::new(File::open(path).map_err(|e| fail(&e))?));
    let mut reader = ImageReader::new(file).with_guessed_format().map_err(|e| fail(&e))?;
    // By what is in the file, whatever it is called.
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP | ImageFormat::Bmp)
    ) {
        return Err(fail(&"not a picture"));
    }
    let mut webp_orientation = None;
    if reader.format() == Some(ImageFormat::WebP) {
        let mut bytes = Vec::new();
        let mut file = reader.into_inner();
        file.rewind().map_err(|e| fail(&e))?;
        file.take(MAX_BYTES).read_to_end(&mut bytes).map_err(|e| fail(&e))?;
        let frame = webp::first_frame(&bytes, MAX_PIXELS).map_err(|e| fail(&e))?;
        webp_orientation = Some(frame.orientation);
        reader = ImageReader::with_format(Box::new(Cursor::new(frame.webp)), ImageFormat::WebP);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|e| fail(&e))?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS || decoder.total_bytes() > MAX_ALLOC {
        return Err(fail(&"too large"));
    }
    // Held until the thumbnail is made.
    let megapixels = (u64::from(width) * u64::from(height)).div_ceil(1_000_000).clamp(1, u64::from(MEGAPIXELS));
    let _room = tauri::async_runtime::block_on(pixels.acquire_many(megapixels as u32)).map_err(|e| fail(&e))?;
    // A WebP's decoder is never asked: it would read the EXIF data at whatever size it claims.
    let orientation =
        webp_orientation.unwrap_or_else(|| decoder.orientation().unwrap_or(Orientation::NoTransforms));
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

    fn make(path: &Path) -> Result<Vec<u8>, String> {
        make_within(path, &PIXELS)
    }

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

    fn chunk(name: &[u8], data: &[u8]) -> Vec<u8> {
        let mut out = [name, &(data.len() as u32).to_le_bytes(), data].concat();
        if data.len() % 2 == 1 {
            out.push(0);
        }
        out
    }

    fn riff(chunks: &[Vec<u8>]) -> Vec<u8> {
        chunk(b"RIFF", &[b"WEBP".to_vec(), chunks.concat()].concat())
    }

    fn three(n: u32) -> Vec<u8> {
        n.to_le_bytes()[..3].to_vec()
    }

    fn vp8x(flags: u8, width: u32, height: u32) -> Vec<u8> {
        chunk(b"VP8X", &[[flags, 0, 0, 0].to_vec(), three(width - 1), three(height - 1)].concat())
    }

    /// The picture chunk of a lossless still, after "RIFF", the length and "WEBP".
    fn lossless(color: Rgba<u8>, width: u32, height: u32) -> Vec<u8> {
        let picture = RgbaImage::from_pixel(width, height, color);
        let mut still = Vec::new();
        WebPEncoder::new_lossless(&mut still).encode(&picture, width, height, ExtendedColorType::Rgba8).unwrap();
        still.split_off(12)
    }

    /// One frame of an animation, at the top left.
    fn anmf(width: u32, height: u32, inner: &[u8]) -> Vec<u8> {
        let header = [three(0), three(0), three(width - 1), three(height - 1), three(100), vec![0]].concat();
        chunk(b"ANMF", &[header.as_slice(), inner].concat())
    }

    /// The header of a lossy picture chunk, saying this size.
    fn vp8(width: u16, height: u16) -> Vec<u8> {
        let header = [&[0x10, 0, 0, 0x9d, 0x01, 0x2a][..], &width.to_le_bytes(), &height.to_le_bytes()].concat();
        chunk(b"VP8 ", &[header, vec![0; 20]].concat())
    }

    /// The same for a lossless one.
    fn vp8l(width: u32, height: u32) -> Vec<u8> {
        let header = (width - 1) | ((height - 1) << 14);
        chunk(b"VP8L", &[vec![0x2f], header.to_le_bytes().to_vec(), vec![0; 20]].concat())
    }

    /// 8 x 4, red.
    const LOSSY: &[u8] = &[
        82, 73, 70, 70, 56, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32, 44, 0, 0, 0, 144, 1, 0, 157, 1, 42, 8, 0, 4, 0,
        2, 192, 76, 37, 160, 2, 116, 186, 0, 3, 152, 0, 254, 238, 67, 31, 238, 108, 115, 139, 112, 87, 255, 109, 15,
        255, 90, 31, 254, 180, 63, 233, 64, 0,
    ];
    /// The same, half transparent.
    const LOSSY_CLEAR: &[u8] = &[
        82, 73, 70, 70, 92, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 88, 10, 0, 0, 0, 16, 0, 0, 0, 7, 0, 0, 3, 0, 0, 65,
        76, 80, 72, 10, 0, 0, 0, 1, 7, 80, 192, 136, 8, 68, 68, 255, 3, 86, 80, 56, 32, 44, 0, 0, 0, 144, 1, 0, 157,
        1, 42, 8, 0, 4, 0, 2, 192, 76, 37, 160, 2, 116, 186, 0, 3, 152, 0, 254, 238, 67, 31, 238, 108, 115, 139,
        112, 87, 255, 109, 15, 255, 90, 31, 254, 180, 63, 233, 64, 0,
    ];

    fn refused(bytes: &[u8]) -> String {
        let dir = tempfile::tempdir().unwrap();
        make(&file(&dir, "picture.webp", bytes)).unwrap_err()
    }

    #[test]
    fn a_lossy_webp_is_shown_with_its_transparency() {
        let (_, solid) = thumb(LOSSY);
        assert_eq!(solid.dimensions(), (8, 4));
        assert!(is_red(solid.get_pixel(4, 2)));
        let (format, clear) = thumb(LOSSY_CLEAR);
        assert_eq!(format, ImageFormat::Png);
        assert!((100..160).contains(&clear.get_pixel(4, 2)[3]));
    }

    #[test]
    fn an_animated_webp_gives_its_first_frame() {
        let frames = [RED, BLUE].map(|color| anmf(40, 40, &lossless(color, 40, 40)));
        let webp = riff(&[vp8x(2, 40, 40), chunk(b"ANIM", &[0; 6]), frames.concat()]);
        let (_, small) = thumb(&webp);
        assert_eq!(small.dimensions(), (40, 40));
        assert!(is_red(small.get_pixel(20, 20)));
    }

    /// EXIF data that says to turn the picture a quarter.
    fn turn() -> Vec<u8> {
        turned_jpeg()[2 + 4 + 6..][..26].to_vec()
    }

    #[test]
    fn webp_exif_turns_the_picture_unless_it_is_over_1_mb() {
        let with_exif = |exif: Vec<u8>| riff(&[vp8x(8, 8, 4), LOSSY[12..].to_vec(), chunk(b"EXIF", &exif)]);
        assert_eq!(thumb(&with_exif(turn())).1.dimensions(), (4, 8));
        let mut padded = turn();
        padded.resize(1024 * 1024 + 1, 0);
        assert_eq!(thumb(&with_exif(padded)).1.dimensions(), (8, 4));
    }

    #[test]
    fn a_webp_chunk_past_the_end_of_the_file_is_refused() {
        // An EXIF chunk that says it holds 4 GB: the decoder would set that much aside.
        let exif = [b"EXIF".to_vec(), u32::MAX.to_le_bytes().to_vec(), turn()].concat();
        let error = refused(&riff(&[vp8x(8, 8, 4), LOSSY[12..].to_vec(), exif]));
        assert!(error.contains("damaged"), "{error}");
        let error = refused(&LOSSY[..LOSSY.len() - 10]);
        assert!(error.contains("damaged"), "{error}");
        // The same inside a frame.
        let inner = [b"VP8L".to_vec(), 1000u32.to_le_bytes().to_vec(), vec![0x2f; 8]].concat();
        let error = refused(&riff(&[vp8x(2, 8, 4), chunk(b"ANIM", &[0; 6]), anmf(8, 4, &inner)]));
        assert!(error.contains("damaged"), "{error}");
    }

    #[test]
    fn a_webp_picture_over_the_limit_is_refused_by_its_own_size() {
        for huge in [vp8(16_000, 16_000), vp8l(16_000, 16_000)] {
            let error = refused(&riff(std::slice::from_ref(&huge)));
            assert!(error.contains("too large"), "{error}");
            // Behind a canvas that claims to be small.
            let error = refused(&riff(&[vp8x(0, 8, 4), huge]));
            assert!(error.contains("too large"), "{error}");
        }
        let error = refused(&riff(&[vp8x(0, 16_000, 16_000), LOSSY[12..].to_vec()]));
        assert!(error.contains("too large"), "{error}");
    }

    #[test]
    fn a_webp_picture_larger_than_its_canvas_is_refused() {
        for larger in [vp8(400, 400), vp8l(400, 400)] {
            let error = refused(&riff(&[vp8x(0, 8, 4), larger.clone()]));
            assert!(error.contains("damaged"), "{error}");
            // In a frame that claims to fit.
            let error = refused(&riff(&[vp8x(2, 8, 4), chunk(b"ANIM", &[0; 6]), anmf(8, 4, &larger)]));
            assert!(error.contains("damaged"), "{error}");
        }
        // A frame that says itself it is larger.
        let frame = anmf(400, 400, &LOSSY[12..]);
        let error = refused(&riff(&[vp8x(2, 8, 4), chunk(b"ANIM", &[0; 6]), frame]));
        assert!(error.contains("damaged"), "{error}");
        let frame = anmf(16_000, 16_000, &LOSSY[12..]);
        let error = refused(&riff(&[vp8x(2, 8, 4), chunk(b"ANIM", &[0; 6]), frame]));
        assert!(error.contains("damaged"), "{error}");
    }

    #[test]
    fn a_picture_hidden_in_a_frame_of_a_still_webp_is_never_decoded() {
        // The decoder itself would take it, though the file is not an animation.
        let error = refused(&riff(&[vp8x(0, 8, 4), anmf(8, 4, &vp8(16_000, 16_000))]));
        assert!(error.contains("damaged"), "{error}");
    }

    /// The other formats give out memory as data arrives, or check the length first.
    #[test]
    fn exif_that_says_it_is_longer_than_the_file_is_harmless() {
        let dir = tempfile::tempdir().unwrap();
        let png = encoded(RgbImage::new(4, 4), ImageFormat::Png);
        // After the signature and the header chunk: an eXIf chunk that says it holds 2 GB.
        let lying = [&png[..33], &0x7FFF_0000u32.to_be_bytes(), b"eXIf", &turn()].concat();
        assert!(make(&file(&dir, "a.png", &lying)).is_err());
        let jpeg = turned_jpeg();
        // An APP1 segment that says 65535 bytes, and the file ends.
        let lying = [&jpeg[..2], &[0xFF, 0xE1, 0xFF, 0xFF], b"Exif\0\0", &turn()].concat();
        assert!(make(&file(&dir, "a.jpg", &lying)).is_err());
    }

    #[test]
    fn a_picture_waits_until_there_is_room_for_its_pixels() {
        static ROOM: Semaphore = Semaphore::const_new(MEGAPIXELS as usize);
        let dir = tempfile::tempdir().unwrap();
        // 1.2 megapixels, which counts as 2.
        let path = file(&dir, "a.bmp", &encoded(RgbImage::new(1200, 1000), ImageFormat::Bmp));
        let taken = ROOM.try_acquire_many(MEGAPIXELS - 1).unwrap();
        let job = std::thread::spawn(move || make_within(&path, &ROOM).map(|_| ()));
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!job.is_finished());
        drop(taken);
        job.join().unwrap().unwrap();
        assert_eq!(ROOM.available_permits(), MEGAPIXELS as usize);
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
