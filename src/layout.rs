//! Real box-model layout: block boxes stack in normal flow (margin,
//! padding, explicit-or-auto width, no floats/flex/grid/position yet);
//! inline content (text + `a`/`b`/`i`/`span`) flows and wraps within its
//! block's content width, assuming a monospace glyph grid -- the embedder
//! passes its actual font metrics (`char_w`, `line_h`) in pixels, the same
//! spirit as `bring-browser` taking a `cols` parameter, so this stays
//! font-agnostic.
//!
//! Known v0.1 simplification: adjacent inline elements always separate on
//! a single implicit space UNLESS the source text touches with no
//! whitespace at all (tracked via the `Glue` token) -- e.g. `foo<b>bar</b>`
//! renders as `foobar`, `foo <b>bar</b>` renders as `foo bar`. Margins do
//! not collapse between siblings.

use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use crate::canvas::CanvasSurface;
use crate::css::{Display, Style};
use crate::dom::{Dom, Node, Tag};
use crate::{DisplayItem, FormRef, ImgRef, InputKind, InputRef, Link};

#[derive(Clone, Copy)]
pub struct Metrics {
    pub char_w: u32,
    pub line_h: u32,
}

pub struct LayoutOut {
    pub links: Vec<Link>,
    pub images: Vec<ImgRef>,
    pub canvases: Vec<CanvasSurface>,
    pub canvas_ids: Vec<String>,
    pub forms: Vec<FormRef>,
    pub inputs: Vec<InputRef>,
}

pub struct LayoutResult {
    pub items: Vec<DisplayItem>,
    pub links: Vec<Link>,
    pub images: Vec<ImgRef>,
    pub canvases: Vec<CanvasSurface>,
    pub canvas_ids: Vec<String>,
    pub forms: Vec<FormRef>,
    pub inputs: Vec<InputRef>,
    pub height: u32,
    pub background: Option<u32>,
}

pub fn layout_document(dom: &Dom, styles: &[Style], viewport_w: u32, metrics: Metrics) -> LayoutResult {
    let mut ctx = LayoutOut {
        links: Vec::new(),
        images: Vec::new(),
        canvases: Vec::new(),
        canvas_ids: Vec::new(),
        forms: Vec::new(),
        inputs: Vec::new(),
    };
    let body = find_first(dom, dom.root, Tag::Body).unwrap_or(dom.root);
    let (height, items) = layout_node(dom, styles, body, 0, 0, viewport_w, metrics, None, None, &mut ctx);
    LayoutResult {
        items,
        links: ctx.links,
        images: ctx.images,
        canvases: ctx.canvases,
        canvas_ids: ctx.canvas_ids,
        forms: ctx.forms,
        inputs: ctx.inputs,
        height,
        background: styles[body].background,
    }
}

fn find_first(dom: &Dom, idx: usize, tag: Tag) -> Option<usize> {
    if dom.nodes[idx].tag == tag {
        return Some(idx);
    }
    for &c in &dom.nodes[idx].children {
        if let Some(f) = find_first(dom, c, tag) {
            return Some(f);
        }
    }
    None
}

fn is_heading(tag: Tag) -> bool {
    matches!(tag, Tag::H1 | Tag::H2 | Tag::H3 | Tag::H4 | Tag::H5 | Tag::H6)
}

