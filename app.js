"use strict";

/**
 * Analog clock with a per-hour weather dial — fully static, no backend.
 *
 *   - analog hands in browser local time + digital HH:MM below the center
 *   - current temperature above the center
 *   - weather icon + temperature for each hour around the face
 *   - clear/partly-cloudy hours show a moon at night (real sunrise/sunset)
 *   - internet radio: station buttons to the right of the face, with a
 *     YAMNet speech/music badge (🗣/🎵) on CORS-clean stations
 *
 * Data comes straight from Open-Meteo (free, no key). The browser asks the
 * Geolocation API for its position and caches the response in localStorage
 * for CACHE_TTL_MS, so repeat loads are instant and rate limits are safe.
 *
 * Geolocation needs a secure context: https, http://localhost, or a LAN
 * address trusted by the browser (Chrome auto-trusts .local; on Android,
 * Chrome menu → Settings → Site settings → Location → add your host).
 */

// ---------- configuration ----------

const CONFIG = {
  // Fallback location (Sofia) when permission is denied or unavailable
  lat: 42.6977,
  lon: 23.3219,
  // "celsius" | "fahrenheit"
  tempUnit: "celsius",
  // Refetch Open-Meteo at most every 10 minutes
  cacheTtlMs: 10 * 60 * 1000,

  // Internet radio stations streamed from the browser. Edit freely — add,
  // remove or reorder; the labels on the face follow this list (stacked on
  // the right side of the face). `cors: true` marks streams that send
  // Access-Control-Allow-Origin: those play through an analyzed element
  // (Web Audio) and get a 🗣/🎵 speech/music badge; without CORS headers
  // the graph would output silence, so such stations play plainly, no badge.
  stations: [
    {
      label: "Хоризонт",
      url: "https://play.global.audio/testb.aac?dist=RADIOPLAY",
      cors: true,
    },
    {
      label: "Зорана",
      url: "https://radio.jump.bg/proxy/radio12/stream",
      cors: false, // no ACAO headers on the stream — plays, no badge;
      // note: the stream takes ~5–10 s to deliver audio after clicking
    },
    {
      label: "Дарик",
      url: "https://a12.asurahosting.com/listen/darik_radio/radio.mp3?station=darik-radio",
      cors: true,
    },
  ],
};

const API_BASE = "https://api.open-meteo.com/v1/forecast";
const WEATHER_CODES = {
  0: ["☀️", "Clear sky"],
  1: ["🌤️", "Mainly clear"],
  2: ["⛅", "Partly cloudy"],
  3: ["☁️", "Overcast"],
  45: ["🌫️", "Fog"],
  48: ["🌫️", "Depositing rime fog"],
  51: ["🌦️", "Light drizzle"],
  53: ["🌦️", "Drizzle"],
  55: ["🌦️", "Dense drizzle"],
  56: ["🌧️", "Freezing drizzle"],
  57: ["🌧️", "Dense freezing drizzle"],
  61: ["🌧️", "Slight rain"],
  63: ["🌧️", "Rain"],
  65: ["🌧️", "Heavy rain"],
  66: ["🌧️", "Freezing rain"],
  67: ["🌧️", "Heavy freezing rain"],
  71: ["🌨️", "Slight snow"],
  73: ["🌨️", "Snow"],
  75: ["❄️", "Heavy snow"],
  77: ["❄️", "Snow grains"],
  80: ["🌦️", "Slight showers"],
  81: ["🌧️", "Showers"],
  82: ["⛈️", "Violent showers"],
  85: ["🌨️", "Snow showers"],
  86: ["🌨️", "Heavy snow showers"],
  95: ["⛈️", "Thunderstorm"],
  96: ["⛈️", "Thunderstorm with hail"],
  99: ["⛈️", "Thunderstorm with heavy hail"],
};

function describeCode(code) {
  return WEATHER_CODES[code] ?? ["❔", `Code ${code}`];
}

// Sun-based icons (clear 0, mainly clear 1, partly cloudy 2) show a moon
// after sunset / before sunrise.
function dialIcon(entry) {
  const sunCodes =
    entry.weatherCode === 0 || entry.weatherCode === 1 || entry.weatherCode === 2;
  return entry.night && sunCodes ? "🌙" : describeCode(entry.weatherCode)[0];
}

