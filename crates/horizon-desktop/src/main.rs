//! horizon-desktop — a thin native embedder for horizon-browser.
//!
//! Fetches a page over lingtp:// by shelling out to the real `ling`
//! interpreter (`lingtp_fetch.ling`, calling its native `lingtp_get`
//! builtin) rather than reimplementing the PQ handshake in Rust — this way
//! it's always talking to the exact same canonical implementation
//! `lingtp_serve` uses (ML-DSA-87 + hybrid KEM + XChaCha20 + DICE-42), never
//! a second, potentially-diverging one. horizon-browser only lays a page
//! out into a display list; it has no font renderer or window of its own
//! (by design — see its README), so this crate supplies both: real
//! proportional TTF rendering via `fontdue` (the same rasterizer the
//! `ling` project's own UI already uses) — Exo2 for body text, VT323 for
//! monospace/price tags, and Segoe UI (a Windows system font) for headings —
//! and a `minifb` window with a small Firefox-like shell — an address bar,
//! a back button/history, and mouse-wheel scrolling — around
//! horizon-browser's display list.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering};

use fontdue::{Font, FontSettings};
use horizon_browser::{DisplayItem, Page};
use minifb::{InputCallback, Key, KeyRepeat, MouseButton, MouseMode, Window, WindowOptions};

mod icons;
mod imgcodec;

// The window is resizable: these hold its current client size, read through
// win_w()/win_h(); the page is laid out again whenever the width changes.
static WIN_W_NOW: AtomicUsize = AtomicUsize::new(1280);
static WIN_H_NOW: AtomicUsize = AtomicUsize::new(860);

fn win_w() -> usize {
    WIN_W_NOW.load(Ordering::Relaxed)
}

fn win_h() -> usize {
    WIN_H_NOW.load(Ordering::Relaxed)
}
const CHROME_H: i32 = 34;
const CHAR_W: u32 = 8; // wrap-grid width horizon-browser's layout uses (conservative vs. real proportional widths)
const LINE_H: u32 = 20;
const BODY_SIZE: f32 = 15.0;
const HEADING_SIZE: f32 = 25.0;
const CHROME_BG: u32 = 0x0016_0B22;
const CHROME_TEXT: u32 = 0x00C8_C8D0;
const DEFAULT_BG: u32 = 0x0009_0912;
const DEFAULT_TEXT: u32 = 0x00E8_E8EC;
const DEFAULT_LINK: u32 = 0x0047_A8FF;

fn default_ling_exe_path() -> String {
    concat!(env!("CARGO_MANIFEST_DIR"), "/../../../ling-market/bin/ling.exe").to_string()
}

fn default_fonts_dir() -> String {
    concat!(env!("CARGO_MANIFEST_DIR"), "/../../../ling/assets/fonts").to_string()
}

/// Segoe UI Bold — Windows' own professional UI typeface, not one of the
/// `ling` project's bundled assets. Clean and highly legible for headings.
fn default_heading_font_path() -> String {
    "C:\\Windows\\Fonts\\segoeuib.ttf".to_string()
}

/// Segoe UI Regular — a cleaner, lighter-weight face than the bold heading
/// font for the address bar, which shows a lot of dense URL text at once.
fn default_ui_font_path() -> String {
    "C:\\Windows\\Fonts\\segoeui.ttf".to_string()
}

fn fetch_script_path() -> String {
    concat!(env!("CARGO_MANIFEST_DIR"), "/lingtp_fetch.ling").to_string()
}

fn get_arg(args: &[String], name: &str, default: &str) -> String {
    for i in 0..args.len() {
        if args[i] == name && i + 1 < args.len() {
            return args[i + 1].clone();
        }
    }
    default.to_string()
}