/// Lay out one block-level (or special leaf) node at `(x, y)` within
/// `avail_w` pixels of available width. Returns the total vertical space
/// consumed (including this box's own top+bottom margin) and its painted
/// display items, in paint order (background first). `force_h` overrides the
/// box's height (a grid row stretching its cells to the tallest one).
#[allow(clippy::too_many_arguments)]
fn layout_node(
    dom: &Dom,
    styles: &[Style],
    idx: usize,
    x: u32,
    y: u32,
    avail_w: u32,
    metrics: Metrics,
    form: Option<usize>,
    force_h: Option<u32>,
    ctx: &mut LayoutOut,
) -> (u32, Vec<DisplayItem>) {
    let node = &dom.nodes[idx];
    let style = &styles[idx];
    if style.display == Display::None {
        return (0, Vec::new());
    }

    match node.tag {
        Tag::Img => return layout_img(node, style, x, y, avail_w, metrics, ctx),
        Tag::Canvas => return layout_canvas(node, style, x, y, avail_w, ctx),
        Tag::Input => return layout_input(node, style, x, y, avail_w, metrics, form, ctx),
        Tag::Button => return layout_button(dom, idx, style, x, y, avail_w, metrics, form),
        Tag::Head | Tag::Title | Tag::Style | Tag::Script => return (0, Vec::new()),
        _ => {},
    }

    // A <form> establishes the "current form" for its own descendants
    // (however deeply nested) without affecting the form context this
    // subtree was itself called with -- a plain downward override, not a
    // stack, since forms never nest in real HTML either.
    let form = if node.tag == Tag::Form {
        let action = node.attr("action").unwrap_or("").to_string();
        let method = node.attr("method").unwrap_or("get").to_ascii_lowercase();
        ctx.forms.push(FormRef { action, method });
        Some(ctx.forms.len() - 1)
    } else {
        form
    };

    let margin = style.margin;
    let padding = style.padding;
    let border = style.border_w;
    // Horizontal space the box itself takes besides its content width.
    let side = (padding + border) * 2;
    let hmargin = if style.center { 0 } else { margin };
    let mut content_w = style
        .width
        .unwrap_or_else(|| avail_w.saturating_sub(hmargin * 2).saturating_sub(side));
    if let Some(mw) = style.max_width {
        content_w = content_w.min(mw);
    }
    let content_w = content_w.max(metrics.char_w);
    let box_x = if style.center { x + avail_w.saturating_sub(content_w + side) / 2 } else { x + margin };
    let box_y = y + margin;
    let inner_x = box_x + border + padding;
    let content_y = box_y + border + padding;

    let mut items: Vec<DisplayItem> = Vec::new();
    let mut cy = content_y;
    let mut pending_tokens: Vec<InlineToken> = Vec::new();
    let mut last_ends_ws = true;
    let li_indent = if node.tag == Tag::Li { metrics.char_w * 2 } else { 0 };
    let heading = is_heading(node.tag);

    if node.tag == Tag::Li {
        let bullet_color = style.color.unwrap_or(0x808080);
        items.push(DisplayItem::Rect { x: inner_x, y: cy + metrics.line_h / 2, w: 4, h: 4, color: bullet_color });
    }

    if style.display == Display::Grid {
        cy += layout_grid(dom, styles, node, inner_x, cy, content_w, metrics, form, style, &mut items, ctx);
    }

    for &child in &node.children {
        if style.display == Display::Grid {
            break;
        }
        let cnode = &dom.nodes[child];
        let cstyle = &styles[child];
        if cstyle.display == Display::None {
            continue;
        }
        // Canvas is folded into the inline flow unconditionally (not just
        // when display:inline is set) so a small icon can sit beside a
        // word instead of always forcing a block-level break -- see
        // InlineToken::Canvas.
        let is_inline = cstyle.display == Display::Inline || cnode.tag == Tag::Text || cnode.tag == Tag::Canvas;
        if is_inline {
            flatten_inline(
                dom,
                styles,
                child,
                style.color,
                style.bold,
                None,
                heading,
                style.font_size,
                style.font_family.clone(),
                &mut last_ends_ws,
                &mut pending_tokens,
                ctx,
            );
        } else {
            flush_pending_inline(&mut pending_tokens, &mut items, &mut cy, &mut last_ends_ws, inner_x, li_indent, content_w, metrics);
            let (h, mut sub) = layout_node(dom, styles, child, inner_x, cy, content_w, metrics, form, None, ctx);
            items.append(&mut sub);
            cy += h;
        }
    }
    flush_pending_inline(&mut pending_tokens, &mut items, &mut cy, &mut last_ends_ws, inner_x, li_indent, content_w, metrics);

    // content_y already sits `border + padding` below box_y, so add it twice:
    // once for the top edge and once for the bottom.
    let natural_h = (cy - content_y) + (padding + border) * 2;
    let box_h = force_h.or(style.height).unwrap_or(natural_h);
    let box_w = content_w + side;

    let mut out_items = Vec::with_capacity(items.len() + 5);
    if let Some(bg) = style.background {
        out_items.push(DisplayItem::Rect { x: box_x, y: box_y, w: box_w, h: box_h, color: bg });
    }
    if border > 0 {
        let c = style.border_color.or(style.color).unwrap_or(0x808080);
        let b = border.min(box_h / 2).min(box_w / 2);
        out_items.push(DisplayItem::Rect { x: box_x, y: box_y, w: box_w, h: b, color: c });
        out_items.push(DisplayItem::Rect { x: box_x, y: box_y + box_h - b, w: box_w, h: b, color: c });
        out_items.push(DisplayItem::Rect { x: box_x, y: box_y, w: b, h: box_h, color: c });
        out_items.push(DisplayItem::Rect { x: box_x + box_w - b, y: box_y, w: b, h: box_h, color: c });
    }
    out_items.extend(items);

    (margin * 2 + box_h, out_items)
}

