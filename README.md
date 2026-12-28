# Clock — analog time + temperature

A tiny **static** web page — `index.html`, `style.css`, `app.js`,
`classifier.js`, no build step, no backend:

- **Analog clock** (browser local time, smooth second hand) with a digital readout
- **Current temperature** above the current hour's weather icon on the dial
- **Weather dial** — an icon and the temperature for each of the next 12 hours,
  placed right next to the corresponding hour on the clock face
- **Moon at night** — clear / partly-cloudy hours after sunset (real
  sunrise/sunset from Open-Meteo, not a fixed hour guess) show 🌙
- **Internet radio** — a station list with on / off / news mode buttons to
  the right of the clock face (editable list: Хоризонт, Зорана, Дарик,
  Епархийски глас, bTV, Nova News, BBC, Радио 1, Радио Фокус);
  always exactly one station selected
- **Speech/music detection** — while a CORS-friendly station plays, YAMNet
  listens and a badge appears next to the ▶: `▶ Дарик · 🗣` or `· 🎵`
- **News mode** — 📰 plays the selected station from 10 s before every hour
  and follows the speech, stopping when the news ends; no speech within
  2 min of the hour stops the session, and once speech starts it may run up
  to 40 min (a big intro jingle gets 90 s after the fire before non-speech
  counts against it)

