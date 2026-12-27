---
name: Radio Stream Diagnosis
description: Use when a radio station misbehaves — no sound, badge stuck on "· …", dots that never clear, slow start — to localize the failing layer (stream/CORS, element, Web Audio graph, model, hysteresis) with curl probes and RadioAnalyzer.debug() telemetry.
---

# Radio Stream Diagnosis

Localize a station problem before touching code. Probe outward-in:
**stream → element → graph → model → verdict**.

## Symptom triage

| Symptom | Likely layer | Check |
| --- | --- | --- |
| Badge resolves but no sound | Graph output (passthrough) | `outRms` — must track `rms` and be > 0 |
| Stuck on `· …`, `captured` not growing | Element delivers no decoded audio | `readyState`, stream probe below |
| Stuck on `· …`, `captured`/`rms` healthy | Verdict in hysteresis band | `share` hovering ~0.5, `classifyCalls` growing |
| Dots forever, stream fine | `playing` never fires | element `paused`/`readyState`; cert or mixed content |
| No dots + slow audio (Зорана) | Plain path — stream itself | Stream probe below; her ~5–10 s start is **expected** |

`RadioAnalyzer.debug()` fields: `ctxState`, `sampleRate`, `captured`, `rms`
(input), `outRms` (output), `modelState`, `classifyCalls`, `share`, `kind`,
`running`.

## Probe ladder

**1. CORS + first byte** (decides the `cors` flag and rules out network):

```sh
curl -sI -m 15 -H "Origin: https://angelpopov.github.io" "<stream url>" \
  | grep -iE "^HTTP|^location|^content-type|^access-control"
curl -s -m 15 -o /dev/null -w "first_byte=%{time_starttransfer}s speed=%{speed_download}B/s\n" "<stream url>"
```

Expect `access-control-allow-origin` (`*` or the page origin) and
`first_byte` < 1 s; throughput ≈ stream bitrate (256 kbps ≈ 32 KB/s).

**2. Capture and inspect audio content** (ffmpeg on this box is a stub —
decode in headless Chrome instead; see the headless-selftest skill for the
run pattern):

```sh
curl -s -m 30 -o _zorana.mp3 "<stream url>"   # into repo root, delete after
```

Probe page: `fetch` the file → `AudioContext.decodeAudioData` → per-second
RMS/peak. Loud from t=0 means content is fine and any delay is
browser/network-transient. (MP3 frame-sync scan in Python works too: sync
`0xFFE0`, MPEG-version/layer/bitrate/sample-rate tables — remember
bitrate index 15 = free format, and streams may start with a few hundred
junk bytes before the first frame.)

**3. Verdict sanity**: known content (music station vs news radio) should
yield `share` near 0 or 1 within ~3 windows (7.5 s).

## Decision rules

- **`cors: true`** only when probe 1 returns an ACAO header. Tainted element
  through `createMediaElementSource` = silence; such stations play through
  plain `#radio-audio` with no badge.
- **Silent cors stations with healthy capture** = the ScriptProcessor
  passthrough bug class: `onaudioprocess` must copy input→output itself.
- Re-check after fixes with the selftest asserting `outRms ≈ rms > 0`.