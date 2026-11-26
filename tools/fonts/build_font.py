"""Build Daemon Sans and Daemon Unicode: every script Ling speaks, in Daemon's construction.

    build_font.py <noto-dir> <Daemon.otf> <out-dir>

Each source is a Noto variable font taken at its thinnest weight (a near centre line), squared
(curves pulled into chamfered box corners) and re-stroked with a round pen at Daemon's weight, then
fitted to Daemon's metrics (capitals 750, stroke 90, ~100 units between Latin letters).
  Daemon Sans     readable Latin / Greek / Cyrillic ... all in the Daemon style
  Daemon Unicode  the same, but ASCII (and anything else Daemon.otf has) is Daemon's own alphabet
"""
import multiprocessing as mp
import os
import sys
import time

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import daemonize as dz  # noqa: E402

CAP = 750.0           # Daemon's capital height
GAP = 100.0           # Daemon's space between letters (left bearing 0, right 100)
ASC, DESC = 1000, -300


def euc_rows(codec, lead_lo, lead_hi):
    """The characters of a two-byte EUC set's rows (GB2312 / JIS X 0208 hanzi / kanji rows)."""
    out = set()
    for a in range(lead_lo, lead_hi + 1):
        for b in range(0xA1, 0xFF):
            try:
                ch = bytes([a, b]).decode(codec)
            except UnicodeDecodeError:
                continue
            if len(ch) == 1:
                out.add(ord(ch))
    return out


def ranges(*rs):
    out = set()
    for a, b in rs:
        out.update(range(a, b + 1))
    return out


# (file, stroke, latin_spacing, scale_key, which code points: None = everything the font maps)
SOURCES = [
    ('NotoSans[wdth,wght].ttf', 90.0, True, 'latin', None),
    ('NotoSansArabic[wdth,wght].ttf', 84.0, False, 'latin', None),
    ('NotoSansHebrew[wdth,wght].ttf', 88.0, False, 'latin', None),
    ('NotoSansDevanagari[wdth,wght].ttf', 76.0, False, 'latin', None),
    ('NotoSansThai[wdth,wght].ttf', 78.0, False, 'latin', None),
    ('NotoSansJP[wght].ttf', 74.0, False, 'cjk', 'kana'),
    ('NotoSansKR[wght].ttf', 70.0, False, 'cjk', 'hangul'),
    ('NotoSansSC[wght].ttf', 58.0, False, 'cjk', 'hanzi'),
    ('NotoSansJP[wght].ttf', 58.0, False, 'cjk', 'kanji'),
]


def wanted(kind):
    if kind == 'kana':
        return ranges((0x3000, 0x303F), (0x3040, 0x30FF), (0x31F0, 0x31FF), (0xFF01, 0xFF9F))
    if kind == 'hangul':
        return ranges((0xAC00, 0xD7A3), (0x1100, 0x11FF), (0x3130, 0x318F))
    if kind == 'hanzi':
        return euc_rows('gb2312', 0xB0, 0xF7)
    if kind == 'kanji':
        return euc_rows('euc_jp', 0xB0, 0xF4)
    return None


def thin_instance(src_path, out_path):
    if os.path.exists(out_path):
        return
    f = TTFont(src_path)
    axes = {a.axisTag: a for a in f['fvar'].axes}
    loc = {'wght': axes['wght'].minValue}
    if 'wdth' in axes:
        loc['wdth'] = 100
    inst = instancer.instantiateVariableFont(f, loc)
    inst.save(out_path)


def measure(font, ch, axis):
    gs = font.getGlyphSet()
    g = font.getBestCmap().get(ord(ch))
    if g is None:
        return None
    bp = BoundsPen(gs)
    gs[g].draw(bp)
    if not bp.bounds:
        return None
    x0, y0, x1, y1 = bp.bounds
    return (x1 - x0) if axis == 'x' else (y1 - y0)


# ── workers ──

_W = {}


def _init(path, stroke, scale, stem, latin_spacing):
    f = TTFont(path)
    _W.update(font=f, gs=f.getGlyphSet(), hmtx=f['hmtx'], stroke=stroke, scale=scale, stem=stem, latin=latin_spacing)


def _work(item):
    cp, gname = item
    f = _W['font']
    s = _W['scale']
    stroke = _W['stroke']
    stem = _W['stem'] * s
    adv0 = _W['hmtx'][gname][0] * s
    grow = max(0.0, (stroke - stem) / 2.0)
    xform = (s, 0, 0, s, 0, grow)
    old = dz.STROKE
    dz.STROKE = stroke
    try:
        r = dz.daemonize_glyph(_W['gs'], gname, xform, stem)
    except Exception:
        r = None
    dz.STROKE = old
    if r is None:
        return cp, None, int(round(adv0)), 0
    polys, x0, x1 = r
    if _W['latin'] and adv0 > 0:
        # Daemon's spacing: ink from x = 0, GAP to the next letter
        polys = [[(x - x0, y) for x, y in p] for p in polys]
        adv = int(round(x1 - x0 + GAP))
    else:
        # keep the design's own spacing (joined scripts, marks, CJK em boxes), widened by the stroke
        polys = [[(x + grow, y) for x, y in p] for p in polys]
        adv = int(round(adv0 + 2 * grow)) if adv0 > 0 else 0
    g = dz.to_ttglyph(polys)
    return cp, g, adv, 0


