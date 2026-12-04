import { describe, expect, test } from "bun:test";
import {
  DEFAULT_BPM,
  MAX_BPM,
  MIN_BPM,
  RESNAP_BEATS,
  beatAt,
  clampBpm,
  createBeatLock,
  createTapTempo,
  createTempoController,
  eventTime,
  lockHydraTempo,
  normalizeTempo,
  nudgeBpm,
  resync,
  retime,
  sameTempo,
} from "./tempo.js";

describe("clampBpm and normalizeTempo", () => {
  test("keeps a bpm in range, to hundredths", () => {
    expect(clampBpm(128.456)).toBe(128.46);
    expect(clampBpm(5)).toBe(MIN_BPM);
    expect(clampBpm(1000)).toBe(MAX_BPM);
    expect(clampBpm(Number.NaN)).toBeNull();
    expect(clampBpm("120")).toBeNull();
  });

  test("reads a tempo from a stored value or a message", () => {
    expect(normalizeTempo({ locked: true, bpm: 128, anchor: 5 })).toEqual({
      locked: true,
      bpm: 128,
      anchor: 5,
    });
    expect(normalizeTempo({ bpm: 90 })).toEqual({ locked: false, bpm: 90, anchor: 0 });
    expect(normalizeTempo({ locked: "yes", bpm: DEFAULT_BPM }).locked).toBe(false);
    expect(normalizeTempo({ locked: true })).toBeNull();
    expect(normalizeTempo(null)).toBeNull();
    // As it came, in range: Link's tempo isn't rounded
    expect(normalizeTempo({ bpm: 132.9999468 }).bpm).toBe(132.9999468);
    expect(normalizeTempo({ bpm: 600 }).bpm).toBe(600);
    expect(normalizeTempo({ bpm: 5000 }).bpm).toBe(999);
    expect(normalizeTempo({ bpm: 3 }).bpm).toBe(MIN_BPM);
  });

  test("compares tempos by value", () => {
    const tempo = { locked: true, bpm: 120, anchor: 1 };
    expect(sameTempo(tempo, { ...tempo })).toBe(true);
    expect(sameTempo(tempo, { ...tempo, anchor: 2 })).toBe(false);
    expect(sameTempo(null, null)).toBe(true);
    expect(sameTempo(tempo, null)).toBe(false);
  });
});

describe("eventTime", () => {
  test("puts an event's time stamp on the shared clock", () => {
    const origin = performance.timeOrigin;
    expect(eventTime({ timeStamp: 1234.5 })).toBe(origin + 1234.5);
    expect(eventTime({}, () => 42)).toBe(42);
    expect(eventTime(null, () => 42)).toBe(42);
  });
});

describe("beats", () => {
  const tempo = { locked: true, bpm: 120, anchor: 10_000 };

  test("counts beats since the anchor", () => {
    expect(beatAt(tempo, 10_000)).toBe(0);
    expect(beatAt(tempo, 11_000)).toBe(2);
    expect(beatAt(tempo, 9_500)).toBe(-1);
  });

  test("a new bpm keeps the beat it is on", () => {
    const now = 11_250; // beat 2.5
    const faster = retime(tempo, 150, now);
    expect(faster.bpm).toBe(150);
    expect(beatAt(faster, now)).toBeCloseTo(2.5, 9);
    expect(beatAt(faster, now + 400)).toBeCloseTo(3.5, 9);
    expect(retime(tempo, Number.NaN, now)).toBe(tempo);
  });

  test("resync puts beat 1 now", () => {
    expect(beatAt(resync(tempo, 12_345), 12_345)).toBe(0);
  });

  test("nudges land on whole numbers", () => {
    expect(nudgeBpm(121.4, 1)).toBe(122);
    expect(nudgeBpm(121.4, -1)).toBe(121);
    expect(nudgeBpm(121, 1)).toBe(122);
    expect(nudgeBpm(121, -1)).toBe(120);
    // Link's 133 arrives as 132.99995: still 133, so one up is 134
    expect(nudgeBpm(132.9999468, 1)).toBe(134);
    expect(nudgeBpm(133.0000532, -1)).toBe(132);
    expect(nudgeBpm(MAX_BPM, 1)).toBe(MAX_BPM);
    expect(nudgeBpm(MIN_BPM, -1)).toBe(MIN_BPM);
  });
});

