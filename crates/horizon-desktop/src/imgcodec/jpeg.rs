//! A from-scratch baseline (sequential DCT) JPEG decoder: marker parsing,
//! Huffman entropy decoding with byte-stuffing/restart-marker handling,
//! dequantization, a separable inverse DCT, chroma upsampling, and YCbCr
//! -> RGB conversion.
//!
//! Explicitly out of scope: progressive JPEG (spectral selection/
//! successive approximation scans) and arithmetic coding -- both rare for
//! a straightforward exported product photo, and each roughly its own
//! decoder's worth of additional complexity on top of what's here.

use super::DecodedImage;

const ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50,
    43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

#[derive(Clone, Copy)]
struct Component {
    id: u8,
    h: u8,
    v: u8,
    quant_table: u8,
    dc_table: u8,
    ac_table: u8,
    // Filled in once the frame's max sampling factors are known.
    blocks_per_line: usize,
    blocks_per_col: usize,
}

struct HuffTable {
    /// (code_length, code) -> symbol, built once per table and looked up
    /// bit-by-bit -- JPEG's Huffman alphabets are tiny (<= 256 symbols),
    /// so a direct per-bit walk is simple and fast enough.
    max_code: [i32; 17],
    val_ptr: [i32; 17],
    min_code: [i32; 17],
    values: Vec<u8>,
}

fn build_huff_table(bits: &[u8; 16], values: &[u8]) -> HuffTable {
    let mut huffsize = Vec::new();
    for (len, &count) in bits.iter().enumerate() {
        for _ in 0..count {
            huffsize.push((len + 1) as u8);
        }
    }
    let mut huffcode = vec![0u32; huffsize.len()];
    let mut code = 0u32;
    let mut si = huffsize.first().copied().unwrap_or(0);
    let mut k = 0usize;
    while k < huffsize.len() {
        while k < huffsize.len() && huffsize[k] == si {
            huffcode[k] = code;
            code += 1;
            k += 1;
        }
        code <<= 1;
        si += 1;
    }

    let mut min_code = [0i32; 17];
    let mut max_code = [-1i32; 17];
    let mut val_ptr = [0i32; 17];
    let mut p = 0usize;
    for l in 1..=16usize {
        if bits[l - 1] == 0 {
            max_code[l] = -1;
        } else {
            val_ptr[l] = p as i32;
            min_code[l] = huffcode[p] as i32;
            p += bits[l - 1] as usize;
            max_code[l] = huffcode[p - 1] as i32;
        }
    }
    HuffTable { max_code, val_ptr, min_code, values: values.to_vec() }
}

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    bitbuf: u32,
    bitcount: u32,
    hit_marker: bool,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0, bitbuf: 0, bitcount: 0, hit_marker: false }
    }

    fn fill(&mut self) {
        while self.bitcount <= 24 {
            if self.hit_marker || self.pos >= self.data.len() {
                self.bitbuf |= 0xFF << (24 - self.bitcount);
                self.bitcount += 8;
                continue;
            }
            let mut b = self.data[self.pos];
            self.pos += 1;
            if b == 0xFF {
                // Byte-stuffing: 0xFF 0x00 is a literal 0xFF in the entropy
                // stream; any other 0xFF-prefixed byte is a real marker
                // (restart or end-of-scan), so entropy data stops here.
                if self.pos < self.data.len() && self.data[self.pos] == 0x00 {
                    self.pos += 1;
                } else {
                    self.hit_marker = true;
                    b = 0xFF;
                    self.pos -= 1;
                }
            }
            self.bitbuf |= (b as u32) << (24 - self.bitcount);
            self.bitcount += 8;
        }
    }

    fn get_bit(&mut self) -> u32 {
        self.fill();
        let bit = self.bitbuf >> 31;
        self.bitbuf <<= 1;
        self.bitcount -= 1;
        bit
    }

    fn get_bits(&mut self, n: u32) -> i32 {
        let mut v = 0u32;
        for _ in 0..n {
            v = (v << 1) | self.get_bit();
        }
        v as i32
    }

    fn decode_huff(&mut self, table: &HuffTable) -> Result<u8, &'static str> {
        let mut code = self.get_bit() as i32;
        for l in 1..=16usize {
            if l > 1 {
                code = (code << 1) | self.get_bit() as i32;
            }
            if table.max_code[l] != -1 && code <= table.max_code[l] {
                let idx = (table.val_ptr[l] + (code - table.min_code[l])) as usize;
                return table.values.get(idx).copied().ok_or("jpeg: huffman value index out of range");
            }
        }
        Err("jpeg: bad huffman code")
    }

    /// Realign to the next byte and skip a restart marker (FFD0-FFD7) if
    /// one is sitting right here, resetting entropy-decoder state for the
    /// caller (DC predictors) the way DRI-enabled streams require.
    fn restart(&mut self) {
        self.bitbuf = 0;
        self.bitcount = 0;
        self.hit_marker = false;
        // Skip forward to find the marker (fill() may have already
        // consumed up to the 0xFF of it into a synthetic pad).
        while self.pos + 1 < self.data.len() {
            if self.data[self.pos] == 0xFF && (0xD0..=0xD7).contains(&self.data[self.pos + 1]) {
                self.pos += 2;
                return;
            }
            self.pos += 1;
        }
    }
}

