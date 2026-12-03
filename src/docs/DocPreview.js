/**
 * The docs panel's preview: a small hydra of its own, so an example can be
 * seen without touching the sketch on the output. It starts the first time
 * something is shown, draws only while `setActive(true)` (the panel is open
 * and the UI is showing), and lets go of a camera or a screen as soon as the
 * next example runs or the panel closes.
 */
import { exampleNeeds, previewAudio, runExample } from "./runExample.js";
import {
  explainMediaError,
  mediaUrlOf,
  missingFileMessage,
  watchMediaRequest,
} from "./sourceCheck.js";

// The browser call each kind of example makes, and how to tell it apart
// from the audio listener asking for a microphone at the same time
const REQUESTS = {
  camera: ["getUserMedia", (constraints) => Boolean(constraints?.video)],
  screen: ["getDisplayMedia", () => true],
};
const CANT = {
  camera: "this browser can't open a camera here",
  screen: "this browser can't share a screen",
};

export const PREVIEW_WIDTH = 320;
export const PREVIEW_HEIGHT = 180;

export function createDocPreview({ getSketchAudio = () => window.a } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = PREVIEW_WIDTH;
  canvas.height = PREVIEW_HEIGHT;
  canvas.className = "doc-preview-canvas";

  let hydra = null;
  let starting = null;
  let active = false;
  let frame = 0;
  let last = 0;
  let lastCode = null;
  // The camera or screen request of the example running, while it is watched
  let watching = null;

  async function start() {
    if (hydra) return hydra;
    if (!starting) {
      starting = import("hydra-synth").then((module) => {
        const HydraSynth = module.default || module;
        hydra = new HydraSynth({
          canvas,
          autoLoop: false,
          makeGlobal: false, // never the sketch's osc, o0, time…
          detectAudio: false,
          enableStreamCapture: false,
          numSources: 4,
          precision: "mediump",
        });
        hydra.synth.a = previewAudio(getSketchAudio);
        return hydra;
      });
    }
    return starting;
  }

  function loop(now) {
    frame = 0;
    if (!active || !hydra) return;
    const dt = last ? Math.min(now - last, 100) : 16;
    last = now;
    try {
      hydra.tick(dt);
    } catch (error) {
      console.error("Docs preview:", error);
    }
    frame = requestAnimationFrame(loop);
  }

  function wake() {
    if (active && hydra && !frame) {
      last = 0;
      frame = requestAnimationFrame(loop);
    }
  }

  // Back to a clean hydra: no camera left open, no video still playing, the
  // time settings an earlier example changed put back
  function reset() {
    const { synth } = hydra;
    for (const source of hydra.s ?? []) {
      const media = source?.src;
      if (media && typeof media.pause === "function") {
        try {
          media.pause();
        } catch (_error) {
          // not a media element after all
        }
      }
    }
    synth.hush();
    synth.a?.reset?.();
    synth.speed = 1;
    synth.bpm = 30;
    synth.fps = undefined;
    if (hydra.canvas.width !== PREVIEW_WIDTH || hydra.canvas.height !== PREVIEW_HEIGHT) {
      synth.setResolution(PREVIEW_WIDTH, PREVIEW_HEIGHT);
    }
  }

  return {
    canvas,
    /**
     * Show an example. Resolves to { success, message? }; a failing example
     * leaves the preview black, never the sketch.
     */
    async run(code) {
      try {
        await start();
      } catch (error) {
        return { success: false, message: `no preview here: ${error.message}` };
      }
      watching?.stop();
      watching = null;
      reset();
      lastCode = code;
      const needs = exampleNeeds(code);
      const dark = (result) => {
        if (!result.success) hydra.synth.solid(0, 0, 0, 1).out();
        wake();
        return result;
      };

      // A file that isn't there: say so rather than show nothing
      const url = (needs === "video" || needs === "image") && mediaUrlOf(code);
      if (url) {
        try {
          const response = await fetch(url, { method: "HEAD" });
          if (!response.ok) {
            return dark({
              success: false,
              message: missingFileMessage(needs, url, response.status),
            });
          }
        } catch (_error) {
          return dark({ success: false, message: missingFileMessage(needs, url) });
        }
      }

      // A camera or a screen: watch the request hydra makes for the answer
      const request = REQUESTS[needs];
      const watch = request && watchMediaRequest(navigator.mediaDevices, ...request);
      watching = watch || null;
      if (watch && !watch.available) return dark({ success: false, message: CANT[needs] });
      const result = runExample(code, hydra.synth);
      if (!result.success || !watch) {
        watch?.stop();
        return dark(result);
      }
      wake();
      const answer = await watch.outcome;
      if (answer && !answer.success) {
        return dark({ success: false, message: explainMediaError(needs, answer.error) });
      }
      return result;
    },
    /** Draw while true; while false the preview costs nothing. */
    setActive(on) {
      active = Boolean(on);
      if (active) wake();
    },
    /** Let go of what the example opened (a camera, a screen) and go dark. */
    stop() {
      watching?.stop();
      watching = null;
      lastCode = null;
      if (hydra) {
        reset();
        hydra.synth.solid(0, 0, 0, 1).out();
      }
    },
    get running() {
      return lastCode;
    },
  };
}
