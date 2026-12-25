/**
 * hydra's community extensions as the docs panel lists them.
 *
 * The list is hydra's own (github.com/hydra-synth/hydra-extensions, the one
 * its editor shows), kept in the repository as a snapshot of one upstream
 * commit: `src/data/hydra-extensions.json`, written by
 * `scripts/update-extensions.js` with `buildCatalog`. The
 * functions each extension adds are recorded into it (`extensionFunctions.js`).
 * What we know about an entry ourselves, such as that it needs SuperDirt, is in
 * `src/data/hydra-extensions-notes.json`, which a new snapshot leaves alone.
 *
 * No DOM here, so it is tested on its own.
 */
import { exampleNeeds } from "./runExample.js";

export const CATALOG_SOURCE = "https://github.com/hydra-synth/hydra-extensions";
const RAW_SOURCE = "https://raw.githubusercontent.com/hydra-synth/hydra-extensions";

/** Upstream's three lists, in the order the tree shows them. */
export const CATALOG_GROUPS = [
  { key: "extensions", file: "extensions.json", title: "Extensions" },
  { key: "libraries", file: "external-libraries.json", title: "External libraries" },
  { key: "examples", file: "examples.json", title: "Examples" },
];

/** Where an upstream list is read from at a commit. */
export function catalogFileUrl(commit, file) {
  return `${RAW_SOURCE}/${commit}/${file}`;
}

// --- building the snapshot ---------------------------------------------------

/** An entry's id, from its name: "Noise Room (Audio Effects)" is "noise-room-audio-effects". */
export function entryId(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The sketch in one of hydra's own share links, `…/?code=<base64>`: how the
 * upstream list keeps its examples. Null when the link holds none.
 */
export function decodeExample(link) {
  try {
    const packed = new URL(link).searchParams.get("code");
    if (!packed) return null;
    // A "+" that was not escaped arrives as a space
    const code = decodeURIComponent(atob(packed.replace(/ /g, "+")));
    return code
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+$/gm, "")
      .trim();
  } catch (_error) {
    return null;
  }
}

function httpsUrl(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch (_error) {
    return null;
  }
}

