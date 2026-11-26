// Horizon's DOM for LingJS, part 2: what nodes, elements and the document offer.
(function (G) {
"use strict";
var HZ = G.__hz, J = HZ.J, hide = HZ.hide, acc = HZ.acc, getAttr = HZ.getAttr, setAttr = HZ.setAttr, removeAttr = HZ.removeAttr;
var attach = HZ.attach, detach = HZ.detach, list = HZ.list, elKids = HZ.elKids;
var NP = Node.prototype, EP = Element.prototype, HP = HTMLElement.prototype, DP = Document.prototype, FP = DocumentFragment.prototype;
function doc() { return HZ.doc(); }
function isEl(n) { return n && n._tag && n._tag.charAt(0) !== "#"; }
function toNode(x) { return x instanceof Node ? x : doc().createTextNode(String(x)); }
function nodesArg(args) {
  if (args.length === 1) return toNode(args[0]);
  var f = doc().createDocumentFragment();
  for (var i = 0; i < args.length; i++) f.appendChild(toNode(args[i]));
  return f;
}

// ── Node ──
acc(NP, "nodeType", function () { var t = this._tag; return t === "#text" ? 3 : t === "#comment" ? 8 : t === "#document" ? 9 : t === "#fragment" ? 11 : 1; });
acc(NP, "nodeName", function () { var t = this._tag; return t === "#fragment" ? "#document-fragment" : t.charAt(0) === "#" ? t : (this instanceof SVGElement ? t : t.toUpperCase()); });
acc(NP, "parentNode", function () { return this._p; });
acc(NP, "parentElement", function () { var p = this._p; return isEl(p) ? p : null; });
acc(NP, "childNodes", function () { return list(this._c.slice()); });
acc(NP, "firstChild", function () { return this._c[0] || null; });
acc(NP, "lastChild", function () { return this._c[this._c.length - 1] || null; });
acc(NP, "nextSibling", function () { var p = this._p; if (!p) return null; return p._c[p._c.indexOf(this) + 1] || null; });
acc(NP, "previousSibling", function () { var p = this._p; if (!p) return null; var i = p._c.indexOf(this); return i > 0 ? p._c[i - 1] : null; });
acc(NP, "ownerDocument", function () { return this._tag === "#document" ? null : doc(); });
acc(NP, "isConnected", function () { return HZ.isConnected(this); });
acc(NP, "baseURI", function () { return G.location.href; });
acc(NP, "nodeValue", function () { return this._t !== undefined ? this._t : null; }, function (v) { if (this._t !== undefined) HZ.setText(this, v); });
acc(NP, "textContent", function () {
  if (this._t !== undefined) return this._t;
  if (this._tag === "#document") return null;
  return HZ.textOf(this);
}, function (v) { HZ.setText(this, v); });
NP.hasChildNodes = function () { return this._c.length > 0; };
NP.appendChild = function (c) { if (!(c instanceof Node)) throw new TypeError("parameter 1 is not of type 'Node'"); attach(this, c, null); return c; };
NP.insertBefore = function (c, ref) {
  if (ref && ref._p !== this) throw new HZ.DOMExc("The node before which the new node is to be inserted is not a child of this node.", "NotFoundError");
  attach(this, c, ref || null); return c;
};
NP.removeChild = function (c) {
  if (!c || c._p !== this) throw new HZ.DOMExc("The node to be removed is not a child of this node.", "NotFoundError");
  detach(c); HZ.disconnected(c); return c;
};
NP.replaceChild = function (n, old) {
  if (!old || old._p !== this) throw new HZ.DOMExc("The node to be replaced is not a child of this node.", "NotFoundError");
  if (n === old) return old;
  var next = old.nextSibling;
  if (next === n) next = n.nextSibling;
  detach(old); HZ.disconnected(old); attach(this, n, next); return old;
};
NP.contains = function (o) { for (var n = o; n; n = n._p) if (n === this) return true; return false; };
NP.getRootNode = function () { var n = this; while (n._p) n = n._p; return n; };
NP.isSameNode = function (o) { return this === o; };
NP.isEqualNode = function (o) {
  if (!o || o._tag !== this._tag || o._t !== this._t) return false;
  if (HZ.joinAttrs(this._a) !== HZ.joinAttrs(o._a) || this._c.length !== o._c.length) return false;
  for (var i = 0; i < this._c.length; i++) if (!this._c[i].isEqualNode(o._c[i])) return false;
  return true;
};
NP.compareDocumentPosition = function (o) {
  if (o === this) return 0;
  var a = [], b = [], n;
  for (n = this; n; n = n._p) a.unshift(n);
  for (n = o; n; n = n._p) b.unshift(n);
  if (a[0] !== b[0]) return 1 | 32 | 2;
  var i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length) return 4 | 16;
  if (i === b.length) return 2 | 8;
  var p = a[i - 1]._c;
  return p.indexOf(a[i]) < p.indexOf(b[i]) ? 4 : 2;
};
NP.cloneNode = function (deep) {
  var c;
  var d = doc();
  if (this._tag === "#text") c = d.createTextNode(this._t);
  else if (this._tag === "#comment") c = d.createComment(this._t);
  else if (this._tag === "#fragment") c = d.createDocumentFragment();
  else if (this._tag === "#document") return this;
  else {
    c = HZ.newElement(this._tag, false);
    c._a = this._a.slice();
    if (c._a.length) HZ.setAttrs(c);
    if (this._src !== undefined) hide(c, "_src", this._src);
    if (this._v !== undefined) { hide(c, "_v", this._v); J.push("v", c._id, this._v); }
    if (this._tag === "template") { var tc = c.content, oc = this.content._c; for (var t = 0; t < oc.length; t++) tc.appendChild(oc[t].cloneNode(true)); }
    HZ.ceMaybeUpgrade && HZ.ceMaybeUpgrade(c);
  }
  if (deep) for (var i = 0; i < this._c.length; i++) c.appendChild(this._c[i].cloneNode(true));
  return c;
};
NP.normalize = function () {};
NP.lookupNamespaceURI = function () { return null; };
NP.isDefaultNamespace = function () { return true; };
for (var k0 in { ELEMENT_NODE: 1, TEXT_NODE: 1, COMMENT_NODE: 1, DOCUMENT_NODE: 1, DOCUMENT_FRAGMENT_NODE: 1 }) NP[k0] = Node[k0];
NP.ATTRIBUTE_NODE = 2;

// CharacterData
var CP = CharacterData.prototype;
acc(CP, "data", function () { return this._t; }, function (v) { HZ.setText(this, v); });
acc(CP, "length", function () { return this._t.length; });
CP.appendData = function (s) { HZ.setText(this, this._t + s); };
CP.substringData = function (o, n) { return this._t.substr(o, n); };
CP.insertData = function (o, s) { HZ.setText(this, this._t.slice(0, o) + s + this._t.slice(o)); };
CP.deleteData = function (o, n) { HZ.setText(this, this._t.slice(0, o) + this._t.slice(o + n)); };
CP.replaceData = function (o, n, s) { HZ.setText(this, this._t.slice(0, o) + s + this._t.slice(o + n)); };
acc(Text.prototype, "wholeText", function () { return this._t; });
Text.prototype.splitText = function (o) { var rest = this._t.slice(o); HZ.setText(this, this._t.slice(0, o)); var t = doc().createTextNode(rest); if (this._p) this._p.insertBefore(t, this.nextSibling); return t; };

// ChildNode / ParentNode mixins
function childNode(P) {
  P.remove = function () { if (this._p) { var n = this; detach(n); HZ.disconnected(n); } };
  P.before = function () { var p = this._p; if (p) attach(p, nodesArg(arguments), this); };
  P.after = function () { var p = this._p; if (p) attach(p, nodesArg(arguments), this.nextSibling); };
  P.replaceWith = function () { var p = this._p; if (!p) return; var nx = this.nextSibling, n = nodesArg(arguments); detach(this); HZ.disconnected(this); attach(p, n, nx && nx._p === p ? nx : null); };
}
function parentNode(P) {
  acc(P, "children", function () { return list(elKids(this), true); });
  acc(P, "childElementCount", function () { return elKids(this).length; });
  acc(P, "firstElementChild", function () { return elKids(this)[0] || null; });
  acc(P, "lastElementChild", function () { var k = elKids(this); return k[k.length - 1] || null; });
  P.append = function () { attach(this, nodesArg(arguments), null); };
  P.prepend = function () { attach(this, nodesArg(arguments), this._c[0] || null); };
  P.replaceChildren = function () { HZ.clearKids(this); if (arguments.length) attach(this, nodesArg(arguments), null); };
  P.querySelector = function (s) { return HZ.queryOne(this, s); };
  P.querySelectorAll = function (s) { return list(HZ.queryAll(this, s)); };
  P.getElementsByTagName = function (t) {
    t = String(t).toLowerCase();
    var out = [];
    HZ.walk(this, function (n) { if (t === "*" || n._tag === t) out.push(n); });
    return list(out, true);
  };
  P.getElementsByTagNameNS = function (ns, t) { return this.getElementsByTagName(t); };
  P.getElementsByClassName = function (c) {
    var want = String(c).trim().split(/\s+/).filter(Boolean), out = [];
    if (!want.length) return list(out, true);
    HZ.walk(this, function (n) {
      var v = getAttr(n, "class");
      if (!v) return;
      var have = " " + v.replace(/\s+/g, " ") + " ";
      for (var i = 0; i < want.length; i++) if (have.indexOf(" " + want[i] + " ") < 0) return;
      out.push(n);
    });
    return list(out, true);
  };
}
childNode(EP); childNode(CP);
parentNode(EP); parentNode(DP); parentNode(FP);
acc(EP, "nextElementSibling", function () { var p = this._p; if (!p) return null; var c = p._c; for (var i = c.indexOf(this) + 1; i < c.length; i++) if (isEl(c[i])) return c[i]; return null; });
acc(EP, "previousElementSibling", function () { var p = this._p; if (!p) return null; var c = p._c; for (var i = c.indexOf(this) - 1; i >= 0; i--) if (isEl(c[i])) return c[i]; return null; });
acc(CP, "nextElementSibling", Object.getOwnPropertyDescriptor(EP, "nextElementSibling").get);
acc(CP, "previousElementSibling", Object.getOwnPropertyDescriptor(EP, "previousElementSibling").get);

HZ.disconnected = function (n) {
  if (n._ce && typeof n.disconnectedCallback === "function") { try { n.disconnectedCallback(); } catch (e) { HZ.report(e); } }
  var c = n._c;
  for (var i = 0; i < c.length; i++) if (c[i]._c.length || c[i]._ce) HZ.disconnected(c[i]);
};

// ── Element ──
acc(EP, "tagName", function () { return this instanceof SVGElement ? this._tag : this._tag.toUpperCase(); });
acc(EP, "localName", function () { return this._tag; });
acc(EP, "namespaceURI", function () { return this instanceof SVGElement ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml"; });
acc(EP, "prefix", function () { return null; });
EP.getAttribute = function (n) { return getAttr(this, String(n).toLowerCase()); };
EP.getAttributeNS = function (ns, n) { return getAttr(this, String(n).toLowerCase()); };
EP.setAttribute = function (n, v) {
  n = String(n).toLowerCase();
  if (!/^[^\s"'>\/=]+$/.test(n)) throw new HZ.DOMExc("'" + n + "' is not a valid attribute name.", "InvalidCharacterError");
  setAttr(this, n, v);
};
EP.setAttributeNS = function (ns, n, v) { var i = String(n).indexOf(":"); this.setAttribute(i >= 0 && ns !== "http://www.w3.org/1999/xlink" ? String(n).slice(i + 1) : n, v); };
EP.removeAttribute = function (n) { removeAttr(this, String(n).toLowerCase()); };
EP.removeAttributeNS = function (ns, n) { removeAttr(this, String(n).toLowerCase()); };
EP.hasAttribute = function (n) { return getAttr(this, String(n).toLowerCase()) !== null; };
EP.hasAttributeNS = function (ns, n) { return this.hasAttribute(n); };
EP.hasAttributes = function () { return this._a.length > 0; };
EP.toggleAttribute = function (n, force) {
  n = String(n).toLowerCase();
  var has = getAttr(this, n) !== null;
  if (force === undefined) force = !has;
  if (force && !has) setAttr(this, n, "");
  if (!force && has) removeAttr(this, n);
  return !!force;
};
EP.getAttributeNames = function () { var o = []; for (var i = 0; i < this._a.length; i += 2) o.push(this._a[i]); return o; };
function Attr(el, name) { this.ownerElement = el; this.name = name; this.localName = name; this.nodeName = name; this.namespaceURI = null; this.prefix = null; this.specified = true; this.nodeType = 2; }
acc(Attr.prototype, "value", function () { return getAttr(this.ownerElement, this.name); }, function (v) { setAttr(this.ownerElement, this.name, v); });
acc(Attr.prototype, "nodeValue", function () { return this.value; });
G.Attr = Attr;
acc(EP, "attributes", function () {
  var el = this, a = [];
  for (var i = 0; i < el._a.length; i += 2) a.push(new Attr(el, el._a[i]));
  hide(a, "getNamedItem", function (n) { n = String(n).toLowerCase(); return getAttr(el, n) === null ? null : new Attr(el, n); });
  hide(a, "item", function (i) { return this[i] || null; });
  hide(a, "removeNamedItem", function (n) { removeAttr(el, String(n).toLowerCase()); });
  hide(a, "setNamedItem", function (at) { setAttr(el, at.name, at.value); });
  for (var j = 0; j < a.length; j++) if (!(a[j].name in a)) hide(a, a[j].name, a[j]);
  return a;
});
EP.getAttributeNode = function (n) { n = String(n).toLowerCase(); return getAttr(this, n) === null ? null : new Attr(this, n); };
function reflect(P, prop, attr, kind) {
  attr = attr || prop.toLowerCase();
  if (kind === "bool") acc(P, prop, function () { return getAttr(this, attr) !== null; }, function (v) { if (v) setAttr(this, attr, ""); else removeAttr(this, attr); });
  else if (kind === "num") acc(P, prop, function () { var v = parseInt(getAttr(this, attr), 10); return isNaN(v) ? (attr === "tabindex" ? (/^(a|button|input|select|textarea)$/.test(this._tag) ? 0 : -1) : 0) : v; }, function (v) { setAttr(this, attr, String(Math.floor(v))); });
  else if (kind === "url") acc(P, prop, function () { var v = getAttr(this, attr); return v === null ? "" : HZ.resolve(v); }, function (v) { setAttr(this, attr, v); });
  else acc(P, prop, function () { var v = getAttr(this, attr); return v === null ? "" : v; }, function (v) { setAttr(this, attr, v); });
}
HZ.reflect = reflect;
reflect(EP, "id"); reflect(EP, "className", "class"); reflect(EP, "slot");
reflect(HP, "title"); reflect(HP, "lang"); reflect(HP, "dir"); reflect(HP, "accessKey", "accesskey"); reflect(HP, "hidden", "hidden", "bool");
reflect(HP, "tabIndex", "tabindex", "num"); reflect(HP, "draggable", "draggable"); reflect(HP, "autofocus", "autofocus", "bool"); reflect(HP, "nonce");
reflect(HP, "inert", "inert", "bool"); reflect(HP, "popover"); reflect(HP, "enterKeyHint", "enterkeyhint"); reflect(HP, "inputMode", "inputmode");
acc(HP, "contentEditable", function () { var v = getAttr(this, "contenteditable"); return v === null ? "inherit" : v || "true"; }, function (v) { setAttr(this, "contenteditable", v); });
acc(HP, "isContentEditable", function () { var v = getAttr(this, "contenteditable"); return v !== null && v !== "false"; });
acc(HP, "translate", function () { return getAttr(this, "translate") !== "no"; }, function (v) { setAttr(this, "translate", v ? "yes" : "no"); });
acc(HP, "spellcheck", function () { return getAttr(this, "spellcheck") !== "false"; }, function (v) { setAttr(this, "spellcheck", v ? "true" : "false"); });

// innerHTML / outerHTML / innerText
acc(EP, "innerHTML", function () { return HZ.serialize(this); }, function (v) { HZ.setHTML(this, v === null ? "" : String(v)); });
acc(FP, "innerHTML", function () { return HZ.serialize(this); }, function (v) { HZ.setHTML(this, String(v)); });
acc(EP, "outerHTML", function () {
  var s = "<" + this._tag, a = this._a;
  for (var k = 0; k < a.length; k += 2) s += " " + a[k] + "=\"" + HZ.escAttr(a[k + 1]) + "\"";
  s += ">";
  if (!/^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(this._tag)) s += HZ.serialize(this) + "</" + this._tag + ">";
  return s;
}, function (v) {
  var p = this._p;
  if (!p) return;
  var kids = HZ.parseHTML(String(v), p._tag), nx = this.nextSibling;
  detach(this); HZ.disconnected(this);
  for (var i = 0; i < kids.length; i++) attach(p, kids[i], nx && nx._p === p ? nx : null);
});
acc(HP, "innerText", function () { return HZ.textOf(this); }, function (v) { HZ.setText(this, v); });
acc(HP, "outerText", function () { return HZ.textOf(this); }, function (v) { this.replaceWith(String(v)); });
EP.insertAdjacentHTML = function (pos, html) {
  pos = String(pos).toLowerCase();
  var p = pos === "beforebegin" || pos === "afterend" ? this._p : this;
  if (!p) return;
  var kids = HZ.parseHTML(String(html), p._tag);
  var ref = pos === "beforebegin" ? this : pos === "afterend" ? this.nextSibling : pos === "afterbegin" ? this._c[0] || null : null;
  for (var i = 0; i < kids.length; i++) attach(p, kids[i], ref && ref._p === p ? ref : null);
};
EP.insertAdjacentElement = function (pos, el) {
  pos = String(pos).toLowerCase();
  if (pos === "beforebegin") { if (!this._p) return null; attach(this._p, el, this); }
  else if (pos === "afterend") { if (!this._p) return null; attach(this._p, el, this.nextSibling); }
  else if (pos === "afterbegin") attach(this, el, this._c[0] || null);
  else attach(this, el, null);
  return el;
};
EP.insertAdjacentText = function (pos, t) { this.insertAdjacentElement(pos, doc().createTextNode(t)); };
EP.matches = function (s) { return HZ.matchList(this, HZ.parseSelector(String(s)), null); };
EP.webkitMatchesSelector = EP.msMatchesSelector = EP.mozMatchesSelector = EP.matches;
EP.closest = function (s) {
  var l = HZ.parseSelector(String(s));
  for (var n = this; n && isEl(n); n = n._p) if (HZ.matchList(n, l, null)) return n;
  return null;
};

// classList
function TokenList(el, attr) { hide(this, "_el", el); hide(this, "_at", attr); }
var TP = TokenList.prototype;
function toks(t) { var v = getAttr(t._el, t._at); return v ? v.trim().split(/\s+/).filter(Boolean) : []; }
function setToks(t, a) { setAttr(t._el, t._at, a.join(" ")); }
acc(TP, "length", function () { return toks(this).length; });
acc(TP, "value", function () { var v = getAttr(this._el, this._at); return v || ""; }, function (v) { setAttr(this._el, this._at, v); });
TP.item = function (i) { return toks(this)[i] || null; };
TP.contains = function (c) { return toks(this).indexOf(String(c)) >= 0; };
TP.add = function () { var a = toks(this), ch = false; for (var i = 0; i < arguments.length; i++) { var c = String(arguments[i]); if (!c || /\s/.test(c)) throw new HZ.DOMExc("The token provided contains HTML space characters.", "InvalidCharacterError"); if (a.indexOf(c) < 0) { a.push(c); ch = true; } } if (ch || getAttr(this._el, this._at) === null) setToks(this, a); };
TP.remove = function () { var a = toks(this), n = a.length; for (var i = 0; i < arguments.length; i++) { var j; while ((j = a.indexOf(String(arguments[i]))) >= 0) a.splice(j, 1); } if (a.length !== n) setToks(this, a); };
TP.toggle = function (c, force) { c = String(c); var has = this.contains(c); if (force === undefined) force = !has; if (force && !has) this.add(c); if (!force && has) this.remove(c); return !!force; };
TP.replace = function (a, b) { var t = toks(this), i = t.indexOf(String(a)); if (i < 0) return false; t[i] = String(b); setToks(this, t); return true; };
TP.supports = function () { return true; };
TP.forEach = function (f, th) { var a = toks(this); for (var i = 0; i < a.length; i++) f.call(th, a[i], i, this); };
TP.entries = function () { return toks(this).entries(); };
TP.keys = function () { return toks(this).keys(); };
TP.values = function () { return toks(this).values(); };
TP.toString = function () { return this.value; };
TP[Symbol.iterator] = function () { return toks(this).values(); };
G.DOMTokenList = TokenList;
acc(EP, "classList", function () { if (!this._cl) hide(this, "_cl", new TokenList(this, "class")); return this._cl; }, function (v) { setAttr(this, "class", v); });
acc(EP, "part", function () { return new TokenList(this, "part"); });

// dataset
function camel(s) { return s.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); }); }
function kebab(s) { return s.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); }
HZ.camel = camel; HZ.kebab = kebab;
acc(HP, "dataset", function () {
  var el = this;
  if (typeof Proxy === "function") {
    if (!el._ds) hide(el, "_ds", new Proxy({}, {
      get: function (t, k) { if (typeof k !== "string") return undefined; var v = getAttr(el, "data-" + kebab(k)); return v === null ? undefined : v; },
      set: function (t, k, v) { setAttr(el, "data-" + kebab(String(k)), v); return true; },
      has: function (t, k) { return getAttr(el, "data-" + kebab(String(k))) !== null; },
      deleteProperty: function (t, k) { removeAttr(el, "data-" + kebab(String(k))); return true; },
      ownKeys: function () { var o = []; for (var i = 0; i < el._a.length; i += 2) if (el._a[i].indexOf("data-") === 0) o.push(camel(el._a[i].slice(5))); return o; },
      getOwnPropertyDescriptor: function (t, k) { var v = getAttr(el, "data-" + kebab(String(k))); return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; }
    }));
    return el._ds;
  }
  var o = {};
  for (var i = 0; i < el._a.length; i += 2) if (el._a[i].indexOf("data-") === 0) (function (an) {
    acc(o, camel(an.slice(5)), function () { return getAttr(el, an); }, function (v) { setAttr(el, an, v); });
  })(el._a[i]);
  return o;
});
G.DOMStringMap = function DOMStringMap() {};

// style
var STYLE_PROPS = "accentColor alignContent alignItems alignSelf all animation animationDelay animationDirection animationDuration animationFillMode animationIterationCount animationName animationPlayState animationTimingFunction appearance aspectRatio backdropFilter backfaceVisibility background backgroundAttachment backgroundBlendMode backgroundClip backgroundColor backgroundImage backgroundOrigin backgroundPosition backgroundPositionX backgroundPositionY backgroundRepeat backgroundSize blockSize border borderBlock borderBottom borderBottomColor borderBottomLeftRadius borderBottomRightRadius borderBottomStyle borderBottomWidth borderCollapse borderColor borderImage borderInline borderLeft borderLeftColor borderLeftStyle borderLeftWidth borderRadius borderRight borderRightColor borderRightStyle borderRightWidth borderSpacing borderStyle borderTop borderTopColor borderTopLeftRadius borderTopRightRadius borderTopStyle borderTopWidth borderWidth bottom boxShadow boxSizing captionSide caretColor clear clip clipPath color columnCount columnGap columns contain content contentVisibility counterIncrement counterReset cursor direction display emptyCells fill filter flex flexBasis flexDirection flexFlow flexGrow flexShrink flexWrap float font fontFamily fontFeatureSettings fontKerning fontSize fontStretch fontStyle fontVariant fontVariantNumeric fontWeight gap grid gridArea gridAutoColumns gridAutoFlow gridAutoRows gridColumn gridColumnEnd gridColumnGap gridColumnStart gridGap gridRow gridRowEnd gridRowGap gridRowStart gridTemplate gridTemplateAreas gridTemplateColumns gridTemplateRows height hyphens imageRendering inlineSize inset insetBlock insetInline isolation justifyContent justifyItems justifySelf left letterSpacing lineBreak lineHeight listStyle listStyleImage listStylePosition listStyleType margin marginBlock marginBlockEnd marginBlockStart marginBottom marginInline marginInlineEnd marginInlineStart marginLeft marginRight marginTop mask maskImage maxBlockSize maxHeight maxInlineSize maxWidth minBlockSize minHeight minInlineSize minWidth mixBlendMode objectFit objectPosition opacity order orphans outline outlineColor outlineOffset outlineStyle outlineWidth overflow overflowAnchor overflowWrap overflowX overflowY overscrollBehavior padding paddingBlock paddingBlockEnd paddingBlockStart paddingBottom paddingInline paddingInlineEnd paddingInlineStart paddingLeft paddingRight paddingTop pageBreakAfter pageBreakBefore pageBreakInside perspective perspectiveOrigin placeContent placeItems placeSelf pointerEvents position quotes resize right rotate rowGap scale scrollBehavior scrollMargin scrollPadding scrollSnapAlign scrollSnapType scrollbarColor scrollbarGutter scrollbarWidth shapeOutside stroke strokeWidth tabSize tableLayout textAlign textAlignLast textDecoration textDecorationColor textDecorationLine textDecorationStyle textDecorationThickness textIndent textOverflow textRendering textShadow textTransform textUnderlineOffset top touchAction transform transformOrigin transformStyle transition transitionDelay transitionDuration transitionProperty transitionTimingFunction translate unicodeBidi userSelect verticalAlign visibility webkitAppearance webkitBoxOrient webkitLineClamp webkitTextFillColor webkitTransform webkitUserSelect whiteSpace widows width willChange wordBreak wordSpacing wordWrap writingMode zIndex zoom".split(" ");
function Style(el) { hide(this, "_el", el); hide(this, "_parsed", null); }
var SP = Style.prototype;
function decls(st) {
  if (st._parsed) return st._parsed;
  var src = st._el ? getAttr(st._el, "style") || "" : st._own || "", out = [];
  // split on ; outside parentheses and quotes
  var depth = 0, q = "", cur = "";
  for (var i = 0; i < src.length; i++) {
    var c = src.charAt(i);
    if (q) { if (c === q) q = ""; cur += c; continue; }
    if (c === "\"" || c === "'") { q = c; cur += c; continue; }
    if (c === "(") depth++; else if (c === ")") depth--;
    if (c === ";" && depth <= 0) { push(cur); cur = ""; } else cur += c;
  }
  push(cur);
  function push(d) {
    var k = d.indexOf(":");
    if (k <= 0) return;
    var name = d.slice(0, k).trim(), v = d.slice(k + 1).trim(), imp = "";
    if (name.slice(0, 2) !== "--") name = name.toLowerCase();
    var m = /\s*!\s*important\s*$/i.exec(v);
    if (m) { imp = "important"; v = v.slice(0, m.index); }
    for (var j = 0; j < out.length; j += 3) if (out[j] === name) { out.splice(j, 3); break; }
    out.push(name, v, imp);
  }
  hide(st, "_parsed", out);
  return out;
}
function writeDecls(st, d) {
  var s = "";
  for (var i = 0; i < d.length; i += 3) s += (s ? " " : "") + d[i] + ": " + d[i + 1] + (d[i + 2] ? " !important" : "") + ";";
  if (st._el) { setAttr(st._el, "style", s); hide(st, "_parsed", d); }
  else hide(st, "_own", s);
}
SP.getPropertyValue = function (n) { n = String(n); if (n.slice(0, 2) !== "--") n = n.toLowerCase(); var d = decls(this); for (var i = 0; i < d.length; i += 3) if (d[i] === n) return d[i + 1]; return ""; };
SP.getPropertyPriority = function (n) { var d = decls(this); for (var i = 0; i < d.length; i += 3) if (d[i] === n) return d[i + 2]; return ""; };
SP.setProperty = function (n, v, pri) {
  n = String(n); if (n.slice(0, 2) !== "--") n = n.toLowerCase();
  if (v === null || v === undefined || v === "") { this.removeProperty(n); return; }
  v = String(v);
  var d = decls(this).slice(), done = false;
  for (var i = 0; i < d.length; i += 3) if (d[i] === n) { if (d[i + 1] === v && d[i + 2] === (pri || "")) return; d[i + 1] = v; d[i + 2] = pri || ""; done = true; break; }
  if (!done) d.push(n, v, pri || "");
  writeDecls(this, d);
};
SP.removeProperty = function (n) {
  n = String(n); if (n.slice(0, 2) !== "--") n = n.toLowerCase();
  var d = decls(this).slice();
  for (var i = 0; i < d.length; i += 3) if (d[i] === n) { var v = d[i + 1]; d.splice(i, 3); writeDecls(this, d); return v; }
  return "";
};
SP.item = function (i) { var d = decls(this); return d[i * 3] || ""; };
acc(SP, "length", function () { return decls(this).length / 3; });
acc(SP, "cssText", function () { return this._el ? getAttr(this._el, "style") || "" : this._own || ""; }, function (v) { if (this._el) { setAttr(this._el, "style", String(v)); this._parsed = null; } else { hide(this, "_own", String(v)); this._parsed = null; } });
acc(SP, "parentRule", function () { return null; });
STYLE_PROPS.forEach(function (p) {
  var css = p.indexOf("webkit") === 0 ? "-" + kebab(p) : kebab(p);
  acc(SP, p, function () { return this.getPropertyValue(css); }, function (v) { this.setProperty(css, v); });
  if (css !== p) acc(SP, css, function () { return this.getPropertyValue(css); }, function (v) { this.setProperty(css, v); });
});
acc(SP, "cssFloat", function () { return this.getPropertyValue("float"); }, function (v) { this.setProperty("float", v); });
G.CSSStyleDeclaration = Style;
HZ.Style = Style;
acc(EP, "style", function () {
  if (!this._sty) {
    var st = new Style(this);
    hide(this, "_sty", typeof Proxy === "function" ? new Proxy(st, {
      get: function (t, k, r) { if (typeof k === "string" && !(k in t) && /^[a-z]/i.test(k) && k !== "then" && k !== "toJSON") return t.getPropertyValue(kebab(k)); return t[k]; },
      set: function (t, k, v) { if (typeof k === "string" && !(k in t) && /^[a-zA-Z-]/.test(k)) { t.setProperty(k.slice(0, 2) === "--" ? k : kebab(k), v); return true; } t[k] = v; return true; }
    }) : st);
  }
  return this._sty;
}, function (v) { setAttr(this, "style", String(v)); });
acc(SVGElement.prototype, "style", Object.getOwnPropertyDescriptor(EP, "style").get, Object.getOwnPropertyDescriptor(EP, "style").set);

// geometry (from Horizon's last layout)
function DOMRect(x, y, w, h) { this.x = x || 0; this.y = y || 0; this.width = w || 0; this.height = h || 0; this.top = this.y; this.left = this.x; this.right = this.x + this.width; this.bottom = this.y + this.height; }
DOMRect.prototype.toJSON = function () { return { x: this.x, y: this.y, width: this.width, height: this.height, top: this.top, left: this.left, right: this.right, bottom: this.bottom }; };
DOMRect.fromRect = function (r) { r = r || {}; return new DOMRect(r.x, r.y, r.width, r.height); };
G.DOMRect = DOMRect; G.DOMRectReadOnly = DOMRect;
function rect(el) {
  if (!el._ling || !HZ.isConnected(el)) return [0, 0, 0, 0];
  var r = HZ.sync("rect", el._id);
  return r || [0, 0, 0, 0];
}
EP.getBoundingClientRect = function () { var r = rect(this); return new DOMRect(r[0] - G.scrollX, r[1] - G.scrollY, r[2], r[3]); };
EP.getClientRects = function () { var r = this.getBoundingClientRect(); return list(r.width || r.height ? [r] : []); };
acc(HP, "offsetWidth", function () { return Math.round(rect(this)[2]); });
acc(HP, "offsetHeight", function () { return Math.round(rect(this)[3]); });
acc(HP, "offsetTop", function () { return Math.round(rect(this)[1]); });
acc(HP, "offsetLeft", function () { return Math.round(rect(this)[0]); });
acc(HP, "offsetParent", function () { return HZ.isConnected(this) ? doc().body : null; });
acc(EP, "clientWidth", function () { if (this === doc().documentElement) return G.innerWidth; return Math.round(rect(this)[2]); });
acc(EP, "clientHeight", function () { if (this === doc().documentElement) return G.innerHeight; return Math.round(rect(this)[3]); });
acc(EP, "clientTop", function () { return 0; }); acc(EP, "clientLeft", function () { return 0; });
acc(EP, "scrollWidth", function () { return Math.round(rect(this)[2]); });
acc(EP, "scrollHeight", function () { if (this === doc().documentElement || this === doc().body) return HZ.sync("pageh") || 0; return Math.round(rect(this)[3]); });
acc(EP, "scrollTop", function () { return this === doc().documentElement || this === doc().body ? G.scrollY : this._st || 0; }, function (v) { if (this === doc().documentElement || this === doc().body) G.scrollTo(G.scrollX, v); else hide(this, "_st", +v || 0); });
acc(EP, "scrollLeft", function () { return this._sl || 0; }, function (v) { hide(this, "_sl", +v || 0); });
EP.scrollIntoView = function () { var r = rect(this); J.push("S", 0, Math.max(0, r[1] - 10)); };
EP.scrollTo = EP.scroll = function (x, y) { if (typeof x === "object" && x) { y = x.top; } if (this === doc().documentElement) G.scrollTo(0, y); else hide(this, "_st", +y || 0); };
EP.scrollBy = function () {};
EP.focus = function () { HZ.setFocus(this); };
EP.blur = function () { if (doc().activeElement === this) HZ.setFocus(null); };
HP.click = function () { HZ.synthClick(this); };
EP.animate = function () {
  var a = { finished: typeof Promise === "function" ? Promise.resolve() : null, playState: "finished", currentTime: 0, effect: null, onfinish: null, oncancel: null, cancel: function () {}, finish: function () {}, play: function () {}, pause: function () {}, reverse: function () {}, addEventListener: function () {}, removeEventListener: function () {}, commitStyles: function () {}, persist: function () {} };
  if (a.finished) a.finished.then(function () { if (typeof a.onfinish === "function") a.onfinish({}); });
  return a;
};
EP.getAnimations = function () { return []; };
EP.requestFullscreen = function () { return typeof Promise === "function" ? Promise.reject(new HZ.DOMExc("Fullscreen is not available", "NotSupportedError")) : undefined; };
EP.setPointerCapture = EP.releasePointerCapture = function () {};
EP.hasPointerCapture = function () { return false; };
EP.checkVisibility = function () { var r = rect(this); return r[2] > 0 || r[3] > 0; };
EP.computedStyleMap = function () { var cs = G.getComputedStyle(this); return { get: function (p) { return { value: cs.getPropertyValue(p), toString: function () { return this.value; } }; } }; };
EP.attachShadow = function (init) {
  // The shadow tree is kept here as the DOM has it, and Horizon's own tree shows it flattened:
  // the host's children there are the shadow root's, and each <slot> holds the light children
  // assigned to it (the projection is redone when the journal is flushed).
  if (this._shadow) throw new HZ.DOMExc("Shadow root cannot be created on a host which already hosts a shadow tree.", "NotSupportedError");
  var sr = doc().createDocumentFragment();
  Object.setPrototypeOf(sr, ShadowRoot.prototype);
  hide(sr, "host", this); hide(sr, "mode", init && init.mode || "open");
  hide(sr, "delegatesFocus", !!(init && init.delegatesFocus));
  hide(this, "_shadow", sr);
  hide(sr, "_host", this);
  HZ.touched(this);
  return sr;
};
// ── projecting shadow trees into Horizon's tree ──
var dirtyHosts = [];
function hostOf(n) {
  // the shadow host whose tree n (a slot, a shadow root) belongs to
  for (var x = n; x; x = x._p) if (x._host) return x._host;
  return null;
}
HZ.touched = function (p) {
  if (!p) return;
  var h = p._shadow ? p : p._host ? p._host : p._tag === "slot" ? hostOf(p) : null;
  if (h && dirtyHosts.indexOf(h) < 0) dirtyHosts.push(h);
};
function lingIds(nodes) {
  var o = [];
  for (var i = 0; i < nodes.length; i++) {
    var c = nodes[i];
    if (c._tag === "#fragment") { o = o.concat(lingIds(c._c)); continue; }
    if (c._ling) o.push(c._id);
  }
  return o;
}
function slotsIn(sr) {
  var out = [];
  HZ.walk(sr, function (n) { if (n._tag === "slot") out.push(n); });
  return out;
}
function assigned(host, slot) {
  var name = HZ.getAttr(slot, "name") || "", out = [], kids = host._c;
  for (var i = 0; i < kids.length; i++) {
    var c = kids[i];
    if (c._tag === "#comment") continue;
    var s = c._tag === "#text" ? "" : HZ.getAttr(c, "slot") || "";
    if (c._tag === "#text" && !/\S/.test(c._t) && name !== "") continue;
    if (s === name) out.push(c);
  }
  return out;
}
var emittedCss = {};
function scopeCss(css, tag) {
  return String(css)
    .replace(/:host-context\(([^)]*)\)/g, "$1 " + tag)
    .replace(/:host\(([^)]*)\)/g, tag + "$1")
    .replace(/:host\b/g, tag)
    .replace(/::slotted\(([^)]*)\)/g, "$1")
    .replace(/::part\(([^)]*)\)/g, "[part~=\"$1\"]");
}
function emitCss(css, tag) {
  var key = tag + "|" + css;
  if (emittedCss[key]) return;
  emittedCss[key] = true;
  J.push("Y", scopeCss(css, tag));
}
HZ.emitCss = emitCss;
function project(h) {
  var sr = h._shadow;
  var ids = lingIds(sr._c);
  // a shadow root nothing has been drawn into yet (its component did not render): the host keeps
  // showing its own children, as the page's server drew them
  var drawn = false;
  for (var d = 0; d < sr._c.length; d++) { var x = sr._c[d]; if (x._tag !== "#comment" && x._tag !== "style" && (x._tag !== "#text" || /\S/.test(x._t))) { drawn = true; break; } }
  if (!drawn) ids = lingIds(h._c);
  var key = ids.join(",");
  if (h._ling && h._oc !== key) { hide(h, "_oc", key); J.push("O", h._id, ids); }
  if (!drawn) return;
  var slots = slotsIn(sr);
  var everyone = {};
  for (var i = 0; i < slots.length; i++) {
    var sl = slots[i], as = assigned(h, sl);
    for (var a = 0; a < as.length; a++) everyone[as[a]._id] = true;
    var sids = lingIds(as.length ? as : sl._c), skey = sids.join(",");
    if (sl._ling && sl._oc !== skey) { hide(sl, "_oc", skey); J.push("O", sl._id, sids); }
  }
  // light children no slot takes are not shown
  var hidden = [];
  for (var k = 0; k < h._c.length; k++) { var c = h._c[k]; if (c._ling && !everyone[c._id] && ids.indexOf(c._id) < 0) hidden.push(c._id); }
  if (hidden.length) J.push("O", -1, hidden);
  // the shadow tree's own <style>s, scoped to the host's tag
  HZ.walk(sr, function (n) { if (n._tag === "style") emitCss(n._src !== undefined ? n._src : HZ.textOf(n), h._tag); });
  var ass = sr._ass || [];
  for (var q = 0; q < ass.length; q++) if (ass[q] && ass[q]._text) emitCss(ass[q]._text, h._tag);
}
HZ.flushHooks.unshift(function () {
  var guard = 0;
  while (dirtyHosts.length && guard++ < 50) {
    var list = dirtyHosts; dirtyHosts = [];
    for (var i = 0; i < list.length; i++) project(list[i]);
  }
});
acc(EP, "shadowRoot", function () { return this._shadow && this._shadow.mode === "open" ? this._shadow : null; });
acc(EP, "assignedSlot", function () {
  var h = this._p;
  if (!h || !h._shadow) return null;
  var want = HZ.getAttr(this, "slot") || "", hit = null;
  HZ.walk(h._shadow, function (n) { if (n._tag === "slot" && (HZ.getAttr(n, "name") || "") === want) { hit = n; return true; } });
  return hit;
});
acc(ShadowRoot.prototype, "innerHTML", function () { return HZ.serialize(this); }, function (v) { HZ.setHTML(this, String(v)); });
acc(ShadowRoot.prototype, "activeElement", function () { return null; });
ShadowRoot.prototype.getElementById = function (id) { var hit = null; HZ.walk(this, function (n) { if (getAttr(n, "id") === id) { hit = n; return true; } }); return hit; };
acc(ShadowRoot.prototype, "adoptedStyleSheets", function () { return this._ass || []; }, function (v) { hide(this, "_ass", Array.prototype.slice.call(v || [])); HZ.touched(this._host); });

