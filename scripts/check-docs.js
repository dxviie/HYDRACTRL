/**
 * Check docs entries: `bun scripts/check-docs.js [file.json…]`. With no
 * files, checks src/data/hydra-functions.json. A file is either that whole
 * document or a plain { name: entry } map, as written while drafting.
 */
import { readFileSync } from "node:fs";

import { checkEntry } from "../src/docs/checkDocs.js";

const files = process.argv.slice(2);
const main = JSON.parse(readFileSync("src/data/hydra-functions.json", "utf8"));
const names = new Set(Object.keys(main.functions));
const docs = (files.length ? files : ["src/data/hydra-functions.json"]).map((file) => {
  const json = JSON.parse(readFileSync(file, "utf8"));
  return json.functions ?? json;
});
for (const entries of docs) for (const name of Object.keys(entries)) names.add(name);

let problems = 0;
for (const entries of docs) {
  for (const [name, entry] of Object.entries(entries)) {
    for (const problem of checkEntry(name, entry, names)) {
      console.log(problem);
      problems++;
    }
  }
}
console.log(problems ? `${problems} problems` : "all good");
process.exit(problems ? 1 : 0);
