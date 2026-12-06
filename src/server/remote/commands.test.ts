import { describe, expect, test } from "bun:test";
import { MAX_TEMPO_BPM } from "../outputHub";
import {
  MAX_REMOTE_BPM,
  REMOTE_SCENES,
  REMOTE_SLOTS,
  type RemoteCommand,
  oscToCommand,
  parseRemoteCommand,
} from "./commands";
import { type OscArgument, decodeOsc, encodeOsc } from "./osc";

/** The command an OSC message with this address and these arguments stands for. */
function fromOsc(address: string, args: OscArgument[] = []) {
  const [message] = decodeOsc(encodeOsc(address, args));
  return oscToCommand(message);
}

const float = (value: number): OscArgument => ({ type: "f", value });
const double = (value: number): OscArgument => ({ type: "d", value });
const long = (value: number): OscArgument => ({ type: "h", value });

describe("parseRemoteCommand", () => {
  test("accepts JSON strings and pre-parsed objects", () => {
    const slot = { type: "slot", scene: 0, slot: 4 } as const;
    expect(parseRemoteCommand(JSON.stringify(slot))).toEqual(slot);
    expect(parseRemoteCommand(slot)).toEqual(slot);
  });

  test("takes every command of docs/REMOTE.md", () => {
    const commands: RemoteCommand[] = [
      { type: "slot", scene: 0, slot: 4 },
      { type: "slot", slot: 4 },
      { type: "scene", scene: 1 },
      { type: "blank" },
      { type: "run" },
      { type: "xy", x: 0.25, y: 0.75 },
      { type: "xy", x: 0.25 },
      { type: "xy", y: 0.75 },
      { type: "tempo", bpm: 128 },
      { type: "tap" },
    ];
    for (const command of commands) expect(parseRemoteCommand(command)).toEqual(command);
  });

  test("keeps only the keys a command has", () => {
    const extra = { setup: "fetch('/x')", main: "osc().out()", code: "x", id: 7 };
    expect(parseRemoteCommand({ type: "slot", scene: 1, slot: 2, ...extra })).toEqual({
      type: "slot",
      scene: 1,
      slot: 2,
    });
    expect(parseRemoteCommand({ type: "scene", scene: 3, slot: 2, ...extra })).toEqual({
      type: "scene",
      scene: 3,
    });
    for (const type of ["blank", "run", "tap"] as const) {
      expect(parseRemoteCommand({ type, scene: 1, bpm: 3, ...extra })).toEqual({ type });
    }
    expect(parseRemoteCommand({ type: "xy", x: 0.5, z: 1, ...extra })).toEqual({
      type: "xy",
      x: 0.5,
    });
    expect(parseRemoteCommand({ type: "tempo", bpm: 90, locked: false, ...extra })).toEqual({
      type: "tempo",
      bpm: 90,
    });
  });

  test("never lets a remote say what the interface says", () => {
    const messages = [
      { type: "sketch", setup: "", main: "osc().out()" },
      { type: "run", id: "r1", setup: "", main: "osc().out()" },
      { type: "hello", role: "controller" },
      { type: "state", nanoX: 0.5 },
      { type: "editor", code: "osc()" },
      { type: "remote", command: { type: "blank" } },
      { type: "remote-status", scene: 0, slot: 0, blank: false },
      { type: "link", enabled: true },
    ];
    for (const message of messages) {
      const parsed = parseRemoteCommand(message);
      // "run" is a command of its own: it runs the editor's code, and carries none
      expect(parsed).toEqual(message.type === "run" ? { type: "run" } : null);
    }
  });

  test("rejects garbage and unknown types", () => {
    expect(parseRemoteCommand("not json")).toBe(null);
    expect(parseRemoteCommand("")).toBe(null);
    expect(parseRemoteCommand(42)).toBe(null);
    expect(parseRemoteCommand(null)).toBe(null);
    expect(parseRemoteCommand(undefined)).toBe(null);
    expect(parseRemoteCommand([])).toBe(null);
    expect(parseRemoteCommand("[1,2]")).toBe(null);
    expect(parseRemoteCommand({})).toBe(null);
    expect(parseRemoteCommand({ type: "reboot" })).toBe(null);
    expect(parseRemoteCommand({ type: 1 })).toBe(null);
    expect(parseRemoteCommand({ type: "constructor" })).toBe(null);
  });

  test("takes whole scenes and slots in range only", () => {
    expect(parseRemoteCommand({ type: "slot", slot: 0 })).toEqual({ type: "slot", slot: 0 });
    expect(parseRemoteCommand({ type: "slot", slot: REMOTE_SLOTS - 1 })).toEqual({
      type: "slot",
      slot: 15,
    });
    expect(parseRemoteCommand({ type: "scene", scene: REMOTE_SCENES - 1 })).toEqual({
      type: "scene",
      scene: 3,
    });
    for (const slot of [-1, REMOTE_SLOTS, 4.5, "4", null, undefined, Number.NaN, true]) {
      expect(parseRemoteCommand({ type: "slot", slot })).toBe(null);
      expect(parseRemoteCommand({ type: "slot", scene: 0, slot })).toBe(null);
    }
    for (const scene of [-1, REMOTE_SCENES, 1.5, "1", Number.POSITIVE_INFINITY, false]) {
      expect(parseRemoteCommand({ type: "scene", scene })).toBe(null);
      // A slot in a scene that isn't one is not a slot in the active scene
      expect(parseRemoteCommand({ type: "slot", scene, slot: 4 })).toBe(null);
    }
    expect(parseRemoteCommand({ type: "scene" })).toBe(null);
    expect(parseRemoteCommand({ type: "scene", scene: null })).toBe(null);
  });

  test("reads a slot without a scene, or with none, as one in the active scene", () => {
    expect(parseRemoteCommand('{"type":"slot","slot":4}')).toEqual({ type: "slot", slot: 4 });
    expect(parseRemoteCommand('{"type":"slot","scene":null,"slot":4}')).toEqual({
      type: "slot",
      slot: 4,
    });
  });

  test("clamps the XY pad to 0..1 and needs one axis at least", () => {
    expect(parseRemoteCommand({ type: "xy", x: -0.5, y: 7 })).toEqual({ type: "xy", x: 0, y: 1 });
    expect(parseRemoteCommand({ type: "xy", x: 0, y: 1 })).toEqual({ type: "xy", x: 0, y: 1 });
    expect(parseRemoteCommand({ type: "xy" })).toBe(null);
    expect(parseRemoteCommand({ type: "xy", x: "0.5" })).toBe(null);
    expect(parseRemoteCommand({ type: "xy", x: Number.NaN, y: Number.POSITIVE_INFINITY })).toBe(
      null,
    );
    // As the hub does for the interface's own pad: the axis that is a number counts
    expect(parseRemoteCommand({ type: "xy", x: null, y: 0.5 })).toEqual({ type: "xy", y: 0.5 });
    expect(parseRemoteCommand({ type: "xy", x: 0.5, y: "up" })).toEqual({ type: "xy", x: 0.5 });
  });

  test("takes a tempo above 0 and within the hub's", () => {
    expect(MAX_REMOTE_BPM).toBe(MAX_TEMPO_BPM);
    expect(parseRemoteCommand({ type: "tempo", bpm: 0.5 })).toEqual({ type: "tempo", bpm: 0.5 });
    expect(parseRemoteCommand({ type: "tempo", bpm: 132.9999468 })).toEqual({
      type: "tempo",
      bpm: 132.9999468,
    });
    expect(parseRemoteCommand({ type: "tempo", bpm: MAX_TEMPO_BPM })).toEqual({
      type: "tempo",
      bpm: MAX_TEMPO_BPM,
    });
    for (const bpm of [0, -120, MAX_TEMPO_BPM + 1, "120", null, undefined, Number.NaN]) {
      expect(parseRemoteCommand({ type: "tempo", bpm })).toBe(null);
    }
    expect(parseRemoteCommand({ type: "tempo", bpm: Number.POSITIVE_INFINITY })).toBe(null);
  });
});

