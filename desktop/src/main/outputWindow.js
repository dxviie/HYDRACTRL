/**
 * The output window: the Syphon/Spout output's own frames in a window of
 * their own, with nothing on top, either as a window you can move and resize
 * or filling a display such as a projector.
 *
 * It renders nothing itself. Its page (renderer/output-window.html) says
 * when it is ready for frames, and the output manager then forwards every
 * frame it shares to it, zero-copy, as it does for the interface. What you
 * see there is what Resolume or MadMapper receive.
 *
 * Where it goes is a setting (`outputWindow`): this module follows it, and
 * reports what the person changed on the window itself (closing it, Esc to
 * leave fullscreen) back as a settings change, so the menu and the settings
 * window always tell the truth. A fullscreen display that isn't connected
 * shows the window in a window until it comes back.
 *
 * Fullscreen is a borderless window over the display's whole area. On macOS
 * it floats above the menu bar and the Dock instead of taking a Space of its
 * own, so it never blacks out the other displays, and it stays up while
 * another app is in front. On Windows it is the system's fullscreen, on the
 * monitor it was placed on.
 *
 * Electron is injected (BrowserWindow, screen), so the tests run without it.
 */
import { join } from "node:path";
import { describeDisplays, resolvePlacement } from "./displays.js";
import { describeError } from "./log.js";
import { sanitizeBounds } from "./windowState.js";

export const OUTPUT_WINDOW_TITLE = "HYDRACTRL Output";
/** Where a window starts when it has never been opened. */
export const OUTPUT_WINDOW_SIZE = Object.freeze({ width: 960, height: 540 });
export const OUTPUT_WINDOW_MIN_SIZE = Object.freeze({ width: 320, height: 180 });

const DISPLAY_EVENTS = ["display-added", "display-removed", "display-metrics-changed"];
const RELOAD_AFTER_CRASH_MS = 1000;

const defaultTimers = { setTimeout, clearTimeout };

/** One string per placement: the window is rebuilt whenever it changes. */
export function placementSignature(placement) {
  if (placement.mode !== "fullscreen") return placement.mode;
  const { id, bounds } = placement.display;
  return `fullscreen:${id}:${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`;
}

