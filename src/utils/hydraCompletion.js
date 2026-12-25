/**
 * Autocomplete for hydra code that knows where the cursor is: after a chain's
 * dot it offers what chains take (kaleid, out…), after `a.` the audio, after
 * `s0.` the inputs, after an array its helpers, inside `out(` the outputs,
 * inside `.ease("` the easings, and at the start of a line what starts one
 * (osc, noise, src, time…). Nothing in comments or strings. CodeMirror does
 * the matching, so `modr` finds modulateRotate; the functions people reach
 * for most come first.
 *
 * Accepting a function writes `name()` with the cursor between the brackets;
 * a `)` typed there steps over the one it wrote. While the cursor is in a
 * hydra function's brackets, a hint shows its parameters, the current one
 * marked, with what it does.
 *
 * The sketch's own helpers and the functions it registers with setFunction
 * are offered and hinted too, from both tabs (`sketchFunctions.js`): the
 * editor tells it the other tab's code through `otherTab`.
 *
 * So are the functions of hydra's community extensions, once the code in
 * either tab loads one: the snapshot of the extensions list says what each
 * adds (`../docs/extensionFunctions.js`), so nothing has to run first.
 *
 * In `loadScript(` it offers hydra's community extensions by name
 * (`src/data/hydra-extensions.json`, the list the docs panel shows) and
 * writes the address of the one picked.
 *
 * Everything reads the editor state only (the syntax tree of the code), so it
 * is tested without a page.
 */
import { startCompletion } from "@codemirror/autocomplete";
import { localCompletionSource, scopeCompletionSource } from "@codemirror/lang-javascript";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  Facet,
  Prec,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { EditorView, keymap, showTooltip } from "@codemirror/view";

import extensionNotes from "../data/hydra-extensions-notes.json" assert { type: "json" };
import extensions from "../data/hydra-extensions.json" assert { type: "json" };
import hydraData from "../data/hydra-functions.json" assert { type: "json" };
import {
  addedFunctions,
  argsOf,
  entryWithFunction,
  paramLabel,
} from "../docs/extensionFunctions.js";
import { combineScopes, scanCode } from "./sketchFunctions.js";

// --- what there is to offer ------------------------------------------------

const CATEGORY_OF = new Map();
const CATEGORY_RANK = new Map();
Object.entries(hydraData.categories).forEach(([key, category], rank) => {
  CATEGORY_RANK.set(key, rank);
  for (const name of category.functions) CATEGORY_OF.set(name, key);
});
const inCategory = (...keys) =>
  Object.keys(hydraData.functions).filter((name) => keys.includes(CATEGORY_OF.get(name)));

/** What chains take: the texture functions, and out. */
export const CHAIN_METHODS = [...inCategory("color", "geometry", "blend", "modulate"), "out"];
/** What starts a chain. */
export const SOURCES = inCategory("sources").filter((name) => name !== "out");
/** What `s0.` to `s3.` take. */
export const SOURCE_INITS = inCategory("external");
/** What arrays take once hydra has started. */
export const ARRAY_METHODS = inCategory("array");
/** What `a.` takes: the bands and their settings. */
export const AUDIO_MEMBERS = [...inCategory("audio"), "hide"];
/** Settings, and values to read or set (time, mouse, speed…). */
export const SETTINGS = inCategory("settings");

// Names written without brackets: values to read, or to set (speed = 2)
const VALUES = new Set(["time", "mouse", "width", "height", "speed", "bpm", "update", "fft"]);
// What hydra calls a function that takes a texture first (add, modulate…)
const TAKES_TEXTURE = new Set(
  Object.entries(hydraData.functions)
    .filter(([, entry]) => entry.params?.[0]?.name === "texture")
    .map(([name]) => name),
);
const OUTPUTS = ["o0", "o1", "o2", "o3"];
const INPUTS = ["s0", "s1", "s2", "s3"];
const EASINGS = [
  "linear",
  "sin",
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
];
// JavaScript's own objects: what follows their dot is JavaScript's business
const JS_GLOBALS = new Set([
  "Math",
  "JSON",
  "Number",
  "Object",
  "Array",
  "String",
  "Date",
  "console",
]);
// p5 sketches set these on their instance (p5.draw = …)
const P5_MEMBERS = ["setup", "draw", "mousePressed", "mouseReleased", "mouseMoved"];

