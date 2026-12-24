import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  MAX_BANDS,
  P5_URL,
  createExtensionPreview,
  frameDocument,
  usesP5,
} from "./extensionPreview.js";

/** A page that keeps the frames added to it and lets the test speak as one. */
function fakePage() {
  const listeners = new Set();
  const frames = [];
  const doc = {
    baseURI: "http://localhost:3000/app",
    createElement: (tag) => {
      const node = {
        tag,
        attributes: {},
        children: [],
        removed: false,
        setAttribute: (name, value) => {
          node.attributes[name] = value;
        },
        append: (child) => node.children.push(child),
        remove: () => {
          node.removed = true;
        },
      };
      if (tag === "iframe") {
        node.sent = [];
        node.contentWindow = {
          postMessage: (message, origin) => node.sent.push({ message, origin }),
        };
        frames.push(node);
      }
      return node;
    },
  };
  // Intervals run when the test says so
  const intervals = new Map();
  const win = {
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    setInterval: (callback) => {
      const id = intervals.size + 1;
      intervals.set(id, callback);
      return id;
    },
    clearInterval: (id) => intervals.delete(id),
    tick: () => {
      for (const callback of [...intervals.values()]) callback();
    },
  };
  const say = (frame, data) => {
    for (const listener of [...listeners]) listener({ source: frame.contentWindow, data });
  };
  return { doc, win, frames, listeners, say };
}

const fromFrame = (message) => ({ hydractrlPreview: true, ...message });

describe("frameDocument", () => {
  test("loads the preview bundle, and p5 before it only when asked", () => {
    const plain = frameDocument({ bundle: "http://localhost:3000/assets/preview.js" });
    expect(plain).toContain('<script src="http://localhost:3000/assets/preview.js"></script>');
    expect(plain).not.toContain("p5");
    const withP5 = frameDocument({ bundle: "/assets/preview.js", p5: true });
    expect(withP5.indexOf(P5_URL)).toBeGreaterThan(0);
    expect(withP5.indexOf(P5_URL)).toBeLessThan(withP5.indexOf("/assets/preview.js"));
  });

  test("can't be broken out of by the bundle's address", () => {
    const page = frameDocument({ bundle: 'x"></script><script>alert(1)</script>' });
    expect(page).not.toContain("<script>alert(1)");
  });

  test("uses the p5 the interface's own pages load", () => {
    const app = readFileSync(join(import.meta.dir, "../../public/app.html"), "utf8");
    expect(app).toContain(`src="${P5_URL}"`);
  });
});

describe("usesP5", () => {
  test("tells an example that draws with p5", () => {
    expect(usesP5("p1 = new P5()\np1.draw = () => {}")).toBe(true);
    expect(usesP5("osc(10).out()")).toBe(false);
  });
});

