import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { OUTPUT_WINDOW_SIZE, createOutputWindow, placementSignature } from "./outputWindow.js";
import { validateSettings } from "./settings.js";

const silentLog = { info() {}, warn() {}, error() {} };

/** Timers that run at once: the tests see saves and reloads straight away. */
const immediateTimers = {
  setTimeout(fn) {
    fn();
    return 0;
  },
  clearTimeout() {},
};

let nextContentsId = 100;

class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width,
      height: options.height,
    };
    this.calls = [];
    this.loaded = [];
    this.webContents = new EventEmitter();
    this.webContents.id = nextContentsId++;
  }
  isDestroyed() {
    return this.destroyed;
  }
  loadFile(path) {
    this.loaded.push(path);
    return Promise.resolve();
  }
  setBounds(bounds) {
    this.bounds = { ...bounds };
    this.calls.push(["setBounds", bounds]);
  }
  getBounds() {
    return { ...this.bounds };
  }
  setAlwaysOnTop(...args) {
    this.calls.push(["setAlwaysOnTop", ...args]);
  }
  setFullScreen(value) {
    this.calls.push(["setFullScreen", value]);
  }
  show() {
    this.calls.push(["show"]);
  }
  showInactive() {
    this.calls.push(["showInactive"]);
  }
  /** The person or the app closing it. */
  close() {
    if (this.destroyed) return;
    this.emit("close", { preventDefault() {} });
    this.destroyed = true;
    this.emit("closed");
  }
  /** Press a key on the page. */
  press(key) {
    const event = {
      prevented: false,
      preventDefault() {
        event.prevented = true;
      },
    };
    this.webContents.emit("before-input-event", event, { type: "keyDown", key });
    return event.prevented;
  }
}

const laptop = {
  id: 1,
  label: "Built-in Retina Display",
  internal: true,
  scaleFactor: 2,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
};
const projector = {
  id: 2,
  label: "EPSON PJ",
  internal: false,
  scaleFactor: 1,
  bounds: { x: 1512, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1512, y: 25, width: 1920, height: 1055 },
};

class FakeScreen extends EventEmitter {
  constructor(displays) {
    super();
    this.displays = displays;
  }
  getAllDisplays() {
    return this.displays;
  }
  getPrimaryDisplay() {
    return this.displays[0];
  }
  getDisplayMatching() {
    return this.displays[0];
  }
  /** Plug a display in or out. */
  set(displays) {
    this.displays = displays;
    this.emit(displays.length > 1 ? "display-added" : "display-removed");
  }
}

function setup({ platform = "darwin", available = true, settings = {}, stored = null } = {}) {
  const windows = [];
  const screen = new FakeScreen([laptop, projector]);
  const framesWanted = [];
  const userChanges = [];
  const saved = [];
  let current = validateSettings({ outputWindow: settings }).outputWindow;
  const interfaceWindow = new FakeWindow({ width: 1440, height: 900 });
  const timers = immediateTimers;
  const outputWindow = createOutputWindow({
    BrowserWindow: class extends FakeWindow {
      constructor(options) {
        super(options);
        windows.push(this);
      }
    },
    screen,
    platform,
    preloadPath: "/app/preload/output-window.cjs",
    rendererDir: "/app/renderer",
    iconPath: "/app/icon.png",
    boundsStore: { load: () => stored ?? { ...OUTPUT_WINDOW_SIZE }, save: (b) => saved.push(b) },
    log: silentLog,
    getSettings: () => current,
    isAvailable: () => available,
    getInterfaceWindow: () => interfaceWindow,
    onFramesWanted: (contents) => framesWanted.push(contents),
    onUserChange: (partial) => {
      userChanges.push(partial);
      current = validateSettings(
        { outputWindow: partial },
        { ...validateSettings({}), outputWindow: current },
      ).outputWindow;
      outputWindow.apply();
    },
    timers,
  });
  const change = (partial) => {
    current = validateSettings(
      { outputWindow: partial },
      { ...validateSettings({}), outputWindow: current },
    ).outputWindow;
    outputWindow.apply();
  };
  return { outputWindow, windows, screen, framesWanted, userChanges, saved, change };
}