// How often a function turns up in sketches: the common ones come first
// among equally good matches (CodeMirror adds this to its match score)
const POPULAR = {
  osc: 3,
  noise: 3,
  shape: 2,
  voronoi: 2,
  src: 3,
  solid: 1,
  gradient: 1,
  out: 3,
  modulate: 3,
  rotate: 2,
  kaleid: 2,
  color: 2,
  scale: 2,
  repeat: 2,
  blend: 2,
  add: 2,
  mult: 2,
  diff: 1,
  mask: 1,
  layer: 1,
  colorama: 1,
  luma: 1,
  thresh: 1,
  pixelate: 1,
  saturate: 1,
  brightness: 1,
  contrast: 1,
  scrollX: 1,
  scrollY: 1,
  modulateScale: 1,
  modulateRotate: 1,
  time: 2,
  render: 1,
  fft: 2,
  fast: 2,
};

const EXTRA_INFO = {
  hide: { description: "Hide the bands a.show() drew.", params: [] },
  o: "An output: chains draw into it with .out(oN), src(oN) reads it back, render(oN) shows it.",
  s: "An input: a camera, screen, picture or video once s0.initCam() or the like opened it.",
  a: "The sound: a.fft[0] and up are the bands, 0 (quiet) to about 1.",
  Math: "JavaScript's maths: Math.sin, Math.random, Math.PI…",
};
const P5_INFO = "A p5 sketch's own function";

function signatureOf(name) {
  const params = hydraData.functions[name]?.params ?? [];
  return params.map((p) => (p.default !== undefined ? `${p.name} = ${p.default}` : p.name));
}

function infoOf(name) {
  const entry = hydraData.functions[name];
  if (!entry) return EXTRA_INFO[name]?.description;
  const example = entry.examples?.[0]?.code;
  return example ? `${entry.description}\n\nExample:\n${example}` : entry.description;
}

function sectionOf(name) {
  const key = CATEGORY_OF.get(name);
  if (!key) return undefined;
  return { name: hydraData.categories[key].title.toLowerCase(), rank: CATEGORY_RANK.get(key) };
}

const OWN_SECTION = { name: "your code", rank: 90 };
// What HYDRACTRL itself gives a sketch to read
const HYDRACTRL_OPTIONS = [
  ["nanoX", "Where the XY pad's dot is, from 0 at the left to 1 at the right."],
  ["nanoY", "Where the XY pad's dot is, from 0 at the bottom to 1 at the top."],
].map(([label, info]) => ({
  label,
  type: "variable",
  info: `${info} Use it in a function: osc(() => 10 + ${label} * 40)`,
  section: { name: "hydractrl", rank: 50 },
  boost: 1,
}));
const IO_SECTION = { name: "outputs and inputs", rank: -1 };