function text(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * The addresses a piece of code loads scripts from: the string given to
 * `loadScript(…)` or `import(…)`.
 */
export function scriptUrls(code) {
  const urls = [];
  const call = /\b(?:loadScript|import)\s*\(\s*(["'`])([^"'`\s]+)\1/g;
  for (const match of String(code).matchAll(call)) urls.push(match[2]);
  return urls;
}

/**
 * The snapshot of upstream's lists at `commit`. `lists` maps each group's key
 * to its parsed upstream file. Returns `{ catalog, problems }`; the problems
 * say what upstream holds that the panel can't show as it is.
 */
export function buildCatalog(commit, lists) {
  const problems = [];
  const ids = new Set();
  const groups = CATALOG_GROUPS.map(({ key, title }) => {
    const entries = [];
    for (const raw of Array.isArray(lists[key]) ? lists[key] : []) {
      const name = text(raw?.name);
      const id = entryId(name);
      if (!id) {
        problems.push(`${key}: an entry without a name`);
        continue;
      }
      if (ids.has(id)) {
        problems.push(`${key}: "${name}" is listed twice`);
        continue;
      }
      ids.add(id);

      const entry = { id, name, author: text(raw.author), description: text(raw.description) };
      const documentation = httpsUrl(raw.documentation);
      const www = httpsUrl(raw.www);
      if (documentation) entry.documentation = documentation;
      if (www && www !== documentation) entry.www = www;
      if (raw.documentation && !documentation) {
        problems.push(`${name}: its documentation link is not an https address`);
      }

      if (typeof raw.thumbnail === "string" && /^[\w.-]+$/.test(raw.thumbnail)) {
        entry.thumbnail = raw.thumbnail;
      } else if (raw.thumbnail) {
        problems.push(`${name}: its thumbnail is not a plain file name`);
      }

      const load = typeof raw.load === "string" ? raw.load.replace(/\r\n?/g, "\n").trim() : "";
      if (load) entry.load = load;

      entry.examples = [];
      (Array.isArray(raw.examples) ? raw.examples : []).forEach((link, index) => {
        const code = decodeExample(link);
        if (code) entry.examples.push(code);
        else problems.push(`${name}: example ${index + 1} is not a hydra link with code`);
      });

      for (const url of scriptUrls([load, ...entry.examples].join("\n"))) {
        if (!httpsUrl(url)) problems.push(`${name}: loads ${url}, which is not an https address`);
      }
      entries.push(entry);
    }
    return { key, title, entries };
  });
  return { catalog: { source: CATALOG_SOURCE, commit, groups }, problems };
}

// --- what the panel shows ----------------------------------------------------

/** What the panel calls an entry in its selection, next to function names. */
export const ENTRY_PREFIX = "ext:";

export function entryKey(id) {
  return `${ENTRY_PREFIX}${id}`;
}

/** The key of one of an entry's functions: `ext:color-manipulation#sepia`. */
export function functionKey(id, name) {
  return `${entryKey(id)}#${name}`;
}

/**
 * The entry a selection key names, as `{ entry, group }`, with `fn` when the
 * key names one of its functions too; or null.
 */
export function findEntry(catalog, key) {
  if (typeof key !== "string" || !key.startsWith(ENTRY_PREFIX)) return null;
  const [id, name] = key.slice(ENTRY_PREFIX.length).split("#");
  for (const group of catalog.groups) {
    const entry = group.entries.find((candidate) => candidate.id === id);
    if (!entry) continue;
    const fn = entry.functions?.find((candidate) => candidate.name === name);
    return fn ? { entry, group, fn } : { entry, group };
  }
  return null;
}

/** An entry's functions whose name contains `query`; none for an empty one. */
export function matchingFunctions(entry, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return (entry.functions ?? []).filter(({ name }) => name.toLowerCase().includes(needle));
}

/**
 * The groups narrowed to entries whose name, author or description contains
 * `query` (any case), or that have a function whose name does. An empty query
 * keeps everything; empty groups go.
 */
export function filterGroups(catalog, query) {
  const needle = query.trim().toLowerCase();
  return catalog.groups
    .map((group) => ({
      ...group,
      entries: needle
        ? group.entries.filter(
            (entry) =>
              matchingFunctions(entry, needle).length > 0 ||
              [entry.name, entry.author, entry.description].some((field) =>
                field.toLowerCase().includes(needle),
              ),
          )
        : group.entries,
    }))
    .filter((group) => group.entries.length > 0);
}

/** An entry's picture, from the commit the snapshot was taken at; null without one. */
export function thumbnailUrl(catalog, entry) {
  if (!entry.thumbnail) return null;
  return `${RAW_SOURCE}/${catalog.commit}/thumbnails/${entry.thumbnail}`;
}

/** An entry's examples as the panel's cards: `{ title, code, needs }`. */
export function examplesOfEntry(entry) {
  return entry.examples.map((code, index) => ({
    title: `example ${index + 1}`,
    code,
    needs: exampleNeeds(code),
  }));
}

/** The hosts an entry's load line and examples take scripts from, for saying whose code runs. */
export function scriptHosts(entry) {
  const hosts = new Set();
  for (const url of scriptUrls([entry.load ?? "", ...entry.examples].join("\n"))) {
    try {
      hosts.add(new URL(url).hostname);
    } catch (_error) {
      // not an address: nothing to name
    }
  }
  return [...hosts];
}

/**
 * The change that puts an entry's load lines on top of a sketch, as
 * `{ from, to, insert }` for the editor, or null when the sketch already
 * loads every script the lines load (or, for lines that load none, already
 * holds them).
 */
export function loadLinesChange(code, load) {
  const lines = String(load ?? "").trim();
  if (!lines) return null;
  const urls = scriptUrls(lines);
  const there = urls.length ? urls.every((url) => code.includes(url)) : code.includes(lines);
  if (there) return null;
  const blank = code.length - code.replace(/^\s+/, "").length;
  return { from: 0, to: blank, insert: blank === code.length ? `${lines}\n` : `${lines}\n\n` };
}
