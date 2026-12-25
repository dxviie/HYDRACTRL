import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";

import {
  ARRAY_METHODS,
  AUDIO_MEMBERS,
  SCRIPTS,
  SOURCE_INITS,
  callInsertion,
  completionPlace,
  deleteWrittenPair,
  hydraCompletionSource,
  otherTab,
  overtype,
  scriptInsertion,
  signatureAt,
  writtenParens,
} from "./hydraCompletion.js";

// "|" marks the cursor; `other` is the tab not shown, `{ tab, code }`
function stateAt(code, other = null) {
  const pos = code.indexOf("|");
  const doc = code.slice(0, pos) + code.slice(pos + 1);
  const extensions = [javascript(), writtenParens, otherTab.of(() => other)];
  return { state: EditorState.create({ doc, extensions }), pos };
}

async function complete(code, explicit = false, other = null) {
  const { state, pos } = stateAt(code, other);
  const result = await hydraCompletionSource(new CompletionContext(state, pos, explicit));
  return result && { ...result, labels: result.options.map((o) => o.label) };
}

describe("what is offered where the cursor is", () => {
  test("after a chain's dot, what chains take, and no sources", async () => {
    const result = await complete("osc(10).|");
    expect(result.labels).toContain("kaleid");
    expect(result.labels).toContain("modulateRotate");
    expect(result.labels).toContain("out");
    expect(result.labels).not.toContain("osc");
    expect(result.labels).not.toContain("fast");
    expect(result.labels).not.toContain("setBins");
  });

  test("the list opens on a bare dot, and replaces what is typed after it", async () => {
    expect((await complete("noise().|")).from).toBe(8);
    expect((await complete("noise().ka|")).from).toBe(8);
  });

  test("further down a chain, across lines", async () => {
    const result = await complete("osc(10)\n  .rotate(0.2)\n  .|");
    expect(result.labels).toContain("color");
  });

  test("after a., the sound", async () => {
    expect((await complete("a.|")).labels.sort()).toEqual([...AUDIO_MEMBERS].sort());
    expect((await complete("a.se|")).labels).toContain("setBins");
  });

  test("after s0., the ways to open an input", async () => {
    expect((await complete("s2.|")).labels.sort()).toEqual([...SOURCE_INITS].sort());
  });

  test("after an array, its helpers, also once one is applied", async () => {
    expect((await complete("[1, 2].|")).labels.sort()).toEqual([...ARRAY_METHODS].sort());
    expect((await complete("[1, 2].fast(1).|")).labels.sort()).toEqual([...ARRAY_METHODS].sort());
  });

  test("nothing after an output's dot or a finished chain", async () => {
    expect(await complete("o0.|")).toBeNull();
    expect(await complete("osc().out().|")).toBeNull();
  });

  test("after Math., JavaScript's own maths", async () => {
    const result = await complete("osc(() => Math.si|");
    expect(result.labels).toContain("sin");
    expect(result.labels).not.toContain("kaleid");
  });

  test("at the start of a line, what starts one, not what goes after a dot", async () => {
    const result = await complete("ka|");
    expect(result.labels).toContain("osc");
    expect(result.labels).toContain("time");
    expect(result.labels).toContain("render");
    expect(result.labels).toContain("o0");
    expect(result.labels).not.toContain("kaleid");
    expect(result.labels).not.toContain("fast");
  });

  test("HYDRACTRL's own XY pad values, written as they are", async () => {
    const result = await complete("osc(() => na|");
    expect(result.labels).toContain("nanoX");
    expect(result.labels).toContain("nanoY");
    expect(result.options.find((o) => o.label === "nanoX").apply).toBeUndefined();
  });

  test("names the sketch made itself", async () => {
    const result = await complete("const wobble = 3\nosc(wo|");
    expect(result.labels).toContain("wobble");
  });

  test("inside out( and render(, the outputs", async () => {
    expect((await complete("osc().out(o|")).labels).toEqual(["o0", "o1", "o2", "o3"]);
    expect((await complete("render(|", true)).labels).toEqual(["o0", "o1", "o2", "o3"]);
  });

  test("a function that takes a texture puts textures first", async () => {
    const result = await complete("osc().modulate(n|");
    const noise = result.options.find((o) => o.label === "noise");
    const time = result.options.find((o) => o.label === "time");
    const o1 = result.options.find((o) => o.label === "o1");
    expect(noise.boost).toBeGreaterThan(time.boost);
    expect(o1.boost).toBeGreaterThan(time.boost);
    expect(completionPlace(stateAt("src(|").state, 4).kind).toBe("texture");
  });

  test('in .ease("…"), the easings', async () => {
    const result = await complete('[0, 1].ease("ease|")');
    expect(result.labels).toContain("easeInOutCubic");
    expect(result.from).toBe(13);
  });

  test("nothing in comments, other strings or numbers", async () => {
    expect(await complete("// use mod|")).toBeNull();
    expect(await complete("osc().out() /* ka| */")).toBeNull();
    expect(await complete('const name = "ka|"')).toBeNull();
    expect(await complete("osc(10.|")).toBeNull();
  });

  test("an empty argument opens nothing until asked", async () => {
    expect(await complete("osc(10, |")).toBeNull();
    expect((await complete("osc(10, |", true)).labels).toContain("time");
  });
});

