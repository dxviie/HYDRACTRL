/**
 * Output manager: owns the texture-sharing bridge (Syphon on macOS, Spout on
 * Windows) that renders the /output page offscreen and publishes every frame.
 *
 * It turns the bridge's events into one status object for the UI and the
 * menu, applies settings changes with the least disruption (resize in place,
 * restart only when the sender must be recreated), recovers from a crashed
 * render process, and keeps the display awake while output is running.
 *
 * The page it renders is `/output?primary`, the output that runs the
 * interface's sketches itself. Every frame shared is also forwarded,
 * zero-copy, to the windows that ask for them (`setFrameTarget`): the
 * interface, which shows them instead of a second rendering, and the output
 * window, which shows them on a display of their own.
 *
 * The bridge factory is injected: the real one loads the native module, the
 * tests pass a fake.
 */
import { describeError } from "./log.js";

export const OUTPUT_STATE = Object.freeze({
  stopped: "stopped",
  starting: "starting",
  running: "running",
  error: "error",
});

/** Settings that require recreating the sender when they change. */
const RESTART_KEYS = ["name", "frameRate", "includeAlpha"];

/** Make bridge errors readable for non-developers. */
export function friendlyOutputError(error) {
  const message = typeof error === "string" ? error : error?.message || String(error);
  if (/ERR_CONNECTION_REFUSED|ERR_FAILED|ERR_CONNECTION_RESET/.test(message)) {
    return "The output page could not be loaded from the HYDRACTRL server.";
  }
  if (
    /name|already|exists|collision/i.test(message) &&
    /sender|server|syphon|spout/i.test(message)
  ) {
    return `Another sender already uses this name (${message}).`;
  }
  return message;
}

const defaultTimers = { setTimeout, clearTimeout };