/// `display: grid`: block children in equal columns, `gap` apart; each row is
/// as tall as its tallest cell and every cell in it is stretched to match (so
/// card backgrounds and borders line up). Inline children are skipped. Each
/// cell is measured once against a scratch output, then laid out for real.
/// Returns the height used.
#[allow(clippy::too_many_arguments)]
fn layout_grid(
    dom: &Dom,
    styles: &[Style],
    node: &Node,
    x: u32,
    y: u32,
    width: u32,
    metrics: Metrics,
    form: Option<usize>,
    style: &Style,
    items: &mut Vec<DisplayItem>,
    ctx: &mut LayoutOut,
) -> u32 {
    let gap = style.gap;
    let cells: Vec<usize> = node
        .children
        .iter()
        .copied()
        .filter(|&c| {
            let s = &styles[c];
            s.display != Display::None && s.display != Display::Inline && dom.nodes[c].tag != Tag::Text
        })
        .collect();
    if cells.is_empty() {
        return 0;
    }
    // Column width is set by how many columns fit, not by how many cells
    // there are, so a short last row keeps the same cell width as the rest.
    let cols = if style.grid_count > 0 {
        style.grid_count
    } else if style.grid_min > 0 {
        ((width + gap) / (style.grid_min + gap)).max(1)
    } else {
        1
    };
    let col_w = (width.saturating_sub(gap * (cols - 1)) / cols).max(metrics.char_w);
    let mut cy = y;
    for (r, row) in cells.chunks(cols as usize).enumerate() {
        if r > 0 {
            cy += gap;
        }
        let mut row_h = 0;
        for &c in row {
            let mut scratch = LayoutOut {
                links: Vec::new(),
                images: Vec::new(),
                canvases: Vec::new(),
                canvas_ids: Vec::new(),
                forms: Vec::new(),
                inputs: Vec::new(),
            };
            let (h, _) = layout_node(dom, styles, c, 0, 0, col_w, metrics, None, None, &mut scratch);
            row_h = row_h.max(h);
        }
        for (i, &c) in row.iter().enumerate() {
            let cx = x + i as u32 * (col_w + gap);
            let m = styles[c].margin;
            let (_, mut sub) = layout_node(dom, styles, c, cx, cy, col_w, metrics, form, Some(row_h.saturating_sub(m * 2)), ctx);
            items.append(&mut sub);
        }
        cy += row_h;
    }
    cy - y
}

fn flush_pending_inline(
    pending_tokens: &mut Vec<InlineToken>,
    items: &mut Vec<DisplayItem>,
    cy: &mut u32,
    last_ends_ws: &mut bool,
    inner_x: u32,
    li_indent: u32,
    content_w: u32,
    metrics: Metrics,
) {
    if pending_tokens.is_empty() {
        return;
    }
    let (h, mut sub) = layout_inline_tokens(pending_tokens, inner_x + li_indent, *cy, content_w.saturating_sub(li_indent).max(metrics.char_w), metrics);
    items.append(&mut sub);
    *cy += h;
    pending_tokens.clear();
    *last_ends_ws = true;
}

