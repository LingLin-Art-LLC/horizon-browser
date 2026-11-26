// Horizon's DOM for LingJS, part 4: <canvas> 2-D. Drawing becomes ops Horizon paints with its
// own primitives ("K" in the journal). Nothing drawn can be read back (getImageData answers
// blank pixels, toDataURL "data:,"), so a canvas cannot fingerprint the machine.
(function (G) {
"use strict";
var HZ = G.__hz, J = HZ.J, hide = HZ.hide;
var pending = [];
HZ.flushHooks.push(function () {
  for (var i = 0; i < pending.length; i++) {
    var c = pending[i];
    if (c._ops.length || c._wipe) { J.push("K", c._el._id, c._wipe ? 1 : 0, c._ops); c._ops = []; c._wipe = false; }
  }
  pending = [];
});
function Ctx(el) {
  hide(this, "_el", el); hide(this, "_ops", []); hide(this, "_wipe", false);
  this.canvas = el;
  this._reset();
}
var P = Ctx.prototype;
P._reset = function () {
  hide(this, "_st", []); hide(this, "_m", [1, 0, 0, 1, 0, 0]); hide(this, "_path", []); hide(this, "_circ", null);
  this.fillStyle = "#000"; this.strokeStyle = "#000"; this.lineWidth = 1; this.font = "10px sans-serif"; this.globalAlpha = 1;
  this.textAlign = "start"; this.textBaseline = "alphabetic"; this.lineCap = "butt"; this.lineJoin = "miter"; this.miterLimit = 10;
  this.shadowBlur = 0; this.shadowColor = "transparent"; this.shadowOffsetX = 0; this.shadowOffsetY = 0;
  this.globalCompositeOperation = "source-over"; this.imageSmoothingEnabled = true; this.imageSmoothingQuality = "low";
  this.direction = "inherit"; this.filter = "none"; this.letterSpacing = "0px"; this.fontKerning = "auto";
  this._ops = []; this._wipe = true; this._q();
};
P._q = function () { if (pending.indexOf(this) < 0) pending.push(this); };
P._op = function (o) {
  if (this._ops.length > 12000) { this._ops = []; this._wipe = true; }
  this._ops.push(o); this._q();
};
function col(s) {
  if (s && typeof s === "object" && s._stops) return s._stops.length ? s._stops[0] : "#000";
  if (s && typeof s === "object") return "#888";
  return String(s);
}
P._tx = function (x, y) { var m = this._m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
P._scale = function () { var m = this._m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); };
P._rot = function () { return this._m[1] !== 0 || this._m[2] !== 0; };
P._mul = function (a, b, c, d, e, f) { var m = this._m; this._m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; };
P.save = function () { this._st.push([this.fillStyle, this.strokeStyle, this.lineWidth, this.font, this.globalAlpha, this.textAlign, this.textBaseline, this._m.slice()]); };
P.restore = function () { var s = this._st.pop(); if (!s) return; this.fillStyle = s[0]; this.strokeStyle = s[1]; this.lineWidth = s[2]; this.font = s[3]; this.globalAlpha = s[4]; this.textAlign = s[5]; this.textBaseline = s[6]; this._m = s[7]; };
P.reset = function () { this._reset(); };
P.translate = function (x, y) { this._mul(1, 0, 0, 1, +x, +y); };
P.scale = function (x, y) { this._mul(+x, 0, 0, +y, 0, 0); };
P.rotate = function (a) { var c = Math.cos(a), s = Math.sin(a); this._mul(c, s, -s, c, 0, 0); };
P.transform = function (a, b, c, d, e, f) { this._mul(a, b, c, d, e, f); };
P.setTransform = function (a, b, c, d, e, f) { if (a && typeof a === "object") { this._m = [a.a, a.b, a.c, a.d, a.e, a.f]; return; } this._m = a === undefined ? [1, 0, 0, 1, 0, 0] : [+a, +b, +c, +d, +e, +f]; };
P.resetTransform = function () { this._m = [1, 0, 0, 1, 0, 0]; };
P.getTransform = function () { var m = this._m, d = new G.DOMMatrix(); d.a = m[0]; d.b = m[1]; d.c = m[2]; d.d = m[3]; d.e = m[4]; d.f = m[5]; return d; };
P._rect = function (kind, x, y, w, h) {
  var c = kind === "clear" ? "" : col(kind === "fill" ? this.fillStyle : this.strokeStyle), al = kind === "clear" ? 1 : this.globalAlpha;
  if (this._rot()) {
    var p = [].concat(this._tx(x, y), this._tx(x + w, y), this._tx(x + w, y + h), this._tx(x, y + h));
    if (kind === "stroke") this._op(["lines", p.concat(p[0], p[1]), c, al, this.lineWidth]); else this._op(["poly", p, c, al]);
    return;
  }
  var a = this._tx(x, y), b = this._tx(x + w, y + h);
  var rx = Math.min(a[0], b[0]), ry = Math.min(a[1], b[1]), rw = Math.abs(b[0] - a[0]), rh = Math.abs(b[1] - a[1]);
  var cw = this.canvas.width, ch = this.canvas.height;
  if (kind !== "stroke" && al >= 1 && rx <= 0 && ry <= 0 && rx + rw >= cw && ry + rh >= ch) { this._ops = []; this._wipe = true; if (kind === "clear") { this._q(); return; } }
  this._op([kind === "stroke" ? "srect" : kind === "clear" ? "clear" : "rect", rx, ry, rw, rh, c, al, this.lineWidth]);
};
P.fillRect = function (x, y, w, h) { this._rect("fill", +x, +y, +w, +h); };
P.strokeRect = function (x, y, w, h) { this._rect("stroke", +x, +y, +w, +h); };
P.clearRect = function (x, y, w, h) { this._rect("clear", +x, +y, +w, +h); };
P.beginPath = function () { this._path = []; this._circ = null; };
P._add = function (x, y, mv) { var p = this._tx(x, y); this._path.push(p[0], p[1], mv ? 1 : 0); };
P.moveTo = function (x, y) { this._circ = null; this._add(+x, +y, true); };
P.lineTo = function (x, y) { this._circ = null; this._add(+x, +y, this._path.length === 0); };
P.closePath = function () {
  var p = this._path;
  for (var k = p.length - 3; k >= 0; k -= 3) if (p[k + 2]) { p.push(p[k], p[k + 1], 0); return; }
};
P.rect = function (x, y, w, h) { this._circ = null; this._add(x, y, true); this._add(x + w, y, false); this._add(x + w, y + h, false); this._add(x, y + h, false); this._add(x, y, false); };
P.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
P.arc = function (cx, cy, r, a0, a1, ccw) {
  var full = Math.abs(a1 - a0) >= 6.283, n0 = this._path.length;
  this._circ = full && n0 === 0 && !this._rot() ? [this._tx(cx, cy), r * this._scale()] : null;
  var sw = a1 - a0;
  if (full) sw = ccw ? -6.2831853 : 6.2831853;
  else if (ccw && sw > 0) sw -= 6.2831853 * (Math.floor(sw / 6.2831853) + 1);
  else if (!ccw && sw < 0) sw += 6.2831853 * (Math.floor(-sw / 6.2831853) + 1);
  var steps = Math.max(6, Math.min(64, Math.floor(Math.abs(sw) * Math.max(r, 2) * this._scale() / 4)));
  for (var i = 0; i <= steps; i++) { var a = a0 + sw * i / steps; this._add(cx + Math.cos(a) * r, cy + Math.sin(a) * r, i === 0 && n0 === 0); }
};
P.ellipse = function (cx, cy, rx, ry, rot, a0, a1, ccw) { this.arc(cx, cy, Math.max(rx, ry), a0, a1, ccw); };
P.arcTo = function (x1, y1, x2, y2) { this.lineTo(x1, y1); };
P.quadraticCurveTo = function (cx, cy, x, y) {
  var p = this._path, n = p.length;
  if (!n) { this.moveTo(x, y); return; }
  // through the curve in a few steps (in canvas coordinates: undo the transform of the start)
  var m = this._m, det = m[0] * m[3] - m[1] * m[2] || 1;
  var px = p[n - 3] - m[4], py = p[n - 2] - m[5];
  var sx = (m[3] * px - m[2] * py) / det, sy = (m[0] * py - m[1] * px) / det;
  for (var i = 1; i <= 8; i++) { var t = i / 8, u = 1 - t; this._add(u * u * sx + 2 * u * t * cx + t * t * x, u * u * sy + 2 * u * t * cy + t * t * y, false); }
};
P.bezierCurveTo = function (c1x, c1y, c2x, c2y, x, y) {
  var p = this._path, n = p.length;
  if (!n) { this.moveTo(x, y); return; }
  var m = this._m, det = m[0] * m[3] - m[1] * m[2] || 1;
  var px = p[n - 3] - m[4], py = p[n - 2] - m[5];
  var sx = (m[3] * px - m[2] * py) / det, sy = (m[0] * py - m[1] * px) / det;
  for (var i = 1; i <= 12; i++) { var t = i / 12, u = 1 - t; this._add(u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x, u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y, false); }
};
function subpaths(p) {
  var out = [], cur = [];
  for (var k = 0; k < p.length; k += 3) { if (p[k + 2] && cur.length) { out.push(cur); cur = []; } cur.push(p[k], p[k + 1]); }
  if (cur.length) out.push(cur);
  return out;
}
P.fill = function (path) {
  if (path && path._ops) { this.beginPath(); for (var i = 0; i < path._ops.length; i++) this[path._ops[i][0]].apply(this, path._ops[i].slice(1)); }
  var c = col(this.fillStyle), al = this.globalAlpha;
  if (this._circ) { this._op(["disc", this._circ[0][0], this._circ[0][1], this._circ[1], c, al]); return; }
  var s = subpaths(this._path);
  for (var j = 0; j < s.length; j++) if (s[j].length >= 6) this._op(["poly", s[j], c, al]);
};
P.stroke = function (path) {
  if (path && path._ops) { this.beginPath(); for (var i = 0; i < path._ops.length; i++) this[path._ops[i][0]].apply(this, path._ops[i].slice(1)); }
  var c = col(this.strokeStyle), al = this.globalAlpha, lw = this.lineWidth * this._scale();
  var s = subpaths(this._path);
  for (var j = 0; j < s.length; j++) if (s[j].length >= 4) this._op(["lines", s[j], c, al, lw]);
};
P.clip = function () {};
P.isPointInPath = P.isPointInStroke = function () { return false; };
function fontSize(f) { var m = /(\d+(?:\.\d+)?)(px|pt|em|rem)/.exec(String(f)); if (!m) return 10; var v = +m[1]; return Math.max(4, m[2] === "pt" ? v * 1.333 : m[2] === "px" ? v : v * 16); }
P._text = function (t, x, y, fill) {
  var p = this._tx(+x, +y);
  this._op(["text", p[0], p[1], fontSize(this.font) * this._scale(), col(fill ? this.fillStyle : this.strokeStyle), String(t), this.textAlign, this.textBaseline]);
};
P.fillText = function (t, x, y) { this._text(t, x, y, true); };
P.strokeText = function (t, x, y) { this._text(t, x, y, false); };
// text widths from a plain estimate, the same on every machine (no font fingerprint)
P.measureText = function (t) {
  var sz = fontSize(this.font), w = String(t).length * sz * 0.55;
  return { width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: sz * 0.8, actualBoundingBoxDescent: sz * 0.2, fontBoundingBoxAscent: sz * 0.8, fontBoundingBoxDescent: sz * 0.2, emHeightAscent: sz * 0.8, emHeightDescent: sz * 0.2, alphabeticBaseline: 0, hangingBaseline: sz * 0.8, ideographicBaseline: -sz * 0.2 };
};
function Grad() { hide(this, "_stops", []); }
Grad.prototype.addColorStop = function (o, c) { this._stops.push(String(c)); };
P.createLinearGradient = P.createRadialGradient = P.createConicGradient = function () { return new Grad(); };
P.createPattern = function () { return { setTransform: function () {} }; };
P.drawImage = function () {};
P.setLineDash = function () {}; P.getLineDash = function () { return []; };
P.createImageData = function (w, h) { if (typeof w === "object") { h = w.height; w = w.width; } return new G.ImageData(w, h); };
P.getImageData = function (x, y, w, h) { return new G.ImageData(w, h); };
P.putImageData = function () {};
P.getContextAttributes = function () { return { alpha: true, desynchronized: false, colorSpace: "srgb", willReadFrequently: false }; };
P.drawFocusIfNeeded = function () {};
P.scrollPathIntoView = function () {};
G.CanvasRenderingContext2D = Ctx;
G.CanvasGradient = Grad;
HZ.makeCtx2d = function (el) { return new Ctx(el); };
})(globalThis);
