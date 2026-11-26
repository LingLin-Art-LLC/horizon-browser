//! Procedural pixel-art icons, painted directly into a page's `<canvas>`
//! surfaces after layout.
//!
//! horizon-browser has no image codec by design (see its own README) --
//! `<img>` only ever shows a placeholder box -- so real icons here come
//! from `<canvas id="icon:<kind>:<uid>">` markers in the served HTML
//! (`uid` just needs to be unique within one page; market_server.ling uses
//! its own loop index). This module recognizes that naming convention and
//! draws each recognized `<kind>` procedurally with `CanvasSurface`'s
//! plain rect/circle/line primitives -- no bitmap assets, matching the
//! engine's zero-dependency spirit.

use horizon_browser::{CanvasSurface, Page};

/// Background an icon canvas is cleared to before drawing -- matches the
/// theme's `.card` background (see market_server.ling's `theme_css`) so a
/// small icon blends into the card it sits in rather than showing as a
/// mismatched black square (canvases have no transparency).
const ICON_BG: u32 = 0x0011_141C;

/// Recognize every `icon:<kind>:<uid>` canvas on `page` and paint it.
/// Unrecognized canvas ids (or a page with none) are left untouched.
pub fn paint_icons(page: &mut Page) {
    let kinds: Vec<(usize, String)> = page
        .canvas_ids()
        .iter()
        .enumerate()
        .filter_map(|(i, id)| id.strip_prefix("icon:").and_then(|rest| rest.split(':').next()).map(|k| (i, k.to_string())))
        .collect();
    for (i, kind) in kinds {
        if let Some(surf) = page.canvas_at_mut(i) {
            draw_icon(surf, &kind);
        }
    }
}

fn draw_icon(surf: &mut CanvasSurface, kind: &str) {
    surf.clear(ICON_BG);
    let w = surf.w;
    let h = surf.h;
    match kind {
        "candy" => {
            surf.fill_circle((w / 2) as i32, (h / 2) as i32, (w.min(h) / 2).saturating_sub(1), 0x00FF6FA0);
            surf.fill_circle((w / 2) as i32 - 2, (h / 2) as i32 - 2, 1, 0x00FFFFFF);
        }
        "ice_cream" => {
            fill_triangle(surf, (w / 2) as i32, (h - 1) as i32, (h / 2) as i32, w / 3, 0x00C69B6D);
            surf.fill_circle((w / 2) as i32, (h / 3) as i32, (w / 3).max(2), 0x00FFC0E0);
        }
        "shop" => {
            surf.fill_rect(w / 6, h / 2, (w * 2) / 3, h / 2 - 1, 0x005E5CE6);
            fill_triangle(surf, (w / 2) as i32, (h / 6) as i32, (h / 2) as i32, (w * 3) / 4, 0x00FF9500);
        }
        "tag" => {
            surf.fill_rect(w / 6, h / 4, (w * 2) / 3, h / 2, 0x0034C759);
            surf.fill_circle(((w * 3) / 4) as i32, (h / 2) as i32, 1, ICON_BG);
        }
        "search" => {
            surf.stroke_rect(w / 5, h / 5, (w * 3) / 5, (h * 3) / 5, 0x004FA8FF);
            surf.line(((w * 3) / 4) as i32, ((h * 3) / 4) as i32, (w - 1) as i32, (h - 1) as i32, 0x004FA8FF);
        }
        "lock" => {
            surf.fill_rect(w / 4, h / 2, w / 2, h / 2 - 1, 0x00FFD60A);
            surf.stroke_rect(w / 3, h / 6, w / 3, h / 3, 0x00FFD60A);
        }
        "cart" => {
            surf.fill_rect(w / 6, h / 3, (w * 2) / 3, h / 3, 0x00BF5AF2);
            surf.fill_circle((w / 3) as i32, (h - 2) as i32, 1, 0x00FFFFFF);
            surf.fill_circle(((w * 2) / 3) as i32, (h - 2) as i32, 1, 0x00FFFFFF);
        }
        _ => {}
    }
}

/// A filled isoceles triangle: apex at `(cx, apex_y)`, base at `base_y`
/// (which may be above or below the apex -- the triangle points whichever
/// way base_y is relative to apex_y), `width` pixels wide at the base.
fn fill_triangle(surf: &mut CanvasSurface, cx: i32, apex_y: i32, base_y: i32, width: u32, color: u32) {
    let rows = (base_y - apex_y).unsigned_abs().max(1);
    let step: i32 = if base_y >= apex_y { 1 } else { -1 };
    for i in 0..=rows {
        let frac = i as f32 / rows as f32;
        let row_w = ((width as f32) * frac).round() as i32;
        if row_w <= 0 {
            continue;
        }
        let y = apex_y + step * i as i32;
        if y < 0 {
            continue;
        }
        let x0 = cx - row_w / 2;
        if x0 < 0 {
            continue;
        }
        surf.fill_rect(x0 as u32, y as u32, row_w as u32, 1, color);
    }
}
