// Horizon's DOM for LingJS, part 1: the tree, attributes, selectors, events.
// The page's tree is copied in once (__hz_load) and every read is answered here, inside the
// engine. Writes are applied here and also written to a journal (J) that Horizon applies to its
// own tree (__host("flush", J)) at the end of each run, or before a call that needs the page.
// Nothing in this file reaches the network or the disk.
(function (G) {
"use strict";
var host = G.__host;
var J = [];                      // the journal: op, args ... (flat)
var nextId = 0;                  // the id Horizon will give the next node it makes
var byNum = {};                  // Horizon node id -> node
var version = 0;                 // bumps on every tree change (id index cache)
var idIndex = null, idIndexVer = -1;
var HZ = G.__hz = { J: J, byNum: byNum, flushHooks: [] };

function flush() {
  for (var i = 0; i < HZ.flushHooks.length; i++) HZ.flushHooks[i]();
  if (J.length) { var out = J.slice(); J.length = 0; host("flush", out); }
}
HZ.flush = flush;
function sync(op, a, b, c) {
  flush();
  var r = host(op, a, b, c);
  // a layout on Horizon's side may have made nodes (::before / ::after boxes): new ids follow its count
  if (op === "rect" || op === "pageh" || op === "at" || op === "cstyle") nextId = host("count");
  return r;
}
HZ.sync = sync;

function hide(o, name, v) { Object.defineProperty(o, name, { value: v, writable: true, configurable: true, enumerable: false }); }
function acc(o, name, get, set) { Object.defineProperty(o, name, { get: get, set: set, configurable: true, enumerable: true }); }
HZ.hide = hide; HZ.acc = acc;

// ── entities (attribute values in Horizon's tree are kept as written in the source) ──
var ENT = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", copy: "©", reg: "®", hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»", middot: "·", bull: "•", times: "×", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
function decode(s) {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, function (m, e) {
    if (e.charAt(0) === "#") {
      var n = e.charAt(1) === "x" || e.charAt(1) === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint ? String.fromCodePoint(n) : String.fromCharCode(n) : m;
    }
    return ENT.hasOwnProperty(e) ? ENT[e] : m;
  });
}
function escAttr(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;"); }
function escText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;"); }
HZ.decode = decode;

function parseAttrs(s) {
  var out = [], i = 0, n = s.length;
  while (i < n) {
    var c = s.charAt(i);
    if (c === " " || c === "/" || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
    var st = i;
    while (i < n && " =\t\n\r".indexOf(s.charAt(i)) < 0) i++;
    var name = s.slice(st, i).toLowerCase(), val = "";
    while (i < n && " \t\n\r".indexOf(s.charAt(i)) >= 0) i++;
    if (s.charAt(i) === "=") {
      i++;
      while (i < n && " \t\n\r".indexOf(s.charAt(i)) >= 0) i++;
      var q = s.charAt(i);
      if (q === "\"" || q === "'") { var e = s.indexOf(q, i + 1); if (e < 0) e = n; val = s.slice(i + 1, e); i = e + 1; }
      else { var st2 = i; while (i < n && " \t\n\r".indexOf(s.charAt(i)) < 0) i++; val = s.slice(st2, i); }
    } else if (i < n && " \t\n\r".indexOf(s.charAt(i - 1)) >= 0 && s.charAt(i) !== "") {
      // a flag followed by the next name
    }
    if (name && name.indexOf("<") < 0) {
      var dup = false;
      for (var k = 0; k < out.length; k += 2) if (out[k] === name) { dup = true; break; }
      if (!dup) { out.push(name); out.push(decode(val)); }
    }
  }
  return out;
}
function joinAttrs(a) {
  var s = "";
  for (var k = 0; k < a.length; k += 2) s += (s ? " " : "") + a[k] + "=\"" + escAttr(a[k + 1]) + "\"";
  return s;
}

// ── nodes ──
function EventTarget() {}
function Node() {}
Node.prototype = Object.create(EventTarget.prototype);
Node.ELEMENT_NODE = 1; Node.TEXT_NODE = 3; Node.COMMENT_NODE = 8; Node.DOCUMENT_NODE = 9; Node.DOCUMENT_FRAGMENT_NODE = 11;
Node.DOCUMENT_POSITION_DISCONNECTED = 1; Node.DOCUMENT_POSITION_PRECEDING = 2; Node.DOCUMENT_POSITION_FOLLOWING = 4; Node.DOCUMENT_POSITION_CONTAINS = 8; Node.DOCUMENT_POSITION_CONTAINED_BY = 16;
function CharacterData() {}
CharacterData.prototype = Object.create(Node.prototype);
function Text() { return document.createTextNode(arguments.length ? arguments[0] : ""); }
Text.prototype = Object.create(CharacterData.prototype);
function Comment() { return document.createComment(arguments.length ? arguments[0] : ""); }
Comment.prototype = Object.create(CharacterData.prototype);
function Element() { throw new TypeError("Illegal constructor"); }
Element.prototype = Object.create(Node.prototype);
function HTMLElement() {
  // custom elements: `new MyElement()` (class extends HTMLElement) or the upgrade of one in the page
  var nt = typeof new.target === "function" ? new.target : null;
  if (!nt) throw new TypeError("Illegal constructor");
  if (HZ.upgrading) { var u = HZ.upgrading; HZ.upgrading = null; Object.setPrototypeOf(u, nt.prototype); return u; }
  var tag = HZ.ceTagOf(nt);
  if (!tag) throw new TypeError("Illegal constructor");
  var el = document.createElement(tag, { __noUpgrade: true });
  Object.setPrototypeOf(el, nt.prototype);
  return el;
}
HTMLElement.prototype = Object.create(Element.prototype);
function SVGElement() { throw new TypeError("Illegal constructor"); }
SVGElement.prototype = Object.create(Element.prototype);
function Document() {}
Document.prototype = Object.create(Node.prototype);
function HTMLDocument() {}
HTMLDocument.prototype = Object.create(Document.prototype);
function DocumentFragment() { return document.createDocumentFragment(); }
DocumentFragment.prototype = Object.create(Node.prototype);
function ShadowRoot() { throw new TypeError("Illegal constructor"); }
ShadowRoot.prototype = Object.create(DocumentFragment.prototype);

// HTML<Name>Element constructors, by tag
var TAGS = {
  a: "Anchor", abbr: "", area: "Area", audio: "Audio", b: "", base: "Base", body: "Body", br: "BR", button: "Button",
  canvas: "Canvas", data: "Data", datalist: "DataList", details: "Details", dialog: "Dialog", div: "Div", dl: "DList",
  embed: "Embed", fieldset: "FieldSet", form: "Form", h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", h5: "Heading", h6: "Heading",
  head: "Head", hr: "HR", html: "Html", iframe: "IFrame", img: "Image", input: "Input", label: "Label", legend: "Legend", li: "LI",
  link: "Link", map: "Map", meta: "Meta", meter: "Meter", ol: "OList", object: "Object", optgroup: "OptGroup", option: "Option",
  output: "Output", p: "Paragraph", picture: "Picture", pre: "Pre", progress: "Progress", q: "Quote", blockquote: "Quote",
  script: "Script", select: "Select", slot: "Slot", source: "Source", span: "Span", style: "Style", table: "Table",
  tbody: "TableSection", thead: "TableSection", tfoot: "TableSection", td: "TableCell", th: "TableCell", tr: "TableRow",
  template: "Template", textarea: "TextArea", time: "Time", title: "Title", track: "Track", ul: "UList", video: "Video", caption: "TableCaption", col: "TableCol", colgroup: "TableCol"
};
var CTORS = {};
function mkCtor(name, parent) {
  if (CTORS[name]) return CTORS[name];
  var f = function () { throw new TypeError("Illegal constructor"); };
  try { Object.defineProperty(f, "name", { value: name }); } catch (e) {}
  f.prototype = Object.create(parent.prototype);
  hide(f.prototype, "constructor", f);
  CTORS[name] = f; G[name] = f;
  return f;
}
var HTMLMediaElement = mkCtor("HTMLMediaElement", HTMLElement);
var HTMLUnknownElement = mkCtor("HTMLUnknownElement", HTMLElement);
for (var tg in TAGS) {
  var nm = TAGS[tg];
  if (nm) mkCtor("HTML" + nm + "Element", nm === "Audio" || nm === "Video" ? HTMLMediaElement : HTMLElement);
}
function protoFor(tag) {
  if (tag.indexOf("-") > 0) return HTMLElement.prototype;
  var nm = TAGS[tag];
  if (nm === undefined) return SVGTAGS[tag] ? SVGElement.prototype : HTMLUnknownElement.prototype;
  return nm ? CTORS["HTML" + nm + "Element"].prototype : HTMLElement.prototype;
}
var SVGTAGS = { svg: 1, path: 1, g: 1, circle: 1, rect: 1, line: 1, polyline: 1, polygon: 1, ellipse: 1, use: 1, defs: 1, symbol: 1, text: 1, tspan: 1, lineargradient: 1, radialgradient: 1, stop: 1, clippath: 1, mask: 1, image: 1, foreignobject: 1, title: 0 };

function mk(tag, id, proto) {
  var n = Object.create(proto);
  hide(n, "_id", id); hide(n, "_tag", tag); hide(n, "_p", null); hide(n, "_c", []); hide(n, "_a", []);
  hide(n, "_l", null); hide(n, "_ling", id >= 0);
  if (id >= 0) byNum[id] = n;
  return n;
}
function mkText(id, text, comment) {
  var n = mk(comment ? "#comment" : "#text", id, comment ? Comment.prototype : Text.prototype);
  hide(n, "_t", text);
  return n;
}
function newElement(tag, upgrade) {
  var id = nextId++;
  J.push("c", id, tag);
  var el = mk(tag, id, protoFor(tag));
  if (upgrade !== false) HZ.ceMaybeUpgrade && HZ.ceMaybeUpgrade(el);
  return el;
}
function newText(t) { var id = nextId++; J.push("t", id, t); return mkText(id, t, false); }
HZ.newElement = newElement; HZ.newText = newText;

// ── the journal's tree operations ──
function lingBefore(p, ref) {
  // the next sibling (from ref on) that Horizon has: comments and fragments live only here
  if (!ref) return -1;
  var c = p._c, i = c.indexOf(ref);
  for (; i >= 0 && i < c.length; i++) if (c[i]._ling) return c[i]._id;
  return -1;
}
function detach(n) {
  var p = n._p;
  if (!p) return;
  var i = p._c.indexOf(n);
  if (i >= 0) p._c.splice(i, 1);
  n._p = null;
  version++;
  if (n._ling && p._ling) J.push("r", n._id);
  HZ.touched && HZ.touched(p);
  HZ.mutated && HZ.mutated("childList", p, null, [n]);
}
function attach(p, n, ref) {
  if (n._tag === "#fragment") {
    var kids = n._c.slice();
    for (var k = 0; k < kids.length; k++) attach(p, kids[k], ref);
    return;
  }
  if (n === p) throw new DOMException("The new child element contains the parent.", "HierarchyRequestError");
  for (var a = p; a; a = a._p) if (a === n) throw new DOMException("The new child element contains the parent.", "HierarchyRequestError");
  var wasConnected = isConnected(n);
  if (n._p) detach(n);
  var c = p._c, i = ref ? c.indexOf(ref) : -1;
  if (i < 0) c.push(n); else c.splice(i, 0, n);
  n._p = p;
  version++;
  if (n._ling && p._ling) J.push("a", p._id, n._id, lingBefore(p, c[c.indexOf(n) + 1] || null));
  HZ.touched && HZ.touched(p);
  HZ.mutated && HZ.mutated("childList", p, [n], null);
  if (!wasConnected && isConnected(n)) connected(n);
}
function isConnected(n) {
  // a shadow tree is in the page when its host is
  while (n._p || n._host) n = n._p || n._host;
  return n === document;
}
function connected(n) {
  // scripts that join the page run; custom elements get connectedCallback
  if (n._tag === "script") HZ.scriptConnected && HZ.scriptConnected(n);
  if (n._ce && typeof n.connectedCallback === "function") { try { n.connectedCallback(); } catch (e) { HZ.report(e); } }
  else if (n._tag.indexOf("-") > 0) HZ.ceMaybeUpgrade && HZ.ceMaybeUpgrade(n);
  var c = n._c;
  for (var i = 0; i < c.length; i++) if (c[i]._c.length || c[i]._tag !== "#text") connected(c[i]);
  if (n._shadow) { var s = n._shadow._c; for (var j = 0; j < s.length; j++) if (s[j]._tag !== "#text") connected(s[j]); }
}
function setAttrs(n) { version++; if (n._ling) J.push("A", n._id, joinAttrs(n._a)); }
HZ.setAttrs = setAttrs;

function getAttr(n, name) {
  var a = n._a;
  for (var k = 0; k < a.length; k += 2) if (a[k] === name) return a[k + 1];
  return null;
}
function setAttr(n, name, v) {
  v = String(v);
  var a = n._a, old = null, found = false;
  for (var k = 0; k < a.length; k += 2) if (a[k] === name) { old = a[k + 1]; a[k + 1] = v; found = true; break; }
  if (!found) { a.push(name); a.push(v); }
  if (n._sty && name === "style") n._sty._parsed = null;
  setAttrs(n);
  if ((name === "slot" || name === "name") && HZ.touched) { HZ.touched(n._p); HZ.touched(n); }
  HZ.mutated && HZ.mutated("attributes", n, null, null, name, old);
  if (n._ce && n.constructor && n.constructor.observedAttributes && typeof n.attributeChangedCallback === "function" && n.constructor.observedAttributes.indexOf(name) >= 0) {
    try { n.attributeChangedCallback(name, old, v); } catch (e) { HZ.report(e); }
  }
  if (name.slice(0, 2) === "on" && n._ling) J.push("H", n._id, name.slice(2));
}
function removeAttr(n, name) {
  var a = n._a;
  for (var k = 0; k < a.length; k += 2) if (a[k] === name) {
    var old = a[k + 1];
    a.splice(k, 2);
    if (n._sty && name === "style") n._sty._parsed = null;
    setAttrs(n);
    HZ.mutated && HZ.mutated("attributes", n, null, null, name, old);
    if (n._ce && n.constructor && n.constructor.observedAttributes && typeof n.attributeChangedCallback === "function" && n.constructor.observedAttributes.indexOf(name) >= 0) {
      try { n.attributeChangedCallback(name, old, null); } catch (e) { HZ.report(e); }
    }
    return;
  }
}
HZ.getAttr = getAttr; HZ.setAttr = setAttr; HZ.removeAttr = removeAttr;

// ── loading the page's tree: [id, parent, tag, text, attrs] per node, in document order ──
var document;
G.__hz_load = function (flat, count) {
  byNum = HZ.byNum = {};
  document = mk("#document", 0, HTMLDocument.prototype);
  hide(document, "_l", null);
  for (var i = 0; i < flat.length; i += 5) {
    var id = flat[i], par = flat[i + 1], tag = flat[i + 2], n;
    if (id === 0) continue;
    if (tag === "#text") n = mkText(id, flat[i + 3], false);
    else {
      n = mk(tag, id, protoFor(tag));
      if (flat[i + 4]) n._a = parseAttrs(flat[i + 4]);
      if (tag === "script" || tag === "textarea" || tag === "style" || tag === "title") hide(n, "_src", flat[i + 3]);
    }
    var p = byNum[par];
    if (p) { n._p = p; p._c.push(n); }
  }
  nextId = count;
  version++;
  G.document = document;
  return true;
};
G.__hz_next_id = function (n) { nextId = n; };
HZ.nodeOf = function (id) { return byNum[id] || null; };
HZ.doc = function () { return document; };

// ── HTML fragments, parsed by Horizon (the same parser as the page) ──
function parseHTML(html, ctxTag) {
  var r = sync("parse", String(html), ctxTag || "div");
  // r: [count, id, parent, tag, text, attrs, ...]; parent -1 = top level
  var top = [], made = {};
  var cnt = r[0];
  for (var i = 1; i < r.length; i += 5) {
    var id = r[i], par = r[i + 1], tag = r[i + 2], n;
    if (tag === "#text") n = mkText(id, r[i + 3], false);
    else {
      n = mk(tag, id, protoFor(tag));
      if (r[i + 4]) n._a = parseAttrs(r[i + 4]);
      if (tag === "script" || tag === "textarea" || tag === "style" || tag === "title") hide(n, "_src", r[i + 3]);
    }
    made[id] = n;
    var p = made[par];
    if (p) { n._p = p; p._c.push(n); } else top.push(n);
  }
  nextId = cnt;
  for (var k = 0; k < top.length; k++) HZ.ceMaybeUpgradeTree && HZ.ceMaybeUpgradeTree(top[k]);
  return top;
}
HZ.parseHTML = parseHTML;

// ── serialising ──
var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
var RAW = { script: 1, style: 1, textarea: 1, title: 1 };
function serialize(n, out) {
  var c = n._c;
  if (RAW[n._tag] && n._src !== undefined && !c.length) { out.push(n._tag === "textarea" || n._tag === "title" ? escText(n._src) : n._src); return; }
  for (var i = 0; i < c.length; i++) {
    var x = c[i], t = x._tag;
    if (t === "#text") out.push(RAW[n._tag] ? x._t : escText(x._t));
    else if (t === "#comment") out.push("<!--" + x._t + "-->");
    else {
      var a = x._a, s = "<" + t;
      for (var k = 0; k < a.length; k += 2) s += " " + a[k] + "=\"" + escAttr(a[k + 1]) + "\"";
      out.push(s + ">");
      if (!VOID[t]) { serialize(x, out); out.push("</" + t + ">"); }
    }
  }
}
function textOf(n, out) {
  var c = n._c;
  if (n._src !== undefined && !c.length) { out.push(n._src); return; }
  for (var i = 0; i < c.length; i++) {
    var x = c[i];
    if (x._tag === "#text") out.push(x._t);
    else if (x._tag !== "#comment") textOf(x, out);
  }
}
HZ.textOf = function (n) { var o = []; textOf(n, o); return o.join(""); };

function clearKids(n) {
  var c = n._c.slice();
  for (var i = 0; i < c.length; i++) detach(c[i]);
}
function setText(n, t) {
  t = t === null || t === undefined ? "" : String(t);
  if (n._tag === "#text" || n._tag === "#comment") {
    var old = n._t; n._t = t; version++;
    if (n._ling) J.push("x", n._id, t);
    HZ.mutated && HZ.mutated("characterData", n, null, null, null, old);
    return;
  }
  if (n._tag === "textarea") { n._src = t; if (n._v === undefined) J.push("v", n._id, t); return; }
  if (RAW[n._tag]) { n._src = t; clearKids(n); if (t) attach(n, newText(t), null); return; }
  clearKids(n);
  if (t) attach(n, newText(t), null);
}
function setHTML(n, html) {
  if (n._tag === "template") { var f = n.content; clearKids(f); var kids0 = HZ.parseHTML(html, "template"); for (var j = 0; j < kids0.length; j++) attach(f, kids0[j], null); return; }
  clearKids(n);
  var kids = HZ.parseHTML(html, n._tag);
  for (var i = 0; i < kids.length; i++) attach(n, kids[i], null);
}

// ── selectors ──
var selCache = {};
function selError(s) { return new DOMException("'" + s + "' is not a valid selector", "SyntaxError"); }
function parseSelector(src) {
  if (selCache.hasOwnProperty(src)) return selCache[src];
  var s = src, i = 0, n = s.length;
  function ws() { while (i < n && " \t\n\r\f".indexOf(s.charAt(i)) >= 0) i++; }
  function ident() {
    var st = i, out = "";
    while (i < n) {
      var c = s.charAt(i);
      if (c === "\\") { out += s.charAt(i + 1); i += 2; continue; }
      if (/[A-Za-z0-9_\- -￿]/.test(c)) { out += c; i++; } else break;
    }
    if (i === st) throw selError(src);
    return out;
  }
  function str() {
    var q = s.charAt(i++), out = "";
    while (i < n && s.charAt(i) !== q) { if (s.charAt(i) === "\\") i++; out += s.charAt(i++); }
    i++;
    return out;
  }
  function parens() {
    var depth = 1, st = i;
    while (i < n && depth) { var c = s.charAt(i); if (c === "(") depth++; else if (c === ")") depth--; else if (c === "\"" || c === "'") { str(); continue; } i++; }
    return s.slice(st, i - 1);
  }
  function compound() {
    var parts = [];
    var c = s.charAt(i);
    if (c === "*") { i++; }
    else if (/[A-Za-z_\\]/.test(c) || c > "\u007f") { parts.push({ k: "tag", v: ident().toLowerCase() }); }
    if (s.charAt(i) === "|") { i++; if (s.charAt(i) === "*") i++; else parts.push({ k: "tag", v: ident().toLowerCase() }); }
    for (;;) {
      c = s.charAt(i);
      if (c === "#") { i++; parts.push({ k: "id", v: ident() }); }
      else if (c === ".") { i++; parts.push({ k: "cls", v: ident() }); }
      else if (c === "[") {
        i++; ws();
        var name = ident().toLowerCase(); ws();
        var op = "", val = "", ci = false;
        if (s.charAt(i) === "|" && s.charAt(i + 1) !== "=") { i++; name = ident().toLowerCase(); ws(); }
        if (s.charAt(i) !== "]") {
          op = s.charAt(i) === "=" ? "=" : s.slice(i, i + 2); i += op.length; ws();
          val = s.charAt(i) === "\"" || s.charAt(i) === "'" ? str() : ident();
          ws();
          if (/[iIsS]/.test(s.charAt(i))) { ci = /[iI]/.test(s.charAt(i)); i++; ws(); }
        }
        if (s.charAt(i) !== "]") throw selError(src);
        i++;
        parts.push({ k: "attr", n: name, op: op, v: ci ? val.toLowerCase() : val, ci: ci });
      }
      else if (c === ":") {
        i++;
        var el = s.charAt(i) === ":";
        if (el) i++;
        var pn = ident().toLowerCase(), arg = null;
        if (s.charAt(i) === "(") { i++; arg = parens(); }
        if (el || pn === "before" || pn === "after" || pn === "first-line" || pn === "first-letter" || pn === "selection" || pn === "placeholder" || pn === "marker" || pn === "backdrop") parts.push({ k: "never" });
        else parts.push({ k: "pseudo", v: pn, a: arg });
      }
      else break;
    }
    if (!parts.length && s.charAt(i - 1) !== "*") throw selError(src);
    return parts;
  }
  function complex() {
    var seq = [], comb = " ";
    ws();
    for (;;) {
      seq.push({ c: comb, p: compound() });
      var had = i < n && " \t\n\r\f".indexOf(s.charAt(i)) >= 0;
      ws();
      var c = s.charAt(i);
      if (c === ">" || c === "+" || c === "~") { comb = c; i++; ws(); }
      else if (c === "," || c === ")" || i >= n) break;
      else if (had) comb = " ";
      else throw selError(src);
    }
    return seq;
  }
  var list = [];
  for (;;) {
    list.push(complex());
    ws();
    if (s.charAt(i) === ",") { i++; continue; }
    if (i < n) throw selError(src);
    break;
  }
  selCache[src] = list;
  return list;
}
HZ.parseSelector = parseSelector;

function hasClass(n, c) {
  var v = getAttr(n, "class");
  if (!v) return false;
  if (v === c) return true;
  return (" " + v.replace(/[\t\n\r\f]/g, " ") + " ").indexOf(" " + c + " ") >= 0;
}
function elKids(p) { var o = [], c = p._c; for (var i = 0; i < c.length; i++) if (c[i]._tag.charAt(0) !== "#") o.push(c[i]); return o; }
function nth(a, idx) {
  // "odd" "even" "3" "2n+1" "-n+3" with "of S"
  var of = null, m = /^(.*?)\s+of\s+(.*)$/.exec(a);
  if (m) { a = m[1]; of = m[2]; }
  a = a.replace(/\s+/g, "").toLowerCase();
  var A = 0, B = 0;
  if (a === "odd") { A = 2; B = 1; }
  else if (a === "even") { A = 2; B = 0; }
  else if (a.indexOf("n") >= 0) {
    var p = a.split("n");
    A = p[0] === "" || p[0] === "+" ? 1 : p[0] === "-" ? -1 : parseInt(p[0], 10);
    B = p[1] ? parseInt(p[1], 10) : 0;
  } else B = parseInt(a, 10);
  return { A: A, B: B, of: of };
}
function nthOk(f, pos) {
  if (f.A === 0) return pos === f.B;
  var d = (pos - f.B) / f.A;
  return d >= 0 && d === Math.floor(d);
}
function matchPseudo(n, p, scope) {
  var v = p.v, par = n._p;
  switch (v) {
    case "not": return !matchList(n, parseSelector(p.a), scope);
    case "is": case "where": case "matches": case "-webkit-any": case "-moz-any": return matchList(n, parseSelector(p.a), scope);
    case "has": {
      var rel = p.a.trim();
      if (rel.charAt(0) === ">") { var ks = elKids(n), sl = parseSelector(rel.slice(1)); for (var q = 0; q < ks.length; q++) if (matchList(ks[q], sl, n)) return true; return false; }
      return !!queryOne(n, rel);
    }
    case "first-child": return !!par && elKids(par)[0] === n;
    case "last-child": { if (!par) return false; var k = elKids(par); return k[k.length - 1] === n; }
    case "only-child": return !!par && elKids(par).length === 1;
    case "first-of-type": case "last-of-type": case "only-of-type": {
      if (!par) return false;
      var same = elKids(par).filter(function (x) { return x._tag === n._tag; });
      if (v === "first-of-type") return same[0] === n;
      if (v === "last-of-type") return same[same.length - 1] === n;
      return same.length === 1;
    }
    case "nth-child": case "nth-last-child": case "nth-of-type": case "nth-last-of-type": {
      if (!par) return false;
      var f = nth(p.a), sibs = elKids(par);
      if (v.indexOf("of-type") > 0) sibs = sibs.filter(function (x) { return x._tag === n._tag; });
      if (f.of) { var ol = parseSelector(f.of); sibs = sibs.filter(function (x) { return matchList(x, ol, scope); }); }
      var pos = sibs.indexOf(n);
      if (pos < 0) return false;
      if (v.indexOf("last") > 0) pos = sibs.length - 1 - pos;
      return nthOk(f, pos + 1);
    }
    case "empty": { var c = n._c; for (var i = 0; i < c.length; i++) if (c[i]._tag !== "#comment" && (c[i]._tag !== "#text" || c[i]._t !== "")) return false; return true; }
    case "root": return par === document;
    case "scope": return scope ? n === scope : par === document;
    case "checked": return n._tag === "option" ? !!n.selected : (n._tag === "input" && !!n.checked);
    case "disabled": return getAttr(n, "disabled") !== null;
    case "enabled": return /^(input|button|select|textarea|option|fieldset)$/.test(n._tag) && getAttr(n, "disabled") === null;
    case "required": return getAttr(n, "required") !== null;
    case "optional": return getAttr(n, "required") === null;
    case "read-only": return getAttr(n, "readonly") !== null;
    case "read-write": return getAttr(n, "readonly") === null && /^(input|textarea)$/.test(n._tag);
    case "link": case "any-link": return (n._tag === "a" || n._tag === "area") && getAttr(n, "href") !== null;
    case "defined": return n._tag.indexOf("-") < 0 || !!n._ce;
    case "lang": { for (var x = n; x && x !== document; x = x._p) { var l = getAttr(x, "lang"); if (l !== null) return l.toLowerCase().indexOf(p.a.toLowerCase()) === 0; } return false; }
    case "placeholder-shown": return getAttr(n, "placeholder") !== null && !n.value;
    case "target": case "visited": case "hover": case "active": case "focus-visible": case "fullscreen": case "modal": case "popover-open": case "autofill": case "invalid": case "user-invalid": return false;
    case "focus": return document.activeElement === n;
    case "focus-within": { for (var a = document.activeElement; a; a = a._p) if (a === n) return true; return false; }
    case "valid": case "in-range": return true;
    case "host": return false;
    default: return false;
  }
}
function matchCompound(n, parts, scope) {
  if (n._tag.charAt(0) === "#") return false;
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i];
    switch (p.k) {
      case "tag": if (n._tag !== p.v) return false; break;
      case "id": if (getAttr(n, "id") !== p.v) return false; break;
      case "cls": if (!hasClass(n, p.v)) return false; break;
      case "never": return false;
      case "attr": {
        var v = getAttr(n, p.n);
        if (v === null) return false;
        if (!p.op) break;
        if (p.ci) v = v.toLowerCase();
        var w = p.v;
        switch (p.op) {
          case "=": if (v !== w) return false; break;
          case "~=": if ((" " + v.replace(/\s+/g, " ") + " ").indexOf(" " + w + " ") < 0 || w === "") return false; break;
          case "|=": if (v !== w && v.indexOf(w + "-") !== 0) return false; break;
          case "^=": if (!w || v.indexOf(w) !== 0) return false; break;
          case "$=": if (!w || v.slice(-w.length) !== w) return false; break;
          case "*=": if (!w || v.indexOf(w) < 0) return false; break;
          default: return false;
        }
        break;
      }
      case "pseudo": if (!matchPseudo(n, p, scope)) return false; break;
    }
  }
  return true;
}
function matchSeq(n, seq, k, scope) {
  if (!matchCompound(n, seq[k].p, scope)) return false;
  if (k === 0) return true;
  var comb = seq[k].c;
  if (comb === ">") { var p = n._p; return !!p && p !== document && matchSeq(p, seq, k - 1, scope); }
  if (comb === " ") { for (var a = n._p; a && a !== document; a = a._p) if (matchSeq(a, seq, k - 1, scope)) return true; return false; }
  var par = n._p;
  if (!par) return false;
  var sibs = par._c, i = sibs.indexOf(n) - 1;
  for (; i >= 0; i--) {
    if (sibs[i]._tag.charAt(0) === "#") continue;
    if (matchSeq(sibs[i], seq, k - 1, scope)) return true;
    if (comb === "+") return false;
  }
  return false;
}
function matchList(n, list, scope) {
  for (var i = 0; i < list.length; i++) if (matchSeq(n, list[i], list[i].length - 1, scope)) return true;
  return false;
}
function walk(root, f) {
  // document order, elements only; f returns true to stop
  var stack = [], c = root._c;
  for (var i = c.length - 1; i >= 0; i--) stack.push(c[i]);
  while (stack.length) {
    var n = stack.pop();
    if (n._tag.charAt(0) === "#") continue;
    if (f(n)) return;
    var k = n._c;
    for (var j = k.length - 1; j >= 0; j--) stack.push(k[j]);
  }
}
HZ.walk = walk;
function scoped(sel) { return /^\s*:scope\b/.test(sel) || /,\s*:scope\b/.test(sel); }
function queryAll(root, sel) {
  var list = parseSelector(String(sel)), out = [];
  var scope = root === document ? null : root;
  // #id fast path
  if (list.length === 1 && list[0].length === 1 && list[0][0].p.length === 1 && list[0][0].p[0].k === "id" && root === document) {
    var e = getById(list[0][0].p[0].v);
    return e ? [e] : [];
  }
  walk(root, function (n) { if (matchList(n, list, scope)) out.push(n); });
  return out;
}
function queryOne(root, sel) {
  var list = parseSelector(String(sel)), hit = null;
  var scope = root === document ? null : root;
  if (list.length === 1 && list[0].length === 1 && list[0][0].p.length === 1 && list[0][0].p[0].k === "id" && root === document) return getById(list[0][0].p[0].v);
  walk(root, function (n) { if (matchList(n, list, scope)) { hit = n; return true; } });
  return hit;
}
function getById(id) {
  if (idIndexVer !== version) {
    idIndex = {};
    walk(document, function (n) { var v = getAttr(n, "id"); if (v && !idIndex.hasOwnProperty(v)) idIndex[v] = n; });
    idIndexVer = version;
  }
  return idIndex.hasOwnProperty(id) ? idIndex[id] : null;
}
HZ.queryAll = queryAll; HZ.queryOne = queryOne; HZ.getById = getById; HZ.matchList = matchList;

// lists: arrays with item() / namedItem(), as NodeList and HTMLCollection
function NodeList() {}
function HTMLCollection() {}
function list(a, coll) {
  hide(a, "item", function (i) { return this[i] === undefined ? null : this[i]; });
  if (coll) hide(a, "namedItem", function (nm) { for (var i = 0; i < this.length; i++) if (getAttr(this[i], "id") === nm || getAttr(this[i], "name") === nm) return this[i]; return null; });
  return a;
}
HZ.list = list;

// ── events ──
function Event(type, init) {
  if (!(this instanceof Event)) throw new TypeError("Constructor Event requires 'new'");
  init = init || {};
  hide(this, "_stop", false); hide(this, "_now", false); hide(this, "_prev", false); hide(this, "_passive", false);
  this.type = String(type);
  this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; this.composed = !!init.composed;
  this.target = null; this.currentTarget = null; this.srcElement = null; this.eventPhase = 0;
  this.isTrusted = false;
  this.timeStamp = HZ.now ? HZ.now() : 0;
}
Event.NONE = 0; Event.CAPTURING_PHASE = 1; Event.AT_TARGET = 2; Event.BUBBLING_PHASE = 3;
Event.prototype.stopPropagation = function () { this._stop = true; };
Event.prototype.stopImmediatePropagation = function () { this._stop = true; this._now = true; };
Event.prototype.preventDefault = function () { if (this.cancelable && !this._passive) this._prev = true; };
Event.prototype.composedPath = function () { var p = []; for (var n = this.target; n; n = n._p || (n === document ? G : null)) { p.push(n); if (n === G) break; } return p; };
Event.prototype.initEvent = function (t, b, c) { this.type = t; this.bubbles = !!b; this.cancelable = !!c; };
acc(Event.prototype, "defaultPrevented", function () { return this._prev; });
acc(Event.prototype, "returnValue", function () { return !this._prev; }, function (v) { if (v === false) this.preventDefault(); });
acc(Event.prototype, "cancelBubble", function () { return this._stop; }, function (v) { if (v) this._stop = true; });
function subEvent(name, fields, parent) {
  var f = function (type, init) {
    (parent || Event).call(this, type, init);
    init = init || {};
    for (var k in fields) this[k] = init[k] !== undefined ? init[k] : fields[k];
  };
  try { Object.defineProperty(f, "name", { value: name }); } catch (e) {}
  f.prototype = Object.create((parent || Event).prototype);
  hide(f.prototype, "constructor", f);
  G[name] = f;
  return f;
}
var UIEvent = subEvent("UIEvent", { view: null, detail: 0 });
var mouseF = { screenX: 0, screenY: 0, clientX: 0, clientY: 0, pageX: 0, pageY: 0, offsetX: 0, offsetY: 0, x: 0, y: 0, movementX: 0, movementY: 0, button: 0, buttons: 0, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, relatedTarget: null, detail: 0, view: null };
var MouseEvent = subEvent("MouseEvent", mouseF, UIEvent);
MouseEvent.prototype.getModifierState = function (k) { return k === "Shift" ? this.shiftKey : k === "Control" ? this.ctrlKey : k === "Alt" ? this.altKey : k === "Meta" ? this.metaKey : false; };
var pf = {}; for (var kk in mouseF) pf[kk] = mouseF[kk];
pf.pointerId = 1; pf.pointerType = "mouse"; pf.isPrimary = true; pf.width = 1; pf.height = 1; pf.pressure = 0;
subEvent("PointerEvent", pf, MouseEvent);
subEvent("WheelEvent", { deltaX: 0, deltaY: 0, deltaZ: 0, deltaMode: 0 }, MouseEvent);
subEvent("DragEvent", { dataTransfer: null }, MouseEvent);
var KeyboardEvent = subEvent("KeyboardEvent", { key: "", code: "", keyCode: 0, which: 0, charCode: 0, location: 0, repeat: false, isComposing: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }, UIEvent);
KeyboardEvent.prototype.getModifierState = MouseEvent.prototype.getModifierState;
subEvent("FocusEvent", { relatedTarget: null }, UIEvent);
subEvent("InputEvent", { data: null, inputType: "", isComposing: false, dataTransfer: null }, UIEvent);
subEvent("CompositionEvent", { data: "" }, UIEvent);
subEvent("TouchEvent", { touches: [], targetTouches: [], changedTouches: [] }, UIEvent);
subEvent("CustomEvent", { detail: null });
G.CustomEvent.prototype.initCustomEvent = function (t, b, c, d) { this.initEvent(t, b, c); this.detail = d; };
subEvent("SubmitEvent", { submitter: null });
subEvent("ErrorEvent", { message: "", filename: "", lineno: 0, colno: 0, error: null });
subEvent("ProgressEvent", { lengthComputable: false, loaded: 0, total: 0 });
subEvent("MessageEvent", { data: null, origin: "", lastEventId: "", source: null, ports: [] });
subEvent("PopStateEvent", { state: null });
subEvent("HashChangeEvent", { oldURL: "", newURL: "" });
subEvent("PageTransitionEvent", { persisted: false });
subEvent("StorageEvent", { key: null, oldValue: null, newValue: null, url: "", storageArea: null });
subEvent("AnimationEvent", { animationName: "", elapsedTime: 0, pseudoElement: "" });
subEvent("TransitionEvent", { propertyName: "", elapsedTime: 0, pseudoElement: "" });
subEvent("ClipboardEvent", { clipboardData: null });
subEvent("SecurityPolicyViolationEvent", {});
subEvent("BeforeUnloadEvent", {});

function listeners(t, type, create) {
  var l = t._l;
  if (!l) { if (!create) return null; l = {}; hide(t, "_l", l); }
  if (!l[type]) { if (!create) return null; l[type] = []; }
  return l[type];
}
EventTarget.prototype.addEventListener = function (type, f, opt) {
  if (this === undefined || this === null) return EventTarget.prototype.addEventListener.call(G, type, f, opt);
  if (!f) return;
  var capture = typeof opt === "boolean" ? opt : !!(opt && opt.capture);
  var l = listeners(this, String(type), true);
  for (var i = 0; i < l.length; i++) if (l[i].f === f && l[i].c === capture) return;
  var rec = { f: f, c: capture, once: !!(opt && opt.once), passive: !!(opt && opt.passive), gone: false };
  l.push(rec);
  if (opt && opt.signal) { var self = this; opt.signal.addEventListener("abort", function () { self.removeEventListener(type, f, capture); }); }
  HZ.listening && HZ.listening(String(type));
};
EventTarget.prototype.removeEventListener = function (type, f, opt) {
  if (this === undefined || this === null) return EventTarget.prototype.removeEventListener.call(G, type, f, opt);
  var capture = typeof opt === "boolean" ? opt : !!(opt && opt.capture);
  var l = listeners(this, String(type), false);
  if (!l) return;
  for (var i = 0; i < l.length; i++) if (l[i].f === f && l[i].c === capture) { l[i].gone = true; l.splice(i, 1); return; }
};
function report(e) {
  var m;
  try { m = e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" < ") : String(e); } catch (x) { m = "error"; }
  console.error("uncaught " + m);
}
HZ.report = report;
function fireAt(t, ev, capture) {
  var l = listeners(t, ev.type, false);
  if (l) {
    l = l.slice();
    for (var i = 0; i < l.length; i++) {
      var r = l[i];
      if (r.gone || r.c !== capture) continue;
      if (r.once) t.removeEventListener(ev.type, r.f, r.c);
      ev.currentTarget = t;
      ev._passive = r.passive;
      try {
        if (typeof r.f === "function") r.f.call(t, ev);
        else if (r.f && typeof r.f.handleEvent === "function") r.f.handleEvent(ev);
      } catch (e) { report(e); }
      ev._passive = false;
      if (ev._now) return;
    }
  }
  if (!capture) {
    // on<type> properties and attributes
    var h = HZ.handlerOf(t, ev.type);
    if (h) {
      ev.currentTarget = t;
      var rv;
      try { rv = h.call(t, ev); } catch (e) { report(e); }
      if (rv === false && ev.type !== "mouseover") ev.preventDefault();
    }
  }
}
function dispatch(target, ev) {
  ev.target = target; ev.srcElement = target;
  var path = [];
  if (target !== G) {
    for (var n = target._p || target._host; n; n = n._p || n._host) path.push(n);
    if (path.length && path[path.length - 1] === document) path.push(G);
    else if (target === document) path.push(G);
  }
  ev.eventPhase = 1;
  for (var i = path.length - 1; i >= 0 && !ev._stop; i--) fireAt(path[i], ev, true);
  ev.eventPhase = 2;
  if (!ev._stop) fireAt(target, ev, true);
  if (!ev._stop) fireAt(target, ev, false);
  if (ev.bubbles) {
    ev.eventPhase = 3;
    for (var j = 0; j < path.length && !ev._stop; j++) fireAt(path[j], ev, false);
  }
  ev.eventPhase = 0;
  ev.currentTarget = null;
  return !ev._prev;
}
EventTarget.prototype.dispatchEvent = function (ev) {
  if (this === undefined || this === null) return dispatch(G, ev);
  if (!(ev instanceof Event)) throw new TypeError("parameter 1 is not of type 'Event'");
  return dispatch(this, ev);
};
HZ.dispatch = dispatch;

