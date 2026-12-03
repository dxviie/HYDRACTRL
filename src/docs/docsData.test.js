import { describe, expect, test } from "bun:test";

import {
  categoriesOf,
  categoryOf,
  entryFor,
  examplesOf,
  filterCategories,
  firstAutoExample,
  signatureOf,
  signatureText,
  visibleFunctions,
} from "./docsData.js";

const data = {
  categories: {
    sources: { title: "Sources", color: "#f00", functions: ["osc", "noise"] },
    geometry: { title: "Geometry", color: "#ff0", functions: ["kaleid", "rotate"] },
    array: { title: "Array", color: "#f0f", functions: ["fast"] },
    audio: { title: "Audio", color: "#f9c", functions: ["fft", "setBins"] },
    external: { title: "External", color: "#9cf", functions: ["initCam"] },
    settings: { title: "Settings", color: "#a9f", functions: ["time", "missing"] },
  },
  functions: {
    osc: { params: [{ name: "frequency", default: "60" }], syntaxType: "source", examples: [] },
    noise: { params: [], syntaxType: "source" },
    kaleid: {
      params: [{ name: "nSides", default: "4" }],
      syntaxType: "method",
      examples: [
        { title: "camera", code: "s0.initCam()\nsrc(s0).kaleid().out()" },
        { title: "plain", code: "osc().kaleid().out()" },
      ],
    },
    rotate: { params: [], syntaxType: "method" },
    fast: { params: [{ name: "speed", default: "1" }], syntaxType: "method" },
    fft: { params: [], syntaxType: "property" },
    setBins: { params: [{ name: "bins", default: "4" }], syntaxType: "function" },
    initCam: { params: [{ name: "index", default: "0" }], syntaxType: "function" },
    time: { params: [], syntaxType: "global" },
  },
};

describe("the docs tree", () => {
  test("lists the categories in order, leaving out names without docs", () => {
    expect(categoriesOf(data).map((c) => c.key)).toEqual([
      "sources",
      "geometry",
      "array",
      "audio",
      "external",
      "settings",
    ]);
    expect(categoryOf(data, "time")?.functions).toEqual(["time"]);
    expect(categoryOf(data, "missing")).toBeNull();
  });

  test("narrows to names containing what was typed, any case", () => {
    const found = filterCategories(data, " ROT");
    expect(found.map((c) => c.key)).toEqual(["geometry"]);
    expect(found[0].functions).toEqual(["rotate"]);
    expect(filterCategories(data, "zzz")).toEqual([]);
    expect(filterCategories(data, "")).toHaveLength(6);
  });

  test("steps through the open categories only, or every match while filtering", () => {
    const all = categoriesOf(data);
    const isOpen = (key) => key === "geometry";
    expect(visibleFunctions(all, isOpen, false)).toEqual(["kaleid", "rotate"]);
    expect(visibleFunctions(filterCategories(data, "o"), isOpen, true)).toEqual([
      "osc",
      "noise",
      "rotate",
    ]);
  });

  test("finds the docs for a word under the cursor", () => {
    expect(entryFor(data, "kaleid")).toBe("kaleid");
    expect(entryFor(data, "fft")).toBe("fft");
    expect(entryFor(data, "toString")).toBeNull();
    expect(entryFor(data, "")).toBeNull();
    expect(entryFor(data, null)).toBeNull();
  });
});

describe("how a function is written", () => {
  const text = (name) => signatureText(signatureOf(data, name));

  test("sources and methods, with their defaults", () => {
    expect(text("osc")).toBe("osc(frequency = 60)");
    expect(text("kaleid")).toBe(".kaleid(nSides = 4)");
  });

  test("on what they hang off: an array, the audio, a source", () => {
    expect(text("fast")).toBe("[…].fast(speed = 1)");
    expect(text("setBins")).toBe("a.setBins(bins = 4)");
    expect(text("fft")).toBe("a.fft[band]");
    expect(text("initCam")).toBe("s0.initCam(index = 0)");
  });

  test("values are just their name", () => {
    expect(text("time")).toBe("time");
  });
});

describe("examples", () => {
  test("say what they need, and the preview starts on one that asks for nothing", () => {
    const examples = examplesOf(data, "kaleid");
    expect(examples.map((e) => e.needs)).toEqual(["camera", null]);
    expect(firstAutoExample(examples)).toBe(1);
    expect(firstAutoExample(examples.slice(0, 1))).toBe(-1);
    expect(examplesOf(data, "noise")).toEqual([]);
  });
});
