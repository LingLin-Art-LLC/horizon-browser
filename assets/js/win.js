// Horizon's DOM for LingJS, part 3: the window. Timers, location, history, navigator, storage,
// URL, fetch / XMLHttpRequest (to the page's own site only), observers, and the entry points
// Horizon calls (__hz_start, __hz_event, __hz_tick, __hz_net, __hz_script_done).
// Private by design: no third-party requests, no beacons, storage only in memory for this page,
// no device APIs that could tell one person from another (canvas / audio / WebGL fingerprinting
// have nothing real to read), and the location only when the person says yes.
(function (G) {
"use strict";
var HZ = G.__hz, J = HZ.J, hide = HZ.hide, acc = HZ.acc;
var info = {};
var t0 = 0;
HZ.readyState = "loading";
HZ.title = "";
HZ.now = function () { return Date.now() - t0; };
HZ.focused = null;
// Horizon forwards keys and the pointer only to pages that listen for them
var heard = {};
HZ.listening = function (type) { if (!heard[type]) { heard[type] = true; J.push("W", type); } };

// ── microtasks: promise jobs when the engine has Promise, else drained after each entry ──
var mq = [];
HZ.microtask = function (f) {
  if (typeof Promise === "function" && typeof Promise.resolve === "function") Promise.resolve().then(f);
  else mq.push(f);
};
function drain() {
  var n = 0;
  while (mq.length && n < 10000) { var f = mq.shift(); n++; try { f(); } catch (e) { HZ.report(e); } }
}
if (typeof G.queueMicrotask !== "function") G.queueMicrotask = function (f) { HZ.microtask(f); };

// ── URL / URLSearchParams ──
function encQ(s) { return encodeURIComponent(s).replace(/%20/g, "+").replace(/[!'()~]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }
function decQ(s) { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch (e) { return s; } }
function URLSearchParams(init) {
  if (!(this instanceof URLSearchParams)) throw new TypeError("Constructor URLSearchParams requires 'new'");
  hide(this, "_l", []); hide(this, "_u", null);
  if (init === undefined || init === null) return;
  if (typeof init === "string") { this._parse(init); return; }
  if (init instanceof URLSearchParams) { this._l = init._l.slice(); return; }
  if (Array.isArray(init)) { for (var i = 0; i < init.length; i++) this._l.push([String(init[i][0]), String(init[i][1])]); return; }
  if (typeof init === "object") {
    if (typeof init.forEach === "function" && init instanceof HZ.FormData) { var self = this; init.forEach(function (v, k) { self._l.push([k, String(v)]); }); return; }
    for (var k in init) if (Object.prototype.hasOwnProperty.call(init, k)) this._l.push([k, String(init[k])]);
  }
}
var USP = URLSearchParams.prototype;
USP._parse = function (s) {
  this._l = [];
  if (s.charAt(0) === "?") s = s.slice(1);
  if (!s) return;
  var parts = s.split("&");
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    var j = parts[i].indexOf("=");
    this._l.push(j < 0 ? [decQ(parts[i]), ""] : [decQ(parts[i].slice(0, j)), decQ(parts[i].slice(j + 1))]);
  }
};
USP._sync = function () { if (this._u) { var s = this.toString(); this._u._search = s ? "?" + s : ""; } };
USP.append = function (k, v) { this._l.push([String(k), String(v)]); this._sync(); };
USP.delete = function (k, v) { k = String(k); this._l = this._l.filter(function (p) { return p[0] !== k || (v !== undefined && p[1] !== String(v)); }); this._sync(); };
USP.get = function (k) { k = String(k); for (var i = 0; i < this._l.length; i++) if (this._l[i][0] === k) return this._l[i][1]; return null; };
USP.getAll = function (k) { k = String(k); return this._l.filter(function (p) { return p[0] === k; }).map(function (p) { return p[1]; }); };
USP.has = function (k, v) { k = String(k); for (var i = 0; i < this._l.length; i++) if (this._l[i][0] === k && (v === undefined || this._l[i][1] === String(v))) return true; return false; };
USP.set = function (k, v) {
  k = String(k); v = String(v);
  var done = false, out = [];
  for (var i = 0; i < this._l.length; i++) { if (this._l[i][0] === k) { if (!done) { out.push([k, v]); done = true; } } else out.push(this._l[i]); }
  if (!done) out.push([k, v]);
  this._l = out; this._sync();
};
USP.sort = function () { this._l.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }); this._sync(); };
USP.forEach = function (f, th) { var l = this._l.slice(); for (var i = 0; i < l.length; i++) f.call(th, l[i][1], l[i][0], this); };
USP.keys = function () { return this._l.map(function (p) { return p[0]; }).values(); };
USP.values = function () { return this._l.map(function (p) { return p[1]; }).values(); };
USP.entries = function () { return this._l.map(function (p) { return [p[0], p[1]]; }).values(); };
USP[Symbol.iterator] = USP.entries;
USP.toString = function () { return this._l.map(function (p) { return encQ(p[0]) + "=" + encQ(p[1]); }).join("&"); };
acc(USP, "size", function () { return this._l.length; });
G.URLSearchParams = URLSearchParams;

var DEF_PORT = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443", "ftp:": "21" };
function normPath(p) {
  var segs = p.split("/"), out = [];
  for (var i = 0; i < segs.length; i++) {
    var s = segs[i];
    if (s === "..") { if (out.length > 1) out.pop(); if (i === segs.length - 1) out.push(""); }
    else if (s === "." ) { if (i === segs.length - 1) out.push(""); }
    else out.push(s);
  }
  var r = out.join("/");
  return r.charAt(0) === "/" ? r : "/" + r;
}
function parseURL(s, base) {
  s = String(s).replace(/^[\s\u0000-\u001f]+|[\s\u0000-\u001f]+$/g, "").replace(/[\t\n\r]/g, "");
  var m = /^([a-zA-Z][a-zA-Z0-9+.\-]*):(.*)$/.exec(s);
  var u = { _protocol: "", _user: "", _pass: "", _host: "", _port: "", _path: "", _search: "", _hash: "", _opaque: false };
  if (m) {
    u._protocol = m[1].toLowerCase() + ":";
    var rest = m[2];
    var special = DEF_PORT.hasOwnProperty(u._protocol) || u._protocol === "file:";
    if (special && base && base._protocol === u._protocol && rest.slice(0, 2) !== "//" && rest.slice(0, 1) !== "\\") return parseURL(rest, base);
    if (rest.slice(0, 2) === "//" || (special && rest.slice(0, 1) === "/")) {
      rest = rest.replace(/^[\/\\]+/, "");
      var end = rest.search(/[\/\\?#]/);
      var auth = end < 0 ? rest : rest.slice(0, end);
      rest = end < 0 ? "" : rest.slice(end);
      var at = auth.lastIndexOf("@");
      if (at >= 0) { var cred = auth.slice(0, at); auth = auth.slice(at + 1); var ci = cred.indexOf(":"); u._user = ci < 0 ? cred : cred.slice(0, ci); u._pass = ci < 0 ? "" : cred.slice(ci + 1); }
      var pm = /^(\[[^\]]*\]|[^:]*)(?::(\d*))?$/.exec(auth);
      if (!pm) throw new TypeError("Invalid URL: " + s);
      u._host = pm[1].toLowerCase();
      u._port = pm[2] && pm[2] !== DEF_PORT[u._protocol] ? String(parseInt(pm[2], 10)) : "";
      if (special && !u._host && u._protocol !== "file:") throw new TypeError("Invalid URL: " + s);
    } else if (!special) {
      u._opaque = true;
    } else if (!base) throw new TypeError("Invalid URL: " + s);
    var h = rest.indexOf("#");
    if (h >= 0) { u._hash = rest.slice(h); rest = rest.slice(0, h); }
    var q = rest.indexOf("?");
    if (q >= 0) { u._search = rest.slice(q); rest = rest.slice(0, q); }
    u._path = u._opaque ? rest : normPath(rest.replace(/\\/g, "/") || "/");
    return u;
  }
  if (!base) throw new TypeError("Invalid URL: " + s);
  u._protocol = base._protocol; u._user = base._user; u._pass = base._pass; u._host = base._host; u._port = base._port;
  if (s.slice(0, 2) === "//" || s.slice(0, 2) === "\\\\") return parseURL(base._protocol + s, null);
  var hh = s.indexOf("#");
  if (hh >= 0) { u._hash = s.slice(hh); s = s.slice(0, hh); }
  var qq = s.indexOf("?");
  if (qq >= 0) { u._search = s.slice(qq); s = s.slice(0, qq); }
  if (s === "") { u._path = base._path; if (qq < 0) u._search = base._search; }
  else if (s.charAt(0) === "/" || s.charAt(0) === "\\") u._path = normPath(s.replace(/\\/g, "/"));
  else u._path = normPath(base._path.slice(0, base._path.lastIndexOf("/") + 1) + s);
  return u;
}
function URL(s, base) {
  if (!(this instanceof URL)) throw new TypeError("Constructor URL requires 'new'");
  var b = base !== undefined ? (base instanceof URL ? base._u : parseURL(String(base), null)) : null;
  hide(this, "_u", parseURL(s, b));
  var sp = new URLSearchParams(this._u._search);
  sp._u = this._u;
  hide(this, "_sp", sp);
}
var UP = URL.prototype;
function hostStr(u) { return u._host + (u._port ? ":" + u._port : ""); }
acc(UP, "href", function () {
  var u = this._u;
  if (u._opaque) return u._protocol + u._path + u._search + u._hash;
  return u._protocol + "//" + (u._user ? u._user + (u._pass ? ":" + u._pass : "") + "@" : "") + hostStr(u) + u._path + u._search + u._hash;
}, function (v) { hide(this, "_u", parseURL(v, null)); this._sp._parse(this._u._search); this._sp._u = this._u; });
acc(UP, "protocol", function () { return this._u._protocol; }, function (v) { v = String(v).replace(/:.*$/, "").toLowerCase(); if (v) this._u._protocol = v + ":"; });
acc(UP, "host", function () { return hostStr(this._u); }, function (v) { var m = /^([^:]*)(?::(\d*))?/.exec(String(v)); this._u._host = m[1].toLowerCase(); if (m[2] !== undefined) this._u._port = m[2]; });
acc(UP, "hostname", function () { return this._u._host; }, function (v) { this._u._host = String(v).toLowerCase(); });
acc(UP, "port", function () { return this._u._port; }, function (v) { v = String(v); this._u._port = v === DEF_PORT[this._u._protocol] ? "" : v; });
acc(UP, "pathname", function () { return this._u._path; }, function (v) { v = String(v); this._u._path = this._u._opaque ? v : normPath(v.charAt(0) === "/" ? v : "/" + v); });
acc(UP, "search", function () { return this._u._search === "?" ? "" : this._u._search; }, function (v) { v = String(v); this._u._search = v === "" ? "" : v.charAt(0) === "?" ? v : "?" + v; this._sp._parse(this._u._search); });
acc(UP, "hash", function () { return this._u._hash === "#" ? "" : this._u._hash; }, function (v) { v = String(v); this._u._hash = v === "" ? "" : v.charAt(0) === "#" ? v : "#" + v; });
acc(UP, "username", function () { return this._u._user; }, function (v) { this._u._user = String(v); });
acc(UP, "password", function () { return this._u._pass; }, function (v) { this._u._pass = String(v); });
acc(UP, "origin", function () { var u = this._u; return DEF_PORT.hasOwnProperty(u._protocol) ? u._protocol + "//" + hostStr(u) : "null"; });
acc(UP, "searchParams", function () { return this._sp; });
UP.toString = UP.toJSON = function () { return this.href; };
URL.canParse = function (s, b) { try { new URL(s, b); return true; } catch (e) { return false; } };
URL.parse = function (s, b) { try { return new URL(s, b); } catch (e) { return null; } };
URL.createObjectURL = function (blob) { var id = "blob:" + G.location.origin + "/" + Math.random().toString(16).slice(2); HZ.blobs[id] = blob; return id; };
URL.revokeObjectURL = function (id) { delete HZ.blobs[id]; };
HZ.blobs = {};
G.URL = G.webkitURL = URL;
HZ.resolve = function (href) { try { return new URL(String(href), info.url).href; } catch (e) { return String(href); } };

// ── location / history ──
function Location() {}
var LP = Location.prototype;
var loc = new Location();
function curURL() { return new URL(info.url); }
function navTo(href, replace) {
  var u = HZ.resolve(href);
  var cur = curURL(), nu;
  try { nu = new URL(u); } catch (e) { return; }
  // a change of the fragment alone: no load
  if (nu.href.split("#")[0] === cur.href.split("#")[0] && nu.hash) {
    var old = info.url;
    info.url = nu.href;
    J.push("U", info.url);
    var ev = new HashChangeEvent("hashchange", { oldURL: old, newURL: info.url });
    HZ.later(function () { HZ.dispatch(G, ev); });
    return;
  }
  if (/^javascript:/i.test(u)) return;
  HZ.flush();
  J.push("N", u);
}
["protocol", "host", "hostname", "port", "pathname", "search", "hash", "origin"].forEach(function (p) {
  acc(LP, p, function () { return curURL()[p]; }, function (v) { if (p === "origin") return; var u = curURL(); u[p] = v; navTo(u.href); });
});
acc(LP, "href", function () { return info.url; }, function (v) { navTo(String(v)); });
LP.assign = function (u) { navTo(String(u)); };
LP.replace = function (u) { navTo(String(u), true); };
LP.reload = function () { HZ.flush(); J.push("N", info.url); };
LP.toString = LP.valueOf = function () { return info.url; };
acc(LP, "ancestorOrigins", function () { return []; });
G.Location = Location;
acc(G, "location", function () { return loc; }, function (v) { navTo(String(v)); });
var histState = null, histLen = 1;
G.history = {
  get length() { return histLen; },
  get state() { return histState; },
  scrollRestoration: "auto",
  pushState: function (s, t, u) { histState = s === undefined ? null : s; histLen++; if (u !== undefined && u !== null) { info.url = HZ.resolve(u); J.push("U", info.url); } },
  replaceState: function (s, t, u) { histState = s === undefined ? null : s; if (u !== undefined && u !== null) { info.url = HZ.resolve(u); J.push("U", info.url); } },
  back: function () { J.push("B", -1); }, forward: function () { J.push("B", 1); }, go: function (n) { if (n) J.push("B", n); else loc.reload(); }
};
G.History = function History() {};
G.navigation = undefined;

// ── navigator / screen: the same plain answers for everyone (nothing to fingerprint) ──
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Horizon/1.0";
G.navigator = {
  userAgent: UA, appVersion: UA.slice(8), appName: "Netscape", appCodeName: "Mozilla", product: "Gecko", productSub: "20030107", vendor: "", vendorSub: "",
  platform: "Win32", language: "en-US", languages: ["en-US", "en"], onLine: true, cookieEnabled: true, doNotTrack: "1", globalPrivacyControl: true,
  hardwareConcurrency: 4, deviceMemory: 8, maxTouchPoints: 0, webdriver: false, pdfViewerEnabled: false, javaEnabled: function () { return false; },
  plugins: HZ.list([], true), mimeTypes: HZ.list([], true),
  // beacons are how pages report on people after they leave: never sent
  sendBeacon: function () { return true; },
  vibrate: function () { return false; },
  registerProtocolHandler: function () {},
  getGamepads: function () { return []; },
  share: function () { return Promise.reject(new HZ.DOMExc("Sharing is not available", "NotAllowedError")); },
  canShare: function () { return false; },
  requestMIDIAccess: function () { return Promise.reject(new HZ.DOMExc("MIDI is not available", "NotAllowedError")); },
  getBattery: undefined,
  connection: { effectiveType: "4g", downlink: 10, rtt: 50, saveData: false, addEventListener: function () {}, removeEventListener: function () {} },
  storage: { estimate: function () { return Promise.resolve({ quota: 0, usage: 0 }); }, persist: function () { return Promise.resolve(false); }, persisted: function () { return Promise.resolve(false); } },
  permissions: { query: function (d) { return Promise.resolve({ state: d && d.name === "geolocation" ? "prompt" : "denied", onchange: null, addEventListener: function () {} }); } },
  mediaDevices: { enumerateDevices: function () { return Promise.resolve([]); }, getUserMedia: function () { return Promise.reject(new HZ.DOMExc("Camera and microphone are not available to pages", "NotAllowedError")); }, addEventListener: function () {} },
  serviceWorker: undefined,
  locks: { request: function (n, o, cb) { cb = typeof o === "function" ? o : cb; return Promise.resolve().then(function () { return cb({ name: n }); }); } },
  userAgentData: { brands: [{ brand: "Horizon", version: "1" }], mobile: false, platform: "Windows", getHighEntropyValues: function () { return Promise.resolve({ brands: [{ brand: "Horizon", version: "1" }], mobile: false, platform: "Windows" }); }, toJSON: function () { return { brands: this.brands, mobile: false, platform: "Windows" }; } },
  clipboard: {
    writeText: function (t) { HZ.flush(); return HZ.sync("copy", String(t)) ? Promise.resolve() : Promise.reject(new HZ.DOMExc("Writing to the clipboard needs a click", "NotAllowedError")); },
    readText: function () { return Promise.reject(new HZ.DOMExc("Pages cannot read the clipboard in Horizon", "NotAllowedError")); },
    write: function () { return Promise.reject(new HZ.DOMExc("not supported", "NotAllowedError")); },
    read: function () { return Promise.reject(new HZ.DOMExc("Pages cannot read the clipboard in Horizon", "NotAllowedError")); }
  },
  geolocation: {
    getCurrentPosition: function (ok, err) { HZ.geoAsk(ok, err, false); },
    watchPosition: function (ok, err) { HZ.geoAsk(ok, err, true); return 1; },
    clearWatch: function () {}
  }
};
G.Navigator = function Navigator() {};
G.clientInformation = G.navigator;
G.screen = { width: 1280, height: 800, availWidth: 1280, availHeight: 760, colorDepth: 24, pixelDepth: 24, availLeft: 0, availTop: 0, orientation: { type: "landscape-primary", angle: 0, addEventListener: function () {}, removeEventListener: function () {} } };
G.Screen = function Screen() {};
G.devicePixelRatio = 1;
G.isSecureContext = true;
G.crossOriginIsolated = false;
G.origin = "";
G.name = "";
G.closed = false;
G.status = "";
G.opener = null;
G.frameElement = null;
G.length = 0;
G.window = G.self = G.top = G.parent = G.frames = G;
G.Window = function Window() {};
Object.setPrototypeOf && (function () { try { Object.setPrototypeOf(G, EventTarget.prototype); } catch (e) {} })();
if (typeof G.addEventListener !== "function") {
  G.addEventListener = EventTarget.prototype.addEventListener;
  G.removeEventListener = EventTarget.prototype.removeEventListener;
  G.dispatchEvent = EventTarget.prototype.dispatchEvent;
}
HZ.defHandlers(G);
acc(G, "innerWidth", function () { return info.w; });
acc(G, "innerHeight", function () { return info.h; });
acc(G, "outerWidth", function () { return info.w; });
acc(G, "outerHeight", function () { return info.h + 100; });
acc(G, "scrollX", function () { return 0; });
acc(G, "pageXOffset", function () { return 0; });
acc(G, "scrollY", function () { return info.scroll || 0; });
acc(G, "pageYOffset", function () { return info.scroll || 0; });
acc(G, "screenX", function () { return 0; }); acc(G, "screenY", function () { return 0; });
acc(G, "screenLeft", function () { return 0; }); acc(G, "screenTop", function () { return 0; });
G.scrollTo = G.scroll = function (x, y) { if (typeof x === "object" && x) y = x.top; if (typeof y === "number" && isFinite(y)) { info.scroll = Math.max(0, y); J.push("S", 0, info.scroll); } };
G.scrollBy = function (x, y) { if (typeof x === "object" && x) y = x.top; G.scrollTo(0, (info.scroll || 0) + (+y || 0)); };
G.focus = G.blur = G.stop = G.print = G.moveTo = G.moveBy = G.resizeTo = G.resizeBy = G.releaseEvents = G.captureEvents = function () {};
G.close = function () {};
G.find = function () { return false; };
G.alert = function (m) { HZ.flush(); J.push("M", String(m === undefined ? "" : m)); };
G.confirm = function (m) { G.alert(m); return false; };
G.prompt = function () { return null; };
// a new window is how pages open trackers and pop-ups: a page can only navigate itself, and only on a click
G.open = function (u) { if (u && HZ.gesture) navTo(String(u)); return null; };
G.postMessage = function (data, origin) {
  var ev = new MessageEvent("message", { data: data, origin: G.location.origin, source: G });
  HZ.later(function () { HZ.dispatch(G, ev); });
};
G.reportError = function (e) { HZ.report(e); };
G.structuredClone = G.structuredClone || function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
G.btoa = G.btoa || function (s) {
  s = String(s);
  var k = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", o = "";
  for (var i = 0; i < s.length; i += 3) {
    var a = s.charCodeAt(i), b = s.charCodeAt(i + 1), c = s.charCodeAt(i + 2);
    if (a > 255 || b > 255 || c > 255) throw new HZ.DOMExc("The string to be encoded contains characters outside of the Latin1 range.", "InvalidCharacterError");
    var n = (a << 16) | ((b || 0) << 8) | (c || 0);
    o += k.charAt(n >> 18) + k.charAt((n >> 12) & 63) + (i + 1 < s.length ? k.charAt((n >> 6) & 63) : "=") + (i + 2 < s.length ? k.charAt(n & 63) : "=");
  }
  return o;
};
G.atob = G.atob || function (s) {
  s = String(s).replace(/[\s=]/g, "");
  var k = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", o = "", buf = 0, bits = 0;
  for (var i = 0; i < s.length; i++) {
    var v = k.indexOf(s.charAt(i));
    if (v < 0) throw new HZ.DOMExc("The string to be decoded is not correctly encoded.", "InvalidCharacterError");
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; o += String.fromCharCode((buf >> bits) & 255); }
  }
  return o;
};

// ── timers ──
var timers = {}, timerSeq = 0, rafs = [], rafSeq = 0;
function addTimer(f, ms, args, repeat) {
  var id = ++timerSeq;
  if (typeof f !== "function") {
    // a string to run: Horizon compiles it as a script, as eval would
    var code = String(f);
    f = function () { J.push("E", code); };
  }
  ms = +ms || 0;
  if (ms < 0) ms = 0;
  if (repeat && ms < 4) ms = 4;
  timers[id] = { f: f, at: HZ.now() + ms, iv: repeat ? ms : 0, args: args };
  return id;
}
G.setTimeout = function (f, ms) { return addTimer(f, ms, Array.prototype.slice.call(arguments, 2), false); };
G.setInterval = function (f, ms) { return addTimer(f, ms, Array.prototype.slice.call(arguments, 2), true); };
G.clearTimeout = G.clearInterval = function (id) { delete timers[id]; };
G.setImmediate = function (f) { return addTimer(f, 0, Array.prototype.slice.call(arguments, 1), false); };
G.clearImmediate = G.clearTimeout;
G.requestAnimationFrame = G.webkitRequestAnimationFrame = function (f) { var id = ++rafSeq; rafs.push({ id: id, f: f }); return id; };
G.cancelAnimationFrame = G.webkitCancelAnimationFrame = function (id) { for (var i = 0; i < rafs.length; i++) if (rafs[i].id === id) { rafs.splice(i, 1); return; } };
G.requestIdleCallback = function (f, o) { return addTimer(function () { f({ didTimeout: false, timeRemaining: function () { return 20; } }); }, 1, [], false); };
G.cancelIdleCallback = G.clearTimeout;
HZ.later = function (f) { addTimer(f, 0, [], false); };
function nextDue() {
  var best = -1;
  for (var k in timers) { var t = timers[k]; if (best < 0 || t.at < best) best = t.at; }
  if (rafs.length) { var r = HZ.now() + 16; if (best < 0 || r < best) best = r; }
  return best;
}
G.performance = {
  now: function () { return HZ.now(); },
  get timeOrigin() { return t0; },
  mark: function (n) { return { name: n, entryType: "mark", startTime: HZ.now(), duration: 0 }; },
  measure: function (n) { return { name: n, entryType: "measure", startTime: 0, duration: 0 }; },
  getEntries: function () { return []; }, getEntriesByType: function () { return []; }, getEntriesByName: function () { return []; },
  clearMarks: function () {}, clearMeasures: function () {}, clearResourceTimings: function () {}, setResourceTimingBufferSize: function () {},
  toJSON: function () { return {}; },
  timing: { navigationStart: 0, fetchStart: 0, responseEnd: 0, domLoading: 0, domInteractive: 0, domContentLoadedEventEnd: 0, loadEventEnd: 0 },
  navigation: { type: 0, redirectCount: 0 },
  memory: { usedJSHeapSize: 0, totalJSHeapSize: 0, jsHeapSizeLimit: 0 },
  addEventListener: function () {}, removeEventListener: function () {}
};
G.Performance = function Performance() {};
G.PerformanceObserver = function PerformanceObserver() { this.observe = function () {}; this.disconnect = function () {}; this.takeRecords = function () { return []; }; };
G.PerformanceObserver.supportedEntryTypes = [];

// ── storage: in memory, for this page only ──
function Storage() { hide(this, "_m", {}); }
var STP = Storage.prototype;
STP.getItem = function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; };
STP.setItem = function (k, v) { this._m[String(k)] = String(v); };
STP.removeItem = function (k) { delete this._m[String(k)]; };
STP.clear = function () { this._m = {}; };
STP.key = function (i) { return Object.keys(this._m)[i] || null; };
acc(STP, "length", function () { return Object.keys(this._m).length; });
G.Storage = Storage;
G.localStorage = new Storage();
G.sessionStorage = new Storage();
G.indexedDB = undefined;
G.caches = undefined;
G.openDatabase = undefined;

// ── cookies: the page's own site only (the browser's jar enforces first party) ──
HZ.cookieGet = function () { var c = HZ.sync("cookie"); return typeof c === "string" ? c : ""; };
HZ.cookieSet = function (v) { HZ.flush(); J.push("C", v); HZ.flush(); };
G.cookieStore = undefined;

// ── style queries ──
G.getComputedStyle = function (el, pseudo) {
  var st = new HZ.Style(null);
  var cache = {};
  function get(p) {
    p = String(p);
    if (p.slice(0, 2) !== "--") p = p.toLowerCase();
    if (cache.hasOwnProperty(p)) return cache[p];
    var v = "";
    if (el && el._ling && !pseudo) {
      var inl = el._a ? HZ.getAttr(el, "style") : null;
      v = HZ.sync("cstyle", el._id, p);
      if (typeof v !== "string") v = "";
    }
    cache[p] = v;
    return v;
  }
  st.getPropertyValue = get;
  return typeof Proxy === "function" ? new Proxy(st, { get: function (t, k) { if (typeof k === "string" && !(k in t) && /^[a-z]/i.test(k)) return get(HZ.kebab(k)); var v = t[k]; if (typeof k === "string" && /^[a-z]/.test(k) && Object.getOwnPropertyDescriptor(HZ.Style.prototype, k) && Object.getOwnPropertyDescriptor(HZ.Style.prototype, k).get && k !== "length" && k !== "cssText") return get(HZ.kebab(k)); return v; } }) : (function () {
    var o = Object.create(st);
    ["display", "visibility", "opacity", "position", "width", "height", "color", "backgroundColor", "fontSize", "fontFamily", "fontWeight", "lineHeight", "overflow", "overflowX", "overflowY", "zIndex", "transform", "top", "left", "right", "bottom", "marginTop", "marginBottom", "paddingTop", "paddingBottom", "boxSizing", "direction", "pointerEvents", "transitionDuration", "animationName"].forEach(function (p) { Object.defineProperty(o, p, { get: function () { return get(HZ.kebab(p)); } }); });
    return o;
  })();
};
G.matchMedia = function (q) {
  q = String(q);
  var res = HZ.mediaMatches(q);
  return { matches: res, media: q, onchange: null, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () { return true; } };
};
HZ.mediaMatches = function (q) {
  var alts = q.toLowerCase().split(",");
  for (var i = 0; i < alts.length; i++) if (one(alts[i].trim())) return true;
  return false;
  function one(s) {
    var not = false;
    if (s.indexOf("not ") === 0) { not = true; s = s.slice(4); }
    s = s.replace(/^only\s+/, "");
    var parts = s.split(/\s+and\s+/), ok = true;
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j].trim();
      if (p === "all" || p === "screen" || p === "") continue;
      if (p === "print" || p === "speech") { ok = false; continue; }
      var m = /^\(\s*([a-z\-]+)\s*(?::\s*([^)]*))?\)$/.exec(p);
      if (!m) { var r = /^\(\s*(\d+(?:\.\d+)?)(px|em|rem)?\s*(<=|<|>=|>)\s*width\s*\)$/.exec(p) || /^\(\s*width\s*(<=|<|>=|>)\s*(\d+(?:\.\d+)?)(px|em|rem)?\s*\)$/.exec(p); if (r) { var w = info.w, v, op; if (/^\d/.test(r[1])) { v = +r[1] * (r[2] && r[2] !== "px" ? 16 : 1); op = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" }[r[3]]; } else { op = r[1]; v = +r[2] * (r[3] && r[3] !== "px" ? 16 : 1); } ok = ok && (op === "<" ? w < v : op === "<=" ? w <= v : op === ">" ? w > v : w >= v); continue; } ok = false; continue; }
      var f = m[1], val = (m[2] || "").trim();
      var px = parseFloat(val) * (/em$/.test(val) ? 16 : 1);
      switch (f) {
        case "min-width": ok = ok && info.w >= px; break;
        case "max-width": ok = ok && info.w <= px; break;
        case "min-height": ok = ok && info.h >= px; break;
        case "max-height": ok = ok && info.h <= px; break;
        case "width": ok = ok && info.w === px; break;
        case "orientation": ok = ok && (val === "landscape") === (info.w >= info.h); break;
        case "prefers-color-scheme": ok = ok && val === (info.dark ? "dark" : "light"); break;
        case "prefers-reduced-motion": ok = ok && val === "reduce"; break;
        case "prefers-contrast": ok = ok && val === "no-preference"; break;
        case "hover": ok = ok && val !== "none"; break;
        case "any-hover": ok = ok && val !== "none"; break;
        case "pointer": case "any-pointer": ok = ok && val === "fine"; break;
        case "display-mode": ok = ok && val === "browser"; break;
        case "color": ok = ok; break;
        case "min-resolution": case "-webkit-min-device-pixel-ratio": ok = ok && parseFloat(val) <= 1; break;
        case "max-resolution": case "-webkit-max-device-pixel-ratio": ok = ok && parseFloat(val) >= 1; break;
        case "forced-colors": ok = ok && val === "none"; break;
        case "scripting": ok = ok && val === "enabled"; break;
        default: ok = false;
      }
    }
    return not ? !ok : ok;
  }
};
G.MediaQueryList = function MediaQueryList() {};
G.CSS = { supports: function (a, b) { return true; }, escape: function (s) { return String(s).replace(/([^\w-])/g, "\\$1").replace(/^(\d)/, "\\3$1 "); }, px: function (n) { return n + "px"; }, registerProperty: function () {} };
// a constructed sheet keeps its text; it reaches Horizon's CSS when a document or a shadow root
// adopts it (scoped to the host's tag)
G.CSSStyleSheet = function CSSStyleSheet() { this.cssRules = []; hide(this, "_text", ""); };
G.CSSStyleSheet.prototype.replaceSync = function (t) { this._text = String(t); };
G.CSSStyleSheet.prototype.replace = function (t) { this.replaceSync(t); return Promise.resolve(this); };
G.CSSStyleSheet.prototype.insertRule = function (r) { this._text += "\n" + String(r); return 0; };
G.CSSStyleSheet.prototype.deleteRule = function () {};
G.StyleSheet = G.CSSStyleSheet; G.CSSRule = function CSSRule() {};
HZ.fonts = { ready: typeof Promise === "function" ? Promise.resolve() : null, status: "loaded", check: function () { return true; }, load: function () { return Promise.resolve([]); }, add: function () {}, delete: function () {}, forEach: function () {}, addEventListener: function () {}, removeEventListener: function () {}, has: function () { return false; }, size: 0 };
G.FontFace = function FontFace(f) { this.family = f; this.status = "loaded"; this.load = function () { return Promise.resolve(this); }; };

// ── observers ──
G.IntersectionObserver = function IntersectionObserver(cb, opt) {
  var self = this, els = [];
  this.root = opt && opt.root || null; this.rootMargin = opt && opt.rootMargin || "0px"; this.thresholds = [0];
  // everything counts as in view (lazy content loads at once: no scroll position is reported)
  this.observe = function (el) {
    if (els.indexOf(el) >= 0) return;
    els.push(el);
    HZ.later(function () {
      if (els.indexOf(el) < 0) return;
      var r = el.getBoundingClientRect ? el.getBoundingClientRect() : new DOMRect();
      try { cb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: new DOMRect(0, 0, info.w, info.h), time: HZ.now() }], self); } catch (e) { HZ.report(e); }
    });
  };
  this.unobserve = function (el) { var i = els.indexOf(el); if (i >= 0) els.splice(i, 1); };
  this.disconnect = function () { els = []; };
  this.takeRecords = function () { return []; };
};
G.IntersectionObserverEntry = function IntersectionObserverEntry() {};
G.ResizeObserver = function ResizeObserver(cb) {
  var self = this, els = [];
  this.observe = function (el) {
    els.push(el);
    HZ.later(function () {
      if (els.indexOf(el) < 0) return;
      var r = el.getBoundingClientRect();
      var sz = [{ inlineSize: r.width, blockSize: r.height }];
      try { cb([{ target: el, contentRect: r, borderBoxSize: sz, contentBoxSize: sz, devicePixelContentBoxSize: sz }], self); } catch (e) { HZ.report(e); }
    });
  };
  this.unobserve = function (el) { var i = els.indexOf(el); if (i >= 0) els.splice(i, 1); };
  this.disconnect = function () { els = []; };
};
G.ReportingObserver = function ReportingObserver() { this.observe = function () {}; this.disconnect = function () {}; };

