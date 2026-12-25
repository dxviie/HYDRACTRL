import { describe, expect, test } from "bun:test";

import { combineScopes, readJsdoc, scanCode } from "./sketchFunctions.js";

const labels = (fn) => fn.params.map((p) => p.label);

describe("the sketch's own helpers", () => {
  test("functions and arrows, with their parameters as written", () => {
    const { helpers } = scanCode(`
function lerp(a, b, t) { return a + (b - a) * t }
const tide = (period, amplitude = 1) => Math.sin(time / period) * amplitude
let twice = x => x * 2
var spread = function ({ x, y }, ...rest) {}
const none = () => 1
`);
    expect(labels(helpers.get("lerp"))).toEqual(["a", "b", "t"]);
    expect(labels(helpers.get("tide"))).toEqual(["period", "amplitude = 1"]);
    expect(labels(helpers.get("twice"))).toEqual(["x"]);
    expect(labels(helpers.get("spread"))).toEqual(["{ x, y }", "...rest"]);
    expect(helpers.get("spread").params[1].rest).toBe(true);
    expect(helpers.get("none").params).toEqual([]);
    expect(helpers.get("lerp").hoisted).toBe(true);
    expect(helpers.get("tide").hoisted).toBe(false);
  });

  test("only top-level ones, and not names declared twice or assigned again", () => {
    const { helpers } = scanCode(`
function outer() { function inner(a) {} }
const twice = (a) => a
const twice2 = (a) => a
function twice2(b) {}
let swap = (a) => a
swap = (b) => b
const value = 3
`);
    expect([...helpers.keys()]).toEqual(["outer", "twice"]);
  });

  test("the comment right above says what it does and what each parameter is for", () => {
    const { helpers } = scanCode(`
/**
 * Keeps a value between two others.
 * @param {number} value - what to keep in
 * @param {number} min lowest it goes,
 *   on two lines
 * @param [max=1] - highest
 */
const clamp = (value, min, max = 1) => Math.min(Math.max(value, min), max)
`);
    const clamp = helpers.get("clamp");
    expect(clamp.summary).toBe("Keeps a value between two others.");
    expect(clamp.params.map((p) => p.description)).toEqual([
      "what to keep in",
      "lowest it goes, on two lines",
      "highest",
    ]);
  });

  test("a comment further up, or a plain one, belongs to nothing", () => {
    const { helpers } = scanCode(`
/** Not mine. */

const a = (x) => x
/* plain */
const b = (x) => x
`);
    expect(helpers.get("a").summary).toBe("");
    expect(helpers.get("b").summary).toBe("");
  });

  test("knows a helper that gives back a hydra chain", () => {
    const isTexture = (node, read) => /^osc\(/.test(read(node));
    const { helpers } = scanCode(
      "const carrier = () => osc(40)\nfunction wave() { return osc(10) }\nconst n = () => 3",
      { isTexture },
    );
    expect(helpers.get("carrier").returnsTexture).toBe(true);
    expect(helpers.get("wave").returnsTexture).toBe(true);
    expect(helpers.get("n").returnsTexture).toBe(false);
  });

  test("the sketch sees all of Setup's helpers, Setup only the sketch's function declarations", () => {
    const setup = scanCode("const fromSetup = (a) => a");
    const sketch = scanCode("function hoisted(a) {}\nconst later = (b) => b");
    expect([...combineScopes(sketch, setup, "setup").helpers.keys()].sort()).toEqual([
      "fromSetup",
      "hoisted",
      "later",
    ]);
    expect([...combineScopes(setup, sketch, "main").helpers.keys()].sort()).toEqual([
      "fromSetup",
      "hoisted",
    ]);
  });
});

describe("functions registered with setFunction", () => {
  test("with their inputs' names and defaults, and a texture first for combine types", () => {
    const { registered } = scanCode(`
setFunction({
  name: 'rowStretch',
  type: 'coord',
  inputs: [{ type: 'float', name: 'amount', default: -0.5 }, { type: 'float', name: 'rows' }],
  glsl: \`return _st;\`,
})
setFunction({ name: "mixIn", type: "combine", inputs: [{ name: "amount", default: 1 }], glsl: "" })
setFunction({ name: 'oops', type: 'nope', inputs: [] })
`);
    expect(registered.get("rowStretch").type).toBe("coord");
    expect(labels(registered.get("rowStretch"))).toEqual(["amount = -0.5", "rows"]);
    expect(labels(registered.get("mixIn"))).toEqual(["texture", "amount = 1"]);
    expect(registered.has("oops")).toBe(false);
  });
});

describe("the scripts the code loads", () => {
  test("in order, Setup's first, and not the ones in comments", () => {
    const main = scanCode(
      'await loadScript("https://a/1.js")\n// await loadScript("https://a/2.js")\nawait loadScript(url)\nconst m = await import("https://a/3.js")',
    );
    const setup = scanCode("await loadScript('https://a/0.js')");
    expect(main.scripts).toEqual(["https://a/1.js", "https://a/3.js"]);
    const all = ["https://a/0.js", "https://a/1.js", "https://a/3.js"];
    expect(combineScopes(main, setup, "setup").scripts).toEqual(all);
    expect(combineScopes(setup, main, "main").scripts).toEqual(all);
    expect(combineScopes(main, null).scripts).toEqual(main.scripts);
  });
});

describe("reading a comment", () => {
  test("summary lines before the tags, notes after", () => {
    const doc = readJsdoc(
      "/**\n * One.\n * Two.\n * @param ...rest - the others\n * @returns x\n */",
    );
    expect(doc.summary).toBe("One. Two.");
    expect(doc.params.get("rest")).toBe("the others");
  });
});
