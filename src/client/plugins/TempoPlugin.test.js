import { describe, expect, test } from "bun:test";
import { TEMPO_KEY, isTapShortcut, readStoredTempo } from "./TempoPlugin.js";

describe("isTapShortcut", () => {
  const key = (extra) => ({ altKey: true, code: "KeyT", key: "t", ...extra });

  test("is Alt/⌥+T by the physical key, so Option+T on a Mac counts", () => {
    expect(isTapShortcut(key())).toBe(true);
    expect(isTapShortcut(key({ key: "†" }))).toBe(true);
    expect(isTapShortcut(key({ code: "KeyY", key: "t" }))).toBe(true);
  });

  test("ignores other modifiers, held keys and other keys", () => {
    expect(isTapShortcut(key({ altKey: false }))).toBe(false);
    expect(isTapShortcut(key({ ctrlKey: true }))).toBe(false);
    expect(isTapShortcut(key({ metaKey: true }))).toBe(false);
    expect(isTapShortcut(key({ shiftKey: true }))).toBe(false);
    expect(isTapShortcut(key({ repeat: true }))).toBe(false);
    expect(isTapShortcut(key({ code: "KeyR", key: "r" }))).toBe(false);
  });
});

describe("readStoredTempo", () => {
  const storage = (value) => ({ get: (k) => (k === TEMPO_KEY ? value : null) });

  test("reads the bpm and the lock", () => {
    expect(readStoredTempo(storage('{"locked":true,"bpm":128}'))).toEqual({
      locked: true,
      bpm: 128,
      anchor: 0,
    });
  });

  test("answers null for nothing or for anything unusable", () => {
    expect(readStoredTempo(storage(null))).toBeNull();
    expect(readStoredTempo(storage("{not json"))).toBeNull();
    expect(readStoredTempo(storage('{"bpm":"fast"}'))).toBeNull();
  });
});
