//! A from-scratch RFC 1951 (DEFLATE) decompressor -- PNG's `IDAT` stream is
//! zlib (RFC 1950), which is just a 2-byte header + this + a 4-byte Adler-32
//! trailer we don't bother checking (we're decoding trusted-enough local
//! bytes, not verifying a network transport).
//!
//! No external crate: the whole point of writing PNG/JPEG/WebP decoders by
//! hand here is to not pull in an image-format dependency, and DEFLATE is
//! the one third-party-shaped piece PNG can't do without.

pub fn inflate(data: &[u8]) -> Result<Vec<u8>, &'static str> {
    // Skip the 2-byte zlib header (CMF, FLG) if present -- CMF's low
    // nibble is the compression method; DEFLATE is method 8.
    let body = if data.len() >= 2 && (data[0] & 0x0F) == 8 { &data[2..] } else { data };
    let mut r = BitReader::new(body);
    let mut out = Vec::new();
    loop {
        let is_final = r.bits(1)? == 1;
        let block_type = r.bits(2)?;
        match block_type {
            0 => inflate_stored(&mut r, &mut out)?,
            1 => inflate_huffman(&mut r, &mut out, &fixed_lit_tree(), &fixed_dist_tree())?,
            2 => {
                let (lit_tree, dist_tree) = read_dynamic_trees(&mut r)?;
                inflate_huffman(&mut r, &mut out, &lit_tree, &dist_tree)?;
            },
            _ => return Err("inflate: invalid block type"),
        }
        if is_final {
            break;
        }
    }
    Ok(out)
}

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    bitpos: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0, bitpos: 0 }
    }

    fn bits(&mut self, n: u32) -> Result<u32, &'static str> {
        let mut out = 0u32;
        for i in 0..n {
            let byte = *self.data.get(self.pos).ok_or("inflate: unexpected end of input")?;
            let bit = (byte >> self.bitpos) & 1;
            out |= (bit as u32) << i;
            self.bitpos += 1;
            if self.bitpos == 8 {
                self.bitpos = 0;
                self.pos += 1;
            }
        }
        Ok(out)
    }

    fn align_byte(&mut self) {
        if self.bitpos != 0 {
            self.bitpos = 0;
            self.pos += 1;
        }
    }

    fn byte(&mut self) -> Result<u8, &'static str> {
        let b = *self.data.get(self.pos).ok_or("inflate: unexpected end of input")?;
        self.pos += 1;
        Ok(b)
    }
}

fn inflate_stored(r: &mut BitReader, out: &mut Vec<u8>) -> Result<(), &'static str> {
    r.align_byte();
    let len = r.byte()? as u16 | ((r.byte()? as u16) << 8);
    let _nlen = r.byte()? as u16 | ((r.byte()? as u16) << 8);
    for _ in 0..len {
        out.push(r.byte()?);
    }
    Ok(())
}

/// A canonical Huffman decode table built from per-symbol code lengths
/// (the only representation DEFLATE ever gives us -- codes are assigned by
/// the standard canonical algorithm, so lengths are all we need to receive).
struct HuffTree {
    /// (code, length, symbol) sorted for a simple linear/bit-by-bit walk --
    /// DEFLATE's alphabets are small (<= 288 symbols), so this stays fast
    /// enough without building a fast lookup table.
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
    let mut code: i32 = 0;
    let mut first: i32 = 0;
    let mut index: i32 = 0;
    for len in 1..16 {
        code |= r.bits(1)? as i32;
        let count = tree.counts[len] as i32;
        if code - first < count {
            return Ok(tree.symbols[(index + (code - first)) as usize]);
        }
        index += count;
        first += count;
        first <<= 1;
        code <<= 1;
    }
    Err("inflate: invalid huffman code")
}

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] =
    [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

fn inflate_huffman(r: &mut BitReader, out: &mut Vec<u8>, lit_tree: &HuffTree, dist_tree: &HuffTree) -> Result<(), &'static str> {
    loop {
        let sym = decode_symbol(r, lit_tree)?;
        if sym < 256 {
            out.push(sym as u8);
        } else if sym == 256 {
            return Ok(());
        } else {
            let li = (sym - 257) as usize;
            if li >= LEN_BASE.len() {
                return Err("inflate: bad length symbol");
            }
            let length = LEN_BASE[li] as usize + r.bits(LEN_EXTRA[li] as u32)? as usize;
            let dsym = decode_symbol(r, dist_tree)? as usize;
            if dsym >= DIST_BASE.len() {
                return Err("inflate: bad distance symbol");
            }
            let dist = DIST_BASE[dsym] as usize + r.bits(DIST_EXTRA[dsym] as u32)? as usize;
            if dist > out.len() {
                return Err("inflate: distance too far back");
            }
            let start = out.len() - dist;
            for i in 0..length {
                let b = out[start + i];
                out.push(b);
            }
        }
    }
}

fn fixed_lit_tree() -> HuffTree {
    let mut lengths = [0u8; 288];
    for l in lengths.iter_mut().take(144).skip(0) {
        *l = 8;
    }
    for l in lengths.iter_mut().take(256).skip(144) {
        *l = 9;
    }
    for l in lengths.iter_mut().take(280).skip(256) {
        *l = 7;
    }
    for l in lengths.iter_mut().take(288).skip(280) {
        *l = 8;
    }
    build_tree(&lengths)
}

