import { afterEach, describe, expect, test } from "bun:test";
import { createEventBus } from "../core/EventBus.js";
import { createSafeStorage } from "../core/Storage.js";
import {
  BANK_DEBOUNCE_MS,
  BLANK_SKETCH,
  createRemoteControlPlugin,
  isBlankSketch,
  sameBank,
  sameStatus,
  slotTarget,
  xyAxes,
} from "./RemoteControlPlugin.js";

describe("slotTarget", () => {
  test("is a slot of the active scene, or of the scene the command names", () => {
    expect(slotTarget({ type: "slot", scene: 1, slot: 4 }, 1)).toEqual({
      scene: 1,
      slot: 4,
      sameScene: true,
    });
    expect(slotTarget({ type: "slot", scene: 3, slot: 15 }, 1)).toEqual({
      scene: 3,
      slot: 15,
      sameScene: false,
    });
    expect(slotTarget({ type: "slot", slot: 0 }, 2)).toEqual({
      scene: 2,
      slot: 0,
      sameScene: true,
    });
  });

  test("is null for a scene or a slot that doesn't exist", () => {
    expect(slotTarget({ type: "slot", scene: 0, slot: 16 }, 0)).toBeNull();
    expect(slotTarget({ type: "slot", scene: 4, slot: 0 }, 0)).toBeNull();
    expect(slotTarget({ type: "slot", scene: 0, slot: -1 }, 0)).toBeNull();
    expect(slotTarget({ type: "slot", scene: 0, slot: 1.5 }, 0)).toBeNull();
    expect(slotTarget({ type: "slot", scene: 0, slot: "3" }, 0)).toBeNull();
    expect(slotTarget({ type: "slot" }, 0)).toBeNull();
    expect(slotTarget(null, 0)).toBeNull();
  });
});

describe("xyAxes", () => {
  test("gives only the axes the command does", () => {
    expect(xyAxes({ type: "xy", x: 0.25, y: 0.75 })).toEqual({ x: 0.25, y: 0.75 });
    expect(xyAxes({ type: "xy", x: 0 })).toEqual({ x: 0 });
    expect(xyAxes({ type: "xy", y: 1 })).toEqual({ y: 1 });
    expect(xyAxes({ type: "xy" })).toEqual({});
  });

  test("leaves out anything that isn't a value from 0 to 1", () => {
    expect(xyAxes({ type: "xy", x: 1.5, y: -0.1 })).toEqual({});
    expect(xyAxes({ type: "xy", x: "0.5", y: Number.NaN })).toEqual({});
    expect(xyAxes(null)).toEqual({});
  });
});

describe("isBlankSketch", () => {
  test("is the sketch a blank command runs, and no other", () => {
    expect(isBlankSketch({ ...BLANK_SKETCH })).toBe(true);
    expect(isBlankSketch({ ...BLANK_SKETCH, runId: "ab-1" })).toBe(true);
    expect(isBlankSketch({ setup: "a.setBins(6)", main: "hush()" })).toBe(false);
    expect(isBlankSketch({ setup: "", main: "osc().out()" })).toBe(false);
    expect(isBlankSketch(null)).toBe(false);
  });
});

describe("sameStatus", () => {
  test("compares the scene, the slot and the blank", () => {
    const status = { scene: 1, slot: 2, blank: false };
    expect(sameStatus(status, { ...status })).toBe(true);
    expect(sameStatus(status, { ...status, scene: 0 })).toBe(false);
    expect(sameStatus(status, { ...status, slot: 3 })).toBe(false);
    expect(sameStatus(status, { ...status, blank: true })).toBe(false);
    expect(sameStatus(status, null)).toBe(false);
  });
});

describe("sameBank", () => {
  const bank = () => [
    { scene: 0, slot: 1, thumbnail: "data:image/jpeg;base64,AA" },
    { scene: 2, slot: 0, thumbnail: null },
  ];

  test("compares the slots and their thumbnails", () => {
    expect(sameBank(bank(), bank())).toBe(true);
    expect(sameBank(bank(), bank().slice(0, 1))).toBe(false);
    expect(sameBank(bank(), [bank()[0], { scene: 2, slot: 1, thumbnail: null }])).toBe(false);
    expect(sameBank(bank(), [bank()[0], { scene: 2, slot: 0, thumbnail: "data:," }])).toBe(false);
    expect(sameBank([], [])).toBe(true);
  });

  test("is false while there is no bank yet", () => {
    expect(sameBank(bank(), null)).toBe(false);
  });
});

