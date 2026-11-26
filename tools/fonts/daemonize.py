"""Daemonize: turn a hairline font into a Daemon-style monoline font.

Daemon.otf (LingStationX) is monoline: one stroke weight (~90 units at 1000 upm), round ends,
capitals 750 tall, small letters 500 tall, ~100 units between letters. A font's thinnest weight
(Noto at wght=100) is close to a centre line; growing that outline by half of Daemon's stroke with
round joins (a Minkowski sum with a disc) gives every glyph Daemon's even, round-ended stroke.

    daemonize.py <src.ttf> <out.ttf> [codepoint ranges]  -- used as a module by build_font.py
"""
import math

import pyclipper
import pathops
from fontTools.pens.basePen import BasePen
from fontTools.pens.ttGlyphPen import TTGlyphPen

STROKE = 90.0          # Daemon's stroke, font units
SCALE_CLIP = 16.0      # pyclipper works on integers: keep 1/16 unit precision
FLATTEN = 6            # segments per curve (when a curve is not squared)
SQUARE = 0.72          # 0 = keep curves round; 0..1 = pull each curve toward the corner of its tangents (Daemon's boxy forms)


class PolyPen(BasePen):
    """Collects a glyph as closed polygons, with an affine transform. Runs of curves are cut into
    pieces that each turn about a quarter and, with SQUARE > 0, each piece is drawn as a chamfered
    corner (straight lines toward where its end tangents meet): round letters become Daemon's boxes."""

    def __init__(self, glyphset, xform):
        super().__init__(glyphset)
        self.xform = xform
        self.polys = []
        self.cur = []
        self.run = []          # sampled points of the current run of curves (font space)

    def _pt(self, p):
        a, b, c, d, e, f = self.xform
        return (a * p[0] + c * p[1] + e, b * p[0] + d * p[1] + f)

    def _flush(self):
        run = self.run
        self.run = []
        if len(run) < 2:
            return
        if SQUARE <= 0:
            self.cur.extend(self._pt(p) for p in run[1:])
            return
        # cut the run at its extremes (where it runs exactly horizontal or vertical): a stroke's two
        # edges are parallel curves with the same extremes, so both get the same box corners
        cuts = [0]
        for i in range(1, len(run) - 1):
            dx0, dy0 = run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]
            dx1, dy1 = run[i + 1][0] - run[i][0], run[i + 1][1] - run[i][1]
            if (dx0 > 0) != (dx1 > 0) and abs(dx0) + abs(dx1) > 1e-9 or (dy0 > 0) != (dy1 > 0) and abs(dy0) + abs(dy1) > 1e-9:
                if i - cuts[-1] >= 2:
                    cuts.append(i)
        cuts.append(len(run) - 1)
        for c0, c1 in zip(cuts, cuts[1:]):
            self._square_piece(run, c0, c1)

    def _square_piece(self, run, i0, i1):
        p0, p3 = run[i0], run[i1]
        t0 = run[min(i0 + 1, i1)]
        t1 = run[max(i1 - 1, i0)]
        d0 = (t0[0] - p0[0], t0[1] - p0[1])
        d1 = (p3[0] - t1[0], p3[1] - t1[1])
        den = d0[0] * d1[1] - d0[1] * d1[0]
        l0, l1 = math.hypot(*d0), math.hypot(*d1)
        span = math.hypot(p3[0] - p0[0], p3[1] - p0[1])
        ok = l0 > 1e-6 and l1 > 1e-6 and abs(den) > 0.25 * l0 * l1 and span > 1e-6
        if ok:
            u = ((p3[0] - p0[0]) * d1[1] - (p3[1] - p0[1]) * d1[0]) / den
            cx, cy = p0[0] + d0[0] * u, p0[1] + d0[1] * u
            ok = u > 0 and math.hypot(cx - p0[0], cy - p0[1]) < 1.2 * span and math.hypot(cx - p3[0], cy - p3[1]) < 1.2 * span
        if not ok:
            self.cur.extend(self._pt(p) for p in run[i0 + 1:i1 + 1])
            return
        k = SQUARE
        self.cur.append(self._pt((p0[0] + (cx - p0[0]) * k, p0[1] + (cy - p0[1]) * k)))
        self.cur.append(self._pt((p3[0] + (cx - p3[0]) * k, p3[1] + (cy - p3[1]) * k)))
        self.cur.append(self._pt(p3))

    def _moveTo(self, p):
        self._flush()
        self.cur = [self._pt(p)]
        self._last = p

    def _lineTo(self, p):
        self._flush()
        self.cur.append(self._pt(p))
        self._last = p

    def _sample(self, fn):
        if not self.run:
            self.run = [self._last]
        for i in range(1, 6):
            self.run.append(fn(i / 5))

    def _curveToOne(self, p1, p2, p3):
        p0 = self._last
        self._sample(lambda t: ((1 - t) ** 3 * p0[0] + 3 * (1 - t) ** 2 * t * p1[0] + 3 * (1 - t) * t * t * p2[0] + t ** 3 * p3[0],
                                (1 - t) ** 3 * p0[1] + 3 * (1 - t) ** 2 * t * p1[1] + 3 * (1 - t) * t * t * p2[1] + t ** 3 * p3[1]))
        self._last = p3

    def _qCurveToOne(self, p1, p2):
        p0 = self._last
        self._sample(lambda t: ((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
                                (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]))
        self._last = p2

    def _closePath(self):
        self._flush()
        if len(self.cur) >= 3:
            self.polys.append(self.cur)
        self.cur = []

    _endPath = _closePath


def simplify(poly, tol):
    """Ramer-Douglas-Peucker on a closed polygon."""
    if len(poly) < 8:
        return poly

    def rdp(pts):
        if len(pts) < 3:
            return pts
        (x0, y0), (x1, y1) = pts[0], pts[-1]
        dx, dy = x1 - x0, y1 - y0
        n = math.hypot(dx, dy) or 1e-9
        best, bi = -1.0, 0
        for i in range(1, len(pts) - 1):
            x, y = pts[i]
            dist = abs(dy * x - dx * y + x1 * y0 - y1 * x0) / n
            if dist > best:
                best, bi = dist, i
        if best <= tol:
            return [pts[0], pts[-1]]
        left = rdp(pts[: bi + 1])
        return left[:-1] + rdp(pts[bi:])

    half = len(poly) // 2
    a = rdp(poly[: half + 1])
    b = rdp(poly[half:] + [poly[0]])
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else poly


def stroke_polys(polys, grow):
    """The polygons grown by `grow` units with round joins, overlaps merged."""
    if not polys:
        return []
    co = pyclipper.PyclipperOffset(arc_tolerance=4.0 * SCALE_CLIP)
    for p in polys:
        co.AddPath([(round(x * SCALE_CLIP), round(y * SCALE_CLIP)) for x, y in p], pyclipper.JT_ROUND, pyclipper.ET_CLOSEDPOLYGON)
    try:
        out = co.Execute(grow * SCALE_CLIP)
    except pyclipper.ClipperException:
        return []
    return [[(x / SCALE_CLIP, y / SCALE_CLIP) for x, y in p] for p in out]


def to_ttglyph(polys, tol=4.0):
    """Polygons -> a clean TrueType glyph (overlaps removed, directions fixed)."""
    path = pathops.Path()
    pen = path.getPen()
    for p in polys:
        p = simplify(p, tol)
        if len(p) < 3:
            continue
        pen.moveTo((round(p[0][0]), round(p[0][1])))
        for x, y in p[1:]:
            pen.lineTo((round(x), round(y)))
        pen.closePath()
    try:
        path.simplify(fix_winding=True, keep_starting_points=False)
    except pathops.PathOpsError:
        pass
    tt = TTGlyphPen(None)
    path.draw(tt)
    return tt.glyph()


def daemonize_glyph(glyphset, gname, xform, thin_stem):
    """One glyph of the hairline font in Daemon's stroke. Returns (ttglyph, xmin, xmax) or None."""
    pp = PolyPen(glyphset, xform)
    glyphset[gname].draw(pp)
    if not pp.polys:
        return None
    grow = max(0.0, (STROKE - thin_stem) / 2.0)
    polys = stroke_polys(pp.polys, grow)
    if not polys:
        return None
    xs = [x for p in polys for x, _ in p]
    return polys, min(xs), max(xs)
