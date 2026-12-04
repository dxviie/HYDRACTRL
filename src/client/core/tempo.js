/**
 * The beat clock behind the BPM widget (TempoPlugin): tap tempo, and hydra's
 * `bpm` locked to the beat on every hydra instance.
 *
 * A tempo is `{ locked, bpm, anchor }`: `anchor` is a moment on the shared
 * clock (milliseconds since the epoch, see `clock`) that falls on beat 1, so
 * any page on the same computer agrees on where the beat is: the interface,
 * its breakout window and every `/output`, the desktop app's own included.
 *
 * hydra plays arrays (`[1, 2, 3].fast(2)`) at `time × bpm / 60` beats, with
 * `time` the seconds since that instance started. Setting `bpm` alone would
 * put each instance somewhere else in the beat, and move it on every change.
 * While the tempo is locked, `lockHydraTempo` sets `bpm` on every frame so
 * that `time × bpm / 60` is the shared beat: arrays step on the beat, and so
 * does a sketch's own `time * bpm / 60`. The `bpm` a sketch reads is then a
 * little off the tempo just after the instance starts, and settles on it.
 * The lock wins over a sketch's own `bpm = …`; released, hydra gets the
 * tempo's bpm once and sketches set it again from their next run.
 */

export const MIN_BPM = 20;
export const MAX_BPM = 300;
/** The fastest tempo the widget follows from elsewhere: Ableton Link's limit. */
export const MAX_SYNC_BPM = 999;
export const DEFAULT_BPM = 120;
/** A pause longer than this starts a new run of taps (ms). */
export const TAP_TIMEOUT_MS = 2000;
/** How many of the last intervals a run of taps averages. */
export const MAX_TAP_INTERVALS = 8;
/** A tap this far off the run's interval (as a share of it) starts a new run. */
export const TAP_TOLERANCE = 0.4;
/** How far an instance's own time may drift from the beat before it is caught up (beats). */
export const RESNAP_BEATS = 2;

/** Milliseconds since the epoch, with sub-millisecond precision where the page has it. */
export function clock() {
  const performance = globalThis.performance;
  if (performance && Number.isFinite(performance.timeOrigin)) {
    return performance.timeOrigin + performance.now();
  }
  return Date.now();
}

/** When an input event happened, on the shared clock: a tap counts when it was made. */
export function eventTime(event, now = clock) {
  const performance = globalThis.performance;
  const stamp = event?.timeStamp;
  if (
    performance &&
    Number.isFinite(performance.timeOrigin) &&
    Number.isFinite(stamp) &&
    stamp > 0
  ) {
    return performance.timeOrigin + stamp;
  }
  return now();
}

/** A bpm within range, to hundredths; null for anything that isn't one. */
export function clampBpm(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, value)) * 100) / 100;
}

/**
 * A valid tempo from a stored value or a message, or null. The bpm stays as
 * it came, not rounded: Ableton Link's 132.99995 has to stay on Link's beat.
 */
export function normalizeTempo(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.bpm !== "number" || !Number.isFinite(value.bpm)) return null;
  const bpm = Math.min(MAX_SYNC_BPM, Math.max(MIN_BPM, value.bpm));
  const anchor = Number.isFinite(value.anchor) ? value.anchor : 0;
  return { locked: value.locked === true, bpm, anchor };
}

/** Two tempos that put the beat in the same place. */
export function sameTempo(a, b) {
  if (!a || !b) return a === b;
  return a.locked === b.locked && a.bpm === b.bpm && a.anchor === b.anchor;
}

/** Beats since the tempo's anchor at a moment on the shared clock. */
export function beatAt(tempo, now) {
  return ((now - tempo.anchor) * tempo.bpm) / 60000;
}

/** The same tempo at another bpm, still on the beat it is on now. */
export function retime(tempo, bpm, now) {
  const next = clampBpm(bpm);
  if (next === null) return tempo;
  const beat = beatAt(tempo, now);
  return { ...tempo, bpm: next, anchor: now - (beat * 60000) / next };
}

