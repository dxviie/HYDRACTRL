/**
 * Running a docs example on a hydra instance of its own (the docs preview),
 * never on the one that plays the sketch.
 *
 * The preview's hydra is made with `makeGlobal: false`, so its functions live
 * on its `synth` object only. An example runs inside `with (synth)`, the way
 * hydra's own sandbox reads names: `osc`, `o0`, `s0`, `render` and `time` are
 * the preview's, read live (so `() => time` moves), and assigning `speed` or
 * `update` sets the preview's. A name the synth doesn't have falls through to
 * the page, which is how `a.fft` follows the sketch's audio; the preview gives
 * its own `a` (see `previewAudio`) so an example's `a.setBins()` can't change
 * the sketch's settings.
 */

/**
 * Turn an example's code into a function of a synth. Throws on a syntax error.
 * `with` needs sloppy mode, which code made by `Function` is unless it asks.
 */
export function compileExample(code) {
  return new Function("synth", `with (synth) {\n${code}\n}`);
}

/**
 * Run an example on a synth. Returns `{ success: true }` or
 * `{ success: false, message }`; never throws.
 */
export function runExample(code, synth) {
  try {
    compileExample(code)(synth);
    return { success: true };
  } catch (error) {
    return { success: false, message: error?.message || String(error) };
  }
}

/**
 * The preview's `a`: reads the sketch's bands (`source().fft`) when there are
 * any, so audio examples move with the music, and keeps its own settings, so
 * `a.setBins(8)` in an example changes nothing outside the preview. After an
 * example's `setBins(n)` there are n bands, the sketch's first n and silence
 * past the ones it has, so `a.fft[7]` is a number, never undefined.
 */
export function previewAudio(source) {
  const defaults = { bins: null, cutoff: 2, smooth: 0.4, scale: 10 };
  const own = { ...defaults };
  const quiet = [0, 0, 0, 0];
  const bands = [];
  return {
    get fft() {
      const fft = source()?.fft;
      const heard = Array.isArray(fft) || ArrayBuffer.isView(fft) ? fft : quiet;
      if (own.bins === null) return heard;
      bands.length = own.bins;
      for (let i = 0; i < own.bins; i++) bands[i] = heard[i] ?? 0;
      return bands;
    },
    get bins() {
      return own.bins ?? this.fft.length;
    },
    setBins: (n) => {
      own.bins = Math.max(1, Math.floor(n) || 1);
    },
    setCutoff: (n) => {
      own.cutoff = n;
    },
    setSmooth: (n) => {
      own.smooth = n;
    },
    setScale: (n) => {
      own.scale = n;
    },
    show: () => {},
    hide: () => {},
    /** Back to following the sketch, for the next example. */
    reset: () => Object.assign(own, defaults),
    settings: own,
  };
}

/** What an example needs that the preview doesn't open by itself. */
export function exampleNeeds(code) {
  if (/\binitCam\s*\(/.test(code)) return "camera";
  if (/\binitScreen\s*\(/.test(code)) return "screen";
  if (/\binitVideo\s*\(/.test(code)) return "video";
  if (/\binitImage\s*\(/.test(code)) return "image";
  if (/\binitStream\s*\(/.test(code)) return "stream";
  if (/\.init\s*\(/.test(code)) return "element";
  return null;
}