describe("oscToCommand", () => {
  test("takes every address of docs/REMOTE.md, counting scenes and slots from 1", () => {
    expect(fromOsc("/hydractrl/slot", [1, 5])).toEqual({ type: "slot", scene: 0, slot: 4 });
    expect(fromOsc("/hydractrl/slot", [5])).toEqual({ type: "slot", slot: 4 });
    expect(fromOsc("/hydractrl/scene", [2])).toEqual({ type: "scene", scene: 1 });
    expect(fromOsc("/hydractrl/blank")).toEqual({ type: "blank" });
    expect(fromOsc("/hydractrl/run")).toEqual({ type: "run" });
    expect(fromOsc("/hydractrl/xy", [0.25, 0.75])).toEqual({ type: "xy", x: 0.25, y: 0.75 });
    expect(fromOsc("/hydractrl/x", [0.25])).toEqual({ type: "xy", x: 0.25 });
    expect(fromOsc("/hydractrl/y", [0.75])).toEqual({ type: "xy", y: 0.75 });
    expect(fromOsc("/hydractrl/tempo/bpm", [128])).toEqual({ type: "tempo", bpm: 128 });
    expect(fromOsc("/hydractrl/tempo/tap")).toEqual({ type: "tap" });
  });

  test("reaches the first and the last scene and slot, and none beyond", () => {
    expect(fromOsc("/hydractrl/slot", [1, 1])).toEqual({ type: "slot", scene: 0, slot: 0 });
    expect(fromOsc("/hydractrl/slot", [4, 16])).toEqual({ type: "slot", scene: 3, slot: 15 });
    expect(fromOsc("/hydractrl/slot", [16])).toEqual({ type: "slot", slot: 15 });
    expect(fromOsc("/hydractrl/scene", [4])).toEqual({ type: "scene", scene: 3 });
    expect(fromOsc("/hydractrl/slot", [0])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [17])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [0, 5])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [5, 5])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [1, 0])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [-1])).toBe(null);
    expect(fromOsc("/hydractrl/scene", [0])).toBe(null);
    expect(fromOsc("/hydractrl/scene", [5])).toBe(null);
  });

  test("takes numbers of any OSC type, and whole ones only for scenes and slots", () => {
    expect(fromOsc("/hydractrl/slot", [float(1), float(5)])).toEqual({
      type: "slot",
      scene: 0,
      slot: 4,
    });
    expect(fromOsc("/hydractrl/slot", [double(5)])).toEqual({ type: "slot", slot: 4 });
    expect(fromOsc("/hydractrl/slot", [long(2), 5])).toEqual({ type: "slot", scene: 1, slot: 4 });
    expect(fromOsc("/hydractrl/scene", [float(2)])).toEqual({ type: "scene", scene: 1 });
    expect(fromOsc("/hydractrl/slot", [float(5.5)])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [1, float(5.5)])).toBe(null);
    expect(fromOsc("/hydractrl/scene", [double(1.25)])).toBe(null);
    expect(fromOsc("/hydractrl/xy", [0, 1])).toEqual({ type: "xy", x: 0, y: 1 });
    expect(fromOsc("/hydractrl/x", [double(0.125)])).toEqual({ type: "xy", x: 0.125 });
    expect(fromOsc("/hydractrl/tempo/bpm", [float(127.5)])).toEqual({ type: "tempo", bpm: 127.5 });
    expect(fromOsc("/hydractrl/tempo/bpm", [double(132.9999468)])).toEqual({
      type: "tempo",
      bpm: 132.9999468,
    });
    expect(fromOsc("/hydractrl/tempo/bpm", [long(90)])).toEqual({ type: "tempo", bpm: 90 });
  });

  test("clamps the XY pad and keeps the tempo in range", () => {
    expect(fromOsc("/hydractrl/xy", [-1, 2])).toEqual({ type: "xy", x: 0, y: 1 });
    expect(fromOsc("/hydractrl/y", [float(1.5)])).toEqual({ type: "xy", y: 1 });
    expect(fromOsc("/hydractrl/tempo/bpm", [0])).toBe(null);
    expect(fromOsc("/hydractrl/tempo/bpm", [-120])).toBe(null);
    expect(fromOsc("/hydractrl/tempo/bpm", [MAX_TEMPO_BPM + 1])).toBe(null);
  });

  test("takes fixed addresses, for controls that can't send arguments", () => {
    expect(fromOsc("/hydractrl/slot/1/5")).toEqual({ type: "slot", scene: 0, slot: 4 });
    expect(fromOsc("/hydractrl/slot/4/16")).toEqual({ type: "slot", scene: 3, slot: 15 });
    expect(fromOsc("/hydractrl/slot/5")).toEqual({ type: "slot", slot: 4 });
    expect(fromOsc("/hydractrl/scene/2")).toEqual({ type: "scene", scene: 1 });
    expect(fromOsc("/hydractrl/slot/01/05")).toEqual({ type: "slot", scene: 0, slot: 4 });
    expect(fromOsc("/hydractrl/slot/0/5")).toBe(null);
    expect(fromOsc("/hydractrl/slot/1/17")).toBe(null);
    expect(fromOsc("/hydractrl/slot/5/1")).toBe(null);
    expect(fromOsc("/hydractrl/slot/1/5/2")).toBe(null);
    expect(fromOsc("/hydractrl/slot/1/")).toBe(null);
    expect(fromOsc("/hydractrl/slot/a/5")).toBe(null);
    expect(fromOsc("/hydractrl/slot/1.0/5")).toBe(null);
    expect(fromOsc("/hydractrl/slot/-1/5")).toBe(null);
    expect(fromOsc(`/hydractrl/slot/1/${"9".repeat(400)}`)).toBe(null);
    expect(fromOsc("/hydractrl/scene/0")).toBe(null);
    expect(fromOsc("/hydractrl/scene/5")).toBe(null);
    expect(fromOsc("/hydractrl/scene/1/2")).toBe(null);
  });

  test("acts once for a button that sends 1 when pressed and 0 when released", () => {
    const buttons: [string, RemoteCommand][] = [
      ["/hydractrl/slot/1/5", { type: "slot", scene: 0, slot: 4 }],
      ["/hydractrl/slot/5", { type: "slot", slot: 4 }],
      ["/hydractrl/scene/2", { type: "scene", scene: 1 }],
      ["/hydractrl/blank", { type: "blank" }],
      ["/hydractrl/run", { type: "run" }],
      ["/hydractrl/tempo/tap", { type: "tap" }],
    ];
    for (const [address, command] of buttons) {
      expect(fromOsc(address)).toEqual(command);
      for (const pressed of [
        1,
        float(1),
        double(1),
        127,
        float(0.5),
        true,
        { type: "I" } as const,
      ]) {
        expect(fromOsc(address, [pressed])).toEqual(command);
      }
      for (const released of [0, float(0), double(0), long(0), false]) {
        expect(fromOsc(address, [released])).toBe(null);
      }
    }
  });

  test("reads a zero as a value where an address takes one", () => {
    expect(fromOsc("/hydractrl/x", [0])).toEqual({ type: "xy", x: 0 });
    expect(fromOsc("/hydractrl/y", [float(0)])).toEqual({ type: "xy", y: 0 });
    expect(fromOsc("/hydractrl/xy", [0, 0])).toEqual({ type: "xy", x: 0, y: 0 });
  });

  test("ignores arguments that don't fit the address", () => {
    expect(fromOsc("/hydractrl/slot")).toBe(null);
    expect(fromOsc("/hydractrl/slot", [1, 5, 2])).toBe(null);
    expect(fromOsc("/hydractrl/slot", ["5"])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [1, "5"])).toBe(null);
    expect(fromOsc("/hydractrl/slot", [true])).toBe(null);
    expect(fromOsc("/hydractrl/scene")).toBe(null);
    expect(fromOsc("/hydractrl/scene", [1, 2])).toBe(null);
    expect(fromOsc("/hydractrl/xy")).toBe(null);
    expect(fromOsc("/hydractrl/xy", [0.5])).toBe(null);
    expect(fromOsc("/hydractrl/xy", [0.5, "0.5"])).toBe(null);
    expect(fromOsc("/hydractrl/xy", [0.5, 0.5, 0.5])).toBe(null);
    expect(fromOsc("/hydractrl/xy", [0.5, { type: "I" }])).toBe(null);
    expect(fromOsc("/hydractrl/x")).toBe(null);
    expect(fromOsc("/hydractrl/x", [null])).toBe(null);
    expect(fromOsc("/hydractrl/x", [float(Number.NaN)])).toBe(null);
    expect(fromOsc("/hydractrl/tempo/bpm")).toBe(null);
    expect(fromOsc("/hydractrl/tempo/bpm", ["128"])).toBe(null);
    expect(fromOsc("/hydractrl/tempo/bpm", [120, 4])).toBe(null);
  });

  test("ignores every other address", () => {
    const addresses = [
      "/hydractrl",
      "/hydractrl/",
      "/hydractrl/sketch",
      "/hydractrl/code",
      "/hydractrl/tempo",
      "/hydractrl/tempo/lock",
      "/hydractrl/blank/1",
      "/hydractrl/run/",
      "/hydractrl/Slot",
      "/hydractrl/slots",
      "/hydractrl/xy/0.5",
      "/hydractrl/constructor",
      "/composition/layers/1/clips/1/connect",
      "/slot",
      "//hydractrl/blank",
    ];
    for (const address of addresses) {
      expect(fromOsc(address)).toBe(null);
      expect(fromOsc(address, [1])).toBe(null);
      expect(fromOsc(address, [1, 5])).toBe(null);
      expect(fromOsc(address, ["osc().out()"])).toBe(null);
    }
  });

  test("gives commands with only their known keys", () => {
    expect(Object.keys(fromOsc("/hydractrl/slot", [5]) ?? {})).toEqual(["type", "slot"]);
    expect(Object.keys(fromOsc("/hydractrl/x", [0.5]) ?? {})).toEqual(["type", "x"]);
    expect(Object.keys(fromOsc("/hydractrl/blank", ["osc().out()"]) ?? {})).toEqual(["type"]);
  });
});
