/**
 * Application menu template. Pure: takes the current state and a bag of
 * actions, returns a template for Menu.buildFromTemplate. Rebuilt whenever
 * the output state or settings change so checkmarks always tell the truth.
 */
import { findDisplay, rememberDisplay } from "./displays.js";
import { FRAME_RATES, RESOLUTION_PRESETS, presetLabel } from "./settings.js";

export const LINKS = Object.freeze({
  website: "https://hydractrl.d17e.dev/",
  hydraDocs: "https://hydra.ojack.xyz/docs/",
  issues: "https://github.com/dxviie/HYDRACTRL/issues",
  releases: "https://github.com/dxviie/HYDRACTRL/releases",
  desktopReadme: "https://github.com/dxviie/HYDRACTRL/blob/main/desktop/README.md",
});

/** Label for the start/stop item, from the output status. */
export function outputToggleLabel(output) {
  if (!output.available) return "Output Unavailable";
  if (output.state === "running") return "Stop Output";
  if (output.state === "starting") return "Starting Output…";
  return "Start Output";
}

/**
 * The Output Window submenu: off, in a window, or fullscreen on one of the
 * connected displays (one radio group), then a way to match the output's
 * resolution to the display it fills.
 */
export function outputWindowItems(state, actions) {
  const { output, settings } = state;
  const displays = state.displays ?? [];
  const chosen = settings.outputWindow;
  const enabled = Boolean(output.available);
  const target = chosen.mode === "fullscreen" ? findDisplay(displays, chosen) : null;
  const items = [
    {
      label: "Off",
      type: "radio",
      checked: chosen.mode === "off",
      enabled,
      click: () => actions.setOutputWindow({ mode: "off" }),
    },
    {
      label: "In a Window",
      type: "radio",
      checked: chosen.mode === "windowed",
      enabled,
      click: () => actions.setOutputWindow({ mode: "windowed" }),
    },
  ];
  for (const display of displays) {
    items.push({
      label:
        `Fullscreen on ${display.name}  ${display.width}×${display.height}` +
        (display.interface ? "  (covers the interface)" : ""),
      type: "radio",
      checked: target?.id === display.id,
      enabled,
      click: () => actions.setOutputWindow({ mode: "fullscreen", ...rememberDisplay(display) }),
    });
  }
  if (chosen.mode === "fullscreen" && !target) {
    items.push({
      label: `Fullscreen on ${chosen.displayName || "a display"} (not connected)`,
      type: "radio",
      checked: true,
      enabled: false,
    });
  }
  if (target) {
    const size = `${target.width}×${target.height}`;
    const matches =
      target.width === settings.output.width && target.height === settings.output.height;
    items.push(
      { type: "separator" },
      {
        label: matches
          ? `Output Resolution Matches ${target.name}  ${size}`
          : `Match Output Resolution to ${target.name}  ${size}`,
        enabled: enabled && !matches,
        click: () => actions.setResolution(target.width, target.height),
      },
    );
  }
  return items;
}