export function createOutputWindow({
  BrowserWindow,
  screen,
  platform,
  preloadPath,
  rendererDir,
  iconPath,
  boundsStore,
  log,
  /** The `outputWindow` settings. */
  getSettings,
  /** Whether there is an output whose frames the window could show. */
  isAvailable,
  /** The interface's window, to tell which display it is on. */
  getInterfaceWindow = () => null,
  isQuitting = () => false,
  /** The page is ready for frames (its webContents), or went away (null). */
  onFramesWanted = () => {},
  /** The person changed the window itself: a partial `outputWindow` settings update. */
  onUserChange = () => {},
  /** What getStatus() or listDisplays() return changed. */
  onChange = () => {},
  timers = defaultTimers,
}) {
  let win = null;
  let placedAs = null;
  let saveTimer = null;
  let disposed = false;
  let status = { open: false, mode: "off", display: null, missing: false };

  const isLive = (current) => Boolean(current && !current.isDestroyed());
  const pagePath = join(rendererDir, "output-window.html");

  /** The connected displays, named, with the primary one and the interface's marked. */
  function listDisplays() {
    let interfaceId = null;
    const main = getInterfaceWindow();
    if (isLive(main)) {
      try {
        interfaceId = screen.getDisplayMatching(main.getBounds()).id;
      } catch (_error) {
        // a window between displays: no mark
      }
    }
    return describeDisplays(screen.getAllDisplays(), {
      primaryId: screen.getPrimaryDisplay()?.id ?? null,
      interfaceId,
    });
  }

  function saveBounds(current) {
    if (saveTimer !== null) {
      timers.clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (isLive(current)) boundsStore.save(current.getNormalBounds?.() ?? current.getBounds());
  }

  function scheduleSave(current) {
    if (saveTimer !== null) timers.clearTimeout(saveTimer);
    saveTimer = timers.setTimeout(() => {
      saveTimer = null;
      saveBounds(current);
    }, 300);
  }

  function windowOptions(placement) {
    const common = {
      show: false,
      title: OUTPUT_WINDOW_TITLE,
      backgroundColor: "#000000",
      autoHideMenuBar: true,
      icon: platform === "linux" ? iconPath : undefined,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false,
      },
    };
    if (placement.mode === "fullscreen") {
      return {
        ...common,
        ...placement.display.bounds,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        // macOS: never a fullscreen Space of its own, which can black out the other displays
        fullscreenable: platform !== "darwin",
        // macOS keeps windows below the menu bar unless they may be larger than the screen
        enableLargerThanScreen: true,
        hasShadow: false,
        roundedCorners: false,
      };
    }
    const saved = sanitizeBounds(
      boundsStore.load(),
      screen.getAllDisplays().map((display) => display.workArea),
      { min: OUTPUT_WINDOW_MIN_SIZE, defaults: OUTPUT_WINDOW_SIZE },
    );
    return {
      ...common,
      width: saved.width,
      height: saved.height,
      x: saved.x,
      y: saved.y,
      minWidth: OUTPUT_WINDOW_MIN_SIZE.width,
      minHeight: OUTPUT_WINDOW_MIN_SIZE.height,
      // Fullscreen goes through the Output menu, so the settings stay the truth
      fullscreenable: false,
    };
  }

  function create(placement) {
    const fullscreen = placement.mode === "fullscreen";
    const current = new BrowserWindow(windowOptions(placement));
    win = current;
    placedAs = placementSignature(placement);

    if (fullscreen) {
      if (platform === "darwin") current.setAlwaysOnTop(true, "screen-saver");
      // Again once it exists: a window placed across displays of different
      // scaling can come out at the wrong size the first time
      current.setBounds(placement.display.bounds);
    } else {
      for (const event of ["resize", "move"]) current.on(event, () => scheduleSave(current));
    }

    current.once("ready-to-show", () => {
      if (!isLive(current) || current !== win) return;
      if (fullscreen && !placement.display.interface) {
        // On another display: the interface keeps the keyboard
        current.showInactive();
      } else {
        current.show();
      }
      if (fullscreen && platform !== "darwin") current.setFullScreen(true);
    });
    current.on("page-title-updated", (event) => event.preventDefault());

    // Closing it by hand switches it off; the app closing it does not
    current.on("close", () => {
      if (!fullscreen) saveBounds(current);
      if (current !== win) return;
      win = null;
      placedAs = null;
      onFramesWanted(null);
      if (!isQuitting() && !disposed) onUserChange({ mode: "off" });
    });

    const contents = current.webContents;
    // Esc on a fullscreen output window brings it back to a window
    contents.on("before-input-event", (event, input) => {
      if (!fullscreen || input.type !== "keyDown" || input.key !== "Escape") return;
      event.preventDefault();
      if (current === win) onUserChange({ mode: "windowed" });
    });
    contents.on("did-start-navigation", (details) => {
      if (current === win && details?.isMainFrame && !details.isSameDocument) {
        onFramesWanted(null);
      }
    });
    contents.on("render-process-gone", (_event, details) => {
      log.warn(`output window renderer gone: ${details?.reason || "unknown"}; reloading`);
      if (current !== win) return;
      onFramesWanted(null);
      timers.setTimeout(() => {
        if (isLive(current) && current === win) load(current);
      }, RELOAD_AFTER_CRASH_MS);
    });

    load(current);
    log.info(
      fullscreen
        ? `output window fullscreen on ${placement.display.name}`
        : "output window opened in a window",
    );
  }

  function load(current) {
    current.loadFile(pagePath).catch((error) => {
      log.warn(`could not load the output window: ${describeError(error)}`);
    });
  }

  function close() {
    const current = win;
    win = null;
    placedAs = null;
    if (!current) return;
    onFramesWanted(null);
    if (isLive(current)) current.close();
  }

  /** Follow the settings and the connected displays. */
  function apply() {
    if (disposed) return;
    const placement = isAvailable()
      ? resolvePlacement(getSettings(), listDisplays())
      : { mode: "off", display: null, missing: false };
    if (placement.mode === "off") {
      close();
    } else if (!isLive(win) || placementSignature(placement) !== placedAs) {
      // A window can't take or lose its frame, so a new placement is a new window
      close();
      try {
        create(placement);
      } catch (error) {
        win = null;
        placedAs = null;
        log.error(`could not open the output window: ${describeError(error)}`);
      }
    }
    status = {
      open: isLive(win),
      mode: isLive(win) ? placement.mode : "off",
      display: placement.display
        ? { id: placement.display.id, name: placement.display.name }
        : null,
      missing: placement.missing,
    };
    onChange();
  }

  /** The page asked for frames: only this window's page may. */
  function pageReady(contents) {
    if (!isLive(win) || win.webContents.id !== contents?.id) {
      throw new Error("Only the output window takes its frames");
    }
    onFramesWanted(win.webContents);
    return true;
  }

  function isOwnContents(contents) {
    return isLive(win) && win.webContents.id === contents?.id;
  }

  for (const event of DISPLAY_EVENTS) screen.on(event, apply);

  function dispose() {
    disposed = true;
    for (const event of DISPLAY_EVENTS) screen.removeListener(event, apply);
    if (saveTimer !== null) timers.clearTimeout(saveTimer);
    close();
  }

  return {
    apply,
    pageReady,
    isOwnContents,
    listDisplays,
    getStatus: () => ({ ...status }),
    getWindow: () => win,
    dispose,
  };
}
