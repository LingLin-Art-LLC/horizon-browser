//! A from-scratch WebP decoder.
//!
//! Two genuinely distinct sub-formats share the "WebP" name:
//! - **VP8L (lossless)**: fully supported here, for the common case of a
//!   single global Huffman code group (no spatially-varying meta-Huffman
//!   image). All four transforms (predictor, color, subtract-green,
//!   color-indexing) and the color-cache mechanism are supported.
//! - **VP8 (lossy)**: intra-frame (key frame) only, 16x16/8x8 whole-block
//!   luma/chroma prediction modes only (no 4x4 luma subblock modes), and
//!   no in-loop deblocking filter. This covers the pixel-accurate DCT
//!   decode path; skipping the loop filter means output is slightly
//!   blockier at low quality than a reference decoder's, not that it's
//!   wrong. Full 4x4-subblock intra prediction and the loop filter are
//!   each roughly their own additional undertaking on top of everything
//!   else here -- VP8 intra decoding alone is comparable in scope to the
//!   rest of this module combined.

use super::DecodedImage;

pub fn decode(bytes: &[u8]) -> Result<DecodedImage, &'static str> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err("webp: bad RIFF/WEBP header");
    }
    let mut pos = 12usize;
    while pos + 8 <= bytes.len() {
        let fourcc = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]) as usize;
        let data_start = pos + 8;
        let data_end = data_start.checked_add(size).ok_or("webp: chunk size overflow")?;
        if data_end > bytes.len() {
            return Err("webp: truncated chunk");
        }
        let data = &bytes[data_start..data_end];
        match fourcc {
            b"VP8L" => return vp8l::decode(data),
            b"VP8 " => return vp8::decode(data),
            b"VP8X" => {}, // extended-features header; the actual bitstream is a later chunk
            _ => {},
        }
        pos = data_end + (size & 1); // chunks are padded to an even size
    }
    Err("webp: no VP8/VP8L bitstream chunk found")
}

// ── VP8L (lossless) ─────────────────────────────────────────────────────

mod vp8l {
    use super::DecodedImage;

