/**
 * A stand-in for a hydra synth with no WebGL, for checking docs examples in
 * `bun test`: every function hydra makes from its `glsl-functions.js` is
 * there, with the same chaining rules (sources start a chain, everything else
 * hangs off one), and every call is recorded. A function argument is called
 * once, the way hydra calls it on a frame, so a mistake inside `() => …`
 * shows up too. A name hydra doesn't have throws, as it would in the app.
 */
import glslFunctions from "hydra-synth/src/glsl/glsl-functions.js";

// hydra adds .fast(), .smooth(), .ease(), .offset() and .fit() to arrays when
// it starts; its own module isn't exported, so these stand in for it
const EASINGS = new Set([
  "linear",
  "easeInQuad",
  "easeOutQuad",
  "easeInOutQuad",
  "easeInCubic",
  "easeOutCubic",
  "easeInOutCubic",
  "easeInQuart",
  "easeOutQuart",
  "easeInOutQuart",
  "easeInQuint",
  "easeOutQuint",
  "easeInOutQuint",
  "sin",
]);
const arrayMethods = {
  fast(speed = 1) {
    this._speed = speed;
    return this;
  },
  smooth(smooth = 1) {
    this._smooth = smooth;
    return this;
  },
  ease(ease = "linear") {
    if (typeof ease !== "function" && !EASINGS.has(ease)) {
      throw new Error(`.ease("${ease}") is not one of hydra's easings`);
    }
    this._smooth = 1;
    return this;
  },
  offset(offset = 0.5) {
    this._offset = offset % 1.0;
    return this;
  },
  fit(low = 0, high = 1) {
    const lowest = Math.min(...this);
    const highest = Math.max(...this);
    const range = highest - lowest || 1;
    const fitted = this.map((n) => low + ((n - lowest) / range) * (high - low));
    fitted._speed = this._speed;
    fitted._smooth = this._smooth;
    return fitted;
  },
};
for (const [name, method] of Object.entries(arrayMethods)) {
  if (typeof Array.prototype[name] !== "function") {
    Object.defineProperty(Array.prototype, name, { value: method, configurable: true });
  }
}

const FUNCTIONS = glslFunctions();
const SOURCES = new Set(FUNCTIONS.filter((f) => f.type === "src").map((f) => f.name));
const METHODS = new Set(FUNCTIONS.filter((f) => f.type !== "src").map((f) => f.name));
const TEXTURE_ARGS = new Set(
  FUNCTIONS.filter((f) => f.type === "combine" || f.type === "combineCoord").map((f) => f.name),
);

export function createStubSynth() {
  const calls = new Set();
  const state = { time: 1.5, outputs: [] };
  const record = (name) => calls.add(name);

  const isTexture = (value) => value && (value.__chain || value.__output || value.__source);

  // Call function arguments once, as hydra does each frame; check arrays
  const touch = (args, name) => {
    for (const arg of args) {
      if (typeof arg === "function") {
        const value = arg({ time: state.time, bpm: 30 });
        if (typeof value !== "number" || Number.isNaN(value)) {
          throw new Error(`${name}: a function argument returned ${value}, not a number`);
        }
      } else if (Array.isArray(arg)) {
        for (const item of arg) {
          if (typeof item !== "number") throw new Error(`${name}: arrays hold numbers only`);
        }
      }
    }
  };

  const chain = () => {
    const self = { __chain: true };
    return new Proxy(self, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === "symbol") return undefined;
        if (prop === "out") {
          return (output) => {
            record("out");
            if (output !== undefined && !output?.__output) {
              throw new Error(".out() takes an output: o0, o1, o2 or o3");
            }
            state.outputs.push(output ?? outputs[0]);
          };
        }
        if (METHODS.has(prop)) {
          return (...args) => {
            record(prop);
            if (TEXTURE_ARGS.has(prop) && !isTexture(args[0])) {
              throw new Error(`.${prop}() needs a texture first: a source, an output or a chain`);
            }
            touch(TEXTURE_ARGS.has(prop) ? args.slice(1) : args, prop);
            return chain();
          };
        }
        throw new Error(`.${prop} is not a hydra function`);
      },
    });
  };

  const outputs = [0, 1, 2, 3].map((i) => ({ __output: true, name: `o${i}` }));
  const sources = [0, 1, 2, 3].map((i) => {
    const source = { __source: true, name: `s${i}` };
    for (const init of ["initCam", "initImage", "initVideo", "initScreen", "initStream", "init"]) {
      source[init] = (...args) => {
        record(init);
        if ((init === "initImage" || init === "initVideo") && typeof args[0] !== "string") {
          throw new Error(`${init}() takes a url`);
        }
        if (init === "init" && (typeof args[0] !== "object" || !args[0]?.src)) {
          throw new Error("init() takes { src: element }");
        }
      };
    }
    source.clear = () => record("clear");
    return source;
  });

  const synth = {
    time: state.time,
    bpm: 30,
    speed: 1,
    fps: undefined,
    width: 1280,
    height: 720,
    mouse: { x: 640, y: 360 },
    update: () => {},
    render: (output) => {
      record("render");
      if (output !== undefined && !output?.__output) {
        throw new Error("render() takes an output, or nothing for all four");
      }
    },
    hush: () => record("hush"),
    setResolution: (w, h) => {
      record("setResolution");
      if (typeof w !== "number" || typeof h !== "number") {
        throw new Error("setResolution(width, height) takes two numbers");
      }
    },
    setFunction: (def) => {
      record("setFunction");
      if (!def?.name || !def?.type || typeof def.glsl !== "string") {
        throw new Error("setFunction() takes { name, type, inputs, glsl }");
      }
      if (def.type === "src") SOURCES.add(def.name);
      else METHODS.add(def.name);
      if (def.type === "src") synth[def.name] = sourceFn(def.name);
    },
    a: {
      fft: [0.2, 0.5, 0.1, 0.7, 0.3, 0.4, 0.6, 0.9],
      setBins: (n) => {
        record("setBins");
        if (!Number.isInteger(n) || n < 1) throw new Error("setBins() takes a whole number");
      },
      setCutoff: () => record("setCutoff"),
      setScale: () => record("setScale"),
      setSmooth: () => record("setSmooth"),
      show: () => record("show"),
      hide: () => record("hide"),
    },
  };

  // Enough of a page for an example that draws on a canvas of its own and
  // hands it to s0.init({ src }): every 2D drawing call does nothing
  const context2d = new Proxy(
    {},
    {
      get: (target, prop) => (prop in target ? target[prop] : () => {}),
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    },
  );
  synth.document = {
    createElement: (tag) => ({ tagName: String(tag).toUpperCase(), getContext: () => context2d }),
  };

  function sourceFn(name) {
    return (...args) => {
      record(name);
      if (name === "src" && !isTexture(args[0])) {
        throw new Error("src() takes a source or an output: s0…s3, o0…o3");
      }
      touch(name === "src" ? args.slice(1) : args, name);
      return chain();
    };
  }
  for (const name of SOURCES) synth[name] = sourceFn(name);
  outputs.forEach((o, i) => {
    synth[`o${i}`] = o;
  });
  sources.forEach((s, i) => {
    synth[`s${i}`] = s;
  });

  return { synth, calls, state };
}