describe("createTapTempo", () => {
  test("the first tap of a run has no bpm and is beat 1", () => {
    const tapper = createTapTempo();
    expect(tapper.tap(1000)).toEqual({ bpm: null, anchor: 1000, count: 1 });
  });

  test("averages the intervals and keeps beat 1 at the run's first tap", () => {
    const tapper = createTapTempo();
    tapper.tap(1000);
    expect(tapper.tap(1500)).toEqual({ bpm: 120, anchor: 1000, count: 2 });
    tapper.tap(2010);
    const result = tapper.tap(2490);
    expect(result.bpm).toBeCloseTo(120.81, 2);
    // On the grid through the last tap, three beats before it
    expect(result.anchor).toBeCloseTo(2490 - 3 * (60000 / result.bpm), 6);
  });

  test("averages only the last intervals", () => {
    const tapper = createTapTempo({ maxIntervals: 2 });
    let time = 0;
    tapper.tap(time);
    for (const interval of [400, 400, 500, 500]) {
      time += interval;
      tapper.tap(time);
    }
    // 400 → 500 is within tolerance, and only the two 500s count
    expect(tapper.count()).toBe(3);
    expect(tapper.tap(time + 500).bpm).toBe(120);
  });

  test("a pause starts a new run", () => {
    const tapper = createTapTempo({ timeoutMs: 2000 });
    tapper.tap(0);
    tapper.tap(500);
    expect(tapper.tap(3000)).toEqual({ bpm: null, anchor: 3000, count: 1 });
    expect(tapper.tap(3600).bpm).toBe(100);
  });

  test("a tap far off the run's interval starts a new run from the tap before", () => {
    const tapper = createTapTempo();
    tapper.tap(0);
    tapper.tap(500);
    tapper.tap(1000);
    const result = tapper.tap(1250);
    expect(result.bpm).toBe(240);
    expect(result.count).toBe(2);
    expect(result.anchor).toBe(1000);
  });

  test("a double press doesn't count as a beat", () => {
    const tapper = createTapTempo();
    tapper.tap(0);
    tapper.tap(500);
    expect(tapper.tap(520)).toEqual({ bpm: null, anchor: 520, count: 1 });
  });

  test("time going backwards starts a new run", () => {
    const tapper = createTapTempo();
    tapper.tap(1000);
    expect(tapper.tap(900).bpm).toBeNull();
  });

  test("reset forgets the run", () => {
    const tapper = createTapTempo();
    tapper.tap(0);
    tapper.reset();
    expect(tapper.count()).toBe(0);
    expect(tapper.tap(500).bpm).toBeNull();
  });
});

