import { describe, expect, test } from "bun:test";
import { describeDisplays } from "./displays.js";
import { LINKS, buildMenuTemplate, outputToggleLabel, outputWindowItems } from "./menu.js";
import { validateSettings } from "./settings.js";

function makeState(overrides = {}) {
  return {
    output: {
      available: true,
      protocol: "Syphon",
      state: "stopped",
      ...overrides.output,
    },
    settings: validateSettings(overrides.settings || {}),
    server: { url: "http://127.0.0.1:3000", ...overrides.server },
    displays: overrides.displays ?? [],
  };
}

function noopActions() {
  const calls = [];
  const record =
    (name) =>
    (...args) =>
      calls.push([name, ...args]);
  return {
    calls,
    actions: new Proxy(
      {},
      {
        get: (_target, name) => record(name),
      },
    ),
  };
}

function find(template, label) {
  return template.find((item) => item.label === label);
}

describe("outputToggleLabel", () => {
  test("reflects availability and state", () => {
    expect(outputToggleLabel({ available: false, state: "stopped" })).toBe("Output Unavailable");
    expect(outputToggleLabel({ available: true, state: "stopped" })).toBe("Start Output");
    expect(outputToggleLabel({ available: true, state: "running" })).toBe("Stop Output");
    expect(outputToggleLabel({ available: true, state: "starting" })).toBe("Starting Output…");
    expect(outputToggleLabel({ available: true, state: "error" })).toBe("Start Output");
  });
});

describe("buildMenuTemplate", () => {
  test("macOS gets an app menu first, Windows gets About under Help", () => {
    const mac = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState(),
      actions: noopActions().actions,
    });
    expect(mac[0].label).toBe("HYDRACTRL");
    expect(mac[0].submenu[0].role).toBe("about");
    expect(find(mac, "Help").submenu.some((i) => i.label === "About HYDRACTRL")).toBe(false);

    const win = buildMenuTemplate({
      platform: "win32",
      appName: "HYDRACTRL",
      state: makeState(),
      actions: noopActions().actions,
    });
    expect(win[0].label).toBe("File");
    expect(find(win, "Help").submenu.some((i) => i.label === "About HYDRACTRL")).toBe(true);
    expect(find(win, "Edit").submenu.map((i) => i.role)).toContain("paste");
  });

  test("output menu reflects state, checks the active preset and wires actions", () => {
    const { actions, calls } = noopActions();
    const template = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState({
        output: { state: "running" },
        settings: { output: { width: 3840, height: 2160, frameRate: 30 } },
      }),
      actions,
    });
    const output = find(template, "Output").submenu;
    expect(output[0].label).toBe("Stop Output");
    expect(output[0].enabled).toBe(true);
    expect(output[1].enabled).toBe(true);

    const resolution = find(output, "Resolution").submenu;
    expect(resolution.find((i) => i.checked).label).toContain("4K");
    const frameRate = find(output, "Frame Rate").submenu;
    expect(frameRate.find((i) => i.checked).label).toBe("30 fps");
    expect(find(output, "Output Window").submenu.find((i) => i.checked).label).toBe("Off");

    output[0].click();
    resolution[1].click();
    frameRate[0].click();
    find(output, "Include Alpha Channel").click({ checked: true });
    expect(calls).toEqual([
      ["toggleOutput"],
      ["setResolution", 1920, 1080],
      ["setFrameRate", 24],
      ["setIncludeAlpha", true],
    ]);
  });

  test("switches the code overlay on the output", () => {
    const { actions, calls } = noopActions();
    const template = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState({ settings: { codeOverlay: { visible: true } } }),
      actions,
    });
    const item = find(find(template, "Output").submenu, "Show Code on Output");
    expect(item.type).toBe("checkbox");
    expect(item.checked).toBe(true);
    item.click({ checked: false });
    expect(calls).toEqual([["setCodeOverlay", false]]);
  });

  test("custom sizes and frame rates show as checked custom entries", () => {
    const template = buildMenuTemplate({
      platform: "win32",
      appName: "HYDRACTRL",
      state: makeState({ settings: { output: { width: 1000, height: 500, frameRate: 48 } } }),
      actions: noopActions().actions,
    });
    const output = find(template, "Output").submenu;
    const custom = find(output, "Resolution").submenu.at(-1);
    expect(custom.checked).toBe(true);
    expect(custom.label).toContain("1000×500");
    const rate = find(output, "Frame Rate").submenu.at(-1);
    expect(rate.checked).toBe(true);
    expect(rate.label).toBe("48 fps (custom)");
  });

  test("disables the toggle when output is unavailable or starting", () => {
    const unavailable = buildMenuTemplate({
      platform: "linux",
      appName: "HYDRACTRL",
      state: makeState({ output: { available: false, state: "stopped" } }),
      actions: noopActions().actions,
    });
    expect(find(unavailable, "Output").submenu[0].enabled).toBe(false);
    const starting = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState({ output: { state: "starting" } }),
      actions: noopActions().actions,
    });
    expect(find(starting, "Output").submenu[0].enabled).toBe(false);
  });

  test("help menu opens the website and the release notes", () => {
    const { actions, calls } = noopActions();
    const template = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState(),
      actions,
    });
    const help = find(template, "Help").submenu;
    find(help, "HYDRACTRL Website").click();
    find(help, "Release Notes and Downloads").click();
    expect(calls).toEqual([
      ["openExternal", "https://hydractrl.d17e.dev/"],
      ["openExternal", LINKS.releases],
    ]);
  });

  test("server items are disabled until the server has an address", () => {
    const template = buildMenuTemplate({
      platform: "win32",
      appName: "HYDRACTRL",
      state: makeState({ server: { url: null } }),
      actions: noopActions().actions,
    });
    expect(find(template, "File").submenu[0].enabled).toBe(false);
  });

  test("the file menu shows the media folder, server or not", () => {
    const { actions, calls } = noopActions();
    const template = buildMenuTemplate({
      platform: "darwin",
      appName: "HYDRACTRL",
      state: makeState({ server: { url: null } }),
      actions,
    });
    const item = find(find(template, "File").submenu, "Show Media Folder");
    expect(item.enabled).toBeUndefined();
    item.click();
    expect(calls).toEqual([["openMediaFolder"]]);
  });
});