// The scripts `loadScript(` can be given by name: the entries of hydra's
// extensions list that are loaded with a loadScript call, without the ones
// our notes mark as broken
const LOAD_SCRIPT = /\bloadScript\s*\(\s*(["'`])([^"'`\s]+)\1/;
export const SCRIPTS = extensions.groups.flatMap((group) =>
  group.entries.flatMap((entry) => {
    const url = entry.load?.match(LOAD_SCRIPT)?.[2];
    if (!url || extensionNotes[entry.id]?.broken) return [];
    // Lines after the call (an init, a setup) are for the docs to show
    const more = entry.load.trim().includes("\n");
    const about = [entry.description, entry.author && `by ${entry.author}`];
    if (extensionNotes[entry.id]?.text) about.push(extensionNotes[entry.id].text);
    if (more) about.push("It needs more lines than this one: see it in the docs.");
    return [{ name: entry.name, url, group: group.title, info: about.filter(Boolean).join("\n") }];
  }),
);
const LOAD_SCRIPT_INFO =
  'Load a hydra extension or another script, once, before the sketch goes on: await loadScript("https://…"). Its brackets offer hydra\'s extensions by name; the docs show them with examples.';

function hydraOption(name, { type = "function", boost = 0 } = {}) {
  const value = VALUES.has(name);
  const params = signatureOf(name);
  return {
    label: name,
    type: value ? "variable" : type,
    detail: value ? undefined : `(${params.join(", ")})`,
    info: infoOf(name),
    section: sectionOf(name),
    boost: (POPULAR[name] ?? 0) + boost,
    apply: value ? name : applyCall(name),
  };
}

const ioOption = (name, boost = 0) => ({
  label: name,
  type: "constant",
  info: EXTRA_INFO[name[0]],
  section: IO_SECTION,
  boost,
});

// --- what the sketch makes itself ------------------------------------------

/**
 * The other tab's code, `{ tab: "main" | "setup", code }`, from a function
 * the editor provides; without one only the open tab counts.
 */
export const otherTab = Facet.define({ combine: (values) => values[0] ?? null });

const EMPTY_SCOPE = {
  helpers: new Map(),
  registered: new Map(),
  added: addedFunctions(extensions, []),
};
const isChain = (node, read) => receiverKind(read, node) === "chain";

// One reading per version of the open tab's syntax tree, and of the other
// tab's code, so moving the cursor costs nothing
const openScans = new WeakMap();
let otherScan = { code: null, scan: null };
// What the extensions add that the code loaded last time it was asked
let lastAdded = { key: "", added: EMPTY_SCOPE.added };

function withExtensions(scope) {
  const key = scope.scripts.join("\n");
  if (key !== lastAdded.key) lastAdded = { key, added: addedFunctions(extensions, scope.scripts) };
  return { ...scope, added: lastAdded.added };
}

/**
 * The functions the open tab can call besides hydra's: the sketch's helpers,
 * the ones it registers, and `added`, by the extensions it loads.
 */
export function sketchScope(state) {
  const tree = syntaxTree(state);
  let open = openScans.get(tree);
  if (!open) {
    open = scanCode(state.doc.toString(), { tree, isTexture: isChain });
    openScans.set(tree, open);
  }
  const other = state.facet(otherTab)?.();
  if (!other?.code) return withExtensions(combineScopes(open, null));
  if (otherScan.code !== other.code) {
    otherScan = { code: other.code, scan: scanCode(other.code, { isTexture: isChain }) };
  }
  return withExtensions(combineScopes(open, otherScan.scan, other.tab));
}

/** Functions registered with setFunction that go on a chain (not sources). */
function registeredMethods(scope) {
  return [...scope.registered.values()].filter((r) => r.type !== "src").map((r) => r.name);
}

/** What a chain takes that hydra doesn't have itself, by name: the sketch's, or an extension's. */
function chainMethod(scope, name) {
  const registered = scope.registered.get(name);
  return registered && registered.type !== "src" ? registered : scope.added.chain.get(name);
}

const unique = (names) => [...new Set(names)];

// --- where the cursor is ---------------------------------------------------

const reader = (state) => (node) => state.sliceDoc(node.from, node.to);

/**
 * What the thing before a dot is: "chain" (a hydra chain), "array", "audio"
 * (`a`), "input" (s0–s3), "output" (o0–o3, which take nothing), "js" (Math
 * and friends), "other" (a name of the sketch's own, or p5's), or null when
 * nothing follows its dot (a number, `.out()`'s result). `read` gives a
 * node's text; `scope` is what the sketch defines (`sketchScope`).
 */
export function receiverKind(read, node, scope = EMPTY_SCOPE) {
  if (!node) return null;
  switch (node.name) {
    case "VariableName": {
      const name = read(node);
      if (name === "a") return "audio";
      if (/^s[0-3]$/.test(name)) return "input";
      if (/^o[0-3]$/.test(name)) return "output";
      if (JS_GLOBALS.has(name)) return "js";
      return "other";
    }
    case "ArrayExpression":
      return "array";
    case "ParenthesizedExpression":
      return receiverKind(read, node.firstChild?.nextSibling, scope);
    case "CallExpression": {
      const callee = node.firstChild;
      if (callee?.name === "VariableName") {
        const name = read(callee);
        const helper = scope.helpers.get(name);
        if (helper) return helper.returnsTexture ? "chain" : "other";
        const source =
          SOURCES.includes(name) ||
          scope.registered.get(name)?.type === "src" ||
          scope.added.start.get(name)?.kind === "source";
        return source ? "chain" : "other";
      }
      if (callee?.name === "MemberExpression") {
        const property = callee.lastChild;
        const name = property?.name === "PropertyName" ? read(property) : "";
        const before = receiverKind(read, callee.firstChild, scope);
        if (before === "array" && ARRAY_METHODS.includes(name)) return "array";
        if (name === "out") return null;
        if (before === "chain" || before === "other") {
          const chains = CHAIN_METHODS.includes(name) || chainMethod(scope, name);
          return chains ? "chain" : "other";
        }
        return null;
      }
      return null;
    }
    default:
      return null;
  }
}

/** The call whose brackets hold `node`, and which argument it is. */
function enclosingCall(state, node, pos, scope = EMPTY_SCOPE) {
  const read = reader(state);
  for (let n = node; n; n = n.parent) {
    if (n.name !== "ArgList") continue;
    const closed = n.lastChild?.name === ")";
    if (pos <= n.from || (closed && pos >= n.to)) continue;
    let index = 0;
    for (let child = n.firstChild; child && child.from < pos; child = child.nextSibling) {
      if (child.name === ",") index++;
    }
    const call = n.parent;
    const callee = call?.firstChild;
    if (!callee) return null;
    if (callee.name === "VariableName") {
      return { name: read(callee), receiver: null, index, args: n };
    }
    if (callee.name === "MemberExpression" && callee.lastChild?.name === "PropertyName") {
      return {
        name: read(callee.lastChild),
        receiver: receiverKind(read, callee.firstChild, scope),
        index,
        args: n,
      };
    }
    return null;
  }
  return null;
}

const chainNames = (scope) =>
  unique([...CHAIN_METHODS, ...registeredMethods(scope), ...scope.added.chain.keys()]);

/** The names that go after a dot on a receiver of this kind. */
function membersFor(kind, scope = EMPTY_SCOPE) {
  switch (kind) {
    case "chain":
      return chainNames(scope);
    case "array":
      return ARRAY_METHODS;
    case "audio":
      return AUDIO_MEMBERS;
    case "input":
      return unique([...SOURCE_INITS, ...scope.added.input.keys()]);
    case "output":
      return [...scope.added.output.keys()];
    case "other":
      return [...chainNames(scope), ...P5_MEMBERS];
    default:
      return [];
  }
}

/**
 * What to offer at `pos`:
 * - `{ kind: "member", receiver, from }` after a dot
 * - `{ kind: "easing", from }` in `.ease("…")`
 * - `{ kind: "script", from, to?, quote? }` in `loadScript(…)`: in its string
 *   (`quote` is the one it opened with, `to` where its text ends) or where
 *   the string goes
 * - `{ kind: "output" | "texture" | "expression", from, word }` elsewhere
 * - null in comments, strings and numbers
 */
export function completionPlace(state, pos, scope = sketchScope(state)) {
  const node = syntaxTree(state).resolveInner(pos, -1);
  if (/Comment/.test(node.name)) return null;
  if (node.name === "String" || node.name === "TemplateString") {
    const call = enclosingCall(state, node, pos, scope);
    const quote = state.sliceDoc(node.from, node.from + 1);
    const closed = node.to - node.from > 1 && state.sliceDoc(node.to - 1, node.to) === quote;
    if (call?.name === "ease" && call.index === 0 && call.receiver === "array") {
      if (closed && pos >= node.to) return null;
      return { kind: "easing", from: node.from + 1 };
    }
    if (call?.name === "loadScript" && call.index === 0 && call.receiver === null) {
      if (closed && pos >= node.to) return null;
      // The whole address is replaced, what follows the cursor included; a
      // string left open ends with its line
      const to = closed ? node.to - 1 : Math.min(node.to, state.doc.lineAt(pos).to);
      return { kind: "script", from: node.from + 1, to, quote };
    }
    return null;
  }
  if (node.name === "Number") return null;

  if (node.name === "." || node.name === "PropertyName") {
    const member = node.parent;
    if (member?.name !== "MemberExpression") return null;
    return {
      kind: "member",
      receiver: receiverKind(reader(state), member.firstChild, scope),
      from: node.name === "." ? pos : node.from,
    };
  }

  const word = node.name === "VariableName" ? node : null;
  const from = word ? word.from : pos;
  const call = enclosingCall(state, node, pos, scope);
  if (call && !(call.receiver === null && scope.helpers.has(call.name))) {
    if (call.name === "loadScript" && !call.receiver && call.index === 0) {
      return { kind: "script", from };
    }
    if ((call.name === "out" && call.receiver) || (call.name === "render" && !call.receiver)) {
      return { kind: "output", from, word: !!word };
    }
    const type = chainMethod(scope, call.name)?.type;
    const combines = type === "combine" || type === "combineCoord";
    const takesTexture =
      (call.name === "src" && !call.receiver) ||
      (call.receiver && (TAKES_TEXTURE.has(call.name) || combines) && call.name !== "src");
    if (takesTexture && call.index === 0) return { kind: "texture", from, word: !!word };
  }
  return { kind: "expression", from, word: !!word };
}

// --- the completion source -----------------------------------------------

const WORD = /^[\w$]*$/;

const REGISTERED_SECTION = { name: "setFunction", rank: 89 };

/** A helper of the sketch's own, or a function it registered. */
function sketchOption(fn, section, type = "function") {
  const doc = [
    fn.summary,
    ...fn.params.filter((p) => p.description).map((p) => `${p.name}: ${p.description}`),
  ];
  return {
    label: fn.name,
    type,
    detail: `(${fn.params.map((p) => p.label).join(", ")})`,
    info: doc.filter(Boolean).join("\n") || undefined,
    section,
    apply: applyCall(fn.name),
  };
}

/** What an extension adds after a receiver of this kind, by name. */
function addedMembers(scope, receiver) {
  if (receiver === "input" || receiver === "output") return scope.added[receiver];
  return receiver === "chain" || receiver === "other" ? scope.added.chain : null;
}

/** Whose function it is, and what hydra says of the one it takes the place of. */
function addedInfo(fn) {
  const { entry, also } = fn;
  const lines = [`From ${entry.name}${entry.author ? `, by ${entry.author}` : ""}.`];
  if (also.length) lines.push(`${also.join(" and ")} has one too: the one loaded last is used.`);
  if (hydraData.functions[fn.name]) {
    lines.push(`In place of hydra's own: ${hydraData.functions[fn.name].description}`);
  }
  return lines.join("\n");
}

/**
 * Where the extensions' sections go among hydra's categories when `word` has
 * been typed. The list shows sections whole, so an extension under all of
 * hydra's would have its `colreflect` below every loose match for "col"
 * (`scroll`). One with a name that starts with the word comes right after the
 * last category that has one too; the others, and all of them before anything
 * is typed, come after hydra's.
 */
function addedRanks(word, hydraNames, added) {
  const typed = word.toLowerCase();
  const starts = (name) => name.toLowerCase().startsWith(typed);
  const matching = hydraNames
    .filter(starts)
    .map((name) => CATEGORY_RANK.get(CATEGORY_OF.get(name)));
  const after = Math.max(-1, ...matching.filter((rank) => rank !== undefined));
  const ranks = new Map();
  for (const { name, entry, rank } of added) {
    if (typed && starts(name)) ranks.set(entry, after + 0.5 + rank / 1000);
    else if (!ranks.has(entry)) ranks.set(entry, 20 + rank);
  }
  return ranks;
}

/** A function of an extension the code loads. */
function addedOption(fn, ranks, type = "function") {
  return {
    label: fn.name,
    type,
    detail: `(${argsOf(fn)})`,
    info: addedInfo(fn),
    section: { name: fn.entry.name, rank: ranks.get(fn.entry) },
    boost: hydraData.functions[fn.name] ? (POPULAR[fn.name] ?? 0) : 0,
    apply: applyCall(fn.name),
  };
}

async function ownNames(context, scope) {
  const result = await localCompletionSource(context);
  const locals = (result?.options ?? [])
    .filter((option) => !scope.helpers.has(option.label))
    .map((option) => ({ ...option, section: OWN_SECTION, boost: -1 }));
  const helpers = [...scope.helpers.values()].map((fn) => sketchOption(fn, OWN_SECTION));
  const sources = [...scope.registered.values()]
    .filter((fn) => fn.type === "src")
    .map((fn) => sketchOption(fn, REGISTERED_SECTION));
  return [...helpers, ...sources, ...locals];
}

/** The completions for a CodeMirror CompletionContext, or null. */
export async function hydraCompletionSource(context) {
  const scope = sketchScope(context.state);
  const place = completionPlace(context.state, context.pos, scope);
  if (!place) return null;
  const typed = context.state.sliceDoc(place.from, context.pos);

  if (place.kind === "member") {
    if (place.receiver === "js") return scopeCompletionSource(globalThis)(context);
    const names = membersFor(place.receiver, scope);
    if (!names.length) return null;
    const members = addedMembers(scope, place.receiver) ?? new Map();
    const ranks = addedRanks(
      typed,
      names.filter((name) => !members.has(name)),
      [...members.values()],
    );
    const options = names.map((name) => {
      if (P5_MEMBERS.includes(name)) {
        return { label: name, type: "property", info: P5_INFO, section: { name: "p5", rank: 99 } };
      }
      const registered = scope.registered.get(name);
      if (registered && !hydraData.functions[name]) {
        return sketchOption(registered, REGISTERED_SECTION, "method");
      }
      const added = registered ? null : members.get(name);
      if (added) return addedOption(added, ranks, "method");
      return hydraOption(name, { type: place.receiver === "chain" ? "method" : "function" });
    });
    return { from: place.from, options, validFor: members.size ? undefined : WORD };
  }

  if (place.kind === "easing") {
    const options = EASINGS.map((name) => ({ label: name, type: "text" }));
    return { from: place.from, options, validFor: WORD };
  }

  if (place.kind === "script") {
    const options = SCRIPTS.map((script) => ({
      label: script.name,
      type: "text",
      detail: new URL(script.url).hostname,
      info: script.info,
      section: { name: script.group.toLowerCase() },
      apply: applyScript(script.url, place),
    }));
    // Names have spaces and brackets; an address being typed matches none
    return { from: place.from, options, validFor: place.quote ? /^[^"'`\n]*$/ : /^[\w$ .-]*$/ };
  }

  // A bare position (after "(" or ","): only when asked, with Ctrl/⌘+Space
  if (!place.word && !context.explicit) return null;

  if (place.kind === "output") {
    return { from: place.from, options: OUTPUTS.map((o) => ioOption(o)), validFor: WORD };
  }

  // An extension's function in place of hydra's of the same name, and neither
  // where the sketch has one of its own
  const own = (name) => scope.helpers.has(name) || scope.registered.has(name);
  const added = [...scope.added.start.values()].filter((fn) => !own(fn.name));
  const replaced = new Set(added.map((fn) => fn.name));
  const hydraNames = [...SOURCES, ...SETTINGS].filter((name) => !replaced.has(name));
  const ranks = addedRanks(typed, hydraNames, added);
  const options = hydraNames.map((name) => hydraOption(name));
  options.push(...added.map((fn) => addedOption(fn, ranks)));
  const sources = new Set([
    ...SOURCES,
    ...added.filter((fn) => fn.kind === "source").map((fn) => fn.name),
  ]);
  const io = [...OUTPUTS, ...INPUTS, "a"].map((name) => ioOption(name));
  if (place.kind === "texture") {
    // A texture comes first: a source, an output, an input
    for (const option of [...options, ...io]) {
      const wanted = sources.has(option.label) || /^[os][0-3]$/.test(option.label);
      option.boost = (option.boost ?? 0) + (wanted ? 5 : -5);
    }
  }
  const javascript = { label: "Math", type: "namespace", info: EXTRA_INFO.Math, boost: -1 };
  const loadScript = {
    label: "loadScript",
    type: "function",
    detail: "(url)",
    info: LOAD_SCRIPT_INFO,
    section: { name: "extensions", rank: 60 },
    // Its brackets open on the extensions to pick from
    apply: (view, completion, from, to) => {
      applyCall("loadScript")(view, completion, from, to);
      startCompletion(view);
    },
  };
  return {
    from: place.from,
    options: [
      ...options,
      ...io,
      ...HYDRACTRL_OPTIONS,
      loadScript,
      javascript,
      ...(await ownNames(context, scope)),
    ],
    // Where the extensions' sections go depends on the word: ask again as it grows
    validFor: added.length ? undefined : WORD,
  };
}

// --- writing a call: name(), and stepping over its ")" -------------------

class TypedParen extends RangeValue {}
const typedParen = new TypedParen();
const addParen = StateEffect.define();

/**
 * The closing brackets accepting a completion wrote, so that a ")" typed in
 * front of one steps over it. They are forgotten once the cursor leaves
 * their line, the way CodeMirror's own bracket closing does it.
 */
export const writtenParens = StateField.define({
  create: () => RangeSet.empty,
  update(parens, tr) {
    let next = parens.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(addParen)) next = next.update({ add: [typedParen.range(effect.value)] });
    }
    if (tr.selection) {
      const line = tr.state.doc.lineAt(tr.selection.main.head);
      next = next.update({ filter: (from) => from >= line.from && from <= line.to });
    }
    return next;
  },
});

function hasWrittenParen(state, pos) {
  let found = false;
  state.field(writtenParens, false)?.between(pos, pos + 1, (from) => {
    if (from === pos) found = true;
  });
  return found;
}

/**
 * The change that accepts a call completion between `from` and `to`: `name()`
 * with the cursor inside, or just the name when a "(" already follows.
 */
export function callInsertion(state, name, from, to) {
  if (state.sliceDoc(to, to + 1) === "(") {
    return {
      changes: { from, to, insert: name },
      selection: EditorSelection.cursor(from + name.length + 1),
    };
  }
  const close = from + name.length + 1;
  return {
    changes: { from, to, insert: `${name}()` },
    selection: EditorSelection.cursor(close),
    effects: addParen.of(close),
  };
}

function applyCall(name) {
  return (view, _completion, from, to) => {
    view.dispatch({ ...callInsertion(view.state, name, from, to), userEvent: "input.complete" });
  };
}

/**
 * The change that writes a script's address in `loadScript(`: in the string
 * the cursor is in, in place of all of its text (and closing it when it was
 * left open), or as a string of its own where there was none.
 */
export function scriptInsertion(state, url, place, from, to) {
  if (!place.quote) {
    const insert = `"${url}"`;
    return {
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + insert.length),
    };
  }
  const end = Math.max(to, place.to);
  const closed = state.sliceDoc(end, end + 1) === place.quote;
  return {
    changes: { from, to: end, insert: closed ? url : `${url}${place.quote}` },
    selection: EditorSelection.cursor(from + url.length + 1),
  };
}

function applyScript(url, place) {
  return (view, _completion, from, to) => {
    view.dispatch({
      ...scriptInsertion(view.state, url, place, from, to),
      userEvent: "input.complete",
    });
  };
}

/** The change for typing ")" at `pos`: step over a written one, or null. */
export function overtype(state, pos) {
  if (state.sliceDoc(pos, pos + 1) !== ")" || !hasWrittenParen(state, pos)) return null;
  return { selection: EditorSelection.cursor(pos + 1), userEvent: "input.type" };
}

/** The change for Backspace in a written `()`: both go, or null. */
export function deleteWrittenPair(state, pos) {
  if (state.sliceDoc(pos - 1, pos + 1) !== "()" || !hasWrittenParen(state, pos)) return null;
  return { changes: { from: pos - 1, to: pos + 1 }, userEvent: "delete.backward" };
}

const parenHandling = [
  writtenParens,
  EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== ")" || from !== to || !view.state.selection.main.empty) return false;
    const spec = overtype(view.state, from);
    if (!spec) return false;
    view.dispatch(spec);
    return true;
  }),
  // Before the default keymap, whose Backspace would take only the "("
  Prec.high(
    keymap.of([
      {
        key: "Backspace",
        run: (view) => {
          const { main } = view.state.selection;
          if (!main.empty) return false;
          const spec = deleteWrittenPair(view.state, main.head);
          if (!spec) return false;
          view.dispatch(spec);
          return true;
        },
      },
    ]),
  ),
];