// on<event> handler properties
var HANDLERS = "abort afterprint animationend animationiteration animationstart auxclick beforeinput beforeprint beforeunload blur cancel canplay canplaythrough change click close contextmenu copy cuechange cut dblclick drag dragend dragenter dragleave dragover dragstart drop durationchange emptied ended error focus focusin focusout formdata gotpointercapture hashchange input invalid keydown keypress keyup languagechange load loadeddata loadedmetadata loadend loadstart lostpointercapture message messageerror mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup offline online pagehide pageshow paste pause play playing pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup popstate progress ratechange rejectionhandled reset resize scroll scrollend securitypolicyviolation seeked seeking select selectionchange selectstart slotchange stalled storage submit suspend timeupdate toggle touchcancel touchend touchmove touchstart transitioncancel transitionend transitionrun transitionstart unhandledrejection unload volumechange waiting wheel visibilitychange readystatechange DOMContentLoaded".split(" ");
HZ.inline = {};
HZ.handlerOf = function (t, type) {
  var h = t["_on" + type];
  if (typeof h === "function") return h;
  if (t._ling && t._a && getAttr(t, "on" + type) !== null) { var f = HZ.inline[t._id + ":" + type]; if (typeof f === "function") return f; }
  if (t === G.document || t === G) {
    // <body onload=...> is the window's
    if (t === G && (type === "load" || type === "unload" || type === "beforeunload" || type === "resize" || type === "hashchange" || type === "popstate")) {
      var b = G.document.body;
      if (b && getAttr(b, "on" + type) !== null) { var bf = HZ.inline[b._id + ":" + type]; if (typeof bf === "function") return bf; }
    }
  }
  return null;
};
G.__hz_inl = function (id, type, f) { HZ.inline[id + ":" + type] = f; };
function defHandlers(P) {
  HANDLERS.forEach(function (t) {
    acc(P, "on" + t, function () { var h = this["_on" + t]; if (h !== undefined) return h; return HZ.inline[this._id + ":" + t] || null; },
      function (f) { hide(this, "_on" + t, typeof f === "function" ? f : null); if (typeof f === "function") HZ.listening && HZ.listening(t); });
  });
}
defHandlers(HP); defHandlers(SVGElement.prototype); defHandlers(DP);
HZ.defHandlers = defHandlers;

