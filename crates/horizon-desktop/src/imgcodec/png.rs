//! A from-scratch baseline PNG decoder: chunk parsing, `inflate`d IDAT
//! stream, per-scanline unfiltering (all 5 filter types), and the common
//! bit-depth/color-type combinations. Interlaced (Adam7) PNGs are not
//! supported -- vanishingly rare for a product photo exported by any
//! normal tool, and by far the most complex remaining PNG feature, so
//! it's called out explicitly rather than silently mishandled.

use super::inflate::inflate;
use super::DecodedImage;

struct Ihdr {
    width: u32,
    height: u32,
    bit_depth: u8,
    color_type: u8,
    interlace: u8,
}

pub fn decode(bytes: &[u8]) -> Result<DecodedImage, &'static str> {
    if bytes.len() < 8 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("png: bad signature");
    }
    let mut pos = 8usize;
    let mut ihdr: Option<Ihdr> = None;
    let mut idat: Vec<u8> = Vec::new();
    let mut palette: Vec<[u8; 3]> = Vec::new();
    let mut trns: Vec<u8> = Vec::new();

    while pos + 8 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize;
        let kind = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.checked_add(len).ok_or("png: chunk length overflow")?;
        if data_end + 4 > bytes.len() {
            return Err("png: truncated chunk");
        }
        let data = &bytes[data_start..data_end];
        match kind {
            b"IHDR" => {
                if data.len() < 13 {
                    return Err("png: truncated IHDR");
                }
                ihdr = Some(Ihdr {
                    width: u32::from_be_bytes([data[0], data[1], data[2], data[3]]),
                    height: u32::from_be_bytes([data[4], data[5], data[6], data[7]]),
                    bit_depth: data[8],
                    color_type: data[9],
                    interlace: data[12],
                });
            },
            b"PLTE" => {
                for c in data.chunks_exact(3) {
                    palette.push([c[0], c[1], c[2]]);
                }
            },
            b"tRNS" => trns = data.to_vec(),
            b"IDAT" => idat.extend_from_slice(data),
            b"IEND" => break,
            _ => {},
        }
        pos = data_end + 4; // skip the trailing CRC32
    }

    let ihdr = ihdr.ok_or("png: missing IHDR")?;
    if ihdr.interlace != 0 {
        return Err("png: interlaced (Adam7) PNGs are not supported");
    }
    if ihdr.width == 0 || ihdr.height == 0 {
        return Err("png: zero-sized image");
    }

    let raw = inflate(&idat)?;
    let channels: usize = match ihdr.color_type {
        0 => 1, // grayscale
        2 => 3, // truecolor
        3 => 1, // palette (index)
        4 => 2, // grayscale + alpha
        6 => 4, // truecolor + alpha
        _ => return Err("png: unsupported color type"),
    };
    if !matches!(ihdr.bit_depth, 1 | 2 | 4 | 8 | 16) {
        return Err("png: unsupported bit depth");
    }

    let bits_per_pixel = channels * ihdr.bit_depth as usize;
    let row_bytes = (ihdr.width as usize * bits_per_pixel).div_ceil(8);
    let bpp_for_filter = bits_per_pixel.div_ceil(8).max(1); // filter "byte distance", min 1 for sub-byte depths

    let mut unfiltered = vec![0u8; row_bytes * ihdr.height as usize];
    let mut expected_len = 0usize;
    for _ in 0..ihdr.height {
        expected_len += 1 + row_bytes;
    }
    if raw.len() < expected_len {
        return Err("png: truncated pixel data");
    }

    let mut src_pos = 0usize;
    for y in 0..ihdr.height as usize {
        let filter_type = raw[src_pos];
        src_pos += 1;
        let row = &raw[src_pos..src_pos + row_bytes];
        src_pos += row_bytes;
        let out_start = y * row_bytes;
        for x in 0..row_bytes {
            let a = if x >= bpp_for_filter { unfiltered[out_start + x - bpp_for_filter] } else { 0 };
            let b = if y > 0 { unfiltered[out_start - row_bytes + x] } else { 0 };
            let c = if x >= bpp_for_filter && y > 0 { unfiltered[out_start - row_bytes + x - bpp_for_filter] } else { 0 };
            let raw_byte = row[x];
            let value = match filter_type {
                0 => raw_byte,
                1 => raw_byte.wrapping_add(a),
                2 => raw_byte.wrapping_add(b),
                3 => raw_byte.wrapping_add(((a as u16 + b as u16) / 2) as u8),
                4 => raw_byte.wrapping_add(paeth(a, b, c)),
                _ => return Err("png: unknown filter type"),
            };
            unfiltered[out_start + x] = value;
        }
    }

    let rgba = to_rgba(&unfiltered, &ihdr, channels, row_bytes, &palette, &trns)?;
    Ok(DecodedImage { w: ihdr.width, h: ihdr.height, rgba })
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let (a, b, c) = (a as i32, b as i32, c as i32);
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a as u8
    } else if pb <= pc {
        b as u8
    } else {
        c as u8
    }
}