fn extend(v: i32, t: u32) -> i32 {
    if t == 0 {
        return 0;
    }
    let vt = 1 << (t - 1);
    if v < vt {
        v - (1 << t) + 1
    } else {
        v
    }
}

fn decode_block(
    r: &mut BitReader,
    dc_table: &HuffTable,
    ac_table: &HuffTable,
    quant: &[u16; 64],
    dc_pred: &mut i32,
) -> Result<[i32; 64], &'static str> {
    let mut coeffs = [0i32; 64];
    let t = r.decode_huff(dc_table)?;
    let diff = if t == 0 { 0 } else { extend(r.get_bits(t as u32), t as u32) };
    *dc_pred += diff;
    coeffs[0] = *dc_pred * quant[0] as i32;

    let mut k = 1usize;
    while k < 64 {
        let rs = r.decode_huff(ac_table)?;
        let run = rs >> 4;
        let size = rs & 0x0F;
        if size == 0 {
            if run == 15 {
                k += 16; // ZRL: 16 zero coefficients
                continue;
            }
            break; // EOB
        }
        k += run as usize;
        if k >= 64 {
            break;
        }
        let value = extend(r.get_bits(size as u32), size as u32);
        coeffs[ZIGZAG[k]] = value * quant[k] as i32;
        k += 1;
    }
    Ok(coeffs)
}

/// Separable float IDCT -- simplest possible correct implementation.
/// Speed doesn't matter for product-photo-sized thumbnails; correctness
/// does, so this favors a textbook formula over any fixed-point tricks.
fn idct_8x8(coeffs: &[i32; 64]) -> [u8; 64] {
    let mut tmp = [0.0f32; 64];
    let mut out = [0.0f32; 64];
    const C: fn(u32) -> f32 = |u| if u == 0 { core::f32::consts::FRAC_1_SQRT_2 } else { 1.0 };

    // Rows first.
    for y in 0..8 {
        for x in 0..8 {
            let mut sum = 0.0f32;
            for u in 0..8u32 {
                let coeff = coeffs[y * 8 + u as usize] as f32;
                if coeff == 0.0 {
                    continue;
                }
                sum += C(u) * coeff * ((core::f32::consts::PI / 8.0) * (x as f32 + 0.5) * u as f32).cos();
            }
            tmp[y * 8 + x] = sum * 0.5;
        }
    }
    // Then columns.
    for x in 0..8 {
        for y in 0..8 {
            let mut sum = 0.0f32;
            for v in 0..8u32 {
                let coeff = tmp[v as usize * 8 + x];
                if coeff == 0.0 {
                    continue;
                }
                sum += C(v) * coeff * ((core::f32::consts::PI / 8.0) * (y as f32 + 0.5) * v as f32).cos();
            }
            out[y * 8 + x] = sum * 0.5;
        }
    }

    let mut px = [0u8; 64];
    for i in 0..64 {
        px[i] = (out[i] + 128.0).round().clamp(0.0, 255.0) as u8;
    }
    px
}

