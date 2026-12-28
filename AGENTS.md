# AGENTS.md

Static zero-dependency clock/radio page — plain `index.html` + `style.css` +
`app.js` + `classifier.js` at repo root. No build step, no npm deps, no backend.
Served by GitHub Pages from `main`.

## Run / check

```sh
python3 -m http.server 3000   # or: npm start (same thing)
node --check app.js && node --check classifier.js
```

## Layout

- `app.js` — everything UI: `CONFIG` (lat/lon fallback, temp unit, station
  list with per-station `label`/`url`/`cors`), Open-Meteo fetch + localStorage
  cache (`clock-weather:<lat>,<lon>`, 10-min TTL) plus a same-cadence
  refresh timer so an open tab stays live, clock rendering, radio
  station/mode state machine (selected + off/on/news), hourly news scheduler,
  badge text on station buttons.
- `classifier.js` — `window.RadioAnalyzer`: YAMNet speech/music detection via
  MediaPipe Tasks Audio (lazy CDN load). `start(el, onKind)` / `stop()` /
  `preload()` / `debug()`. `debug().nonSpeechStreak` (consecutive
  silence/non-speech windows) is the news-mode stop signal.

## Radio gotchas (read before touching `initRadio`)

- **Two `<audio>` elements**: `#radio-audio` (plain) and `#radio-scope`
  (`crossorigin="anonymous"`, owns the Web Audio graph). A tainted
  cross-origin element routed through `createMediaElementSource` outputs
  silence, so only `cors: true` stations go through the scope element.
- **ScriptProcessor passthrough**: `ScriptProcessorNode` forwards nothing by
  itself — `onaudioprocess` must copy input→output manually or the stream
  goes silent. `RadioAnalyzer.debug().outRms` measures what reaches the
  output; `rms` is the input. Both must be > 0 while playing.
- Streams must be **https** (mixed content). Station `cors` flag: check with
  `curl -sI -H "Origin: https://example.com" "<stream url>" | grep -i access-control`.
- Zorana's stream takes ~5–10 s before audio starts; the active button shows
  `· …` from `playing`/`waiting` events meanwhile. Don't "fix" the delay.
- Епархийски глас plays through the **jump.bg proxy**
  (`radio.jump.bg:2199/proxy/sofiamitropoly/live`, valid ZeroSSL cert, no
  ACAO → `cors: false`) — don't switch it back to the origin
  (`radio.mitropolia-sofia.org:7610`), whose TLS cert is **expired**: Chrome
  refuses the media load (`play()` rejects with `NotSupportedError`, button
  silently reverts). `certBypass()` remains as the general fallback for any
  rejected play(): shows `#cert-hint` (link to the stream URL) and fires
  `window.open` as a best effort — but the popup is **blocked** (rejection
  promise chain loses user activation), so the hint link is the real path:
  click it, allow the cert, press ▶ again, per browser session. A `no-cors`
  fetch probe can't confirm the cert case — fetch doesn't see per-origin cert
  exceptions.
- DW is deliberately **not** in the list: HLS-only (`dwamdstream102.akamaized.net`,
  avc1+mp4a master playlist) — a plain `<audio>` can't play HLS without hls.js.
- **News mode**: `📰` arms a scheduler that fires at `HH:59:50` (model
  pre-warmed via `preload()`), plays the selected station, waits for the
  first `🗣` verdict (news started — jingles can't end the session), then
  polls `debug().nonSpeechStreak >= 5` every 2 s and stops when the speech
  ends. No `🗣` within `NEWS_NO_SPEECH_MS` (2 min) of the fire stops the
  session — nothing to follow; once speech latches, the cap stretches to
  `NEWS_MAX_MS` (40 min). Non-speech can't end a CORS-station session
  before `NEWS_JINGLE_GRACE_MS` (90 s) after the fire, so a big intro
  jingle plays out in full — speech from the programme before the hour
  would otherwise arm the stop counter and the jingle would kill the
  session mid-intro. `cors: false` stations (no detector) get a fixed grace
  window to `HH:05`. Re-arms after every session; state is session-local.
  Set `window.__newsTargetMs` (before arming) to force the next fire
  time — a one-shot headless selftest hook (consumed on read, so the
  re-arm after a session goes back to the normal hour).

## Headless testing

```sh
google-chrome --headless=new --no-sandbox --disable-gpu \
  --autoplay-policy=no-user-gesture-required --enable-logging=stderr \
  --window-size=1200,800 http://localhost:3000/
```

Synthetic clicks lack user activation → the autoplay flag is required.
`ffmpeg` on this box is a stub; to inspect stream audio, decode with
`AudioContext.decodeAudioData` in a headless page instead.

## Deploy

Push to `main`; Pages serves the repo root, live in ~45–60 s
(https://angelpopov.github.io/clock/). CDN can serve stale briefly.