// ── forms ──
function cp(name) { return HZ.CTORS[name].prototype; }
var IP = cp("HTMLInputElement"), TAP = cp("HTMLTextAreaElement"), SEP = cp("HTMLSelectElement"), OP = cp("HTMLOptionElement"), BP = cp("HTMLButtonElement"), FMP = cp("HTMLFormElement");
function inputType(el) { var t = (getAttr(el, "type") || "text").toLowerCase(); return /^(hidden|text|search|tel|url|email|password|date|month|week|time|datetime-local|number|range|color|checkbox|radio|file|submit|image|reset|button)$/.test(t) ? t : "text"; }
acc(IP, "type", function () { return inputType(this); }, function (v) { setAttr(this, "type", v); });
function valueOf(el) {
  if (el._v !== undefined) return el._v;
  if (el._tag === "textarea") return el._src !== undefined ? el._src : HZ.textOf(el);
  var v = getAttr(el, "value");
  if (el._tag === "input" && (inputType(el) === "checkbox" || inputType(el) === "radio")) return v === null ? "on" : v;
  return v === null ? "" : v;
}
function setValue(el, v) {
  v = v === null || v === undefined ? "" : String(v);
  if (el._tag === "input" && /^(checkbox|radio|hidden|submit|reset|button|image)$/.test(inputType(el))) { setAttr(el, "value", v); return; }
  hide(el, "_v", v);
  J.push("v", el._id, v);
}
HZ.valueOf = valueOf;
acc(IP, "value", function () { return valueOf(this); }, function (v) { setValue(this, v); });
acc(TAP, "value", function () { return valueOf(this); }, function (v) { setValue(this, v); });
acc(IP, "defaultValue", function () { return getAttr(this, "value") || ""; }, function (v) { setAttr(this, "value", v); });
acc(TAP, "defaultValue", function () { return this._src || ""; }, function (v) { HZ.setText(this, v); });
acc(TAP, "textLength", function () { return valueOf(this).length; });
acc(IP, "valueAsNumber", function () { var n = parseFloat(valueOf(this)); return isNaN(n) ? NaN : n; }, function (v) { setValue(this, String(v)); });
acc(IP, "checked", function () { return this._ck !== undefined ? this._ck : getAttr(this, "checked") !== null; }, function (v) {
  v = !!v;
  hide(this, "_ck", v);
  J.push("k", this._id, v ? 1 : 0);
  if (v && inputType(this) === "radio") {
    var nm = getAttr(this, "name"), self = this;
    if (nm) HZ.walk(this.form || doc(), function (o) { if (o !== self && o._tag === "input" && inputType(o) === "radio" && getAttr(o, "name") === nm && o.checked) { hide(o, "_ck", false); J.push("k", o._id, 0); } });
  }
});
acc(IP, "defaultChecked", function () { return getAttr(this, "checked") !== null; }, function (v) { if (v) setAttr(this, "checked", ""); else removeAttr(this, "checked"); });
acc(IP, "indeterminate", function () { return !!this._ind; }, function (v) { hide(this, "_ind", !!v); });
acc(IP, "files", function () { return list([]); });
acc(IP, "selectionStart", function () { return valueOf(this).length; }, function () {});
acc(IP, "selectionEnd", function () { return valueOf(this).length; }, function () {});
acc(TAP, "selectionStart", function () { return valueOf(this).length; }, function () {});
acc(TAP, "selectionEnd", function () { return valueOf(this).length; }, function () {});
IP.select = TAP.select = function () {};
IP.setSelectionRange = TAP.setSelectionRange = function () {};
IP.setRangeText = TAP.setRangeText = function () {};
IP.showPicker = function () {};
IP.stepUp = function (n) { setValue(this, String((parseFloat(valueOf(this)) || 0) + (n || 1) * (parseFloat(getAttr(this, "step")) || 1))); };
IP.stepDown = function (n) { IP.stepUp.call(this, -(n || 1)); };
[IP, TAP, SEP, BP].forEach(function (P) {
  reflect(P, "name"); reflect(P, "disabled", "disabled", "bool"); reflect(P, "required", "required", "bool"); reflect(P, "autocomplete");
  acc(P, "form", function () { var f = getAttr(this, "form"); if (f) return HZ.getById(f); for (var n = this._p; n; n = n._p) if (n._tag === "form") return n; return null; });
  acc(P, "labels", function () { var id = getAttr(this, "id"), out = []; if (id) HZ.walk(doc(), function (n) { if (n._tag === "label" && getAttr(n, "for") === id) out.push(n); }); return list(out); });
  acc(P, "validity", function () { var ok = !(getAttr(this, "required") !== null && !valueOf(this)); return { valid: ok, valueMissing: !ok, typeMismatch: false, patternMismatch: false, tooLong: false, tooShort: false, rangeUnderflow: false, rangeOverflow: false, stepMismatch: false, badInput: false, customError: !!this._cv }; });
  acc(P, "validationMessage", function () { return this._cv || ""; });
  acc(P, "willValidate", function () { return true; });
  P.checkValidity = P.reportValidity = function () { return !(getAttr(this, "required") !== null && !valueOf(this)) && !this._cv; };
  P.setCustomValidity = function (m) { hide(this, "_cv", String(m)); };
});
["placeholder", "pattern", "accept", "alt", "inputMode", "min", "max", "step", "dirName", "list"].forEach(function (p) { reflect(IP, p, p.toLowerCase()); });
reflect(IP, "readOnly", "readonly", "bool"); reflect(IP, "multiple", "multiple", "bool"); reflect(IP, "maxLength", "maxlength", "num"); reflect(IP, "minLength", "minlength", "num"); reflect(IP, "size", "size", "num");
reflect(IP, "src", "src", "url"); reflect(IP, "formAction", "formaction", "url"); reflect(IP, "formMethod", "formmethod");
reflect(TAP, "placeholder"); reflect(TAP, "readOnly", "readonly", "bool"); reflect(TAP, "rows", "rows", "num"); reflect(TAP, "cols", "cols", "num"); reflect(TAP, "maxLength", "maxlength", "num"); reflect(TAP, "wrap");
acc(TAP, "type", function () { return "textarea"; });
acc(BP, "type", function () { var t = (getAttr(this, "type") || "submit").toLowerCase(); return t === "button" || t === "reset" ? t : "submit"; }, function (v) { setAttr(this, "type", v); });
acc(BP, "value", function () { return getAttr(this, "value") || ""; }, function (v) { setAttr(this, "value", v); });
reflect(BP, "formAction", "formaction", "url");
// select / option
function options(sel) { var o = []; HZ.walk(sel, function (n) { if (n._tag === "option") o.push(n); }); return o; }
function selIndex(sel) {
  if (sel._si !== undefined) return sel._si;
  var o = options(sel), last = -1;
  for (var i = 0; i < o.length; i++) if (getAttr(o[i], "selected") !== null) last = i;
  if (last < 0 && o.length && getAttr(sel, "multiple") === null && !(+getAttr(sel, "size") > 1)) last = 0;
  return last;
}
function setSelIndex(sel, i) { hide(sel, "_si", i); J.push("s", sel._id, i); }
acc(SEP, "options", function () { var o = list(options(this), true), sel = this; hide(o, "selectedIndex", selIndex(this)); hide(o, "add", function (op, b) { sel.add(op, b); }); hide(o, "remove", function (i) { sel.remove(i); }); return o; });
acc(SEP, "length", function () { return options(this).length; }, function () {});
acc(SEP, "selectedIndex", function () { return selIndex(this); }, function (i) { setSelIndex(this, +i); });
acc(SEP, "value", function () { var o = options(this)[selIndex(this)]; return o ? o.value : ""; }, function (v) { var o = options(this); for (var i = 0; i < o.length; i++) if (o[i].value === String(v)) { setSelIndex(this, i); return; } setSelIndex(this, -1); });
acc(SEP, "selectedOptions", function () { var o = options(this)[selIndex(this)]; return list(o ? [o] : []); });
acc(SEP, "type", function () { return getAttr(this, "multiple") !== null ? "select-multiple" : "select-one"; });
reflect(SEP, "multiple", "multiple", "bool"); reflect(SEP, "size", "size", "num");
SEP.item = function (i) { return options(this)[i] || null; };
SEP.namedItem = function (n) { var o = options(this); for (var i = 0; i < o.length; i++) if (getAttr(o[i], "id") === n || getAttr(o[i], "name") === n) return o[i]; return null; };
SEP.add = function (op, before) { if (typeof before === "number") before = options(this)[before]; this.insertBefore(op, before && before._p === this ? before : null); };
SEP.remove = function (i) { if (arguments.length === 0) { Element.prototype.remove.call(this); return; } var o = options(this)[i]; if (o) o.remove(); };
acc(OP, "value", function () { var v = getAttr(this, "value"); return v === null ? HZ.textOf(this).replace(/\s+/g, " ").trim() : v; }, function (v) { setAttr(this, "value", v); });
acc(OP, "text", function () { return HZ.textOf(this).replace(/\s+/g, " ").trim(); }, function (v) { HZ.setText(this, v); });
acc(OP, "label", function () { var l = getAttr(this, "label"); return l === null ? this.text : l; }, function (v) { setAttr(this, "label", v); });
acc(OP, "index", function () { var s = this.closest("select"); return s ? options(s).indexOf(this) : 0; });
acc(OP, "selected", function () { var s = this.closest("select"); return s ? options(s)[selIndex(s)] === this : getAttr(this, "selected") !== null; }, function (v) { var s = this.closest("select"); if (s && v) setSelIndex(s, options(s).indexOf(this)); });
acc(OP, "defaultSelected", function () { return getAttr(this, "selected") !== null; }, function (v) { if (v) setAttr(this, "selected", ""); else removeAttr(this, "selected"); });
reflect(OP, "disabled", "disabled", "bool");
acc(OP, "form", function () { var s = this.closest("select"); return s ? s.form : null; });
G.Option = function Option(text, value, defSel, sel) {
  var o = doc().createElement("option");
  if (text !== undefined) o.text = text;
  if (value !== undefined) o.value = value;
  if (defSel) o.defaultSelected = true;
  return o;
};
G.Option.prototype = OP;
// form
reflect(FMP, "action", "action", "url"); reflect(FMP, "method"); reflect(FMP, "name"); reflect(FMP, "target"); reflect(FMP, "enctype"); reflect(FMP, "encoding", "enctype");
reflect(FMP, "acceptCharset", "accept-charset"); reflect(FMP, "noValidate", "novalidate", "bool"); reflect(FMP, "autocomplete");
acc(FMP, "method", function () { return (getAttr(this, "method") || "get").toLowerCase() === "post" ? "post" : "get"; }, function (v) { setAttr(this, "method", v); });
acc(FMP, "action", function () { var a = getAttr(this, "action"); return HZ.resolve(a === null || a === "" ? G.location.href : a); }, function (v) { setAttr(this, "action", v); });
function formControls(f) {
  var out = [], id = getAttr(f, "id");
  HZ.walk(doc(), function (n) {
    if (!/^(input|select|textarea|button|fieldset|output|object)$/.test(n._tag)) return;
    var fa = getAttr(n, "form");
    if (fa !== null ? fa === id : f.contains(n)) out.push(n);
  });
  return out;
}
acc(FMP, "elements", function () {
  var a = list(formControls(this), true);
  for (var i = 0; i < a.length; i++) { var nm = getAttr(a[i], "name") || getAttr(a[i], "id"); if (nm && !(nm in a) && !/^\d+$/.test(nm)) hide(a, nm, a[i]); }
  return a;
});
acc(FMP, "length", function () { return formControls(this).length; });
FMP.submit = function () { HZ.flush(); J.push("F", this._id, -1); };
FMP.requestSubmit = function (submitter) {
  if (!this.checkValidity()) return;
  var ev = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: submitter || null });
  if (this.dispatchEvent(ev)) J.push("F", this._id, submitter ? submitter._id : -1);
};
FMP.reset = function () {
  var ev = new Event("reset", { bubbles: true, cancelable: true });
  if (!this.dispatchEvent(ev)) return;
  formControls(this).forEach(function (c) { delete c._v; delete c._ck; delete c._si; });
  J.push("R", this._id);
};
FMP.checkValidity = FMP.reportValidity = function () {
  if (getAttr(this, "novalidate") !== null) return true;
  var c = formControls(this);
  for (var i = 0; i < c.length; i++) if (c[i].checkValidity && !c[i].checkValidity()) return false;
  return true;
};
FMP.namedItem = function (n) { return this.elements.namedItem(n); };
// a form's controls are reachable by name: form.username
if (typeof Proxy !== "function") { /* by name lookups need Proxy; elements[name] works */ }

