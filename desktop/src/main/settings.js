/**
 * Desktop settings: defaults, validation and a small atomic JSON store.
 *
 * Validation is pure and total: whatever comes in (a partial update from the
 * settings window, a hand-edited or corrupt file) comes out as a complete,
 * in-range settings object. The store takes its `fs` so it can be tested on a
 * temp directory without Electron.
 */
import { dirname, isAbsolute } from "node:path";

export const RESOLUTION_PRESETS = Object.freeze([
  Object.freeze({ label: "720p", width: 1280, height: 720 }),
  Object.freeze({ label: "1080p", width: 1920, height: 1080 }),
  Object.freeze({ label: "1440p", width: 2560, height: 1440 }),
  Object.freeze({ label: "4K", width: 3840, height: 2160 }),
]);

export const FRAME_RATES = Object.freeze([24, 25, 30, 50, 60, 120]);

/**
 * Where the output window shows the shared frames: nowhere, in a window of
 * its own, or filling a display (a projector, a second screen).
 */
export const OUTPUT_WINDOW_MODES = Object.freeze(["off", "windowed", "fullscreen"]);

/**
 * The code overlay's blend modes (CSS mix-blend-mode), the same list as the
 * interface's (BLEND_MODES in src/client/core/codeOverlay.js, kept equal by a test).
 */
export const BLEND_MODES = Object.freeze([
  "normal",
  "difference",
  "exclusion",
  "screen",
  "overlay",
  "multiply",
  "soft-light",
  "hard-light",
  "color-dodge",
  "color-burn",
  "lighten",
  "darken",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);

export const LIMITS = Object.freeze({
  minSize: 16,
  maxSize: 8192,
  minFrameRate: 1,
  maxFrameRate: 240,
  minPort: 1024,
  maxPort: 65535,
  maxNameLength: 64,
  maxPathLength: 4096,
  maxDisplayNameLength: 128,
});

export const DEFAULT_SETTINGS = Object.freeze({
  output: Object.freeze({
    autoStart: true,
    name: "HYDRACTRL",
    width: 1920,
    height: 1080,
    frameRate: 60,
    includeAlpha: false,
  }),
  // The output's frames in a window of their own, nothing on top; fullscreen
  // on the display remembered by its id, or by its name when the id changed
  outputWindow: Object.freeze({
    mode: "off",
    displayId: "",
    displayName: "",
  }),
  server: Object.freeze({
    port: 3000,
    allowNetwork: false,
  }),
  // Other programs choosing slots and scenes, blanking the output and setting
  // the tempo, over OSC (UDP) or a WebSocket (TCP) on one port of its own; see
  // docs/REMOTE.md. Off until switched on, and then for this computer only
  // unless the network is allowed too
  remote: Object.freeze({
    enabled: false,
    port: 3010,
    allowNetwork: false,
  }),
  media: Object.freeze({
    // Where dropped images and videos go; empty means the app's own folder
    folder: "",
  }),
  // The sketch's code drawn over the visuals on the output; the interface
  // edits it, the Output menu switches it on and off
  codeOverlay: Object.freeze({
    visible: false,
    // The scenes and slots indicator, while the overlay is on
    slots: true,
    blendMode: "normal",
    opacity: 1,
  }),
});

function clampInt(value, min, max, fallback) {
  const number = typeof value === "number" ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/** A number between 0 and 1, to two decimals. */
function clampUnit(value, fallback) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

function toBool(value, fallback) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function withoutControlCharacters(value) {
  return Array.from(value)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 31 && code !== 127;
    })
    .join("");
}

function toName(value, fallback) {
  if (typeof value !== "string") return fallback;
  // Control characters have no place in a sender name shown by other apps
  const cleaned = withoutControlCharacters(value).trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, LIMITS.maxNameLength);
}

/** An Electron display id, as a string: "" for none. */
function toDisplayId(value, fallback) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === "string" && /^\d{0,20}$/.test(value)) return value;
  return fallback;
}

/** A display's name as the system gives it: "" when it has none. */
function toDisplayName(value, fallback) {
  if (typeof value !== "string") return fallback;
  return withoutControlCharacters(value).trim().slice(0, LIMITS.maxDisplayNameLength);
}

/**
 * The output window's mode. Settings written before it existed had the
 * texture bridge's preview window instead, which it replaces.
 */
function toOutputWindowMode(outputWindow, output, fallback) {
  if (OUTPUT_WINDOW_MODES.includes(outputWindow.mode)) return outputWindow.mode;
  if (output.preview === true) return "windowed";
  return fallback;
}

/** An absolute folder path, or "" for the default folder. */
function toFolder(value, fallback) {
  if (typeof value !== "string") return fallback;
  const cleaned = withoutControlCharacters(value).trim();
  if (!cleaned) return "";
  if (cleaned.length > LIMITS.maxPathLength || !isAbsolute(cleaned)) return fallback;
  return cleaned;
}