describe("createExtensionPreview", () => {
  test("runs an example in a frame with scripts only, and passes the result on", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const result = preview.run("osc().out()");
    const [frame] = page.frames;
    expect(frame.attributes.sandbox).toBe("allow-scripts");
    expect(frame.srcdoc).toContain("http://localhost:3000/assets/preview.js");
    expect(preview.element.children).toEqual([frame]);
    expect(frame.sent).toEqual([]);

    page.say(frame, fromFrame({ type: "ready" }));
    expect(frame.sent).toEqual([
      { message: { type: "run", id: 1, code: "osc().out()" }, origin: "*" },
    ]);
    page.say(frame, fromFrame({ type: "result", id: 1, success: true }));
    expect(await result).toEqual({ success: true, message: "", unloaded: [] });
    expect(preview.running).toBe(true);
  });

  test("passes on why an example failed", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const result = preview.run("nope()");
    page.say(page.frames[0], fromFrame({ type: "ready" }));
    page.say(
      page.frames[0],
      fromFrame({ type: "result", id: 1, success: false, message: "nope is not defined" }),
    );
    expect(await result).toEqual({ success: false, message: "nope is not defined", unloaded: [] });
  });

  test("passes on the scripts an example couldn't load", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const result = preview.run("await loadScript('https://gone.example/x.js')");
    page.say(page.frames[0], fromFrame({ type: "ready" }));
    page.say(
      page.frames[0],
      fromFrame({ type: "result", id: 1, success: true, unloaded: ["Couldn't load x.js", 7] }),
    );
    expect(await result).toEqual({
      success: true,
      message: "",
      unloaded: ["Couldn't load x.js", ""],
    });
  });

  test("listens to its own frame only, and only to the preview's messages", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const result = preview.run("osc().out()");
    const [frame] = page.frames;
    const stranger = { contentWindow: {} };
    page.say(stranger, fromFrame({ type: "ready" }));
    page.say(frame, { type: "ready" });
    expect(frame.sent).toEqual([]);
    page.say(frame, fromFrame({ type: "ready" }));
    page.say(frame, fromFrame({ type: "result", id: 7, success: true }));
    page.say(frame, fromFrame({ type: "result", id: 1, success: true }));
    expect((await result).success).toBe(true);
  });

  test("a new run replaces the frame and ends the run before it", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const first = preview.run("osc().out()");
    const second = preview.run("noise().out()");
    expect(await first).toEqual({ success: false, stopped: true });
    expect(page.frames[0].removed).toBe(true);
    expect(page.listeners.size).toBe(1);
    page.say(page.frames[1], fromFrame({ type: "ready" }));
    expect(page.frames[1].sent[0].message).toEqual({ type: "run", id: 2, code: "noise().out()" });
    page.say(page.frames[1], fromFrame({ type: "result", id: 2, success: true }));
    expect((await second).success).toBe(true);
  });

  test("stop removes the frame and stops listening", async () => {
    const page = fakePage();
    const preview = createExtensionPreview(page);
    const result = preview.run("osc().out()");
    preview.stop();
    expect(await result).toEqual({ success: false, stopped: true });
    expect(page.frames[0].removed).toBe(true);
    expect(page.listeners.size).toBe(0);
    expect(preview.running).toBe(false);
  });

  test("reports errors that come after the result, as text", async () => {
    const page = fakePage();
    const errors = [];
    const preview = createExtensionPreview({ ...page, onError: (message) => errors.push(message) });
    const result = preview.run("osc().out()");
    const [frame] = page.frames;
    page.say(frame, fromFrame({ type: "ready" }));
    page.say(frame, fromFrame({ type: "result", id: 1, success: true }));
    await result;
    page.say(frame, fromFrame({ type: "error", message: "shader didn't compile" }));
    page.say(frame, fromFrame({ type: "error", message: { toString: () => "<b>" } }));
    expect(errors).toEqual(["shader didn't compile", ""]);
  });

  test("says which device an example asked for, and nothing it doesn't know", async () => {
    const page = fakePage();
    const asked = [];
    const preview = createExtensionPreview({ ...page, onDevice: (what) => asked.push(what) });
    const result = preview.run("s0.initCam()");
    const [frame] = page.frames;
    page.say(frame, fromFrame({ type: "ready" }));
    page.say(frame, fromFrame({ type: "device", what: "camera" }));
    page.say(frame, fromFrame({ type: "device", what: "<img>" }));
    page.say(frame, fromFrame({ type: "device" }));
    page.say(frame, fromFrame({ type: "result", id: 1, success: true }));
    await result;
    page.say(frame, fromFrame({ type: "device", what: "midi" }));
    expect(asked).toEqual(["camera", "midi"]);
  });

  test("sends the sketch's audio bands to the frame while it is there", async () => {
    const page = fakePage();
    let fft = new Float32Array([0.5, 0.25, Number.NaN]);
    const preview = createExtensionPreview({ ...page, getSketchAudio: () => ({ fft }) });
    const result = preview.run("osc(() => a.fft[0]).out()");
    const [frame] = page.frames;
    page.win.tick();
    expect(frame.sent).toHaveLength(0);
    page.say(frame, fromFrame({ type: "ready" }));
    page.say(frame, fromFrame({ type: "result", id: 1, success: true }));
    await result;
    page.win.tick();
    expect(frame.sent.at(-1)).toEqual({
      message: { type: "audio", fft: [0.5, 0.25, 0] },
      origin: "*",
    });

    fft = new Array(200).fill(1);
    page.win.tick();
    expect(frame.sent.at(-1).message.fft).toHaveLength(MAX_BANDS);

    const sent = frame.sent.length;
    preview.stop();
    page.win.tick();
    expect(frame.sent).toHaveLength(sent);
  });

  test("sends no audio when the sketch has none", async () => {
    const page = fakePage();
    const preview = createExtensionPreview({ ...page, getSketchAudio: () => undefined });
    preview.run("osc().out()");
    page.say(page.frames[0], fromFrame({ type: "ready" }));
    page.win.tick();
    expect(page.frames[0].sent.map((sent) => sent.message.type)).toEqual(["run"]);
    preview.stop();
  });

  test("gives up on a frame that never says it is ready", async () => {
    const page = fakePage();
    const timers = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (callback) => {
      timers.push(callback);
      return timers.length;
    };
    try {
      const preview = createExtensionPreview(page);
      const result = preview.run("osc().out()");
      timers[0]();
      expect(await result).toEqual({ success: false, message: "the preview didn't start" });
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });
});
