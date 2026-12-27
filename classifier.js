"use strict";

/**
 * Speech/music detection for the radio stations — YAMNet via MediaPipe Tasks.
 *
 * The <audio> element of a CORS-clean station is routed through Web Audio
 * (MediaElementSource → ScriptProcessor tap → Analyser → destination).
 * A ScriptProcessor does NOT forward audio by itself, so its callback
 * copies input→output every quantum (that keeps the stream audible); the
 * same callback taps the PCM into a ring buffer. Every few seconds the
 * last ~4 s are classified with YAMNet (521 AudioSet classes) and the
 * speech-family vs music-family scores are compared with hysteresis, so
 * the badge doesn't flicker:
 *
 *   share = speech / (speech + music), averaged over recent windows
 *   share >= 0.6 -> "🗣"   share <= 0.4 -> "🎵"   otherwise keep previous
 *
 * Each window also feeds debug().nonSpeechStreak — consecutive windows that
 * are silence (rms under SILENCE_FLOOR) or non-speech-dominant. News mode
 * uses it to decide when the news has ended. preload() warms the model
 * without starting capture, so the hour can fire with no load stall.
 *
 * MediaPipe Tasks Audio (no deps, ESM from jsDelivr) loads lazily on the
 * first play: ~23 MB wasm + ~4 MB YAMNet model, browser-cached afterwards.
 * classify() takes audio at any sample rate and splits it into YAMNet
 * chunks internally, so no resampling is needed.
 *
 * Stations without CORS headers (no Access-Control-Allow-Origin) would be
 * tainted — the graph would output silence — so those play through the
 * plain element instead and get no badge (`cors: false` in CONFIG.stations).
 *
 * Exposes window.RadioAnalyzer with start()/stop()/debug().
 */