pub fn decode(bytes: &[u8]) -> Result<DecodedImage, &'static str> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err("jpeg: bad SOI marker");
    }
    let mut pos = 2usize;
    let mut quant_tables: [[u16; 64]; 4] = [[0; 64]; 4];
    let mut dc_tables: Vec<Option<HuffTable>> = (0..4).map(|_| None).collect();
    let mut ac_tables: Vec<Option<HuffTable>> = (0..4).map(|_| None).collect();
    let mut components: Vec<Component> = Vec::new();
    let mut width = 0u32;
    let mut height = 0u32;
    let mut restart_interval = 0usize;
    let mut max_h = 1u8;
    let mut max_v = 1u8;

    loop {
        if pos + 2 > bytes.len() {
            return Err("jpeg: truncated before EOI");
        }
        if bytes[pos] != 0xFF {
            return Err("jpeg: expected marker");
        }
        let marker = bytes[pos + 1];
        pos += 2;
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue; // markers with no payload
        }
        if marker == 0xD9 {
            break; // EOI
        }
        if pos + 2 > bytes.len() {
            return Err("jpeg: truncated segment length");
        }
        let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err("jpeg: bad segment length");
        }
        let seg = &bytes[pos + 2..pos + seg_len];

        match marker {
            0xDB => parse_dqt(seg, &mut quant_tables)?,
            0xC4 => parse_dht(seg, &mut dc_tables, &mut ac_tables)?,
            0xC0 | 0xC1 => {
                // SOF0/SOF1: baseline / extended-sequential, both plain
                // Huffman-coded DCT -- decoded identically here.
                if seg.len() < 6 {
                    return Err("jpeg: truncated SOF");
                }
                height = u16::from_be_bytes([seg[1], seg[2]]) as u32;
                width = u16::from_be_bytes([seg[3], seg[4]]) as u32;
                let nf = seg[5] as usize;
                if seg.len() < 6 + nf * 3 {
                    return Err("jpeg: truncated SOF components");
                }
                components.clear();
                for i in 0..nf {
                    let base = 6 + i * 3;
                    let id = seg[base];
                    let h = seg[base + 1] >> 4;
                    let v = seg[base + 1] & 0x0F;
                    let quant_table = seg[base + 2];
                    max_h = max_h.max(h);
                    max_v = max_v.max(v);
                    components.push(Component { id, h, v, quant_table, dc_table: 0, ac_table: 0, blocks_per_line: 0, blocks_per_col: 0 });
                }
            },
            0xC2 => return Err("jpeg: progressive JPEG is not supported"),
            0xDD => {
                if seg.len() < 2 {
                    return Err("jpeg: truncated DRI");
                }
                restart_interval = u16::from_be_bytes([seg[0], seg[1]]) as usize;
            },
            0xDA => {
                if width == 0 || height == 0 || components.is_empty() {
                    return Err("jpeg: SOS before SOF");
                }
                let ns = seg[0] as usize;
                for i in 0..ns {
                    let cs = seg[1 + i * 2];
                    let td_ta = seg[2 + i * 2];
                    if let Some(c) = components.iter_mut().find(|c| c.id == cs) {
                        c.dc_table = td_ta >> 4;
                        c.ac_table = td_ta & 0x0F;
                    }
                }
                let scan_start = pos + seg_len;
                return decode_scan(
                    bytes,
                    scan_start,
                    width,
                    height,
                    max_h,
                    max_v,
                    &mut components,
                    &quant_tables,
                    &dc_tables,
                    &ac_tables,
                    restart_interval,
                );
            },
            _ => {}, // APPn, COM, etc. -- no decode-relevant content
        }
        pos += seg_len;
    }
    Err("jpeg: no scan found")
}