describe("how a suggestion is written", () => {
  test("functions as name() with the cursor inside, values as they are", async () => {
    const result = await complete("osc().|");
    const kaleid = result.options.find((o) => o.label === "kaleid");
    expect(typeof kaleid.apply).toBe("function");
    const top = await complete("ti|");
    expect(top.options.find((o) => o.label === "time").apply).toBe("time");
    expect((await complete("a.|")).options.find((o) => o.label === "fft").apply).toBe("fft");
  });

  test("name() goes in with the cursor between the brackets", () => {
    const { state } = stateAt("osc().ka|");
    const spec = callInsertion(state, "kaleid", 6, 8);
    const next = state.update(spec).state;
    expect(next.doc.toString()).toBe("osc().kaleid()");
    expect(next.selection.main.head).toBe(13);
  });

  test("only the name when a bracket already follows", () => {
    const { state } = stateAt("osc().ka|(4)");
    const next = state.update(callInsertion(state, "kaleid", 6, 8)).state;
    expect(next.doc.toString()).toBe("osc().kaleid(4)");
    expect(next.selection.main.head).toBe(13);
  });

  test("a ) typed in front of the written one steps over it", () => {
    const { state } = stateAt("osc().ka|");
    let next = state.update(callInsertion(state, "kaleid", 6, 8)).state;
    next = next.update({ changes: { from: 13, insert: "4" }, selection: { anchor: 14 } }).state;
    const spec = overtype(next, 14);
    expect(spec).not.toBeNull();
    next = next.update(spec).state;
    expect(next.doc.toString()).toBe("osc().kaleid(4)");
    expect(next.selection.main.head).toBe(15);
  });

  test("a ) the person typed is never stepped over", () => {
    const { state, pos } = stateAt("osc(|)");
    expect(overtype(state, pos)).toBeNull();
  });

  test("Backspace in an empty written () takes both", () => {
    const { state } = stateAt("osc().ka|");
    const next = state.update(callInsertion(state, "kaleid", 6, 8)).state;
    const after = next.update(deleteWrittenPair(next, 13)).state;
    expect(after.doc.toString()).toBe("osc().kaleid");
  });

  test("the written ) is forgotten once the cursor leaves its line", () => {
    const { state } = stateAt("osc().ka|\n");
    let next = state.update(callInsertion(state, "kaleid", 6, 8)).state;
    next = next.update({ selection: { anchor: next.doc.length } }).state;
    next = next.update({ selection: { anchor: 13 } }).state;
    expect(overtype(next, 13)).toBeNull();
  });
});

