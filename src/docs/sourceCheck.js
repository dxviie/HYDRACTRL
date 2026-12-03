/**
 * Why a docs example that needs a camera, a screen or a file can't show in
 * the preview. hydra catches these failures itself and only logs them (a
 * refused camera, a cancelled screen share, a video that isn't there), so the
 * preview asks the browser on its own: it watches the one camera or screen
 * request the example makes, and checks a file is there before running it.
 * No DOM here beyond what is passed in, so it is tested on its own.
 */

/** The file an example opens with initImage("…") or initVideo("…"), or null. */
export function mediaUrlOf(code) {
  const match = /\binit(?:Image|Video)\(\s*(["'`])([^"'`]+)\1/.exec(code);
  return match ? match[2] : null;
}

const WHAT = { camera: "camera", screen: "screen" };

/** A refused camera or screen request, in words a person can act on. */
export function explainMediaError(needs, error) {
  const what = WHAT[needs] ?? "device";
  switch (error?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return needs === "screen"
        ? "screen sharing was cancelled or blocked"
        : `${what} blocked: allow it in the browser's site settings`;
    case "NotFoundError":
    case "OverconstrainedError":
      return `no ${what} found`;
    case "NotReadableError":
    case "AbortError":
      return `the ${what} is busy in another app`;
    default:
      return `no ${what}: ${error?.message || "it didn't start"}`;
  }
}

/** Why a file an example opens isn't there. */
export function missingFileMessage(needs, url, status) {
  const what = needs === "video" ? "video" : "picture";
  const where = url.startsWith("/media/")
    ? ": put one in your media folder (desktop app), or change the address"
    : "";
  return `no ${what} at ${url}${status ? ` (${status})` : ""}${where}`;
}

/**
 * Watch the next call to `mediaDevices[name]` whose constraints `matches`,
 * passing it through untouched, and put the original back as soon as it is
 * made, after `timeout` ms without one, or on `stop()`. `outcome` resolves to
 * null when no such call came (or it was stopped first), `{ success: true }`
 * once the browser said yes, or `{ success: false, error }` once it said no.
 */
export function watchMediaRequest(mediaDevices, name, matches, { timeout = 5000 } = {}) {
  if (typeof mediaDevices?.[name] !== "function") {
    return { outcome: Promise.resolve(null), stop: () => {}, available: false };
  }
  const original = mediaDevices[name];
  const own = Object.hasOwn(mediaDevices, name);
  let restored = false;
  let timer = null;
  let watched = null;
  const restore = () => {
    if (restored) return;
    restored = true;
    clearTimeout(timer);
    // Only take back our own wrapper, never one put there after it
    if (mediaDevices[name] !== watched) return;
    if (own) mediaDevices[name] = original;
    else Reflect.deleteProperty(mediaDevices, name);
  };
  let settle = () => {};
  const outcome = new Promise((resolve) => {
    settle = resolve;
    timer = setTimeout(() => {
      restore();
      resolve(null);
    }, timeout);
    watched = function watchedRequest(constraints, ...rest) {
      const request = original.call(this, constraints, ...rest);
      if (!matches(constraints)) return request;
      restore();
      Promise.resolve(request).then(
        () => resolve({ success: true }),
        (error) => resolve({ success: false, error }),
      );
      return request;
    };
    mediaDevices[name] = watched;
  });
  // Stopping puts the original back and answers null, so nothing waits on it
  const stop = () => {
    restore();
    settle(null);
  };
  return { outcome, stop, available: true };
}
