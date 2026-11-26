//! From-scratch PNG/JPEG/WebP decoding for `<img>` display -- no external
//! image-format crate. horizon-browser's own README explicitly scopes it
//! as zero-dependency/no_std, so decoding lives here in the embedder, the
//! same division of labor this crate already uses for fonts (`fontdue`)
//! and windowing (`minifb`): the engine lays a box out, the embedder knows
//! how to fill it.

mod inflate;
mod jpeg;
mod png;
mod webp;

/// A fully decoded image: `w * h * 4` bytes, RGBA8, row-major.
pub struct DecodedImage {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

/// Decode `bytes` by sniffing its magic-byte signature (never trusting a
/// claimed file extension or content-type) and dispatching to whichever
/// from-scratch decoder matches.
pub fn decode(bytes: &[u8]) -> Result<DecodedImage, &'static str> {
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        png::decode(bytes)
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        jpeg::decode(bytes)
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        webp::decode(bytes)
    } else {
        Err("imgcodec: unrecognized image signature")
    }
}

/// Decode a `data:image/<fmt>;base64,<...>` URI. Returns `None` for
/// anything that isn't a `data:` URI at all (e.g. a plain path an
/// embedder without a secondary-resource fetch might reasonably ignore).
pub fn decode_data_uri(src: &str) -> Option<Result<DecodedImage, &'static str>> {
    let rest = src.strip_prefix("data:")?;
    let comma = rest.find(',')?;
    let (meta, payload) = (&rest[..comma], &rest[comma + 1..]);
    if !meta.ends_with(";base64") {
        return Some(Err("imgcodec: only base64 data URIs are supported"));
    }
    Some(base64_decode(payload).and_then(|bytes| decode(&bytes)))
}

/// Standard base64 (RFC 4648) decode. Written by hand rather than pulling
/// in a crate, matching the rest of this module's "no image-pipeline
/// dependency" spirit -- it's small and has no format-specific pitfalls.
fn base64_decode(s: &str) -> Result<Vec<u8>, &'static str> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = s.bytes().filter(|&b| !b.is_ascii_whitespace() && b != b'=').collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4 + 3);
    let mut buf = 0u32;
    let mut bits = 0u32;
    for b in clean {
        let v = val(b).ok_or("imgcodec: invalid base64 character")?;
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrips_known_vector() {
        // "Ling Market" base64-encoded by a reference implementation.
        let decoded = base64_decode("TGluZyBNYXJrZXQ=").unwrap();
        assert_eq!(decoded, b"Ling Market");
    }

    #[test]
    fn rejects_unrecognized_signature() {
        assert!(decode(b"not an image").is_err());
    }
}
