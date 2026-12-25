/**
 * HYDRACTRL output page (/output): a chrome-less render head.
 *
 * Runs one full-window hydra instance and mirrors whatever the HYDRACTRL UI
 * plays, received over the server's output socket: the sketch on every run,
 * the XY-pad values, the audio input chosen for a.fft, the BPM widget's
 * tempo (hydra's `bpm`, locked to the beat), and the code overlay,
 * which draws the editor's code over the visuals as it is being typed, with
 * the scenes and slots, when the interface turns it on.
 * Meant to be captured by the companion output app (Syphon/Spout/NDI), an
 * OBS browser source, a TouchDesigner Web Render TOP, or simply opened on a
 * second screen.
 *
 * A `#sketch=` fragment (the Alt/Opt+U share-link format) runs immediately on
 * load, so the page also works standalone or on a static host.
 *
 * Loaded with `?primary`, it is the desktop app's own output, which the
 * interface shows instead of rendering every sketch a second time: it runs
 * the interface's sketches itself and answers with the result, and keeps the
 * last sketch that worked on screen when one fails (see core/primaryRunner.js).
 */
import { createReconnectingSocket } from "./core/ReconnectingSocket.js";
import { createSafeStorage } from "./core/Storage.js";
import { createAudioInputs } from "./core/audioInput.js";
import { createCodeOverlayView, normalizeCodeOverlay } from "./core/codeOverlay.js";
import {
  normalizeEditorSnapshot,
  normalizeSlotsState,
  runningSnapshot,
} from "./core/editorSnapshot.js";
import { buildOutputSocketUrl, detectOutputServer } from "./core/outputProtocol.js";
import { createPrimaryRunner } from "./core/primaryRunner.js";
import { prepareForExtensions } from "./core/scriptLoader.js";
import { executeSketch } from "./core/sketchRunner.js";
import { lockHydraTempo, normalizeTempo } from "./core/tempo.js";
import { readSketchFromHash } from "./plugins/UrlSharePlugin.js";

// hydra-synth expects a Node-style global
if (typeof window.global === "undefined") {
  window.global = window;
}

// XY-pad values, mirrored from the UI (same globals sketches read there)
window.nanoX = 0.5;
window.nanoY = 0.5;

// Same instance options as the main page, so sketches behave identically
const HYDRA_OPTIONS = {
  detectAudio: true,
  enableStreamCapture: false,
  numBins: 6,
  numSources: 4,
  precision: "mediump",
};

// a.fft listens to the input the interface chose. The last one is kept, so
// the page starts on it before the interface says so again.
const audioInputs = createAudioInputs({ storage: createSafeStorage() });

const statusElement = () => document.getElementById("output-status");

function setStatus(text) {
  document.title = text ? `HYDRACTRL Output · ${text}` : "HYDRACTRL Output";
  const element = statusElement();
  if (element) element.textContent = `HYDRACTRL output · ${text}`;
}

/** The overlay is only for the black screen before the first sketch; gone for good after. */
function clearStatus() {
  document.title = "HYDRACTRL Output";
  statusElement()?.remove();
}

async function initHydra() {
  const container = document.getElementById("hydra-canvas");
  const canvas = document.createElement("canvas");
  canvas.width = window.innerWidth || 1280;
  canvas.height = window.innerHeight || 720;
  container.innerHTML = "";
  container.appendChild(canvas);

  const hydraModule = await import("hydra-synth");
  const HydraSynth = hydraModule.default || hydraModule;
  const hydra = audioInputs.attach(() => new HydraSynth({ canvas, ...HYDRA_OPTIONS }));

  window.addEventListener("resize", () => {
    hydra.setResolution(window.innerWidth, window.innerHeight);
  });
  return hydra;
}