describe("createBeatLock", () => {
  const tempo = { locked: true, bpm: 120, anchor: 0 };
  /** The beat hydra's arrays play at, with the bpm the lock gave. */
  const arrayBeat = (time, bpm) => (time * bpm) / 60;

  test("puts the instance's arrays on the shared beat", () => {
    const lock = createBeatLock();
    // The instance started 0.3 s off the beat
    for (const seconds of [10, 10.25, 11, 30]) {
      const time = seconds - 0.3;
      const bpm = lock(time, tempo, seconds * 1000);
      expect(arrayBeat(time, bpm) % 1).toBeCloseTo(beatAt(tempo, seconds * 1000) % 1, 9);
    }
  });

  test("keeps to whole beats near the instance's own, so bpm stays near the tempo", () => {
    const lock = createBeatLock();
    // Shared beat 2000, the instance's own beat 20.6
    const bpm = lock(10.3, tempo, 1_000_000);
    expect(arrayBeat(10.3, bpm)).toBeCloseTo(21, 9);
    expect(Math.abs(bpm - 120)).toBeLessThan(3);
    // Later on, bpm settles on the tempo
    expect(lock(100.3, tempo, 1_090_000)).toBeCloseTo(120 + (0.4 * 60) / 100.3, 9);
  });

  test("never steps back as the beat goes on", () => {
    const lock = createBeatLock();
    let previous = -1;
    for (let frame = 0; frame < 600; frame++) {
      const seconds = 5 + frame / 60;
      const time = seconds + 0.017 * Math.sin(frame); // frame jitter
      const beat = arrayBeat(time, lock(time, tempo, seconds * 1000));
      expect(beat).toBeGreaterThanOrEqual(previous);
      previous = beat;
    }
  });

  test("never answers a negative beat", () => {
    const lock = createBeatLock();
    // Just started, and the shared beat is late in a beat
    const bpm = lock(0.05, { ...tempo, anchor: -400 }, 0);
    expect(arrayBeat(0.05, bpm)).toBeCloseTo(0.8, 9);
  });

  test("chooses again when the tempo changes or the instance drifts", () => {
    const lock = createBeatLock();
    lock(10, tempo, 10_000);
    const faster = { ...tempo, bpm: 130 };
    const bpm = lock(10.3, faster, 10_000);
    const beat = arrayBeat(10.3, bpm);
    // On the new tempo's beat, the whole beat nearest the instance's own
    expect(beat - beatAt(faster, 10_000)).toBeCloseTo(Math.round(beat - beatAt(faster, 10_000)), 9);
    expect(Math.abs(beat - (10.3 * 130) / 60)).toBeLessThanOrEqual(0.5);
    // The instance was paused for a minute: caught up instead of far off the tempo
    const after = lock(10.1, faster, 70_100);
    expect(Math.abs(after - 130)).toBeLessThan((RESNAP_BEATS * 60) / 10);
  });

  test("has nothing to lock to without a tempo or time", () => {
    const lock = createBeatLock();
    expect(lock(1, null, 0)).toBeNull();
    expect(lock(0, tempo, 0)).toBeNull();
    expect(lock(1, tempo, Number.NaN)).toBeNull();
  });
});

describe("lockHydraTempo", () => {
  /** hydra's tick as far as bpm goes: copy the globals in, then advance time through the sandbox. */
  function fakeHydra() {
    const globals = { bpm: 30 };
    const synth = { time: 0, bpm: 30, speed: 1 };
    const sandbox = {
      set(property, value) {
        globals[property] = value;
        synth[property] = value;
      },
      tick() {
        synth.bpm = globals.bpm;
      },
    };
    const hydra = {
      synth,
      sandbox,
      tick(dt) {
        sandbox.tick();
        synth.time += dt * 0.001 * synth.speed;
        sandbox.set("time", synth.time);
        return synth.bpm; // what the outputs draw with
      },
    };
    return { hydra, globals };
  }

  test("sets bpm on every frame while locked, over the sketch's own", () => {
    const { hydra, globals } = fakeHydra();
    let now = 5000;
    const tempo = { locked: true, bpm: 120, anchor: 0 };
    lockHydraTempo(hydra, () => tempo, { now: () => now });
    globals.bpm = 90; // the sketch says bpm = 90
    now += 16;
    const bpm = hydra.tick(16);
    // The shared beat is 10.032; the instance, 16 ms old, is ten whole beats behind it
    expect((hydra.synth.time * bpm) / 60).toBeCloseTo(beatAt(tempo, now) - 10, 6);
    expect(globals.bpm).toBe(bpm);
  });

  test("hands back the tempo's bpm once when released, then leaves bpm alone", () => {
    const { hydra, globals } = fakeHydra();
    let tempo = { locked: true, bpm: 128, anchor: 0 };
    lockHydraTempo(hydra, () => tempo, { now: () => 1000 });
    hydra.tick(1000);
    tempo = { ...tempo, locked: false };
    expect(hydra.tick(16)).toBe(128);
    globals.bpm = 60; // the next run's own bpm
    expect(hydra.tick(16)).toBe(60);
  });

  test("leaves bpm alone while nothing is locked", () => {
    const { hydra } = fakeHydra();
    lockHydraTempo(hydra, () => null);
    expect(hydra.tick(16)).toBe(30);
  });

  test("can be undone", () => {
    const { hydra } = fakeHydra();
    const { set } = hydra.sandbox;
    const undo = lockHydraTempo(hydra, () => ({ locked: true, bpm: 120, anchor: 0 }));
    expect(hydra.sandbox.set).not.toBe(set);
    undo();
    expect(hydra.sandbox.set).toBe(set);
  });

  test("does nothing to a hydra without a sandbox", () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(typeof lockHydraTempo({}, () => null)).toBe("function");
    } finally {
      console.warn = warn;
    }
  });
});

