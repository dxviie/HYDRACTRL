/**
 * The functions hydra's community extensions add, as the docs panel lists
 * them and the editor completes them.
 *
 * An extension's functions are in its script, on its author's server, and
 * upstream's list doesn't name them. So `scripts/update-extensions.js` loads
 * each extension once in a headless browser, notes what it adds, and
 * `describeFunctions` turns that into the `functions` of its entry in
 * `src/data/hydra-extensions.json`:
 *
 *   { name, kind, type?, params?: [{ name, type?, default? }] }
 *
 * `kind` is where it goes: "source" and "global" start an expression, "chain"
 * follows a chain's dot, "input" goes on s0–s3 and "output" on o0–o3. `type`
 * is hydra's own, for the ones declared with `setFunction`. Only those say
 * their parameters; the others are plain JavaScript and have no `params`.
 *
 * No DOM here, so it is tested on its own.
 */
import { scriptUrls } from "./extensionCatalog.js";

const NAME = /^[A-Za-z$][\w$]*$/;
// hydra gives these a texture to combine with before their own inputs
const TAKES_TEXTURE = new Set(["combine", "combineCoord"]);

// --- recording ---------------------------------------------------------------

function paramOf(input, takesTexture) {
  if (takesTexture || input.type === "sampler2D") {
    return { name: "texture", type: "texture" };
  }
  // "_min" is only how the shader avoids its own min
  const param = { name: String(input.name).replace(/^_+(?=\w)/, "") };
  if (input.type) param.type = input.type;
  if (input.default !== undefined && input.default !== null) param.default = input.default;
  return param;
}

function declared(name, { type, inputs = [] }) {
  return {
    name,
    kind: type === "src" ? "source" : "chain",
    type,
    params: inputs.map((input, index) => paramOf(input, index === 0 && TAKES_TEXTURE.has(type))),
  };
}

/**
 * An entry's `functions`, from what the recorder saw (`recordPage.js`):
 * - `definitions`: what went through `setFunction`, `{ name, type, inputs }`
 * - `chain`: the methods it put on chains, new ones and hydra's own that it
 *   replaced, `{ name, sameAs? }`, where `sameAs` names the definition that
 *   is the same function under another name
 * - `input`, `output`, `globals`: names of the functions it put there
 *
 * Names that start with "_" are an extension's own business: they are left
 * out, but `add` made around a declared `_add` takes its parameters. Of the
 * globals only the ones in `pick` are kept, since a script leaves its helpers
 * there too. Returns `{ functions, missing }`, with the picked names that
 * weren't there.
 */
export function describeFunctions(recorded, pick = []) {
  const definitions = new Map(recorded.definitions.map((made) => [made.name, made]));
  const methods = new Map(recorded.chain.map((method) => [method.name, method]));
  const functions = [];
  const add = (fn) => {
    const known = functions.some((other) => other.name === fn.name && other.kind === fn.kind);
    if (NAME.test(fn.name) && !known) functions.push(fn);
  };

  for (const [name, definition] of definitions) {
    if (!name.startsWith("_")) add(declared(name, definition));
    else if (methods.has(name.slice(1))) add(declared(name.slice(1), definition));
  }
  for (const { name, sameAs } of methods.values()) {
    const definition = definitions.get(sameAs);
    add(definition ? declared(name, definition) : { name, kind: "chain" });
  }
  for (const name of recorded.input) add({ name, kind: "input" });
  for (const name of recorded.output) add({ name, kind: "output" });
  for (const name of pick) {
    if (recorded.globals.includes(name)) add({ name, kind: "global" });
  }
  return { functions, missing: pick.filter((name) => !recorded.globals.includes(name)) };
}

// --- how a function is written -------------------------------------------------

const PREFIX = { source: "", global: "", chain: ".", input: "s0.", output: "o0." };

/** What goes before a function's name: "." on a chain, "s0." on an input. */
export function prefixOf(fn) {
  return PREFIX[fn.kind];
}

const literal = (value) => (typeof value === "string" ? value : JSON.stringify(value));

/** A parameter as the hint shows it: "amount = 1". */
export function paramLabel(param) {
  return param.default === undefined ? param.name : `${param.name} = ${literal(param.default)}`;
}

/** What is between a function's brackets: its parameters, or "…" when it doesn't say. */
export function argsOf(fn) {
  return fn.params ? fn.params.map(paramLabel).join(", ") : "…";
}

/** A call to put into a sketch, with the defaults: ".colreflect(osc(), 1)". */
export function callOf(fn) {
  const args = [];
  for (const param of fn.params ?? []) {
    if (param.type === "texture") args.push("osc()");
    else if (param.default !== undefined) args.push(literal(param.default));
    else break; // nothing to give it, nor what comes after
  }
  return `${prefixOf(fn)}${fn.name}(${args.join(", ")})`;
}

