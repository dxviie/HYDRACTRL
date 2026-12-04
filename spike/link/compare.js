// Did two peers find each other, share the tempo and agree on the bar?
// usage: bun compare.js <label> <a.log> <b.log>  (exits 1 when they didn't)
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const [label, aPath, bPath] = process.argv.slice(2);
const load = (path) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split(/\r?\n/)
        .filter((line) => line.startsWith("{"))
        .map((line) => JSON.parse(line))
    : [];
const a = load(aPath);
const b = load(bPath);
const NEW_TEMPO = 133;
const TOLERANCE_MS = 1;

const problems = [];
if (a.length === 0) problems.push("peer A printed nothing");
if (b.length === 0) problems.push("peer B printed nothing");
const sawPeer = a.some((s) => s.peers > 0) && b.some((s) => s.peers > 0);
if (!sawPeer) problems.push("the peers never saw each other");

// A's samples at B's new tempo, each against B's nearest in time
const after = (rows) => rows.filter((s) => Math.abs(s.tempo - NEW_TEMPO) < 0.01);
const aAfter = after(a);
const bAfter = after(b);
if (aAfter.length === 0) problems.push(`peer A never took B's tempo (${NEW_TEMPO})`);
let worst = 0;
for (const sa of aAfter.slice(-8)) {
  if (bAfter.length === 0) break;
  const bar = (4 * 60000) / sa.tempo;
  const sb = bAfter.reduce((best, s) => (Math.abs(s.barStart - sa.barStart) < Math.abs(best.barStart - sa.barStart) ? s : best));
  const off = Math.abs(((sa.barStart - sb.barStart + bar / 2) % bar + bar) % bar - bar / 2);
  worst = Math.max(worst, off);
}
if (aAfter.length > 0 && bAfter.length > 0 && worst > TOLERANCE_MS) {
  problems.push(`bar starts differ by up to ${worst.toFixed(3)} ms`);
}

const ok = problems.length === 0;
const routes = `${a[0]?.route ?? "?"} + ${b[0]?.route ?? "?"}`;
const line = ok
  ? `PASS ${label} (${routes}): peers found each other, A took ${NEW_TEMPO} bpm, bar starts within ${worst.toFixed(3)} ms`
  : `FAIL ${label} (${routes}): ${problems.join("; ")}`;
console.log(line);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
process.exit(ok ? 0 : 1);