describe("extensions in loadScript(", () => {
  const COLOR = "https://metagrowing.org/extra-shaders-for-hydra/lib-color.js";
  // The document after the suggestion for `url` is accepted, "|" at the cursor
  function accept(code, url = COLOR) {
    const { state, pos } = stateAt(code);
    const place = completionPlace(state, pos);
    const next = state.update(scriptInsertion(state, url, place, place.from, pos)).state;
    const head = next.selection.main.head;
    return `${next.sliceDoc(0, head)}|${next.sliceDoc(head)}`;
  }

  test("offers loadScript where a line starts", async () => {
    const result = await complete("loadS|");
    const option = result.options.find((o) => o.label === "loadScript");
    expect(option.detail).toBe("(url)");
    expect(option.info).toContain("extensions");
    expect((await complete("osc().loadS|")).labels).not.toContain("loadScript");
  });

  test("offers the extensions by name as soon as its brackets open", async () => {
    const result = await complete("await loadScript(|");
    expect(result.labels).toEqual(SCRIPTS.map((script) => script.name));
    expect(result.labels).toContain("Color manipulation");
    expect(result.labels).toContain("hydra-blend");
    expect(result.labels).toContain("Tone.js");
    const color = result.options.find((o) => o.label === "Color manipulation");
    expect(color.detail).toBe("metagrowing.org");
    expect(color.info).toContain("Thomas Jourdan");
    expect(color.section.name).toBe("extensions");
    expect(result.options.find((o) => o.label === "Tone.js").section.name).toBe(
      "external libraries",
    );
  });

  test("leaves out what loadScript can't load: modules, and entries without a script", async () => {
    const { labels } = await complete("await loadScript(|");
    expect(labels).not.toContain("hydra-vertex");
    expect(labels).not.toContain("Three.js");
    expect(labels).not.toContain("p5.js");
    expect(SCRIPTS.filter((script) => !script.url.startsWith("https://"))).toEqual([]);
  });

  test("passes on our note on an extension", async () => {
    const { options } = await complete("await loadScript(|");
    expect(options.find((o) => o.label === "hydra-superdirt").info).toContain("SuperDirt");
  });

  test("says when an extension needs more than its script", async () => {
    const { options } = await complete("await loadScript(|");
    expect(options.find((o) => o.label === "hydra-strudel").info).toContain("more lines");
    expect(options.find((o) => o.label === "hydra-blend").info).not.toContain("more lines");
  });

  test("offers them inside its string too, and matches names with spaces", async () => {
    const result = await complete('await loadScript("color man|")');
    expect(result.from).toBe(18);
    expect(result.labels).toContain("Color manipulation");
    expect(result.validFor.test("color man")).toBe(true);
    expect((await complete("await loadScript(`|`)")).labels).toContain("hydra-blend");
    expect((await complete("await loadScript('|")).labels).toContain("hydra-blend");
  });

  test("only for the address, and only for loadScript itself", async () => {
    expect(await complete('await loadScript("a.js", "|")')).toBeNull();
    expect(await complete('await loadScript("a.js"|)')).toBeNull();
    expect(await complete('loader.loadScript("|")')).toBeNull();
    expect(await complete('fetch("|")')).toBeNull();
    expect((await complete("loadScript(x, |", true)).labels).not.toContain("hydra-blend");
  });

  test("a sketch's own loadScript helper keeps its brackets to itself", async () => {
    const result = await complete("function loadScript(name) {}\nloadScript(|", true);
    expect(result.labels).not.toContain("hydra-blend");
  });

  test("writes the address as a string where there was none", () => {
    expect(accept("await loadScript(|)")).toBe(`await loadScript("${COLOR}"|)`);
    expect(accept("await loadScript(col|)")).toBe(`await loadScript("${COLOR}"|)`);
    expect(accept("await loadScript(|")).toBe(`await loadScript("${COLOR}"|`);
  });

  test("writes it in the string the cursor is in, in place of all its text", () => {
    expect(accept('await loadScript("|")')).toBe(`await loadScript("${COLOR}"|)`);
    expect(accept('await loadScript("col|")')).toBe(`await loadScript("${COLOR}"|)`);
    expect(accept('await loadScript("col|or stuff")\nosc().out()')).toBe(
      `await loadScript("${COLOR}"|)\nosc().out()`,
    );
    expect(accept("await loadScript('https://old.example/x.js|')")).toBe(
      `await loadScript('${COLOR}'|)`,
    );
  });

  test("closes a string that was left open", () => {
    expect(accept('await loadScript("col|')).toBe(`await loadScript("${COLOR}"|`);
    expect(accept("await loadScript('|\nosc().out()")).toBe(
      `await loadScript('${COLOR}'|\nosc().out()`,
    );
  });
});

