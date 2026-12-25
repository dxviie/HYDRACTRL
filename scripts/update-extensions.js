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
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CATALOG_GROUPS, buildCatalog, catalogFileUrl } from "../src/docs/extensionCatalog.js";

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

writeFileSync(OUTPUT, `${JSON.stringify(catalog, null, 2)}\n`);
const count = catalog.groups.map((group) => `${group.entries.length} ${group.key}`).join(", ");
console.log(`${OUTPUT}: ${count}, at ${commit.slice(0, 7)}`);