// --- the parameter hint ------------------------------------------------------

const nativeParams = (name) =>
  (hydraData.functions[name]?.params ?? []).map((p) => ({
    name: p.name,
    label: p.default !== undefined ? `${p.name} = ${p.default}` : p.name,
    description: p.description,
  }));

/** An extension's function for the hint: its parameters, and whose it is. */
function addedCall(fn) {
  // Where it replaces hydra's own, hydra's words for the same parameter hold
  const described = new Map(nativeParams(fn.name).map((p) => [p.name, p.description]));
  return {
    name: fn.name,
    params: (fn.params ?? []).map((param) => ({
      name: param.name,
      label: paramLabel(param),
      description: described.get(param.name),
    })),
    summary: fn.also.length
      ? `${fn.entry.name}, loaded last. ${fn.also.join(" and ")} has one too.`
      : `From ${fn.entry.name}.`,
  };
}

/**
 * What the call `call` (from `enclosingCall`) is, when it is one the hint
 * knows: `{ name, params: [{ name, label, description?, rest? }], summary? }`.
 * A helper of the sketch's own wins over a hydra function of the same name,
 * and so does an extension's function once the code loads it.
 */
function knownCall(call, scope) {
  if (call.receiver === null) {
    const helper = scope.helpers.get(call.name);
    if (helper) return helper;
    const registered = scope.registered.get(call.name);
    if (registered?.type === "src") return registered;
    const added = scope.added.start.get(call.name);
    if (added) return addedCall(added);
    if ([...SOURCES, ...SETTINGS].includes(call.name)) {
      return { name: call.name, params: nativeParams(call.name) };
    }
    return null;
  }
  if (!membersFor(call.receiver, scope).includes(call.name)) return null;
  if (call.receiver === "chain" || call.receiver === "other") {
    const registered = scope.registered.get(call.name);
    if (registered && registered.type !== "src") return registered;
  }
  const added = addedMembers(scope, call.receiver)?.get(call.name);
  if (added) return addedCall(added);
  return { name: call.name, params: nativeParams(call.name) };
}