/// Read a single sample of `bit_depth` bits at sample index `i` within a
/// (possibly sub-byte-packed) scanline.
fn read_sample(row: &[u8], i: usize, bit_depth: u8) -> u16 {
    match bit_depth {
        8 => row[i] as u16,
        16 => ((row[i * 2] as u16) << 8) | row[i * 2 + 1] as u16,
        1 | 2 | 4 => {
            let per_byte = 8 / bit_depth as usize;
            let byte = row[i / per_byte];
            let shift = 8 - bit_depth as usize * (i % per_byte + 1);
            let mask = (1u16 << bit_depth) - 1;
            ((byte as u16) >> shift) & mask
        },
        _ => 0,
    }
}

fn scale_to_8bit(value: u16, bit_depth: u8) -> u8 {
    if bit_depth == 8 {
        return value as u8;
    }
    if bit_depth == 16 {
        return (value >> 8) as u8;
    }
    let max = (1u16 << bit_depth) - 1;
    ((value as u32 * 255) / max as u32) as u8
}

fn to_rgba(unfiltered: &[u8], ihdr: &Ihdr, channels: usize, row_bytes: usize, palette: &[[u8; 3]], trns: &[u8]) -> Result<Vec<u8>, &'static str> {
    let w = ihdr.width as usize;
    let h = ihdr.height as usize;
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        let row = &unfiltered[y * row_bytes..y * row_bytes + row_bytes];
        for x in 0..w {
            let px = (y * w + x) * 4;
            match ihdr.color_type {
                0 => {
                    let v = scale_to_8bit(read_sample(row, x, ihdr.bit_depth), ihdr.bit_depth);
                    out[px] = v;
                    out[px + 1] = v;
                    out[px + 2] = v;
                    out[px + 3] = 255;
                },
                2 => {
                    for c in 0..3 {
                        out[px + c] = scale_to_8bit(read_sample(row, x * channels + c, ihdr.bit_depth), ihdr.bit_depth);
                    }
                    out[px + 3] = 255;
                },
                3 => {
                    let idx = read_sample(row, x, ihdr.bit_depth) as usize;
                    let rgb = palette.get(idx).ok_or("png: palette index out of range")?;
                    out[px] = rgb[0];
                    out[px + 1] = rgb[1];
                    out[px + 2] = rgb[2];
                    out[px + 3] = trns.get(idx).copied().unwrap_or(255);
                },
                4 => {
                    let v = scale_to_8bit(read_sample(row, x * channels, ihdr.bit_depth), ihdr.bit_depth);
                    let a = scale_to_8bit(read_sample(row, x * channels + 1, ihdr.bit_depth), ihdr.bit_depth);
                    out[px] = v;
                    out[px + 1] = v;
                    out[px + 2] = v;
                    out[px + 3] = a;
                },
                6 => {
                    for c in 0..4 {
                        out[px + c] = scale_to_8bit(read_sample(row, x * channels + c, ihdr.bit_depth), ihdr.bit_depth);
                    }
                },
                _ => return Err("png: unsupported color type"),
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_real_reference_png() {
        // A genuine 2x2 truecolor+alpha PNG saved by .NET's
        // System.Drawing.Bitmap encoder (top-left red, top-right green,
        // bottom-left blue, bottom-right white, all opaque) -- not hand-
        // constructed, so this exercises real chunk parsing (including
        // skipping the sRGB/gAMA/pHYs ancillary chunks a real encoder
        // adds) and real DEFLATE decompression end to end.
        #[rustfmt::skip]
        let png: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06, 0x00, 0x00, 0x00, 0x72, 0xB6, 0x0D,
            0x24, 0x00, 0x00, 0x00, 0x01, 0x73, 0x52, 0x47, 0x42, 0x00, 0xAE, 0xCE, 0x1C, 0xE9, 0x00, 0x00,
            0x00, 0x04, 0x67, 0x41, 0x4D, 0x41, 0x00, 0x00, 0xB1, 0x8F, 0x0B, 0xFC, 0x61, 0x05, 0x00, 0x00,
            0x00, 0x09, 0x70, 0x48, 0x59, 0x73, 0x00, 0x00, 0x0E, 0xC3, 0x00, 0x00, 0x0E, 0xC3, 0x01, 0xC7,
            0x6F, 0xA8, 0x64, 0x00, 0x00, 0x00, 0x13, 0x49, 0x44, 0x41, 0x54, 0x18, 0x57, 0x63, 0xF8, 0xCF,
            0xC0, 0xF0, 0x1F, 0x0C, 0x19, 0x18, 0xFE, 0x83, 0x01, 0x00, 0x49, 0xC8, 0x09, 0xF7, 0x96, 0xDE,
            0x4D, 0x2E, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        let img = decode(png).expect("should decode");
        assert_eq!((img.w, img.h), (2, 2));
        assert_eq!(&img.rgba[0..4], &[255, 0, 0, 255], "top-left should be opaque red");
        assert_eq!(&img.rgba[4..8], &[0, 255, 0, 255], "top-right should be opaque green");
        assert_eq!(&img.rgba[8..12], &[0, 0, 255, 255], "bottom-left should be opaque blue");
        assert_eq!(&img.rgba[12..16], &[255, 255, 255, 255], "bottom-right should be opaque white");
    }

    #[test]
    fn rejects_interlaced_png() {
        #[rustfmt::skip]
        let png: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x02, 0x00, 0x00, 0x01, // interlace = 1 (Adam7)
            0x00, 0x00, 0x00, 0x00, // (CRC not checked by this decoder)
            0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
        ];
        assert!(decode(png).is_err());
    }
}
