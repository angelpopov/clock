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
  cache (`clock-weather:<lat>,<lon>`, 10-min TTL), clock rendering, radio
  play/switch/stop, badge text on station buttons.
- `classifier.js` — `window.RadioAnalyzer`: YAMNet speech/music detection via
  MediaPipe Tasks Audio (lazy CDN load). `start(el, onKind)` / `stop()` /
  `debug()`.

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