function fmtTemp(value) {
  return typeof value === "number" ? value.toFixed(1) : "–";
}

// ---------- weather ----------

const $ = (id) => document.getElementById(id);

function cacheKey(lat, lon) {
  return `clock-weather:${lat.toFixed(3)},${lon.toFixed(3)}`;
}

function buildForecastUrl(lat, lon) {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: "temperature_2m,weather_code",
    hourly: "temperature_2m,weather_code",
    daily: "sunrise,sunset",
    forecast_hours: 24,
    temperature_unit: CONFIG.tempUnit,
    timezone: "auto",
  });
  return `${API_BASE}?${params}`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

/** Open-Meteo local ISO timestamp -> "HH:MM" for a 24h clock. */
function localHour(iso) {
  return `${iso.slice(11, 13)}:00`;
}

/** "2026-12-27T01:00" + n hours -> same format (calendar-safe via UTC math). */
function addHours(iso, n) {
  const base = Date.UTC(
    +iso.slice(0, 4),
    +iso.slice(5, 7) - 1,
    +iso.slice(8, 10),
    +iso.slice(11, 13)
  );
  const d = new Date(base + n * 3_600_000);
  return (
    `${pad2(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}:00`
  );
}

/**
 * Reshape the Open-Meteo response into what the face needs:
 *   { location, unit, current, dial: [{label, temperature, weatherCode, night} x12] }
 */
function transformResponse(raw, lat, lon) {
  const h = raw.hourly ?? {};
  const d = raw.daily ?? {};
  const times = h.time ?? [];
  const codes = h.weather_code ?? [];
  const temps = h.temperature_2m ?? [];

  const sunrise = d.sunrise?.[0] ?? null; // "2026-12-27T07:42"
  const sunset = d.sunset?.[0] ?? null;

  // next 12 hours of Open-Meteo's local timeline (timezone=auto), starting
  // from the top of the current hour; night flag from real sunrise/sunset
  const dial = [];
  const first = times[0];
  if (first) {
    const startHour = first.slice(0, 13);
    for (let i = 0; i < 12; i++) {
      const iso = addHours(startHour, i);
      const idx = times.indexOf(iso);
      if (idx === -1) continue;
      dial.push({
        label: localHour(iso),
        temperature: temps[idx],
        weatherCode: codes[idx],
        night: Boolean(
          sunrise && sunset && (iso >= sunset || iso < sunrise)
        ),
      });
    }
  }

  return {
    location: { lat, lon },
    unit: CONFIG.tempUnit === "fahrenheit" ? "°F" : "°C",
    current: {
      time: raw.current?.time ?? null,
      temperature: raw.current?.temperature_2m ?? null,
      weatherCode: raw.current?.weather_code ?? null,
    },
    dial,
  };
}

async function fetchWeather(lat, lon) {
  const res = await fetch(buildForecastUrl(lat, lon));
  if (!res.ok) throw new Error(`Open-Meteo responded with HTTP ${res.status}`);
  return transformResponse(await res.json(), lat, lon);
}

/** Cached fetch — localStorage TTL per location, skip while fresh. */
async function loadWeather(lat, lon) {
  const key = cacheKey(lat, lon);
  try {
    const cached = JSON.parse(localStorage.getItem(key) || "null");
    if (cached && Date.now() - cached.cachedAt < CONFIG.cacheTtlMs) {
      applyWeather(cached.data);
      return;
    }
  } catch {
    /* private mode / corrupted entry — fall through to a fresh fetch */
  }

  const data = await fetchWeather(lat, lon);
  try {
    localStorage.setItem(key, JSON.stringify({ cachedAt: Date.now(), data }));
  } catch {
    /* storage full — data still applied */
  }
  applyWeather(data);
}

function applyWeather(data) {
  const unit = data.unit || "°C";
  $("clock-temp").textContent = `${fmtTemp(data.current?.temperature)}${unit}`;
  renderDial(data.dial || []);
}

// ---------- geolocation ----------

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("geolocation not supported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      (err) => reject(err),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 15 * 60 * 1000 }
    );
  });
}