describe("outputWindowItems", () => {
  const displays = describeDisplays(
    [
      {
        id: 1,
        label: "Built-in Retina Display",
        internal: true,
        scaleFactor: 2,
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
      },
      {
        id: 2,
        label: "EPSON PJ",
        scaleFactor: 1,
        bounds: { x: 1512, y: 0, width: 1920, height: 1080 },
      },
    ],
    { primaryId: 1, interfaceId: 1 },
  );

  test("offers off, a window, and fullscreen on each display, as one choice", () => {
    const { actions, calls } = noopActions();
    const items = outputWindowItems(makeState({ displays }), actions);
    expect(items.map((i) => i.label)).toEqual([
      "Off",
      "In a Window",
      "Fullscreen on Built-in Retina Display  3024×1964  (covers the interface)",
      "Fullscreen on EPSON PJ  1920×1080",
    ]);
    expect(items.every((i) => i.type === "radio")).toBe(true);
    expect(items.filter((i) => i.checked).map((i) => i.label)).toEqual(["Off"]);
    items[1].click();
    items[3].click();
    expect(calls).toEqual([
      ["setOutputWindow", { mode: "windowed" }],
      ["setOutputWindow", { mode: "fullscreen", displayId: "2", displayName: "EPSON PJ" }],
    ]);
  });

  test("checks the chosen display and offers to match the output to it", () => {
    const { actions, calls } = noopActions();
    const state = makeState({
      displays,
      settings: {
        output: { width: 1280, height: 720 },
        outputWindow: { mode: "fullscreen", displayId: "2", displayName: "EPSON PJ" },
      },
    });
    const items = outputWindowItems(state, actions);
    expect(items.find((i) => i.checked).label).toBe("Fullscreen on EPSON PJ  1920×1080");
    const match = items.at(-1);
    expect(match.label).toBe("Match Output Resolution to EPSON PJ  1920×1080");
    expect(match.enabled).toBe(true);
    match.click();
    expect(calls).toEqual([["setResolution", 1920, 1080]]);

    const matching = makeState({
      displays,
      settings: { ...state.settings, output: { width: 1920, height: 1080 } },
    });
    const done = outputWindowItems(matching, actions).at(-1);
    expect(done.label).toBe("Output Resolution Matches EPSON PJ  1920×1080");
    expect(done.enabled).toBe(false);
  });

  test("shows a chosen display that isn't connected, and nothing to choose without an output", () => {
    const state = makeState({
      displays: displays.slice(0, 1),
      settings: { outputWindow: { mode: "fullscreen", displayId: "2", displayName: "EPSON PJ" } },
    });
    const items = outputWindowItems(state, noopActions().actions);
    expect(items.at(-1)).toMatchObject({
      label: "Fullscreen on EPSON PJ (not connected)",
      checked: true,
      enabled: false,
    });
    const unavailable = outputWindowItems(
      makeState({ displays, output: { available: false } }),
      noopActions().actions,
    );
    expect(unavailable.every((i) => i.enabled === false)).toBe(true);
  });
});