fn layout_img(node: &Node, style: &Style, x: u32, y: u32, avail_w: u32, metrics: Metrics, ctx: &mut LayoutOut) -> (u32, Vec<DisplayItem>) {
    let margin = style.margin;
    let box_x = x + margin;
    let box_y = y + margin;
    let w = style.width.unwrap_or(metrics.char_w * 20).min(avail_w.saturating_sub(margin * 2).max(1));
    let h = style.height.unwrap_or(metrics.line_h * 6);
    let src = node.attr("src").unwrap_or("").to_string();
    let image_idx = ctx.images.len();
    ctx.images.push(ImgRef { src });
    (margin * 2 + h, vec![DisplayItem::Image { x: box_x, y: box_y, w, h, image: image_idx }])
}

fn layout_canvas(node: &Node, style: &Style, x: u32, y: u32, avail_w: u32, ctx: &mut LayoutOut) -> (u32, Vec<DisplayItem>) {
    let margin = style.margin;
    let box_x = x + margin;
    let box_y = y + margin;
    let w = node
        .attr("width")
        .and_then(|v| v.parse::<u32>().ok())
        .or(style.width)
        .unwrap_or(300)
        .min(avail_w.saturating_sub(margin * 2).max(1));
    let h = node.attr("height").and_then(|v| v.parse::<u32>().ok()).or(style.height).unwrap_or(150);
    let id = node.attr("id").unwrap_or("").to_string();
    let canvas_idx = ctx.canvases.len();
    ctx.canvases.push(CanvasSurface::new(w, h));
    ctx.canvas_ids.push(id);
    (margin * 2 + h, vec![DisplayItem::Canvas { x: box_x, y: box_y, w, h, canvas: canvas_idx }])
}

fn layout_input(
    node: &Node,
    style: &Style,
    x: u32,
    y: u32,
    avail_w: u32,
    metrics: Metrics,
    form: Option<usize>,
    ctx: &mut LayoutOut,
) -> (u32, Vec<DisplayItem>) {
    let margin = style.margin;
    let box_x = x + margin;
    let box_y = y + margin;
    let w = style.width.unwrap_or(metrics.char_w * 24).min(avail_w.saturating_sub(margin * 2).max(1));
    let h = style.height.unwrap_or(metrics.line_h + metrics.line_h / 2);
    let input_type = match node.attr("type").unwrap_or("text") {
        "password" => InputKind::Password,
        _ => InputKind::Text,
    };
    let input_idx = ctx.inputs.len();
    ctx.inputs.push(InputRef {
        form,
        name: node.attr("name").unwrap_or("").to_string(),
        input_type,
        placeholder: node.attr("placeholder").unwrap_or("").to_string(),
        value: node.attr("value").unwrap_or("").to_string(),
    });
    (
        margin * 2 + h,
        vec![DisplayItem::Input { x: box_x, y: box_y, w, h, input: input_idx, background: style.background, color: style.color }],
    )
}

fn layout_button(
    dom: &Dom,
    idx: usize,
    style: &Style,
    x: u32,
    y: u32,
    avail_w: u32,
    metrics: Metrics,
    form: Option<usize>,
) -> (u32, Vec<DisplayItem>) {
    let margin = style.margin;
    let box_x = x + margin;
    let box_y = y + margin;
    let mut text = String::new();
    collect_button_text(dom, idx, &mut text);
    let w = style
        .width
        .unwrap_or(metrics.char_w * (text.chars().count() as u32 + 4))
        .min(avail_w.saturating_sub(margin * 2).max(1));
    let h = style.height.unwrap_or(metrics.line_h + metrics.line_h / 2);
    (
        margin * 2 + h,
        vec![DisplayItem::Button { x: box_x, y: box_y, w, h, text, form, background: style.background, color: style.color }],
    )
}

fn collect_button_text(dom: &Dom, idx: usize, out: &mut String) {
    let node = &dom.nodes[idx];
    if node.tag == Tag::Text {
        out.push_str(&node.text);
    }
    for &c in &node.children {
        collect_button_text(dom, c, out);
    }
}

// ── Inline flow ──────────────────────────────────────────────────────────

