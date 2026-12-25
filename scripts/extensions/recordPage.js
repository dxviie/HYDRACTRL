/**
 * The page the extension recorder loads one extension in (see record.js): a
 * hydra set up the way the docs panel's preview frame sets it up
 * (src/client/preview.js), and `recordExtension(load)`, which runs the
 * extension's load lines and says what they added to it.
 */
import HydraSynth from "hydra-synth";

import { prepareForExtensions } from "../../src/client/core/scriptLoader.js";
import { executeSketch } from "../../src/client/core/sketchRunner.js";
import { installStorage, refuseDevices } from "../../src/docs/previewGuards.js";
import { previewAudio } from "../../src/docs/runExample.js";

// Some extensions add their functions after their script has loaded: wait
// until nothing was added for QUIET ms, but no longer than LONGEST
const QUIET = 1500;
const LONGEST = 10000;

installStorage(window);
refuseDevices(window, () => {});

const canvas = document.createElement("canvas");
document.body.appendChild(canvas);
const hydra = new HydraSynth({
  canvas,
  autoLoop: false,
  detectAudio: false,
  enableStreamCapture: false,
  numSources: 4,
  precision: "mediump",
});
window.a = previewAudio(() => null);
const unloaded = [];
prepareForExtensions(window, hydra, { onFail: (message) => unloaded.push(message) });

// Every setFunction ends up here, whichever way the extension reached it
const definitions = [];
const { generator } = hydra;
const addMethod = generator._addMethod;
generator._addMethod = function (name, transform) {
  const inputs = (transform.inputs ?? []).map((input) => ({
    name: input.name,
    type: input.type,
    default: input.default,
  }));
  definitions.push({ name, type: transform.type, inputs });
  return addMethod.call(this, name, transform);
};

const places = {
  chain: generator.sourceClass.prototype,
  input: Object.getPrototypeOf(window.s0),
  output: Object.getPrototypeOf(window.o0),
  globals: window,
};

function functionsIn(place) {
  const functions = new Map();
  for (const name of Object.getOwnPropertyNames(place)) {
    const { value } = Object.getOwnPropertyDescriptor(place, name) ?? {};
    if (typeof value === "function") functions.set(name, value);
  }
  return functions;
}

/** The functions in a place that are new since `before`, or not the ones they were. */
function changesIn(place, before) {
  return [...functionsIn(place)].filter(([name, fn]) => before.get(name) !== fn);
}

window.recordExtension = async (load) => {
  const before = {};
  for (const [key, place] of Object.entries(places)) before[key] = functionsIn(place);
  const count = () =>
    Object.keys(places).reduce(
      (sum, key) => sum + changesIn(places[key], before[key]).length,
      definitions.length,
    );

  const result = await executeSketch(hydra, { setup: "", main: load });
  const started = performance.now();
  let changedAt = started;
  let last = count();
  while (performance.now() - changedAt < QUIET && performance.now() - started < LONGEST) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = count();
    if (now !== last) changedAt = performance.now();
    last = now;
  }

  const defined = new Set(definitions.map((definition) => definition.name));
  const names = (key) => changesIn(places[key], before[key]).map(([name]) => name);
  return {
    error: result.success ? null : String(result.message),
    unloaded,
    definitions,
    chain: changesIn(places.chain, before.chain).map(([name, fn]) => {
      const sameAs = [...defined].find((other) => other !== name && places.chain[other] === fn);
      return !defined.has(name) && sameAs ? { name, sameAs } : { name };
    }),
    input: names("input"),
    output: names("output"),
    globals: names("globals"),
  };
};