/** The same tempo with beat 1 now. */
export function resync(tempo, now) {
  return { ...tempo, anchor: now };
}

/** How close to a whole bpm counts as one: Link's 132.99995 is 133. */
const WHOLE_BPM_TOLERANCE = 0.001;

/** One bpm up or down, landing on whole numbers: 121.4 goes to 122 or 121. */
export function nudgeBpm(bpm, direction) {
  const next =
    direction > 0
      ? Math.floor(bpm + WHOLE_BPM_TOLERANCE) + 1
      : Math.ceil(bpm - WHOLE_BPM_TOLERANCE) - 1;
  return clampBpm(next) ?? bpm;
}

/**
 * Tap tempo. `tap(time)` takes when a tap happened (ms on the shared clock)
 * and answers `{ bpm, anchor, count }`. `bpm` is the average over the last
 * taps of the run, null for the first tap of a run. `anchor` is beat 1: the
 * run's first tap, moved onto the beat grid that runs through the last tap,
 * so the beat lands on the taps just made and the bar counts from the first.
 * A pause longer than `timeoutMs`, a tap far off the run's interval or one
 * too quick to be a beat starts a new run.
 */
export function createTapTempo({
  timeoutMs = TAP_TIMEOUT_MS,
  maxIntervals = MAX_TAP_INTERVALS,
  tolerance = TAP_TOLERANCE,
} = {}) {
  let taps = [];
  let start = null;

  function begin(time) {
    taps = [time];
    start = time;
    return { bpm: null, anchor: time, count: 1 };
  }

  function tap(time) {
    const last = taps[taps.length - 1];
    if (last === undefined || !(time > last) || time - last > timeoutMs) return begin(time);
    const interval = time - last;
    // A double press, not a beat
    if (60000 / interval > MAX_BPM) return begin(time);
    if (taps.length >= 2) {
      const average = (last - taps[0]) / (taps.length - 1);
      if (Math.abs(interval - average) > tolerance * average) {
        taps = [last];
        start = last;
      }
    }
    taps.push(time);
    if (taps.length > maxIntervals + 1) taps.shift();
    const bpm = clampBpm((60000 * (taps.length - 1)) / (time - taps[0]));
    const beat = 60000 / bpm;
    const anchor = time - Math.round((time - start) / beat) * beat;
    return { bpm, anchor, count: taps.length };
  }

  return {
    tap,
    reset() {
      taps = [];
      start = null;
    },
    /** Taps in the current run. */
    count: () => taps.length,
  };
}

/**
 * The bpm that puts one hydra instance on the shared beat. Call it with the
 * instance's `time` (seconds) for each frame; it answers null when there is
 * nothing to lock to. Which whole beat the instance is on is chosen once, as
 * close to its own `time × bpm / 60` as the shared beat allows, and kept
 * while the tempo stays the same, so arrays never skip a step; it is chosen
 * again when the tempo changes or the instance's time drifts away (it was
 * paused, or `speed` isn't 1).
 */
export function createBeatLock() {
  let key = null;
  let offset = 0;

  return function lockedBpm(time, tempo, now) {
    if (!tempo || !(time > 0) || !Number.isFinite(now)) return null;
    const shared = beatAt(tempo, now);
    const own = (time * tempo.bpm) / 60;
    const nextKey = `${tempo.bpm}:${tempo.anchor}`;
    if (key !== nextKey || Math.abs(shared + offset - own) > RESNAP_BEATS) {
      key = nextKey;
      offset = Math.round(own - shared);
      // Never a negative beat: hydra's arrays have no step before the first
      if (shared + offset < 0) offset = Math.ceil(-shared);
    }
    return (60 * (shared + offset)) / time;
  };
}

