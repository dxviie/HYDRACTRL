/**
 * Ableton Link through its own C API (abl_link) and bun:ffi: one Link peer,
 * read on the server's timer, never through callbacks into JS. The library is
 * built by scripts/build-link.js (see ./library.ts for where it's found).
 *
 * Everything here speaks Link's own clock (microseconds); ./linkSession.ts
 * puts it on the shared epoch clock the interface and the outputs use.
 */
import { FFIType, dlopen } from "bun:ffi";

/** Beats in a bar: Link's quantum, the BPM widget's four dots. */
export const LINK_QUANTUM = 4;

/** What the session needs from a Link peer (a fake one in the tests). */
export interface LinkPeer {
  enable(enabled: boolean): void;
  isEnabled(): boolean;
  peers(): number;
  /** Link's clock, in microseconds. */
  clockMicros(): number;
  /** The session's tempo, and the beat on this peer's timeline at `micros`. */
  capture(micros: number): { bpm: number; beat: number; timeAtBeat: (beat: number) => number };
  /**
   * Set the tempo at `micros`; alone in the session, also put `beat` at
   * `beatMicros` (with peers, the session's phase stays).
   */
  commit(change: { bpm: number; micros: number; beat?: number; beatMicros?: number }): void;
  destroy(): void;
}

const SYMBOLS = {
  abl_link_create: { args: [FFIType.f64], returns: FFIType.ptr },
  abl_link_destroy: { args: [FFIType.ptr], returns: FFIType.void },
  abl_link_is_enabled: { args: [FFIType.ptr], returns: FFIType.bool },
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
  abl_link_time_at_beat: { args: [FFIType.ptr, FFIType.f64, FFIType.f64], returns: FFIType.i64 },
  abl_link_request_beat_at_time: {
    args: [FFIType.ptr, FFIType.f64, FFIType.i64, FFIType.f64],
    returns: FFIType.void,
  },
} as const;

/**
 * Open the library and make a Link peer at `bpm`, not yet on the network.
 * Throws when the library can't be loaded.
 *
 * `abl_link` and `abl_link_session_state` are structs of one pointer, passed
 * by value: in a register, like a pointer, on x64 and arm64, Windows included.
 */
export function openLinkPeer(libraryPath: string, bpm: number): LinkPeer {
  const { symbols: L, close } = dlopen(libraryPath, SYMBOLS);
  const link = L.abl_link_create(bpm);
  const state = L.abl_link_create_session_state();
  if (!link || !state) {
    close();
    throw new Error("abl_link_create failed");
  }
  let destroyed = false;
  const round = (micros: number) => Math.round(micros);

  return {
    enable: (enabled) => L.abl_link_enable(link, enabled),
    isEnabled: () => L.abl_link_is_enabled(link),
    peers: () => Number(L.abl_link_num_peers(link)),
    clockMicros: () => Number(L.abl_link_clock_micros(link)),
    capture(micros) {
      L.abl_link_capture_app_session_state(link, state);
      return {
        bpm: L.abl_link_tempo(state),
        beat: L.abl_link_beat_at_time(state, round(micros), LINK_QUANTUM),
        timeAtBeat: (beat) => Number(L.abl_link_time_at_beat(state, beat, LINK_QUANTUM)),
      };
    },
    commit({ bpm, micros, beat, beatMicros }) {
      L.abl_link_capture_app_session_state(link, state);
      L.abl_link_set_tempo(state, bpm, round(micros));
      if (beat !== undefined && beatMicros !== undefined) {
        L.abl_link_request_beat_at_time(state, beat, round(beatMicros), LINK_QUANTUM);
      }
      L.abl_link_commit_app_session_state(link, state);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      L.abl_link_enable(link, false);
      L.abl_link_destroy_session_state(state);
      L.abl_link_destroy(link);
      close();
    },
  };
}