export function createOutputManager({
  createBridge,
  availability,
  getRendererUrl,
  getSettings,
  onStatus = () => {},
  log,
  powerSaveBlocker = null,
  timers = defaultTimers,
  now = () => Date.now(),
  crashRestartLimit = 3,
  crashWindowMs = 60000,
}) {
  const status = {
    available: availability.available,
    protocol: availability.protocol,
    unavailableReason: availability.reason,
    state: OUTPUT_STATE.stopped,
    name: null,
    width: null,
    height: null,
    frameRate: null,
    includeAlpha: false,
    fps: null,
    droppedFrames: 0,
    lastDropReason: null,
    error: null,
    /** Frames are being forwarded to the interface window. */
    mirror: false,
    /** Frames are being forwarded to the output window. */
    outputWindow: false,
    since: null,
  };

  let bridge = null;
  /** The windows that asked for frames, by name, and their forwards while the bridge runs. */
  const targets = new Map();
  const forwards = new Map();
  let generation = 0;
  let blockerId = null;
  let dropEmitTimer = null;
  let crashTimes = [];
  let disposed = false;

  function getStatus() {
    return { ...status };
  }

  function emit() {
    onStatus(getStatus());
  }

  function set(patch) {
    Object.assign(status, patch);
    emit();
  }

  function keepAwake() {
    if (!powerSaveBlocker || blockerId !== null) return;
    try {
      blockerId = powerSaveBlocker.start("prevent-display-sleep");
    } catch (error) {
      log.warn(`could not block display sleep: ${describeError(error)}`);
    }
  }

  function allowSleep() {
    if (!powerSaveBlocker || blockerId === null) return;
    try {
      powerSaveBlocker.stop(blockerId);
    } catch (_error) {
      // nothing to do
    }
    blockerId = null;
  }

  /** What each window that takes frames is called in the log. */
  const TARGET_NAMES = { interface: "the interface", outputWindow: "the output window" };

  function forwardStatus() {
    return { mirror: forwards.has("interface"), outputWindow: forwards.has("outputWindow") };
  }

  /** Forward the bridge's frames to one window that asked for them. */
  function forwardTo(current, key) {
    const target = targets.get(key);
    if (!target || typeof current?.forwardFrames !== "function") return;
    const name = TARGET_NAMES[key] ?? key;
    try {
      const forward = current.forwardFrames(target, {
        onStatus: (result) => {
          if (bridge !== current) return;
          if (result.ok) log.info(`${name} receives the output's frames`);
          else log.warn(`forwarding frames to ${name} failed: ${result.reason}`);
        },
      });
      if (forward.active) {
        forwards.set(key, forward);
      } else {
        log.warn(`could not forward frames to ${name}`);
      }
    } catch (error) {
      log.warn(`could not forward frames to ${name}: ${describeError(error)}`);
    }
  }

  /**
   * The webContents to forward every frame to under `key` ("interface" or
   * "outputWindow"), or null to stop. Only set it while that page has a
   * receiver for the frames: one without makes each frame wait out a timeout.
   */
  function setFrameTarget(key, contents) {
    const target = contents ?? null;
    if (target === (targets.get(key) ?? null)) return;
    forwards.get(key)?.dispose();
    forwards.delete(key);
    if (target) targets.set(key, target);
    else targets.delete(key);
    if (bridge && target) forwardTo(bridge, key);
    set(forwardStatus());
  }

  /** The interface window's frames (DesktopMirrorPlugin). */
  function setMirrorTarget(contents) {
    setFrameTarget("interface", contents);
  }

  function scheduleDropEmit() {
    if (dropEmitTimer !== null) return;
    dropEmitTimer = timers.setTimeout(() => {
      dropEmitTimer = null;
      emit();
    }, 500);
  }

  function handleCrash(current, reason) {
    if (bridge !== current) return;
    const time = now();
    crashTimes = crashTimes.filter((t) => time - t < crashWindowMs);
    crashTimes.push(time);
    if (crashTimes.length > crashRestartLimit) {
      log.error(`output ${reason}; it keeps crashing, stopping it`);
      stop();
      set({ state: OUTPUT_STATE.error, error: `The output ${reason} repeatedly. Stopped.` });
      return;
    }
    log.warn(`output ${reason}; restarting`);
    restart();
  }

  function hook(current) {
    current.on("fps", (fps) => {
      if (bridge !== current) return;
      // Whole numbers: 59.9 against 60 would make the status line change width
      set({ fps: Math.round(fps) });
    });
    current.on("frameDropped", (defect) => {
      if (bridge !== current) return;
      status.droppedFrames += 1;
      status.lastDropReason = defect?.reason || "unknown";
      scheduleDropEmit();
    });
    current.on("error", (error) => {
      if (bridge !== current) return;
      log.warn(`output error: ${describeError(error)}`);
      set({ error: friendlyOutputError(error) });
    });
    const contents = current.renderWindow?.webContents;
    if (contents && typeof contents.on === "function") {
      contents.on("render-process-gone", (_event, details) => {
        handleCrash(current, `render process gone (${details?.reason || "unknown"})`);
      });
      contents.on("unresponsive", () => {
        log.warn("output render process is unresponsive");
      });
    }
  }

  async function start() {
    if (disposed) return false;
    if (!status.available) {
      set({ state: OUTPUT_STATE.error, error: status.unavailableReason });
      return false;
    }
    if (status.state === OUTPUT_STATE.running || status.state === OUTPUT_STATE.starting)
      return true;

    const url = getRendererUrl();
    if (!url) {
      set({ state: OUTPUT_STATE.error, error: "The HYDRACTRL server is not running yet." });
      return false;
    }

    const settings = getSettings();
    const token = ++generation;
    set({
      state: OUTPUT_STATE.starting,
      error: null,
      fps: null,
      droppedFrames: 0,
      lastDropReason: null,
      name: settings.name,
      width: settings.width,
      height: settings.height,
      frameRate: settings.frameRate,
      includeAlpha: settings.includeAlpha,
      since: null,
    });
    log.info(
      `starting ${status.protocol} output "${settings.name}" ${settings.width}x${settings.height} @ ${settings.frameRate} fps`,
    );

    let created;
    try {
      created = await createBridge({
        name: settings.name,
        width: settings.width,
        height: settings.height,
        frameRate: settings.frameRate,
        includeAlpha: settings.includeAlpha,
        // The output that runs the interface's sketches itself
        rendererUrl: `${url}/output?primary`,
        // The output window shows the frames instead, without the bridge's text on top
        preview: { enabled: false },
        webPreferences: { backgroundThrottling: false },
      });
    } catch (error) {
      log.error(`output failed to start: ${describeError(error)}`);
      if (token === generation)
        set({ state: OUTPUT_STATE.error, error: friendlyOutputError(error) });
      return false;
    }

    if (token !== generation || disposed) {
      // stop() or a newer start() won the race while we were loading
      try {
        created.dispose();
      } catch (_error) {
        // ignore
      }
      return false;
    }

    bridge = created;
    hook(created);
    for (const key of targets.keys()) forwardTo(created, key);
    keepAwake();
    set({ state: OUTPUT_STATE.running, since: now(), ...forwardStatus() });
    log.info("output running");
    return true;
  }

  function stop() {
    generation += 1;
    const current = bridge;
    bridge = null;
    // Disposing the bridge ends the forwarding too
    forwards.clear();
    if (dropEmitTimer !== null) {
      timers.clearTimeout(dropEmitTimer);
      dropEmitTimer = null;
    }
    if (current) {
      try {
        current.dispose();
      } catch (error) {
        log.warn(`output dispose failed: ${describeError(error)}`);
      }
      log.info("output stopped");
    }
    allowSleep();
    set({
      state: OUTPUT_STATE.stopped,
      fps: null,
      since: null,
      mirror: false,
      outputWindow: false,
      error: null,
    });
  }

  async function restart() {
    stop();
    return start();
  }

  async function toggle() {
    if (status.state === OUTPUT_STATE.running || status.state === OUTPUT_STATE.starting) {
      stop();
      return false;
    }
    return start();
  }

  /**
   * React to changed output settings. `changed` holds dotted keys such as
   * "output.width" (see settings.changedKeys); only the output section matters.
   */
  async function applySettings(next, changed) {
    const keys = changed
      .filter((k) => k.startsWith("output."))
      .map((k) => k.slice("output.".length));
    if (keys.length === 0) return;

    if (status.state !== OUTPUT_STATE.running) {
      if (status.state === OUTPUT_STATE.stopped || status.state === OUTPUT_STATE.error) {
        set({
          name: next.name,
          width: next.width,
          height: next.height,
          frameRate: next.frameRate,
          includeAlpha: next.includeAlpha,
        });
      }
      return;
    }

    if (keys.some((k) => RESTART_KEYS.includes(k))) {
      log.info(`output settings changed (${keys.join(", ")}); restarting output`);
      await restart();
      return;
    }

    if (keys.includes("width") || keys.includes("height")) {
      try {
        bridge.resize(next.width, next.height);
        set({ width: next.width, height: next.height, droppedFrames: 0, lastDropReason: null });
        log.info(`output resized to ${next.width}x${next.height}`);
      } catch (error) {
        log.warn(`output resize failed (${describeError(error)}); restarting output`);
        await restart();
        return;
      }
    }
  }

  function dispose() {
    disposed = true;
    stop();
  }

  return {
    start,
    stop,
    restart,
    toggle,
    applySettings,
    setFrameTarget,
    setMirrorTarget,
    getStatus,
    dispose,
  };
}
