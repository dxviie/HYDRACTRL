/**
 * The docs panel's view of `src/data/hydra-functions.json`: the tree of
 * categories and functions, filtering it, and how each function is written
 * when it is called. No DOM here, so it is tested on its own.
 */
import { exampleNeeds } from "./runExample.js";

/** The categories in order: { key, title, color, functions: [name…] }. */
export function categoriesOf(data) {
  return Object.entries(data.categories).map(([key, category]) => ({
    key,
    title: category.title,
    color: category.color,
    functions: category.functions.filter((name) => data.functions[name]),
  }));
}

/** The category a function is listed under, or null. */
export function categoryOf(data, name) {
  return categoriesOf(data).find((category) => category.functions.includes(name)) ?? null;
}

/**
 * The tree narrowed to functions whose name contains `query` (any case), in
 * the categories' order. An empty query keeps everything.
 */
export function filterCategories(data, query) {
  const needle = query.trim().toLowerCase();
  return categoriesOf(data)
    .map((category) => ({
      ...category,
      functions: needle
        ? category.functions.filter((name) => name.toLowerCase().includes(needle))
        : category.functions,
    }))
    .filter((category) => category.functions.length > 0);
}

/**
 * The functions in the order the tree shows them, skipping folded
 * categories unless the tree is filtered: what the arrow keys step through.
 */
export function visibleFunctions(categories, isOpen, filtered) {
  return categories.flatMap((category) =>
    filtered || isOpen(category.key) ? category.functions : [],
  );
}

/**
 * The docs entry for a word in the code, as the cursor or a link names it:
 * `kaleid`, or a property such as `fft` in `a.fft`. Null when there is none.
 */
export function entryFor(data, word) {
  if (typeof word !== "string" || !word) return null;
  return Object.hasOwn(data.functions, word) ? word : null;
}

/**
 * How a function is written in a sketch, parameters with their defaults:
 * `osc(frequency = 60, …)`, `.kaleid(nSides = 4)`, `s0.initCam(index = 0)`,
 * `[…].fast(speed = 1)`, `a.setBins(bins = 4)`, `a.fft[band]`, `time`.
 */
export function signatureOf(data, name) {
  const entry = data.functions[name];
  const category = categoryOf(data, name)?.key;
  const params = (entry?.params ?? [])
    .map((param) => (param.default !== undefined ? `${param.name} = ${param.default}` : param.name))
    .join(", ");
  if (name === "fft") return { prefix: "a.", name: "fft", args: "[band]", call: false };
  if (category === "audio") return { prefix: "a.", name, args: params, call: true };
  if (category === "array") return { prefix: "[…].", name, args: params, call: true };
  if (category === "external") return { prefix: "s0.", name, args: params, call: true };
  if (entry?.syntaxType === "method" || entry?.syntaxType === "property") {
    return { prefix: ".", name, args: params, call: true };
  }
  if (entry?.syntaxType === "global") return { prefix: "", name, args: "", call: false };
  return { prefix: "", name, args: params, call: true };
}

/** The signature as one line of text, as the panel and its copy show it. */
export function signatureText(signature) {
  const { prefix, name, args, call } = signature;
  return call ? `${prefix}${name}(${args})` : `${prefix}${name}${args}`;
}

/**
 * The examples of a function, each with what it needs that the preview
 * doesn't open by itself (camera, screen, video…), or null.
 */
export function examplesOf(data, name) {
  return (data.functions[name]?.examples ?? []).map((example) => ({
    ...example,
    needs: exampleNeeds(example.code),
  }));
}

// What the preview may open without being asked: the app's own picture, a
// canvas the example draws. A camera, a screen or a video wait for a click.
const QUIET_NEEDS = new Set([null, "image", "element"]);

/** Whether the preview may run an example by itself, without a click. */
export function runsByItself(example) {
  return QUIET_NEEDS.has(example.needs ?? null);
}

/** The first example the preview runs by itself, or -1. */
export function firstAutoExample(examples) {
  return examples.findIndex(runsByItself);
}