function createMemoryBackend(entries = []) {
  const data = new Map(entries);
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    key: (index) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

const slotKey = (scene, slot) => `hydractrl-slot-bank-${scene}-slot-${slot}`;

/**
 * The slots panel as the plugin meets it. Like the real one, it says each
 * change through `slots:changed`, and moves to a scene before it moves to
 * the slot.
 */
function createFakeSlots(events, { scene = 0, slot = 0 } = {}) {
  const calls = [];
  const state = { scene, slot };
  const getState = () => ({ ...state, scenes: [], slots: [] });
  const changed = () => events.emit("slots:changed", getState());
  return {
    calls,
    getBank: () => state.scene,
    getActiveSlotIndex: () => state.slot,
    getState,
    async setActiveSlot(index) {
      calls.push(["setActiveSlot", index]);
      state.slot = index;
      changed();
    },
    switchBank(...args) {
      calls.push(["switchBank", ...args]);
      const [bank, index = 0] = args;
      if (bank === state.scene) return;
      state.scene = bank;
      changed();
      state.slot = index;
      changed();
    },
  };
}

/** Timers that only fire when a test says so. */
function createTimers() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    setTimeout: (callback, ms) => {
      const id = nextId++;
      pending.set(id, { callback, at: time + ms });
      return id;
    },
    clearTimeout: (id) => pending.delete(id),
    pending: () => pending.size,
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at <= time) {
          pending.delete(id);
          timer.callback();
        }
      }
    },
  };
}

function setUp({ isMobile = false, stored = [], slotsAt, tempo = true, runs = true } = {}) {
  const events = createEventBus();
  const backend = createMemoryBackend(stored);
  const storage = createSafeStorage({ backend });
  const slots = createFakeSlots(events, slotsAt);
  const timers = createTimers();
  const target = {};
  const editor = { code: "osc(4).out()" };
  const ran = [];
  const tempoCalls = [];
  const pad = { x: null, y: null };
  let codeRuns = 0;
  const statuses = [];
  const banks = [];
  // Which of the two it said, in order
  const said = [];
  events.on("remote:status", (status) => {
    statuses.push(status);
    said.push("status");
  });
  events.on("remote:bank", (bank) => {
    banks.push(bank);
    said.push("bank");
  });

  const ctx = {
    events,
    storage,
    isMobile,
    getPanels: () => ({
      slots,
      xyPad: {
        updateFromMIDIX: (x) => {
          pad.x = x;
        },
        updateFromMIDIY: (y) => {
          pad.y = y;
        },
      },
    }),
    getPluginApi: (id) =>
      id === "tempo" && tempo
        ? {
            setBpm: (bpm) => tempoCalls.push(["setBpm", bpm]),
            tap: (...args) => tempoCalls.push(["tap", ...args]),
          }
        : null,
    // As the interface runs a sketch: it says so when the run worked
    runSketch: async (sketch) => {
      ran.push(sketch);
      if (!runs) return false;
      events.emit("sketch:run", { ...sketch });
      return true;
    },
    runCode: async () => {
      codeRuns += 1;
      events.emit("sketch:run", { setup: "", main: editor.code });
      return true;
    },
  };
  const plugin = createRemoteControlPlugin({ timers, target }).setup(ctx);
  return {
    plugin,
    ctx,
    events,
    backend,
    slots,
    timers,
    target,
    editor,
    ran,
    tempoCalls,
    pad,
    statuses,
    banks,
    said,
    codeRuns: () => codeRuns,
    send: (command) => events.emit("remote:command", command),
  };
}

