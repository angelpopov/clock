# Clock — analog time + temperature

A tiny **static** web page — `index.html`, `style.css`, `app.js`, no build step,
no backend:

- **Analog clock** (browser local time, smooth second hand) with a digital readout
- **Current temperature** above the center of the face
- **Weather dial** — an icon and the temperature for each of the next 12 hours,
  placed right next to the corresponding hour on the clock face
- **Moon at night** — clear / partly-cloudy hours after sunset (real
  sunrise/sunset from Open-Meteo, not a fixed hour guess) show 🌙
- **Internet radio** — click a station label below the time to stream it
  (editable list: Хоризонт, Епархийски глас, Дарик); click again to stop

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
| `cacheTtlMs` | `600000` (10 min)          | How long cached weather is reused    |
| `stations`   | Хоризонт, Еп. глас, Дарик  | Editable internet-radio list (`label` + stream `url`) |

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
- Dial entries are built from Open-Meteo's local hourly timeline starting at
  the top of the current hour — no client-timezone math involved.
- SVG paint order puts the weather dial above the hands.
- Radio streams play through a hidden `<audio>` element; clicking a station is
  the user gesture that satisfies the browser's autoplay policy. All streams
  must be **https** (the page is served over https). If a station has an
  expired/bad TLS certificate the browser blocks it — open its stream URL once
  in a tab, accept the certificate, then reload (applies today to
  Епархийски глас on some networks).