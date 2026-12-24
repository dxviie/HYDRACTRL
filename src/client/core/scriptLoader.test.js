import { describe, expect, test } from "bun:test";

import {
  RETRY_AFTER,
  createScriptLoader,
  installScriptLoader,
  prepareForExtensions,
} from "./scriptLoader.js";

/** A document that records the script tags added to it; the test fires their events. */
function fakeDocument() {
  const scripts = [];
  return {
    baseURI: "http://localhost:3000/app",
    scripts,
    createElement: () => {
      const script = {
        src: "",
        removed: false,
        remove() {
          script.removed = true;
        },
      };
      return script;
    },
    head: { appendChild: (script) => scripts.push(script) },
  };
}

describe("createScriptLoader", () => {
  test("loads a URL once, however often a sketch asks for it", async () => {
    const doc = fakeDocument();
    const loadScript = createScriptLoader({ doc });
    const first = loadScript("https://example.org/lib.js");
    const second = loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(1);
    expect(doc.scripts[0].src).toBe("https://example.org/lib.js");
    doc.scripts[0].onload();
    await first;
    await second;
    await loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(1);
  });

  test("takes two spellings of one address as the same script", () => {
    const doc = fakeDocument();
    const loadScript = createScriptLoader({ doc });
    loadScript("/media/mine.js");
    loadScript("http://localhost:3000/media/mine.js");
    expect(doc.scripts).toHaveLength(1);
  });

  test("loads different URLs separately, a changed query string included", () => {
    const doc = fakeDocument();
    const loadScript = createScriptLoader({ doc });
    loadScript("https://example.org/a.js");
    loadScript("https://example.org/b.js");
    loadScript("https://example.org/a.js?v=2");
    expect(doc.scripts.map((script) => script.src)).toEqual([
      "https://example.org/a.js",
      "https://example.org/b.js",
      "https://example.org/a.js?v=2",
    ]);
  });

  test("lets the sketch go on when a download fails, and says so once", async () => {
    const doc = fakeDocument();
    const told = [];
    let time = 1000;
    const loadScript = createScriptLoader({
      doc,
      onFail: (message, url) => told.push([message, url]),
      now: () => time,
    });
    const first = loadScript("https://example.org/gone.js");
    doc.scripts[0].onerror();
    await first;
    expect(doc.scripts[0].removed).toBe(true);
    expect(told).toEqual([
      [
        "Couldn't load https://example.org/gone.js (offline, or the address is gone)",
        "https://example.org/gone.js",
      ],
    ]);

    // The next runs don't wait for it again, until some time has passed
    await loadScript("https://example.org/gone.js");
    expect(doc.scripts).toHaveLength(1);
    time += RETRY_AFTER;
    const later = loadScript("https://example.org/gone.js");
    expect(doc.scripts).toHaveLength(2);
    doc.scripts[1].onerror();
    await later;
    expect(told).toHaveLength(1);
  });

  test("loads a script that failed before once it is there, and keeps it", async () => {
    const doc = fakeDocument();
    let time = 0;
    const loadScript = createScriptLoader({ doc, now: () => time });
    const first = loadScript("https://example.org/late.js");
    doc.scripts[0].onerror();
    await first;
    time += RETRY_AFTER;
    const second = loadScript("https://example.org/late.js");
    doc.scripts[1].onload();
    await second;
    await loadScript("https://example.org/late.js");
    expect(doc.scripts).toHaveLength(2);
  });

  test("says what is wrong with a call that names no script, and adds none", async () => {
    const doc = fakeDocument();
    const told = [];
    const loadScript = createScriptLoader({ doc, onFail: (message) => told.push(message) });
    await loadScript();
    await loadScript("  ");
    await loadScript("http://");
    expect(told).toEqual([
      "loadScript needs the address of a script",
      "loadScript can't read this address: http://",
    ]);
    expect(doc.scripts).toHaveLength(0);
  });

  test("loads a script again once another hydra instance owns the globals", async () => {
    const doc = fakeDocument();
    let owner = "main";
    const loadScript = createScriptLoader({ doc, owner: () => owner });
    const first = loadScript("https://example.org/lib.js");
    doc.scripts[0].onload();
    await first;

    owner = "breakout";
    loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(2);
    loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(2);
  });
});

describe("installScriptLoader", () => {
  test("keeps the loader when hydra sets its own loadScript afterwards", () => {
    const page = {};
    const loader = () => Promise.resolve();
    installScriptLoader(page, loader);
    expect(page.loadScript).toBe(loader);
    // What hydra-synth's constructor does (a module, so strict mode, as here)
    page.loadScript = () => "hydra's";
    expect(page.loadScript).toBe(loader);
  });
});

describe("prepareForExtensions", () => {
  test("gives the page hydraSynth, Hydra and a loadScript that follows the globals' owner", () => {
    class Hydra {}
    const hydra = new Hydra();
    const doc = fakeDocument();
    const page = { document: doc, osc: "main's osc" };
    prepareForExtensions(page, hydra);
    expect(page.hydraSynth).toBe(hydra);
    expect(page.Hydra).toBe(Hydra);

    page.loadScript("https://example.org/lib.js");
    page.loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(1);
    // The breakout window's hydra installs its own globals
    page.osc = "breakout's osc";
    page.loadScript("https://example.org/lib.js");
    expect(doc.scripts).toHaveLength(2);
  });
});
