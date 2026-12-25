/**
 * Take a new snapshot of hydra's community extensions for the docs panel:
 * `bun scripts/update-extensions.js [--from <checkout>] [--commit <sha>]`.
 *
 * Reads the three lists of github.com/hydra-synth/hydra-extensions at one
 * commit and writes `src/data/hydra-extensions.json` (see
 * `src/docs/extensionCatalog.js`). With no arguments it asks GitHub for the
 * newest commit; `--commit` names one; `--from` reads a checkout on disk at
 * the commit it is on. Review the diff before committing: every load line in
 * it is code the panel offers to put into a sketch.
 *
 * It then loads every extension (not the external libraries) in a headless
 * browser to record the functions it adds, for the editor and the docs
 * (`extensions/record.js`). THAT RUNS OTHER PEOPLE'S CODE on this machine, in
 * a page without access to the repository; it needs Playwright's Chromium.
 * Entries our notes mark as broken are left out. Plain JavaScript functions
 * an extension puts on the page are only kept when its note names them
 * (`functions`), as its internal helpers are there too. An extension that
 * can't be loaded keeps the functions it had.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CATALOG_GROUPS, buildCatalog, catalogFileUrl } from "../src/docs/extensionCatalog.js";
import { describeFunctions } from "../src/docs/extensionFunctions.js";
import { recordExtensions } from "./extensions/record.js";

const OUTPUT = "src/data/hydra-extensions.json";
const NOTES = "src/data/hydra-extensions-notes.json";

function option(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": "hydractrl-update-extensions" } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function newestCommit() {
  const commit = await fetchJson(
    "https://api.github.com/repos/hydra-synth/hydra-extensions/commits/main",
  );
  return commit.sha;
}

const from = option("--from");
let commit = option("--commit");
const lists = {};

if (from) {
  commit = execFileSync("git", ["-C", from, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  for (const { key, file } of CATALOG_GROUPS) {
    lists[key] = JSON.parse(readFileSync(join(from, file), "utf8"));
  }
} else {
  commit = commit ?? (await newestCommit());
  for (const { key, file } of CATALOG_GROUPS) {
    lists[key] = await fetchJson(catalogFileUrl(commit, file));
  }
}

if (!/^[0-9a-f]{40}$/.test(commit)) {
  console.error(`Not a full commit id: ${commit}`);
  process.exit(1);
}

const { catalog, problems } = buildCatalog(commit, lists);
for (const problem of problems) console.log(`! ${problem}`);

// Notes about entries that are gone would never show: say so
const ids = new Set(catalog.groups.flatMap((group) => group.entries.map((entry) => entry.id)));
const notes = JSON.parse(readFileSync(NOTES, "utf8"));
for (const id of Object.keys(notes)) {
  if (!ids.has(id))
    console.log(`! ${NOTES} has a note for "${id}", which upstream no longer lists`);
}

// The functions each extension adds
const before = new Map(
  JSON.parse(readFileSync(OUTPUT, "utf8")).groups.flatMap((group) =>
    group.entries.map((entry) => [entry.id, entry.functions]),
  ),
);
const extensions = catalog.groups
  .find((group) => group.key === "extensions")
  .entries.filter((entry) => entry.load && !notes[entry.id]?.broken);
const recordings = await recordExtensions(extensions);
for (const entry of extensions) {
  const { recorded, failed } = recordings.get(entry.id);
  let functions = before.get(entry.id) ?? [];
  if (failed) {
    console.log(`! ${entry.name}: couldn't be loaded, kept its functions as they were (${failed})`);
  } else {
    if (recorded.error) console.log(`! ${entry.name}: its load lines fail: ${recorded.error}`);
    const described = describeFunctions(recorded, notes[entry.id]?.functions);
    functions = described.functions;
    for (const name of described.missing) {
      console.log(`! ${NOTES} names "${name}" for ${entry.name}, which doesn't add it`);
    }
  }
  if (functions.length) entry.functions = functions;
}

// One function to a line, so the diff can be read; biome breaks the long ones
const lines = [];
const json = JSON.stringify(
  catalog,
  (key, value) => (key === "functions" ? value.map((fn) => `@${lines.push(fn) - 1}@`) : value),
  2,
).replace(/"@(\d+)@"/g, (_match, index) => JSON.stringify(lines[index]));
writeFileSync(OUTPUT, `${json}\n`);
execFileSync("bunx", ["biome", "format", "--write", OUTPUT], { stdio: "ignore" });
const count = catalog.groups.map((group) => `${group.entries.length} ${group.key}`).join(", ");
const added = extensions.reduce((sum, entry) => sum + (entry.functions?.length ?? 0), 0);
console.log(`${OUTPUT}: ${count}, ${added} functions, at ${commit.slice(0, 7)}`);