window.RadioAnalyzer = (() => {
  const PKG = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@1.5.0";
  const WASM_BASE = `${PKG}/wasm`;
  const MODEL_URL =
    "https://storage.googleapis.com/mediapipe-models/audio_classifier/" +
    "yamnet/float32/1/yamnet.tflite";

  // AudioSet class indices from yamnet_class_map.csv (tensorflow/models):
  // speech-family classes vs music-family classes.
  const SPEECH = new Set([
    0,  // Speech
    1,  // Child speech, kid speaking
    2,  // Conversation
    3,  // Narration, monologue
    5,  // Speech synthesizer
    6,  // Shout
    10, // Children shouting
    12, // Whispering
    65, // Hubbub, speech noise, speech babble
  ]);
  const MUSIC = new Set([
    24, 29, 30, // Singing, child singing, synthetic singing
    132, 133, 134, 147, 170, 180, 184, 190, 209, // Music, instruments…
    211, 212, 214, 222, 225, 228, 229, 232, 234, 235, 240, 241, 242, 243,
    244, 247, 248, 249, 251, 253, 254, 255, 256, 257, 259, 260, 262, 263,
    264, 265, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, // genres
  ]);

  const WINDOW_S = 3.84; // classify window ≈ 4 YAMNet chunks
  const TICK_MS = 2500; // inference interval
  const HISTORY = 3; // windows averaged for the verdict
  const RING_S = 10; // ring buffer depth
  const SPEECH_SHARE = 0.6; // hysteresis thresholds
  const MUSIC_SHARE = 0.4;
  const SILENCE_FLOOR = 0.003; // input rms below this counts as non-speech

  let ctx = null;
  let tap = null;
  let analyser = null; // post-tap: measures what actually reaches the output
  let scopeBuf = null;
  let chunks = []; // captured PCM slices (Float32Array, 4096 each)
  let captured = 0; // samples currently buffered
  let lastRms = 0; // input rms
  let outRms = 0; // rms after the tap (what the speakers get)

  let classifier = null;
  let modelPromise = null;
  let modelState = "idle"; // idle | loading | ready | failed

  let timer = null;
  let running = false;
  let runId = 0; // invalidates async callbacks after stop/restart

  let history = []; // speech shares of recent windows
  let nonSpeechStreak = 0; // consecutive non-speech windows (news stop signal)
  let kind = null; // "🗣" | "🎵" | "" (model failed) | null (pending)
  let lastShare = null;
  let classifyCalls = 0;
  let onKind = null;

  /** Wire the element through Web Audio once (a source node per element). */
  function ensureGraph(mediaEl) {
    if (ctx) return;
    ctx = new AudioContext();
    const source = ctx.createMediaElementSource(mediaEl);
    tap = ctx.createScriptProcessor(4096, 1, 1);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    scopeBuf = new Float32Array(analyser.fftSize);
    source.connect(tap);
    tap.connect(analyser);
    analyser.connect(ctx.destination); // pass-through: keeps the stream audible
    tap.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const output = e.outputBuffer.getChannelData(0);
      // ScriptProcessorNode forwards nothing on its own — copy input→output
      // (and measure both sides) in the same pass.
      let sum = 0;
      for (let i = 0; i < input.length; i++) {
        output[i] = input[i];
        sum += input[i] * input[i];
      }
      lastRms = Math.sqrt(sum / input.length);
      analyser.getFloatTimeDomainData(scopeBuf);
      let osum = 0;
      for (let i = 0; i < scopeBuf.length; i++) osum += scopeBuf[i] * scopeBuf[i];
      outRms = Math.sqrt(osum / scopeBuf.length);
      chunks.push(new Float32Array(input));
      captured += input.length;
      const maxChunks = Math.ceil((RING_S * ctx.sampleRate) / 4096) + 2;
      while (chunks.length > maxChunks) {
        captured -= chunks.shift().length;
      }
    };
  }

  /** Last n samples across the ring buffer (zero-padded at the front). */
  function tailSamples(n) {
    const out = new Float32Array(n);
    let pos = n;
    for (let i = chunks.length - 1; i >= 0 && pos > 0; i--) {
      const c = chunks[i];
      const take = Math.min(c.length, pos);
      out.set(c.subarray(c.length - take, c.length), pos - take);
      pos -= take;
    }
    return out;
  }

  async function loadClassifier() {
    if (classifier) return classifier;
    if (modelPromise) return modelPromise;
    modelState = "loading";
    modelPromise = (async () => {
      try {
        const { AudioClassifier, FilesetResolver } = await import(`${PKG}/+esm`);
        const fileset = await FilesetResolver.forAudioTasks(WASM_BASE);
        classifier = await AudioClassifier.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL },
          maxResults: 521, // every class, so the family sums are complete
        });
        modelState = "ready";
        return classifier;
      } catch (err) {
        modelState = "failed";
        console.warn("radio analyzer: model load failed:", err);
        const id = runId;
        if (running && id === runId && onKind) onKind(""); // hide the badge
        throw err;
      }
    })();
    return modelPromise;
  }

  function emit(k) {
    kind = k;
    if (onKind) onKind(k);
  }

  /** Classify the tail of the ring buffer and update the verdict. */
  function infer() {
    if (!classifier || !running) return;
    const rate = ctx.sampleRate;
    const need = Math.round(WINDOW_S * rate);
    if (captured < need) return;
    try {
      const results = classifier.classify(tailSamples(need), rate);
      let sp = 0;
      let mu = 0;
      for (const r of results) {
        for (const head of r.classifications) {
          for (const c of head.categories) {
            if (SPEECH.has(c.index)) sp += c.score;
            else if (MUSIC.has(c.index)) mu += c.score;
          }
        }
      }
      classifyCalls++;
      lastShare = sp + mu > 0 ? sp / (sp + mu) : null;
      history.push(lastShare ?? 0.5);
      if (history.length > HISTORY) history.shift();
      const avg = history.reduce((a, b) => a + b, 0) / history.length;
      if (avg >= SPEECH_SHARE) emit("🗣");
      else if (avg <= MUSIC_SHARE) emit("🎵");
      // inside the hysteresis band: keep the previous verdict

      // News-mode stop signal: a window counts as speech only when it is
      // not silence and classifies speech-dominant on its own. app.js
      // polls debug().nonSpeechStreak and stops after NEWS_NONSPEECH_STOPS
      // (currently 5) consecutive non-speech windows.
      const speechy =
        lastRms >= SILENCE_FLOOR &&
        lastShare !== null &&
        lastShare >= SPEECH_SHARE;
      nonSpeechStreak = speechy ? 0 : nonSpeechStreak + 1;
    } catch (err) {
      console.warn("radio analyzer: classify failed:", err);
    }
  }

  return {
    /**
     * Begin analyzing `mediaEl` (the element whose stream is playing).
     * Calls back with "🗣" | "🎵" | "" (model failed); null = pending.
     */
    start(mediaEl, callback) {
      onKind = callback || null;
      running = true;
      runId++;
      ensureGraph(mediaEl);
      ctx.resume();
      chunks = [];
      captured = 0;
      history = [];
      nonSpeechStreak = 0;
      kind = null;
      lastShare = null;
      loadClassifier().catch(() => {});
      if (timer) clearInterval(timer);
      timer = setInterval(infer, TICK_MS);
    },

    /** Load the model without capturing (news mode pre-warms while waiting). */
    preload() {
      loadClassifier().catch(() => {});
    },

    /** Pause capture/inference (keeps the graph; resumed on next start). */
    stop() {
      running = false;
      runId++;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (ctx && ctx.state === "running") ctx.suspend();
    },

    debug() {
      return {
        ctxState: ctx ? ctx.state : "none",
        ctxTime: ctx ? Number(ctx.currentTime.toFixed(2)) : 0,
        sampleRate: ctx ? ctx.sampleRate : 0,
        captured,
        rms: Number(lastRms.toFixed(4)),
        outRms: Number(outRms.toFixed(4)),
        modelState,
        classifyCalls,
        nonSpeechStreak,
        share: lastShare === null ? null : Number(lastShare.toFixed(3)),
        kind,
        running,
      };
    },
  };
})();