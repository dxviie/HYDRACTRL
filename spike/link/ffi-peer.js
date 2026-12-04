// A Link peer through Link's own C API (abl_link) and bun:ffi, no N-API.
// usage: ffi-peer <name> <bpm> <setTempoAfterMs|-1> <newBpm> <durationMs>
// Prints one JSON line per sample: where the bar (4 beats) last started, on the epoch clock.
import { FFIType, dlopen } from "bun:ffi";
// Written by run.sh for this platform's library name; embedded by `bun build --compile`
import libPath from "./lib-path.js";

const [name, bpm, setAfter, newBpm, duration] = process.argv.slice(2);
console.error(`[ffi] loading ${libPath}`);

// abl_link and abl_link_session_state are structs of one pointer, passed by
// value: in a register, like a pointer, on x64 and arm64, Windows included
const { symbols: L } = dlopen(libPath, {
  abl_link_create: { args: [FFIType.f64], returns: FFIType.ptr },
  abl_link_destroy: { args: [FFIType.ptr], returns: FFIType.void },
  abl_link_enable: { args: [FFIType.ptr, FFIType.bool], returns: FFIType.void },
  abl_link_num_peers: { args: [FFIType.ptr], returns: FFIType.u64 },
  abl_link_clock_micros: { args: [FFIType.ptr], returns: FFIType.i64 },
  abl_link_create_session_state: { args: [], returns: FFIType.ptr },
  abl_link_destroy_session_state: { args: [FFIType.ptr], returns: FFIType.void },
  abl_link_capture_app_session_state: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
  abl_link_commit_app_session_state: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
  abl_link_tempo: { args: [FFIType.ptr], returns: FFIType.f64 },
  abl_link_set_tempo: { args: [FFIType.ptr, FFIType.f64, FFIType.i64], returns: FFIType.void },
  abl_link_beat_at_time: { args: [FFIType.ptr, FFIType.i64, FFIType.f64], returns: FFIType.f64 },
  abl_link_phase_at_time: { args: [FFIType.ptr, FFIType.i64, FFIType.f64], returns: FFIType.f64 },
  abl_link_time_at_beat: { args: [FFIType.ptr, FFIType.f64, FFIType.f64], returns: FFIType.i64 },
});

const QUANTUM = 4;
const epoch = () => performance.timeOrigin + performance.now();
const link = L.abl_link_create(Number(bpm));
const state = L.abl_link_create_session_state();
L.abl_link_enable(link, true);
const start = epoch();
let changed = false;

const timer = setInterval(() => {
  const t = epoch() - start;
  L.abl_link_capture_app_session_state(link, state);
  if (!changed && Number(setAfter) >= 0 && t >= Number(setAfter)) {
    L.abl_link_set_tempo(state, Number(newBpm), L.abl_link_clock_micros(link));
    L.abl_link_commit_app_session_state(link, state);
    changed = true;
  }
  // Link's clock against the epoch, bracketed
  const before = epoch();
  const micros = Number(L.abl_link_clock_micros(link));
  const after = epoch();
  const tempo = L.abl_link_tempo(state);
  const beat = L.abl_link_beat_at_time(state, micros, QUANTUM);
  const phase = L.abl_link_phase_at_time(state, micros, QUANTUM);
  const lastBar = Number(L.abl_link_time_at_beat(state, beat - phase, QUANTUM));
  const barStart = (before + after) / 2 + (lastBar - micros) / 1000;
  console.log(
    JSON.stringify({
      name,
      route: "ffi",
      t: Math.round(t),
      peers: Number(L.abl_link_num_peers(link)),
      tempo,
      barStart,
    }),
  );
  if (t > Number(duration)) {
    clearInterval(timer);
    L.abl_link_enable(link, false);
    L.abl_link_destroy_session_state(state);
    L.abl_link_destroy(link);
    process.exit(0);
  }
}, 250);