describe("createTempoController", () => {
  function setup(initial = null) {
    let now = 10_000;
    const changes = [];
    const sources = [];
    const controller = createTempoController({
      initial,
      now: () => now,
      onChange: (tempo, source) => {
        changes.push(tempo);
        sources.push(source);
      },
    });
    const at = (time) => {
      now = time;
    };
    return { controller, changes, sources, at };
  }

  test("takes a tempo from Link as it is, and says where it came from", () => {
    const { controller, changes, sources } = setup();
    controller.nudge(1);
    const fromLink = { locked: true, bpm: 132.9999468, anchor: 1234.5, source: "link" };
    expect(controller.apply(fromLink)).toEqual({ locked: true, bpm: 132.9999468, anchor: 1234.5 });
    expect(sources).toEqual(["local", "link"]);
    // The same again isn't a change; garbage is ignored
    controller.apply(fromLink);
    controller.apply({ bpm: "fast" });
    expect(changes).toHaveLength(2);
    // Nudged from Link's 133, it goes to 134
    controller.nudge(1);
    expect(controller.get().bpm).toBe(134);
  });

  test("starts released at the default bpm, or at the stored one", () => {
    expect(setup().controller.get()).toEqual({ locked: false, bpm: DEFAULT_BPM, anchor: 10_000 });
    // A stored tempo starts on beat 1 now
    expect(setup({ locked: true, bpm: 90, anchor: 3 }).controller.get()).toEqual({
      locked: true,
      bpm: 90,
      anchor: 10_000,
    });
  });

  test("the second tap of a run sets the bpm and locks", () => {
    const { controller, changes } = setup();
    controller.tap(20_000);
    expect(changes).toEqual([]);
    controller.tap(20_500);
    expect(controller.get()).toEqual({ locked: true, bpm: 120, anchor: 20_000 });
    expect(changes.length).toBe(1);
  });

  test("a single tap while locked puts beat 1 there", () => {
    const { controller } = setup({ locked: true, bpm: 128 });
    controller.tap(33_333);
    expect(controller.get()).toEqual({ locked: true, bpm: 128, anchor: 33_333 });
  });

  test("nudges, halves and doubles on the beat, and lock", () => {
    const { controller, at } = setup({ locked: true, bpm: 120.4 });
    at(11_000); // beat 2 (and a bit)
    controller.nudge(1);
    expect(controller.get().bpm).toBe(121);
    expect(beatAt(controller.get(), 11_000)).toBeCloseTo(
      beatAt({ bpm: 120.4, anchor: 10_000 }, 11_000),
      9,
    );
    controller.scale(0.5);
    expect(controller.get().bpm).toBe(60.5);
    controller.scale(2);
    controller.nudge(-1);
    expect(controller.get().bpm).toBe(120);
    controller.setBpm(1000);
    expect(controller.get().bpm).toBe(MAX_BPM);
  });

  test("a change while released locks on beat 1 now", () => {
    const { controller, at } = setup();
    at(50_000);
    controller.nudge(1);
    expect(controller.get()).toEqual({ locked: true, bpm: 121, anchor: 50_000 });
  });

  test("releases and locks again on beat 1", () => {
    const { controller, changes, at } = setup({ locked: true, bpm: 100 });
    controller.setLocked(false);
    expect(controller.get().locked).toBe(false);
    at(70_000);
    controller.setLocked(true);
    expect(controller.get()).toEqual({ locked: true, bpm: 100, anchor: 70_000 });
    controller.setLocked(true);
    expect(changes.length).toBe(2);
  });
});