function DOMException(msg, name) {
  if (!(this instanceof DOMException)) return new DOMException(msg, name);
  this.message = msg === undefined ? "" : String(msg);
  this.name = name || "Error";
  var codes = { IndexSizeError: 1, HierarchyRequestError: 3, WrongDocumentError: 4, InvalidCharacterError: 5, NotFoundError: 8, NotSupportedError: 9, InvalidStateError: 11, SyntaxError: 12, InvalidModificationError: 13, NamespaceError: 14, InvalidAccessError: 15, SecurityError: 18, NetworkError: 19, AbortError: 20, QuotaExceededError: 22, TimeoutError: 23, DataCloneError: 25 };
  this.code = codes[this.name] || 0;
  try { this.stack = this.name + ": " + this.message + "\n" + (new Error().stack || "").split("\n").slice(1).join("\n"); } catch (e) {}
}
DOMException.prototype = Object.create(Error.prototype);
hide(DOMException.prototype, "constructor", DOMException);

// exports
G.EventTarget = EventTarget; G.Node = Node; G.CharacterData = CharacterData; G.Text = Text; G.Comment = Comment;
G.Element = Element; G.HTMLElement = HTMLElement; G.SVGElement = SVGElement; G.Document = Document; G.HTMLDocument = HTMLDocument;
G.DocumentFragment = DocumentFragment; G.ShadowRoot = ShadowRoot; G.NodeList = NodeList; G.HTMLCollection = HTMLCollection;
G.Event = Event; G.DOMException = DOMException;
HZ.mk = mk; HZ.mkText = mkText; HZ.attach = attach; HZ.detach = detach; HZ.isConnected = isConnected; HZ.connected = connected;
HZ.clearKids = clearKids; HZ.setText = setText; HZ.setHTML = setHTML; HZ.serialize = function (n) { var o = []; serialize(n, o); return o.join(""); };
HZ.joinAttrs = joinAttrs; HZ.parseAttrs = parseAttrs; HZ.protoFor = protoFor; HZ.elKids = elKids; HZ.escAttr = escAttr; HZ.escText = escText;
HZ.bump = function () { version++; };
HZ.CTORS = CTORS;
})(globalThis);