fn parse_dqt(seg: &[u8], tables: &mut [[u16; 64]; 4]) -> Result<(), &'static str> {
    let mut i = 0usize;
    while i < seg.len() {
        let pq_tq = seg[i];
        let precision = pq_tq >> 4;
        let id = (pq_tq & 0x0F) as usize;
        i += 1;
        if id >= 4 {
            return Err("jpeg: bad quant table id");
        }
        for k in 0..64 {
            let v = if precision == 0 {
                let v = *seg.get(i).ok_or("jpeg: truncated DQT")?;
                i += 1;
                v as u16
            } else {
                let v = u16::from_be_bytes([*seg.get(i).ok_or("jpeg: truncated DQT")?, *seg.get(i + 1).ok_or("jpeg: truncated DQT")?]);
                i += 2;
                v
            };
            tables[id][ZIGZAG[k]] = v;
        }
    }
    Ok(())
}

fn parse_dht(seg: &[u8], dc: &mut [Option<HuffTable>], ac: &mut [Option<HuffTable>]) -> Result<(), &'static str> {
    let mut i = 0usize;
    while i < seg.len() {
        let tc_th = *seg.get(i).ok_or("jpeg: truncated DHT")?;
        let class = tc_th >> 4;
        let id = (tc_th & 0x0F) as usize;
        i += 1;
        if id >= 4 {
            return Err("jpeg: bad huffman table id");
        }
        let mut bits = [0u8; 16];
        bits.copy_from_slice(seg.get(i..i + 16).ok_or("jpeg: truncated DHT bits")?);
        i += 16;
        let total: usize = bits.iter().map(|&b| b as usize).sum();
        let values = seg.get(i..i + total).ok_or("jpeg: truncated DHT values")?.to_vec();
        i += total;
        let table = build_huff_table(&bits, &values);
        if class == 0 {
            dc[id] = Some(table);
        } else {
            ac[id] = Some(table);
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn decode_scan(
    bytes: &[u8],
    scan_start: usize,
    width: u32,
    height: u32,
    max_h: u8,
    max_v: u8,
    components: &mut [Component],
    quant_tables: &[[u16; 64]; 4],
    dc_tables: &[Option<HuffTable>],
    ac_tables: &[Option<HuffTable>],
    restart_interval: usize,
) -> Result<DecodedImage, &'static str> {
    let mcu_w = 8 * max_h as usize;
    let mcu_h = 8 * max_v as usize;
    let mcus_x = (width as usize).div_ceil(mcu_w);
    let mcus_y = (height as usize).div_ceil(mcu_h);

    for c in components.iter_mut() {
        c.blocks_per_line = mcus_x * c.h as usize;
        c.blocks_per_col = mcus_y * c.v as usize;
    }
    let mut planes: Vec<Vec<u8>> = components.iter().map(|c| vec![0u8; c.blocks_per_line * 8 * c.blocks_per_col * 8]).collect();

    let mut r = BitReader::new(&bytes[scan_start..]);
    let mut dc_pred = vec![0i32; components.len()];
    let mut mcus_since_restart = 0usize;

    for my in 0..mcus_y {
        for mx in 0..mcus_x {
            if restart_interval > 0 && mcus_since_restart == restart_interval {
                r.restart();
                dc_pred.iter_mut().for_each(|p| *p = 0);
                mcus_since_restart = 0;
            }
            for (ci, c) in components.iter().enumerate() {
                let dc_table = dc_tables[c.dc_table as usize].as_ref().ok_or("jpeg: missing DC table")?;
                let ac_table = ac_tables[c.ac_table as usize].as_ref().ok_or("jpeg: missing AC table")?;
                let quant = &quant_tables[c.quant_table as usize];
                for by in 0..c.v as usize {
                    for bx in 0..c.h as usize {
                        let coeffs = decode_block(&mut r, dc_table, ac_table, quant, &mut dc_pred[ci])?;
                        let pixels = idct_8x8(&coeffs);
                        let plane_w = c.blocks_per_line * 8;
                        let ox = (mx * c.h as usize + bx) * 8;
                        let oy = (my * c.v as usize + by) * 8;
                        for row in 0..8 {
                            let dst = (oy + row) * plane_w + ox;
                            planes[ci][dst..dst + 8].copy_from_slice(&pixels[row * 8..row * 8 + 8]);
                        }
                    }
                }
            }
            mcus_since_restart += 1;
        }
    }

    let mut rgba = vec![0u8; width as usize * height as usize * 4];
    for y in 0..height as usize {
        for x in 0..width as usize {
            let sample = |ci: usize| -> u8 {
                let c = &components[ci];
                let plane_w = c.blocks_per_line * 8;
                let sx = x * c.h as usize / max_h as usize;
                let sy = y * c.v as usize / max_v as usize;
                planes[ci][sy * plane_w + sx]
            };
            let px = (y * width as usize + x) * 4;
            if components.len() == 1 {
                let v = sample(0);
                rgba[px] = v;
                rgba[px + 1] = v;
                rgba[px + 2] = v;
                rgba[px + 3] = 255;
            } else {
                let yv = sample(0) as f32;
                let cb = sample(1) as f32 - 128.0;
                let cr = sample(2) as f32 - 128.0;
                rgba[px] = (yv + 1.402 * cr).round().clamp(0.0, 255.0) as u8;
                rgba[px + 1] = (yv - 0.344136 * cb - 0.714136 * cr).round().clamp(0.0, 255.0) as u8;
                rgba[px + 2] = (yv + 1.772 * cb).round().clamp(0.0, 255.0) as u8;
                rgba[px + 3] = 255;
            }
        }
    }
    Ok(DecodedImage { w: width, h: height, rgba })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_real_reference_jpeg() {
        // A genuine 16x16 solid RGB(200,80,40) JPEG saved by .NET's GDI+
        // encoder at quality 95, 4:2:0 chroma subsampling (SOF0 shows the
        // Y component at h=2,v=2 vs Cb/Cr at h=1,v=1) -- exercises real
        // marker parsing, Huffman entropy decoding with restart-marker-
        // free single-scan data, the IDCT, and chroma upsampling end to
        // end, not just unit pieces.
        #[rustfmt::skip]
        let jpg: &[u8] = &[
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x60,
            0x00, 0x60, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x43, 0x00, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x02,
            0x02, 0x02, 0x02, 0x02, 0x02, 0x02, 0x02, 0x03, 0x05, 0x03, 0x03, 0x03, 0x03, 0x03, 0x06, 0x04,
            0x04, 0x03, 0x05, 0x07, 0x06, 0x07, 0x07, 0x07, 0x06, 0x07, 0x07, 0x08, 0x09, 0x0B, 0x09, 0x08,
            0x08, 0x0A, 0x08, 0x07, 0x07, 0x0A, 0x0D, 0x0A, 0x0A, 0x0B, 0x0C, 0x0C, 0x0C, 0x0C, 0x07, 0x09,
            0x0E, 0x0F, 0x0D, 0x0C, 0x0E, 0x0B, 0x0C, 0x0C, 0x0C, 0xFF, 0xDB, 0x00, 0x43, 0x01, 0x02, 0x02,
            0x02, 0x03, 0x03, 0x03, 0x06, 0x03, 0x03, 0x06, 0x0C, 0x08, 0x07, 0x08, 0x0C, 0x0C, 0x0C, 0x0C,
            0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C,
            0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C,
            0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0xFF, 0xC0,
            0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11,
            0x01, 0xFF, 0xC4, 0x00, 0x1F, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09,
            0x0A, 0x0B, 0xFF, 0xC4, 0x00, 0xB5, 0x10, 0x00, 0x02, 0x01, 0x03, 0x03, 0x02, 0x04, 0x03, 0x05,
            0x05, 0x04, 0x04, 0x00, 0x00, 0x01, 0x7D, 0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21,
            0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xA1, 0x08, 0x23,
            0x42, 0xB1, 0xC1, 0x15, 0x52, 0xD1, 0xF0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0A, 0x16, 0x17,
            0x18, 0x19, 0x1A, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3A,
            0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4A, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5A,
            0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7A,
            0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8A, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
            0x9A, 0xA2, 0xA3, 0xA4, 0xA5, 0xA6, 0xA7, 0xA8, 0xA9, 0xAA, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7,
            0xB8, 0xB9, 0xBA, 0xC2, 0xC3, 0xC4, 0xC5, 0xC6, 0xC7, 0xC8, 0xC9, 0xCA, 0xD2, 0xD3, 0xD4, 0xD5,
            0xD6, 0xD7, 0xD8, 0xD9, 0xDA, 0xE1, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xE8, 0xE9, 0xEA, 0xF1,
            0xF2, 0xF3, 0xF4, 0xF5, 0xF6, 0xF7, 0xF8, 0xF9, 0xFA, 0xFF, 0xC4, 0x00, 0x1F, 0x01, 0x00, 0x03,
            0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
            0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0xFF, 0xC4, 0x00, 0xB5, 0x11, 0x00,
            0x02, 0x01, 0x02, 0x04, 0x04, 0x03, 0x04, 0x07, 0x05, 0x04, 0x04, 0x00, 0x01, 0x02, 0x77, 0x00,
            0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13,
            0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xA1, 0xB1, 0xC1, 0x09, 0x23, 0x33, 0x52, 0xF0, 0x15,
            0x62, 0x72, 0xD1, 0x0A, 0x16, 0x24, 0x34, 0xE1, 0x25, 0xF1, 0x17, 0x18, 0x19, 0x1A, 0x26, 0x27,
            0x28, 0x29, 0x2A, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3A, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
            0x4A, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5A, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
            0x6A, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7A, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88,
            0x89, 0x8A, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9A, 0xA2, 0xA3, 0xA4, 0xA5, 0xA6,
            0xA7, 0xA8, 0xA9, 0xAA, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xB8, 0xB9, 0xBA, 0xC2, 0xC3, 0xC4,
            0xC5, 0xC6, 0xC7, 0xC8, 0xC9, 0xCA, 0xD2, 0xD3, 0xD4, 0xD5, 0xD6, 0xD7, 0xD8, 0xD9, 0xDA, 0xE2,
            0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xE8, 0xE9, 0xEA, 0xF2, 0xF3, 0xF4, 0xF5, 0xF6, 0xF7, 0xF8, 0xF9,
            0xFA, 0xFF, 0xDA, 0x00, 0x0C, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3F, 0x00, 0xF3,
            0xBA, 0x28, 0xA2, 0xBF, 0x97, 0xCF, 0xEF, 0xC3, 0xFF, 0xD9,
        ];
        let img = decode(jpg).expect("should decode");
        assert_eq!((img.w, img.h), (16, 16));
        for px in img.rgba.chunks_exact(4) {
            let (r, g, b, a) = (px[0] as i32, px[1] as i32, px[2] as i32, px[3]);
            assert!((r - 200).abs() <= 6, "r={r} expected ~200");
            assert!((g - 80).abs() <= 6, "g={g} expected ~80");
            assert!((b - 40).abs() <= 6, "b={b} expected ~40");
            assert_eq!(a, 255);
        }
    }
}