async function initWeather() {
  let loc;
  try {
    loc = await getPosition();
  } catch {
    loc = { lat: CONFIG.lat, lon: CONFIG.lon }; // denied / timeout -> Sofia
  }
  try {
    await loadWeather(loc.lat, loc.lon);
  } catch (err) {
    console.warn("weather fetch failed:", err.message);
  }
}

// ---------- radio ----------

/**
 * Build the station buttons from CONFIG.stations and wire playback: click
 * one to stream it (the click satisfies the browser's autoplay policy),
 * click the active one again to stop. The active station is marked with ▶.
 *
 * CORS-clean stations play through #radio-scope, which Web Audio taps for
 * the YAMNet speech/music detector (classifier.js); its badge appears next
 * to the ▶ — "· …" while the model loads, then 🗣 or 🎵. Stations with
 * `cors: false` play through the plain #radio-audio element, no badge.
 * While a stream is connecting or stalled (Зорана can take 5–10 s before
 * its audio starts) the active button also shows "· …".
 */
function initRadio() {
  const plain = $("radio-audio");
  const scope = $("radio-scope");
  const panel = $("stations");
  if (!plain || !scope || !panel || CONFIG.stations.length === 0) return;

  let current = -1;
  let kind = null; // badge: null = pending, "" = model failed, else "🗣"/"🎵"
  let buffering = false; // stream connecting or stalled (Зорана can take
  // 5–10 s before its audio actually starts)

  const buttons = CONFIG.stations.map((st, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "station";
    b.setAttribute("aria-label", `Stream ${st.label}`);
    b.addEventListener("click", () => play(i));
    panel.appendChild(b);
    return b;
  });

  function labelText(i) {
    const st = CONFIG.stations[i];
    if (i !== current) return st.label;
    if (buffering) return `▶ ${st.label} · …`; // connecting / stalled
    let text = `▶ ${st.label}`;
    if (st.cors) text += kind === null ? " · …" : kind ? ` · ${kind}` : "";
    return text;
  }

  function render() {
    buttons.forEach((b, i) => {
      b.classList.toggle("active", i === current);
      b.textContent = labelText(i);
    });
  }

  /** Pause an element and release its connection/buffer. */
  function halt(el) {
    el.pause();
    el.removeAttribute("src");
    el.load();
  }

  function stop() {
    current = -1;
    kind = null;
    buffering = false;
    window.RadioAnalyzer?.stop();
    halt(plain);
    halt(scope);
    render();
  }

  function play(i) {
    if (i === current) {
      stop();
      return;
    }
    current = i;
    kind = null;
    buffering = true;
    render();
    const st = CONFIG.stations[i];
    if (st.cors && window.RadioAnalyzer) {
      halt(plain);
      scope.src = st.url;
      scope.play().catch(() => {
        if (current === i) stop(); // e.g. expired TLS cert, CORS, codec
      });
      window.RadioAnalyzer.start(scope, (k) => {
        kind = k;
        render();
      });
    } else {
      halt(scope);
      plain.src = st.url;
      plain.play().catch(() => {
        if (current === i) stop();
      });
      window.RadioAnalyzer?.stop();
    }
  }

  /** The element the current station is (or should be) playing through. */
  const activeEl = () =>
    current !== -1 && CONFIG.stations[current].cors && window.RadioAnalyzer
      ? scope
      : plain;

  for (const el of [plain, scope]) {
    el.addEventListener("error", () => {
      if (current !== -1) stop();
    });
    // "playing" once (and after every stall) clears the buffering dots;
    // "waiting" (re)shows them if the stream stalls mid-playback
    el.addEventListener("playing", () => {
      if (current !== -1 && el === activeEl()) {
        buffering = false;
        render();
      }
    });
    el.addEventListener("waiting", () => {
      if (current !== -1 && el === activeEl()) {
        buffering = true;
        render();
      }
    });
  }

  render();
}

// ---------- clock ----------

const SVG_NS = "http://www.w3.org/2000/svg";
const C = 100; // center of the 200x200 viewBox
const DIAL_ICON_R = 88; // icon ring, near the rim
const DIAL_TEMP_R = 73; // temperature ring, just inside the icons

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }
  return node;
}

