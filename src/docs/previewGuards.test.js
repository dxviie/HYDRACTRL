import { describe, expect, test } from "bun:test";

import { DEVICES, installStorage, memoryStorage, refuseDevices } from "./previewGuards.js";

describe("storage for a frame that has none", () => {
  test("keeps strings the way a Storage does", () => {
    const storage = memoryStorage();
    expect(storage.getItem("a")).toBeNull();
    storage.setItem("a", 1);
    storage.setItem("b", JSON.stringify([1, 2]));
    expect(storage.getItem("a")).toBe("1");
    expect(JSON.parse(storage.getItem("b"))).toEqual([1, 2]);
    expect(storage.length).toBe(2);
    expect(storage.key(1)).toBe("b");
    expect(storage.key(2)).toBeNull();
    storage.removeItem("a");
    expect(storage.getItem("a")).toBeNull();
    storage.clear();
    expect(storage.length).toBe(0);
  });

  test("takes names as properties too", () => {
    const storage = memoryStorage();
    storage.theme = "dark";
    expect(storage.getItem("theme")).toBe("dark");
    expect(storage.theme).toBe("dark");
    expect(storage.missing).toBeUndefined();
    expect("theme" in storage).toBe(true);
    expect(Object.keys(storage)).toEqual(["theme"]);
    Reflect.deleteProperty(storage, "theme");
    expect(storage.getItem("theme")).toBeNull();
    // Its own methods stay what they are
    storage.getItem = "x";
    expect(typeof storage.getItem).toBe("function");
  });

  test("replaces storage the browser refuses, and leaves storage that works", () => {
    const real = { getItem: () => "kept" };
    // Like a window without an origin: reading localStorage throws
    const page = Object.defineProperties(
      {},
      {
        localStorage: {
          configurable: true,
          get() {
            throw new Error("SecurityError");
          },
        },
        sessionStorage: { configurable: true, value: real },
      },
    );
    installStorage(page);
    page.localStorage.setItem("a", "b");
    expect(page.localStorage.getItem("a")).toBe("b");
    expect(page.sessionStorage).toBe(real);
  });

  test("gives each kind a storage of its own", () => {
    const page = {};
    installStorage(page);
    page.localStorage.setItem("a", "local");
    expect(page.sessionStorage.getItem("a")).toBeNull();
  });
});

describe("devices a preview doesn't have", () => {
  function fakePage() {
    return {
      DOMException,
      navigator: {
        mediaDevices: { getUserMedia: async () => "stream", getDisplayMedia: async () => "screen" },
        requestMIDIAccess: async () => "midi",
      },
    };
  }

  test("refuses each request the way a browser does, and says which device", async () => {
    const page = fakePage();
    const asked = [];
    refuseDevices(page, (what) => asked.push(what));
    const { mediaDevices } = page.navigator;
    const refusals = await Promise.allSettled([
      mediaDevices.getUserMedia({ video: true, audio: false }),
      mediaDevices.getUserMedia({ audio: true }),
      mediaDevices.getDisplayMedia({ video: true }),
      page.navigator.requestMIDIAccess(),
    ]);
    expect(asked).toEqual(["camera", "microphone", "screen", "midi"]);
    expect(asked.filter((what) => !DEVICES.includes(what))).toEqual([]);
    for (const refusal of refusals) {
      expect(refusal.status).toBe("rejected");
      expect(refusal.reason.name).toBe("NotAllowedError");
      expect(refusal.reason.message).toBe("not available in the preview");
    }
  });

  test("does without what a browser doesn't have", async () => {
    expect(() => refuseDevices({})).not.toThrow();
    const page = { navigator: {} };
    refuseDevices(page);
    expect(page.navigator.mediaDevices).toBeUndefined();
    await expect(page.navigator.requestMIDIAccess()).rejects.toThrow(
      "not available in the preview",
    );
  });
});
