import { describe, expect, test } from "bun:test";
import type { LinkPeer } from "./abletonLink";
import { ANCHOR_TOLERANCE_MS, LINK_MAX_BPM, clampLinkBpm, createLinkSession } from "./linkSession";

/** Link's clock runs this far behind the shared clock in these tests (ms). */
const CLOCK_GAP = 1_700_000_000_000;

/**
 * A Link peer on a straight timeline: `beat` at `origin` (Link's µs), on at
 * `bpm`. Other peers are `peerCount`; `remote` changes the timeline the way
 * one of them would.
 */
function fakePeer(clock: { now: number }, startBpm: number) {
  const timeline = { bpm: startBpm, beat: 0, origin: 0 };
  const state = { enabled: false, peerCount: 0, destroyed: false, commits: [] as unknown[] };
  const micros = () => (clock.now - CLOCK_GAP) * 1000;
  const beatAt = (time: number) => timeline.beat + ((time - timeline.origin) * timeline.bpm) / 60e6;
  const peer: LinkPeer = {
    enable: (enabled) => {
      state.enabled = enabled;
    },
    isEnabled: () => state.enabled,
    peers: () => state.peerCount,
    clockMicros: micros,
    capture: (time) => ({
      bpm: timeline.bpm,
      beat: beatAt(time),
      timeAtBeat: (beat) => timeline.origin + ((beat - timeline.beat) * 60e6) / timeline.bpm,
    }),
    commit(change) {
      state.commits.push(change);
      Object.assign(timeline, { beat: beatAt(change.micros), origin: change.micros });
      timeline.bpm = change.bpm;
      if (change.beat !== undefined && change.beatMicros !== undefined) {
        Object.assign(timeline, { beat: change.beat, origin: change.beatMicros });
      }
    },
    destroy: () => {
      state.destroyed = true;
    },
  };
  return { peer, timeline, state, micros };
}

function setup({ bpm = 120, open = true } = {}) {
  const clock = { now: CLOCK_GAP + 10_000_000 };
  const fake = fakePeer(clock, bpm);
  const tempos: { bpm: number; anchor: number }[] = [];
  const statuses: unknown[] = [];
  const timers: { callback: () => void; ms: number; cleared: boolean }[] = [];
  const session = createLinkSession({
    open: open ? () => fake.peer : null,
    now: () => clock.now,
    onTempo: (tempo) => tempos.push(tempo),
    onStatus: (status) => statuses.push(status),
    timers: {
      set: (callback, ms) => {
        const timer = { callback, ms, cleared: false };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setInterval>;
      },
      clear: (timer) => {
        (timer as unknown as { cleared: boolean }).cleared = true;
      },
    },
  });
  return { clock, fake, tempos, statuses, timers, session };
}