// other reflected element properties
var AP = cp("HTMLAnchorElement");
reflect(AP, "target"); reflect(AP, "rel"); reflect(AP, "download"); reflect(AP, "hreflang"); reflect(AP, "type"); reflect(AP, "referrerPolicy", "referrerpolicy"); reflect(AP, "ping");
acc(AP, "href", function () { var v = getAttr(this, "href"); return v === null ? "" : HZ.resolve(v); }, function (v) { setAttr(this, "href", v); });
acc(AP, "text", function () { return HZ.textOf(this); }, function (v) { HZ.setText(this, v); });
acc(AP, "relList", function () { return new TokenList(this, "rel"); });
["protocol", "host", "hostname", "port", "pathname", "search", "hash", "origin", "username", "password"].forEach(function (p) {
  acc(AP, p, function () { try { return new URL(this.href)[p]; } catch (e) { return ""; } }, function (v) { try { var u = new URL(this.href); u[p] = v; setAttr(this, "href", u.href); } catch (e) {} });
});
AP.toString = function () { return this.href; };
cp("HTMLAreaElement").toString = AP.toString;
acc(cp("HTMLAreaElement"), "href", Object.getOwnPropertyDescriptor(AP, "href").get, Object.getOwnPropertyDescriptor(AP, "href").set);
var IMP = cp("HTMLImageElement");
reflect(IMP, "src", "src", "url"); reflect(IMP, "alt"); reflect(IMP, "srcset"); reflect(IMP, "sizes"); reflect(IMP, "crossOrigin", "crossorigin"); reflect(IMP, "useMap", "usemap"); reflect(IMP, "isMap", "ismap", "bool");
reflect(IMP, "loading"); reflect(IMP, "decoding"); reflect(IMP, "referrerPolicy", "referrerpolicy"); reflect(IMP, "fetchPriority", "fetchpriority");
acc(IMP, "width", function () { var w = parseInt(getAttr(this, "width"), 10); return isNaN(w) ? Math.round(rect(this)[2]) : w; }, function (v) { setAttr(this, "width", String(v)); });
acc(IMP, "height", function () { var h = parseInt(getAttr(this, "height"), 10); return isNaN(h) ? Math.round(rect(this)[3]) : h; }, function (v) { setAttr(this, "height", String(v)); });
acc(IMP, "naturalWidth", function () { return this.width; }); acc(IMP, "naturalHeight", function () { return this.height; });
acc(IMP, "complete", function () { return true; });
acc(IMP, "currentSrc", function () { return this.src; });
IMP.decode = function () { return Promise.resolve(); };
G.Image = function Image(w, h) { var i = doc().createElement("img"); if (w !== undefined) i.width = w; if (h !== undefined) i.height = h; return i; };
G.Image.prototype = IMP;
var SCP = cp("HTMLScriptElement");
reflect(SCP, "src", "src", "url"); reflect(SCP, "type"); reflect(SCP, "async", "async", "bool"); reflect(SCP, "defer", "defer", "bool"); reflect(SCP, "noModule", "nomodule", "bool");
reflect(SCP, "crossOrigin", "crossorigin"); reflect(SCP, "integrity"); reflect(SCP, "charset"); reflect(SCP, "referrerPolicy", "referrerpolicy");
acc(SCP, "text", function () { return this._src !== undefined ? this._src : HZ.textOf(this); }, function (v) { HZ.setText(this, v); });
acc(cp("HTMLStyleElement"), "sheet", function () { return { cssRules: [], rules: [], insertRule: function () { return 0; }, deleteRule: function () {}, disabled: false }; });
acc(cp("HTMLLinkElement"), "sheet", function () { return getAttr(this, "rel") === "stylesheet" ? { cssRules: [], rules: [], insertRule: function () { return 0; }, deleteRule: function () {} } : null; });
var LKP = cp("HTMLLinkElement");
reflect(LKP, "href", "href", "url"); reflect(LKP, "rel"); reflect(LKP, "as"); reflect(LKP, "media"); reflect(LKP, "type"); reflect(LKP, "crossOrigin", "crossorigin"); reflect(LKP, "integrity"); reflect(LKP, "hreflang");
acc(LKP, "relList", function () { return new TokenList(this, "rel"); });
LKP.relList; // supports() answers true
var MTP = cp("HTMLMetaElement");
reflect(MTP, "name"); reflect(MTP, "content"); reflect(MTP, "httpEquiv", "http-equiv"); reflect(MTP, "charset");
var LBP = cp("HTMLLabelElement");
reflect(LBP, "htmlFor", "for");
acc(LBP, "control", function () { var f = getAttr(this, "for"); if (f) return HZ.getById(f); return this.querySelector("input,select,textarea,button"); });
var IFP = cp("HTMLIFrameElement");
reflect(IFP, "src", "src", "url"); reflect(IFP, "name"); reflect(IFP, "allow"); reflect(IFP, "width"); reflect(IFP, "height"); reflect(IFP, "loading"); reflect(IFP, "srcdoc");
acc(IFP, "sandbox", function () { return new TokenList(this, "sandbox"); });
// frames are not loaded: no window or document inside (a page cannot reach into another site through them)
acc(IFP, "contentWindow", function () { return null; });
acc(IFP, "contentDocument", function () { return null; });
var TCP = cp("HTMLTableCellElement");
reflect(TCP, "colSpan", "colspan", "num"); reflect(TCP, "rowSpan", "rowspan", "num"); reflect(TCP, "headers"); reflect(TCP, "scope"); reflect(TCP, "abbr");
acc(TCP, "cellIndex", function () { return this._p ? elKids(this._p).indexOf(this) : -1; });
var TRP = cp("HTMLTableRowElement");
acc(TRP, "cells", function () { return list(elKids(this).filter(function (n) { return n._tag === "td" || n._tag === "th"; }), true); });
acc(TRP, "rowIndex", function () { var t = this.closest("table"); return t ? t.rows.indexOf(this) : -1; });
TRP.insertCell = function (i) { var c = doc().createElement("td"); var k = this.cells; this.insertBefore(c, i >= 0 && k[i] ? k[i] : null); return c; };
TRP.deleteCell = function (i) { var c = this.cells[i]; if (c) c.remove(); };
var TBP = cp("HTMLTableElement");
acc(TBP, "rows", function () { var o = []; HZ.walk(this, function (n) { if (n._tag === "tr") o.push(n); }); return list(o, true); });
acc(TBP, "tBodies", function () { return list(elKids(this).filter(function (n) { return n._tag === "tbody"; }), true); });
acc(TBP, "tHead", function () { return elKids(this).filter(function (n) { return n._tag === "thead"; })[0] || null; });
acc(TBP, "tFoot", function () { return elKids(this).filter(function (n) { return n._tag === "tfoot"; })[0] || null; });
acc(TBP, "caption", function () { return elKids(this).filter(function (n) { return n._tag === "caption"; })[0] || null; });
TBP.insertRow = function (i) { var r = doc().createElement("tr"), rows = this.rows, b = this.tBodies[0] || this; if (i >= 0 && rows[i]) rows[i]._p.insertBefore(r, rows[i]); else b.appendChild(r); return r; };
TBP.deleteRow = function (i) { var r = this.rows[i < 0 ? this.rows.length - 1 : i]; if (r) r.remove(); };
TBP.createTBody = function () { var b = doc().createElement("tbody"); this.appendChild(b); return b; };
TBP.createTHead = function () { var h = this.tHead; if (h) return h; h = doc().createElement("thead"); this.insertBefore(h, this.firstChild); return h; };
TBP.createTFoot = function () { var f = this.tFoot; if (f) return f; f = doc().createElement("tfoot"); this.appendChild(f); return f; };
TBP.createCaption = function () { var c = this.caption; if (c) return c; c = doc().createElement("caption"); this.insertBefore(c, this.firstChild); return c; };
var TSP = cp("HTMLTableSectionElement");
acc(TSP, "rows", function () { return list(elKids(this).filter(function (n) { return n._tag === "tr"; }), true); });
TSP.insertRow = function (i) { var r = doc().createElement("tr"), rows = this.rows; this.insertBefore(r, i >= 0 && rows[i] ? rows[i] : null); return r; };
TSP.deleteRow = function (i) { var r = this.rows[i]; if (r) r.remove(); };
var DTP = cp("HTMLDetailsElement");
reflect(DTP, "open", "open", "bool");
var DLP = cp("HTMLDialogElement");
reflect(DLP, "open", "open", "bool");
DLP.show = DLP.showModal = function () { setAttr(this, "open", ""); };
DLP.close = function (rv) { if (rv !== undefined) this.returnValue = rv; removeAttr(this, "open"); this.dispatchEvent(new Event("close")); };
var TPP = cp("HTMLTemplateElement");
acc(TPP, "content", function () {
  if (!this._content) {
    var f = doc().createDocumentFragment();
    // the template's children (Horizon parses them as children) move into its content
    var kids = this._c.slice();
    for (var i = 0; i < kids.length; i++) attach(f, kids[i], null);
    hide(this, "_content", f);
  }
  return this._content;
});
var SLP = cp("HTMLSlotElement");
reflect(SLP, "name");
SLP.assignedNodes = function (opt) { var h = hostOf(this); var a = h ? assigned(h, this) : []; if (!a.length && opt && opt.flatten) a = this._c.slice(); return a; };
SLP.assignedElements = function (opt) { return this.assignedNodes(opt).filter(function (n) { return n._tag.charAt(0) !== "#"; }); };
SLP.assign = function () {};
var OLP = cp("HTMLOListElement");
reflect(OLP, "start", "start", "num"); reflect(OLP, "reversed", "reversed", "bool");
var LIP = cp("HTMLLIElement");
reflect(LIP, "value", "value", "num");
var PRP = cp("HTMLProgressElement");
reflect(PRP, "value", "value", "num"); reflect(PRP, "max", "max", "num");
var MP = HTMLMediaElement.prototype;
reflect(MP, "src", "src", "url"); reflect(MP, "autoplay", "autoplay", "bool"); reflect(MP, "loop", "loop", "bool"); reflect(MP, "controls", "controls", "bool");
reflect(MP, "muted", "muted", "bool"); reflect(MP, "preload"); reflect(MP, "poster", "poster", "url"); reflect(MP, "crossOrigin", "crossorigin"); reflect(MP, "playsInline", "playsinline", "bool");
["currentTime", "volume", "playbackRate", "defaultPlaybackRate"].forEach(function (p, i) { acc(MP, p, function () { var v = this["_" + p]; return v === undefined ? (i === 0 ? 0 : 1) : v; }, function (v) { hide(this, "_" + p, +v); }); });
acc(MP, "paused", function () { return !this._playing; });
acc(MP, "ended", function () { return false; }); acc(MP, "duration", function () { return NaN; }); acc(MP, "readyState", function () { return 0; });
acc(MP, "networkState", function () { return 0; }); acc(MP, "currentSrc", function () { return this.src; }); acc(MP, "buffered", function () { return { length: 0, start: function () { return 0; }, end: function () { return 0; } }; });
acc(MP, "seekable", function () { return { length: 0 }; }); acc(MP, "textTracks", function () { return []; }); acc(MP, "error", function () { return null; });
// play() starts Horizon's own player only when the person asked (a click); otherwise it is refused
MP.play = function () { J.push("P", this._id, 1); hide(this, "_playing", true); return typeof Promise === "function" ? Promise.resolve() : undefined; };
MP.pause = function () { J.push("P", this._id, 0); hide(this, "_playing", false); };
MP.load = function () {};
MP.canPlayType = function (t) { return /mp4|m4a|aac|avc1|mp4a|mpeg/.test(String(t)) ? "maybe" : ""; };
MP.addTextTrack = function () { return { mode: "disabled", addCue: function () {} }; };
G.Audio = function Audio(src) { var a = doc().createElement("audio"); if (src !== undefined) a.src = src; return a; };
G.Audio.prototype = cp("HTMLAudioElement");
var VP = cp("HTMLVideoElement");
acc(VP, "videoWidth", function () { return 0; }); acc(VP, "videoHeight", function () { return 0; });
reflect(VP, "width", "width", "num"); reflect(VP, "height", "height", "num");
var OBP = cp("HTMLObjectElement"); reflect(OBP, "data", "data", "url"); reflect(OBP, "type");
var EMP = cp("HTMLEmbedElement"); reflect(EMP, "src", "src", "url"); reflect(EMP, "type");
var BSP = cp("HTMLBaseElement"); reflect(BSP, "href", "href", "url"); reflect(BSP, "target");
var SRP = cp("HTMLSourceElement"); reflect(SRP, "src", "src", "url"); reflect(SRP, "type"); reflect(SRP, "srcset"); reflect(SRP, "media"); reflect(SRP, "sizes");
var TMP = cp("HTMLTimeElement"); reflect(TMP, "dateTime", "datetime");
var DAP = cp("HTMLDataElement"); reflect(DAP, "value");
var OUP = cp("HTMLOutputElement"); acc(OUP, "value", function () { return HZ.textOf(this); }, function (v) { HZ.setText(this, v); });
var MEP = cp("HTMLMeterElement"); reflect(MEP, "value", "value", "num"); reflect(MEP, "min", "min", "num"); reflect(MEP, "max", "max", "num");
var FSP = cp("HTMLFieldSetElement"); reflect(FSP, "disabled", "disabled", "bool"); reflect(FSP, "name");
acc(FSP, "elements", function () { return list(this.querySelectorAll("input,select,textarea,button").slice(), true); });
var HTP = cp("HTMLHtmlElement"); reflect(HTP, "version");
var BDP = cp("HTMLBodyElement");
var TTP = cp("HTMLTitleElement");
acc(TTP, "text", function () { return this._src !== undefined ? this._src : HZ.textOf(this); }, function (v) { HZ.setText(this, v); J.push("T", String(v)); });
// SVG
var SVP = SVGElement.prototype;
acc(SVP, "className", function () { var v = getAttr(this, "class") || ""; return { baseVal: v, animVal: v }; });
acc(SVP, "ownerSVGElement", function () { for (var n = this._p; n; n = n._p) if (n._tag === "svg") return n; return null; });
acc(SVP, "dataset", Object.getOwnPropertyDescriptor(HP, "dataset").get);
SVP.getBBox = function () { var r = rect(this); return { x: 0, y: 0, width: r[2], height: r[3] }; };
SVP.getTotalLength = function () { return 0; };
SVP.getComputedTextLength = function () { return 0; };
SVP.focus = EP.focus; SVP.blur = EP.blur;
["SVGSVGElement", "SVGGraphicsElement", "SVGPathElement", "SVGGElement", "SVGUseElement", "SVGCircleElement", "SVGRectElement", "SVGTextElement", "SVGImageElement"].forEach(function (n) { if (!G[n]) { var f = function () { throw new TypeError("Illegal constructor"); }; f.prototype = SVP; G[n] = f; } });