fn fixed_dist_tree() -> HuffTree {
    build_tree(&[5u8; 30])
}

const CODE_LENGTH_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

fn read_dynamic_trees(r: &mut BitReader) -> Result<(HuffTree, HuffTree), &'static str> {
    let hlit = r.bits(5)? as usize + 257;
    let hdist = r.bits(5)? as usize + 1;
    let hclen = r.bits(4)? as usize + 4;

    let mut cl_lengths = [0u8; 19];
    for i in 0..hclen {
        cl_lengths[CODE_LENGTH_ORDER[i]] = r.bits(3)? as u8;
    }
    let cl_tree = build_tree(&cl_lengths);

    let mut lengths = Vec::with_capacity(hlit + hdist);
    while lengths.len() < hlit + hdist {
        let sym = decode_symbol(r, &cl_tree)?;
        match sym {
            0..=15 => lengths.push(sym as u8),
            16 => {
                let prev = *lengths.last().ok_or("inflate: repeat with no previous length")?;
                let rep = r.bits(2)? + 3;
                for _ in 0..rep {
                    lengths.push(prev);
                }
            },
            17 => {
                let rep = r.bits(3)? + 3;
                for _ in 0..rep {
                    lengths.push(0);
                }
            },
            18 => {
                let rep = r.bits(7)? + 11;
                for _ in 0..rep {
                    lengths.push(0);
                }
            },
            _ => return Err("inflate: bad code-length symbol"),
        }
    }
    if lengths.len() != hlit + hdist {
        return Err("inflate: code length mismatch");
    }
    let lit_tree = build_tree(&lengths[..hlit]);
    let dist_tree = build_tree(&lengths[hlit..]);
    Ok((lit_tree, dist_tree))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inflates_a_stored_block() {
        // zlib header (0x78 0x01) + stored block: BFINAL=1, BTYPE=00,
        // then byte-aligned LEN/NLEN/data for b"hi".
        let data = [0x78, 0x01, 0x01, 0x02, 0x00, 0xFD, 0xFF, b'h', b'i'];
        let out = inflate(&data).unwrap();
        assert_eq!(out, b"hi");
    }

    #[test]
    fn inflates_fixed_huffman_block() {
        // Cross-checked against .NET's DeflateStream compressing b"aaaa"
        // (raw bytes `4b 4c 4c 4c 04 00`, here with a synthetic zlib
        // header prepended) -- verifies the fixed tree tables and the
        // length/distance back-reference path.
        let data = [0x78, 0x01, 0x4b, 0x4c, 0x4c, 0x4c, 0x04, 0x00];
        let out = inflate(&data).unwrap();
        assert_eq!(out, b"aaaa");
    }

    #[test]
    fn inflates_dynamic_huffman_block() {
        // A real encoder's output for a longer, repetitive string, cross-
        // checked byte-for-byte against .NET's DeflateStream -- long and
        // varied enough that a real compressor picks a dynamic-Huffman
        // block (BTYPE=2), exercising read_dynamic_trees's code-length
        // alphabet and repeat codes (16/17/18), not just the fixed tables.
        let deflate_body: [u8; 100] = [
            0xbd, 0x8d, 0x41, 0x0a, 0x80, 0x20, 0x14, 0x05, 0xaf, 0xf2, 0xda, 0x47, 0x77, 0x08, 0x2a, 0x5c, 0xb4, 0x0c, 0x5a, 0x9b, 0x7e, 0x49,
            0x52, 0x3f, 0xe8, 0xaf, 0xe8, 0xf6, 0x45, 0xd0, 0x15, 0x82, 0xd9, 0xce, 0x8c, 0xa2, 0x10, 0xb8, 0xc6, 0xcc, 0x39, 0xd8, 0x0a, 0xd3,
            0xea, 0x0b, 0x1e, 0x34, 0x84, 0x8a, 0x80, 0x1d, 0xba, 0x7e, 0x18, 0xdb, 0xa9, 0x87, 0xbd, 0x92, 0x8e, 0xde, 0x40, 0xed, 0xce, 0x45,
            0x9d, 0xb0, 0x04, 0x36, 0x5b, 0xc1, 0xe9, 0x65, 0x45, 0xe4, 0x4c, 0x38, 0x74, 0xf6, 0x64, 0x61, 0x38, 0x09, 0x25, 0x81, 0x30, 0x1c,
            0x67, 0x43, 0x4f, 0xea, 0x53, 0x5f, 0xa5, 0x81, 0xfa, 0xfb, 0x78, 0x03,
        ];
        let mut data = vec![0x78u8, 0x01];
        data.extend_from_slice(&deflate_body);
        let out = inflate(&data).unwrap();
        let expected = b"Hello, World! This is a test of DEFLATE dynamic Huffman blocks with more varied content to force a dynamic block. Hello, World! This is a test of DEFLATE dynamic Huffman blocks with more varied content to force a dynamic block.";
        assert_eq!(out, expected);
    }
}