const fullscreenOnProjector = { mode: "fullscreen", displayId: "2", displayName: "EPSON PJ" };

describe("output window", () => {
  test("stays closed while it is off, or while there is no output to show", () => {
    const off = setup();
    off.outputWindow.apply();
    expect(off.windows).toHaveLength(0);
    expect(off.outputWindow.getStatus()).toMatchObject({ open: false, mode: "off" });

    const unavailable = setup({ available: false, settings: { mode: "windowed" } });
    unavailable.outputWindow.apply();
    expect(unavailable.windows).toHaveLength(0);
  });

  test("opens in a window with the frame-receiving page, where it was last", () => {
    const { outputWindow, windows } = setup({
      settings: { mode: "windowed" },
      stored: { x: 100, y: 120, width: 640, height: 360 },
    });
    outputWindow.apply();
    expect(windows).toHaveLength(1);
    const [win] = windows;
    expect(win.options).toMatchObject({
      x: 100,
      y: 120,
      width: 640,
      height: 360,
      fullscreenable: false,
      backgroundColor: "#000000",
    });
    expect(win.options.webPreferences).toMatchObject({
      preload: "/app/preload/output-window.cjs",
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    });
    // join(): Windows writes the path with backslashes
    expect(win.loaded).toEqual([join("/app/renderer", "output-window.html")]);
    win.emit("ready-to-show");
    expect(win.calls).toContainEqual(["show"]);
    expect(outputWindow.getStatus()).toMatchObject({ open: true, mode: "windowed" });
  });

  test("fills the chosen display on macOS, above the menu bar, without taking the keyboard", () => {
    const { outputWindow, windows } = setup({ settings: fullscreenOnProjector });
    outputWindow.apply();
    const [win] = windows;
    expect(win.options).toMatchObject({
      ...projector.bounds,
      frame: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
    });
    expect(win.calls).toContainEqual(["setAlwaysOnTop", true, "screen-saver"]);
    win.emit("ready-to-show");
    expect(win.calls).toContainEqual(["showInactive"]);
    expect(win.calls.some(([name]) => name === "setFullScreen")).toBe(false);
    expect(outputWindow.getStatus()).toMatchObject({
      open: true,
      mode: "fullscreen",
      display: { id: "2", name: "EPSON PJ" },
    });
  });

  test("uses the system's fullscreen on Windows, on the chosen monitor", () => {
    const { outputWindow, windows } = setup({ platform: "win32", settings: fullscreenOnProjector });
    outputWindow.apply();
    const [win] = windows;
    expect(win.calls).toContainEqual(["setBounds", projector.bounds]);
    win.emit("ready-to-show");
    expect(win.calls).toContainEqual(["setFullScreen", true]);
    expect(win.calls.some(([name]) => name === "setAlwaysOnTop")).toBe(false);
  });

  test("takes the keyboard when it covers the interface's own display, so Esc works", () => {
    const { outputWindow, windows } = setup({
      settings: { mode: "fullscreen", displayId: "1", displayName: "Built-in Retina Display" },
    });
    outputWindow.apply();
    windows[0].emit("ready-to-show");
    expect(windows[0].calls).toContainEqual(["show"]);
  });

  test("Esc leaves fullscreen for a window; closing it switches it off", () => {
    const { outputWindow, windows, userChanges } = setup({ settings: fullscreenOnProjector });
    outputWindow.apply();
    expect(windows[0].press("Escape")).toBe(true);
    expect(userChanges).toEqual([{ mode: "windowed" }]);
    // A new window without a frame of its own: the old one is closed by the app
    expect(windows).toHaveLength(2);
    expect(windows[0].destroyed).toBe(true);
    expect(windows[1].options.frame).toBeUndefined();
    expect(userChanges).toHaveLength(1);

    // Esc in a window does nothing
    expect(windows[1].press("Escape")).toBe(false);
    windows[1].close();
    expect(userChanges).toEqual([{ mode: "windowed" }, { mode: "off" }]);
    expect(outputWindow.getStatus().open).toBe(false);
  });

  test("goes to a window while its display is unplugged and back when it returns", () => {
    const { outputWindow, windows, screen } = setup({ settings: fullscreenOnProjector });
    outputWindow.apply();
    screen.set([laptop]);
    expect(windows).toHaveLength(2);
    expect(windows[1].options.frame).toBeUndefined();
    expect(outputWindow.getStatus()).toMatchObject({ mode: "windowed", missing: true });

    screen.set([laptop, projector]);
    expect(windows).toHaveLength(3);
    expect(windows[2].options.frame).toBe(false);
    expect(outputWindow.getStatus()).toMatchObject({ mode: "fullscreen", missing: false });
  });

  test("moves to another display, and stays put when nothing about its place changed", () => {
    const { outputWindow, windows, change } = setup({ settings: fullscreenOnProjector });
    outputWindow.apply();
    outputWindow.apply();
    expect(windows).toHaveLength(1);
    change({ displayId: "1", displayName: "Built-in Retina Display" });
    expect(windows).toHaveLength(2);
    expect(windows[1].options).toMatchObject(laptop.bounds);
    change({ mode: "off" });
    expect(windows[1].destroyed).toBe(true);
  });

  test("frames go only to its own page, and stop when the page goes", () => {
    const { outputWindow, windows, framesWanted } = setup({ settings: { mode: "windowed" } });
    outputWindow.apply();
    const contents = windows[0].webContents;
    expect(() => outputWindow.pageReady({ id: 1 })).toThrow();
    expect(outputWindow.pageReady(contents)).toBe(true);
    expect(framesWanted.at(-1)).toBe(contents);
    expect(outputWindow.isOwnContents(contents)).toBe(true);

    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    expect(framesWanted.at(-1)).toBeNull();

    // A crashed page is loaded again
    contents.emit("render-process-gone", {}, { reason: "crashed" });
    expect(windows[0].loaded).toHaveLength(2);
  });

  test("remembers where the window was, and the app quitting doesn't switch it off", () => {
    let quitting = false;
    const windows = [];
    const userChanges = [];
    const saved = [];
    const outputWindow = createOutputWindow({
      BrowserWindow: class extends FakeWindow {
        constructor(options) {
          super(options);
          windows.push(this);
        }
      },
      screen: new FakeScreen([laptop]),
      platform: "win32",
      preloadPath: "p",
      rendererDir: "r",
      boundsStore: { load: () => ({}), save: (b) => saved.push(b) },
      log: silentLog,
      getSettings: () => validateSettings({ outputWindow: { mode: "windowed" } }).outputWindow,
      isAvailable: () => true,
      isQuitting: () => quitting,
      onUserChange: (partial) => userChanges.push(partial),
      timers: immediateTimers,
    });
    outputWindow.apply();
    expect(windows[0].options).toMatchObject(OUTPUT_WINDOW_SIZE);
    windows[0].setBounds({ x: 40, y: 50, width: 800, height: 450 });
    windows[0].emit("move");
    expect(saved.at(-1)).toEqual({ x: 40, y: 50, width: 800, height: 450 });
    quitting = true;
    windows[0].close();
    expect(userChanges).toEqual([]);
  });

  test("a placement's signature names its display and its area", () => {
    expect(placementSignature({ mode: "windowed" })).toBe("windowed");
    expect(
      placementSignature({ mode: "fullscreen", display: { id: "2", bounds: projector.bounds } }),
    ).toBe("fullscreen:2:1512,0,1920x1080");
  });
});