// ── the document ──
acc(DP, "documentElement", function () { var k = elKids(this); for (var i = 0; i < k.length; i++) if (k[i]._tag === "html") return k[i]; return k[0] || null; });
acc(DP, "head", function () { var h = this.documentElement; if (!h) return null; var k = elKids(h); for (var i = 0; i < k.length; i++) if (k[i]._tag === "head") return k[i]; return null; });
acc(DP, "body", function () {
  var h = this.documentElement; if (!h) return null;
  var k = elKids(h);
  for (var i = 0; i < k.length; i++) if (k[i]._tag === "body" || k[i]._tag === "frameset") return k[i];
  return null;
}, function (b) { var h = this.documentElement, old = this.body; if (old) h.replaceChild(b, old); else h.appendChild(b); });
acc(DP, "title", function () { return HZ.title; }, function (v) { HZ.title = String(v); J.push("T", HZ.title); });
DP.getElementById = function (id) { return HZ.getById(String(id)); };
DP.getElementsByName = function (nm) { var o = []; HZ.walk(this, function (n) { if (getAttr(n, "name") === nm) o.push(n); }); return list(o); };
DP.createElement = function (tag, opt) {
  tag = String(tag);
  if (!/^[^\s\/>\u0000]+$/.test(tag) || /^[0-9\-.]/.test(tag)) throw new HZ.DOMExc("The tag name provided ('" + tag + "') is not a valid name.", "InvalidCharacterError");
  var t = tag.toLowerCase();
  var el = HZ.newElement(t, !(opt && opt.__noUpgrade));
  if (opt && typeof opt.is === "string") setAttr(el, "is", opt.is);
  return el;
};
DP.createElementNS = function (ns, tag) {
  tag = String(tag);
  var i = tag.indexOf(":");
  if (i >= 0) tag = tag.slice(i + 1);
  var el = HZ.newElement(ns === "http://www.w3.org/2000/svg" ? tag.toLowerCase() : tag.toLowerCase(), true);
  if (ns === "http://www.w3.org/2000/svg") Object.setPrototypeOf(el, SVGElement.prototype);
  return el;
};
DP.createTextNode = function (t) { return HZ.newText(String(t)); };
DP.createComment = function (t) { return HZ.mkText(-1, String(t), true); };
DP.createDocumentFragment = function () { return HZ.mk("#fragment", -1, DocumentFragment.prototype); };
DP.createAttribute = function (n) { var el = this.createElement("span"); return new Attr(el, String(n).toLowerCase()); };
DP.createEvent = function (kind) {
  var C = G[String(kind).replace(/s$/, "")] || Event;
  var e = new C("");
  return e;
};
DP.createRange = function () { return new G.Range(); };
DP.createTreeWalker = function (root, what, filter) { return new HZ.TreeWalker(root, what === undefined ? 0xFFFFFFFF : what, filter); };
DP.createNodeIterator = function (root, what, filter) { var w = new HZ.TreeWalker(root, what === undefined ? 0xFFFFFFFF : what, filter); return { nextNode: function () { return w.nextNode(); }, previousNode: function () { return w.previousNode(); }, detach: function () {}, root: root }; };
DP.importNode = function (n, deep) { return n.cloneNode(!!deep); };
DP.adoptNode = function (n) { if (n._p) n.remove(); return n; };
DP.hasFocus = function () { return true; };
DP.getSelection = function () { return G.getSelection(); };
DP.elementFromPoint = function (x, y) { var id = HZ.sync("at", x, y + G.scrollY); return id >= 0 ? HZ.nodeOf(id) : null; };
DP.elementsFromPoint = function (x, y) { var e = this.elementFromPoint(x, y), o = []; for (; e && e._tag.charAt(0) !== "#"; e = e._p) o.push(e); return o; };
DP.caretRangeFromPoint = function () { return null; };
DP.execCommand = function (cmd, ui, v) {
  // copy writes the selection to the clipboard (only as answer to the person's click: Horizon checks)
  if (cmd === "copy") { HZ.flush(); return !!HZ.sync("copy", ""); }
  return false;
};
DP.queryCommandSupported = function (c) { return c === "copy"; };
DP.queryCommandEnabled = function () { return false; };
DP.open = function () { return this; };
DP.close = function () {};
DP.write = function () { HZ.docWrite(Array.prototype.join.call(arguments, "")); };
DP.writeln = function () { HZ.docWrite(Array.prototype.join.call(arguments, "") + "\n"); };
DP.exitFullscreen = function () { return Promise.resolve(); };
DP.startViewTransition = function (cb) { var p = Promise.resolve().then(function () { if (cb) return cb(); }); return { finished: p, ready: p, updateCallbackDone: p, skipTransition: function () {} }; };
DP.hasStorageAccess = function () { return Promise.resolve(false); };
DP.requestStorageAccess = function () { return Promise.reject(new HZ.DOMExc("Storage access is not granted in Horizon", "NotAllowedError")); };
acc(DP, "activeElement", function () { return HZ.focused || this.body; });
acc(DP, "readyState", function () { return HZ.readyState; });
acc(DP, "currentScript", function () { return HZ.currentScript || null; });
acc(DP, "defaultView", function () { return G; });
acc(DP, "location", function () { return G.location; }, function (v) { G.location.href = v; });
acc(DP, "URL", function () { return G.location.href; });
acc(DP, "documentURI", function () { return G.location.href; });
acc(DP, "domain", function () { return G.location.hostname; }, function () {});
acc(DP, "referrer", function () { return ""; });
acc(DP, "cookie", function () { return HZ.cookieGet(); }, function (v) { HZ.cookieSet(String(v)); });
acc(DP, "characterSet", function () { return "UTF-8"; });
acc(DP, "charset", function () { return "UTF-8"; });
acc(DP, "inputEncoding", function () { return "UTF-8"; });
acc(DP, "contentType", function () { return "text/html"; });
acc(DP, "compatMode", function () { return "CSS1Compat"; });
acc(DP, "dir", function () { var h = this.documentElement; return h ? getAttr(h, "dir") || "" : ""; });
acc(DP, "doctype", function () { return { name: "html", publicId: "", systemId: "", nodeType: 10 }; });
acc(DP, "visibilityState", function () { return "visible"; });
acc(DP, "hidden", function () { return false; });
acc(DP, "webkitVisibilityState", function () { return "visible"; });
acc(DP, "fullscreenElement", function () { return null; });
acc(DP, "fullscreenEnabled", function () { return false; });
acc(DP, "pointerLockElement", function () { return null; });
acc(DP, "lastModified", function () { return new Date().toLocaleString(); });
acc(DP, "scrollingElement", function () { return this.documentElement; });
acc(DP, "styleSheets", function () { return []; });
acc(DP, "adoptedStyleSheets", function () { return this._ass || []; }, function (v) {
  hide(this, "_ass", Array.prototype.slice.call(v || []));
  for (var i = 0; i < this._ass.length; i++) if (this._ass[i] && this._ass[i]._text) HZ.emitCss(this._ass[i]._text, ":root");
});
acc(DP, "fonts", function () { return HZ.fonts; });
acc(DP, "timeline", function () { return { currentTime: G.performance.now() }; });
function tagList(d, t) { var o = []; HZ.walk(d, function (n) { if (n._tag === t) o.push(n); }); return list(o, true); }
acc(DP, "forms", function () { return tagList(this, "form"); });
acc(DP, "images", function () { return tagList(this, "img"); });
acc(DP, "scripts", function () { return tagList(this, "script"); });
acc(DP, "embeds", function () { return tagList(this, "embed"); });
acc(DP, "plugins", function () { return list([], true); });
acc(DP, "links", function () { var o = []; HZ.walk(this, function (n) { if ((n._tag === "a" || n._tag === "area") && getAttr(n, "href") !== null) o.push(n); }); return list(o, true); });
acc(DP, "anchors", function () { var o = []; HZ.walk(this, function (n) { if (n._tag === "a" && getAttr(n, "name") !== null) o.push(n); }); return list(o, true); });
acc(DP, "all", function () { var o = []; HZ.walk(this, function (n) { o.push(n); }); return list(o, true); });
acc(DP, "implementation", function () {
  return { hasFeature: function () { return true; }, createHTMLDocument: function (t) { return HZ.detachedDocument(t); }, createDocument: function () { return HZ.detachedDocument(""); }, createDocumentType: function (n) { return { name: n, nodeType: 10 }; } };
});
acc(DP, "nodeType", function () { return 9; });
acc(DP, "ownerDocument", function () { return null; });

