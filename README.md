# Clock — analog time + temperature

A tiny, zero-dependency web page served by Node.js:

- **Analog clock** (browser local time, smooth second hand) with a digital readout
- **Weather dial** — an icon and the temperature for each of the next 12 hours,
  placed right next to the corresponding hour on the clock face

Weather comes from [Open-Meteo](https://open-meteo.com) — free, no API key.

## Requirements

Node.js **18+** (uses the built-in `fetch`). No `npm install` needed.

## Run

```sh
node server.js
# or: npm start
```

Open <http://localhost:3000>.

## Configuration (environment variables)

| Variable    | Default          | Description                          |
| ----------- | ---------------- | ------------------------------------ |
| `PORT`      | `3000`           | Port to listen on                    |
| `LAT`       | `42.6977`        | Latitude (Sofia by default)          |
| `LON`       | `23.3219`        | Longitude (Sofia by default)         |
| `TEMP_UNIT` | `celsius`        | `celsius` or `fahrenheit`            |

Example:

```sh
PORT=8080 LAT=43.2141 LON=27.9147 TEMP_UNIT=celsius node server.js   # Varna
```

`CLOCK_LAT` / `CLOCK_LON` are accepted as aliases for `LAT` / `LON`.

## API

`GET /api/weather` returns the transformed forecast:

```json
{
  "location": { "latitude": 42.6977, "longitude": 23.3219, "timezone": "Europe/Sofia" },
  "unit": "°C",
  "current": { "time": "2026-12-27T09:15", "temperature": 3.2, "weatherCode": 1 },
  "forecast": [
    { "label": "09:00", "temperature": 3.5, "weatherCode": 3 },
    { "label": "10:00", "temperature": 5.1, "weatherCode": 2 },
    { "label": "11:00", "temperature": 6.4, "weatherCode": 1 }
  ],
  "dial": [
    { "label": "09:00", "temperature": 3.5, "weatherCode": 3, "night": false },
    "... 12 entries, one per hour position on the analog face ..."
  ],
  "fetchedAt": "2026-12-27T07:16:00.000Z"
}
```

The server caches Open-Meteo responses for 10 minutes with stale-while-revalidate
(expired entries are served immediately while a refresh runs in the background),
so the page stays fast and keeps working even if Open-Meteo has a blip.
The browser re-fetches every 5 minutes.

## Notes

- The clock shows the **browser's** local time; forecast hour labels are in the
  weather location's timezone (returned by Open-Meteo with `timezone=auto`).
- Static files live in `public/` and are served with basic path-traversal protection.
