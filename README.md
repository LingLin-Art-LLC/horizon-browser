# horizon — a real browser engine for LingOS

## The browser (ling/)

Horizon the browser is a Ling program in the look of LingStationX, LingModeler and LingDev:
one toolbar (back, forward, reload, home, the address field with its star, the bookmarks-bar
switch, the PRIVATE tile word), a bookmarks bar you can hide, and a status line.

```
ling run ling/main.ling                       # the window (PC; needs a ling built with --features web)
ling run ling/main.ling --url https://example.com
ling run ling/main.ling --dump file:assets/test/lang.html     # no window: print the laid-out page
ling run ling/main.ling --dump file:assets/test/script.html --frames 30 --click inc
ling run ling/main.ling --dump https://en.wikipedia.org/wiki/Web_browser --images 10   # wait for pictures
ling run ling/main.ling --url file:assets/test/video.html --play 1 --shot 400          # play, screenshot
ling run ling/main.ling --url file:assets/test/css.html --select 214,268,600,268 --shot 60   # drag-select
ling run ling/main.ling --url file:assets/test/css.html --rclick 946,440 --shot 60           # the menu
```

Run it on the default `ling run` (the JIT). The tree-walking interpreter (`--interp`) runs out of
stack around 40 nested Ling calls on Windows, too few for the script sandbox.

- **Bookmarks.** The star (or Ctrl+D) adds the page to the bar; clicking the star again, or
  right-clicking a chip, removes it. Ctrl+B hides or shows the bar. They live in
  `horizon_bookmarks.txt`, the one thing Horizon writes to disk.
