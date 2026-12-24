//! What Tony reads of a WebP himself. The decoder sets aside what a chunk header or a picture's
//! own header says before it checks either, and no limit given to `image` reaches it. So it only
//! gets a file rebuilt here, from the chunks of the first frame.

use image::metadata::Orientation;

/// Longer EXIF data is left unread.
const MAX_EXIF: usize = 1024 * 1024;

const DAMAGED: &str = "damaged";
const TOO_LARGE: &str = "too large";

pub struct FirstFrame {
    /// A still WebP with nothing but the picture.
    pub webp: Vec<u8>,
    pub orientation: Orientation,
}

type Chunk<'a> = ([u8; 4], &'a [u8]);

/// The chunks in `data`, walked and not collected: a file may claim millions of empty ones. A
/// chunk that runs past the end is an error.
fn chunks(mut data: &[u8]) -> impl Iterator<Item = Result<Chunk<'_>, &'static str>> {
    std::iter::from_fn(move || {
        let (header, rest) = data.split_first_chunk::<8>()?;
        let [a, b, c, d, size @ ..] = *header;
        let size = u32::from_le_bytes(size) as usize;
        let Some(chunk) = rest.get(..size) else {
            data = &[];
            return Some(Err(DAMAGED));
        };
        data = rest.get(size + size % 2..).unwrap_or_default();
        Some(Ok(([a, b, c, d], chunk)))
    })
}

/// Refuses `data` whole if any of its chunks is damaged.
fn check(data: &[u8]) -> Result<(), &'static str> {
    chunks(data).try_for_each(|chunk| chunk.map(drop))
}

fn find<'a>(data: &'a [u8], name: &[u8; 4]) -> Option<&'a [u8]> {
    chunks(data).map_while(Result::ok).find(|(found, _)| found == name).map(|(_, data)| data)
}

/// Three bytes at `at`, the lowest first.
fn number(data: &[u8], at: usize) -> Result<u32, &'static str> {
    let bytes = data.get(at..at + 3).ok_or(DAMAGED)?;
    Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], 0]))
}

/// The width and height a lossy or lossless picture gives itself, which is what gets decoded.
fn own_size(name: &[u8; 4], data: &[u8]) -> Result<(u32, u32), &'static str> {
    if name == b"VP8 " {
        match data.first_chunk::<10>() {
            Some(&[_, _, _, 0x9d, 0x01, 0x2a, w0, w1, h0, h1]) => {
                let side = |low, high| u32::from(u16::from_le_bytes([low, high]) & 0x3FFF);
                Ok((side(w0, w1), side(h0, h1)))
            }
            _ => Err(DAMAGED),
        }
    } else {
        match data.first_chunk::<5>() {
            Some(&[0x2f, bits @ ..]) => {
                let bits = u32::from_le_bytes(bits);
                Ok(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
            }
            _ => Err(DAMAGED),
        }
    }
}

fn push(out: &mut Vec<u8>, name: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(name);
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
}

pub fn first_frame(file: &[u8], max_pixels: u64) -> Result<FirstFrame, &'static str> {
    let (header, rest) = file.split_first_chunk::<12>().ok_or(DAMAGED)?;
    // The length in the header counts the "WEBP" too.
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    let top = &rest[..rest.len().min(length.saturating_sub(4))];
    check(top)?;
    let fits = |(width, height): (u32, u32)| u64::from(width) * u64::from(height) <= max_pixels;

    let mut canvas = None;
    let mut animated = false;
    if let Some(Ok((name, data))) = chunks(top).next()
        && name == *b"VP8X"
    {
        animated = data.first().ok_or(DAMAGED)? & 0x02 != 0;
        let size = (number(data, 4)? + 1, number(data, 7)? + 1);
        if !fits(size) {
            return Err(TOO_LARGE);
        }
        canvas = Some(size);
    }

    // What the picture must fit in, and the chunks it is among.
    let (mut room, mut parts) = (canvas, top);
    if animated {
        let frame = find(top, b"ANMF").ok_or(DAMAGED)?;
        let (x, y) = (number(frame, 0)? * 2, number(frame, 3)? * 2);
        let size = (number(frame, 6)? + 1, number(frame, 9)? + 1);
        let (width, height) = canvas.ok_or(DAMAGED)?;
        if x + size.0 > width || y + size.1 > height {
            return Err(DAMAGED);
        }
        (room, parts) = (Some(size), frame.get(16..).ok_or(DAMAGED)?);
        check(parts)?;
    }

    let (name, picture) = chunks(parts)
        .map_while(Result::ok)
        .find(|(name, _)| name == b"VP8 " || name == b"VP8L")
        .ok_or(DAMAGED)?;
    let size = own_size(&name, picture)?;
    if !fits(size) {
        return Err(TOO_LARGE);
    }
    if room.is_some_and(|room| size.0 > room.0 || size.1 > room.1) {
        return Err(DAMAGED);
    }

    let mut body = b"WEBP".to_vec();
    // A lossy picture keeps its transparency in a chunk of its own.
    if name == *b"VP8 "
        && let Some(alpha) = find(parts, b"ALPH")
    {
        let side = |n: u32| n.saturating_sub(1).to_le_bytes();
        let ([w0, w1, w2, _], [h0, h1, h2, _]) = (side(size.0), side(size.1));
        push(&mut body, b"VP8X", &[0x10, 0, 0, 0, w0, w1, w2, h0, h1, h2]);
        push(&mut body, b"ALPH", alpha);
    }
    push(&mut body, &name, picture);
    let mut webp = Vec::with_capacity(body.len() + 8);
    push(&mut webp, b"RIFF", &body);

    let orientation = find(top, b"EXIF")
        .filter(|exif| exif.len() <= MAX_EXIF)
        .and_then(Orientation::from_exif_chunk)
        .unwrap_or(Orientation::NoTransforms);
    Ok(FirstFrame { webp, orientation })
}
