"use strict";

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");

// ---------- WMO weather codes ----------

const WEATHER_CODES = {
  0: ["☀️", "Clear sky"],
  1: ["🌤️", "Mainly clear"],
  2: ["⛅", "Partly cloudy"],
  3: ["☁️", "Overcast"],
  45: ["🌫️", "Fog"],
  48: ["🌫️", "Rime fog"],
  51: ["🌦️", "Light drizzle"],
  53: ["🌦️", "Drizzle"],
  55: ["🌧️", "Dense drizzle"],
  56: ["🌧️", "Freezing drizzle"],
  57: ["🌧️", "Freezing drizzle"],
  61: ["🌧️", "Light rain"],
  63: ["🌧️", "Rain"],
  65: ["🌧️", "Heavy rain"],
  66: ["🌧️", "Freezing rain"],
  67: ["🌧️", "Freezing rain"],
  71: ["🌨️", "Light snow"],
  73: ["🌨️", "Snow"],
  75: ["❄️", "Heavy snow"],
  77: ["🌨️", "Snow grains"],
  80: ["🌦️", "Light showers"],
  81: ["🌧️", "Showers"],
  82: ["🌧️", "Heavy showers"],
  85: ["🌨️", "Snow showers"],
  86: ["🌨️", "Heavy snow showers"],
  95: ["⛈️", "Thunderstorm"],
  96: ["⛈️", "Thunderstorm with hail"],
  99: ["⛈️", "Thunderstorm, heavy hail"],
};

function describeCode(code) {
  return WEATHER_CODES[code] || ["🌡️", ""];
}

function fmtTemp(t) {
  if (t == null || !Number.isFinite(t)) return "--";
  const v = Math.round(t * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

// ---------- analog clock ----------

const SVG_NS = "http://www.w3.org/2000/svg";
const C = 100; // center of the 200x200 viewBox

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function makeHand(length, width, className, tail = 0) {
  return svgEl("line", {
    x1: C,
    y1: C + tail,
    x2: C,
    y2: C - length,
    class: className,
    "stroke-width": width,
  });
}

function buildClock(container) {
  const svg = svgEl("svg", {
    viewBox: "0 0 200 200",
    class: "analog-clock",
    role: "img",
    "aria-label": "Analog clock",
  });

  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 97, class: "clock-face" }));
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 91, class: "clock-inner-ring" }));

  // tick marks: 60 small, every 5th major
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const angle = (i * 6 * Math.PI) / 180;
    const r1 = major ? 78 : 86;
    svg.appendChild(
      svgEl("line", {
        x1: (C + r1 * Math.sin(angle)).toFixed(2),
        y1: (C - r1 * Math.cos(angle)).toFixed(2),
        x2: (C + 92 * Math.sin(angle)).toFixed(2),
        y2: (C - 92 * Math.cos(angle)).toFixed(2),
        class: major ? "tick tick-major" : "tick",
      })
    );
  }

  // container for the per-hour weather labels (filled in by renderDial)
  svg.appendChild(svgEl("g", { class: "dial" }));

  const hourHand = makeHand(46, 6, "hand hand-hour");
  const minuteHand = makeHand(66, 4, "hand hand-minute");
  const secondHand = makeHand(74, 1.6, "hand hand-second", 18);

  // hands are appended last so they render on top of the dial labels
  svg.append(hourHand, minuteHand, secondHand);
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 4.5, class: "clock-cap" }));

  container.appendChild(svg);
  return { hour: hourHand, minute: minuteHand, second: secondHand };
}

function renderDigital(now) {
  $("digital-time").textContent =
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  $("digital-date").textContent = now.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function startClock() {
  const hands = buildClock($("clock"));
  let lastSecond = -1;

  function frame() {
    const now = new Date();
    const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
    const minutes = now.getMinutes() + seconds / 60;
    const hours = (now.getHours() % 12) + minutes / 60;

    hands.second.setAttribute("transform", `rotate(${seconds * 6} ${C} ${C})`);
    hands.minute.setAttribute("transform", `rotate(${minutes * 6} ${C} ${C})`);
    hands.hour.setAttribute("transform", `rotate(${hours * 30} ${C} ${C})`);

    if (now.getSeconds() !== lastSecond) {
      lastSecond = now.getSeconds();
      renderDigital(now);
    }
    requestAnimationFrame(frame);
  }

  frame();
}

// ---------- weather ----------

function renderWeather(data) {
  const unit = data.unit || "°C";

  $("temp-now").innerHTML = `${fmtTemp(data.current?.temperature)}<span class="unit">${unit}</span>`;

  const [icon, label] = describeCode(data.current?.weatherCode);
  $("weather-desc").textContent = label ? `${icon} ${label}` : icon;

  const container = $("forecast");
  container.textContent = "";

  const temps = (data.forecast || [])
    .map((f) => f.temperature)
    .filter((v) => Number.isFinite(v));
  const min = temps.length ? Math.min(...temps) : 0;
  const max = temps.length ? Math.max(...temps) : 1;

  for (const f of data.forecast || []) {
    const card = document.createElement("div");
    card.className = "card";

    const labelEl = document.createElement("div");
    labelEl.className = "card-label";
    labelEl.textContent = f.label;

    const [icon, desc] = describeCode(f.weatherCode);
    const iconEl = document.createElement("div");
    iconEl.className = "card-icon";
    iconEl.textContent = icon;
    iconEl.title = desc;

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    const pct = max === min ? 60 : 25 + ((f.temperature - min) / (max - min)) * 75;
    fill.style.height = `${pct}%`;
    track.appendChild(fill);

    const tempEl = document.createElement("div");
    tempEl.className = "card-temp";
    tempEl.textContent = `${fmtTemp(f.temperature)}${unit}`;

    card.append(labelEl, iconEl, track, tempEl);
    container.appendChild(card);
  }

  renderDial(data.dial || []);

  $("weather-tz").textContent = data.location?.timezone || "";
  $("weather-updated").textContent = data.fetchedAt
    ? `Updated ${new Date(data.fetchedAt).toLocaleTimeString()}`
    : "";
}

// ---------- dial: weather next to each hour on the analog face ----------

const DIAL_ICON_R = 67; // icon ring, just inside the hour ticks
const DIAL_TEMP_R = 54; // temperature ring, closer to the center

function renderDial(entries) {
  const g = document.querySelector("svg .dial");
  if (!g) return;
  g.textContent = "";

  const currentHour = new Date().getHours();

  for (const e of entries) {
    const hour = parseInt(e.label, 10) % 12; // "09:00" → 9
    if (!Number.isFinite(hour)) continue;
    const angle = (hour * 30 * Math.PI) / 180;
    const [icon] = describeCode(e.weatherCode);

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

async function loadWeather() {
  const errorEl = $("weather-error");
  try {
    const res = await fetch("api/weather", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    renderWeather(await res.json());
    errorEl.hidden = true;
  } catch (err) {
    errorEl.textContent = `Weather unavailable (${err.message}). Will retry.`;
    errorEl.hidden = false;
  }
}

// ---------- boot ----------

startClock();
loadWeather();
setInterval(loadWeather, 5 * 60 * 1000);
