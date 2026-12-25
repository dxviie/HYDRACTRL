/**
 * `loadScript` for sketches, in place of hydra's own: the way a sketch loads
 * a hydra extension or another library (`await loadScript("https://…")`).
 *
 * hydra's adds a script tag on every call. A sketch runs again on every slot
 * change, so that loads and runs the extension again each time. This one
 * loads a URL once per page.
 *
 * Like hydra's it lets the sketch go on when a script can't be loaded: many
 * sketches carry a line for a host that is gone and work without it. Unlike
 * hydra's it says so, once per URL (`onFail`), because the error that
 * follows otherwise, "x is not a function", doesn't. A URL that failed is
 * left alone for a while, so a dead one doesn't hold every run up.
 *
 * Once per page holds while the same hydra instance owns the page's globals.
 * The breakout window's hydra takes them over when it opens (`osc`,
 * `setFunction`…), and an extension that registered its functions on the
 * instance before has to run again for the new one: `owner` says whose the
 * globals are now.
 */

/** How long a URL that couldn't be loaded is left alone, in ms. */
export const RETRY_AFTER = 30000;

/**
 * @param {object} [options]
 * @param {Document} [options.doc]
 * @param {() => unknown} [options.owner] - Changes when another hydra
 *   instance takes over the page's globals; scripts are loaded again then.
 * @param {(message: string, url: string) => void} [options.onFail] - Told
 *   once for each URL that couldn't be loaded.
 * @param {() => number} [options.now]
 * @returns {(url: string) => Promise<void>}
 */
export function createScriptLoader({
  doc = document,
  owner = () => null,
  onFail = () => {},
  now = Date.now,
} = {}) {
  // absolute URL -> { promise, owner }, loading or loaded
  const loads = new Map();
  // absolute URL (or what was given instead of one) -> when it last failed
  const failed = new Map();

  function fail(key, message, url) {
    const told = failed.has(key);
    failed.set(key, now());
    if (!told) onFail(message, url);
  }

  return function loadScript(url) {
    if (typeof url !== "string" || url.trim() === "") {
      fail("", "loadScript needs the address of a script", "");
      return Promise.resolve();
    }
    let href;
    try {
      href = new URL(url, doc.baseURI).href;
    } catch (_error) {
      fail(url, `loadScript can't read this address: ${url}`, url);
      return Promise.resolve();
    }

    const current = owner();
    const known = loads.get(href);
    if (known && known.owner === current) return known.promise;
    const lastFailure = failed.get(href);
    if (lastFailure !== undefined && now() - lastFailure < RETRY_AFTER) return Promise.resolve();

    const promise = new Promise((resolve) => {
      const script = doc.createElement("script");
      script.onload = () => {
        failed.delete(href);
        resolve();
      };
      script.onerror = () => {
        if (loads.get(href)?.promise === promise) loads.delete(href);
        script.remove();
        fail(href, `Couldn't load ${url} (offline, or the address is gone)`, url);
        resolve();
      };
      script.src = href;
      doc.head.appendChild(script);
    });
    loads.set(href, { promise, owner: current });
    return promise;
  };
}

/**
 * Make `loader` the page's `loadScript`, and keep it: a hydra instance made
 * later sets `window.loadScript` to its own, which this ignores.
 */
export function installScriptLoader(target, loader) {
  Object.defineProperty(target, "loadScript", {
    configurable: true,
    enumerable: true,
    get: () => loader,
    set: () => {},
  });
  return loader;
}

/**
 * What a page that runs sketches gives extensions, as hydra's own editor
 * does: `loadScript` (ours), the hydra instance as `hydraSynth`, where
 * extensions look for it, and hydra's constructor as `Hydra`, for the ones
 * that make an instance of their own. `onFail` hears of each script that
 * couldn't be loaded.
 */
export function prepareForExtensions(page, hydra, { onFail } = {}) {
  page.hydraSynth = hydra;
  page.Hydra = hydra.constructor;
  return installScriptLoader(
    page,
    createScriptLoader({ doc: page.document, owner: () => page.osc, onFail }),
  );
}
