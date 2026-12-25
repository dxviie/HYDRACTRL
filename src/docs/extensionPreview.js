/**
 * The docs panel's preview for an extension's example: a sandboxed frame with
 * a hydra of its own (the page in it is client/preview.js).
 *
 * An extension is somebody else's script, so its example never runs in the
 * interface. The frame is sandboxed with `allow-scripts` alone, which leaves
 * it no origin: it can't read this page, its storage or the desktop app's
 * bridge, and it gets no camera, microphone, screen or MIDI. Every run gets a
 * new frame, and `stop` removes it, so nothing an example started (a library,
 * a sound, a timer) outlives it.
 */

import { DEVICES } from "./previewGuards.js";

/** p5 as the interface's own pages load it (public/app.html), for examples that use `P5`. */
export const P5_URL = "https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.9.0/p5.min.js";

const FRAME_STYLE =
  "html,body{margin:0;height:100%;background:#000;overflow:hidden}" +
  "canvas{display:block;width:100%;height:100%}";

/** Does an example use p5, which the frame then loads first? */
export function usesP5(code) {
  return /\bP5\b|\bp5\b/.test(code);
}

const escapeAttribute = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The frame's page: an empty document that loads the preview bundle.
 * hydra-synth looks for Node's `global` as soon as it loads, so the page has
 * one before the bundle.
 */
export function frameDocument({ bundle, p5 = false }) {
  const scripts = [p5 ? P5_URL : null, bundle]
    .filter(Boolean)
    .map((src) => `<script src="${escapeAttribute(src)}"></script>`)
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${FRAME_STYLE}</style></head><body><script>window.global = window;</script>${scripts}</body></html>`;
}

/** How long the frame gets to load its page and say it is ready. */
export const READY_TIMEOUT = 20000;

/** How often the frame hears the sketch's audio bands, in ms, and how many at most. */
export const AUDIO_INTERVAL = 50;
export const MAX_BANDS = 64;

/**
 * @param {object} [options]
 * @param {Document} [options.doc]
 * @param {Window} [options.win] - Where the frame's messages arrive.
 * @param {string} [options.bundle] - Address of the preview bundle.
 * @param {(message: string) => void} [options.onError] - An error in the
 *   frame after the example started, such as a shader that doesn't compile.
 * @param {(what: string) => void} [options.onDevice] - The example asked for
 *   a device the frame doesn't have: "camera", "microphone", "screen", "midi".
 * @param {() => { fft?: ArrayLike<number> } | null | undefined} [options.getSketchAudio] -
 *   The sketch's `a`: its bands are sent to the frame while it runs, so an
 *   example that listens moves with the music.
 */
export function createExtensionPreview({
  doc = document,
  win = window,
  bundle = "/assets/preview.js",
  onError = () => {},
  onDevice = () => {},
  getSketchAudio = () => win.a,
} = {}) {
  const element = doc.createElement("div");
  element.className = "doc-preview-sandbox";

  let frame = null;
  // Ends the run in the frame: stops listening to it and settles its promise
  let finish = null;
  let runs = 0;

  function stop() {
    finish?.();
    finish = null;
    frame?.remove();
    frame = null;
  }

  /**
   * Run an example in a new frame. Resolves to `{ success, message, unloaded }`
   * (`unloaded` says which scripts it couldn't load), or to `{ success: false,
   * stopped: true }` when another run or `stop` came first.
   */
  function run(code) {
    stop();
    const id = ++runs;
    const made = doc.createElement("iframe");
    frame = made;
    made.className = "doc-preview-frame-sandbox";
    made.title = "Preview of the example";
    made.setAttribute("sandbox", "allow-scripts");
    made.setAttribute("allow", "autoplay");
    made.srcdoc = frameDocument({
      bundle: new URL(bundle, doc.baseURI).href,
      p5: usesP5(code),
    });

    return new Promise((resolve) => {
      let settled = false;
      const settle = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const onMessage = (event) => {
        if (event.source !== made.contentWindow) return;
        const data = event.data;
        if (!data || data.hydractrlPreview !== true) return;
        if (data.type === "ready") {
          clearTimeout(timer);
          made.contentWindow.postMessage({ type: "run", id, code }, "*");
          audio = audio ?? win.setInterval?.(sendAudio, AUDIO_INTERVAL);
        } else if (data.type === "result" && data.id === id) {
          settle({
            success: data.success === true,
            message: text(data.message),
            unloaded: Array.isArray(data.unloaded) ? data.unloaded.slice(0, 5).map(text) : [],
          });
        } else if (data.type === "failed") {
          settle({ success: false, message: `no preview here: ${text(data.message)}` });
        } else if (data.type === "error") {
          // After the result too: a shader compiles when it is first drawn
          onError(text(data.message));
        } else if (data.type === "device" && DEVICES.includes(data.what)) {
          onDevice(data.what);
        }
      };
      const timer = setTimeout(
        () => settle({ success: false, message: "the preview didn't start" }),
        READY_TIMEOUT,
      );
      // The bands the sketch hears, for as long as the frame is there
      let audio = null;
      const sendAudio = () => {
        const fft = getSketchAudio()?.fft;
        if (!fft || typeof fft.length !== "number") return;
        const bands = Array.from({ length: Math.min(fft.length, MAX_BANDS) }, (_, i) =>
          Number.isFinite(fft[i]) ? fft[i] : 0,
        );
        made.contentWindow.postMessage({ type: "audio", fft: bands }, "*");
      };
      win.addEventListener("message", onMessage);
      finish = () => {
        win.removeEventListener("message", onMessage);
        if (audio !== null) win.clearInterval?.(audio);
        settle({ success: false, stopped: true });
      };
      element.append(made);
    });
  }

  return {
    element,
    run,
    stop,
    get running() {
      return frame !== null;
    },
  };
}

// Whatever the frame says is shown as text, at a length that fits a caption
function text(value) {
  return typeof value === "string" ? value.slice(0, 300) : "";
}
