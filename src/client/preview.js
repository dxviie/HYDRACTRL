/**
 * The page inside the docs panel's preview frame, where an extension's
 * example runs (see docs/extensionPreview.js for the panel's side).
 *
 * Extensions are other people's scripts, written for hydra's own editor:
 * they expect a page with a global hydra and add their functions to it. So
 * an example gets a page of its own, a frame the panel sandboxes without
 * same-origin access: the extension can't read the performer's slots or
 * reach the interface, and what it leaves behind goes when the frame does.
 * It runs sketches the way every output does (core/sketchRunner.js).
 *
 * Messages, by `postMessage`: the frame says `ready`, the panel answers with
 * one `run` (`{ type, id, code }`), the frame answers `result` (`{ id,
 * success, message?, unloaded? }`, with the scripts the example couldn't
 * load). An error after that, such as a shader that fails to compile, goes up
 * as `error`, and a request for a camera, a microphone, a screen or MIDI,
 * which the frame doesn't have, as `device` (`{ what }`). While it runs the
 * panel sends the audio bands the sketch hears (`audio`, `{ fft }`), which
 * is what `a.fft` reads in here.
 */
import HydraSynth from "hydra-synth";

import { installStorage, refuseDevices } from "../docs/previewGuards.js";
import { previewAudio } from "../docs/runExample.js";
import { createRenderLoop } from "./core/renderLoop.js";
import { prepareForExtensions } from "./core/scriptLoader.js";
import { executeSketch } from "./core/sketchRunner.js";
import { createP5Wrapper } from "./p5Wrapper.js";

// The XY pad's values, at rest
window.nanoX = 0.5;
window.nanoY = 0.5;

function post(message) {
  window.parent.postMessage({ hydractrlPreview: true, ...message }, "*");
}

function start() {
  // Storage that lasts as long as the frame, and no camera, microphone,
  // screen or MIDI: the panel hears which one an example asked for
  installStorage(window);
  refuseDevices(window, (what) => post({ type: "device", what }));

  // As many pixels as the frame shows, up to twice its size on a dense display
  const density = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((window.innerWidth || 320) * density);
  canvas.height = Math.round((window.innerHeight || 180) * density);
  document.body.appendChild(canvas);

  const hydra = new HydraSynth({
    canvas,
    autoLoop: false, // the loop below tells what goes wrong while drawing
    detectAudio: false, // no microphone in here: the panel sends the sketch's bands
    enableStreamCapture: false,
    numSources: 4,
    precision: "mediump",
  });
  // What the sketch hears, as the panel passes it on; silence until then
  let heard = null;
  window.a = previewAudio(() => heard);
  // Scripts the example couldn't load go up with its result
  let unloaded = [];
  // The errors told since the last run
  const told = new Set();
  prepareForExtensions(window, hydra, { onFail: (message) => unloaded.push(message) });
  // The panel adds p5 to the frame for the examples that use it
  if (typeof window.p5 === "function") window.P5 = createP5Wrapper(window.p5);

  window.addEventListener("message", async (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (message?.type === "audio" && Array.isArray(message.fft)) {
      heard = { fft: message.fft.slice(0, 64).map((value) => Number(value) || 0) };
      return;
    }
    if (!message || message.type !== "run" || typeof message.code !== "string") return;
    unloaded = [];
    told.clear();
    const result = await executeSketch(hydra, { setup: "", main: message.code });
    const reply = { type: "result", id: message.id, success: result.success };
    if (!result.success) reply.message = String(result.message);
    if (unloaded.length) reply.unloaded = unloaded.slice(0, 5);
    post(reply);
  });

  // Errors after the result, each said once. "Script error." is all a page
  // without an origin learns of an error it didn't catch itself, in the
  // extension's script or in this one: nothing worth showing.
  const report = (problem) => {
    const text = String(problem?.message ?? problem);
    if (!text || text === "Script error." || told.has(text) || told.size >= 5) return;
    told.add(text);
    post({ type: "error", message: text });
  };
  window.addEventListener("error", (event) => report(event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => report(event.reason));

  // So the loop is this page's own, and catches what drawing throws (a shader
  // that doesn't compile, a texture that isn't one) with its message
  createRenderLoop((dt) => {
    try {
      hydra.tick(dt);
    } catch (error) {
      report(error);
    }
  }).start();

  post({ type: "ready" });
}

try {
  start();
} catch (error) {
  post({ type: "failed", message: String(error?.message ?? error) });
}
