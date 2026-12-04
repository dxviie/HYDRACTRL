import { describe, expect, test } from "bun:test";
import { BEATS_PER_BAR, beatOfBar, formatBpm, linkLabel } from "./tempoWidget.js";

describe("formatBpm", () => {
  test("shows one decimal", () => {
    expect(formatBpm(120)).toBe("120.0");
    expect(formatBpm(121.36)).toBe("121.4");
    expect(formatBpm(Number.NaN)).toBe("–");
  });
});

describe("beatOfBar", () => {
  const tempo = { locked: true, bpm: 120, anchor: 0 };

  test("counts the beats of a bar from the anchor", () => {
    expect(beatOfBar(tempo, 0)).toBe(0);
    expect(beatOfBar(tempo, 499)).toBe(0);
    expect(beatOfBar(tempo, 500)).toBe(1);
    expect(beatOfBar(tempo, 1500)).toBe(3);
    expect(beatOfBar(tempo, 2000)).toBe(0);
    expect(BEATS_PER_BAR).toBe(4);
  });

  test("counts back before the anchor too", () => {
    expect(beatOfBar(tempo, -1)).toBe(3);
  });

  test("shows no beat while released", () => {
    expect(beatOfBar({ ...tempo, locked: false }, 500)).toBe(-1);
    expect(beatOfBar(null, 500)).toBe(-1);
  });
});

describe("linkLabel", () => {
  test("says LINK and the peers while Link is on, nothing while off", () => {
    expect(linkLabel({ enabled: true, peers: 0 })).toBe("LINK");
    expect(linkLabel({ enabled: true, peers: 3 })).toBe("LINK · 3");
    expect(linkLabel({ enabled: false, peers: 3 })).toBe("");
    expect(linkLabel(null)).toBe("");
  });
});