async function init() {
  try {
    const hydra = await initHydra();
    window.mainHydra = hydra;
    // loadScript, hydraSynth and Hydra, for extensions (see core/scriptLoader.js).
    // The interface tells of a script it couldn't load itself; where it
    // leaves the sketches to this output, this output tells it.
    prepareForExtensions(window, hydra, {
      onFail: (message) => {
        console.warn(`[output] ${message}`);
        if (primary) socket?.send({ type: "error", message });
      },
    });

    const { P5Wrapper } = await import("./p5-wrapper.ts");
    window.P5 = P5Wrapper;

    // Regular browsers keep an AudioContext suspended until a user gesture;
    // the companion app allows autoplay, so this only matters for plain tabs.
    const resumeAudio = () => {
      const context = window.a?.context;
      if (context && context.state === "suspended") context.resume().catch(() => {});
    };
    document.addEventListener("pointerdown", resumeAudio);
    document.addEventListener("keydown", resumeAudio);

    let socket = null;
    let hasRunSketch = false;
    const primary = new URLSearchParams(window.location.search).has("primary");
    const primaryRunner = primary ? createPrimaryRunner({ hydra }) : null;

    // The interface's tempo: while locked, arrays play on its beat
    let tempo = null;
    lockHydraTempo(hydra, () => tempo);

    // Part of the page, so the frames the desktop app shares carry it
    const codeOverlay = createCodeOverlayView(document.getElementById("hydra-canvas"));
    let overlaySettings = normalizeCodeOverlay(null);
    // Until the interface sends the editor, the overlay shows the code that runs here
    let followsEditor = false;

    function applyOverlay(message) {
      overlaySettings = normalizeCodeOverlay(message, overlaySettings);
      codeOverlay.setStyle(overlaySettings);
      codeOverlay.setSlotsShown(overlaySettings.slots);
      codeOverlay.setShown(overlaySettings.visible);
    }

    function showRunning(sketch) {
      hasRunSketch = true;
      clearStatus();
      if (!followsEditor) codeOverlay.setEditor(runningSnapshot(sketch.main));
      console.log("[output] sketch running");
    }

    /** A sketch sent to every output; `runId` names the interface's run it came from. */
    async function run(sketch, runId) {
      const result = primaryRunner
        ? await primaryRunner.runSketch(sketch, { runId })
        : await executeSketch(hydra, sketch);
      if (result.skipped) return result;
      if (result.success) {
        showRunning(sketch);
      } else {
        console.error("[output] sketch failed:", result.message);
        if (socket) socket.send({ type: "error", message: result.message });
      }
      return result;
    }

    /** A run for this output alone (primary only): the interface waits for its result. */
    async function runForInterface(message) {
      const sketch = { setup: message.setup, main: message.main };
      let result;
      try {
        result = await primaryRunner.run(message.id, sketch);
      } catch (error) {
        result = { success: false, message: error?.message || String(error) };
      }
      if (result.success) showRunning(sketch);
      else console.error("[output] sketch failed:", result.message);
      const reply = { type: "result", id: message.id, success: result.success };
      if (!result.success) reply.message = result.message;
      socket?.send(reply);
    }

    const urlSketch = readSketchFromHash(window.location.hash);
    if (urlSketch !== null) {
      await run({ setup: "", main: urlSketch });
    }

    socket = createReconnectingSocket({
      url: buildOutputSocketUrl(window.location),
      onOpen: (link) => {
        link.send(
          primary ? { type: "hello", role: "output", primary } : { type: "hello", role: "output" },
        );
        if (!hasRunSketch) setStatus("connected, waiting for a sketch");
      },
      onMessage: (message) => {
        if (message.type === "sketch") {
          run({ setup: message.setup, main: message.main }, message.runId);
        } else if (message.type === "run" && primaryRunner) {
          runForInterface(message);
        } else if (message.type === "state") {
          if (typeof message.nanoX === "number") window.nanoX = message.nanoX;
          if (typeof message.nanoY === "number") window.nanoY = message.nanoY;
        } else if (message.type === "overlay") {
          applyOverlay(message);
        } else if (message.type === "editor") {
          followsEditor = true;
          codeOverlay.setEditor(normalizeEditorSnapshot(message));
        } else if (message.type === "slots") {
          codeOverlay.setSlots(normalizeSlotsState(message));
        } else if (message.type === "flash") {
          codeOverlay.flash();
        } else if (message.type === "audio") {
          audioInputs.choose(message);
        } else if (message.type === "tempo") {
          tempo = normalizeTempo(message) ?? tempo;
        }
      },
      onClose: () => {
        if (!hasRunSketch) setStatus("waiting for HYDRACTRL");
      },
      log: (line) => console.warn(`[output] ${line}`),
    });

    window.hydractrlOutput = {
      hydra,
      socket,
      run,
      primary,
      lastSketch: () => primaryRunner?.getLastGood() ?? null,
      codeOverlay: () => ({ ...overlaySettings, shown: codeOverlay.isShown() }),
      audioInput: () => audioInputs.getState(),
      tempo: () => (tempo ? { ...tempo, bpmNow: hydra.synth.bpm } : null),
    };

    if (await detectOutputServer()) {
      if (!hasRunSketch) setStatus("waiting for HYDRACTRL");
      socket.connect();
    } else if (!hasRunSketch) {
      setStatus("no HYDRACTRL server on this host, open with a #sketch= link");
    }
  } catch (error) {
    console.error("[output] failed to start:", error);
    setStatus(`failed to start: ${error.message || error}`);
  }
}

document.addEventListener("DOMContentLoaded", init);