/** Lets the status that a change queued be said. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let current;
afterEach(() => {
  current?.plugin?.dispose?.();
  current = null;
});

describe("createRemoteControlPlugin", () => {
  test("does nothing on phones", () => {
    current = setUp({ isMobile: true });
    expect(current.plugin).toBeUndefined();
    expect(current.statuses).toEqual([]);
    current.send({ type: "slot", slot: 3 });
    expect(current.slots.calls).toEqual([]);
  });

  test("says what this interface shows as it starts: the status, then the bank", () => {
    const stored = [
      [slotKey(1, 2), "noise().out()"],
      [slotKey(0, 5), "osc().out()"],
      [`${slotKey(0, 5)}-thumbnail`, "data:image/jpeg;base64,AA"],
    ];
    current = setUp({ stored, slotsAt: { scene: 1, slot: 2 } });
    const { plugin, statuses, banks, said } = current;
    // In that order: the status is what says this interface takes commands
    expect(said).toEqual(["status", "bank"]);
    expect(statuses).toEqual([{ scene: 1, slot: 2, blank: false }]);
    expect(banks).toEqual([
      {
        slots: [
          { scene: 0, slot: 5, thumbnail: "data:image/jpeg;base64,AA" },
          { scene: 1, slot: 2, thumbnail: null },
        ],
      },
    ]);
    expect(plugin.api.getStatus()).toEqual(statuses[0]);
    expect(plugin.api.getBank()).toEqual(banks[0].slots);
  });

  test("shows a slot as a MIDI pad does", async () => {
    current = setUp({ slotsAt: { scene: 1, slot: 0 } });
    const { send, slots, statuses } = current;

    // In the scene it is on
    send({ type: "slot", scene: 1, slot: 4 });
    expect(slots.calls).toEqual([["setActiveSlot", 4]]);
    // Without a scene: the active one
    send({ type: "slot", slot: 9 });
    expect(slots.calls.at(-1)).toEqual(["setActiveSlot", 9]);
    // In another scene: the panel goes there, and lands on the slot
    send({ type: "slot", scene: 3, slot: 7 });
    expect(slots.calls.at(-1)).toEqual(["switchBank", 3, 7]);
    // The same slot again runs it again
    send({ type: "slot", scene: 3, slot: 7 });
    expect(slots.calls.at(-1)).toEqual(["setActiveSlot", 7]);

    await settle();
    expect(statuses.at(-1)).toEqual({ scene: 3, slot: 7, blank: false });
  });

  test("switches scene, landing on its first slot", async () => {
    current = setUp();
    const { send, slots, statuses } = current;
    send({ type: "scene", scene: 2 });
    expect(slots.calls).toEqual([["switchBank", 2]]);
    await settle();
    expect(statuses.at(-1)).toEqual({ scene: 2, slot: 0, blank: false });
  });

  test("says one status for a change of scene and slot, and none for no change", async () => {
    current = setUp({ slotsAt: { scene: 0, slot: 3 } });
    const { send, statuses } = current;
    expect(statuses).toHaveLength(1);

    // The panel moves to scene 2 first (still on slot 3), then to slot 5
    send({ type: "slot", scene: 2, slot: 5 });
    await settle();
    expect(statuses.slice(1)).toEqual([{ scene: 2, slot: 5, blank: false }]);

    send({ type: "slot", scene: 2, slot: 5 });
    send({ type: "scene", scene: 2 });
    await settle();
    expect(statuses).toHaveLength(2);
  });

  test("follows the slots panel, whoever moved it", async () => {
    current = setUp();
    const { slots, statuses } = current;
    // A click, a MIDI pad, a key
    slots.setActiveSlot(11);
    await settle();
    expect(statuses.at(-1)).toEqual({ scene: 0, slot: 11, blank: false });
  });

  test("ignores what it can't carry out", async () => {
    current = setUp();
    const { send, slots, ran, tempoCalls, target, statuses } = current;
    send({ type: "slot", scene: 0, slot: 16 });
    send({ type: "slot", scene: 9, slot: 0 });
    send({ type: "scene", scene: 4 });
    send({ type: "scene" });
    send({ type: "xy", x: 2 });
    send({ type: "tempo", bpm: "fast" });
    send({ type: "tempo", bpm: 0 });
    send({ type: "sketch", main: "osc().out()" });
    send(null);
    await settle();
    expect(slots.calls).toEqual([]);
    expect(ran).toEqual([]);
    expect(tempoCalls).toEqual([]);
    expect(target).toEqual({});
    expect(statuses).toHaveLength(1);
  });

  test("blanks the output with a run of its own, and leaves the editor alone", async () => {
    current = setUp();
    const { send, ran, editor, statuses, plugin } = current;
    send({ type: "blank" });
    await settle();
    expect(ran).toEqual([{ setup: "", main: "hush()" }]);
    expect(editor.code).toBe("osc(4).out()");
    expect(statuses.at(-1)).toEqual({ scene: 0, slot: 0, blank: true });
    expect(plugin.api.getStatus().blank).toBe(true);

    // Blanked already: nothing new to say
    send({ type: "blank" });
    await settle();
    expect(statuses).toHaveLength(2);
  });

  test("is blanked until any other sketch runs", async () => {
    current = setUp();
    const { send, events, statuses } = current;
    send({ type: "blank" });
    await settle();
    expect(statuses.at(-1).blank).toBe(true);

    // The run button, a slot, auto-run
    events.emit("sketch:run", { setup: "", main: "noise(3).out()" });
    await settle();
    expect(statuses.at(-1)).toEqual({ scene: 0, slot: 0, blank: false });
  });

  test("a run command runs the editor's code, which ends a blank", async () => {
    current = setUp();
    const { send, statuses, codeRuns } = current;
    send({ type: "blank" });
    await settle();
    send({ type: "run" });
    await settle();
    expect(codeRuns()).toBe(1);
    expect(statuses.at(-1).blank).toBe(false);
  });

  test("a hush() run by hand isn't a blank", async () => {
    current = setUp();
    const { events, statuses } = current;
    events.emit("sketch:run", { setup: "", main: "hush()" });
    await settle();
    expect(statuses).toHaveLength(1);
  });

  test("a blank that couldn't run changes nothing", async () => {
    current = setUp({ runs: false });
    const { send, ran, statuses } = current;
    send({ type: "blank" });
    await settle();
    expect(ran).toHaveLength(1);
    expect(statuses).toHaveLength(1);
  });

  test("keeps to the order the runs happened in while a blank is on its way", async () => {
    current = setUp();
    const { ctx, send, events, statuses } = current;
    // The desktop app's output answers a moment later
    let finish;
    ctx.runSketch = (sketch) =>
      new Promise((resolve) => {
        finish = () => {
          events.emit("sketch:run", { ...sketch, runId: "ab-1" });
          resolve(true);
        };
      });
    send({ type: "blank" });
    events.emit("sketch:run", { setup: "", main: "osc(1).out()" });
    await settle();
    expect(statuses).toHaveLength(1);

    finish();
    await settle();
    expect(statuses.at(-1).blank).toBe(true);
    events.emit("sketch:run", { setup: "", main: "osc(2).out()" });
    await settle();
    expect(statuses.at(-1).blank).toBe(false);
  });

  test("moves the XY pad, only the axes given", () => {
    current = setUp();
    const { send, target, pad } = current;
    send({ type: "xy", x: 0.25 });
    expect(target).toEqual({ nanoX: 0.25 });
    expect(pad).toEqual({ x: 0.25, y: null });

    send({ type: "xy", y: 0.75 });
    expect(target).toEqual({ nanoX: 0.25, nanoY: 0.75 });
    expect(pad).toEqual({ x: 0.25, y: 0.75 });

    send({ type: "xy", x: 1, y: 0 });
    expect(target).toEqual({ nanoX: 1, nanoY: 0 });
    expect(pad).toEqual({ x: 1, y: 0 });
  });

  test("sets the XY values while there is no XY pad panel", () => {
    current = setUp();
    const { ctx, send, target } = current;
    ctx.getPanels = () => ({ slots: current.slots });
    send({ type: "xy", x: 0.1, y: 0.9 });
    expect(target).toEqual({ nanoX: 0.1, nanoY: 0.9 });
  });

  test("sets and taps the tempo through the tempo plugin", () => {
    current = setUp();
    const { send, tempoCalls } = current;
    send({ type: "tempo", bpm: 128 });
    send({ type: "tap" });
    send({ type: "tempo", bpm: 132.5 });
    expect(tempoCalls).toEqual([["setBpm", 128], ["tap"], ["setBpm", 132.5]]);
  });

  test("has no tempo to set without the tempo plugin", () => {
    current = setUp({ tempo: false });
    const { send, tempoCalls } = current;
    send({ type: "tempo", bpm: 128 });
    send({ type: "tap" });
    expect(tempoCalls).toEqual([]);
  });

  test("a command that fails doesn't stop the next", async () => {
    current = setUp();
    const { send, slots } = current;
    const setActiveSlot = slots.setActiveSlot;
    slots.setActiveSlot = async () => {
      throw new Error("no such sketch");
    };
    const warn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
      send({ type: "slot", slot: 1 });
      await settle();
    } finally {
      console.warn = warn;
    }
    expect(warnings).toHaveLength(1);

    slots.setActiveSlot = setActiveSlot;
    send({ type: "slot", slot: 2 });
    expect(slots.calls).toEqual([["setActiveSlot", 2]]);
  });

  test("says the bank again once the stored slots changed, a moment later", () => {
    current = setUp({ stored: [[slotKey(0, 0), "osc().out()"]] });
    const { events, backend, timers, banks } = current;
    expect(banks).toHaveLength(1);

    // A save: the code now, its thumbnail a moment after
    backend.setItem(slotKey(0, 1), "noise().out()");
    events.emit("slots:content");
    expect(banks).toHaveLength(1);
    timers.advance(BANK_DEBOUNCE_MS);
    expect(banks.at(-1).slots).toEqual([
      { scene: 0, slot: 0, thumbnail: null },
      { scene: 0, slot: 1, thumbnail: null },
    ]);

    backend.setItem(`${slotKey(0, 1)}-thumbnail`, "data:image/jpeg;base64,BB");
    events.emit("slots:content");
    timers.advance(BANK_DEBOUNCE_MS);
    expect(banks).toHaveLength(3);
    expect(banks.at(-1).slots[1]).toEqual({
      scene: 0,
      slot: 1,
      thumbnail: "data:image/jpeg;base64,BB",
    });
  });

  test("says the bank once for an import of every slot", () => {
    current = setUp();
    const { events, backend, timers, banks } = current;
    expect(banks).toEqual([{ slots: [] }]);

    for (let scene = 0; scene < 4; scene++) {
      for (let slot = 0; slot < 16; slot++) {
        backend.setItem(slotKey(scene, slot), "osc().out()");
        events.emit("slots:content");
      }
    }
    expect(timers.pending()).toBe(1);
    timers.advance(BANK_DEBOUNCE_MS);
    expect(banks).toHaveLength(2);
    expect(banks.at(-1).slots).toHaveLength(64);
    expect(banks.at(-1).slots.at(-1)).toEqual({ scene: 3, slot: 15, thumbnail: null });
  });

  test("doesn't say the same bank twice", () => {
    current = setUp({ stored: [[slotKey(0, 0), "osc().out()"]] });
    const { events, backend, timers, banks } = current;

    // Saved again with other code: the bank says nothing of the code
    backend.setItem(slotKey(0, 0), "osc(9).out()");
    events.emit("slots:content");
    timers.advance(BANK_DEBOUNCE_MS);
    expect(banks).toHaveLength(1);

    backend.removeItem(slotKey(0, 0));
    events.emit("slots:content");
    timers.advance(BANK_DEBOUNCE_MS);
    expect(banks.at(-1)).toEqual({ slots: [] });
    expect(banks).toHaveLength(2);
  });

  test("dispose stops carrying out commands and saying what it shows", async () => {
    current = setUp();
    const { plugin, send, events, slots, timers, statuses, banks, backend } = current;
    backend.setItem(slotKey(0, 0), "osc().out()");
    events.emit("slots:content");
    slots.setActiveSlot(5);

    plugin.dispose();
    current = null;
    timers.advance(BANK_DEBOUNCE_MS);
    await settle();
    send({ type: "slot", slot: 3 });
    expect(slots.calls).toEqual([["setActiveSlot", 5]]);
    expect(timers.pending()).toBe(0);
    expect(statuses).toHaveLength(1);
    expect(banks).toHaveLength(1);
  });
});