/**
 * The function whose brackets hold the cursor, the innermost one the hint
 * knows when calls nest (`osc(() => Math.sin(time))` is osc's): hydra's, or
 * the sketch's own. `{ name, params, summary, index, at }`, where `index` is
 * the parameter the cursor is on (the last one, when that gathers the rest),
 * or null.
 */
export function signatureAt(state, pos, scope = sketchScope(state)) {
  let node = syntaxTree(state).resolveInner(pos, -1);
  while (node) {
    const call = enclosingCall(state, node, pos, scope);
    if (!call) return null;
    const known = knownCall(call, scope);
    if (known?.params.length) {
      const last = known.params.length - 1;
      const index = call.index > last && known.params[last].rest ? last : call.index;
      return {
        name: known.name,
        params: known.params,
        summary: known.summary || undefined,
        index,
        at: call.args.from,
      };
    }
    node = call.args.parent?.parent; // look further out
  }
  return null;
}

/**
 * What the docs should open on for the word at `pos`: `{ word, extension }`,
 * where `extension` is the id of the entry the word is a function of, or
 * null for hydra's own and names nobody knows. An extension the code loads
 * comes first, then hydra, then any extension that has such a function, when
 * the word is called and the sketch doesn't make it itself. Null without a
 * word there.
 */