/**
 * Merge `input` over `base` and return a complete, valid settings object.
 * Unknown keys are dropped, missing keys keep the base value, out-of-range
 * values are clamped, and anything unusable falls back to the base value.
 */
export function validateSettings(input, base = DEFAULT_SETTINGS) {
  const raw = input && typeof input === "object" ? input : {};
  const output = raw.output && typeof raw.output === "object" ? raw.output : {};
  const server = raw.server && typeof raw.server === "object" ? raw.server : {};
  const remote = raw.remote && typeof raw.remote === "object" ? raw.remote : {};
  const media = raw.media && typeof raw.media === "object" ? raw.media : {};
  const codeOverlay = raw.codeOverlay && typeof raw.codeOverlay === "object" ? raw.codeOverlay : {};
  const outputWindow =
    raw.outputWindow && typeof raw.outputWindow === "object" ? raw.outputWindow : {};
  return {
    output: {
      autoStart: toBool(output.autoStart, base.output.autoStart),
      name: toName(output.name, base.output.name),
      width: clampInt(output.width, LIMITS.minSize, LIMITS.maxSize, base.output.width),
      height: clampInt(output.height, LIMITS.minSize, LIMITS.maxSize, base.output.height),
      frameRate: clampInt(
        output.frameRate,
        LIMITS.minFrameRate,
        LIMITS.maxFrameRate,
        base.output.frameRate,
      ),
      includeAlpha: toBool(output.includeAlpha, base.output.includeAlpha),
    },
    outputWindow: {
      mode: toOutputWindowMode(outputWindow, output, base.outputWindow.mode),
      displayId: toDisplayId(outputWindow.displayId, base.outputWindow.displayId),
      displayName: toDisplayName(outputWindow.displayName, base.outputWindow.displayName),
    },
    server: {
      port: clampInt(server.port, LIMITS.minPort, LIMITS.maxPort, base.server.port),
      allowNetwork: toBool(server.allowNetwork, base.server.allowNetwork),
    },
    remote: {
      enabled: toBool(remote.enabled, base.remote.enabled),
      port: clampInt(remote.port, LIMITS.minPort, LIMITS.maxPort, base.remote.port),
      allowNetwork: toBool(remote.allowNetwork, base.remote.allowNetwork),
    },
    media: {
      folder: toFolder(media.folder, base.media.folder),
    },
    codeOverlay: {
      visible: toBool(codeOverlay.visible, base.codeOverlay.visible),
      slots: toBool(codeOverlay.slots, base.codeOverlay.slots),
      blendMode: BLEND_MODES.includes(codeOverlay.blendMode)
        ? codeOverlay.blendMode
        : base.codeOverlay.blendMode,
      opacity: clampUnit(codeOverlay.opacity, base.codeOverlay.opacity),
    },
  };
}

/** Dotted paths of the leaf values that differ between two settings objects. */
export function changedKeys(previous, next) {
  const changed = [];
  for (const section of Object.keys(next)) {
    for (const key of Object.keys(next[section])) {
      if (!previous?.[section] || previous[section][key] !== next[section][key]) {
        changed.push(`${section}.${key}`);
      }
    }
  }
  return changed;
}

/** The preset label matching a size, or "Custom". */
export function presetLabel(width, height) {
  const preset = RESOLUTION_PRESETS.find((p) => p.width === width && p.height === height);
  return preset ? preset.label : "Custom";
}

const silentLog = { info() {}, warn() {}, error() {} };

/**
 * JSON-file settings store with atomic writes (temp file + rename), so a crash
 * mid-write can never leave a half-written settings file behind.
 */
export function createSettingsStore({ filePath, fs, log = silentLog }) {
  let current = validateSettings({}, DEFAULT_SETTINGS);

  function load() {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        current = validateSettings(parsed, DEFAULT_SETTINGS);
      }
    } catch (error) {
      log.warn(`settings: could not read ${filePath} (${error.message}); using defaults`);
      current = validateSettings({}, DEFAULT_SETTINGS);
    }
    return current;
  }

  function save() {
    try {
      fs.mkdirSync(dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, `${JSON.stringify(current, null, 2)}\n`);
      fs.renameSync(tmpPath, filePath);
      return true;
    } catch (error) {
      log.warn(`settings: could not write ${filePath} (${error.message})`);
      return false;
    }
  }

  /** Apply a partial update. Returns the new settings and what changed. */
  function update(partial) {
    const previous = current;
    const next = validateSettings(partial, previous);
    const changed = changedKeys(previous, next);
    current = next;
    if (changed.length > 0) save();
    return { settings: current, previous, changed };
  }

  return {
    filePath,
    load,
    save,
    update,
    get: () => current,
  };
}