// a document that is not the page (DOMParser, createHTMLDocument): its own small tree, never shown
HZ.detachedDocument = function (title) {
  var d = Object.create(HTMLDocument.prototype);
  hide(d, "_id", -1); hide(d, "_tag", "#fragment"); hide(d, "_p", null); hide(d, "_c", []); hide(d, "_a", []); hide(d, "_l", null); hide(d, "_ling", false);
  var html = HZ.mk("html", -1, HZ.protoFor("html")), head = HZ.mk("head", -1, HZ.protoFor("head")), body = HZ.mk("body", -1, HZ.protoFor("body"));
  html._p = d; d._c.push(html); head._p = html; body._p = html; html._c.push(head, body);
  hide(d, "_title", title || "");
  Object.defineProperty(d, "title", { get: function () { return d._title; }, set: function (v) { d._title = String(v); }, configurable: true });
  d.createElement = function (t) { return HZ.mk(String(t).toLowerCase(), -1, HZ.protoFor(String(t).toLowerCase())); };
  d.createTextNode = function (t) { return HZ.mkText(-1, String(t), false); };
  d.getElementById = function (id) { var hit = null; HZ.walk(d, function (n) { if (getAttr(n, "id") === id) { hit = n; return true; } }); return hit; };
  return d;
};

// TreeWalker
HZ.TreeWalker = function (root, what, filter) { this.root = root; this.whatToShow = what; this.filter = filter || null; this.currentNode = root; };
function twOk(w, n) {
  var t = n.nodeType, bit = 1 << (t - 1);
  if (!(w.whatToShow & bit)) return 3;
  if (!w.filter) return 1;
  var f = typeof w.filter === "function" ? w.filter : w.filter.acceptNode;
  return f.call(w.filter, n);
}
HZ.TreeWalker.prototype.nextNode = function () {
  var n = this.currentNode;
  for (;;) {
    if (n._c.length) n = n._c[0];
    else {
      while (n && n !== this.root && !n.nextSibling) n = n._p;
      if (!n || n === this.root) return null;
      n = n.nextSibling;
    }
    if (twOk(this, n) === 1) { this.currentNode = n; return n; }
  }
};
HZ.TreeWalker.prototype.previousNode = function () {
  var n = this.currentNode;
  while (n !== this.root) {
    var p = n.previousSibling;
    if (p) { n = p; while (n._c.length) n = n._c[n._c.length - 1]; }
    else n = n._p;
    if (!n) return null;
    if (twOk(this, n) === 1) { this.currentNode = n; return n; }
  }
  return null;
};
HZ.TreeWalker.prototype.parentNode = function () { var n = this.currentNode; while (n !== this.root && n._p) { n = n._p; if (twOk(this, n) === 1) { this.currentNode = n; return n; } } return null; };
HZ.TreeWalker.prototype.firstChild = function () { var c = this.currentNode._c; for (var i = 0; i < c.length; i++) if (twOk(this, c[i]) === 1) { this.currentNode = c[i]; return c[i]; } return null; };
HZ.TreeWalker.prototype.lastChild = function () { var c = this.currentNode._c; for (var i = c.length - 1; i >= 0; i--) if (twOk(this, c[i]) === 1) { this.currentNode = c[i]; return c[i]; } return null; };
HZ.TreeWalker.prototype.nextSibling = function () { for (var n = this.currentNode.nextSibling; n; n = n.nextSibling) if (twOk(this, n) === 1) { this.currentNode = n; return n; } return null; };
HZ.TreeWalker.prototype.previousSibling = function () { for (var n = this.currentNode.previousSibling; n; n = n.previousSibling) if (twOk(this, n) === 1) { this.currentNode = n; return n; } return null; };
G.TreeWalker = HZ.TreeWalker;
G.NodeFilter = { FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3, SHOW_ALL: 0xFFFFFFFF, SHOW_ELEMENT: 1, SHOW_ATTRIBUTE: 2, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_COMMENT: 128, SHOW_DOCUMENT: 256, SHOW_DOCUMENT_TYPE: 512, SHOW_DOCUMENT_FRAGMENT: 1024 };

