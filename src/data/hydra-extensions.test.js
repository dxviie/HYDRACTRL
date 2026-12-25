import { describe, expect, test } from "bun:test";

import { checkSketchSyntax } from "../client/core/sketchRunner.js";
import { CATALOG_GROUPS, CATALOG_SOURCE, entryId, scriptUrls } from "../docs/extensionCatalog.js";
import { callOf } from "../docs/extensionFunctions.js";
import notes from "./hydra-extensions-notes.json";
import catalog from "./hydra-extensions.json";

const entries = catalog.groups.flatMap((group) => group.entries);
const isHttps = (value) => {
  try {
    return new URL(value).protocol === "https:";
  } catch (_error) {
    return false;
  }
};

describe("the snapshot of hydra's extensions", () => {
  test("names the upstream commit it was taken at", () => {
    expect(catalog.source).toBe(CATALOG_SOURCE);
    expect(catalog.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test("holds upstream's three lists, none of them empty", () => {
    expect(catalog.groups.map(({ key, title }) => ({ key, title }))).toEqual(
      CATALOG_GROUPS.map(({ key, title }) => ({ key, title })),
    );
    expect(catalog.groups.filter((group) => group.entries.length === 0)).toEqual([]);
  });

  test("gives every entry an id of its own, made from its name", () => {
    expect(entries.filter((entry) => entry.id !== entryId(entry.name))).toEqual([]);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
  });

  test("gives every entry something to do: lines that load it, or examples", () => {
    expect(entries.filter((entry) => !entry.load && entry.examples.length === 0)).toEqual([]);
  });

  test("links to https pages only, and names thumbnails as plain files", () => {
    const links = entries.flatMap((entry) =>
      [entry.documentation, entry.www].filter((link) => link !== undefined),
    );
    expect(links.filter((link) => !isHttps(link))).toEqual([]);
    const thumbnails = entries.map((entry) => entry.thumbnail).filter(Boolean);
    expect(thumbnails.filter((file) => !/^[\w.-]+$/.test(file))).toEqual([]);
  });

  test("holds load lines and examples that parse as sketches", () => {
    const broken = entries.flatMap((entry) =>
      [entry.load, ...entry.examples]
        .filter((code) => code !== undefined)
        .map((code) => [entry.id, checkSketchSyntax({ main: code })])
        .filter(([, problem]) => problem !== null),
    );
    expect(broken).toEqual([]);
  });

  test("loads scripts over https only", () => {
    const urls = entries.flatMap((entry) =>
      scriptUrls([entry.load ?? "", ...entry.examples].join("\n")),
    );
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((url) => !isHttps(url))).toEqual([]);
  });
});

describe("the functions recorded with the extensions", () => {
  const withFunctions = entries.filter((entry) => entry.functions);
  const all = withFunctions.flatMap((entry) => entry.functions.map((fn) => ({ entry, fn })));

  test("are of extensions only, not of libraries, examples or broken entries", () => {
    const extensions = catalog.groups.find((group) => group.key === "extensions").entries;
    expect(withFunctions.filter((entry) => !extensions.includes(entry))).toEqual([]);
    expect(withFunctions.filter((entry) => notes[entry.id]?.broken)).toEqual([]);
    expect(withFunctions.length).toBeGreaterThan(10);
  });

  test("have a name of their own in their entry, and say where they go", () => {
    const kinds = ["source", "chain", "input", "output", "global"];
    const types = ["src", "coord", "color", "combine", "combineCoord", undefined];
    const wrong = all.filter(
      ({ fn }) =>
        !/^[A-Za-z$][\w$]*$/.test(fn.name) ||
        !kinds.includes(fn.kind) ||
        !types.includes(fn.type) ||
        (fn.type === "src" && fn.kind !== "source"),
    );
    expect(wrong).toEqual([]);
    for (const entry of withFunctions) {
      const names = entry.functions.map((fn) => fn.name);
      expect([entry.id, new Set(names).size]).toEqual([entry.id, names.length]);
    }
  });

  test("have parameters when they are declared, and only then", () => {
    expect(all.filter(({ fn }) => Boolean(fn.type) !== Array.isArray(fn.params))).toEqual([]);
    const params = all.flatMap(({ fn }) => fn.params ?? []);
    expect(params.filter((param) => typeof param.name !== "string" || !param.name)).toEqual([]);
  });

  test("make calls that parse", () => {
    const broken = all.filter(({ fn }) => {
      const call = callOf(fn);
      return checkSketchSyntax({ main: call.startsWith(".") ? `osc()${call}` : call }) !== null;
    });
    expect(broken).toEqual([]);
  });
});

describe("our notes on the extensions", () => {
  test("are about entries the snapshot has", () => {
    const ids = new Set(entries.map((entry) => entry.id));
    expect(Object.keys(notes).filter((id) => !ids.has(id))).toEqual([]);
  });

  test("are a short line each, marked when the entry doesn't work here", () => {
    for (const [id, note] of Object.entries(notes)) {
      const known = ["text", "broken", "functions"];
      expect(Object.keys(note).filter((key) => !known.includes(key))).toEqual([]);
      if (!note.functions) expect([id, typeof note.text]).toEqual([id, "string"]);
      if ("text" in note) {
        expect(note.text.length).toBeGreaterThan(0);
        expect(note.text.length).toBeLessThanOrEqual(140);
      }
      if ("broken" in note) expect(note.broken).toBe(true);
    }
  });

  test("name plain functions the snapshot has", () => {
    for (const [id, note] of Object.entries(notes)) {
      const kept = entries.find((entry) => entry.id === id)?.functions ?? [];
      const globals = kept.filter((fn) => fn.kind === "global").map((fn) => fn.name);
      expect([id, globals]).toEqual([id, note.functions ?? []]);
    }
  });
});
