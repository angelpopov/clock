"use strict";

/**
 * Analog clock with a per-hour weather dial — fully static, no backend.
 *
 *   - analog hands in browser local time + digital HH:MM below the center
 *   - current temperature above the center
 *   - weather icon + temperature for each hour around the face
 *   - clear/partly-cloudy hours show a moon at night (real sunrise/sunset)
 *   - internet radio: station list + an on/off/news mode row to the right
 *     of the face; YAMNet speech/music badge (🗣/🎵) on CORS-clean stations,
 *     news mode fires at every hour and follows the speech
 *
 * Data comes straight from Open-Meteo (free, no key). The browser asks the
 * Geolocation API for its position and caches the response in localStorage
 * for CONFIG.cacheTtlMs, so repeat loads are instant and rate limits are
 * safe; an open tab refreshes on the same cadence, so the face stays live.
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
  // Refetch Open-Meteo at most every 10 minutes; an open tab also refreshes
  // on this cadence (see initWeather)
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
    {
      label: "Епархийски глас",
      url: "https://radio.jump.bg:2199/proxy/sofiamitropoly/live",
      cors: false, // 320 kbps MP3, no ACAO headers. Served by the jump.bg
      // proxy with a valid cert — the origin (radio.mitropolia-sofia.org:7610)
      // has an expired one, so the proxy is the reliable URL
    },
    {
      label: "bTV",
      url: "https://cdn.btv.bg/radio/btv-radio.mp3",
      cors: false, // 128 kbps MP3, no ACAO headers
    },
    {
      label: "Nova News",
      url: "https://playerservices.streamtheworld.com/api/livestream-redirect/RADIO_NOVANEWSAAC_H.aac",
      cors: true, // 302s to 29083.live.streamtheworld.com (https); ACAO echoes
      // the page origin; AAC 128 kbps
    },
    {
      label: "BBC",
      url: "https://stream.live.vc.bbcmedia.co.uk/bbc_world_service",
      cors: true, // World Service, 56 kbps MP3, ACAO: *
    },
    {
      label: "Радио 1",
      url: "https://playerservices.streamtheworld.com/api/livestream-redirect/RADIO_1AAC_H.aac?dist=WEBSITEBG",
      cors: true, // 302s to 20043.live.streamtheworld.com (https); ACAO echoes
      // the page origin; AAC 128 kbps
    },
    {
      label: "Радио Фокус",
      url: "https://focusradio.dataserv.cc/1",
      cors: true, // 320 kbps MP3, ACAO: * (Cloudflare in front of the
      // shoutcast origin; the site's own play button uses a plain-http IP
      // mirror, http://213.91.195.242:2524/stream, which mixed-content blocks)
    },
    // DW (Deutsche Welle): public, but HLS-only — dwamdstream102.akamaized.net
    // serves an avc1+mp4a master playlist, and a plain <audio> element can't
    // play HLS in Chrome without hls.js/MSE. Re-add if a direct AAC/MP3
    // stream ever appears.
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

/** Cached fetch — localStorage TTL per location, skip while fresh.
 *  `force` skips the cache read; the live refresh timer uses it so every
 *  tick is a real request. */
