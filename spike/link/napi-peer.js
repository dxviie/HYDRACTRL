// A Link peer through the N-API addon, read on a timer (no callbacks into JS).
// usage: napi-peer <name> <bpm> <setTempoAfterMs|-1> <newBpm> <durationMs>
// Prints one JSON line per sample: where the bar (4 beats) last started, on the epoch clock.
const [name, bpm, setAfter, newBpm, duration] = process.argv.slice(2);
// A static path, so `bun build --compile` embeds the addon
const { AbletonLink } = require("./out/abletonlink.node");

const QUANTUM = 4;
const epoch = () => performance.timeOrigin + performance.now();
const link = new AbletonLink(Number(bpm));
link.enable(true);
const start = epoch();
let changed = false;

const timer = setInterval(() => {
  const t = epoch() - start;
  if (!changed && Number(setAfter) >= 0 && t >= Number(setAfter)) {
    link.setTempo(Number(newBpm));
    changed = true;
  }
  const before = epoch();
  const tempo = link.getTempo();
  const phase = link.getPhase(QUANTUM);
  const after = epoch();
  const barStart = (before + after) / 2 - phase * (60000 / tempo);
  console.log(
    JSON.stringify({ name, route: "napi", t: Math.round(t), peers: link.getNumPeers(), tempo, barStart }),
  );
  if (t > Number(duration)) {
    clearInterval(timer);
    link.enable(false);
    process.exit(0);
  }
}, 250);