function makeHand(length, width, className, tail = 0) {
  const hand = svgEl("line", {
    x1: C,
    y1: C + tail,
    x2: C,
    y2: C - length,
    class: className,
    "stroke-width": width,
  });
  return hand;
}

function buildClock() {
  const svg = svgEl("svg", {
    viewBox: "0 0 200 200",
    class: "analog-clock",
    role: "img",
    "aria-label": "Analog clock with weather dial",
  });

  // face + decorative ring (face fills the whole viewBox, edge-to-edge)
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 99, class: "clock-face" }));
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 94, class: "clock-inner-ring" }));

  // markers: every 5th is a major bar, the other 48 are dots — inner ring,
  // leaving the outer band to the weather dial
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const angle = (i * 6 * Math.PI) / 180;
    if (major) {
      svg.appendChild(
        svgEl("line", {
          x1: (C + 56 * Math.sin(angle)).toFixed(2),
          y1: (C - 56 * Math.cos(angle)).toFixed(2),
          x2: (C + 65 * Math.sin(angle)).toFixed(2),
          y2: (C - 65 * Math.cos(angle)).toFixed(2),
          class: "tick tick-major",
        })
      );
    } else {
      svg.appendChild(
        svgEl("circle", {
          cx: (C + 60.5 * Math.sin(angle)).toFixed(2),
          cy: (C - 60.5 * Math.cos(angle)).toFixed(2),
          r: 1.7,
          class: "tick-dot",
        })
      );
    }
  }

  // current temperature, just above the center (updated by renderWeather)
  svg.appendChild(
    svgEl("text", {
      id: "clock-temp",
      x: C,
      y: 80,
      class: "clock-temp",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    })
  );

  // digital time window on the face (updated by renderDigital)
  svg.appendChild(
    svgEl("text", {
      id: "clock-time",
      x: C,
      y: 120,
      class: "clock-time",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    })
  );

  // hands
  const hourHand = makeHand(46, 3, "hand hand-hour");
  const minuteHand = makeHand(66, 2, "hand hand-minute");
  const secondHand = makeHand(74, 0.8, "hand hand-second", 18);

  svg.append(hourHand, minuteHand, secondHand);

  // center cap
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 4.5, class: "clock-cap" }));

  // per-hour weather dial — appended last so labels sit on top of the hands
  const dialGroup = svgEl("g", { class: "dial" });
  svg.appendChild(dialGroup);

  $("clock").appendChild(svg);

  // ---------- animation ----------

  function renderDigital(now) {
    $("clock-time").textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  }

  function tick() {
    const now = new Date();
    const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
    const minutes = now.getMinutes() + seconds / 60;
    const hours = (now.getHours() % 12) + minutes / 60;

    hourHand.setAttribute("transform", `rotate(${hours * 30} ${C} ${C})`);
    minuteHand.setAttribute("transform", `rotate(${minutes * 6} ${C} ${C})`);
    secondHand.setAttribute("transform", `rotate(${seconds * 6} ${C} ${C})`);

    renderDigital(now);
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

function renderDial(entries) {
  const g = document.querySelector(".dial");
  if (!g) return;
  g.textContent = "";

  const currentHour = new Date().getHours();

  for (const e of entries) {
    const hour = parseInt(e.label, 10) % 12; // "09:00" -> 9
    if (!Number.isFinite(hour)) continue;
    const angle = (hour * 30 * Math.PI) / 180;
    const icon = dialIcon(e);

    const iconText = svgEl("text", {
      x: (C + DIAL_ICON_R * Math.sin(angle)).toFixed(2),
      y: (C - DIAL_ICON_R * Math.cos(angle)).toFixed(2),
      class: "dial-icon",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    iconText.textContent = icon;

    const tempText = svgEl("text", {
      x: (C + DIAL_TEMP_R * Math.sin(angle)).toFixed(2),
      y: (C - DIAL_TEMP_R * Math.cos(angle)).toFixed(2),
      class: hour === currentHour ? "dial-temp dial-current" : "dial-temp",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    tempText.textContent = `${fmtTemp(e.temperature)}°`;

    g.append(iconText, tempText);
  }
}

// ---------- boot ----------

buildClock();
initRadio();
initWeather();