async function loadWeather(lat, lon, force = false) {
  const key = cacheKey(lat, lon);
  if (!force) {
    try {
      const cached = JSON.parse(localStorage.getItem(key) || "null");
      if (cached && Date.now() - cached.cachedAt < CONFIG.cacheTtlMs) {
        applyWeather(cached.data);
        return;
      }
    } catch {
      /* private mode / corrupted entry — fall through to a fresh fetch */
    }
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
  // Live-ish: re-fetch on the cache TTL cadence, bypassing the cache so an
  // open tab picks up new model runs. Background tabs throttle timers, which
  // only delays the tick — the next one lands on schedule anyway.
  setInterval(() => {
    loadWeather(loc.lat, loc.lon, true).catch((err) => {
      console.warn("weather refresh failed:", err.message);
    });
  }, CONFIG.cacheTtlMs);
}

// ---------- radio ----------

const NEWS_NO_SPEECH_MS = 2 * 60_000; // waiting for the first 🗣: no news, stop
const NEWS_MAX_MS = 40 * 60_000; // cap once speech has started (CORS stations)
const NEWS_GRACE_MS = 5 * 60_000; // fixed window for stations w/o detection
// Non-speech windows after the first 🗣 before the session stops. Boundary
// windows tolerate ~40% speech, so a 6 s jingle can still produce 3
// consecutive non-speech windows; 5 rides out mid-news stings up to ~9 s,
// at the cost of ~5 s extra stop delay after real speech ends.
const NEWS_NONSPEECH_STOPS = 5;
// The hourly intro jingle is much longer than a mid-news sting, and speech
// from the programme before the hour can already arm the stop counter.
// Non-speech can't end a news session until this long after the HH:59:50
// fire (80 s past the hour top), so a big intro jingle plays out in full
// before the 5-window stop starts applying.
const NEWS_JINGLE_GRACE_MS = 90_000;

/**
 * Build the station buttons from CONFIG.stations and wire the mode row:
 *
 *   selected  — always exactly one station highlighted (default: first).
 *               Clicking a station selects it; when one is playing, the
 *               stream switches to the new selection, mode unchanged.
 *   mode      — "off" | "on" | "news", set by the three buttons below the
 *               list: ▶ plays the selected station, ■ stops everything,
 *               📰 arms the news scheduler.
 *
 * News mode plays at HH:59:50 (model pre-warmed on arm). CORS-clean
 * stations wait for the first 🗣 — the verdict is the news starting, so an
 * intro jingle or a silent lead-in can't end the session — and for the
 * first NEWS_JINGLE_GRACE_MS after firing non-speech can't stop the session
 * either, so a big intro jingle plays out in full. No speech within
 * NEWS_NO_SPEECH_MS (2 min) ends the session: there is no news to follow.
 * Once speech starts, the session cap stretches to NEWS_MAX_MS (40 min) and
 * the session stops after 5 consecutive non-speech windows (silence
 * included, the analyzer's nonSpeechStreak). Stations without CORS have no
 * detector, so they get a fixed grace window to HH:05 instead. After each
 * session the scheduler re-arms for the next hour. State is session-local —
 * a reload resets to mode off, first station.
 *
 * The badge renders next to the ▶ — "· …" while the model loads or the
 * stream connects, then 🗣/🎵. Stations with `cors: false` play through the
 * plain #radio-audio element (no badge); CORS-clean ones go through
 * #radio-scope, tapped by Web Audio (classifier.js). Зорана's stream can
 * take 5–10 s before audio starts — the "· …" dots cover that.
 *
 * window.__newsTargetMs, when set, replaces the next fire time — a one-shot
 * hook for the headless selftest to fire news mode on demand.
 */
function initRadio() {
  const plain = $("radio-audio");
  const scope = $("radio-scope");
  const list = $("station-list");
  const modeRow = $("mode-row");
  if (!plain || !scope || !list || !modeRow || CONFIG.stations.length === 0)
    return;

  let selected = 0; // always exactly one (highlight only when not playing)
  let current = -1; // station actually playing, or -1
  let mode = "off"; // "off" | "on" | "news"
  let kind = null; // badge: null = pending, "" = model failed, else "🗣"/"🎵"
  let buffering = false; // stream connecting or stalled (Зорана can take
  // 5–10 s before its audio actually starts)

  // news scheduler state
  let newsTimer = null; // timeout until the next HH:59:50 fire
  let newsWatch = null; // interval id while a news session plays
  let newsDeadline = 0; // HH:05 grace (plain), 2-min wait, or 40-min cap
  let newsSpeaking = false; // 🗣 heard once — now follow the speech, not wait for it
  let newsJingleUntil = 0; // before this, non-speech can't end the session (big intro jingle)

  const buttons = CONFIG.stations.map((st, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "station";
    b.setAttribute("aria-label", `Stream ${st.label}`);
    b.addEventListener("click", () => select(i));
    list.appendChild(b);
    return b;
  });

  const modeButtons = [...modeRow.querySelectorAll(".mode")];
  for (const b of modeButtons) {
    b.addEventListener("click", () => setMode(b.dataset.mode));
  }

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
      b.classList.toggle("selected", i === selected);
      b.textContent = labelText(i);
    });
    for (const b of modeButtons) {
      b.classList.toggle("active", b.dataset.mode === mode);
    }
  }

  /** Pause an element and release its connection/buffer. */
  function halt(el) {
    el.pause();
    el.removeAttribute("src");
    el.load();
  }

  function stopPlayback() {
    current = -1;
    kind = null;
    buffering = false;
    window.RadioAnalyzer?.stop();
    halt(plain);
    halt(scope);
    render();
  }

  function startStation(i) {
    current = i;
    kind = null;
    buffering = true;
    certHint.hidden = true; // a new attempt supersedes an old hint
    render();
    const st = CONFIG.stations[i];
    if (st.cors && window.RadioAnalyzer) {
      halt(plain);
      scope.src = st.url;
      scope.play().catch(() => {
        if (current === i) {
          stopPlayback();
          certBypass(st, i);
        }
      });
      window.RadioAnalyzer.start(scope, (k) => {
        kind = k;
        render();
      });
    } else {
      halt(scope);
      plain.src = st.url;
      plain.play().catch(() => {
        if (current === i) {
          stopPlayback();
          certBypass(st, i);
        }
      });
      window.RadioAnalyzer?.stop();
    }
  }

  // ---------- expired-certificate bypass ----------

  const certHint = $("cert-hint");
  const certHintLink = $("cert-hint-link");
  const certAsked = new Set(); // stations already offered a bypass this session

  /** A rejected play() is usually a TLS cert problem (Епархийски глас used
   *  to be exactly that before moving to the jump.bg proxy): Chrome only
   *  accepts a cert exception through the interstitial, which a media element
   *  can't trigger — open the stream URL in a tab so the user can click
   *  through it; the exception then covers the media load too. No fetch probe
   *  to confirm: a no-cors fetch can't see the per-origin cert exception
   *  (navigation and media can), so it lies after the first click-through.
   *  window.open from this promise chain has lost user activation
   *  (headless-verified: BLOCKED), so the hint — shown on every rejection —
   *  is the reliable path: one click on its link opens the page. */
  function certBypass(st, i) {
    if (certAsked.has(i)) return;
    certAsked.add(i);
    certHintLink.href = st.url;
    certHint.hidden = false;
    window.open(st.url, "_blank"); // best effort; the hint is the fallback
  }

  /** Station click: select it, switching the stream when one is playing. */
  function select(i) {
    selected = i;
    if (current !== -1 && current !== i) startStation(i);
    render();
  }

  function setMode(m) {
    if (m === "news") {
      if (mode === "news") return; // already armed
      mode = "news";
      clearNewsTimer();
      clearNewsWatch();
      stopPlayback(); // clear the air; play at the hour
      window.RadioAnalyzer?.preload(); // warm the model while waiting
      scheduleNews();
    } else if (m === "on") {
      mode = "on";
      clearNewsTimer(); // an explicit play beats the schedule
      clearNewsWatch();
      if (current !== selected) startStation(selected);
    } else {
      mode = "off";
      clearNewsTimer();
      clearNewsWatch();
      stopPlayback();
    }
    render();
  }

  // ---------- news scheduler ----------

  function clearNewsTimer() {
    clearTimeout(newsTimer);
    newsTimer = null;
  }

  function clearNewsWatch() {
    clearInterval(newsWatch);
    newsWatch = null;
  }

  /** Next fire time: HH:59:50 — ten seconds before the next hour. */
  function nextNewsFire(now) {
    const t = new Date(now);
    t.setMinutes(59, 50, 0);
    if (t <= now) t.setHours(t.getHours() + 1);
    return t.getTime();
  }

  function scheduleNews() {
    clearNewsTimer();
    const now = Date.now();
    // __newsTargetMs overrides the next fire time (headless selftest hook,
    // one-shot — consumed here so a session re-arm goes back to the hour)
    const override = window.__newsTargetMs;
    window.__newsTargetMs = undefined;
    const fireAt = override ?? nextNewsFire(new Date(now));
    newsTimer = setTimeout(fireNews, Math.max(0, fireAt - now));
  }

  function fireNews() {
    newsTimer = null;
    const now = Date.now();
    newsSpeaking = false;
    startStation(selected);
    const st = CONFIG.stations[selected];
    if (st.cors) {
      // waiting for the first 🗣: no news to follow after 2 min — a latch in
      // newsTick stretches this deadline to the 40-min cap
      newsDeadline = now + NEWS_NO_SPEECH_MS;
      newsJingleUntil = now + NEWS_JINGLE_GRACE_MS; // big intro jingle allowed
    } else {
      // no detector on the plain path — fixed grace window to HH:05
      const top = new Date(now);
      top.setMinutes(0, 0, 0);
      top.setHours(top.getHours() + 1);
      newsDeadline = top.getTime() + NEWS_GRACE_MS;
      newsJingleUntil = 0;
    }
    newsWatch = setInterval(newsTick, 2000);
  }

  function newsTick() {
    if (current === -1) return endNewsSession(); // stream died mid-session
    const now = Date.now();
    if (now >= newsDeadline) return endNewsSession();
    const st = CONFIG.stations[selected];
    if (st.cors) {
      const dbg = window.RadioAnalyzer?.debug?.();
      if (dbg) {
        if (newsSpeaking) {
          // speech was heard — stop once it disappears; the intro jingle's
          // grace window suppresses this so a big jingle can't end the
          // session before the news has actually begun
          if (now >= newsJingleUntil && dbg.nonSpeechStreak >= NEWS_NONSPEECH_STOPS)
            endNewsSession();
        } else if (dbg.kind === "🗣") {
          newsSpeaking = true; // news started; from here the streak decides
          newsDeadline = now + NEWS_MAX_MS; // speech found — stretch cap to 40 min
        }
      }
    }
  }

  function endNewsSession() {
    clearNewsWatch();
    stopPlayback();
    scheduleNews(); // re-arm for the next hour
  }

  /** The element the current station is (or should be) playing through. */
  const activeEl = () =>
    current !== -1 && CONFIG.stations[current].cors && window.RadioAnalyzer
      ? scope
      : plain;

  for (const el of [plain, scope]) {
    el.addEventListener("error", () => {
      if (current !== -1) stopPlayback();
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
const DIAL_TEMP_DY = 7; // the temp rides this far above its hour's icon
const TICK_IN = 68; // major-bar ring, inner edge — half an hour hand out from
const TICK_OUT = 77; // the old 56, trimmed after visual review (was 79)
const TICK_DOT_R = 72.5; // minute dots, midway along the bars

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

  // markers: every 5th is a major bar, the other 48 are dots — ring between
  // the hands and the dial's temp/icon labels
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const angle = (i * 6 * Math.PI) / 180;
    if (major) {
      svg.appendChild(
        svgEl("line", {
          x1: (C + TICK_IN * Math.sin(angle)).toFixed(2),
          y1: (C - TICK_IN * Math.cos(angle)).toFixed(2),
          x2: (C + TICK_OUT * Math.sin(angle)).toFixed(2),
          y2: (C - TICK_OUT * Math.cos(angle)).toFixed(2),
          class: "tick tick-major",
        })
      );
    } else {
      svg.appendChild(
        svgEl("circle", {
          cx: (C + TICK_DOT_R * Math.sin(angle)).toFixed(2),
          cy: (C - TICK_DOT_R * Math.cos(angle)).toFixed(2),
          r: 1.7,
          class: "tick-dot",
        })
      );
    }
  }

  // current temperature above the center (renderWeather fills the text;
  // y=80 mirrors the digital time 20 units below center)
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
      x: (C + DIAL_ICON_R * Math.sin(angle)).toFixed(2),
      y: (C - DIAL_ICON_R * Math.cos(angle) - DIAL_TEMP_DY).toFixed(2),
      class: hour === currentHour % 12 ? "dial-temp dial-current" : "dial-temp",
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