/// Fetch `path` over lingtp:// by running the real `ling` interpreter as a
/// subprocess against `lingtp_fetch.ling`. `method`/`body` are `"get"`/`""`
/// for a normal navigation, or `"post"`/a url-encoded form body for a form
/// submission. Returns the response body.
fn fetch(ling_exe: &str, script: &str, host: &str, port: u16, path: &str, method: &str, body: &str) -> Result<String, String> {
    let output = std::process::Command::new(ling_exe)
        .arg("run")
        .arg(script)
        .arg("--host")
        .arg(host)
        .arg("--port")
        .arg(port.to_string())
        .arg("--path")
        .arg(path)
        .arg("--method")
        .arg(method)
        .arg("--body")
        .arg(body)
        .output()
        .map_err(|e| format!("failed to run '{ling_exe}': {e}"))?;

    if !output.status.success() {
        return Err(format!(
            "ling exited with {:?}: {}",
            output.status.code(),
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if let Some(rest) = stdout.strip_prefix("LINGTP_FETCH_ERROR") {
        return Err(format!("lingtp fetch failed:{rest}"));
    }
    Ok(stdout)
}

// ── fonts ────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum FontChoice {
    Heading,
    Exo2,
    Vt323,
    Ui,
}

struct Fonts {
    heading: Font,
    exo2: Font,
    vt323: Font,
    ui: Font,
}

impl Fonts {
    fn get(&self, choice: FontChoice) -> &Font {
        match choice {
            FontChoice::Heading => &self.heading,
            FontChoice::Exo2 => &self.exo2,
            FontChoice::Vt323 => &self.vt323,
            FontChoice::Ui => &self.ui,
        }
    }
}

fn load_font(path: &str) -> Font {
    let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("failed to read font '{path}': {e}"));
    Font::from_bytes(bytes, FontSettings::default()).unwrap_or_else(|e| panic!("failed to parse font '{path}': {e}"))
}

/// Map a CSS `font-family` (already lowercased by horizon-browser) to one of
/// our loaded typefaces; falls back by `heading` when the page didn't set
/// one at all. This isn't full font-family fallback-chain matching — just
/// enough real typeface variety (a display face, a body sans, a monospace)
/// to make `font-family` in the theme's CSS mean something. Segoe UI picks
/// its bold or regular face by weight, so a page can set it as the body font.
fn pick_font(family: &Option<String>, heading: bool, bold: bool) -> FontChoice {
    if let Some(f) = family {
        if f.contains("segoe") || f.contains("print") {
            return if heading || bold { FontChoice::Heading } else { FontChoice::Ui };
        }
        if f.contains("mono") || f.contains("vt323") || f.contains("courier") || f.contains("consolas") {
            return FontChoice::Vt323;
        }
        return FontChoice::Exo2;
    }
    if heading {
        FontChoice::Heading
    } else {
        FontChoice::Exo2
    }
}

fn pick_size(font_size: Option<u32>, heading: bool) -> f32 {
    match font_size {
        Some(px) => px as f32,
        None if heading => HEADING_SIZE,
        None => BODY_SIZE,
    }
}

/// Rasterized glyphs are cached by (font, size, char) — re-rasterizing every
/// glyph on every frame (we redraw at ~30fps even when nothing changed)
/// would be wasted work for a page that's static between fetches.
struct GlyphCache {
    map: HashMap<(FontChoice, u32, char), (fontdue::Metrics, Vec<u8>)>,
}

impl GlyphCache {
    fn new() -> Self {
        Self { map: HashMap::new() }
    }

    fn get(&mut self, fonts: &Fonts, choice: FontChoice, size_px: f32, ch: char) -> &(fontdue::Metrics, Vec<u8>) {
        let key = (choice, size_px.to_bits(), ch);
        self.map.entry(key).or_insert_with(|| fonts.get(choice).rasterize(ch, size_px))
    }
}

// ── pixel buffer drawing ────────────────────────────────────────────────

fn blend(bg: u32, fg: u32, alpha: u8) -> u32 {
    if alpha == 0 {
        return bg;
    }
    if alpha == 255 {
        return fg;
    }
    let a = alpha as u32;
    let inv = 255 - a;
    let (br, bg_, bb) = ((bg >> 16) & 0xFF, (bg >> 8) & 0xFF, bg & 0xFF);
    let (fr, fg2, fb) = ((fg >> 16) & 0xFF, (fg >> 8) & 0xFF, fg & 0xFF);
    let r = (br * inv + fr * a) / 255;
    let g = (bg_ * inv + fg2 * a) / 255;
    let b = (bb * inv + fb * a) / 255;
    (r << 16) | (g << 8) | b
}

fn blend_px(buf: &mut [u32], buf_w: usize, buf_h: usize, x: i32, y: i32, color: u32, alpha: u8) {
    if x < 0 || y < 0 {
        return;
    }
    let (x, y) = (x as usize, y as usize);
    if x >= buf_w || y >= buf_h {
        return;
    }
    let idx = y * buf_w + x;
    buf[idx] = blend(buf[idx], color, alpha);
}

fn draw_glyph(
    buf: &mut [u32],
    buf_w: usize,
    buf_h: usize,
    metrics: &fontdue::Metrics,
    bitmap: &[u8],
    origin_x: i32,
    baseline_y: i32,
    color: u32,
) {
    let gx = origin_x + metrics.xmin;
    let gy = baseline_y - metrics.height as i32 - metrics.ymin;
    for row in 0..metrics.height {
        for col in 0..metrics.width {
            let a = bitmap[row * metrics.width + col];
            if a != 0 {
                blend_px(buf, buf_w, buf_h, gx + col as i32, gy + row as i32, color, a);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_text(
    buf: &mut [u32],
    buf_w: usize,
    buf_h: usize,
    cache: &mut GlyphCache,
    fonts: &Fonts,
    choice: FontChoice,
    size_px: f32,
    x: i32,
    y_top: i32,
    text: &str,
    color: u32,
    bold: bool,
) {
    let baseline_y = y_top + size_px as i32;
    let mut cx = x as f32;
    for ch in text.chars() {
        let (metrics, bitmap) = cache.get(fonts, choice, size_px, ch);
        draw_glyph(buf, buf_w, buf_h, metrics, bitmap, cx as i32, baseline_y, color);
        if bold {
            draw_glyph(buf, buf_w, buf_h, metrics, bitmap, cx as i32 + 1, baseline_y, color);
        }
        cx += metrics.advance_width.max(1.0);
    }
}

fn fill_rect_signed(buf: &mut [u32], buf_w: usize, buf_h: usize, x: i32, y: i32, w: u32, h: u32, color: u32) {
    let x0 = x.max(0);
    let y0 = y.max(0);
    let x1 = (x + w as i32).min(buf_w as i32);
    let y1 = (y + h as i32).min(buf_h as i32);
    if x1 <= x0 || y1 <= y0 {
        return;
    }
    for py in y0..y1 {
        for px in x0..x1 {
            buf[py as usize * buf_w + px as usize] = color;
        }
    }
}

const INPUT_BG: u32 = 0x001C_2030;
const INPUT_BG_FOCUSED: u32 = 0x0026_2E4A;
const INPUT_TEXT: u32 = 0x00E6_E6EC;
const INPUT_PLACEHOLDER: u32 = 0x0070_7888;
const BUTTON_BG: u32 = 0x005E_5CE6;
const BUTTON_TEXT: u32 = 0x00FF_FFFF;

#[allow(clippy::too_many_arguments)]
fn render_page(
    page: &Page,
    fonts: &Fonts,
    cache: &mut GlyphCache,
    scroll_y: i32,
    input_values: &[Vec<char>],
    focused_input: Option<usize>,
    input_cursor: usize,
    caret_visible: bool,
) -> Vec<u32> {
    let bg = page.background.unwrap_or(DEFAULT_BG);
    let mut buf = vec![bg; win_w() * win_h()];
    for item in &page.items {
        match item {
            DisplayItem::Rect { x, y, w, h, color } => {
                fill_rect_signed(&mut buf, win_w(), win_h(), *x as i32, *y as i32 - scroll_y + CHROME_H, *w, *h, *color);
            }
            DisplayItem::Text { x, y, text, color, bold, heading, link, font_size, font_family } => {
                let y2 = *y as i32 - scroll_y + CHROME_H;
                if y2 < CHROME_H - LINE_H as i32 || y2 > win_h() as i32 {
                    continue;
                }
                let c = color.unwrap_or(if link.is_some() { DEFAULT_LINK } else { DEFAULT_TEXT });
                let choice = pick_font(font_family, *heading, *bold);
                let size_px = pick_size(*font_size, *heading);
                // The heading face is already Segoe UI Bold; double-striking it
                // on top of that just smears the glyphs.
                let fake_bold = *bold && choice != FontChoice::Heading;
                draw_text(&mut buf, win_w(), win_h(), cache, fonts, choice, size_px, *x as i32, y2, text, c, fake_bold);
            }
            DisplayItem::Image { x, y, w, h, .. } => {
                fill_rect_signed(&mut buf, win_w(), win_h(), *x as i32, *y as i32 - scroll_y + CHROME_H, *w, *h, 0x0033_3344);
            }
            DisplayItem::Canvas { x, y, w, h, canvas } => {
                if let Some(surf) = page.canvases.get(*canvas) {
                    for cy in 0..surf.h.min(*h) {
                        for cx in 0..surf.w.min(*w) {
                            if let Some(color) = surf.get_pixel(cx, cy) {
                                let dx = *x as i32 + cx as i32;
                                let dy = *y as i32 + cy as i32 - scroll_y + CHROME_H;
                                fill_rect_signed(&mut buf, win_w(), win_h(), dx, dy, 1, 1, color);
                            }
                        }
                    }
                }
            }
            DisplayItem::Input { x, y, w, h, input, background, color } => {
                let y2 = *y as i32 - scroll_y + CHROME_H;
                let is_focused = focused_input == Some(*input);
                let bg = background.unwrap_or(if is_focused { INPUT_BG_FOCUSED } else { INPUT_BG });
                fill_rect_signed(&mut buf, win_w(), win_h(), *x as i32, y2, *w, *h, bg);
                let text_y = y2 + (*h as i32 - ADDR_SIZE as i32) / 2;
                let pad_x = *x as i32 + 6;
                if let Some(meta) = page.inputs.get(*input) {
                    let chars = input_values.get(*input).cloned().unwrap_or_default();
                    if chars.is_empty() {
                        if !meta.placeholder.is_empty() {
                            draw_text(&mut buf, win_w(), win_h(), cache, fonts, FontChoice::Ui, ADDR_SIZE, pad_x, text_y, &meta.placeholder, INPUT_PLACEHOLDER, false);
                        }
                        if is_focused && caret_visible {
                            fill_rect_signed(&mut buf, win_w(), win_h(), pad_x, y2 + 4, 2, h.saturating_sub(8), INPUT_TEXT);
                        }
                    } else {
                        let masked: Vec<char> =
                            if meta.input_type == horizon_browser::InputKind::Password { vec!['\u{2022}'; chars.len()] } else { chars };
                        let display: String = masked.iter().collect();
                        draw_text(&mut buf, win_w(), win_h(), cache, fonts, FontChoice::Ui, ADDR_SIZE, pad_x, text_y, &display, color.unwrap_or(INPUT_TEXT), false);
                        if is_focused && caret_visible {
                            let cx = pad_x + addr_text_width(fonts, cache, &masked, input_cursor.min(masked.len())) as i32;
                            fill_rect_signed(&mut buf, win_w(), win_h(), cx, y2 + 4, 2, h.saturating_sub(8), INPUT_TEXT);
                        }
                    }
                }
            }
            DisplayItem::Button { x, y, w, h, text, background, color, .. } => {
                let y2 = *y as i32 - scroll_y + CHROME_H;
                fill_rect_signed(&mut buf, win_w(), win_h(), *x as i32, y2, *w, *h, background.unwrap_or(BUTTON_BG));
                let text_y = y2 + (*h as i32 - ADDR_SIZE as i32) / 2;
                draw_text(&mut buf, win_w(), win_h(), cache, fonts, FontChoice::Ui, ADDR_SIZE, *x as i32 + 8, text_y, text, color.unwrap_or(BUTTON_TEXT), true);
            }
        }
    }
    buf
}

const ADDR_X: i32 = 34;
const ADDR_SIZE: f32 = 16.0;

/// Width, in this glyph cache's rasterized metrics, of `chars[..upto]` set in
/// the address-bar font — used both to place the blinking caret and to map a
/// click's x coordinate back to a character index.
fn addr_text_width(fonts: &Fonts, cache: &mut GlyphCache, chars: &[char], upto: usize) -> f32 {
    let mut cx = 0.0f32;
    for ch in chars.iter().take(upto) {
        let (metrics, _) = cache.get(fonts, FontChoice::Ui, ADDR_SIZE, *ch);
        cx += metrics.advance_width.max(1.0);
    }
    cx
}

/// Click-to-position-cursor: find the character boundary nearest `rel_x`
/// (relative to the start of the address text, i.e. already past the icon
/// and left padding).
fn char_index_for_x(fonts: &Fonts, cache: &mut GlyphCache, chars: &[char], rel_x: i32) -> usize {
    if rel_x <= 0 {
        return 0;
    }
    let mut cx = 0.0f32;
    for (i, ch) in chars.iter().enumerate() {
        let (metrics, _) = cache.get(fonts, FontChoice::Ui, ADDR_SIZE, *ch);
        let adv = metrics.advance_width.max(1.0);
        if (rel_x as f32) < cx + adv / 2.0 {
            return i;
        }
        cx += adv;
    }
    chars.len()
}

#[allow(clippy::too_many_arguments)]
fn draw_chrome(
    buf: &mut [u32],
    fonts: &Fonts,
    cache: &mut GlyphCache,
    url: &str,
    title: &str,
    can_go_back: bool,
    editing: Option<(&[char], usize)>,
    caret_visible: bool,
) {
    // Plain, minimal browser chrome — no accent stripe here, so it doesn't
    // compete with the page's own accent bar directly below it.
    fill_rect_signed(buf, win_w(), win_h(), 0, 0, win_w() as u32, CHROME_H as u32, CHROME_BG);

    let back_color = if can_go_back { CHROME_TEXT } else { 0x0044_4A55 };
    draw_text(buf, win_w(), win_h(), cache, fonts, FontChoice::Exo2, 20.0, 8, 4, "\u{2039}", back_color, true);

    match editing {
        Some((chars, cursor)) => {
            fill_rect_signed(
                buf,
                win_w(),
                win_h(),
                ADDR_X,
                3,
                (win_w() as i32 - ADDR_X - 8) as u32,
                (CHROME_H - 6) as u32,
                0x0020_2A3E,
            );
            let text: String = chars.iter().collect();
            draw_text(buf, win_w(), win_h(), cache, fonts, FontChoice::Ui, ADDR_SIZE, ADDR_X + 6, 7, &text, 0x00E8_F0FF, false);
            if caret_visible {
                let cx = ADDR_X + 6 + addr_text_width(fonts, cache, chars, cursor) as i32;
                fill_rect_signed(buf, win_w(), win_h(), cx, 6, 2, (CHROME_H - 12) as u32, 0x00E8_F0FF);
            }
        }
        None => {
            let bar = if title.is_empty() { url.to_string() } else { format!("{url}  \u{2014}  {title}") };
            draw_text(buf, win_w(), win_h(), cache, fonts, FontChoice::Ui, ADDR_SIZE, ADDR_X + 6, 7, &bar, 0x0087_D7FF, false);
        }
    }
}

/// Collects real typed Unicode text from minifb's WM_CHAR-equivalent
/// callback (keyboard-layout-aware, unlike guessing from `Key` values) into
/// a shared queue the main loop drains each frame while the address bar has
/// focus.
struct CharCollector {
    buf: Rc<RefCell<Vec<char>>>,
}

impl InputCallback for CharCollector {
    fn add_char(&mut self, uni_char: u32) {
        if let Some(ch) = char::from_u32(uni_char) {
            if !ch.is_control() {
                self.buf.borrow_mut().push(ch);
            }
        }
    }
}

/// Parse whatever the user typed into the address bar into (host, port,
/// path). Accepts a full `lingtp://host:port/path` (editing the bar's own
/// display text) as well as a bare path like `/admin42` or `admin42`
/// (relative to whatever host/port is already connected).
fn parse_typed_address(text: &str, default_host: &str, default_port: u16) -> (String, u16, String) {
    let t = text.trim();
    if let Some(rest) = t.strip_prefix("lingtp://") {
        let (hostport, path) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, ""),
        };
        let (h, p) = match hostport.rsplit_once(':') {
            Some((h, ps)) => (h.to_string(), ps.parse().unwrap_or(default_port)),
            None => (hostport.to_string(), default_port),
        };
        let path = if path.is_empty() { "/".to_string() } else { path.to_string() };
        (h, p, path)
    } else if t.is_empty() {
        (default_host.to_string(), default_port, "/".to_string())
    } else if t.starts_with('/') {
        (default_host.to_string(), default_port, t.to_string())
    } else {
        (default_host.to_string(), default_port, format!("/{t}"))
    }
}

fn find_link_at(page: &Page, mx: i32, my: i32) -> Option<String> {
    for item in &page.items {
        if let DisplayItem::Text { x, y, text, link: Some(idx), .. } = item {
            let w = (text.chars().count() as u32) * CHAR_W;
            if mx >= *x as i32 && mx < (*x + w) as i32 && my >= *y as i32 && my < (*y + LINE_H) as i32 {
                return page.links.get(*idx as usize).map(|l| l.href.clone());
            }
        }
    }
    None
}

/// Hit-test the page's `Input` boxes; returns the input's `Page::inputs`
/// index and its box's left edge (so the caller can turn a click x into a
/// cursor position without a second scan over `page.items`).
fn find_input_at(page: &Page, mx: i32, my: i32) -> Option<(usize, i32)> {
    for item in &page.items {
        if let DisplayItem::Input { x, y, w, h, input, .. } = item {
            if mx >= *x as i32 && mx < (*x + w) as i32 && my >= *y as i32 && my < (*y + h) as i32 {
                return Some((*input, *x as i32));
            }
        }
    }
    None
}

/// Hit-test the page's `Button` boxes; returns the button's enclosing form
/// index (`None` if the button isn't inside any `<form>`).
fn find_button_at(page: &Page, mx: i32, my: i32) -> Option<Option<usize>> {
    for item in &page.items {
        if let DisplayItem::Button { x, y, w, h, form, .. } = item {
            if mx >= *x as i32 && mx < (*x + w) as i32 && my >= *y as i32 && my < (*y + h) as i32 {
                return Some(*form);
            }
        }
    }
    None
}

/// `application/x-www-form-urlencoded` encoding (space -> `+`, unreserved
/// characters literal, everything else percent-encoded) -- matches exactly
/// what the ling runtime's `url_decode` expects on the server side.
fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Build the `key=value&key=value` body for every input belonging to
/// `form` (or, if `form` is `None`, every input not inside any form --
/// matches how a browser submits an implicit form).
fn build_form_body(page: &Page, input_values: &[Vec<char>], form: Option<usize>) -> String {
    let mut parts = Vec::new();
    for (i, meta) in page.inputs.iter().enumerate() {
        if meta.form != form {
            continue;
        }
        let value: String = input_values.get(i).map(|v| v.iter().collect()).unwrap_or_default();
        parts.push(format!("{}={}", url_encode(&meta.name), url_encode(&value)));
    }
    parts.join("&")
}

/// Resolve what submitting `form` (via its submit button, or Enter in one
/// of its fields) should do next: `(path, method, body)`, ready to drop
/// straight into the fetch state. A GET form folds its body into `path` as
/// a query string (`action?k=v&...`); a POST form keeps the two separate
/// for `fetch`'s `--method`/`--body`.
fn resolve_submit(page: &Page, input_values: &[Vec<char>], form: Option<usize>, current_path: &str) -> (String, &'static str, String) {
    let body = build_form_body(page, input_values, form);
    let form_ref = form.and_then(|f| page.forms.get(f));
    let action = form_ref.map(|f| f.action.as_str()).filter(|a| !a.is_empty()).unwrap_or(current_path);
    let is_post = form_ref.map(|f| f.method == "post").unwrap_or(false);
    if is_post {
        (action.to_string(), "post", body)
    } else {
        let path = if body.is_empty() { action.to_string() } else { format!("{action}?{body}") };
        (path, "get", String::new())
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let ling_exe = get_arg(&args, "--ling-exe", &default_ling_exe_path());
    let fonts_dir = get_arg(&args, "--fonts-dir", &default_fonts_dir());
    let heading_font_path = get_arg(&args, "--heading-font", &default_heading_font_path());
    let ui_font_path = get_arg(&args, "--ui-font", &default_ui_font_path());
    let mut host = get_arg(&args, "--host", "127.0.0.1");
    let mut port: u16 = get_arg(&args, "--port", "7780").parse().unwrap_or(7780);
    let mut path = get_arg(&args, "--path", "/");
    let script = fetch_script_path();

    println!("horizon-desktop: fetching lingtp://{host}:{port}{path} via {ling_exe}");
    println!("horizon-desktop: body/mono fonts from {fonts_dir}, heading font {heading_font_path}, address-bar font {ui_font_path}");

    let fonts = Fonts {
        heading: load_font(&heading_font_path),
        exo2: load_font(&format!("{fonts_dir}/Exo2.ttf")),
        vt323: load_font(&format!("{fonts_dir}/VT323-Regular.ttf")),
        ui: load_font(&ui_font_path),
    };
    let mut cache = GlyphCache::new();

    let opts = WindowOptions { resize: true, ..WindowOptions::default() };
    let mut window = Window::new("horizon-desktop \u{2014} lingtp://", win_w(), win_h(), opts).expect("failed to open window");
    window.set_target_fps(30);

    let typed_chars: Rc<RefCell<Vec<char>>> = Rc::new(RefCell::new(Vec::new()));
    window.set_input_callback(Box::new(CharCollector { buf: typed_chars.clone() }));

    let mut page = Page::new();
    let mut history: Vec<String> = Vec::new();
    let mut scroll_y: i32 = 0;
    let mut needs_fetch = true;
    // Seed with whatever the button state actually is at startup, not a
    // hardcoded `false` — otherwise a button that's already down when the
    // window opens (stray OS-level state, e.g. from an external input-
    // simulation tool) reads as a fresh down-edge on the very first frame
    // and fires a phantom click before the user ever touched anything.
    let mut last_mouse_down = window.get_mouse_down(MouseButton::Left);

    let mut address_focused = false;
    let mut addr_buf: Vec<char> = Vec::new();
    let mut cursor_pos: usize = 0;
    let mut frame_count: u64 = 0;

    let mut focused_input: Option<usize> = None;
    let mut input_values: Vec<Vec<char>> = Vec::new();
    let mut input_cursor: usize = 0;
    let mut pending_method = "get".to_string();
    let mut pending_body = String::new();
    // The last page's HTML, kept so a resize can lay it out again without refetching.
    let mut last_html = String::new();

    while window.is_open() {
        let (cur_w, cur_h) = window.get_size();
        if cur_w > 0 && cur_h > 0 && (cur_w, cur_h) != (win_w(), win_h()) {
            let width_changed = cur_w != win_w();
            WIN_W_NOW.store(cur_w, Ordering::Relaxed);
            WIN_H_NOW.store(cur_h, Ordering::Relaxed);
            if width_changed && !last_html.is_empty() && !needs_fetch {
                horizon_browser::layout(last_html.as_bytes(), cur_w as u32, CHAR_W, LINE_H, &mut page);
                icons::paint_icons(&mut page);
                // Same page, so the same inputs: keep anything already typed.
                if input_values.len() != page.inputs.len() {
                    input_values = page.inputs.iter().map(|i| i.value.chars().collect()).collect();
                    focused_input = None;
                }
            }
        }

        if window.is_key_pressed(Key::Escape, KeyRepeat::No) {
            if address_focused {
                address_focused = false;
            } else {
                break;
            }
        }

        if needs_fetch {
            match fetch(&ling_exe, &script, &host, port, &path, &pending_method, &pending_body) {
                Ok(html) => {
                    horizon_browser::layout(html.as_bytes(), win_w() as u32, CHAR_W, LINE_H, &mut page);
                    icons::paint_icons(&mut page);
                    last_html = html;
                    scroll_y = 0;
                    input_values = page.inputs.iter().map(|i| i.value.chars().collect()).collect();
                    focused_input = None;
                    println!("loaded {path} ({} display items, {} links)", page.items.len(), page.links.len());
                }
                Err(e) => eprintln!("fetch error: {e}"),
            }
            pending_method = "get".to_string();
            pending_body.clear();
            needs_fetch = false;
        }

        if let Some((_, dy)) = window.get_scroll_wheel() {
            scroll_y -= (dy * 48.0) as i32;
        }
        let viewport_h = (win_h() as i32 - CHROME_H).max(1);
        let max_scroll = (page.height as i32 - viewport_h).max(0);
        scroll_y = scroll_y.clamp(0, max_scroll);

        frame_count += 1;
        let caret_visible = (frame_count / 15) % 2 == 0;

        let mut buf = render_page(&page, &fonts, &mut cache, scroll_y, &input_values, focused_input, input_cursor, caret_visible && (address_focused || focused_input.is_some()));
        let url = format!("lingtp://{host}:{port}{path}");
        let editing = if address_focused { Some((addr_buf.as_slice(), cursor_pos)) } else { None };
        draw_chrome(&mut buf, &fonts, &mut cache, &url, &page.title, !history.is_empty(), editing, caret_visible && address_focused);

        let mouse_down = window.get_mouse_down(MouseButton::Left);
        if mouse_down && !last_mouse_down {
            if let Some((mx, my)) = window.get_mouse_pos(MouseMode::Clamp) {
                let (mx, my) = (mx as i32, my as i32);
                if my < CHROME_H {
                    if mx < 34 {
                        address_focused = false;
                        focused_input = None;
                        if let Some(prev) = history.pop() {
                            path = prev;
                            needs_fetch = true;
                        }
                    } else {
                        if !address_focused {
                            address_focused = true;
                            addr_buf = url.chars().collect();
                        }
                        focused_input = None;
                        cursor_pos = char_index_for_x(&fonts, &mut cache, &addr_buf, mx - (ADDR_X + 6));
                    }
                } else {
                    address_focused = false;
                    let page_y = my - CHROME_H + scroll_y;
                    if let Some((input_idx, box_x)) = find_input_at(&page, mx, page_y) {
                        focused_input = Some(input_idx);
                        let chars = input_values.get(input_idx).cloned().unwrap_or_default();
                        input_cursor = char_index_for_x(&fonts, &mut cache, &chars, mx - (box_x + 6));
                    } else if let Some(form) = find_button_at(&page, mx, page_y) {
                        focused_input = None;
                        let (new_path, method, body) = resolve_submit(&page, &input_values, form, &path);
                        println!("submitting form -> {new_path} ({method})");
                        history.push(path.clone());
                        pending_method = method.to_string();
                        pending_body = body;
                        path = new_path;
                        needs_fetch = true;
                    } else {
                        focused_input = None;
                        if let Some(href) = find_link_at(&page, mx, page_y) {
                            println!("navigating to {href}");
                            history.push(path.clone());
                            path = href;
                            needs_fetch = true;
                        }
                    }
                }
            }
        }
        last_mouse_down = mouse_down;

        // Route typed characters to whichever text box currently has focus
        // (the address bar or one page `<input>`) -- at most one of the two
        // is ever active, so a single shared cursor scalar per target works.
        {
            let active: Option<(&mut Vec<char>, &mut usize)> = if address_focused {
                Some((&mut addr_buf, &mut cursor_pos))
            } else if let Some(idx) = focused_input {
                input_values.get_mut(idx).map(|v| (v, &mut input_cursor))
            } else {
                None
            };
            match active {
                Some((buf, cur)) => {
                    for ch in typed_chars.borrow_mut().drain(..) {
                        buf.insert(*cur, ch);
                        *cur += 1;
                    }
                }
                None => typed_chars.borrow_mut().clear(),
            }
        }

        let editing_anything = address_focused || focused_input.is_some();
        let backspace_repeat = if editing_anything { KeyRepeat::Yes } else { KeyRepeat::No };
        if window.is_key_pressed(Key::Backspace, backspace_repeat) {
            if address_focused {
                if cursor_pos > 0 {
                    addr_buf.remove(cursor_pos - 1);
                    cursor_pos -= 1;
                }
            } else if let Some(idx) = focused_input {
                if input_cursor > 0 {
                    if let Some(v) = input_values.get_mut(idx) {
                        v.remove(input_cursor - 1);
                        input_cursor -= 1;
                    }
                }
            } else if let Some(prev) = history.pop() {
                path = prev;
                needs_fetch = true;
            }
        }

        {
            let active: Option<(&mut Vec<char>, &mut usize)> = if address_focused {
                Some((&mut addr_buf, &mut cursor_pos))
            } else if let Some(idx) = focused_input {
                input_values.get_mut(idx).map(|v| (v, &mut input_cursor))
            } else {
                None
            };
            if let Some((buf, cur)) = active {
                if window.is_key_pressed(Key::Delete, KeyRepeat::Yes) && *cur < buf.len() {
                    buf.remove(*cur);
                }
                if window.is_key_pressed(Key::Left, KeyRepeat::Yes) && *cur > 0 {
                    *cur -= 1;
                }
                if window.is_key_pressed(Key::Right, KeyRepeat::Yes) && *cur < buf.len() {
                    *cur += 1;
                }
                if window.is_key_pressed(Key::Home, KeyRepeat::No) {
                    *cur = 0;
                }
                if window.is_key_pressed(Key::End, KeyRepeat::No) {
                    *cur = buf.len();
                }
            }
        }

        if address_focused && window.is_key_pressed(Key::Enter, KeyRepeat::No) {
            let typed: String = addr_buf.iter().collect();
            let (h, p, new_path) = parse_typed_address(&typed, &host, port);
            history.push(path.clone());
            host = h;
            port = p;
            path = new_path;
            needs_fetch = true;
            address_focused = false;
        } else if let Some(idx) = focused_input {
            if window.is_key_pressed(Key::Enter, KeyRepeat::No) {
                // Enter in a form field submits that field's form, same as
                // clicking its submit button.
                let form = page.inputs.get(idx).and_then(|m| m.form);
                focused_input = None;
                let (new_path, method, body) = resolve_submit(&page, &input_values, form, &path);
                history.push(path.clone());
                pending_method = method.to_string();
                pending_body = body;
                path = new_path;
                needs_fetch = true;
            }
        }

        window.update_with_buffer(&buf, win_w(), win_h()).expect("update_with_buffer failed");
    }
}
