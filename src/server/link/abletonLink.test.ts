import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { openLinkPeer } from "./abletonLink";
import { findLinkLibrary } from "./library";

// Only where `bun run build:link` has built the library; never on the network
const library = findLinkLibrary({ repoRoot: join(import.meta.dir, "..", "..", "..") });

describe.skipIf(!library)("openLinkPeer (the built library)", () => {
  test("reads and sets the tempo and the beat through abl_link", () => {
    const peer = openLinkPeer(library as string, 120);
    try {
      expect(peer.isEnabled()).toBe(false);
      expect(peer.peers()).toBe(0);
      const now = peer.clockMicros();
      expect(now).toBeGreaterThan(0);
      expect(peer.capture(now).bpm).toBe(120);

      // Alone, beat 0 goes where it's asked
      peer.commit({ bpm: 90, micros: now, beat: 0, beatMicros: now - 2_000_000 });
      const state = peer.capture(now);
      expect(state.bpm).toBe(90);
      expect(state.beat).toBeCloseTo(3, 4);
      expect(Math.abs(state.timeAtBeat(0) - (now - 2_000_000))).toBeLessThanOrEqual(1);
    } finally {
      peer.destroy();
    }
  });
});