// ── crypto ──
G.crypto = {
  getRandomValues: function (a) {
    for (var i = 0; i < a.length; i++) {
      var r = Math.floor(Math.random() * 4294967296);
      a[i] = a.BYTES_PER_ELEMENT === 1 ? r & 255 : a.BYTES_PER_ELEMENT === 2 ? r & 65535 : r;
    }
    return a;
  },
  randomUUID: function () {
    var h = "";
    for (var i = 0; i < 32; i++) h += Math.floor(Math.random() * 16).toString(16);
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-4" + h.slice(13, 16) + "-" + "89ab".charAt(Math.floor(Math.random() * 4)) + h.slice(17, 20) + "-" + h.slice(20, 32);
  },
  subtle: undefined
};
G.Crypto = function Crypto() {};

// ── network: fetch and XMLHttpRequest reach the page's own site only ──
var nets = {}, netSeq = 0;
function Headers(init) {
  if (!(this instanceof Headers)) throw new TypeError("Constructor Headers requires 'new'");
  hide(this, "_h", []);
  if (!init) return;
  if (init instanceof Headers) { this._h = init._h.slice(); return; }
  if (Array.isArray(init)) { for (var i = 0; i < init.length; i++) this.append(init[i][0], init[i][1]); return; }
  for (var k in init) if (Object.prototype.hasOwnProperty.call(init, k)) this.append(k, init[k]);
}
var HP2 = Headers.prototype;
HP2.append = function (k, v) { this._h.push([String(k).toLowerCase(), String(v)]); };
HP2.set = function (k, v) { this.delete(k); this.append(k, v); };
HP2.get = function (k) { k = String(k).toLowerCase(); var o = this._h.filter(function (p) { return p[0] === k; }).map(function (p) { return p[1]; }); return o.length ? o.join(", ") : null; };
HP2.has = function (k) { return this.get(k) !== null; };
HP2.delete = function (k) { k = String(k).toLowerCase(); this._h = this._h.filter(function (p) { return p[0] !== k; }); };
HP2.forEach = function (f, th) { var l = this._h.slice(); for (var i = 0; i < l.length; i++) f.call(th, l[i][1], l[i][0], this); };
HP2.entries = function () { return this._h.map(function (p) { return [p[0], p[1]]; }).values(); };
HP2.keys = function () { return this._h.map(function (p) { return p[0]; }).values(); };
HP2.values = function () { return this._h.map(function (p) { return p[1]; }).values(); };
HP2[Symbol.iterator] = HP2.entries;
HP2.getSetCookie = function () { return []; };
G.Headers = Headers;
function Blob(parts, opt) {
  if (!(this instanceof Blob)) throw new TypeError("Constructor Blob requires 'new'");
  var s = "";
  parts = parts || [];
  for (var i = 0; i < parts.length; i++) { var p = parts[i]; s += p instanceof Blob ? p._s : typeof p === "string" ? p : p && p.byteLength !== undefined ? HZ.bytesToStr(p) : String(p); }
  hide(this, "_s", s);
  this.type = opt && opt.type ? String(opt.type).toLowerCase() : "";
}
acc(Blob.prototype, "size", function () { return this._s.length; });
Blob.prototype.text = function () { return Promise.resolve(this._s); };
Blob.prototype.slice = function (a, b, t) { var x = new Blob([this._s.slice(a, b)]); x.type = t || ""; return x; };
Blob.prototype.arrayBuffer = function () { var s = this._s; return Promise.resolve(typeof Uint8Array === "function" ? Uint8Array.from(s.split("").map(function (c) { return c.charCodeAt(0) & 255; })).buffer : s); };
Blob.prototype.stream = function () { throw new TypeError("streams are not supported"); };
HZ.bytesToStr = function (b) { var u = typeof Uint8Array === "function" ? new Uint8Array(b.buffer || b) : b, s = ""; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
G.Blob = Blob;
G.File = function File(parts, name, opt) { Blob.call(this, parts, opt); this.name = String(name); this.lastModified = Date.now(); };
G.File.prototype = Object.create(Blob.prototype);
G.FileReader = function FileReader() {
  var self = this;
  this.readyState = 0; this.result = null; this.error = null;
  function done(v) { HZ.later(function () { self.readyState = 2; self.result = v; var e = { target: self, type: "load" }; if (self.onload) self.onload(e); if (self.onloadend) self.onloadend(e); }); }
  this.readAsText = function (b) { done(b._s); };
  this.readAsDataURL = function (b) { done("data:" + (b.type || "application/octet-stream") + ";base64," + G.btoa(b._s)); };
  this.readAsArrayBuffer = function (b) { b.arrayBuffer().then(done); };
  this.readAsBinaryString = function (b) { done(b._s); };
  this.abort = function () {};
  this.addEventListener = function (t, f) { self["on" + t] = f; };
  this.removeEventListener = function () {};
};
function FormData(form) {
  if (!(this instanceof FormData)) throw new TypeError("Constructor FormData requires 'new'");
  hide(this, "_l", []);
  if (form && form.elements) {
    var els = form.elements;
    for (var i = 0; i < els.length; i++) {
      var e = els[i], n = HZ.getAttr(e, "name");
      if (!n || e.disabled) continue;
      var t = e.type;
      if ((t === "checkbox" || t === "radio") && !e.checked) continue;
      if (t === "submit" || t === "button" || t === "reset" || t === "image" || t === "file") continue;
      this._l.push([n, e.value]);
    }
  }
}
var FDP = FormData.prototype;
FDP.append = function (k, v) { this._l.push([String(k), v instanceof Blob ? v : String(v)]); };
FDP.set = function (k, v) { this.delete(k); this.append(k, v); };
FDP.get = function (k) { for (var i = 0; i < this._l.length; i++) if (this._l[i][0] === String(k)) return this._l[i][1]; return null; };
FDP.getAll = function (k) { return this._l.filter(function (p) { return p[0] === String(k); }).map(function (p) { return p[1]; }); };
FDP.has = function (k) { return this.get(k) !== null; };
FDP.delete = function (k) { k = String(k); this._l = this._l.filter(function (p) { return p[0] !== k; }); };
FDP.forEach = function (f, th) { var l = this._l.slice(); for (var i = 0; i < l.length; i++) f.call(th, l[i][1], l[i][0], this); };
FDP.entries = function () { return this._l.map(function (p) { return [p[0], p[1]]; }).values(); };
FDP.keys = function () { return this._l.map(function (p) { return p[0]; }).values(); };
FDP.values = function () { return this._l.map(function (p) { return p[1]; }).values(); };
FDP[Symbol.iterator] = FDP.entries;
G.FormData = HZ.FormData = FormData;
function AbortSignal() { this.aborted = false; this.reason = undefined; this.onabort = null; hide(this, "_l", null); }
AbortSignal.prototype = Object.create(EventTarget.prototype);
AbortSignal.prototype.throwIfAborted = function () { if (this.aborted) throw this.reason; };
AbortSignal.abort = function (r) { var s = new AbortSignal(); s.aborted = true; s.reason = r === undefined ? new HZ.DOMExc("signal is aborted without reason", "AbortError") : r; return s; };
AbortSignal.timeout = function (ms) { var c = new AbortController(); G.setTimeout(function () { c.abort(new HZ.DOMExc("signal timed out", "TimeoutError")); }, ms); return c.signal; };
AbortSignal.any = function (sigs) { var c = new AbortController(); sigs.forEach(function (s) { if (s.aborted) c.abort(s.reason); else s.addEventListener("abort", function () { c.abort(s.reason); }); }); return c.signal; };
function AbortController() { this.signal = new AbortSignal(); }
AbortController.prototype.abort = function (r) {
  var s = this.signal;
  if (s.aborted) return;
  s.aborted = true;
  s.reason = r === undefined ? new HZ.DOMExc("signal is aborted without reason", "AbortError") : r;
  var ev = new Event("abort");
  if (typeof s.onabort === "function") { try { s.onabort(ev); } catch (e) { HZ.report(e); } }
  HZ.dispatch(s, ev);
};
G.AbortController = AbortController; G.AbortSignal = AbortSignal;

function bodyText(b) {
  if (b === undefined || b === null) return "";
  if (typeof b === "string") return b;
  if (b instanceof URLSearchParams) return b.toString();
  if (b instanceof FormData) { var u = new URLSearchParams(); b.forEach(function (v, k) { u.append(k, typeof v === "string" ? v : ""); }); return u.toString(); }
  if (b instanceof Blob) return b._s;
  if (b.byteLength !== undefined) return HZ.bytesToStr(b);
  return String(b);
}
function bodyType(b) {
  if (typeof b === "string") return "text/plain;charset=UTF-8";
  if (b instanceof URLSearchParams || b instanceof FormData) return "application/x-www-form-urlencoded;charset=UTF-8";
  if (b instanceof Blob && b.type) return b.type;
  return "";
}
function startNet(method, url, headers, body, done) {
  var id = ++netSeq;
  nets[id] = done;
  HZ.flush();
  var hs = [];
  headers.forEach(function (v, k) { hs.push(k + ": " + v); });
  J.push("X", id, String(method).toUpperCase(), url, hs.join("\n"), body);
  return id;
}
G.__hz_net = function (id, status, url, body) {
  var f = nets[id];
  delete nets[id];
  return entry(function () { if (f) f(status, url, body); });
};
function Response(body, init) {
  init = init || {};
  hide(this, "_b", bodyText(body));
  this.status = init.status === undefined ? 200 : init.status;
  this.statusText = init.statusText || "";
  this.ok = this.status >= 200 && this.status < 300;
  this.headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers);
  this.url = init.url || "";
  this.redirected = false;
  this.type = "basic";
  this.bodyUsed = false;
}
var RSP = Response.prototype;
RSP.text = function () { this.bodyUsed = true; return Promise.resolve(this._b); };
RSP.json = function () { this.bodyUsed = true; var b = this._b; return new Promise(function (res) { res(JSON.parse(b)); }); };
RSP.blob = function () { return Promise.resolve(new Blob([this._b], { type: this.headers.get("content-type") || "" })); };
RSP.arrayBuffer = function () { return new Blob([this._b]).arrayBuffer(); };
RSP.formData = function () { var f = new FormData(); new URLSearchParams(this._b).forEach(function (v, k) { f.append(k, v); }); return Promise.resolve(f); };
RSP.clone = function () { var r = new Response(this._b, { status: this.status, statusText: this.statusText, headers: this.headers, url: this.url }); return r; };
acc(RSP, "body", function () { return null; });
Response.error = function () { var r = new Response("", { status: 0 }); r.type = "error"; return r; };
Response.json = function (d, i) { return new Response(JSON.stringify(d), i); };
Response.redirect = function (u, s) { return new Response("", { status: s || 302, headers: { location: u } }); };
G.Response = Response;
function Request(input, init) {
  init = init || {};
  if (input instanceof Request) { this.url = input.url; this.method = input.method; this.headers = new Headers(input.headers); hide(this, "_b", input._b); }
  else { this.url = HZ.resolve(input); this.method = "GET"; this.headers = new Headers(); hide(this, "_b", null); }
  if (init.method) this.method = String(init.method).toUpperCase();
  if (init.headers) this.headers = new Headers(init.headers);
  if (init.body !== undefined) hide(this, "_b", init.body);
  this.signal = init.signal || null;
  this.credentials = init.credentials || "same-origin"; this.mode = init.mode || "cors"; this.cache = init.cache || "default"; this.redirect = "follow"; this.referrer = ""; this.referrerPolicy = "no-referrer"; this.integrity = ""; this.keepalive = false;
}
Request.prototype.clone = function () { return new Request(this); };
Request.prototype.text = function () { return Promise.resolve(bodyText(this._b)); };
Request.prototype.json = function () { var b = bodyText(this._b); return Promise.resolve().then(function () { return JSON.parse(b); }); };
G.Request = Request;
G.fetch = function (input, init) {
  var req = new Request(input, init);
  return new Promise(function (resolve, reject) {
    if (req.signal && req.signal.aborted) { reject(req.signal.reason); return; }
    var body = req._b === null || req._b === undefined ? "" : bodyText(req._b);
    if (body && !req.headers.has("content-type") && bodyType(req._b)) req.headers.set("content-type", bodyType(req._b));
    var id = startNet(req.method, req.url, req.headers, body, function (status, url, text) {
      if (status <= 0) { reject(new TypeError(text || "Failed to fetch")); return; }
      resolve(new Response(text, { status: status, url: url || req.url }));
    });
    if (req.signal) req.signal.addEventListener("abort", function () { delete nets[id]; reject(req.signal.reason); });
  });
};
function XMLHttpRequest() {
  hide(this, "_l", null);
  this.readyState = 0; this.status = 0; this.statusText = ""; this.responseText = ""; this.response = ""; this.responseURL = ""; this.responseXML = null;
  this.responseType = ""; this.timeout = 0; this.withCredentials = false;
  this.onreadystatechange = null; this.onload = null; this.onerror = null; this.onloadend = null; this.onloadstart = null; this.onprogress = null; this.ontimeout = null; this.onabort = null;
  this.upload = { addEventListener: function () {}, removeEventListener: function () {}, onprogress: null };
  hide(this, "_m", "GET"); hide(this, "_u", ""); hide(this, "_h", new Headers()); hide(this, "_id", 0);
}
XMLHttpRequest.prototype = Object.create(EventTarget.prototype);
var XP = XMLHttpRequest.prototype;
XP.UNSENT = XMLHttpRequest.UNSENT = 0; XP.OPENED = XMLHttpRequest.OPENED = 1; XP.HEADERS_RECEIVED = XMLHttpRequest.HEADERS_RECEIVED = 2; XP.LOADING = XMLHttpRequest.LOADING = 3; XP.DONE = XMLHttpRequest.DONE = 4;
function xev(x, type) {
  var ev = new ProgressEvent(type, { lengthComputable: false });
  var h = x["on" + type];
  if (typeof h === "function") { try { h.call(x, ev); } catch (e) { HZ.report(e); } }
  HZ.dispatch(x, ev);
}
XP.open = function (m, u, async) { this._m = String(m).toUpperCase(); this._u = HZ.resolve(u); this._h = new Headers(); this.readyState = 1; xev(this, "readystatechange"); };
XP.setRequestHeader = function (k, v) { this._h.append(k, v); };
XP.getResponseHeader = function (k) { k = String(k).toLowerCase(); return k === "content-type" ? this._ct : null; };
XP.getAllResponseHeaders = function () { return this._ct ? "content-type: " + this._ct + "\r\n" : ""; };
XP.overrideMimeType = function () {};
XP.abort = function () { if (this._id) delete nets[this._id]; this.readyState = 0; xev(this, "abort"); };
XP.send = function (body) {
  var x = this;
  if (body !== undefined && body !== null && !x._h.has("content-type") && bodyType(body)) x._h.set("content-type", bodyType(body));
  xev(x, "loadstart");
  x._id = startNet(x._m, x._u, x._h, body === undefined || body === null ? "" : bodyText(body), function (status, url, text) {
    x.status = status > 0 ? status : 0;
    x.statusText = status === 200 ? "OK" : "";
    x.responseURL = url || x._u;
    x.responseText = status > 0 ? text : "";
    hide(x, "_ct", /^\s*[\[{]/.test(x.responseText) ? "application/json" : "text/html");
    if (x.responseType === "json") { try { x.response = JSON.parse(x.responseText); } catch (e) { x.response = null; } }
    else if (x.responseType === "document") { x.response = x.responseXML = new G.DOMParser().parseFromString(x.responseText, "text/html"); }
    else if (x.responseType === "arraybuffer") { x.response = null; new Blob([x.responseText]).arrayBuffer().then(function (b) { x.response = b; }); }
    else if (x.responseType === "blob") x.response = new Blob([x.responseText]);
    else x.response = x.responseText;
    x.readyState = 4;
    xev(x, "readystatechange");
    xev(x, status > 0 ? "load" : "error");
    xev(x, "loadend");
  });
};
G.XMLHttpRequest = XMLHttpRequest;
G.XMLHttpRequestEventTarget = function XMLHttpRequestEventTarget() {};
// a socket or a stream of server events leaves the page's control of what is sent: not available
function blocked(name) {
  return function () { throw new HZ.DOMExc(name + " is not available: Horizon runs page scripts in a private sandbox", "SecurityError"); };
}
G.WebSocket = blocked("WebSocket");
G.EventSource = blocked("EventSource");
G.Worker = blocked("Worker");
G.SharedWorker = blocked("SharedWorker");
G.RTCPeerConnection = G.webkitRTCPeerConnection = undefined;
G.BroadcastChannel = function BroadcastChannel(n) { this.name = n; this.postMessage = function () {}; this.close = function () {}; this.addEventListener = function () {}; this.removeEventListener = function () {}; this.onmessage = null; };
G.MessageChannel = function MessageChannel() { var a = { postMessage: function () {}, onmessage: null, start: function () {}, close: function () {}, addEventListener: function () {}, removeEventListener: function () {} }; this.port1 = a; this.port2 = Object.create(a); };
G.importScripts = blocked("importScripts");

// canvas: a 2-D context that records nothing readable (no fingerprinting), drawn by Horizon
HZ.canvasGetContext = function (el, kind) {
  if (kind !== "2d") return null;
  if (!el._ctx) hide(el, "_ctx", HZ.makeCtx2d(el));
  return el._ctx;
};
var CVP = HZ.CTORS.HTMLCanvasElement.prototype;
HZ.reflect(CVP, "width", "width", "num"); HZ.reflect(CVP, "height", "height", "num");
acc(CVP, "width", function () { var w = parseInt(HZ.getAttr(this, "width"), 10); return isNaN(w) ? 300 : w; }, function (v) { HZ.setAttr(this, "width", String(Math.floor(v))); if (this._ctx) this._ctx._reset(); });
acc(CVP, "height", function () { var h = parseInt(HZ.getAttr(this, "height"), 10); return isNaN(h) ? 150 : h; }, function (v) { HZ.setAttr(this, "height", String(Math.floor(v))); if (this._ctx) this._ctx._reset(); });
CVP.getContext = function (k) { return HZ.canvasGetContext(this, String(k)); };
CVP.toDataURL = function () { return "data:,"; };
CVP.toBlob = function (cb) { HZ.later(function () { cb(null); }); };
CVP.transferControlToOffscreen = blocked("OffscreenCanvas");
CVP.captureStream = blocked("captureStream");
G.OffscreenCanvas = undefined;
G.WebGLRenderingContext = G.WebGL2RenderingContext = undefined;
G.AudioContext = G.webkitAudioContext = G.OfflineAudioContext = undefined;
G.speechSynthesis = undefined;
G.Notification = undefined;
G.PaymentRequest = undefined;
G.PublicKeyCredential = undefined;
G.CanvasRenderingContext2D = function CanvasRenderingContext2D() {};
G.Path2D = function Path2D() { this._ops = []; };
["moveTo", "lineTo", "arc", "arcTo", "rect", "closePath", "bezierCurveTo", "quadraticCurveTo", "ellipse", "roundRect"].forEach(function (m) { G.Path2D.prototype[m] = function () { this._ops.push([m].concat(Array.prototype.slice.call(arguments))); }; });
G.Path2D.prototype.addPath = function (p) { this._ops = this._ops.concat(p._ops); };
G.ImageData = function ImageData(w, h) { this.width = w; this.height = h; this.data = typeof Uint8ClampedArray === "function" ? new Uint8ClampedArray(w * h * 4) : []; };
G.ImageBitmap = function ImageBitmap() {};
G.createImageBitmap = function () { return Promise.reject(new HZ.DOMExc("not supported", "NotSupportedError")); };
G.DOMMatrix = G.WebKitCSSMatrix = function DOMMatrix() { this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0; this.m41 = 0; this.m42 = 0; this.is2D = true; this.isIdentity = true; };
G.DOMPoint = function DOMPoint(x, y) { this.x = x || 0; this.y = y || 0; this.z = 0; this.w = 1; };

// location questions: Horizon asks the person; nothing is answered until they choose
var geoWaiting = [];
HZ.geoAsk = function (ok, err, watch) { geoWaiting.push({ ok: ok, err: err }); HZ.flush(); J.push("G", 1); };
G.__hz_geo = function (allowed) {
  return entry(function () {
    var w = geoWaiting; geoWaiting = [];
    for (var i = 0; i < w.length; i++) {
      var e = { code: allowed ? 2 : 1, message: allowed ? "Position unavailable" : "User denied Geolocation", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
      if (typeof w[i].err === "function") { try { w[i].err(e); } catch (x) { HZ.report(x); } }
    }
  });
};

// focus and clicks
HZ.setFocus = function (el) {
  var old = HZ.focused;
  if (old === el) return;
  HZ.focused = el;
  if (old) { HZ.dispatch(old, new FocusEvent("blur", { relatedTarget: el })); HZ.dispatch(old, new FocusEvent("focusout", { bubbles: true, relatedTarget: el })); }
  if (el) { HZ.dispatch(el, new FocusEvent("focus", { relatedTarget: old })); HZ.dispatch(el, new FocusEvent("focusin", { bubbles: true, relatedTarget: old })); J.push("f", el._id); }
};
HZ.synthClick = function (el) {
  if (HZ.getAttr(el, "disabled") !== null && /^(button|input|select|textarea)$/.test(el._tag)) return;
  var isBox = el._tag === "input" && (el.type === "checkbox" || el.type === "radio"), before = isBox ? el.checked : false;
  if (isBox) el.checked = el.type === "radio" ? true : !before;
  var ok = HZ.dispatch(el, new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: G, detail: 1 }));
  if (!ok) { if (isBox) el.checked = before; return; }
  if (isBox) { HZ.dispatch(el, new Event("input", { bubbles: true })); HZ.dispatch(el, new Event("change", { bubbles: true })); return; }
  // the default action: Horizon follows the link or sends the form
  HZ.flush();
  J.push("D", el._id);
};

// document.write while the page is loading: the markup goes after the running script
HZ.docWrite = function (html) {
  var s = HZ.currentScript;
  if (HZ.readyState !== "loading" || !s || !s._p) { if (HZ.readyState === "loading" && G.document.body) { var k0 = HZ.parseHTML(html, "body"); for (var j = 0; j < k0.length; j++) HZ.attach(G.document.body, k0[j], null); } return; }
  var kids = HZ.parseHTML(html, s._p._tag);
  var ref = HZ.writeAfter && HZ.writeAfter._p === s._p ? HZ.writeAfter.nextSibling : s.nextSibling;
  for (var i = 0; i < kids.length; i++) { HZ.attach(s._p, kids[i], ref); HZ.writeAfter = kids[i]; }
};

// scripts that join the page later (made by a script): Horizon loads and runs them in order
var scriptSeq = 0;
HZ.scriptConnected = function (n) {
  if (n._ran || HZ.loadingPage && n._fromParser) return;
  hide(n, "_ran", true);
  var t = (HZ.getAttr(n, "type") || "").toLowerCase().trim();
  var mod = t === "module";
  if (t && !mod && !/^(text|application)\/(x-)?(java|ecma)script$|^javascript$/.test(t)) return;
  var src = HZ.getAttr(n, "src");
  J.push("L", n._id, src === null ? "" : HZ.resolve(src), src === null ? (n._src !== undefined ? n._src : HZ.textOf(n)) : "", mod ? 1 : 0);
};
G.__hz_script_done = function (id, ok) {
  return entry(function () {
    var n = HZ.nodeOf(id);
    if (n) HZ.dispatch(n, new Event(ok ? "load" : "error"));
  });
};
G.__hz_cur_script = function (id) { HZ.currentScript = id >= 0 ? HZ.nodeOf(id) : null; HZ.writeAfter = null; };

// ── the entry points ──
function entry(f) {
  var r;
  try { r = f(); } catch (e) { HZ.report(e); }
  drain();
  HZ.flush();
  return r === undefined ? nextDue() : r;
}
G.__hz_start = function (url, w, h, dark, title, now) {
  info.url = String(url); info.w = w; info.h = h; info.dark = !!dark; info.scroll = 0;
  t0 = Date.now();
  HZ.title = String(title);
  HZ.loadingPage = true;
  return true;
};
// before / after each of the page's own scripts
G.__hz_loaded = function () {
  return entry(function () {
    HZ.loadingPage = false;
    HZ.readyState = "interactive";
    var d = G.document;
    HZ.dispatch(d, new Event("readystatechange"));
    HZ.dispatch(d, new Event("DOMContentLoaded", { bubbles: true }));
  });
};
G.__hz_onload = function () {
  return entry(function () {
    HZ.readyState = "complete";
    var d = G.document;
    HZ.dispatch(d, new Event("readystatechange"));
    // load is fired at the window (the document is not on its path)
    var ev = new Event("load");
    ev.target = d;
    var l = G._l && G._l.load ? G._l.load.slice() : [];
    for (var i = 0; i < l.length; i++) { try { l[i].f.call(G, ev); } catch (e) { HZ.report(e); } }
    var h = HZ.handlerOf(G, "load");
    if (h) { try { h.call(G, ev); } catch (e2) { HZ.report(e2); } }
    HZ.dispatch(G, new PageTransitionEvent("pageshow", { persisted: false }));
  });
};
// an event from the person: [type, node, key, code, keyCode, x, y, button, buttons, value, checked, shift, ctrl, alt, meta, gesture]
G.__hz_event = function (a) {
  var prevented = false;
  entry(function () {
    var type = a[0], node = a[1] >= 0 ? HZ.nodeOf(a[1]) : null, target = node || G.document.body || G.document;
    if (node && a[9] !== undefined && a[9] !== null && (node._tag === "input" || node._tag === "textarea")) {
      if (node.type === "checkbox" || node.type === "radio") hide(node, "_ck", !!a[10]);
      else hide(node, "_v", String(a[9]));
    }
    if (node && node._tag === "select" && typeof a[9] === "number") hide(node, "_si", a[9]);
    HZ.gesture = !!a[15];
    var ev, mods = { ctrlKey: !!a[12], shiftKey: !!a[11], altKey: !!a[13], metaKey: !!a[14] };
    function m(o) { for (var k in mods) o[k] = mods[k]; o.bubbles = true; o.cancelable = true; o.view = G; return o; }
    if (/^key/.test(type)) ev = new KeyboardEvent(type, m({ key: a[2], code: a[3], keyCode: a[4], which: a[4], charCode: type === "keypress" ? a[4] : 0 }));
    else if (/^(click|dblclick|contextmenu|mouse|auxclick)/.test(type)) ev = new MouseEvent(type, m({ clientX: a[5], clientY: a[6], pageX: a[5], pageY: a[6] + (info.scroll || 0), x: a[5], y: a[6], button: a[7], buttons: a[8], detail: 1 }));
    else if (/^pointer/.test(type)) ev = new PointerEvent(type, m({ clientX: a[5], clientY: a[6], pageX: a[5], pageY: a[6] + (info.scroll || 0), x: a[5], y: a[6], button: a[7], buttons: a[8], pointerId: 1, pointerType: "mouse", isPrimary: true }));
    else if (type === "wheel") ev = new WheelEvent(type, m({ deltaY: a[6] }));
    else if (type === "submit") ev = new SubmitEvent("submit", { bubbles: true, cancelable: true });
    else if (type === "input") ev = new InputEvent("input", { bubbles: true, inputType: "insertText", data: null });
    else if (type === "focus" || type === "blur") { if (type === "focus") HZ.setFocus(node); else if (HZ.focused === node) HZ.setFocus(null); return; }
    else if (type === "scroll") { info.scroll = a[6]; ev = new Event("scroll", { bubbles: false }); target = G.document; HZ.dispatch(G.document, ev); HZ.dispatch(G, new Event("scroll")); return; }
    else if (type === "resize") { info.w = a[5]; info.h = a[6]; HZ.dispatch(G, new UIEvent("resize")); return; }
    else ev = new Event(type, { bubbles: type !== "load" && type !== "error", cancelable: true });
    ev.isTrusted = true;
    prevented = !HZ.dispatch(target, ev);
    HZ.gesture = false;
  });
  return [prevented ? 1 : 0, nextDue()];
};
// timers and animation frames that are due
G.__hz_tick = function (scroll) {
  return entry(function () {
    if (typeof scroll === "number") info.scroll = scroll;
    var now = HZ.now(), ran = 0;
    var due = [];
    for (var k in timers) if (timers[k].at <= now) due.push(+k);
    due.sort(function (a, b) { return timers[a].at - timers[b].at || a - b; });
    for (var i = 0; i < due.length && ran < 100; i++) {
      var t = timers[due[i]];
      if (!t) continue;
      if (t.iv) t.at = Math.max(t.at + t.iv, now); else delete timers[due[i]];
      ran++;
      try { t.f.apply(G, t.args); } catch (e) { HZ.report(e); }
      drain();
    }
    if (rafs.length) {
      var calls = rafs; rafs = [];
      for (var j = 0; j < calls.length; j++) { try { calls[j].f(now); } catch (e2) { HZ.report(e2); } }
    }
  });
};
G.__hz_due = function () { return nextDue(); };
// the page went away
G.__hz_unload = function () { return entry(function () { HZ.dispatch(G, new PageTransitionEvent("pagehide", { persisted: false })); HZ.dispatch(G, new Event("unload")); }); };
G.__hz_drain = function () { return entry(function () {}); };

// interfaces pages test for (instanceof, typeof X !== "undefined") that Horizon has nothing behind
["MediaError", "PerformanceEntry", "PerformanceNavigation", "PerformanceNavigationTiming", "PerformanceResourceTiming", "PerformanceMark", "PerformanceMeasure",
 "PerformanceTiming", "TimeRanges", "TextTrack", "TextTrackCue", "TextTrackList", "VTTCue", "AudioTrack", "VideoTrack", "ElementInternals", "ValidityState", "StaticRange",
 "CSSStyleRule", "CSSMediaRule", "CSSKeyframesRule", "CSSImportRule", "CSSRuleList", "MediaList", "StyleSheetList", "HTMLAllCollection", "HTMLFormControlsCollection",
 "HTMLOptionsCollection", "RadioNodeList", "NamedNodeMap", "DOMTokenList", "DOMStringList", "DOMImplementation", "XPathResult", "XPathEvaluator", "SVGAnimatedString",
 "SVGLength", "SVGNumber", "SVGRect", "SVGPoint", "SVGMatrix", "Plugin", "PluginArray", "MimeType", "MimeTypeArray", "BarProp", "VisualViewport", "Touch", "TouchList",
 "DataTransfer", "DataTransferItem", "DataTransferItemList", "FileList", "ReadableStream", "WritableStream", "TransformStream", "CompressionStream", "DecompressionStream",
 "TrustedHTML", "TrustedScript", "TrustedScriptURL", "NavigationPreloadManager", "PushManager", "PermissionStatus", "Permissions", "MediaSource", "SourceBuffer",
 "IDBFactory", "Cache", "CacheStorage", "ServiceWorkerContainer", "Lock", "LockManager", "IdleDeadline", "ViewTransition", "Animation", "KeyframeEffect", "AnimationEffect",
 "DocumentTimeline", "AnimationTimeline", "ScrollTimeline", "CustomStateSet", "LayoutShift", "LargestContentfulPaint", "PerformanceEventTiming", "PerformanceLongTaskTiming",
 "PerformancePaintTiming", "TaskAttributionTiming", "WebSocket" ].forEach(function (n) {
  if (typeof G[n] === "undefined") { var f = function () { throw new TypeError("Illegal constructor"); }; try { Object.defineProperty(f, "name", { value: n }); } catch (e) {} G[n] = f; }
});
G.MediaError.MEDIA_ERR_ABORTED = 1; G.MediaError.MEDIA_ERR_NETWORK = 2; G.MediaError.MEDIA_ERR_DECODE = 3; G.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
G.PerformanceNavigation.TYPE_NAVIGATE = 0; G.PerformanceNavigation.TYPE_RELOAD = 1; G.PerformanceNavigation.TYPE_BACK_FORWARD = 2;
G.visualViewport = { width: info.w || 1280, height: info.h || 700, scale: 1, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, addEventListener: function () {}, removeEventListener: function () {} };
G.trustedTypes = undefined;

// the console goes to Horizon's log; the extra methods many pages call
var con = G.console;
["group", "groupCollapsed", "groupEnd", "time", "timeEnd", "timeLog", "count", "countReset", "assert", "dir", "dirxml", "profile", "profileEnd", "timeStamp", "clear"].forEach(function (m) {
  if (typeof con[m] !== "function") con[m] = m === "assert" ? function (c) { if (!c) con.error("Assertion failed: " + Array.prototype.slice.call(arguments, 1).join(" ")); } : function () {};
});
})(globalThis);