- **Apps** (`apps.ling`, `discord.ling`, `youtube.ling`, `spotify.ling`). The start page has a tile for each app;
  `about:apps` turns each app or extension on or off (only which are off is saved, in
  `horizon_apps.txt`). An app that is off leaves its site to open as an ordinary page.
  - **Discord** (`about:discord`; discord.com/app, /channels and /login open it). Servers,
    categories, text channels, DMs and group DMs, the chat with replies, mentions, custom emoji,
    code blocks, pictures and files, live updates, typing, unread counts, and sending. Sign in by
    scanning a QR code with the phone app (Discord's remote-auth handshake, an RSA key made for that
    one sign-in), by email and password with 2FA, or with a token. It talks to Discord's HTTP API
    and gateway directly; the token and messages exist only in memory. **Calls**: voice channels
    (who is in them shows under each one) and DM calls (Start a call rings the others; an incoming
    call shows Join / Ignore), with mute, deafen, camera and leave, a tile per person that lights
    up while they talk and shows their camera. The media is done by **ling-discord**
    (`../ling-discord`, `cargo install --path ../ling-discord`), a helper Horizon starts for each
    call on a random 127.0.0.1 port with a random key: Discord's voice gateway, DAVE end-to-end
    encryption (MLS, by the `davey` crate), Opus, the microphone and speakers, H.264 and the
    camera. It ends when the call or Horizon does; `ling-discord --check` tries this machine's
    microphone, speakers and camera. Discord does not allow third-party clients, so an account
    used with it may be limited. `--dc-fixture assets/test/discord_fixture.json` (with `--url about:discord/c/300000000000000002`,
    `--dc-say TEXT`) lays out the signed-in pages without an account.
  - **YouTube** (`about:youtube`; youtube.com and /results open it). Search with results drawn by
    Horizon, watch pages rebuilt as described under Video, a list of what was watched in this
    window (memory only).
  - **Spotify** (`about:spotify`; open.spotify.com links open it). Search, your playlists, liked
    songs, saved albums and followed artists, playlist / album / artist pages, a now-playing bar
    (play / pause, next, previous, seek, volume, shuffle) and a device picker: Horizon itself, or
    your phone, the desktop app or a speaker, which it then steers. The account side is done by
    **ling-spotify** (`../ling-spotify`, `cargo install --path ../ling-spotify`), built on
    librespot, which Horizon starts on a random 127.0.0.1 port with a random key: it is the Spotify
    Connect device "Horizon" and plays to this computer's speakers (Spotify Premium). Sign in by
    picking Horizon in the Spotify app on a phone on the same network (zeroconf; no password, no web
    login). The Web API calls are made by the helper on the session's own token, which never
    reaches Horizon; nothing is cached on disk, and Spotify's reusable device sign-in is kept only
    sealed in the keychain (dropped when the window closes while Sign out on close is on).
    `ling-spotify --check` plays a short tone through its output and tries the announcement.
    Spotify's terms do not allow third-party clients, so an account used with it may be limited.
    `--sp-fixture assets/test/spotify_fixture.json` lays out the signed-in pages without an account
    (`--sp-helper-fixture` the same through the helper).
  - **Sign out on close** (extension). When the window closes, every signed-in app is signed out at
    the service (Discord's token is revoked), and the videos yt-dlp fetched into Horizon's temp
    folder are deleted.
  The apps need ling's `http_request_async`, `ws_*`, `json_*` and `rsa_oaep_*` builtins
  (ling's `src/runtime/netx.rs`); LingOS has none of these yet, so there Discord says so and YouTube
  search falls back to the plain page fetch.
- **Private.** History only in memory, no cache, no Referer, first-party cookies only (no
  third-party cookies, no known trackers; kept in memory, or sealed in your keychain); tracking
  parameters (utm_*, fbclid, gclid ...) are removed from addresses. Pictures and stylesheets from
  other sites get no cookies and no Referer; a video downloads only when it is clicked.
- **CSS** (`css.ling`, `layout.ling`). `<link rel=stylesheet>` sheets and `@import`s (in source
  order with `<style>` blocks), `@media` against the window (width, height, light / dark) and
  `@supports`; full selectors (descendant, `>`, `+`, `~`, attributes, `:nth-child()`,
  `:first/last/only-child`, `:not()`, `:is()` / `:where()`, `::before` / `::after` text) with
  origin, `!important`, specificity and order; custom properties and `var()`, `calc()` / `min()`
  / `max()` / `clamp()`, `rem` / `em` / `%` / `vw` / `vh`, `rgb()` / `hsl()` / hex alpha, gradients
  (as their average colour). Layout: block flow with collapsing margins, inline formatting with
  baselines, inline-block, **flexbox** (direction, wrap, grow / shrink / basis, gap, justify /
  align, auto margins, order), **grid** (`repeat()`, `auto-fill` / `minmax()`, `fr`, template
  areas, named lines, spans), tables (column widths from their cells, colspan, spacing, vertical
  align), floats beside the content after them, `position: relative / absolute / fixed`, widths,
  min / max sizes, `box-sizing`, `aspect-ratio`, overflow clipping, borders with radii,
  `background-image` (cover / contain / repeat) and `mask-image` icons. Pages that style
  themselves are shown in their own (light) look; pages without stylesheets, and Horizon's own,
  in its dark reading look. Rules are bucketed by their rightmost id / attribute / class / tag,
  with an ancestor filter, remembered ancestor walks and style sharing between like siblings, so
  a sheet of 20,000 rules is workable.
- **Pictures.** PNG, JPEG, GIF, WebP, BMP, ICO and SVG (files, inline `<svg>`, `data:` URIs),
  `srcset` / `<picture>` / lazy-loading `data-src`, `object-fit`, fetched off the main thread by
  the runtime (`image_fetch`) and drawn smoothly scaled; the page lays out again as they arrive.
- **Video.** `<video>` with an H.264 / AAC MP4 source plays when clicked (the runtime's
  `video_*` player: OpenH264 and symphonia, sound through cpal), with a play / pause button, a
  seek bar and the time. WebM / VP9 / AV1 and HLS are not decoded. YouTube embeds show their
  picture and open the video's page. A YouTube watch page is rebuilt as YouTube's own layout
  (player, title, channel, description, up next); clicking the player asks **yt-dlp** (`yt-dlp`
  on PATH, else `python -m yt_dlp`) in the background for an H.264 + AAC MP4 (up to 720p with
  ffmpeg, else the 360p single file) into the temp folder, then plays it in that player. YouTube
  now hides its streams behind JavaScript challenges, so yt-dlp needs its challenge solver and a
  JavaScript runtime: `pip install -U yt-dlp yt-dlp-ejs` (the solver kept locally, not fetched
  from GitHub each time) and Node.js or Deno on PATH; Horizon names node, bun and QuickJS to
  yt-dlp (Deno is on by default) and passes `--ignore-config`, so no cookies or browser profile
  are handed over. Live streams are not played (they are not MP4 files). Without yt-dlp the
  status line says what to install. `<audio controls>` is a player bar; AAC (.m4a)
  plays, other formats can be saved. LingOS has no video decoder or yt-dlp yet.
- **Looks right without JavaScript.** `<noscript>` content shows when a page's scripts could not
  all run; window-sized overlays and see-through boxes a script would reveal later stay hidden;
  the page's own `html` / `body` background fills the view; form controls are drawn in the design
  system's line work (and turn light on light pages).
- **Forms.** Text fields, password, textarea, checkboxes, radios, select, submit / reset;
  GET and POST (`application/x-www-form-urlencoded`).
- **Select, copy, save** (`select.ling`). Drag across text to select it (double-click a word,
  Ctrl+A for the page), Ctrl+C copies; Ctrl+X / C / V work in the address field and text fields.
  Right-click opens a menu for what is under the pointer: a link (open, copy its address, save
  it), a picture (open, copy its address, save it), a video or audio (open, copy its address,
  save it, save a video's poster; Save video on YouTube saves the MP4 through yt-dlp), a text
  field (cut, copy, paste), the selection (copy, search for it) and the page (back, forward,
  reload, select all, copy its address, save the page as a file); right-clicking the address
  field gives cut / copy / paste / paste and go. Saving
  downloads in the background (no cookies, no Referer) into the Downloads folder, under a new
  name when one is taken; the status line says when it is done. Clicks act on release, so a drag
  that starts on a link selects instead of following it.
- **The vault, on LingOS** (`vault.ling`; the kernel's `vault.rs`). Logins, addresses / phone
  numbers / emails, and 2FA (TOTP) keys, in one file per account (`home/<user>/.horizon-vault`).
  Every fill and every save asks for the LingOS account password in Horizon's own prompt, which
  hangs from the toolbar where a page can not draw; the kernel checks it (three wrong tries, then
  a wait that doubles from 30 s to 15 min) and the text is dropped once the fill is done. The file
  key is Argon2id of the password together with the session keyring's key, so neither a copied
  disk nor a signed-in session alone opens it; the text is sealed with XChaCha20-Poly1305 inside
  the DICE-42 Möbius-Helix cascade and signed with ML-DSA-87 (any change outside Horizon is
  refused). Nothing fills by itself: click "Fill login from vault" under a focused field, or
  right-click a field. With more than one login for a site you choose one. After a sign-in form
  (or an address form with 3+ fields) is sent, a bar offers Save / Not now / Never here. Logins
  fill only on https pages, into visible fields, for the site they were saved on (and its
  subdomains). 2FA keys come from an `otpauth://` link or the "enter this key" text (right-click,
  "Add as 2FA key"); the code fills the field and is copied. `about:vault` lists what is saved
  (never the passwords) with delete links. Browsing never needs it. On a PC the vault lives in
  the keychain (below); `--vault-test PW` gives an in-memory one for testing the prompts.
- **The keychain, on a PC** (`keychain.ling`). One file, `%APPDATA%/Horizon/keychain.hzk`
  (`~/.horizon` elsewhere, `--profile DIR` to choose), holds the vault, the cookie jar (the
  sites' sign-ins) and the apps' sessions (Discord, unless Sign out on close is on), sealed with
  a password of your own: Argon2id (64 MiB, 3 passes) then XChaCha20-Poly1305 with the header as
  associated data. Horizon asks for it once when it opens (the first time, it offers to create
  one); then logins fill on a click without asking again, and the sites still know you. Esc
  browses privately: cookies in memory only, gone on close. A changed cookie is re-sealed within
  a few seconds and on close; nothing is written unencrypted. `about:keychain` lists the
  signed-in sites (sign out of one or all) and has Lock now. Cookies come from ling's
  `cookie_jar_*` builtins: first party only (the page in the address bar), known analytics / ad
  cookies never kept. Tests: `--keychain-pw PW`, `--no-keychain 1`, `--gate-shot 1`,
  `--vault-save site,user,pw`. On LingOS the kernel's vault and cookie jar do this
  (`keychain_os.ling`).
- **Scripts in LingJS** (`lingjs.ling`, `assets/js/`). A page's `<script>`s run in **LingJS**,
  Ling's own JavaScript engine (`crates/ling-js` in the ling repo: a bytecode VM written for
  Horizon, reached through the runtime's `lingjs_*` builtins). The DOM is written in JavaScript
  (`assets/js/dom.js`, `dom2.js`, `win.js`, `canvas.js`): the page's tree is copied into the
  engine once, every read (querySelector with full CSS selectors, attributes, traversal, styles,
  forms, tables, custom elements, MutationObserver, DOMParser ...) is answered inside the engine,
  and what scripts change comes back as a journal Horizon applies to its own tree. The engine
  never calls Ling; when it needs the page (a box's size, a fragment of HTML to parse, a cookie)
  it suspends and Horizon answers. Asking for a box's size lays the page out first (twice per
  load at most). Scripts a script adds run in order; inline `on*` handlers, timers, animation
  frames, promise jobs, keyboard and pointer events, `<canvas>` 2-D, `history.pushState` (the
  address bar follows) and `document.write` while loading all work. A page's scripts get an
  instruction allowance (400 million at load, 60 million per event, 20 million per timer tick);
  one that runs over is stopped and the page carries on. LingOS still uses the older Ling
  interpreter (`js.ling`, `jsrun.ling`, `jsdom.ling`) until its kernel carries the engine.
  Private by design:
  - **Scripts** from the page's own site, and from the second domain a site serves its own code
    from (gstatic.com for Google, redditstatic.com for Reddit, ytimg.com for YouTube ...). Never
    from other sites, never from known trackers or ad networks, never a site's own counting host
    (`stat.`, `analytics.`, `metrics.` ...) or a well-known analytics script (webdig.js, gtag.js,
    hm.js ...).
  - **fetch / XMLHttpRequest** reach the page's own site only, with its first-party cookies;
    addresses that report on people (`/gen_204`, `/collect`, `/log`, `/beacon`, `/telemetry`,
    `/events` ...) are answered as if sent and never sent. `navigator.sendBeacon` sends nothing.
  - **Blocked**: WebSocket, EventSource, workers, other sites' frames (`contentWindow` is null),
    `window.open` (a page may only navigate itself, on a click), the camera and microphone,
    clipboard reads (writes only on a click), WebGL, audio contexts, readable canvas pixels.
  - **The same answers for everyone**: one user agent, one screen size, a fixed font measure and
    blank canvas pixels, so a page has nothing to fingerprint. Math.random is seeded fresh per page.
  - **Storage** (`localStorage`, `sessionStorage`) lives in memory for the page only; no
    IndexedDB, no Cache API. `document.cookie` is the page's own first-party cookies.
- **Location only when asked.** `navigator.geolocation` puts a bar under the toolbar
  ("*site* wants to know your location", Allow / Block). Nothing is answered until the person
  clicks; the answer is per site and forgotten when the window closes. Neither the PC interpreter
  nor LingOS has a location source yet (`p_location`), so an allowed page is told the position is
  unavailable.

**Fonts.** The chrome uses `assets/font.ttf` (ZCOOL XiaoWei, shared with the sibling apps). Page
text uses `assets/fonts/DaemonSans.ttf`: every script Ling speaks (Latin with all European accents,
Greek, Cyrillic, Arabic, Hebrew, Devanagari, Thai, kana, Hangul, the GB2312 hanzi and JIS level-1
kanji, 26,362 glyphs, 6.4 MB) drawn in the construction of LingStationX's Daemon.otf (one round-ended
stroke, boxy corners, Daemon's heights and spacing). `DaemonUnicode.ttf` is the same with Daemon's
own alphabet on ASCII. Both are generated from the Noto fonts by `tools/fonts/build_font.py` and are
under the SIL Open Font License (`assets/fonts/OFL.txt`). Ling's text drawing does no shaping or
right-to-left ordering, so Arabic and Hebrew show their letters left to right, and Devanagari vowel
signs are not repositioned.

`assets/test/` has pages that exercise all of this (`lang.html` runs 83 language checks,
`css.html` the layout features, `video.html` a video and a YouTube embed).

## The Rust engine (src/)

`horizon` is LingOS's second web engine: a `no_std` + `alloc`, zero-dependency
HTML/CSS **box-model** layout library, sibling to
[`bring-browser`](../bring-browser). Where `bring` is a `links`/`lynx`-style
text-flow engine (fixed line buffers, no allocation, no real box model),
`horizon` builds an actual DOM tree, cascades CSS onto it, lays it out with
real block/inline boxes, and paints a **pixel display list** — including a
`<canvas>` element with a real 2D drawing surface. It is not a JS engine and
does not pretend to be WebKit/Gecko/Servo; see the roadmap below for what's
honestly in scope today.

The engine never touches a screen itself. Like `bring`, it hands a laid-out
`Page` (a display list of rects/text/canvas/image items, in pixels) to a thin
embedder — LingOS's desktop compositor (`ling-kernel/src/drivers/horizon.rs`)
walks that list with the kernel's existing `framebuffer` + `font8x8`
primitives, the same way `ling-kernel/src/drivers/browser.rs` already does
for `bring`.

## What renders today (v0.1)

- DOM: `html`, `head`, `body`, `div`, `span`, `p`, `h1`–`h6`, `a[href]`,
  `b`/`strong`, `i`/`em`, `br`, `ul`/`ol`/`li`, `img[src]`, `canvas[width][height][id]`,
  `pre`, `title`; `script`/`style` contents parsed for CSS only, never executed
  or rendered as text.
- CSS: inline `style=""` and `<style>` blocks, tag + `.class` + `#id`
  selectors, cascade by specificity + source order. Properties: `display`
  (`block`/`inline`/`none`), `color`, `background-color`, `width`, `height`,
  `margin`, `padding` (single value, uniform on all sides — shorthand
  per-side values are roadmap), `font-weight: bold`, `text-align`.
- Layout: real normal-flow box model. Block boxes stack vertically with
  margin/padding/explicit-or-auto width; inline content (text + inline
  elements) flows and wraps within the content box at the embedder's glyph
  metrics (monospace only — `horizon` takes a `char_w`/`line_h` in pixels,
  same spirit as `bring`'s `cols` parameter, so it stays font-agnostic).
  No floats, no flexbox, no grid, no absolute/relative positioning yet.
- Canvas: `<canvas>` allocates a real `CanvasSurface` (`Vec<u32>` pixel
  buffer) with a 2D drawing API — `fill_rect`, `stroke_rect`, `fill_circle`,
  `line`, `set_pixel`, `clear` — addressable by the embedder or host Rust
  code via `Page::canvas_mut(id)`. **Scripted** canvas (a page's own
  `<script>` calling `getContext("2d")`) is not implemented; there is no JS
  engine yet, so nothing drives the canvas except native code that already
  has a `&mut Page`. This is the same honest limitation `bring` states for
  scripting generally.
- Output: a flat `Vec<DisplayItem>` (`Rect`, `Text`, `Image`, `Canvas`) in
  paint order, plus link/image tables — the embedder walks it once per frame.

## Roadmap, honestly staged

1. **CSS box model completeness** (near): per-side margin/padding/border
   shorthand, `border` painting, `%`-relative widths, `position: relative`.
2. **Proportional text + inline-block** (mid): today's layout assumes a
   monospace glyph grid because that's what LingOS's `font8x8` gives it;
   real font metrics (variable glyph widths, LingOS's `font_unicode` table)
   need layout to measure text instead of counting characters.
3. **Flexbox subset** (mid-far): the single most-requested real-world layout
   primitive; a constrained one-axis flex (`display: flex`, `flex-direction`,
   `justify-content`, no wrapping) before anything fancier.
4. **Scripting** (far): if it lands, a small interpreted subset sharing
   LingOS's in-kernel VM work, the same stance `bring` takes — not a JS
   engine bolted onto a kernel. Until then, `<canvas>` is a real paintable
   surface that only native code can drive, and pages with script-driven
   behavior render their static markup only.

Each stage lands with host tests in this repo (`cargo test`, no kernel
required) before it's wired into `ling-kernel`.