export function buildMenuTemplate({ platform, appName, state, actions }) {
  const isMac = platform === "darwin";
  const { output, settings } = state;
  const canToggle = output.available && output.state !== "starting";
  const currentPreset = presetLabel(settings.output.width, settings.output.height);

  const resolutionItems = RESOLUTION_PRESETS.map((preset) => ({
    label: `${preset.label}  ${preset.width}×${preset.height}`,
    type: "radio",
    checked: currentPreset === preset.label,
    click: () => actions.setResolution(preset.width, preset.height),
  }));
  resolutionItems.push(
    { type: "separator" },
    {
      label:
        currentPreset === "Custom"
          ? `Custom  ${settings.output.width}×${settings.output.height}…`
          : "Custom…",
      type: "radio",
      checked: currentPreset === "Custom",
      click: () => actions.openSettings("resolution"),
    },
  );

  const frameRateItems = FRAME_RATES.map((rate) => ({
    label: `${rate} fps`,
    type: "radio",
    checked: settings.output.frameRate === rate,
    click: () => actions.setFrameRate(rate),
  }));
  if (!FRAME_RATES.includes(settings.output.frameRate)) {
    frameRateItems.push({
      label: `${settings.output.frameRate} fps (custom)`,
      type: "radio",
      checked: true,
      click: () => actions.openSettings("frameRate"),
    });
  }

  const outputMenu = {
    label: "Output",
    submenu: [
      {
        label: outputToggleLabel(output),
        accelerator: "CmdOrCtrl+Shift+O",
        enabled: canToggle,
        click: () => actions.toggleOutput(),
      },
      {
        label: "Restart Output",
        enabled: output.state === "running",
        click: () => actions.restartOutput(),
      },
      { type: "separator" },
      { label: "Resolution", submenu: resolutionItems },
      { label: "Frame Rate", submenu: frameRateItems },
      { label: "Output Window", submenu: outputWindowItems(state, actions) },
      { type: "separator" },
      {
        // The interface sets its blend mode and opacity (system panel)
        label: "Show Code on Output",
        type: "checkbox",
        checked: settings.codeOverlay.visible,
        click: (item) => actions.setCodeOverlay(item.checked),
      },
      {
        label: "Include Alpha Channel",
        type: "checkbox",
        checked: settings.output.includeAlpha,
        click: (item) => actions.setIncludeAlpha(item.checked),
      },
      {
        label: "Start Output When App Launches",
        type: "checkbox",
        checked: settings.output.autoStart,
        click: (item) => actions.setAutoStart(item.checked),
      },
      { type: "separator" },
      {
        label: "Output Settings…",
        accelerator: "CmdOrCtrl+,",
        click: () => actions.openSettings(),
      },
    ],
  };

  const fileMenu = {
    label: "File",
    submenu: [
      {
        label: "Open Output Page in Browser",
        enabled: Boolean(state.server.url),
        click: () => actions.openOutputPage(),
      },
      {
        label: "Copy Server Address",
        enabled: Boolean(state.server.url),
        click: () => actions.copyServerUrl(),
      },
      { type: "separator" },
      { label: "Show Media Folder", click: () => actions.openMediaFolder() },
      { type: "separator" },
      isMac ? { role: "close" } : { role: "quit" },
    ],
  };

  const editMenu = {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  };

  const viewMenu = {
    label: "View",
    submenu: [
      {
        label: "Reload Interface",
        accelerator: "CmdOrCtrl+Shift+R",
        click: () => actions.reloadUi(),
      },
      {
        label: "Toggle Developer Tools",
        accelerator: isMac ? "Alt+Cmd+I" : "F12",
        click: () => actions.toggleDevTools(),
      },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };

  const windowMenu = {
    label: "Window",
    submenu: isMac
      ? [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
      : [{ role: "minimize" }, { role: "close" }],
  };

  const helpMenu = {
    label: "Help",
    role: "help",
    submenu: [
      { label: "Desktop App Guide", click: () => actions.openExternal(LINKS.desktopReadme) },
      { label: "Hydra Documentation", click: () => actions.openExternal(LINKS.hydraDocs) },
      { label: "HYDRACTRL Website", click: () => actions.openExternal(LINKS.website) },
      { label: "Release Notes and Downloads", click: () => actions.openExternal(LINKS.releases) },
      { label: "Report an Issue", click: () => actions.openExternal(LINKS.issues) },
      { type: "separator" },
      { label: "Show Logs", click: () => actions.openLogs() },
      ...(isMac
        ? []
        : [{ type: "separator" }, { label: `About ${appName}`, click: () => actions.showAbout() }]),
    ],
  };

  const template = [];
  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "Cmd+,",
          click: () => actions.openSettings(),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
    // Cmd+, belongs to the app menu on macOS; keep a single binding
    outputMenu.submenu[outputMenu.submenu.length - 1].accelerator = undefined;
  }
  template.push(fileMenu, editMenu, viewMenu, outputMenu, windowMenu, helpMenu);
  return template;
}
