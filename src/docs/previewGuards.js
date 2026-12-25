/**
 * What the page in the docs panel's preview frame (client/preview.js) puts in
 * place of what a sandboxed frame doesn't have.
 *
 * The frame has no origin, so the browser refuses it storage: reading
 * `localStorage` or `sessionStorage` throws, which stops an extension that
 * remembers something there before it has defined anything. It gets storage
 * that lasts as long as the frame.
 *
 * It gets no camera, microphone, screen or MIDI either: those belong to the
 * interface's page, and the desktop app only gives them to that. A request
 * for one is refused at once, and the panel is told, so it can say why the
 * example stays dark.
 *
 * Everything is passed in, so it is tested without a page.
 */

/** A `Storage` that keeps what it is given in memory. */
export function memoryStorage() {
  const items = new Map();
  const methods = {
    getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
    setItem: (key, value) => {
      items.set(String(key), String(value));
    },
    removeItem: (key) => {
      items.delete(String(key));
    },
    clear: () => items.clear(),
    key: (index) => [...items.keys()][index] ?? null,
  };
  // `storage.name` and `storage.name = value` work on a Storage too
  return new Proxy(methods, {
    get(target, name) {
      if (name === "length") return items.size;
      if (Object.hasOwn(target, name)) return target[name];
      return typeof name === "string" ? (items.get(name) ?? undefined) : undefined;
    },
    set(target, name, value) {
      if (!Object.hasOwn(target, name) && name !== "length") items.set(String(name), String(value));
      return true;
    },
    has: (target, name) => Object.hasOwn(target, name) || items.has(name),
    deleteProperty(_target, name) {
      items.delete(name);
      return true;
    },
    ownKeys: () => [...items.keys()],
    getOwnPropertyDescriptor(_target, name) {
      if (!items.has(name)) return undefined;
      return { value: items.get(name), writable: true, enumerable: true, configurable: true };
    },
  });
}

/** Give `page` storage of its own where the browser refuses it the real one. */
export function installStorage(page) {
  for (const name of ["localStorage", "sessionStorage"]) {
    let works = false;
    try {
      works = typeof page[name]?.getItem === "function";
    } catch (_error) {
      // SecurityError: a page without an origin has none
    }
    if (works) continue;
    const storage = memoryStorage();
    Object.defineProperty(page, name, { configurable: true, get: () => storage });
  }
}

/** The devices a preview doesn't have, as the panel names them. */
export const DEVICES = ["camera", "microphone", "screen", "midi"];

/**
 * Refuse `page`'s requests for a camera, a microphone, a screen and MIDI the
 * way a browser does when the person says no, and tell `onAsk` which it was.
 */
export function refuseDevices(page, onAsk = () => {}) {
  const refuse = (what) => {
    onAsk(what);
    const Refusal = page.DOMException ?? Error;
    return Promise.reject(new Refusal("not available in the preview", "NotAllowedError"));
  };
  const put = (target, name, value) => {
    try {
      Object.defineProperty(target, name, { configurable: true, writable: true, value });
    } catch (_error) {
      // Left as it is: the browser refuses the request itself, later
    }
  };
  const { navigator } = page;
  if (navigator?.mediaDevices) {
    put(navigator.mediaDevices, "getUserMedia", (constraints) =>
      refuse(constraints?.video ? "camera" : "microphone"),
    );
    put(navigator.mediaDevices, "getDisplayMedia", () => refuse("screen"));
  }
  if (navigator) put(navigator, "requestMIDIAccess", () => refuse("midi"));
}
