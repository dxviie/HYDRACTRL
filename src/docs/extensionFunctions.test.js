import { describe, expect, test } from "bun:test";

import hydraData from "../data/hydra-functions.json";
import {
  addedFunctions,
  argsOf,
  callOf,
  describeFunctions,
  entryWithFunction,
  exampleUsing,
  groupFunctions,
  loadedEntries,
} from "./extensionFunctions.js";

const recorded = (more = {}) => ({
  definitions: [],
  chain: [],
  input: [],
  output: [],
  globals: [],
  ...more,
});
const amount = { name: "amount", type: "float", default: 1 };

describe("what an extension adds, from what was recorded", () => {
  test("declared functions, with hydra's own first input as the texture", () => {
    const { functions } = describeFunctions(
      recorded({
        definitions: [
          {
            name: "checker",
            type: "src",
            inputs: [{ name: "repeats", type: "float", default: 10 }],
          },
          { name: "sepia", type: "color", inputs: [amount] },
          { name: "coldot", type: "combine", inputs: [{ name: "color", type: "vec4" }, amount] },
        ],
        chain: [{ name: "sepia" }, { name: "coldot" }],
        globals: ["checker"],
      }),
    );
    expect(functions).toEqual([
      {
        name: "checker",
        kind: "source",
        type: "src",
        params: [{ name: "repeats", type: "float", default: 10 }],
      },
      { name: "sepia", kind: "chain", type: "color", params: [amount] },
      {
        name: "coldot",
        kind: "chain",
        type: "combine",
        params: [{ name: "texture", type: "texture" }, amount],
      },
    ]);
  });

  test("a method made around a private definition, or the same under another name", () => {
    const { functions } = describeFunctions(
      recorded({
        definitions: [
          { name: "_mod", type: "combine", inputs: [{ name: "color", type: "vec4" }] },
          {
            name: "_mod_single",
            type: "color",
            inputs: [{ name: "_in", type: "float", default: 1 }],
          },
          { name: "_hidden", type: "color", inputs: [] },
        ],
        chain: [
          { name: "_mod" },
          { name: "_mod_single" },
          { name: "_hidden" },
          { name: "mod" },
          { name: "amp", sameAs: "_mod_single" },
        ],
      }),
    );
    expect(functions.map((fn) => [fn.name, argsOf(fn)])).toEqual([
      ["mod", "texture"],
      ["amp", "in = 1"],
    ]);
  });

  test("plain functions by name, and of the globals only the picked ones", () => {
    const { functions, missing } = describeFunctions(
      recorded({
        chain: [{ name: "twirl" }],
        input: ["initGif", "_load"],
        output: ["clear"],
        globals: ["note", "helper"],
      }),
      ["note", "gone"],
    );
    expect(functions).toEqual([
      { name: "twirl", kind: "chain" },
      { name: "initGif", kind: "input" },
      { name: "clear", kind: "output" },
      { name: "note", kind: "global" },
    ]);
    expect(missing).toEqual(["gone"]);
  });
});

describe("how a function is written", () => {
  const params = [
    { name: "texture", type: "texture" },
    amount,
    { name: "tint", type: "vec4", default: [1, 0, 0] },
  ];

  test("its parameters with their defaults, or that it doesn't say", () => {
    expect(argsOf({ kind: "chain", params })).toBe("texture, amount = 1, tint = [1,0,0]");
    expect(argsOf({ kind: "chain", params: [] })).toBe("");
    expect(argsOf({ kind: "global" })).toBe("…");
  });

  test("a call that runs as it is", () => {
    expect(callOf({ name: "coldot", kind: "chain", params })).toBe(".coldot(osc(), 1, [1,0,0])");
    expect(callOf({ name: "initGif", kind: "input" })).toBe("s0.initGif()");
    expect(callOf({ name: "clear", kind: "output" })).toBe("o0.clear()");
    expect(callOf({ name: "note", kind: "global" })).toBe("note()");
  });
});

const entry = (id, more) => ({ id, name: id, author: "", examples: [], ...more });
const pattern = entry("pattern", {
  load: 'await loadScript("https://cdn.example/gh/a/b@latest/pattern.js")',
  examples: [
    "// rings(3)\nosc().brick().out()",
    'await loadScript("https://old.example/pattern.js")\nbrick().rings(2).out()',
  ],
  functions: [
    { name: "rings", kind: "source", type: "src", params: [] },
    { name: "brick", kind: "source", type: "src", params: [] },
    { name: "clear", kind: "output" },
  ],
});
const soft = entry("soft", {
  load: 'await loadScript("https://cdn.example/npm/@who/soft@1.2.0/soft.js")',
  functions: [
    { name: "rings", kind: "source", type: "src", params: [amount] },
    { name: "blurry", kind: "chain", type: "color", params: [] },
  ],
});
const catalog = { groups: [{ key: "extensions", entries: [pattern, soft] }] };
const PATTERN = "https://cdn.example/gh/a/b@latest/pattern.js";
const SOFT = "https://cdn.example/npm/@who/soft@1.2.0/soft.js";

describe("what the panel shows", () => {
  test("lists them under hydra's categories, the untyped ones after", () => {
    const groups = groupFunctions(pattern, hydraData.categories);
    expect(groups.map(({ title, functions }) => [title, functions.length])).toEqual([
      ["sources", 2],
      ["on an output", 1],
    ]);
    expect(groups[0].color).toBe(hydraData.categories.sources.color);
    expect(groups[1].color).toBeNull();
  });

  test("finds the example that calls one, not a comment or another kind of call", () => {
    const [rings, brick] = pattern.functions;
    expect(exampleUsing(pattern, brick)).toBe(1);
    expect(exampleUsing(pattern, rings)).toBe(-1);
    expect(exampleUsing(pattern, { name: "rings", kind: "chain" })).toBe(1);
  });
});

describe("the extensions a sketch loads", () => {
  test("goes by address, whatever the version, and by an example's own", () => {
    const ids = (...urls) => loadedEntries(catalog, urls).map(({ id }) => id);
    expect(ids(PATTERN)).toEqual(["pattern"]);
    expect(ids("https://cdn.example/gh/a/b@2.1/pattern.js")).toEqual(["pattern"]);
    expect(ids("https://cdn.example/npm/@who/soft/soft.js")).toEqual(["soft"]);
    expect(ids("https://old.example/pattern.js")).toEqual(["pattern"]);
    expect(ids("https://cdn.example/gh/a/b@latest/other.js")).toEqual([]);
    expect(ids(PATTERN, SOFT, PATTERN)).toEqual(["soft", "pattern"]);
  });

  test("puts each function where it goes; of two the last one loaded counts", () => {
    const added = addedFunctions(catalog, [PATTERN, SOFT]);
    expect([...added.start.keys()].sort()).toEqual(["brick", "rings"]);
    expect([...added.chain.keys()]).toEqual(["blurry"]);
    expect([...added.output.keys()]).toEqual(["clear"]);
    expect(added.start.get("rings")).toMatchObject({ entry: { id: "soft" }, also: ["pattern"] });
    const turned = addedFunctions(catalog, [SOFT, PATTERN]);
    expect(turned.start.get("rings").entry.id).toBe("pattern");
  });

  test("finds an extension by a function's name", () => {
    expect(entryWithFunction(catalog, "blurry").id).toBe("soft");
    expect(entryWithFunction(catalog, "osc")).toBeNull();
  });
});