enum InlineToken {
    Word {
        text: String,
        color: Option<u32>,
        bold: bool,
        heading: bool,
        link: Option<u16>,
        font_size: Option<u32>,
        font_family: Option<String>,
    },
    /// Marks that the following Word has no space before it (source text
    /// touched with no whitespace across an inline-element boundary).
    Glue,
    Break,
    /// A `<canvas>` sized in whole character cells (rounded up) so it can
    /// take a slot in the same character-grid wrap this engine uses for
    /// text -- lets a small icon sit beside a word instead of always
    /// forcing a block-level break before and after it.
    Canvas { canvas_idx: usize, w: u32, h: u32 },
}

#[allow(clippy::too_many_arguments)]
fn flatten_inline(
    dom: &Dom,
    styles: &[Style],
    idx: usize,
    color: Option<u32>,
    bold: bool,
    link: Option<u16>,
    heading: bool,
    font_size: Option<u32>,
    font_family: Option<String>,
    last_ends_ws: &mut bool,
    out: &mut Vec<InlineToken>,
    ctx: &mut LayoutOut,
) {
    let node = &dom.nodes[idx];
    match node.tag {
        Tag::Text => {
            let t = &node.text;
            if t.is_empty() {
                return;
            }
            let starts_ws = t.starts_with(' ');
            let ends_ws = t.ends_with(' ') || t.trim().is_empty();
            let mut first = true;
            for w in t.split_ascii_whitespace() {
                let glue = first && !starts_ws && !*last_ends_ws;
                if glue {
                    out.push(InlineToken::Glue);
                }
                out.push(InlineToken::Word {
                    text: w.to_string(),
                    color,
                    bold,
                    heading,
                    link,
                    font_size,
                    font_family: font_family.clone(),
                });
                first = false;
            }
            *last_ends_ws = ends_ws;
        },
        Tag::Br => {
            out.push(InlineToken::Break);
            *last_ends_ws = true;
        },
        Tag::Canvas => {
            let style = &styles[idx];
            let w = node.attr("width").and_then(|v| v.parse::<u32>().ok()).or(style.width).unwrap_or(300);
            let h = node.attr("height").and_then(|v| v.parse::<u32>().ok()).or(style.height).unwrap_or(150);
            let id = node.attr("id").unwrap_or("").to_string();
            let canvas_idx = ctx.canvases.len();
            ctx.canvases.push(CanvasSurface::new(w, h));
            ctx.canvas_ids.push(id);
            out.push(InlineToken::Canvas { canvas_idx, w, h });
            *last_ends_ws = false;
        },
        Tag::A => {
            let href = node.attr("href").unwrap_or("").to_string();
            let link_idx = if !href.is_empty() {
                ctx.links.push(Link { href });
                Some((ctx.links.len() - 1) as u16)
            } else {
                link
            };
            let c = styles[idx].color.or(color);
            let bd = styles[idx].bold || bold;
            let fs = styles[idx].font_size.or(font_size);
            let ff = styles[idx].font_family.clone().or_else(|| font_family.clone());
            for &ch in &node.children {
                flatten_inline(dom, styles, ch, c, bd, link_idx, heading, fs, ff.clone(), last_ends_ws, out, ctx);
            }
        },
        Tag::B | Tag::I | Tag::Span => {
            let c = styles[idx].color.or(color);
            let bd = styles[idx].bold || bold;
            let fs = styles[idx].font_size.or(font_size);
            let ff = styles[idx].font_family.clone().or_else(|| font_family.clone());
            for &ch in &node.children {
                flatten_inline(dom, styles, ch, c, bd, link, heading, fs, ff.clone(), last_ends_ws, out, ctx);
            }
        },
        _ => {
            for &ch in &node.children {
                flatten_inline(dom, styles, ch, color, bold, link, heading, font_size, font_family.clone(), last_ends_ws, out, ctx);
            }
        },
    }
}

type RunStyle = (Option<u32>, bool, bool, Option<u16>, Option<u32>, Option<String>);