describe("createLinkSession", () => {
  test("is unavailable without the library, or when it won't load", () => {
    const { session, statuses } = setup({ open: false });
    expect(session.status()).toEqual({ available: false, enabled: false, peers: 0 });
    session.setEnabled(true);
    expect(session.isEnabled()).toBe(false);
    expect(statuses).toEqual([]);
    expect(session.commit({ locked: true, bpm: 100, anchor: 0 })).toBe(false);

    const logs: string[] = [];
    const broken = createLinkSession({
      open: () => {
        throw new Error("dlopen failed");
      },
      log: (line) => logs.push(line),
    });
    expect(broken.status().available).toBe(false);
    expect(logs[0]).toContain("dlopen failed");
  });

  test("joins from the interface's tempo, with beat 1 where it has it", () => {
    const { clock, fake, session, tempos, statuses, timers } = setup();
    const anchor = clock.now - 1234.5;
    session.setEnabled(true, { locked: true, bpm: 128, anchor });

    expect(fake.state.enabled).toBe(true);
    expect(statuses).toEqual([{ available: true, enabled: true, peers: 0 }]);
    expect(timers).toHaveLength(1);
    expect(tempos).toHaveLength(1);
    expect(tempos[0].bpm).toBe(128);
    expect(tempos[0].anchor).toBeCloseTo(anchor, 6);
    expect(session.tempo()).toEqual(tempos[0]);
  });

  test("starts on beat 1 now from a tempo that isn't locked", () => {
    const { clock, session, tempos } = setup();
    session.setEnabled(true, { locked: false, bpm: 97, anchor: 3 });
    expect(tempos[0].bpm).toBe(97);
    expect(tempos[0].anchor).toBeCloseTo(clock.now, 6);
  });

  test("hears Link's tempo only when it changes or the beat moves", () => {
    const { clock, fake, session, tempos } = setup();
    session.setEnabled(true, { locked: true, bpm: 120, anchor: clock.now });
    clock.now += 500;
    session.poll();
    expect(tempos).toHaveLength(1);

    // Another peer sets the tempo: Link sends it as whole µs per beat
    fake.peer.commit({ bpm: 132.9999468, micros: fake.micros() });
    session.poll();
    expect(tempos).toHaveLength(2);
    expect(tempos[1].bpm).toBe(132.9999468);

    // The beat moves a little: below the tolerance it isn't news
    fake.timeline.origin += (ANCHOR_TOLERANCE_MS / 2) * 1000;
    session.poll();
    expect(tempos).toHaveLength(2);
    fake.timeline.origin += ANCHOR_TOLERANCE_MS * 2 * 1000;
    session.poll();
    expect(tempos).toHaveLength(3);
  });

  test("puts the anchor on the shared clock, beat 1 of a bar", () => {
    const { clock, fake, session, tempos } = setup();
    session.setEnabled(true, { locked: true, bpm: 120, anchor: clock.now });
    // Link's beat 6 now: the anchor stays at its beat 0, 3 s ago at 120 bpm
    Object.assign(fake.timeline, { beat: 6, origin: fake.micros(), bpm: 120 });
    session.poll();
    expect(tempos.at(-1)?.anchor).toBeCloseTo(clock.now - 3000, 6);

    // Just joined, below beat 0: beat 1 of the current bar instead
    Object.assign(fake.timeline, { beat: -1.5, origin: fake.micros() });
    session.poll();
    expect(tempos.at(-1)?.anchor).toBeCloseTo(clock.now - 2.5 * 500, 6);
  });

  test("sets the tempo and, alone, the beat from the widget", () => {
    const { clock, fake, session, tempos } = setup();
    session.setEnabled(true, { locked: true, bpm: 120, anchor: clock.now });
    const tapped = clock.now - 800;
    expect(session.commit({ locked: true, bpm: 75, anchor: tapped })).toBe(true);
    expect(tempos.at(-1)?.bpm).toBe(75);
    expect(tempos.at(-1)?.anchor).toBeCloseTo(tapped, 6);
  });

  test("keeps the session's beat with peers, and follows their count", () => {
    const { clock, fake, session, tempos, statuses } = setup();
    session.setEnabled(true, { locked: true, bpm: 120, anchor: clock.now });
    fake.state.peerCount = 2;
    session.poll();
    expect(statuses.at(-1)).toEqual({ available: true, enabled: true, peers: 2 });
    const before = tempos.at(-1)?.anchor ?? 0;

    session.commit({ locked: true, bpm: 120, anchor: clock.now - 300 });
    expect(fake.state.commits.at(-1)).not.toHaveProperty("beat");
    expect(session.tempo()?.anchor).toBeCloseTo(before, 6);
  });

  test("leaves the session and stops reading it", () => {
    const { clock, fake, session, statuses, timers } = setup();
    session.setEnabled(true, { locked: true, bpm: 120, anchor: clock.now });
    session.setEnabled(false);
    expect(fake.state.enabled).toBe(false);
    expect(timers[0].cleared).toBe(true);
    expect(statuses.at(-1)).toEqual({ available: true, enabled: false, peers: 0 });
    expect(session.tempo()).toBe(null);
    expect(session.commit({ locked: true, bpm: 100, anchor: 0 })).toBe(false);

    session.dispose();
    expect(fake.state.destroyed).toBe(true);
    expect(session.status().available).toBe(false);
  });

  test("keeps bpms in Link's range", () => {
    expect(clampLinkBpm(5)).toBe(20);
    expect(clampLinkBpm(2000)).toBe(LINK_MAX_BPM);
    expect(clampLinkBpm(Number.NaN)).toBe(120);
    expect(clampLinkBpm(132.9999468)).toBe(132.9999468);
  });
});
