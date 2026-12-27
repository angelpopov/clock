"use strict";

/**
 * Analog clock + temperature server.
 *
 * Serves a small page with:
 *   - an analog clock (browser local time)
 *   - current temperature and a 3-hour forecast (Open-Meteo, no API key)
 *
 * Configuration (environment variables):
 *   PORT       port to listen on            (default 3000)
 *   LAT / LON  weather location             (default 42.6977 / 23.3219 = Sofia)
 *   TEMP_UNIT  "celsius" | "fahrenheit"     (default celsius)
 */

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

// ---------- configuration ----------

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const PORT = num(process.env.PORT, 3000);
const LAT = num(process.env.LAT ?? process.env.CLOCK_LAT, 42.6977);
const LON = num(process.env.LON ?? process.env.CLOCK_LON, 23.3219);
const TEMP_UNIT = (process.env.TEMP_UNIT || "celsius").toLowerCase().startsWith("f")
  ? "fahrenheit"
  : "celsius";

const CACHE_TTL_MS = 10 * 60 * 1000; // refresh weather at most every 10 min
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// ---------- weather (Open-Meteo) ----------

let cache = null; // { data, expiresAt }
let refreshing = false;

function buildForecastUrl() {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", LAT);
  url.searchParams.set("longitude", LON);
  url.searchParams.set("current", "temperature_2m,weather_code");
  url.searchParams.set("hourly", "temperature_2m,weather_code");
  url.searchParams.set("daily", "sunrise,sunset");
  url.searchParams.set("forecast_hours", "24");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("temperature_unit", TEMP_UNIT);
  return url;
}

/** Reshape the Open-Meteo response into what the page needs. */
function transformResponse(raw) {
  const times = raw.hourly?.time ?? [];
  const temps = raw.hourly?.temperature_2m ?? [];
  const codes = raw.hourly?.weather_code ?? [];

  // Start at the current hour so the forecast covers the hours ahead.
  const currentHourKey = (raw.current?.time ?? "").slice(0, 13) + ":00";
  let start = times.findIndex((t) => t >= currentHourKey);
  if (start === -1) start = 0;

  const dayTimes = raw.daily?.time ?? [];
  const sunrises = raw.daily?.sunrise ?? [];
  const sunsets = raw.daily?.sunset ?? [];

  const toEntry = (i) => {
    const t = times[i]; // "2026-12-27T09:00" (local, same shape as sunrise/sunset)
    const day = dayTimes.indexOf(t.slice(0, 10));
    return {
      label: t.slice(11, 16), // "08:00"
      temperature: temps[i],
      weatherCode: codes[i],
      night: day !== -1 && (t < sunrises[day] || t >= sunsets[day]),
    };
  };

  const entries = (count) => {
    const out = [];
    for (let i = start; i < start + count && i < times.length; i++) out.push(toEntry(i));
    return out;
  };

  return {
    location: {
      latitude: raw.latitude,
      longitude: raw.longitude,
      timezone: raw.timezone,
    },
    unit: raw.current_units?.temperature_2m || (TEMP_UNIT === "fahrenheit" ? "°F" : "°C"),
    current: {
      time: raw.current?.time,
      temperature: raw.current?.temperature_2m,
      weatherCode: raw.current?.weather_code,
    },
    forecast: entries(3), // cards under the current temperature
    dial: entries(12),    // one label per hour position on the analog face
    fetchedAt: new Date().toISOString(),
  };
}

async function refreshWeather() {
  const res = await fetch(buildForecastUrl(), {
    headers: { "user-agent": "clock-server/1.0" },
  });
  if (!res.ok) {
    throw new Error(`Open-Meteo responded with HTTP ${res.status}`);
  }
  const data = transformResponse(await res.json());
  cache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
  return data;
}

/**
 * Cached weather with stale-while-revalidate:
 * fresh cache -> serve it; expired -> serve stale and refresh in background;
 * cold + expired -> fetch synchronously.
 */
async function getWeather() {
  if (cache) {
    if (Date.now() < cache.expiresAt) return cache.data;
    if (!refreshing) {
      refreshing = true;
      refreshWeather()
        .catch(() => {})
        .finally(() => {
          refreshing = false;
        });
    }
    return cache.data;
  }
  return refreshWeather();
}

// ---------- http ----------

function sendJSON(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

async function handleWeather(req, res) {
  try {
    sendJSON(res, 200, await getWeather());
  } catch (err) {
    sendJSON(res, 502, { error: err.message || "weather fetch failed" });
  }
}

async function handleStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJSON(res, 405, { error: "method not allowed" });
  }

  let rel;
  try {
    rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    return sendJSON(res, 400, { error: "bad request" });
  }

  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJSON(res, 403, { error: "forbidden" });
  }

  let body;
  try {
    body = await fs.readFile(filePath);
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "EISDIR" || err.code === "ENOTDIR") {
      return sendJSON(res, 404, { error: "not found" });
    }
    return sendJSON(res, 500, { error: "read failed" });
  }

  res.writeHead(200, {
    "content-type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream",
    "content-length": body.length,
    "cache-control": "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, `http://${req.headers.host || "localhost"}`).pathname;
  } catch {
    pathname = "/";
  }

  if (pathname === "/api/weather") {
    handleWeather(req, res);
  } else {
    handleStatic(req, res, pathname).catch((err) => {
      if (!res.headersSent) sendJSON(res, 500, { error: err.message || "internal error" });
    });
  }
});

server.listen(PORT, () => {
  console.log(`Clock server listening on http://localhost:${PORT}`);
  console.log(`Weather location: ${LAT}, ${LON} (Sofia by default, override with LAT/LON)`);
  console.log(`Temperature unit: ${TEMP_UNIT}`);
});
