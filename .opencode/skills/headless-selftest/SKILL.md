---
name: Headless Selftest
description: Use when testing the clock/radio page (station play/stop, badges, buffering dots, RadioAnalyzer) in headless Chrome — iframe harness template, run command, and the flag/pitfall table.
---

# Headless Selftest

Verify the page end-to-end (real streams, real YAMNet model) with headless
Chrome and a throwaway iframe harness.

## Harness

Create `_selftest.html` at repo root (served by the dev server), delete it
before committing. Template:

```html
<!doctype html>
<html>
<head><meta charset="utf-8"><title>selftest</title></head>
<body style="margin:0">
<iframe id="f" src="index.html" style="width:1200px;height:800px;border:0"></iframe>
<script>
"use strict";
const t0 = Date.now();
const log = (...a) => console.log("[selftest " + ((Date.now() - t0) / 1000).toFixed(1) + "s]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

document.getElementById("f").addEventListener("load", async () => {
  const doc = document.getElementById("f").contentDocument;
  const win = document.getElementById("f").contentWindow;
  const btns = [...doc.querySelectorAll("#stations .station")];
  // stations: 0=Хоризонт (cors), 1=Зорана (plain), 2=Дарик (cors)

  btns[0].click();                       // exercise a station
  for (let i = 0; i < 14; i++) {
    await sleep(2500);
    const dbg = win.RadioAnalyzer?.debug?.() ?? {};
    log("poll", JSON.stringify({ btn: btns[0].textContent, ...dbg }));
    if (dbg.kind === "🗣" || dbg.kind === "🎵" || dbg.modelState === "failed") break;
  }
  // ... more stations, then click again to stop and log button texts
});
</script>
</body>
</html>
```

Assert on: button text (`▶ X · …` / `· 🗣` / `· 🎵`), and from `debug()`:
`captured`/`rms` growing, **`outRms > 0`** (audibility — the check that
catches a silent ScriptProcessor passthrough), `modelState`, `share`, `kind`,
plus element state (`paused`, `currentTime`, `readyState`).

## Run

```sh
# dev server on :3000 (python3 -m http.server 3000 -d) must be running
timeout 200 google-chrome --headless=new --no-sandbox --disable-gpu \
  --autoplay-policy=no-user-gesture-required --enable-logging=stderr \
  --window-size=1200,800 "http://localhost:3000/_selftest.html" \
  2>/tmp/opencode/selftest.log
grep "selftest" /tmp/opencode/selftest.log \
  | sed -E 's|^.INFO:CONSOLE\([0-9]+\)..\] "||' | sed 's|",$, source.*||'
```

- `--autoplay-policy=no-user-gesture-required` — **required**: synthetic
  `.click()` calls carry no user activation, playback would otherwise be blocked.
- Budget the outer `timeout` above the harness's worst-case poll sum.

## Pitfalls

| Trap | Symptom | Fix |
| --- | --- | --- |
| `--dump-dom` exits at load | async results missing from DOM | Use console logging + a real-time run killed by `timeout`; `--timeout=N` does **not** delay the dump, `--virtual-time-budget` doesn't cover `decodeAudioData` |
| Multi-line `console.log` | only the first line has the `[probe …]` prefix | Grep the content pattern too (e.g. `grep -E "t= ?[0-9]+s"`), not just the prefix |
| Cold cache first click | badge stuck on `· …` for extra seconds | ~27 MB wasm+model instantiate while the stream already plays; normal on first run, warm runs resolve in <5 s |
| Зорана start delay | `readyState=0` for ~5–10 s | Expected; dots show meanwhile — poll until button text loses `· …` |
| Log noise | `shared_memory_switch.cc`, dbus/UPower warnings | Ignore; grep only your marker |

## Cleanup

`rm _selftest.html` (plus any temp assets like a captured stream file)
before `git add -A`.