/**
 * Keep a hydra instance's `bpm` on the shared beat while `getTempo()` answers
 * a locked tempo. hydra advances `time` on each frame through its sandbox
 * (`sandbox.set("time", …)`) before it draws, so `bpm` is set right after,
 * with that frame's `time`; with `makeGlobal` the sketch's `bpm` global
 * follows. Answers a function that undoes it.
 */
export function lockHydraTempo(hydra, getTempo, { now = clock } = {}) {
  const sandbox = hydra?.sandbox;
  if (!sandbox || typeof sandbox.set !== "function") {
    console.warn("[tempo] this hydra has no sandbox to set bpm through; tempo not locked");
    return () => {};
  }
  const set = sandbox.set;
  const lockedBpm = createBeatLock();
  let wasLocked = false;

  function setWithTempo(property, value) {
    set.call(this, property, value);
    if (property !== "time") return;
    const tempo = getTempo();
    if (tempo?.locked) {
      const bpm = lockedBpm(value, tempo, now());
      if (bpm !== null) set.call(this, "bpm", bpm);
      wasLocked = true;
    } else if (wasLocked) {
      // Released: a round bpm until a sketch sets its own
      wasLocked = false;
      if (tempo) set.call(this, "bpm", tempo.bpm);
    }
  }
  sandbox.set = setWithTempo;

  return () => {
    if (sandbox.set === setWithTempo) sandbox.set = set;
  };
}

/**
 * What the BPM widget does to the tempo. Taps set the bpm from the second tap
 * of a run on and lock it; the first tap of a run puts beat 1 there while
 * locked. Nudges, halving and doubling keep the beat going and lock too; a
 * tempo locked again starts on beat 1. `apply` takes a tempo from elsewhere
 * (Ableton Link) as it is. `onChange(tempo, source)` hears each change, with
 * `source` "local" for the widget's own and "link" for one from `apply`.
 */
export function createTempoController({ initial = null, now = clock, onChange = () => {} } = {}) {
  const stored = normalizeTempo(initial);
  let tempo = stored
    ? { ...stored, anchor: now() }
    : { locked: false, bpm: DEFAULT_BPM, anchor: now() };
  const tapper = createTapTempo();

  function update(next, source = "local") {
    if (sameTempo(next, tempo)) return tempo;
    tempo = next;
    onChange(tempo, source);
    return tempo;
  }

  /** The tempo at another bpm, locked; on beat 1 now when it wasn't locked. */
  function lockAt(bpm) {
    const time = now();
    if (!tempo.locked) {
      const next = clampBpm(bpm) ?? tempo.bpm;
      return update({ locked: true, bpm: next, anchor: time });
    }
    return update({ ...retime(tempo, bpm, time), locked: true });
  }

  return {
    get: () => tempo,
    /** A tap at `time` on the shared clock; answers the tap tempo's result. */
    tap(time = now()) {
      const result = tapper.tap(time);
      if (result.bpm !== null) {
        update({ locked: true, bpm: result.bpm, anchor: result.anchor });
      } else if (tempo.locked) {
        update(resync(tempo, result.anchor));
      }
      return result;
    },
    /** One bpm up (1) or down (-1), to whole numbers. */
    nudge: (direction) => lockAt(nudgeBpm(tempo.bpm, direction)),
    /** Half (0.5) or double (2) the bpm. */
    scale: (factor) => lockAt(tempo.bpm * factor),
    setBpm: (bpm) => lockAt(bpm),
    setLocked(locked) {
      if (locked === tempo.locked) return tempo;
      return locked ? lockAt(tempo.bpm) : update({ ...tempo, locked: false });
    },
    /** A tempo from elsewhere (Ableton Link), taken as it is. */
    apply(next) {
      const value = normalizeTempo(next);
      return value ? update(value, "link") : tempo;
    },
    /** Taps in the current run. */
    tapCount: () => tapper.count(),
  };
}