// --- what the panel shows --------------------------------------------------------

// hydra's own category for each type of function
const CATEGORY_OF_TYPE = {
  src: "sources",
  coord: "geometry",
  color: "color",
  combine: "blend",
  combineCoord: "modulate",
};
// What the ones without a type go under, and whose color they take
const GROUP_OF_KIND = {
  source: { title: "sources", category: "sources" },
  chain: { title: "on a chain", category: null },
  input: { title: "on an input", category: "external" },
  output: { title: "on an output", category: null },
  global: { title: "functions", category: null },
};

/**
 * An entry's functions under hydra's own categories, in their order, then the
 * ones without a type: `[{ title, color, functions }]`. `categories` are the
 * ones of `src/data/hydra-functions.json`; `color` is null outside them.
 */
export function groupFunctions(entry, categories) {
  const groups = new Map();
  const put = (key, title, color) => groups.set(key, { title, color, functions: [] });
  for (const [key, { title, color }] of Object.entries(categories)) {
    put(key, title.toLowerCase(), color);
  }
  for (const [kind, { title, category }] of Object.entries(GROUP_OF_KIND)) {
    put(`kind:${kind}`, title, categories[category]?.color ?? null);
  }
  for (const fn of entry.functions ?? []) {
    groups.get(CATEGORY_OF_TYPE[fn.type] ?? `kind:${fn.kind}`).functions.push(fn);
  }
  return [...groups.values()].filter((group) => group.functions.length > 0);
}

// Code without its comments: whole lines and /* … */, so addresses stay whole
const withoutComments = (code) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** The first of an entry's examples that calls the function, or -1. */
export function exampleUsing(entry, fn) {
  const name = fn.name.replace(/\$/g, "\\$&");
  const starts = fn.kind === "source" || fn.kind === "global";
  const call = new RegExp(starts ? `(?<![\\w$.])${name}\\s*\\(` : `\\.\\s*${name}\\s*\\(`);
  return entry.examples.findIndex((code) => call.test(withoutComments(code)));
}

// --- which extensions a sketch loads -----------------------------------------------

/** A script's address without the version in it: any one of them is the extension. */
function versionless(url) {
  return url.replace(/(?<=[^/])@[^/]+/g, "").replace(/\/$/, "");
}

const scriptIndexes = new WeakMap();

// Script address -> the entry that is loaded from it. Some examples load their
// extension from another address than the load line: that one counts as well
// when no other entry uses it.
function scriptIndex(catalog) {
  let index = scriptIndexes.get(catalog);
  if (index) return index;
  index = new Map();
  const entries = catalog.groups.flatMap((group) => group.entries);
  for (const entry of entries) {
    for (const url of scriptUrls(entry.load ?? "")) index.set(versionless(url), entry);
  }
  const others = new Map();
  for (const entry of entries) {
    for (const url of new Set(scriptUrls(entry.examples.join("\n")).map(versionless))) {
      if (!index.has(url)) others.set(url, others.has(url) ? null : entry);
    }
  }
  for (const [url, entry] of others) if (entry) index.set(url, entry);
  scriptIndexes.set(catalog, index);
  return index;
}

/** The entries loaded from `urls`, each once, in the order they are loaded last. */
export function loadedEntries(catalog, urls) {
  const index = scriptIndex(catalog);
  const entries = new Set();
  for (const url of urls) {
    const entry = index.get(versionless(url));
    if (!entry) continue;
    entries.delete(entry);
    entries.add(entry);
  }
  return [...entries];
}

/** The first entry with a function of this name, or null. */
export function entryWithFunction(catalog, name) {
  for (const group of catalog.groups) {
    const entry = group.entries.find((one) => one.functions?.some((fn) => fn.name === name));
    if (entry) return entry;
  }
  return null;
}

/**
 * What the scripts at `urls` add, by where it goes: maps of name to
 * `{ ...fn, entry, rank, also }` for `start` (sources and globals), `chain`,
 * `input` and `output`. Of two extensions with a function of the same name
 * the one loaded last has it; `also` names the others.
 */
export function addedFunctions(catalog, urls) {
  const added = { start: new Map(), chain: new Map(), input: new Map(), output: new Map() };
  loadedEntries(catalog, urls).forEach((entry, rank) => {
    for (const fn of entry.functions ?? []) {
      const place = added[fn.kind] ?? added.start;
      const before = place.get(fn.name);
      const also = before ? [...before.also, before.entry.name] : [];
      place.set(fn.name, { ...fn, entry, rank, also });
    }
  });
  return added;
}