fn flush_run(items: &mut Vec<DisplayItem>, run: &mut String, run_style: Option<RunStyle>, run_x: u32, y: u32) {
    if run.is_empty() {
        return;
    }
    if let Some((color, bold, heading, link, font_size, font_family)) = run_style {
        items.push(DisplayItem::Text {
            x: run_x,
            y,
            text: core::mem::take(run),
            color,
            bold,
            heading,
            link,
            font_size,
            font_family,
        });
    } else {
        run.clear();
    }
}

/// Word-wrap `tokens` within `avail_w` pixels at `metrics`, starting at
/// `(x, y)`. Returns the total height consumed and the painted text runs
/// (consecutive same-style words on one line are coalesced into one
/// `DisplayItem::Text`).
fn layout_inline_tokens(tokens: &[InlineToken], x: u32, y: u32, avail_w: u32, metrics: Metrics) -> (u32, Vec<DisplayItem>) {
    let mut items = Vec::new();
    let char_w = metrics.char_w.max(1);
    let max_chars = (avail_w / char_w).max(1);
    let mut cx: u32 = 0;
    let mut cy = y;
    let mut any = false;

    let mut run = String::new();
    let mut run_style: Option<RunStyle> = None;
    let mut run_x: u32 = 0;

    let n = tokens.len();
    let mut i = 0usize;
    while i < n {
        match &tokens[i] {
            InlineToken::Break => {
                flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
                cy += metrics.line_h;
                cx = 0;
                any = true;
                i += 1;
            },
            InlineToken::Glue => {
                i += 1;
            },
            InlineToken::Word { text, color, bold, heading, link, font_size, font_family } => {
                let is_glued = i > 0 && matches!(tokens[i - 1], InlineToken::Glue);
                let word_len = text.chars().count() as u32;
                let need = if is_glued || cx == 0 { word_len } else { word_len + 1 };
                if cx > 0 && cx + need > max_chars {
                    flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
                    cy += metrics.line_h;
                    cx = 0;
                }
                let sep_needed = !(cx == 0 || is_glued);
                let style_key: RunStyle = (*color, *bold, *heading, *link, *font_size, font_family.clone());
                let changed = match &run_style {
                    Some(prev) => prev != &style_key,
                    None => true,
                };
                if changed {
                    flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
                    run_x = cx;
                    run_style = Some(style_key);
                }
                if sep_needed {
                    run.push(' ');
                }
                run.push_str(text);
                cx += if sep_needed { word_len + 1 } else { word_len };
                any = true;
                i += 1;
            },
            InlineToken::Canvas { canvas_idx, w, h } => {
                let cells = (w + char_w - 1) / char_w;
                if cx > 0 && cx + cells > max_chars {
                    flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
                    cy += metrics.line_h;
                    cx = 0;
                }
                flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
                items.push(DisplayItem::Canvas { x: x + cx * char_w, y: cy, w: *w, h: *h, canvas: *canvas_idx });
                cx += cells;
                any = true;
                i += 1;
            },
        }
    }
    flush_run(&mut items, &mut run, run_style.take(), x + run_x * char_w, cy);
    let height = if any { (cy - y) + metrics.line_h } else { 0 };
    (height, items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{css, dom};

    fn run(html: &[u8], w: u32) -> LayoutResult {
        let d = dom::parse(html);
        let s = css::cascade(&d);
        layout_document(&d, &s, w, Metrics { char_w: 8, line_h: 14 })
    }

    fn rects(r: &LayoutResult, color: u32) -> Vec<(u32, u32, u32, u32)> {
        r.items
            .iter()
            .filter_map(|i| if let DisplayItem::Rect { x, y, w, h, color: c } = i { if *c == color { Some((*x, *y, *w, *h)) } else { None } } else { None })
            .collect()
    }

    #[test]
    fn max_width_with_auto_margin_centers_the_box() {
        let r = run(b"<body style=\"margin:0\"><div style=\"max-width:400px;margin:0 auto;background:#ff0000\"><p>x</p></div></body>", 1000);
        let bg = rects(&r, 0xff0000);
        assert_eq!(bg.len(), 1);
        assert_eq!((bg[0].0, bg[0].2), (300, 400));
    }

    #[test]
    fn border_is_drawn_outside_the_padding() {
        let r = run(b"<body style=\"margin:0\"><div style=\"margin:0;width:100px;padding:10px;border:2px solid #00ff00\"></div></body>", 1000);
        let edges = rects(&r, 0x00ff00);
        assert_eq!(edges.len(), 4);
        // top edge spans content + padding + border on both sides
        assert_eq!(edges[0], (0, 0, 124, 2));
    }

    #[test]
    fn grid_fills_columns_and_stretches_rows() {
        let html = b"<body style=\"margin:0\"><div style=\"margin:0;display:grid;grid-template-columns:repeat(auto-fill, minmax(300px, 1fr));gap:20px\">\
            <div style=\"margin:0;background:#0000ff\"><p>a</p></div>\
            <div style=\"margin:0;background:#0000ff\"><p>b</p><p>c</p><p>d</p></div>\
            <div style=\"margin:0;background:#0000ff\"><p>e</p></div>\
            <div style=\"margin:0;background:#0000ff\"><p>f</p></div></div></body>";
        // 980 px: (980 + 20) / (300 + 20) = 3 columns of 313 px.
        let cells = rects(&run(html, 980), 0x0000ff);
        assert_eq!(cells.len(), 4);
        assert_eq!(cells[0].2, 313);
        assert_eq!(cells[1].0, 333);
        // first row stretched to its tallest cell, second row starts one gap below it
        assert_eq!(cells[0].3, cells[1].3);
        assert_eq!(cells[2].3, cells[1].3);
        assert_eq!(cells[3].0, 0);
        assert_eq!(cells[3].1, cells[0].3 + 20);
    }

    #[test]
    fn wraps_text_within_width() {
        let r = run(b"<body><p>one two three four five six seven eight</p></body>", 8 * 10);
        let text_items: Vec<_> = r.items.iter().filter(|i| matches!(i, DisplayItem::Text { .. })).collect();
        assert!(text_items.len() > 1, "expected wrapping to produce multiple text runs, got {}", text_items.len());
    }

    #[test]
    fn glued_inline_elements_touch_without_space() {
        let r = run(b"<body><p>foo<b>bar</b></p></body>", 800);
        let texts: Vec<String> = r
            .items
            .iter()
            .filter_map(|i| if let DisplayItem::Text { text, .. } = i { Some(text.clone()) } else { None })
            .collect();
        let joined = texts.concat();
        assert_eq!(joined, "foobar");
    }

    #[test]
    fn separated_inline_elements_keep_one_space() {
        let r = run(b"<body><p>foo <b>bar</b> baz</p></body>", 800);
        let texts: Vec<String> = r
            .items
            .iter()
            .filter_map(|i| if let DisplayItem::Text { text, .. } = i { Some(text.clone()) } else { None })
            .collect();
        let joined = texts.join("");
        assert_eq!(joined, "foo bar baz");
    }

    #[test]
    fn block_children_stack_vertically() {
        let r = run(b"<body><div>a</div><div>b</div></body>", 800);
        let ys: Vec<u32> = r
            .items
            .iter()
            .filter_map(|i| if let DisplayItem::Text { y, .. } = i { Some(*y) } else { None })
            .collect();
        assert_eq!(ys.len(), 2);
        assert!(ys[1] > ys[0], "second div should be laid out below the first: {:?}", ys);
    }

    #[test]
    fn small_canvas_sits_on_the_same_line_as_following_text() {
        let r = run(b"<body><p><canvas id=\"icon\" width=\"14\" height=\"14\"></canvas> <a href=\"/x\">Cosmic Sour Belts</a></p></body>", 800);
        let canvas_y = r
            .items
            .iter()
            .find_map(|i| if let DisplayItem::Canvas { y, .. } = i { Some(*y) } else { None })
            .expect("expected a canvas display item");
        let text_y = r
            .items
            .iter()
            .find_map(|i| if let DisplayItem::Text { y, .. } = i { Some(*y) } else { None })
            .expect("expected a text display item");
        assert_eq!(canvas_y, text_y, "icon and the text after it should be on the same line, not forced onto separate lines");
    }

    #[test]
    fn canvas_allocates_a_real_surface_of_requested_size() {
        let r = run(b"<body><canvas id=\"c\" width=\"64\" height=\"32\"></canvas></body>", 800);
        assert_eq!(r.canvases.len(), 1);
        assert_eq!(r.canvases[0].w, 64);
        assert_eq!(r.canvases[0].h, 32);
        assert_eq!(r.canvas_ids[0], "c");
    }

    #[test]
    fn form_inputs_are_tagged_with_their_enclosing_form_index() {
        let r = run(
            b"<body><form action=\"/login\" method=\"post\"><input type=\"text\" name=\"username\"><input type=\"password\" name=\"password\"><button>Log In</button></form></body>",
            800,
        );
        assert_eq!(r.forms.len(), 1);
        assert_eq!(r.forms[0].action, "/login");
        assert_eq!(r.forms[0].method, "post");
        assert_eq!(r.inputs.len(), 2);
        assert_eq!(r.inputs[0].name, "username");
        assert_eq!(r.inputs[0].input_type, crate::InputKind::Text);
        assert_eq!(r.inputs[0].form, Some(0));
        assert_eq!(r.inputs[1].name, "password");
        assert_eq!(r.inputs[1].input_type, crate::InputKind::Password);
        assert_eq!(r.inputs[1].form, Some(0));

        let button = r.items.iter().find(|i| matches!(i, DisplayItem::Button { .. }));
        match button {
            Some(DisplayItem::Button { text, form, .. }) => {
                assert_eq!(text, "Log In");
                assert_eq!(*form, Some(0));
            },
            _ => panic!("expected a button display item"),
        }
    }

    #[test]
    fn inputs_outside_any_form_have_no_form_index() {
        let r = run(b"<body><input type=\"text\" name=\"q\"></body>", 800);
        assert_eq!(r.inputs.len(), 1);
        assert_eq!(r.inputs[0].form, None);
    }

    #[test]
    fn explicit_width_and_background_produce_a_sized_rect() {
        let r = run(b"<body><div style=\"width:100px;height:40px;background:#ff0000\"></div></body>", 800);
        let rect = r.items.iter().find(|i| matches!(i, DisplayItem::Rect { .. }));
        match rect {
            Some(DisplayItem::Rect { w, h, color, .. }) => {
                assert_eq!(*w, 100);
                assert_eq!(*h, 40);
                assert_eq!(*color, 0xFF0000);
            },
            _ => panic!("expected a background rect"),
        }
    }

    #[test]
    fn font_size_and_family_reach_the_text_display_item() {
        let r = run(b"<body><style>h1{font-size:32px;font-family:Orbitron}</style><h1>Hi</h1></body>", 800);
        let text = r.items.iter().find(|i| matches!(i, DisplayItem::Text { .. }));
        match text {
            Some(DisplayItem::Text { font_size, font_family, heading, .. }) => {
                assert_eq!(*font_size, Some(32));
                assert_eq!(*font_family, Some("orbitron".to_string()));
                assert!(*heading);
            },
            _ => panic!("expected a text item"),
        }
    }

    #[test]
    fn font_family_does_not_leak_to_unstyled_siblings() {
        let r = run(b"<body><style>#a{font-family:Orbitron}</style><p id=\"a\">x</p><p>y</p></body>", 800);
        let families: Vec<Option<String>> = r
            .items
            .iter()
            .filter_map(|i| if let DisplayItem::Text { font_family, .. } = i { Some(font_family.clone()) } else { None })
            .collect();
        assert_eq!(families, vec![Some("orbitron".to_string()), None]);
    }

    #[test]
    fn link_gets_an_index_and_href_is_recorded() {
        let r = run(b"<body><a href=\"http://example.com\">go</a></body>", 800);
        assert_eq!(r.links.len(), 1);
        assert_eq!(r.links[0].href, "http://example.com");
        let has_link = r.items.iter().any(|i| matches!(i, DisplayItem::Text { link: Some(0), .. }));
        assert!(has_link, "expected the text run to carry link index 0");
    }

    #[test]
    fn empty_block_contributes_no_height() {
        let r = run(b"<body></body>", 800);
        assert_eq!(r.height, 0);
        assert!(r.items.is_empty());
    }
}