// Range / Selection (enough for libraries that probe them)
G.Range = function Range() { this.startContainer = HZ.doc(); this.endContainer = HZ.doc(); this.startOffset = 0; this.endOffset = 0; this.collapsed = true; this.commonAncestorContainer = HZ.doc(); };
var RP = G.Range.prototype;
RP.setStart = function (n, o) { this.startContainer = n; this.startOffset = o; };
RP.setEnd = function (n, o) { this.endContainer = n; this.endOffset = o; this.collapsed = false; };
RP.setStartBefore = RP.setStartAfter = RP.setEndBefore = RP.setEndAfter = function () {};
RP.selectNode = RP.selectNodeContents = function (n) { this.startContainer = this.endContainer = n; };
RP.collapse = function () { this.collapsed = true; };
RP.cloneRange = function () { var r = new G.Range(); r.startContainer = this.startContainer; r.endContainer = this.endContainer; return r; };
RP.cloneContents = RP.extractContents = function () { return HZ.doc().createDocumentFragment(); };
RP.deleteContents = RP.detach = RP.insertNode = RP.surroundContents = function () {};
RP.getBoundingClientRect = function () { return new DOMRect(); };
RP.getClientRects = function () { return []; };
RP.createContextualFragment = function (html) { var f = HZ.doc().createDocumentFragment(); var k = HZ.parseHTML(String(html), "div"); for (var i = 0; i < k.length; i++) attach(f, k[i], null); return f; };
RP.toString = function () { return ""; };
RP.compareBoundaryPoints = function () { return 0; };
RP.isPointInRange = function () { return false; };
var selection = { anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0, isCollapsed: true, rangeCount: 0, type: "None",
  getRangeAt: function () { return new G.Range(); }, addRange: function () {}, removeAllRanges: function () {}, removeRange: function () {}, empty: function () {},
  collapse: function () {}, collapseToStart: function () {}, collapseToEnd: function () {}, extend: function () {}, selectAllChildren: function () {}, setBaseAndExtent: function () {},
  containsNode: function () { return false; }, deleteFromDocument: function () {}, modify: function () {}, toString: function () { return ""; } };
