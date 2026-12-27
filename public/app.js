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

// Sun-based icons (clear 0, mainly clear 1, partly cloudy 2) show a moon
// after sunset / before sunrise.
function dialIcon(entry) {
  const sunCodes = entry.weatherCode === 0 || entry.weatherCode === 1 || entry.weatherCode === 2;
  return entry.night && sunCodes ? "🌙" : describeCode(entry.weatherCode)[0];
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

  // face fills the whole viewBox so the square clock is edge-to-edge
  // (r=99 with stroke-width 2 bleeds 1 unit past the viewBox on each side)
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

  const hourHand = makeHand(46, 3, "hand hand-hour");
  const minuteHand = makeHand(66, 2, "hand hand-minute");
  const secondHand = makeHand(74, 0.8, "hand hand-second", 18);

  svg.append(hourHand, minuteHand, secondHand);
  svg.appendChild(svgEl("circle", { cx: C, cy: C, r: 4.5, class: "clock-cap" }));

  // dial is appended last so the weather labels render on top of the hands
  svg.appendChild(svgEl("g", { class: "dial" }));

  container.appendChild(svg);
  return { hour: hourHand, minute: minuteHand, second: secondHand };
}

function renderDigital(now) {
  $("clock-time").textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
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
  $("clock-temp").textContent = `${fmtTemp(data.current?.temperature)}${unit}`;
  renderDial(data.dial || []);
}

// ---------- dial: weather next to each hour on the analog face ----------

const DIAL_ICON_R = 88; // icon ring, near the rim
const DIAL_TEMP_R = 73; // temperature ring, just inside the icons

function renderDial(entries) {
  const g = document.querySelector("svg .dial");
  if (!g) return;
  g.textContent = "";

  const currentHour = new Date().getHours();

  for (const e of entries) {
    const hour = parseInt(e.label, 10) % 12; // "09:00" → 9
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

async function loadWeather() {
  try {
    const res = await fetch("api/weather", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    renderWeather(await res.json());
  } catch (err) {
    console.error("weather load failed:", err.message);
  }
}

// ---------- boot ----------

startClock();
loadWeather();
setInterval(loadWeather, 5 * 60 * 1000);