describe("the parameter hint", () => {
  const at = (code) => {
    const { state, pos } = stateAt(code);
    const hint = signatureAt(state, pos);
    return hint && { name: hint.name, index: hint.index, current: hint.params[hint.index]?.name };
  };

  test("names the function and the parameter the cursor is on", () => {
    expect(at("osc(|")).toEqual({ name: "osc", index: 0, current: "frequency" });
    expect(at("osc(10, |")).toEqual({ name: "osc", index: 1, current: "sync" });
    expect(at("osc(10, 0.1, 1|)")).toEqual({ name: "osc", index: 2, current: "offset" });
  });

  test("for methods, audio and arrays too", () => {
    expect(at("osc().kaleid(|)").name).toBe("kaleid");
    expect(at("a.setBins(|").name).toBe("setBins");
    expect(at("[1, 2].ease(|").name).toBe("ease");
    expect(at("osc().out(|").name).toBe("out");
  });

  test("a function inside an argument belongs to the hydra call around it", () => {
    expect(at("osc(10, () => Math.sin(time|")).toEqual({ name: "osc", index: 1, current: "sync" });
  });

  test("a nested hydra call wins", () => {
    expect(at("osc().modulate(noise(3, |)").name).toBe("noise");
  });

  test("nothing outside brackets or after the call closes", () => {
    expect(at("osc|")).toBeNull();
    expect(at("osc(10)|")).toBeNull();
    expect(at("foo(|")).toBeNull();
  });
});

describe("the sketch's own functions", () => {
  const SETUP = {
    tab: "setup",
    code: `/**
 * Keeps a value between two others.
 * @param value - what to keep in
 * @param min - lowest it goes
 */
const clamp = (value, min, max) => Math.min(Math.max(value, min), max)
const carrier = () => osc(40)
const sum = (first, ...rest) => rest.reduce((a, b) => a + b, first)
setFunction({ name: "rowStretch", type: "coord", inputs: [{ name: "amount", default: 0.5 }] })
setFunction({ name: "plasma", type: "src", inputs: [{ name: "scale", default: 3 }] })
`,
  };
  const hint = (code, other = SETUP) => {
    const { state, pos } = stateAt(code, other);
    const found = signatureAt(state, pos);
    return (
      found && {
        name: found.name,
        current: found.params[found.index]?.label,
        about: found.params[found.index]?.description,
        summary: found.summary,
      }
    );
  };

  test("the hint shows a Setup helper in the sketch, with its comment", () => {
    expect(hint("clamp(0.5, |")).toEqual({
      name: "clamp",
      current: "min",
      about: "lowest it goes",
      summary: "Keeps a value between two others.",
    });
  });

  test("a helper's last rest parameter takes every further argument", () => {
    expect(hint("sum(1, 2, 3, |").current).toBe("...rest");
  });

  test("a helper declared in the open tab counts too, before it runs", () => {
    expect(hint("const wobble = (speed, depth) => 1\nwobble(1, |", null).current).toBe("depth");
  });

  test("a helper that gives back a chain takes chain methods", async () => {
    expect(hint("carrier().diff(|").name).toBe("diff");
    expect((await complete("carrier().|", false, SETUP)).labels).toContain("kaleid");
  });

  test("functions registered with setFunction, as sources and on a chain", async () => {
    expect(hint("plasma(|")).toMatchObject({ name: "plasma", current: "scale = 3" });
    expect(hint("osc().rowStretch(|")).toMatchObject({
      name: "rowStretch",
      current: "amount = 0.5",
    });
    expect((await complete("osc().row|", false, SETUP)).labels).toContain("rowStretch");
    expect((await complete("pla|", false, SETUP)).labels).toContain("plasma");
  });

  test("helpers are suggested with their parameters, and written as calls", async () => {
    const result = await complete("cla|", false, SETUP);
    const clamp = result.options.find((o) => o.label === "clamp");
    expect(clamp.detail).toBe("(value, min, max)");
    expect(clamp.info).toContain("Keeps a value between two others.");
    expect(typeof clamp.apply).toBe("function");
    expect(result.labels.filter((label) => label === "clamp")).toHaveLength(1);
  });

  test("a helper named like a hydra function wins", () => {
    expect(hint("function shape(points) {}\nshape(|", null).current).toBe("points");
  });

  test("Setup sees only the sketch's function declarations", () => {
    const sketch = { tab: "main", code: "function hoisted(a, b) {}\nconst later = (c) => c" };
    expect(hint("hoisted(1, |", sketch).current).toBe("b");
    expect(hint("later(|", sketch)).toBeNull();
  });
});