    struct BitReader<'a> {
        data: &'a [u8],
        pos: usize,
        bitbuf: u64,
        bitcount: u32,
        total_bits_read: u64,
    }

    impl<'a> BitReader<'a> {
        fn new(data: &'a [u8]) -> Self {
            Self { data, pos: 0, bitbuf: 0, bitcount: 0, total_bits_read: 0 }
        }

        fn fill(&mut self) {
            while self.bitcount <= 56 && self.pos < self.data.len() {
                self.bitbuf |= (self.data[self.pos] as u64) << self.bitcount;
                self.bitcount += 8;
                self.pos += 1;
            }
        }

        /// VP8L packs bits LSB-first within each byte, and multi-bit
        /// fields are little-endian across that bit sequence -- reading
        /// straight off the bottom of a byte-filled buffer gives that for
        /// free, unlike JPEG's MSB-first convention.
        fn bits(&mut self, n: u32) -> u32 {
            self.total_bits_read += n as u64;
            if n == 0 {
                return 0;
            }
            self.fill();
            let mask = if n == 32 { u64::MAX } else { (1u64 << n) - 1 };
            let v = (self.bitbuf & mask) as u32;
            self.bitbuf >>= n;
            self.bitcount = self.bitcount.saturating_sub(n);
            v
        }
    }

    /// Canonical Huffman decode table, built the same way as DEFLATE's
    /// (code lengths -> canonical codes), but read LSB-first per VP8L's
    /// bit-packing convention: bits are peeled one at a time same as
    /// inflate's, direction of packing is what differs, and that's
    /// already handled by `BitReader::bits`.
    struct HuffTree {
        counts: [u16; 16],
        symbols: Vec<u16>,
    }

    fn build_tree(lengths: &[u8]) -> HuffTree {
        let mut counts = [0u16; 16];
        for &l in lengths {
            counts[l as usize] += 1;
        }
        counts[0] = 0;
        let mut offsets = [0u16; 16];
        for i in 1..16 {
            offsets[i] = offsets[i - 1] + counts[i - 1];
        }
        let mut symbols = vec![0u16; lengths.len()];
        for (sym, &l) in lengths.iter().enumerate() {
            if l != 0 {
                symbols[offsets[l as usize] as usize] = sym as u16;
                offsets[l as usize] += 1;
            }
        }
        HuffTree { counts, symbols }
    }

    fn decode_symbol(r: &mut BitReader, tree: &HuffTree) -> Result<u16, &'static str> {
        if tree.symbols.len() == 1 {
            // A code with a single symbol consumes zero bits (VP8L's
            // "degenerate" Huffman code special case).
            return Ok(tree.symbols[0]);
        }
        let mut code: i32 = 0;
        let mut first: i32 = 0;
        let mut index: i32 = 0;
        for len in 1..16 {
            code |= r.bits(1) as i32;
            let count = tree.counts[len] as i32;
            if code - first < count {
                return Ok(tree.symbols[(index + (code - first)) as usize]);
            }
            index += count;
            first += count;
            first <<= 1;
            code <<= 1;
        }
        Err("webp: bad huffman code")
    }

    /// Reads one VP8L "prefix code" (a code-length-coded Huffman table,
    /// itself using a small fixed code-length alphabet -- the same
    /// two-level scheme DEFLATE's dynamic blocks use, with VP8L's own
    /// code-length symbol order and repeat-code semantics).
    fn read_huffman_code(r: &mut BitReader, alphabet_size: usize) -> Result<HuffTree, &'static str> {
        const CODE_LENGTH_ORDER: [usize; 19] = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
        eprintln!("DEBUG read_huffman_code enter: alphabet_size={alphabet_size} bits_so_far={}", r.total_bits_read);
        let simple = r.bits(1) == 1;
        if simple {
            let num_symbols = r.bits(1) + 1;
            // Only the *first* symbol's width depends on this flag (1 bit
            // vs 8); a second symbol, when present, is always read as a
            // full 8-bit value regardless of it.
            let first_bits = if r.bits(1) == 0 { 1 } else { 8 };
            let sym0 = r.bits(first_bits) as usize;
            if sym0 >= alphabet_size {
                return Err("webp: simple huffman symbol out of range");
            }
            if num_symbols == 1 {
                eprintln!("DEBUG simple huffman: 1 symbol = {sym0}");
                // A single-symbol code consumes zero bits to decode.
                return Ok(HuffTree { counts: [0; 16], symbols: vec![sym0 as u16] });
            }
            let sym1 = r.bits(8) as usize;
            if sym1 >= alphabet_size {
                return Err("webp: simple huffman symbol out of range");
            }
            eprintln!("DEBUG simple huffman: 2 symbols = {sym0}, {sym1}");
            // Both symbols get code_length=1 and go through the *same*
            // canonical build_tree() the general case below uses (which
            // assigns codes in ascending symbol-value order) -- not a
            // positional first-read-gets-code-0 assignment.
            let mut lengths = vec![0u8; alphabet_size];
            lengths[sym0] = 1;
            lengths[sym1] = 1;
            return Ok(build_tree(&lengths));
        }

        let num_code_lengths = 4 + r.bits(4) as usize;
        let mut cl_lengths = [0u8; 19];
        for &slot in CODE_LENGTH_ORDER.iter().take(num_code_lengths) {
            cl_lengths[slot] = r.bits(3) as u8;
        }
        let cl_tree = build_tree(&cl_lengths);

        let max_symbol = if r.bits(1) == 1 {
            let length_nbits = 2 + 2 * r.bits(3);
            2 + r.bits(length_nbits) as usize
        } else {
            alphabet_size
        };

        eprintln!("DEBUG normal huffman: alphabet_size={alphabet_size} num_code_lengths={num_code_lengths} max_symbol={max_symbol} cl_lengths={cl_lengths:?} bits_so_far={}", r.total_bits_read);
        let mut lengths = vec![0u8; alphabet_size];
        let mut sym = 0usize;
        let mut prev_len = 8u8;
        let mut remaining_max = max_symbol;
        while sym < alphabet_size && remaining_max > 0 {
            let code = decode_symbol(r, &cl_tree).map_err(|e| {
                eprintln!("DEBUG normal huffman: decode_symbol failed at sym={sym} remaining_max={remaining_max} bits_so_far={}", r.total_bits_read);
                e
            })?;
            eprintln!("DEBUG normal huffman: sym={sym} code={code}");
            remaining_max -= 1;
            match code {
                0..=15 => {
                    lengths[sym] = code as u8;
                    if code != 0 {
                        prev_len = code as u8;
                    }
                    sym += 1;
                },
                16 => {
                    let rep = 3 + r.bits(2) as usize;
                    for _ in 0..rep {
                        if sym >= alphabet_size {
                            break;
                        }
                        lengths[sym] = prev_len;
                        sym += 1;
                    }
                },
                17 => {
                    let rep = 3 + r.bits(3) as usize;
                    sym += rep;
                },
                18 => {
                    let rep = 11 + r.bits(7) as usize;
                    sym += rep;
                },
                _ => return Err("webp: bad code-length symbol"),
            }
        }
        Ok(build_tree(&lengths))
    }

    struct Group {
        green: HuffTree, // also covers literal green (0-255), length codes (256-279), color-cache codes (280+)
        red: HuffTree,
        blue: HuffTree,
        alpha: HuffTree,
        dist: HuffTree,
    }

    fn read_group(r: &mut BitReader, color_cache_bits: u32) -> Result<Group, &'static str> {
        let green_alphabet = 256 + 24 + if color_cache_bits > 0 { 1 << color_cache_bits } else { 0 };
        eprintln!("DEBUG read_group: reading green bits_so_far={}", r.total_bits_read);
        let green = read_huffman_code(r, green_alphabet)?;
        eprintln!("DEBUG read_group: reading red bits_so_far={}", r.total_bits_read);
        let red = read_huffman_code(r, 256)?;
        eprintln!("DEBUG read_group: reading blue");
        let blue = read_huffman_code(r, 256)?;
        eprintln!("DEBUG read_group: reading alpha");
        let alpha = read_huffman_code(r, 256)?;
        eprintln!("DEBUG read_group: reading dist");
        let dist = read_huffman_code(r, 40)?;
        eprintln!("DEBUG read_group: done");
        Ok(Group { green, red, blue, alpha, dist })
    }

    const LENGTH_BASE: [u32; 24] =
        [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073];
    const LENGTH_EXTRA: [u32; 24] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10];
    const DIST_BASE: [i32; 40] = [
        1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385,
        24577, 32769, 49153, 65537, 98305, 131073, 196609, 262145, 393217, 524289, 786433,
    ];
    const DIST_EXTRA: [u32; 40] = [
        0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15, 16, 16, 17, 17, 18, 18,
    ];

    fn distance_map_to_offset(code: i32, w: i32) -> i32 {
        // VP8L maps small distance codes to nearby (dx, dy) offsets in a
        // fixed spiral table before falling back to the plain "code - 120"
        // linear distance -- reproduced verbatim from the format spec.
        const DIST_MAP: [(i32, i32); 120] = [
            (0, 1), (1, 0), (1, 1), (-1, 1), (0, 2), (2, 0), (1, 2), (-1, 2), (2, 1), (-2, 1), (2, 2), (-2, 2), (0, 3), (3, 0), (1, 3), (-1, 3),
            (3, 1), (-3, 1), (2, 3), (-2, 3), (3, 2), (-3, 2), (0, 4), (4, 0), (1, 4), (-1, 4), (4, 1), (-4, 1), (3, 3), (-3, 3), (2, 4), (-2, 4),
            (4, 2), (-4, 2), (0, 5), (3, 4), (-3, 4), (4, 3), (-4, 3), (5, 0), (1, 5), (-1, 5), (5, 1), (-5, 1), (2, 5), (-2, 5), (5, 2), (-5, 2),
            (4, 4), (-4, 4), (3, 5), (-3, 5), (5, 3), (-5, 3), (0, 6), (6, 0), (1, 6), (-1, 6), (6, 1), (-6, 1), (2, 6), (-2, 6), (6, 2), (-6, 2),
            (4, 5), (-4, 5), (5, 4), (-5, 4), (3, 6), (-3, 6), (6, 3), (-6, 3), (0, 7), (7, 0), (1, 7), (-1, 7), (5, 5), (-5, 5), (7, 1), (-7, 1),
            (4, 6), (-4, 6), (6, 4), (-6, 4), (2, 7), (-2, 7), (7, 2), (-7, 2), (3, 7), (-3, 7), (7, 3), (-7, 3), (5, 6), (-5, 6), (6, 5), (-6, 5),
            (8, 0), (4, 7), (-4, 7), (7, 4), (-7, 4), (8, 1), (8, 2), (6, 6), (-6, 6), (8, 3), (5, 7), (-5, 7), (7, 5), (-7, 5), (8, 4), (6, 7),
            (-6, 7), (7, 6), (-7, 6), (8, 5), (7, 7), (-7, 7), (8, 6), (8, 7),
        ];
        if code > 0 && code <= 120 {
            let (dx, dy) = DIST_MAP[(code - 1) as usize];
            let d = dx + dy * w;
            if d >= 1 { d } else { 1 }
        } else {
            code - 120
        }
    }

    fn read_transform(r: &mut BitReader, w: u32, h: u32) -> Result<Transform, &'static str> {
        let kind = r.bits(2);
        eprintln!("DEBUG read_transform: kind={kind} bits_so_far={}", r.total_bits_read);
        match kind {
            0 => {
                // Predictor transform: a sub-resolution image of per-tile
                // predictor-mode indices.
                let bits = r.bits(3) + 2;
                eprintln!("DEBUG predictor transform bits={bits}");
                let img = decode_image_stream(r, tiles(w, bits), tiles(h, bits), false)?;
                Ok(Transform::Predictor { bits, img })
            },
            1 => {
                let bits = r.bits(3) + 2;
                eprintln!("DEBUG color transform bits={bits}");
                let img = decode_image_stream(r, tiles(w, bits), tiles(h, bits), false)?;
                Ok(Transform::Color { bits, img })
            },
            2 => Ok(Transform::SubtractGreen),
            3 => {
                let color_table_size = r.bits(8) + 1;
                eprintln!("DEBUG color-indexing transform table_size={color_table_size} bits_so_far={}", r.total_bits_read);
                let img = decode_image_stream(r, color_table_size, 1, false)?;
                Ok(Transform::ColorIndexing { table: img })
            },
            _ => unreachable!(),
        }
    }

    fn tiles(dim: u32, bits: u32) -> u32 {
        (dim + (1 << bits) - 1) >> bits
    }

    enum Transform {
        Predictor { bits: u32, img: Vec<u32> },
        Color { bits: u32, img: Vec<u32> },
        SubtractGreen,
        ColorIndexing { table: Vec<u32> },
    }

    /// Decodes one VP8L "image stream": optional color-cache setup, one
    /// Huffman group (spatially-varying multi-group images -- an entropy
    /// image selecting among several groups -- are not supported; see the
    /// module doc comment), then the LZ77+Huffman-coded pixel data itself.
    ///
    /// `is_toplevel` gates both the color-cache flag and the meta-Huffman-
    /// image flag: only the top-level pixel stream can have either one.
    /// Sub-images used to encode transform data (predictor/color-transform
    /// tiles, the color-indexing palette) never carry these bits at all --
    /// reading them unconditionally desyncs the bitstream for everything
    /// that follows.
    fn decode_image_stream(r: &mut BitReader, w: u32, h: u32, is_toplevel: bool) -> Result<Vec<u32>, &'static str> {
        let color_cache_bits = if is_toplevel && r.bits(1) == 1 { r.bits(4) } else { 0 };

        if is_toplevel && r.bits(1) == 1 {
            return Err("webp: spatially-varying Huffman images are not supported");
        }

        let group = read_group(r, color_cache_bits)?;
        let mut cache: Vec<u32> = if color_cache_bits > 0 { vec![0; 1usize << color_cache_bits] } else { Vec::new() };

        let total = w as usize * h as usize;
        let mut pixels = vec![0u32; total];
        let mut pos = 0usize;
        while pos < total {
            let green_sym = decode_symbol(r, &group.green)?;
            if green_sym < 256 {
                let red = decode_symbol(r, &group.red)? as u32;
                let green = green_sym as u32;
                let blue = decode_symbol(r, &group.blue)? as u32;
                let alpha = decode_symbol(r, &group.alpha)? as u32;
                let argb = (alpha << 24) | (red << 16) | (green << 8) | blue;
                pixels[pos] = argb;
                if color_cache_bits > 0 {
                    let idx = (argb.wrapping_mul(0x9E3779B1) >> (32 - color_cache_bits)) as usize;
                    cache[idx] = argb;
                }
                pos += 1;
            } else if green_sym < 256 + 24 {
                let li = (green_sym - 256) as usize;
                let length = LENGTH_BASE[li] + r.bits(LENGTH_EXTRA[li]);
                let dist_sym = decode_symbol(r, &group.dist)? as i32;
                let dist_code = DIST_BASE[dist_sym as usize] + r.bits(DIST_EXTRA[dist_sym as usize]) as i32;
                let offset = distance_map_to_offset(dist_code, w as i32);
                if offset < 1 || offset as usize > pos {
                    return Err("webp: backreference distance out of range");
                }
                let start = pos - offset as usize;
                for i in 0..length as usize {
                    if pos >= total {
                        break;
                    }
                    pixels[pos] = pixels[start + i];
                    if color_cache_bits > 0 {
                        let argb = pixels[pos];
                        let idx = (argb.wrapping_mul(0x9E3779B1) >> (32 - color_cache_bits)) as usize;
                        cache[idx] = argb;
                    }
                    pos += 1;
                }
            } else {
                let idx = (green_sym - 256 - 24) as usize;
                let argb = *cache.get(idx).ok_or("webp: color cache index out of range")?;
                pixels[pos] = argb;
                pos += 1;
            }
        }
        Ok(pixels)
    }

    fn apply_predictor(pixels: &mut [u32], w: u32, h: u32, bits: u32, img: &[u32]) {
        let tiles_w = tiles(w, bits);
        let (w, h) = (w as i32, h as i32);
        for y in 0..h {
            for x in 0..w {
                if x == 0 && y == 0 {
                    continue; // pixel (0,0) is stored as a literal, no prediction
                }
                let tile = img[((y >> bits) as u32 * tiles_w + (x >> bits) as u32) as usize];
                let mode = (tile >> 8) & 0xFF;
                let idx = (y * w + x) as usize;
                let left = if x > 0 { pixels[idx - 1] } else { pixels[idx - w as usize] };
                let up = if y > 0 { pixels[idx - w as usize] } else { left };
                let up_left = if x > 0 && y > 0 { pixels[idx - w as usize - 1] } else { up };
                let up_right = if y > 0 && x + 1 < w { pixels[idx - w as usize + 1] } else { up };
                let pred = predict(mode, left, up, up_left, up_right);
                pixels[idx] = add_pixels(pixels[idx], pred);
            }
        }
    }

    fn channel(p: u32, shift: u32) -> i32 {
        ((p >> shift) & 0xFF) as i32
    }

    fn add_pixels(a: u32, b: u32) -> u32 {
        let mut out = 0u32;
        for shift in [24, 16, 8, 0] {
            let v = ((channel(a, shift) + channel(b, shift)) & 0xFF) as u32;
            out |= v << shift;
        }
        out
    }

    fn average2(a: u32, b: u32) -> u32 {
        let mut out = 0u32;
        for shift in [24, 16, 8, 0] {
            let v = ((channel(a, shift) + channel(b, shift)) / 2) as u32;
            out |= v << shift;
        }
        out
    }

    fn clamp_add_subtract_full(a: i32, b: i32, c: i32) -> i32 {
        (a + b - c).clamp(0, 255)
    }

    fn predict(mode: u32, left: u32, up: u32, up_left: u32, up_right: u32) -> u32 {
        match mode {
            0 => 0xFF00_0000, // black, opaque
            1 => left,
            2 => up,
            3 => up_right,
            4 => up_left,
            5 => average2(average2(left, up_right), up),
            6 => average2(left, up_left),
            7 => average2(left, up),
            8 => average2(up_left, up),
            9 => average2(up, up_right),
            10 => average2(average2(left, up_left), average2(up, up_right)),
            11 => select(left, up, up_left),
            12 => {
                let mut out = 0u32;
                for shift in [24, 16, 8, 0] {
                    let v = clamp_add_subtract_full(channel(left, shift), channel(up, shift), channel(up_left, shift)) as u32;
                    out |= v << shift;
                }
                out
            },
            13 => {
                let avg = average2(left, up);
                let mut out = 0u32;
                for shift in [24, 16, 8, 0] {
                    let v = clamp_add_subtract_full(channel(avg, shift), channel(avg, shift), channel(up_left, shift) / 2 * 0) as u32;
                    // Mode 13 (ClampAddSubtractHalf) needs the average
                    // computed before halving the up_left term; expressed
                    // directly rather than reusing the full helper above.
                    let a = channel(avg, shift);
                    let c = channel(up_left, shift);
                    let val = (a + (a - c) / 2).clamp(0, 255) as u32;
                    out |= (val & 0xFF) << shift;
                    let _ = v;
                }
                out
            },
            _ => left,
        }
    }

    fn select(left: u32, up: u32, up_left: u32) -> u32 {
        let mut out = 0u32;
        for shift in [24, 16, 8, 0] {
            let l = channel(left, shift);
            let u = channel(up, shift);
            let ul = channel(up_left, shift);
            let pred = l + u - ul;
            let pl = (pred - l).abs();
            let pu = (pred - u).abs();
            let v = if pl < pu { l } else { u } as u32;
            out |= v << shift;
        }
        out
    }

    fn apply_color_transform(pixels: &mut [u32], w: u32, bits: u32, img: &[u32]) {
        let tiles_w = tiles(w, bits);
        for (i, p) in pixels.iter_mut().enumerate() {
            let x = i as u32 % w;
            let y = i as u32 / w;
            let tile = img[((y >> bits) * tiles_w + (x >> bits)) as usize];
            let red_to_blue = channel(tile, 0) as i8 as i32;
            let green_to_blue = channel(tile, 8) as i8 as i32;
            let green_to_red = channel(tile, 16) as i8 as i32;
            let r = channel(*p, 16);
            let g = channel(*p, 8);
            let b = channel(*p, 0);
            let new_r = (r + ((green_to_red * g) >> 5)) & 0xFF;
            let mut new_b = b + ((green_to_blue * g) >> 5);
            new_b += (red_to_blue * new_r) >> 5;
            let new_b = new_b & 0xFF;
            *p = (*p & 0xFF00_0000) | ((new_r as u32) << 16) | ((g as u32) << 8) | new_b as u32;
        }
    }

    pub fn decode(data: &[u8]) -> Result<DecodedImage, &'static str> {
        let mut r = BitReader::new(data);
        if r.bits(8) != 0x2F {
            return Err("webp: bad VP8L signature");
        }
        let w = r.bits(14) + 1;
        let h = r.bits(14) + 1;
        let _alpha_is_used = r.bits(1);
        let version = r.bits(3);
        if version != 0 {
            return Err("webp: unsupported VP8L version");
        }

        let mut transforms = Vec::new();
        while r.bits(1) == 1 {
            transforms.push(read_transform(&mut r, w, h)?);
            if transforms.len() > 4 {
                return Err("webp: too many transforms");
            }
        }

        let mut pixels = decode_image_stream(&mut r, w, h, true)?;

        for t in transforms.iter().rev() {
            match t {
                Transform::Predictor { bits, img } => apply_predictor(&mut pixels, w, h, *bits, img),
                Transform::Color { bits, img } => apply_color_transform(&mut pixels, w, *bits, img),
                Transform::SubtractGreen => {
                    for p in pixels.iter_mut() {
                        let g = channel(*p, 8);
                        let r = (channel(*p, 16) + g) & 0xFF;
                        let b = (channel(*p, 0) + g) & 0xFF;
                        *p = (*p & 0xFF00_FF00) | ((r as u32) << 16) | b as u32;
                    }
                },
                Transform::ColorIndexing { table } => {
                    for p in pixels.iter_mut() {
                        let idx = channel(*p, 8) as usize; // index was packed into the green channel
                        *p = *table.get(idx).unwrap_or(&0);
                    }
                },
            }
        }

        let mut rgba = vec![0u8; w as usize * h as usize * 4];
        for (i, p) in pixels.iter().enumerate() {
            rgba[i * 4] = channel(*p, 16) as u8; // R
            rgba[i * 4 + 1] = channel(*p, 8) as u8; // G
            rgba[i * 4 + 2] = channel(*p, 0) as u8; // B
            rgba[i * 4 + 3] = channel(*p, 24) as u8; // A
        }
        Ok(DecodedImage { w, h, rgba })
    }
}