export function helpAt(state, pos) {
  const at = state.wordAt(pos) ?? (pos > 0 ? state.wordAt(pos - 1) : null);
  if (!at) return null;
  const word = state.sliceDoc(at.from, at.to);
  const scope = sketchScope(state);
  if (scope.helpers.has(word) || scope.registered.has(word)) return { word, extension: null };

  const node = syntaxTree(state).resolveInner(at.from, 1);
  const member = node.name === "PropertyName" && node.parent?.name === "MemberExpression";
  const place = member
    ? addedMembers(scope, receiverKind(reader(state), node.parent.firstChild, scope))
    : node.name === "VariableName" && scope.added.start;
  const loaded = place ? place.get(word) : null;
  if (loaded) return { word, extension: loaded.entry.id };

  if (Object.hasOwn(hydraData.functions, word)) return { word, extension: null };
  const called = /^\s*\(/.test(state.sliceDoc(at.to, at.to + 20));
  const entry = called && (member || node.name === "VariableName");
  return { word, extension: (entry && entryWithFunction(extensions, word)?.id) || null };
}

const dismissHint = StateEffect.define();

const hintState = StateField.define({
  create: () => ({ hint: null, dismissedAt: -1 }),
  update(value, tr) {
    let { dismissedAt } = value;
    if (tr.docChanged && dismissedAt >= 0) dismissedAt = tr.changes.mapPos(dismissedAt);
    for (const effect of tr.effects) if (effect.is(dismissHint)) dismissedAt = value.hint?.at ?? -1;
    if (!tr.docChanged && !tr.selection && dismissedAt === value.dismissedAt) return value;
    const { main } = tr.state.selection;
    const hint = main.empty ? signatureAt(tr.state, main.head) : null;
    if (!hint || hint.at !== dismissedAt) dismissedAt = -1;
    return { hint: hint && hint.at !== dismissedAt ? hint : null, dismissedAt };
  },
  provide: (field) =>
    showTooltip.from(field, ({ hint }) =>
      hint
        ? {
            pos: hint.at,
            above: true,
            strictSide: false,
            arrow: false,
            create: () => ({ dom: renderHint(hint) }),
          }
        : null,
    ),
});

function renderHint({ name, params, summary, index }) {
  const dom = document.createElement("div");
  dom.className = "cm-hydra-signature";
  const line = document.createElement("div");
  line.className = "cm-hydra-signature-call";
  line.append(`${name}(`);
  params.forEach((param, i) => {
    if (i > 0) line.append(", ");
    const span = document.createElement("span");
    span.textContent = param.label;
    if (i === index) span.className = "cm-hydra-signature-current";
    line.append(span);
  });
  line.append(")");
  dom.append(line);
  // What a helper does, from the comment above it
  if (summary) {
    const about = document.createElement("div");
    about.className = "cm-hydra-signature-about cm-hydra-signature-summary";
    about.textContent = summary;
    dom.append(about);
  }
  const current = params[index];
  if (current?.description) {
    const about = document.createElement("div");
    about.className = "cm-hydra-signature-about";
    about.textContent = `${current.name}: ${current.description}`;
    dom.append(about);
  }
  return dom;
}

const hintKeys = Prec.low(
  keymap.of([
    {
      key: "Escape",
      run: (view) => {
        if (!view.state.field(hintState).hint) return false;
        view.dispatch({ effects: dismissHint.of(null) });
        return true;
      },
    },
  ]),
);

const hintTheme = EditorView.baseTheme({
  // Only while typing here: not over the page once the editor lost focus
  "&:not(.cm-focused) .cm-tooltip.cm-hydra-signature": { display: "none" },
  ".cm-tooltip.cm-hydra-signature": {
    padding: "3px 8px",
    maxWidth: "min(560px, 90vw)",
    fontFamily: "var(--font-code)",
    fontSize: "12px",
    lineHeight: "1.5",
    fontVariantLigatures: "none",
  },
  ".cm-hydra-signature-current": {
    fontWeight: "700",
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
  ".cm-hydra-signature-about": {
    opacity: "0.75",
    fontFamily: "var(--font-ui)",
    whiteSpace: "normal",
    // A helper's own comment can run long: three lines at most
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: "3",
    overflow: "hidden",
  },
});

/** Calls written as `name()`, a ")" that steps over, and the parameter hint. */
export const hydraCallHelp = [parenHandling, hintState, hintKeys, hintTheme];