def main():
    noto, daemon_path, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    work = os.path.join(out_dir, 'thin')
    os.makedirs(work, exist_ok=True)
    t0 = time.time()

    # the Latin scale: Noto Sans Thin capitals -> Daemon's 750 (outer edge, after the stroke)
    thin_paths = {}
    for fname, *_ in SOURCES:
        if fname in thin_paths:
            continue
        p = os.path.join(work, fname.replace('[', '_').replace(']', '').replace(',', '_'))
        thin_instance(os.path.join(noto, fname), p)
        thin_paths[fname] = p
    print('thin instances', round(time.time() - t0, 1), 's', flush=True)
    latin = TTFont(thin_paths['NotoSans[wdth,wght].ttf'])
    lstem = measure(latin, 'l', 'x')
    lcap = measure(latin, 'H', 'y')
    s_latin = (CAP - 90.0) / (lcap - lstem)
    print('latin stem', lstem, 'cap', lcap, 'scale', round(s_latin, 4), flush=True)

    glyph_of = {}      # cp -> (glyph, advance)
    for fname, stroke, latin_spacing, scale_key, kind in SOURCES:
        path = thin_paths[fname]
        f = TTFont(path)
        cmap = f.getBestCmap()
        want = wanted(kind)
        if scale_key == 'cjk':
            stem = measure(f, '一', 'y') or 24.0     # the one-stroke ideograph: a hairline's height
            scale = 0.86
        else:
            stem = lstem
            scale = s_latin
        items = [(cp, g) for cp, g in sorted(cmap.items()) if cp not in glyph_of and (want is None or cp in want)]
        t1 = time.time()
        with mp.Pool(initializer=_init, initargs=(path, stroke, scale, stem, latin_spacing)) as pool:
            for cp, g, adv, _ in pool.imap_unordered(_work, items, chunksize=64):
                if g is None:
                    g = TTGlyphPen(None).glyph()
                glyph_of[cp] = (g, adv)
        print('%-36s %6d glyphs %6.1f s' % (fname + (' ' + kind if kind else ''), len(items), time.time() - t1), flush=True)

    daemon = TTFont(daemon_path)
    for family, use_daemon in (('Daemon Sans', False), ('Daemon Unicode', True)):
        glyphs = dict(glyph_of)
        if use_daemon:
            dgs = daemon.getGlyphSet()
            for cp, gname in daemon.getBestCmap().items():
                if cp <= 0x20:
                    continue
                rec = DecomposingRecordingPen(dgs)
                dgs[gname].draw(rec)
                pen = TTGlyphPen(None)
                rec.replay(pen)
                glyphs[cp] = (pen.glyph(), daemon['hmtx'][gname][0])
        order = ['.notdef']
        gl = {'.notdef': notdef_glyph()}
        hm = {'.notdef': (600, 50)}
        cm = {}
        for cp in sorted(glyphs):
            g, adv = glyphs[cp]
            name = 'uni%04X' % cp if cp <= 0xFFFF else 'u%06X' % cp
            order.append(name)
            gl[name] = g
            hm[name] = (max(0, adv), getattr(g, 'xMin', 0) if getattr(g, 'numberOfContours', 0) else 0)
            cm[cp] = name
        fb = FontBuilder(1000, isTTF=True)
        fb.setupGlyphOrder(order)
        fb.setupCharacterMap(cm)
        fb.setupGlyf(gl)
        # left side bearings from the real bounds
        glyf = fb.font['glyf']
        for name in order:
            g = glyf[name]
            g.recalcBounds(glyf)
            hm[name] = (hm[name][0], g.xMin if g.numberOfContours else 0)
        fb.setupHorizontalMetrics(hm)
        fb.setupHorizontalHeader(ascent=ASC, descent=DESC)
        psname = family.replace(' ', '') + '-Regular'
        fb.setupNameTable({
            'familyName': family,
            'styleName': 'Regular',
            'uniqueFontIdentifier': psname + ';1.000',
            'fullName': family + ' Regular',
            'psName': psname,
            'version': 'Version 1.000',
            'copyright': ('Daemon letters by Ling Lin. ' if use_daemon else '') + 'Glyphs derived from the Noto fonts, Copyright The Noto Project Authors (https://github.com/notofonts), restyled after Daemon.',
            'licenseDescription': 'This Font Software is licensed under the SIL Open Font License, Version 1.1.',
            'licenseInfoURL': 'https://openfontlicense.org',
        })
        fb.setupOS2(sTypoAscender=ASC, sTypoDescender=DESC, sTypoLineGap=0, usWinAscent=1100, usWinDescent=350,
                    sxHeight=int(round(536 * s_latin + 90 - lstem * s_latin)), sCapHeight=int(CAP), usWeightClass=400,
                    achVendID='LING', fsType=0)
        fb.setupPost(keepGlyphNames=False)
        out = os.path.join(out_dir, psname.replace('-Regular', '') + '.ttf')
        fb.save(out)
        print('wrote', out, len(order), 'glyphs', round(os.path.getsize(out) / 1e6, 1), 'MB', flush=True)
    print('total', round(time.time() - t0, 1), 's')


def notdef_glyph():
    pen = TTGlyphPen(None)
    pen.moveTo((50, 0)); pen.lineTo((50, 750)); pen.lineTo((550, 750)); pen.lineTo((550, 0)); pen.closePath()
    pen.moveTo((140, 90)); pen.lineTo((140, 660)); pen.lineTo((460, 660)); pen.lineTo((460, 90)); pen.closePath()
    return pen.glyph()


if __name__ == '__main__':
    main()
