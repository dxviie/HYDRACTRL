import { describe, expect, test } from "bun:test";
import glslFunctions from "hydra-synth/src/glsl/glsl-functions.js";

import { checkEntry } from "../docs/checkDocs.js";
import hydraData from "./hydra-functions.json";

// hydra functions the docs leave out, and why
const UNDOCUMENTED = {
  prev: "hydra's own feedback buffer; src(o0) does the same, and is what people use",
  sum: "adds up the four channels into a debugging value, not a picture",
  a: "the alpha channel method would answer every `a.fft` under the cursor",
};

const names = new Set(Object.keys(hydraData.functions));

describe("the built-in docs", () => {
  test("cover every texture function hydra has", () => {
    const missing = glslFunctions()
      .map((f) => f.name)
      .filter((name) => !names.has(name) && !UNDOCUMENTED[name]);
    expect(missing).toEqual([]);
  });

  test("list every function in exactly one category, and nothing without docs", () => {
    const listed = Object.values(hydraData.categories).flatMap((c) => c.functions);
    expect(listed.filter((name) => !names.has(name))).toEqual([]);
    expect([...names].filter((name) => listed.filter((n) => n === name).length !== 1)).toEqual([]);
  });

  test("give each function hydra's parameters and examples that run", () => {
    const problems = [...names].flatMap((name) =>
      checkEntry(name, hydraData.functions[name], names),
    );
    expect(problems).toEqual([]);
  });
});
