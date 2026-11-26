// Horizon's DOM for LingJS, part 2b: an HTML fragment parser (innerHTML, insertAdjacentHTML,
// DOMParser, document.write ...). It keeps comments (lit and other template libraries mark their
// places with them) and makes nodes through the journal like any other script change.
(function (G) {
"use strict";
var HZ = G.__hz;
var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1, keygen: 1 };
var RAW = { script: 1, style: 1, textarea: 1, title: 1, xmp: 1, iframe: 1, noembed: 1, noframes: 1, noscript: 1, plaintext: 1 };
// a start tag that closes an open <p>
var CLOSES_P = { address: 1, article: 1, aside: 1, blockquote: 1, details: 1, dialog: 1, div: 1, dl: 1, fieldset: 1, figcaption: 1, figure: 1, footer: 1, form: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, header: 1, hgroup: 1, hr: 1, main: 1, menu: 1, nav: 1, ol: 1, p: 1, pre: 1, section: 1, table: 1, ul: 1 };
// start tag -> open elements it ends (stopping at the listed scope boundaries)
var IMPLIED = {
  li: [["li"], ["ul", "ol", "menu"]],
  dt: [["dt", "dd"], ["dl"]], dd: [["dt", "dd"], ["dl"]],
  option: [["option"], ["select", "datalist", "optgroup"]], optgroup: [["optgroup", "option"], ["select"]],
  tr: [["tr", "td", "th"], ["table", "tbody", "thead", "tfoot"]],
  td: [["td", "th"], ["tr", "table"]], th: [["td", "th"], ["tr", "table"]],
  tbody: [["tbody", "thead", "tfoot", "tr", "td", "th"], ["table"]], thead: [["tbody", "thead", "tfoot", "tr", "td", "th"], ["table"]], tfoot: [["tbody", "thead", "tfoot", "tr", "td", "th"], ["table"]],
  rt: [["rt", "rp"], ["ruby"]], rp: [["rt", "rp"], ["ruby"]]
};
var WS = " \t\n\r\f";

function parseFragment(html, live) {
  // live: nodes go into Horizon's tree (journal); else they are data only (DOMParser)
  var s = String(html), n = s.length, i = 0;
  var root = { _c: [], _tag: "#root" };
  var stack = [root];
  var made = [];
  function top() { return stack[stack.length - 1]; }
  function el(tag) {
    var e = live ? HZ.newElement(tag, false) : HZ.mk(tag, -1, HZ.protoFor(tag));
    made.push(e);
    return e;
  }
  function add(p, c) {
    if (p === root) { root._c.push(c); return; }
    if (p._tag === "template") { HZ.attach(p.content, c, null); return; }
    HZ.attach(p, c, null);
  }
  function text(t) {
    if (!t) return;
    var p = top(), c = p === root ? root._c : p._tag === "template" ? p.content._c : p._c;
    var last = c[c.length - 1];
    if (last && last._tag === "#text") { HZ.setText(last, last._t + t); return; }
    add(p, live ? HZ.newText(t) : HZ.mkText(-1, t, false));
  }
  function comment(t) { add(top(), HZ.mkText(-1, t, true)); }
  function inStack(tag) { for (var k = stack.length - 1; k > 0; k--) if (stack[k]._tag === tag) return k; return -1; }
  function closeTo(k) { stack.length = k; }
  function implied(tag) {
    if (CLOSES_P[tag]) { var pk = inStack("p"); if (pk > 0) { var ok = true; for (var q = pk + 1; q < stack.length; q++) if (/^(button|table|td|th|caption|object|marquee|applet|template)$/.test(stack[q]._tag)) ok = false; if (ok) closeTo(pk); } }
    var rule = IMPLIED[tag];
    if (!rule) return;
    for (var k = stack.length - 1; k > 0; k--) {
      var t = stack[k]._tag;
      if (rule[1].indexOf(t) >= 0) return;
      if (rule[0].indexOf(t) >= 0) { closeTo(k); return; }
    }
  }
  while (i < n) {
    var lt = s.indexOf("<", i);
    if (lt < 0) { text(HZ.decode(s.slice(i))); break; }
    if (lt > i) text(HZ.decode(s.slice(i, lt)));
    i = lt;
    var c1 = s.charAt(i + 1);
    if (s.slice(i, i + 4) === "<!--") {
      var e = s.indexOf("-->", i + 4);
      if (e < 0) e = n;
      comment(s.slice(i + 4, e));
      i = e + 3;
      continue;
    }
    if (c1 === "!" || c1 === "?") {
      var e2 = s.indexOf(">", i);
      if (e2 < 0) e2 = n;
      if (s.slice(i, i + 9).toUpperCase() !== "<!DOCTYPE" && c1 === "?") comment(s.slice(i + 1, e2));
      i = e2 + 1;
      continue;
    }
    if (c1 === "/") {
      var j = i + 2, st = j;
      while (j < n && WS.indexOf(s.charAt(j)) < 0 && s.charAt(j) !== ">") j++;
      var etag = s.slice(st, j).toLowerCase();
      var gt = s.indexOf(">", j);
      i = gt < 0 ? n : gt + 1;
      if (!etag) continue;
      var k = inStack(etag);
      if (k > 0) closeTo(k);
      else if (etag === "br") add(top(), el("br"));
      else if (etag === "p") add(top(), el("p"));
      continue;
    }
    if (!/[A-Za-z]/.test(c1)) { text("<"); i++; continue; }
    // a start tag
    var j2 = i + 1, st2 = j2;
    while (j2 < n && WS.indexOf(s.charAt(j2)) < 0 && s.charAt(j2) !== ">" && s.charAt(j2) !== "/") j2++;
    var tag = s.slice(st2, j2).toLowerCase();
    var attrs = [], selfClose = false;
    for (;;) {
      while (j2 < n && WS.indexOf(s.charAt(j2)) >= 0) j2++;
      if (j2 >= n) break;
      var ch = s.charAt(j2);
      if (ch === ">") { j2++; break; }
      if (ch === "/") { if (s.charAt(j2 + 1) === ">") { selfClose = true; j2 += 2; break; } j2++; continue; }
      var ns = j2;
      while (j2 < n && WS.indexOf(s.charAt(j2)) < 0 && s.charAt(j2) !== "=" && s.charAt(j2) !== ">" && !(s.charAt(j2) === "/" && s.charAt(j2 + 1) === ">")) j2++;
      var an = s.slice(ns, j2).toLowerCase(), av = "";
      while (j2 < n && WS.indexOf(s.charAt(j2)) >= 0) j2++;
      if (s.charAt(j2) === "=") {
        j2++;
        while (j2 < n && WS.indexOf(s.charAt(j2)) >= 0) j2++;
        var q = s.charAt(j2);
        if (q === "\"" || q === "'") { var qe = s.indexOf(q, j2 + 1); if (qe < 0) qe = n; av = s.slice(j2 + 1, qe); j2 = qe + 1; }
        else { var vs = j2; while (j2 < n && WS.indexOf(s.charAt(j2)) < 0 && s.charAt(j2) !== ">") j2++; av = s.slice(vs, j2); }
        av = HZ.decode(av);
      }
      if (an) { var dup = false; for (var a = 0; a < attrs.length; a += 2) if (attrs[a] === an) dup = true; if (!dup) attrs.push(an, av); }
    }
    i = j2;
    implied(tag);
    var node = el(tag);
    if (attrs.length) { node._a = attrs; if (live) HZ.setAttrs(node); }
    add(top(), node);
    if (RAW[tag]) {
      var close = s.toLowerCase().indexOf("</" + tag, i);
      if (close < 0) close = n;
      var body = s.slice(i, close);
      if (tag === "textarea" || tag === "title") body = HZ.decode(body);
      HZ.hide(node, "_src", body);
      if (tag === "textarea" && live) HZ.J.push("v", node._id, body);
      else if ((tag === "xmp" || tag === "plaintext") && body) add(node, live ? HZ.newText(body) : HZ.mkText(-1, body, false));
      var gt2 = s.indexOf(">", close);
      i = gt2 < 0 ? n : gt2 + 1;
      continue;
    }
    if (!VOID[tag] && !selfClose) stack.push(node);
    else if (selfClose && !VOID[tag] && !(node instanceof G.SVGElement) && tag !== "svg") stack.push(node);
  }
  for (var r = 0; r < root._c.length; r++) root._c[r]._p = null;
  if (live) for (var m = 0; m < root._c.length; m++) HZ.ceMaybeUpgradeTree(root._c[m]);
  return root._c;
}
HZ.parseHTML = function (html, ctxTag) { return parseFragment(html, true); };
HZ.parseData = function (html) { return parseFragment(html, false); };
})(globalThis);
