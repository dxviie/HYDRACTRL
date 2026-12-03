/**
 * What makes a function's docs entry right, shared by the test and by
 * `scripts/check-docs.js`: hydra's own parameter names and defaults, a few
 * examples that each run, use the function and draw something, and links that
 * go somewhere.
 */
import glslFunctions from "hydra-synth/src/glsl/glsl-functions.js";

import { runExample } from "./runExample.js";
import { createStubSynth } from "./stubSynth.js";

const GLSL = new Map(glslFunctions().map((f) => [f.name, f]));

/** Texture functions get at least this many examples, the rest at least two. */
export const MIN_TEXTURE_EXAMPLES = 3;
export const MIN_OTHER_EXAMPLES = 2;
export const MAX_EXAMPLES = 6;
export const MAX_EXAMPLE_LINES = 12;

// Functions recorded by name when an example calls them (the stub records
// every hydra function, source init and audio setting)
const RECORDED = new Set([
  ...GLSL.keys(),
  "out",
  "render",
  "hush",
  "setResolution",
  "setFunction",
  "initCam",
  "initImage",
  "initVideo",
  "initScreen",
  "initStream",
  "init",
  "setBins",
  "setCutoff",
  "setScale",
  "setSmooth",
  "show",
]);

const usesWord = (code, name) => new RegExp(`(^|[^\\w$])${name}([^\\w$]|$)`).test(code);

/** The problems with one entry, as sentences; none when it is right. */
export function checkEntry(name, entry, allNames) {
  const problems = [];
  const say = (text) => problems.push(`${name}: ${text}`);

  if (typeof entry?.description !== "string" || !entry.description.trim()) {
    say("needs a description");
  } else if (entry.description.length > 280) {
    say("description is over 280 characters");
  }

  if (!Array.isArray(entry?.params)) {
    say("needs params (an empty list when it takes none)");
  } else {
    for (const param of entry.params) {
      if (!param?.name || typeof param.description !== "string" || !param.description.trim()) {
        say(`param ${param?.name ?? "?"} needs a name and a description`);
      }
    }
    const glsl = GLSL.get(name);
    if (glsl) {
      const takesTexture = glsl.type === "combine" || glsl.type === "combineCoord";
      const params = takesTexture ? entry.params.slice(1) : entry.params;
      if (takesTexture && entry.params[0]?.name !== "texture") {
        say("its first param is the texture it takes, named texture");
      }
      // A texture input (src's) is written "texture", with no default
      const expected = glsl.inputs.map((input) =>
        input.type === "sampler2D" ? "texture = undefined" : `${input.name} = ${input.default}`,
      );
      const actual = params.map((param) => `${param.name} = ${param.default}`);
      if (expected.join(", ") !== actual.join(", ")) {
        say(`params are hydra's: (${expected.join(", ")}), not (${actual.join(", ")})`);
      }
    }
  }

  const examples = Array.isArray(entry?.examples) ? entry.examples : [];
  const min = GLSL.has(name) ? MIN_TEXTURE_EXAMPLES : MIN_OTHER_EXAMPLES;
  if (examples.length < min || examples.length > MAX_EXAMPLES) {
    say(`has ${examples.length} examples, wants ${min} to ${MAX_EXAMPLES}`);
  }
  const titles = new Set();
  examples.forEach((example, i) => {
    const label = `example ${i + 1} (${example?.title ?? "untitled"})`;
    if (typeof example?.title !== "string" || !example.title.trim()) {
      say(`${label} needs a title`);
    } else {
      if (example.title.length > 48) say(`${label}: title is over 48 characters`);
      if (example.title !== example.title.toLowerCase()) say(`${label}: title is lowercase`);
      if (titles.has(example.title)) say(`${label}: two examples share this title`);
      titles.add(example.title);
    }
    const code = example?.code;
    if (typeof code !== "string" || !code.trim()) {
      say(`${label} needs code`);
      return;
    }
    if (code.split("\n").length > MAX_EXAMPLE_LINES) {
      say(`${label} is over ${MAX_EXAMPLE_LINES} lines`);
    }
    if (/\t/.test(code)) say(`${label}: indent with spaces`);
    if (/https?:\/\//.test(code)) say(`${label}: no urls, use the app's own files`);
    if (!usesWord(code, name)) say(`${label} doesn't use ${name}`);
    const { synth, calls } = createStubSynth();
    const result = runExample(code, synth);
    if (!result.success) {
      say(`${label} fails: ${result.message}`);
      return;
    }
    if (typeof synth.update === "function") {
      const updated = runExample("update(16)", synth);
      if (!updated.success) say(`${label}: its update fails: ${updated.message}`);
    }
    if (RECORDED.has(name) && !calls.has(name)) say(`${label} never calls ${name}`);
    if (!calls.has("out")) say(`${label} never draws: end a chain with .out()`);
  });

  if (entry?.seeAlso !== undefined) {
    if (!Array.isArray(entry.seeAlso)) say("seeAlso is a list of names");
    else {
      for (const other of entry.seeAlso) {
        if (other === name) say("seeAlso names itself");
        else if (allNames && !allNames.has(other)) say(`seeAlso names ${other}, which has no docs`);
      }
    }
  }
  return problems;
}