Weather comes from [Open-Meteo](https://open-meteo.com) — free, no API key.
The browser asks the **Geolocation API** for its position (falling back to
Sofia) and calls Open-Meteo directly, caching the response in `localStorage`
for 10 minutes.

## Run

Any static file server works:

```sh
python3 -m http.server 3000
# or: npm start
```

Open <http://localhost:3000>. To deploy: drop the files on GitHub Pages,
Cloudflare Pages, Netlify, S3, nginx — anything. This repo is set up for
GitHub Pages (root of `main`): <https://angelpopov.github.io/clock/>.

## Geolocation

The browser prompts for location permission on first load. If it is denied
(or times out after 10 s), the clock falls back to the coordinates in
`CONFIG` (Sofia).

Geolocation requires a **secure context**:

- `https://…` — any normal host
- `http://localhost` — always allowed
- LAN IP — Chrome auto-trusts `.local` / `.localhost` names; for a raw IP
  (e.g. `http://192.168.1.50:3000`) Chrome Android needs the host added under
  *Settings → Site settings → Location*. Firefox and desktop behave the same
  way for non-secure origins.

The weather response is cached per location in `localStorage`
(key `clock-weather:<lat>,<lon>`), so reloads are instant and Open-Meteo is
queried at most once per 10 minutes per device — far under the free tier's
10,000 calls/day limit (~144/day for a page left open 24/7).

## Configuration

Edit the `CONFIG` object at the top of `app.js`:

| Field        | Default                    | Description                          |
| ------------ | -------------------------- | ------------------------------------ |
| `lat`/`lon`  | `42.6977` / `23.3219`      | Fallback location (Sofia)            |
| `tempUnit`   | `"celsius"`                | `"celsius"` or `"fahrenheit"`        |
| `cacheTtlMs` | `600000` (10 min)          | How long cached weather is reused — and the refresh cadence of an open tab |
| `stations`   | 7 stations, see `app.js`  | Editable internet-radio list (`label`, stream `url`, `cors` flag — see below) |

## Weather data

`GET https://api.open-meteo.com/v1/forecast` with:

```
current=temperature_2m,weather_code
hourly=temperature_2m,weather_code
daily=sunrise,sunset
forecast_hours=24
temperature_unit=<config>
timezone=auto
```

`transformResponse()` in `app.js` reshapes it into the face model:

```json
{
  "location": { "lat": 42.6977, "lon": 23.3219 },
  "unit": "°C",
  "current": { "time": "2026-12-27T13:45", "temperature": 4.7, "weatherCode": 3 },
  "dial": [
    { "label": "14:00", "temperature": 4.8, "weatherCode": 3, "night": false },
    "... 12 entries, one per hour position on the analog face ..."
  ]
}
```

## Notes

- The clock shows the **browser's** local time; forecast hour labels are in the
  weather location's timezone (Open-Meteo `timezone=auto`), and night/day is
  computed from the location's real sunrise/sunset.
- An open tab re-fetches Open-Meteo every `cacheTtlMs`, bypassing the cache,
  so the face picks up new model runs while it's on screen. Background tabs
  throttle timers — the tick is only delayed, never lost.
- Dial entries are built from Open-Meteo's local hourly timeline starting at
  the top of the current hour — no client-timezone math involved.
- SVG paint order puts the weather dial above the hands.
- Radio streams play through a hidden `<audio>` element; clicking a station is
  the user gesture that satisfies the browser's autoplay policy. All streams
  must be **https** (the page is served over https). If a station has an
  expired/bad TLS certificate the browser blocks it — a link appears under the
  mode row: open it, accept the certificate, press ▶ again. (Chrome only
  accepts cert exceptions through the page interstitial; the automatic
  `window.open` from the rejection handler gets popup-blocked.) Епархийски
  глас goes through the jump.bg proxy for exactly this reason — the origin
  (`radio.mitropolia-sofia.org:7610`) has an expired cert.

## Speech/music badge

`classifier.js` runs [YAMNet](https://github.com/tensorflow/models/blob/master/research/audioset/yamnet.md)
(521 AudioSet classes) via [MediaPipe Tasks Audio](https://www.npmjs.com/package/@mediapipe/tasks-audio)
in the browser:

1. The stream of a `cors: true` station plays through `#radio-scope`
   (`crossorigin="anonymous"`), which is tapped by Web Audio
   (`MediaElementSource → ScriptProcessor → Analyser → destination`). A
   `ScriptProcessorNode` doesn't forward audio on its own, so its callback
   copies input→output every quantum (keeping the stream audible) while
   tapping the PCM into a 10 s ring buffer.
2. Every 2.5 s the last ~3.8 s are classified; the speech-family vs
   music-family class scores are compared with hysteresis
   (speech share ≥ 0.6 → 🗣, ≤ 0.4 → 🎵, in between keep the previous verdict).
3. The badge renders next to the active station: `· …` while the model loads,
   then `· 🗣` / `· 🎵`.

Each classified window also feeds `debug().nonSpeechStreak` — consecutive
windows that are silence (input rms below a small floor) or not
speech-dominant. News mode waits for the first 🗣, then uses the streak to
decide when the news has ended.

The library (~23 MB wasm) and model (~4 MB) load lazily from CDN on the first
CORS-station play and are browser-cached afterwards.

While a stream is **connecting or stalled** the active button shows `· …`
(the element's `playing` / `waiting` events drive it) — useful because some
streams are slow to start: Зорана's takes ~5–10 s before any audio arrives,
and the dots reappear if playback stalls mid-stream.

**Why the `cors` flag:** a cross-origin media element without
`Access-Control-Allow-Origin` headers is *tainted* — routed through Web Audio
it outputs silence. Stations without CORS headers (Зорана, Епархийски глас,
bTV) must play through the plain `#radio-audio` element instead, so they get no
badge. Check a stream with:

```sh
curl -sI -H "Origin: https://example.com" "<stream url>" | grep -i access-control
```

and set `cors: true` in `CONFIG.stations` when the header comes back.

## Radio modes

Three buttons under the station list:

- **▶ on** — plays the selected station. Exactly one station is always
  selected (subtle highlight); clicking another station selects it, and when
  one is playing the stream switches to the new selection.
- **■ off** — stops everything and cancels any scheduled news.
- **📰 news** — arms the hourly session: plays at `HH:59:50` and waits for
  the first 🗣 (the news starting — an intro jingle can't end anything); a
  big intro jingle gets up to 90 s after the fire (80 s past the top)
  before non-speech counts against the session, and if no speech shows up
  within 2 min the session stops (no news to follow). Once speech starts,
  the session cap stretches to 40 minutes and it stops after 5 consecutive
  non-speech windows (silence counts as non-speech). Stations without CORS
  have no detector, so they play a fixed grace window to `HH:05` instead.
  Sessions re-arm for the next hour; the model is pre-warmed when news is
  armed, so the hour fires with no load stall.

Mode/selection state is session-local — a reload resets to mode off and the
first station selected.