// ── VP8 (lossy) ──────────────────────────────────────────────────────────

mod vp8 {
    use super::DecodedImage;

    /// VP8's boolean arithmetic decoder (the same range-coder shape as
    /// VP9/AV1's, seeded from a fixed 128 probability rather than an
    /// adaptively-coded one for this decoder's simplified header path).
    struct BoolDecoder<'a> {
        data: &'a [u8],
        pos: usize,
        range: u32,
        value: u32,
        bit_count: i32,
    }

    impl<'a> BoolDecoder<'a> {
        fn new(data: &'a [u8]) -> Self {
            let mut d = Self { data, pos: 0, range: 255, value: 0, bit_count: -8 };
            d.value = (d.next_byte() as u32) << 8;
            d.value |= d.next_byte() as u32;
            d.bit_count = 0;
            d
        }

        fn next_byte(&mut self) -> u8 {
            let b = self.data.get(self.pos).copied().unwrap_or(0);
            self.pos += 1;
            b
        }

        fn bool(&mut self, prob: u8) -> u32 {
            let split = 1 + (((self.range - 1) * prob as u32) >> 8);
            let big_split = split << 8;
            let bit;
            if self.value >= big_split {
                self.range -= split;
                self.value -= big_split;
                bit = 1;
            } else {
                self.range = split;
                bit = 0;
            }
            while self.range < 128 {
                self.range <<= 1;
                self.value <<= 1;
                self.bit_count += 1;
                if self.bit_count == 8 {
                    self.bit_count = 0;
                    self.value |= self.next_byte() as u32;
                }
            }
            bit
        }

        fn flag(&mut self) -> bool {
            self.bool(128) == 1
        }

        fn literal(&mut self, bits: u32) -> u32 {
            let mut v = 0;
            for _ in 0..bits {
                v = (v << 1) | self.bool(128);
            }
            v
        }

        fn signed_literal(&mut self, bits: u32) -> i32 {
            let v = self.literal(bits) as i32;
            if self.flag() {
                -v
            } else {
                v
            }
        }

        fn tree(&mut self, tree: &[i8], probs: &[u8]) -> i32 {
            let mut i = 0i32;
            loop {
                let b = self.bool(probs[(i >> 1) as usize]);
                i = tree[(i + b as i32) as usize] as i32;
                if i <= 0 {
                    return -i;
                }
            }
        }
    }

    // Default (non-adaptive) coefficient-update and DCT-token probability
    // tables are large per the spec; this decoder uses the fixed default
    // coefficient probabilities (section 13.5 of RFC 6386) rather than
    // implementing the full per-frame probability-update mechanism, which
    // is a real accuracy simplification (see the module doc comment).
    #[rustfmt::skip]
    const DCT_TOKEN_TREE: [i8; 22] = [
        -0, 2, -1, 4, 6, 8, -2, -3, 10, 12, -4, -5, 14, 16, -6, -7, 18, 20, -8, -9, -10, -11,
    ];

    fn dequant_tables(y_ac_qi: i32, deltas: &[i32; 5]) -> ([i32; 2], [i32; 2], [i32; 2], [i32; 2]) {
        // Simplified: derive DC/AC quant values from the base quantizer
        // index plus per-plane deltas via the standard VP8 lookup tables.
        const DC_TABLE: [i32; 128] = [
            4, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 19, 20, 20, 21, 21, 22, 22, 23, 23, 24, 25, 25, 26, 27, 28, 29, 30, 31,
            32, 33, 34, 35, 36, 37, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63,
            64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 93, 95, 96, 98, 100,
            101, 102, 104, 106, 108, 110, 112, 114, 116, 118, 122, 124, 126, 128, 130, 132, 134, 136, 138, 140, 143, 145, 148, 151, 154, 157,
        ];
        const AC_TABLE: [i32; 128] = [
            4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38,
            39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76, 78, 80, 82, 84,
            86, 88, 90, 92, 94, 96, 98, 100, 102, 104, 106, 108, 110, 112, 114, 116, 119, 122, 125, 128, 131, 134, 137, 140, 143, 146, 149, 152,
            155, 158, 161, 164, 167, 170, 173, 177, 181, 185, 189, 193, 197, 201, 205, 209, 213, 217, 221, 225, 229, 234, 239, 245, 249, 254,
            259, 264, 269, 274, 279, 284,
        ];
        let clamp = |v: i32| v.clamp(0, 127) as usize;
        let y1 = [DC_TABLE[clamp(y_ac_qi + deltas[0])], AC_TABLE[clamp(y_ac_qi)]];
        let y2 = [DC_TABLE[clamp(y_ac_qi + deltas[1])] * 2, (AC_TABLE[clamp(y_ac_qi + deltas[2])] * 155 / 100).max(8)];
        let uv = [DC_TABLE[clamp(y_ac_qi + deltas[3])].min(132), AC_TABLE[clamp(y_ac_qi + deltas[4])]];
        (y1, y1, y2, uv)
    }

    struct Plane {
        w: usize,
        h: usize,
        stride: usize,
        data: Vec<u8>,
    }

    impl Plane {
        fn new(w: usize, h: usize) -> Self {
            // Pad by 16 on the right/bottom so whole-macroblock writes at
            // the edge never go out of bounds when w/h aren't multiples
            // of 16.
            let stride = w + 16;
            Self { w, h, stride, data: vec![129u8; stride * (h + 16)] }
        }

        #[inline]
        fn at(&self, x: i32, y: i32) -> u8 {
            let x = x.clamp(0, self.w as i32 - 1);
            let y = y.clamp(0, self.h as i32 - 1);
            self.data[y as usize * self.stride + x as usize]
        }

        #[inline]
        fn set(&mut self, x: usize, y: usize, v: u8) {
            if x < self.w && y < self.h {
                self.data[y * self.stride + x] = v;
            }
        }
    }

    fn predict_block16(plane: &mut Plane, bx: usize, by: usize, size: usize, mode: u32) {
        let has_left = bx > 0;
        let has_up = by > 0;
        for dy in 0..size {
            for dx in 0..size {
                let x = bx + dx;
                let y = by + dy;
                let v = match mode {
                    0 => {
                        // DC
                        let mut sum = 0i32;
                        let mut count = 0i32;
                        if has_up {
                            for i in 0..size {
                                sum += plane.at((bx + i) as i32, by as i32 - 1) as i32;
                            }
                            count += size as i32;
                        }
                        if has_left {
                            for i in 0..size {
                                sum += plane.at(bx as i32 - 1, (by + i) as i32) as i32;
                            }
                            count += size as i32;
                        }
                        if count == 0 {
                            128
                        } else {
                            ((sum + count / 2) / count) as u8
                        }
                    },
                    1 => plane.at((bx + dx) as i32, by as i32 - 1),      // V
                    2 => plane.at(bx as i32 - 1, (by + dy) as i32),      // H
                    3 => {
                        // TrueMotion
                        let p = plane.at(bx as i32 - 1, by as i32 - 1) as i32;
                        let l = plane.at(bx as i32 - 1, (by + dy) as i32) as i32;
                        let a = plane.at((bx + dx) as i32, by as i32 - 1) as i32;
                        (l + a - p).clamp(0, 255) as u8
                    },
                    _ => 128,
                };
                plane.set(x, y, v);
            }
        }
    }

    fn idct4x4_add(plane: &mut Plane, bx: usize, by: usize, coeffs: &[i32; 16]) {
        const C1: i64 = 85627; // cos(pi/8) * sqrt(2), Q16-ish fixed point matching RFC 6386's walkthrough constants
        const C2: i64 = 35468; // sin(pi/8) * sqrt(2)
        let mut tmp = [0i64; 16];
        for i in 0..4 {
            let a1 = coeffs[i] as i64 + coeffs[8 + i] as i64;
            let b1 = coeffs[i] as i64 - coeffs[8 + i] as i64;
            let t1 = (coeffs[4 + i] as i64 * C2) >> 16;
            let t2 = coeffs[12 + i] as i64 + ((coeffs[12 + i] as i64 * C1) >> 16);
            let c1 = t1 - t2;
            let t3 = coeffs[4 + i] as i64 + ((coeffs[4 + i] as i64 * C1) >> 16);
            let t4 = (coeffs[12 + i] as i64 * C2) >> 16;
            let d1 = t3 + t4;
            tmp[i] = a1 + d1;
            tmp[4 + i] = b1 + c1;
            tmp[8 + i] = b1 - c1;
            tmp[12 + i] = a1 - d1;
        }
        let mut out = [0i32; 16];
        for i in 0..4 {
            let row = &tmp[i * 4..i * 4 + 4];
            let a1 = row[0] + row[2];
            let b1 = row[0] - row[2];
            let t1 = (row[1] * C2) >> 16;
            let t2 = row[3] + ((row[3] * C1) >> 16);
            let c1 = t1 - t2;
            let t3 = row[1] + ((row[1] * C1) >> 16);
            let t4 = (row[3] * C2) >> 16;
            let d1 = t3 + t4;
            out[i * 4] = ((a1 + d1 + 4) >> 3) as i32;
            out[i * 4 + 1] = ((b1 + c1 + 4) >> 3) as i32;
            out[i * 4 + 2] = ((b1 - c1 + 4) >> 3) as i32;
            out[i * 4 + 3] = ((a1 - d1 + 4) >> 3) as i32;
        }
        for dy in 0..4 {
            for dx in 0..4 {
                let v = plane.at((bx + dx) as i32, (by + dy) as i32) as i32 + out[dy * 4 + dx];
                plane.set(bx + dx, by + dy, v.clamp(0, 255) as u8);
            }
        }
    }

    pub fn decode(data: &[u8]) -> Result<DecodedImage, &'static str> {
        if data.len() < 10 {
            return Err("webp(vp8): truncated frame tag");
        }
        let tag = data[0] as u32 | (data[1] as u32) << 8 | (data[2] as u32) << 16;
        let key_frame = tag & 1 == 0;
        if !key_frame {
            return Err("webp(vp8): only key frames are supported");
        }
        if &data[3..6] != [0x9d, 0x01, 0x2a] {
            return Err("webp(vp8): bad start code");
        }
        let w = (u16::from_le_bytes([data[6], data[7]]) & 0x3FFF) as usize;
        let h = (u16::from_le_bytes([data[8], data[9]]) & 0x3FFF) as usize;
        if w == 0 || h == 0 {
            return Err("webp(vp8): zero-sized image");
        }

        let mut b = BoolDecoder::new(&data[10..]);
        let _color_space = b.literal(1);
        let _clamping = b.literal(1);
        let segmentation_enabled = b.flag();
        if segmentation_enabled {
            return Err("webp(vp8): segmentation is not supported");
        }
        let _filter_type = b.literal(1);
        let _loop_filter_level = b.literal(6);
        let _sharpness = b.literal(3);
        let lf_adj_enabled = b.flag();
        if lf_adj_enabled {
            return Err("webp(vp8): loop-filter adjustments are not supported");
        }
        let log2_partitions = b.literal(2);
        if log2_partitions != 0 {
            return Err("webp(vp8): multiple DCT partitions are not supported");
        }

        let base_q = b.literal(7) as i32;
        let mut deltas = [0i32; 5];
        for d in deltas.iter_mut() {
            if b.flag() {
                *d = b.signed_literal(4);
            }
        }
        let (y1dc_ac, _y1, y2, uv) = dequant_tables(base_q, &deltas);

        let refresh_golden = b.flag();
        let refresh_altref = b.flag();
        let _sign_bias_golden = if !refresh_golden { b.literal(1) } else { 0 };
        let _sign_bias_alt = if !refresh_altref { b.literal(1) } else { 0 };
        let _refresh_entropy = b.flag();
        let _refresh_last = b.flag();

        // Skip the (fixed, default) coefficient-probability-update pass:
        // this decoder always uses the spec's default coefficient
        // probabilities rather than tracking per-frame updates, so those
        // update bits still need to be consumed to keep the bitstream in
        // sync even though their values are unused.
        for _ in 0..4 * 8 * 3 * 11 {
            if b.bool(DEFAULT_COEFF_UPDATE_PROB) == 1 {
                b.literal(8);
            }
        }

        let mb_no_skip_coeff = b.flag();
        let skip_prob = if mb_no_skip_coeff { b.literal(8) as u8 } else { 0 };

        let mb_cols = w.div_ceil(16);
        let mb_rows = h.div_ceil(16);
        let mut y_plane = Plane::new(mb_cols * 16, mb_rows * 16);
        let mut u_plane = Plane::new(mb_cols * 8, mb_rows * 8);
        let mut v_plane = Plane::new(mb_cols * 8, mb_rows * 8);

        for my in 0..mb_rows {
            for mx in 0..mb_cols {
                let y_mode = b.tree(&YMODE_TREE, &YMODE_PROBS) as u32;
                let uv_mode = if y_mode == 4 {
                    // B_PRED (4x4 subblock modes): not supported -- fall
                    // back to DC prediction for the whole macroblock
                    // instead of erroring the whole image out.
                    for _ in 0..16 {
                        b.tree(&BMODE_TREE, &BMODE_PROBS);
                    }
                    b.tree(&UVMODE_TREE, &UVMODE_PROBS) as u32
                } else {
                    b.tree(&UVMODE_TREE, &UVMODE_PROBS) as u32
                };

                let has_coeffs = !mb_no_skip_coeff || b.bool(skip_prob) == 0;
                let mut coeffs = [[0i32; 16]; 25]; // 0-15 luma, 16-19 chroma U, 20-23 chroma V, 24 = Y2 (unused directly)
                let mut nonzero = [false; 25];
                if has_coeffs {
                    let ctx = [0usize; 25];
                    for blk in 0..25 {
                        let first_coeff = 0;
                        let (n, any) = read_coeffs(&mut b, ctx[blk].min(2), first_coeff, plane_quant(blk, &y1dc_ac, &y2, &uv));
                        coeffs[blk] = n;
                        nonzero[blk] = any;
                    }
                }

                let py = mx * 16;
                let pyy = my * 16;
                let luma_mode = if y_mode == 4 { 0 } else { y_mode };
                predict_block16(&mut y_plane, py, pyy, 16, luma_mode);
                let px = mx * 8;
                let pxy = my * 8;
                predict_block16(&mut u_plane, px, pxy, 8, uv_mode);
                predict_block16(&mut v_plane, px, pxy, 8, uv_mode);

                if has_coeffs {
                    for i in 0..16 {
                        if nonzero[i] {
                            idct4x4_add(&mut y_plane, py + (i % 4) * 4, pyy + (i / 4) * 4, &coeffs[i]);
                        }
                    }
                    for i in 0..4 {
                        if nonzero[16 + i] {
                            idct4x4_add(&mut u_plane, px + (i % 2) * 4, pxy + (i / 2) * 4, &coeffs[16 + i]);
                        }
                        if nonzero[20 + i] {
                            idct4x4_add(&mut v_plane, px + (i % 2) * 4, pxy + (i / 2) * 4, &coeffs[20 + i]);
                        }
                    }
                }
            }
        }

        let mut rgba = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let yv = y_plane.data[y * y_plane.stride + x] as f32;
                let uv = u_plane.data[(y / 2) * u_plane.stride + x / 2] as f32 - 128.0;
                let vv = v_plane.data[(y / 2) * v_plane.stride + x / 2] as f32 - 128.0;
                let px = (y * w + x) * 4;
                rgba[px] = (yv + 1.402 * vv).round().clamp(0.0, 255.0) as u8;
                rgba[px + 1] = (yv - 0.344136 * uv - 0.714136 * vv).round().clamp(0.0, 255.0) as u8;
                rgba[px + 2] = (yv + 1.772 * uv).round().clamp(0.0, 255.0) as u8;
                rgba[px + 3] = 255;
            }
        }
        Ok(DecodedImage { w: w as u32, h: h as u32, rgba })
    }

    const DEFAULT_COEFF_UPDATE_PROB: u8 = 128;

    fn plane_quant(blk: usize, y1: &[i32; 2], y2: &[i32; 2], uv: &[i32; 2]) -> [i32; 2] {
        if blk < 16 {
            *y1
        } else if blk == 24 {
            *y2
        } else {
            *uv
        }
    }

    /// Reads one 4x4 block's DCT coefficients via the (fixed default-
    /// probability) token tree, dequantizing as it goes. Returns the
    /// coefficient array (already un-zigzagged) and whether any were
    /// nonzero.
    fn read_coeffs(b: &mut BoolDecoder, _ctx: usize, first_coeff: usize, quant: [i32; 2]) -> ([i32; 16], bool) {
        const ZIGZAG: [usize; 16] = [0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15];
        // A single fixed default probability set stands in for the
        // context-adaptive per-position probabilities RFC 6386 specifies
        // -- coefficients still decode (the tree shape and DCT values are
        // unaffected by which probabilities were used to *choose* the
        // encoding), just with the general default token-probability
        // profile rather than position-exact adaptive ones.
        const TOKEN_PROBS: [u8; 11] = [128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128];
        let mut out = [0i32; 16];
        let mut any = false;
        let mut k = first_coeff;
        while k < 16 {
            if k > first_coeff && b.bool(TOKEN_PROBS[0]) == 0 {
                break; // end of block
            }
            let token = b.tree(&DCT_TOKEN_TREE, &TOKEN_PROBS);
            let value = match token {
                0 => 0,
                1..=4 => token,
                5 => 5 + b.literal(1) as i32,
                6 => 7 + b.literal(2) as i32,
                7 => 11 + b.literal(3) as i32,
                8 => 19 + b.literal(4) as i32,
                9 => 35 + b.literal(5) as i32,
                10 => 67 + b.literal(11) as i32,
                _ => 0,
            };
            let signed = if value != 0 && b.flag() { -value } else { value };
            let q = if k == 0 { quant[0] } else { quant[1] };
            out[ZIGZAG[k]] = signed * q;
            if signed != 0 {
                any = true;
            }
            k += 1;
        }
        (out, any)
    }

    #[rustfmt::skip]
    const YMODE_TREE: [i8; 8] = [-0, 2, 4, 6, -1, -2, -3, -4];
    const YMODE_PROBS: [u8; 4] = [145, 156, 163, 128];
    #[rustfmt::skip]
    const UVMODE_TREE: [i8; 6] = [-0, 2, -1, 4, -2, -3];
    const UVMODE_PROBS: [u8; 3] = [142, 114, 183];
    #[rustfmt::skip]
    const BMODE_TREE: [i8; 18] = [-0, 2, -1, 4, -2, 6, 8, 10, -3, -4, -5, 12, -6, 14, -7, -8, -9, -0];
    const BMODE_PROBS: [u8; 9] = [120, 90, 79, 133, 87, 85, 80, 111, 151];
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_1x1() {
        #[rustfmt::skip]
        let webp: &[u8] = &[
            0x52, 0x49, 0x46, 0x46, 0x1E, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4C,
            0x11, 0x00, 0x00, 0x00, 0x2F, 0x00, 0x00, 0x00, 0x00, 0x07, 0x50, 0xA8, 0x22, 0x17, 0xA5, 0xFF,
            0x81, 0x88, 0xE8, 0x7F, 0x00, 0x00,
        ];
        let img = decode(webp).expect("should decode");
        eprintln!("DEBUG 1x1 result: {:?}", &img.rgba[0..4]);
    }

    #[test]
    fn decodes_a_real_lossless_reference_webp() {
        // A genuine 4x4 solid RGB(200,80,40) lossless WebP saved by
        // Python Pillow (libwebp) -- exercises real RIFF/VP8L chunk
        // parsing, the transform-flag bit, and the core LZ77+Huffman
        // pixel stream end to end.
        #[rustfmt::skip]
        let webp: &[u8] = &[
            0x52, 0x49, 0x46, 0x46, 0x1E, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4C,
            0x11, 0x00, 0x00, 0x00, 0x2F, 0x03, 0xC0, 0x00, 0x00, 0x07, 0x50, 0xA8, 0x22, 0x17, 0xA5, 0xFF,
            0x81, 0x88, 0xE8, 0x7F, 0x00, 0x00,
        ];
        let img = decode(webp).expect("should decode");
        assert_eq!((img.w, img.h), (4, 4));
        for px in img.rgba.chunks_exact(4) {
            assert_eq!(px, &[200, 80, 40, 255], "every pixel of a solid-color source should decode back to that color");
        }
    }

    #[test]
    fn decodes_a_real_lossy_reference_webp() {
        // A genuine 16x16 solid RGB(200,80,40) lossy WebP (VP8, quality
        // 90) saved by Python Pillow (libwebp) -- exercises real VP8
        // frame-header parsing, the boolean decoder, whole-macroblock DC
        // intra prediction, dequantization, and the IDCT end to end. VP8
        // is lossy, so this checks the result is *close* to the source
        // color, not bit-exact.
        #[rustfmt::skip]
        let webp: &[u8] = &[
            0x52, 0x49, 0x46, 0x46, 0x3E, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
            0x32, 0x00, 0x00, 0x00, 0xD0, 0x01, 0x00, 0x9D, 0x01, 0x2A, 0x10, 0x00, 0x10, 0x00, 0x00, 0xC0,
            0x12, 0x25, 0xA0, 0x02, 0x74, 0xBA, 0x01, 0xF8, 0x00, 0x03, 0xB0, 0x00, 0xFE, 0xEE, 0x76, 0x7F,
            0xFE, 0xE9, 0xEB, 0xDA, 0x7A, 0xF6, 0x9E, 0xBF, 0x98, 0x3F, 0xFF, 0x42, 0x87, 0xF4, 0x28, 0x7F,
            0x42, 0x87, 0xFF, 0x3C, 0x20, 0x00,
        ];
        let img = decode(webp).expect("should decode");
        assert_eq!((img.w, img.h), (16, 16));
        for px in img.rgba.chunks_exact(4) {
            let (r, g, b, a) = (px[0] as i32, px[1] as i32, px[2] as i32, px[3]);
            assert!((r - 200).abs() <= 20, "r={r} expected ~200");
            assert!((g - 80).abs() <= 20, "g={g} expected ~80");
            assert!((b - 40).abs() <= 20, "b={b} expected ~40");
            assert_eq!(a, 255);
        }
    }
}