G.getSelection = function () { return selection; };
G.Selection = function Selection() {};

// MutationObserver: records are queued as each change is made, delivered after the script's turn
var observers = [];
function MutationObserver(cb) { if (typeof cb !== "function") throw new TypeError("MutationObserver callback must be a function"); hide(this, "_cb", cb); hide(this, "_t", []); hide(this, "_q", []); }
MutationObserver.prototype.observe = function (target, opt) {
  opt = opt || {};
  if (opt.attributeFilter || opt.attributeOldValue) opt.attributes = opt.attributes !== false;
  if (opt.characterDataOldValue) opt.characterData = opt.characterData !== false;
  for (var i = 0; i < this._t.length; i++) if (this._t[i].n === target) { this._t[i].o = opt; return; }
  this._t.push({ n: target, o: opt });
  if (observers.indexOf(this) < 0) observers.push(this);
};
MutationObserver.prototype.disconnect = function () { this._t = []; this._q = []; var i = observers.indexOf(this); if (i >= 0) observers.splice(i, 1); };
MutationObserver.prototype.takeRecords = function () { var q = this._q; this._q = []; return q; };
var moPending = false;
HZ.mutated = function (type, target, added, removed, attr, old) {
  if (!observers.length) return;
  for (var i = 0; i < observers.length; i++) {
    var mo = observers[i];
    for (var j = 0; j < mo._t.length; j++) {
      var t = mo._t[j], o = t.o;
      var hit = t.n === target || (o.subtree && t.n.contains && t.n.contains(target));
      if (!hit) continue;
      if (type === "childList" && !o.childList) continue;
      if (type === "attributes" && (!o.attributes || (o.attributeFilter && o.attributeFilter.indexOf(attr) < 0))) continue;
      if (type === "characterData" && !o.characterData) continue;
      mo._q.push({ type: type, target: target, addedNodes: list(added || []), removedNodes: list(removed || []), previousSibling: null, nextSibling: null,
        attributeName: attr || null, attributeNamespace: null, oldValue: (type === "attributes" && o.attributeOldValue) || (type === "characterData" && o.characterDataOldValue) ? old : null });
      break;
    }
  }
  if (!moPending) { moPending = true; HZ.microtask(deliverMutations); }
};
function deliverMutations() {
  moPending = false;
  var obs = observers.slice();
  for (var i = 0; i < obs.length; i++) {
    var q = obs[i].takeRecords();
    if (q.length) { try { obs[i]._cb.call(obs[i], q, obs[i]); } catch (e) { HZ.report(e); } }
  }
}
G.MutationObserver = G.WebKitMutationObserver = MutationObserver;
G.MutationRecord = function MutationRecord() {};

// custom elements
var ceDefs = {}, ceWait = {};
HZ.ceTagOf = function (ctor) { for (var t in ceDefs) if (ceDefs[t] === ctor) return t; return null; };
function upgrade(el) {
  var C = ceDefs[el._tag];
  if (!C || el._ce) return;
  hide(el, "_ce", true);
  HZ.upgrading = el;
  try { var r = new C(); if (r !== el && r) { /* a constructor that returned another object */ } }
  catch (e) { HZ.report(e); Object.setPrototypeOf(el, C.prototype); }
  HZ.upgrading = null;
  if (C.observedAttributes && typeof el.attributeChangedCallback === "function") {
    var oa = C.observedAttributes;
    for (var i = 0; i < oa.length; i++) { var v = getAttr(el, oa[i]); if (v !== null) { try { el.attributeChangedCallback(oa[i], null, v); } catch (e2) { HZ.report(e2); } } }
  }
  if (HZ.isConnected(el) && typeof el.connectedCallback === "function") { try { el.connectedCallback(); } catch (e3) { HZ.report(e3); } }
}
HZ.ceMaybeUpgrade = function (el) { if (ceDefs[el._tag] && !el._ce) upgrade(el); };
HZ.ceMaybeUpgradeTree = function (n) { if (n._tag && n._tag.indexOf("-") > 0) HZ.ceMaybeUpgrade(n); for (var i = 0; i < n._c.length; i++) HZ.ceMaybeUpgradeTree(n._c[i]); };
G.customElements = {
  define: function (name, ctor, opt) {
    name = String(name).toLowerCase();
    if (ceDefs[name]) throw new HZ.DOMExc("the name \"" + name + "\" has already been used with this registry", "NotSupportedError");
    if (name.indexOf("-") < 1) throw new HZ.DOMExc("\"" + name + "\" is not a valid custom element name", "SyntaxError");
    ceDefs[name] = ctor;
    J.push("Z", name);
    var found = [];
    HZ.walk(HZ.doc(), function (n) { if (n._tag === name) found.push(n); });
    for (var i = 0; i < found.length; i++) upgrade(found[i]);
    if (ceWait[name]) { var w = ceWait[name]; delete ceWait[name]; for (var j = 0; j < w.length; j++) w[j](ctor); }
  },
  get: function (name) { return ceDefs[String(name).toLowerCase()]; },
  getName: function (ctor) { return HZ.ceTagOf(ctor); },
  whenDefined: function (name) {
    name = String(name).toLowerCase();
    if (ceDefs[name]) return Promise.resolve(ceDefs[name]);
    return new Promise(function (res) { (ceWait[name] = ceWait[name] || []).push(res); });
  },
  upgrade: function (root) { HZ.ceMaybeUpgradeTree(root); }
};
G.CustomElementRegistry = function CustomElementRegistry() {};
HP.attachInternals = function () { return { setFormValue: function () {}, setValidity: function () {}, checkValidity: function () { return true; }, reportValidity: function () { return true; }, form: null, labels: [], states: { add: function () {}, delete: function () {}, has: function () { return false; } }, shadowRoot: this._shadow || null }; };

// DOMParser / XMLSerializer
G.DOMParser = function DOMParser() {};
G.DOMParser.prototype.parseFromString = function (s, type) {
  var d = HZ.detachedDocument("");
  var kids = HZ.parseData(String(s));
  var body = d.body;
  for (var i = 0; i < kids.length; i++) {
    // nodes Horizon made for this parse stay out of the page; here they are only data
    kids[i]._p = null;
    if (kids[i]._tag === "html") { var hk = HZ.elKids(kids[i]); for (var j = 0; j < hk.length; j++) { if (hk[j]._tag === "body") { var bk = hk[j]._c.slice(); for (var q = 0; q < bk.length; q++) { bk[q]._p = body; body._c.push(bk[q]); } } else if (hk[j]._tag === "head") { var hh = hk[j]._c.slice(); for (var r = 0; r < hh.length; r++) { hh[r]._p = d.head; d.head._c.push(hh[r]); } } } continue; }
    kids[i]._p = body; body._c.push(kids[i]);
  }
  // these nodes must not write to the page's tree
  HZ.walk(d, function (n) { n._ling = false; });
  var t = d.querySelector("title");
  if (t) d.title = HZ.textOf(t);
  return d;
};
G.XMLSerializer = function XMLSerializer() {};
G.XMLSerializer.prototype.serializeToString = function (n) { return n.outerHTML !== undefined ? n.outerHTML : HZ.serialize(n); };

HZ.DOMExc = G.DOMException;
})(globalThis);
