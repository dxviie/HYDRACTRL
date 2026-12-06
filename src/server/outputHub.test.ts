import { describe, expect, test } from "bun:test";
import {
  type HubLink,
  MAX_AUDIO_INPUT_LENGTH,
  MAX_BANK_SLOTS,
  MAX_ERROR_LENGTH,
  MAX_PENDING_RUNS,
  MAX_RUN_ID_LENGTH,
  MAX_SKETCH_LENGTH,
  MAX_TEMPO_BPM,
  MAX_THUMBNAIL_LENGTH,
  NO_OUTPUT_MESSAGE,
  type OutgoingMessage,
  type RemoteOutgoingMessage,
  createOutputHub,
  parseIncomingMessage,
} from "./outputHub";

/** Registers a client and returns the messages it received, parsed. */
function join(hub: ReturnType<typeof createOutputHub>, id: string, role?: "controller" | "output") {
  const received: OutgoingMessage[] = [];
  hub.connect(id, (text) => received.push(JSON.parse(text)));
  if (role) hub.message(id, { type: "hello", role });
  return received;
}

/** Registers the desktop app's own output, which runs the interface's sketches itself. */
function joinPrimary(hub: ReturnType<typeof createOutputHub>, id: string) {
  const received: OutgoingMessage[] = [];
  hub.connect(id, (text) => received.push(JSON.parse(text)));
  hub.message(id, { type: "hello", role: "output", primary: true });
  return received;
}

const RUN = { type: "run", id: "run-1", setup: "", main: "osc(3).out()" } as const;

const SKETCH = { type: "sketch", setup: "a.setBins(6)", main: "osc(10).out()" } as const;

const NO_LINK_STATUS = { type: "link", available: false, enabled: false, peers: 0 } as const;

describe("parseIncomingMessage", () => {
  test("accepts JSON strings and pre-parsed objects", () => {
    expect(parseIncomingMessage(JSON.stringify(SKETCH))).toEqual(SKETCH);
    expect(parseIncomingMessage(SKETCH)).toEqual(SKETCH);
  });

  test("defaults a missing setup to an empty string", () => {
    expect(parseIncomingMessage({ type: "sketch", main: "osc().out()" })).toEqual({
      type: "sketch",
      setup: "",
      main: "osc().out()",
    });
  });

  test("rejects garbage, unknown types and malformed payloads", () => {
    expect(parseIncomingMessage("not json")).toBe(null);
    expect(parseIncomingMessage(42)).toBe(null);
    expect(parseIncomingMessage(null)).toBe(null);
    expect(parseIncomingMessage({ type: "reboot" })).toBe(null);
    expect(parseIncomingMessage({ type: "hello", role: "admin" })).toBe(null);
    expect(parseIncomingMessage({ type: "sketch", main: 12 })).toBe(null);
    expect(parseIncomingMessage({ type: "state" })).toBe(null);
    expect(parseIncomingMessage({ type: "state", nanoX: Number.NaN })).toBe(null);
    expect(parseIncomingMessage({ type: "state", nanoX: "0.5" })).toBe(null);
    expect(parseIncomingMessage({ type: "error", message: 1 })).toBe(null);
  });

  test("keeps only the numeric axes of a state message", () => {
    expect(parseIncomingMessage({ type: "state", nanoX: 0.25, nanoY: "x", extra: 1 })).toEqual({
      type: "state",
      nanoX: 0.25,
    });
  });

  test("rejects oversized sketches", () => {
    const main = "x".repeat(MAX_SKETCH_LENGTH + 1);
    expect(parseIncomingMessage({ type: "sketch", main })).toBe(null);
    expect(parseIncomingMessage({ type: "run", id: "r", main })).toBe(null);
  });

  test("keeps primary only for outputs", () => {
    expect(parseIncomingMessage({ type: "hello", role: "output", primary: true })).toEqual({
      type: "hello",
      role: "output",
      primary: true,
    });
    expect(parseIncomingMessage({ type: "hello", role: "output", primary: "yes" })).toEqual({
      type: "hello",
      role: "output",
    });
    expect(parseIncomingMessage({ type: "hello", role: "controller", primary: true })).toEqual({
      type: "hello",
      role: "controller",
    });
  });

  test("carries a sketch's run id when it is a sane string", () => {
    expect(parseIncomingMessage({ ...SKETCH, runId: "run-1" })).toEqual({
      ...SKETCH,
      runId: "run-1",
    });
    expect(parseIncomingMessage({ ...SKETCH, runId: 7 })).toEqual(SKETCH);
    expect(parseIncomingMessage({ ...SKETCH, runId: "x".repeat(MAX_RUN_ID_LENGTH + 1) })).toEqual(
      SKETCH,
    );
  });

  test("parses runs and results", () => {
    expect(parseIncomingMessage({ type: "run", id: "r1", main: "osc().out()" })).toEqual({
      type: "run",
      id: "r1",
      setup: "",
      main: "osc().out()",
    });
    expect(parseIncomingMessage({ type: "run", main: "osc().out()" })).toBe(null);
    expect(parseIncomingMessage({ type: "run", id: "", main: "osc().out()" })).toBe(null);
    expect(parseIncomingMessage({ type: "result", id: "r1", success: true })).toEqual({
      type: "result",
      id: "r1",
      success: true,
    });
    expect(
      parseIncomingMessage({ type: "result", id: "r1", success: false, message: "x".repeat(5000) }),
    ).toEqual({ type: "result", id: "r1", success: false, message: "x".repeat(MAX_ERROR_LENGTH) });
    expect(parseIncomingMessage({ type: "result", id: "r1", success: "yes" })).toBe(null);
    expect(parseIncomingMessage({ type: "result", success: true })).toBe(null);
  });

  test("parses the code overlay's settings", () => {
    expect(
      parseIncomingMessage({ type: "overlay", visible: true, blendMode: "difference", opacity: 2 }),
    ).toEqual({ type: "overlay", visible: true, blendMode: "difference", opacity: 1 });
    expect(
      parseIncomingMessage({ type: "overlay", visible: false, blendMode: "url(x)", opacity: "1" }),
    ).toEqual({ type: "overlay", visible: false });
    expect(parseIncomingMessage({ type: "overlay", visible: "yes" })).toBe(null);
    expect(parseIncomingMessage({ type: "overlay" })).toBe(null);
    expect(parseIncomingMessage({ type: "overlay", visible: true, slots: false })).toEqual({
      type: "overlay",
      visible: true,
      slots: false,
    });
  });

  test("parses the audio input, the system default as two empty strings", () => {
    const input = { type: "audio", deviceId: "9f2c", label: "USB Interface" };
    expect(parseIncomingMessage({ ...input, extra: true })).toEqual(input);
    expect(parseIncomingMessage({ type: "audio" })).toEqual({
      type: "audio",
      deviceId: "",
      label: "",
    });
    expect(parseIncomingMessage({ type: "audio", deviceId: 3 })).toBe(null);
    expect(parseIncomingMessage({ type: "audio", label: ["USB"] })).toBe(null);
    const long = "x".repeat(MAX_AUDIO_INPUT_LENGTH + 1);
    expect(parseIncomingMessage({ type: "audio", deviceId: long })).toBe(null);
    expect(parseIncomingMessage({ type: "audio", label: long })).toBe(null);
  });

  test("parses the tempo", () => {
    const tempo = { type: "tempo", locked: true, bpm: 128.5, anchor: 1_700_000_000_000.25 };
    expect(parseIncomingMessage({ ...tempo, extra: true })).toEqual(tempo);
    expect(parseIncomingMessage({ ...tempo, locked: false })).toEqual({ ...tempo, locked: false });
    expect(parseIncomingMessage({ ...tempo, locked: "yes" })).toBe(null);
    expect(parseIncomingMessage({ ...tempo, bpm: 0 })).toBe(null);
    expect(parseIncomingMessage({ ...tempo, bpm: MAX_TEMPO_BPM + 1 })).toBe(null);
    expect(parseIncomingMessage({ ...tempo, bpm: "120" })).toBe(null);
    expect(parseIncomingMessage({ ...tempo, anchor: Number.NaN })).toBe(null);
    expect(parseIncomingMessage({ type: "tempo", locked: true, bpm: 120 })).toBe(null);
    expect(parseIncomingMessage({ ...tempo, initial: true })).toEqual({ ...tempo, initial: true });
    expect(parseIncomingMessage({ ...tempo, initial: "yes" })).toEqual(tempo);
    expect(parseIncomingMessage({ ...tempo, source: "link" })).toEqual(tempo);
  });

  test("parses Link on and off", () => {
    expect(parseIncomingMessage({ type: "link", enabled: true })).toEqual({
      type: "link",
      enabled: true,
    });
    expect(parseIncomingMessage({ type: "link", enabled: "on" })).toBe(null);
    expect(parseIncomingMessage({ type: "link" })).toBe(null);
  });

  test("parses what the code overlay shows of the editor", () => {
    expect(
      parseIncomingMessage({
        type: "editor",
        tab: "setup",
        code: "osc()",
        anchor: 99,
        head: "2",
        dirty: true,
        changed: [0, -1, 2.5, "3", 4],
        removed: "nope",
      }),
    ).toEqual({
      type: "editor",
      tab: "setup",
      code: "osc()",
      anchor: 5,
      head: -1,
      dirty: true,
      changed: [0, 4],
      removed: [],
    });
    expect(parseIncomingMessage({ type: "editor", code: 1 })).toBe(null);
    expect(parseIncomingMessage({ type: "editor", code: "x".repeat(MAX_SKETCH_LENGTH + 1) })).toBe(
      null,
    );
  });

  test("parses the scenes and slots, and the flash", () => {
    expect(
      parseIncomingMessage({ type: "slots", scene: 1, slot: 3, scenes: [true, 1], slots: [] }),
    ).toEqual({ type: "slots", scene: 1, slot: 3, scenes: [true, false], slots: [] });
    expect(parseIncomingMessage({ type: "slots", scene: -1, slot: 0 })).toBe(null);
    expect(parseIncomingMessage({ type: "flash", extra: 1 })).toEqual({ type: "flash" });
  });
});

describe("createOutputHub", () => {
  test("fans a sketch out to outputs only", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    const otherController = join(hub, "c2", "controller");
    const output = join(hub, "o1", "output");

    expect(hub.message("c1", SKETCH)).toBe(true);

    expect(output).toContainEqual(SKETCH);
    expect(controller.filter((m) => m.type === "sketch")).toHaveLength(0);
    expect(otherController.filter((m) => m.type === "sketch")).toHaveLength(0);
  });

  test("ignores sketches and state from clients that are not controllers", () => {
    const hub = createOutputHub();
    join(hub, "anon");
    join(hub, "o1", "output");
    const output = join(hub, "o2", "output");

    expect(hub.message("anon", SKETCH)).toBe(false);
    expect(hub.message("o1", SKETCH)).toBe(false);
    expect(hub.message("o1", { type: "state", nanoX: 0.1 })).toBe(false);
    expect(output.filter((m) => m.type === "sketch")).toHaveLength(0);
    expect(hub.getLastSketch()).toBe(null);
  });

  test("replays the last sketch and merged state to an output that connects late", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    hub.message("c1", SKETCH);
    hub.message("c1", { type: "state", nanoX: 0.2 });
    hub.message("c1", { type: "state", nanoY: 0.9 });

    const late = join(hub, "o-late", "output");

    expect(late[0]).toEqual(SKETCH);
    expect(late[1]).toEqual({ type: "state", nanoX: 0.2, nanoY: 0.9 });
  });

  test("fans the code overlay out to outputs and replays it to a late one", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    const overlay = { type: "overlay", visible: true, blendMode: "screen", opacity: 0.5 } as const;

    expect(hub.message("c1", overlay)).toBe(true);
    expect(output.at(-1)).toEqual(overlay);
    expect(hub.message("o1", { type: "overlay", visible: false })).toBe(false);

    hub.message("c1", SKETCH);
    const late = join(hub, "o-late", "output");
    expect(late).toEqual([SKETCH, overlay]);
    expect(hub.getLastOverlay()).toEqual(overlay);
  });

  test("fans the audio input out to outputs and replays it to a late one", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    const input = { type: "audio", deviceId: "9f2c", label: "USB Interface" } as const;

    expect(hub.message("c1", input)).toBe(true);
    expect(output.at(-1)).toEqual(input);
    expect(hub.message("o1", input)).toBe(false);

    // Back to the system default: a late output hears that, not the old input
    const standard = { type: "audio", deviceId: "", label: "" } as const;
    hub.message("c1", standard);
    expect(join(hub, "o-late", "output")).toEqual([standard]);
    expect(hub.getLastAudio()).toEqual(standard);
  });

  test("fans the tempo out to outputs and replays the latest to a late one", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    const locked = { type: "tempo", locked: true, bpm: 124, anchor: 1000 } as const;

    expect(hub.message("c1", locked)).toBe(true);
    expect(output.at(-1)).toEqual(locked);
    expect(hub.message("o1", locked)).toBe(false);

    // Released: a late output hears that, so it doesn't lock to the old tempo
    const released = { ...locked, locked: false };
    hub.message("c1", released);
    expect(join(hub, "o-late", "output")).toEqual([released]);
    expect(hub.getLastTempo()).toEqual(released);
  });

  test("fans the editor, the slots and the flash out, and replays all but the flash", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    const editor = {
      type: "editor",
      tab: "main",
      code: "osc(7).out()",
      anchor: 6,
      head: 6,
      dirty: true,
      changed: [0],
      removed: [],
    } as const;
    const slots = {
      type: "slots",
      scene: 0,
      slot: 2,
      scenes: [true, false, false, false],
      slots: [true, true, true],
    } as const;

    expect(hub.message("c1", editor)).toBe(true);
    expect(hub.message("c1", slots)).toBe(true);
    expect(hub.message("c1", { type: "flash" })).toBe(true);
    expect(output.slice(-3)).toEqual([editor, slots, { type: "flash" }]);
    expect(hub.message("o1", { type: "flash" })).toBe(false);

    const late = join(hub, "o-late", "output");
    expect(late).toEqual([editor, slots]);
  });

  test("tells controllers how many outputs are connected", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    expect(controller).toEqual([{ type: "outputs", count: 0, primaries: 0 }, NO_LINK_STATUS]);

    join(hub, "o1", "output");
    join(hub, "o2", "output");
    expect(controller.at(-1)).toEqual({ type: "outputs", count: 2, primaries: 0 });

    hub.disconnect("o1");
    expect(controller.at(-1)).toEqual({ type: "outputs", count: 1, primaries: 0 });
    expect(hub.outputCount()).toBe(1);

    // A controller that joins later learns the current count straight away
    const lateController = join(hub, "c2", "controller");
    expect(lateController).toEqual([{ type: "outputs", count: 1, primaries: 0 }, NO_LINK_STATUS]);
  });

  test("relays output errors to controllers with the output id", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    join(hub, "o1", "output");

    expect(hub.message("o1", { type: "error", message: "osc is not defined" })).toBe(true);
    expect(controller.at(-1)).toEqual({
      type: "output-error",
      message: "osc is not defined",
      outputId: "o1",
    });
    // Controllers cannot spoof output errors
    expect(hub.message("c1", { type: "error", message: "nope" })).toBe(false);
  });

  test("a failing send does not break delivery to other clients", () => {
    const log: string[] = [];
    const hub = createOutputHub({ log: (m) => log.push(m) });
    join(hub, "c1", "controller");
    hub.connect("broken", () => {
      throw new Error("socket closed");
    });
    hub.message("broken", { type: "hello", role: "output" });
    const healthy = join(hub, "o2", "output");

    expect(hub.message("c1", SKETCH)).toBe(true);
    expect(healthy).toContainEqual(SKETCH);
    expect(log.some((line) => line.includes("broken"))).toBe(true);
  });

  test("messages from unknown or disconnected clients are ignored", () => {
    const hub = createOutputHub();
    expect(hub.message("ghost", SKETCH)).toBe(false);
    join(hub, "c1", "controller");
    hub.disconnect("c1");
    expect(hub.message("c1", SKETCH)).toBe(false);
    expect(hub.controllerCount()).toBe(0);
  });
});

describe("primary outputs", () => {
  test("count once they have a sketch to show", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    const primary = joinPrimary(hub, "p1");
    expect(hub.primaryCount()).toBe(1);
    expect(controller.at(-1)).toEqual({ type: "outputs", count: 1, primaries: 0 });

    hub.message("c1", SKETCH);
    expect(primary).toContainEqual(SKETCH);
    expect(controller.at(-1)).toEqual({ type: "outputs", count: 1, primaries: 1 });
  });

  test("get the last sketch on connect and count straight away", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    hub.message("c1", { ...SKETCH, runId: "run-0" });
    const primary = joinPrimary(hub, "p1");
    expect(primary[0]).toEqual({ ...SKETCH, runId: "run-0" });
    expect(controller.at(-1)).toEqual({ type: "outputs", count: 1, primaries: 1 });
  });

  test("a run goes to the primary outputs only, its result to the controller that asked", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    const otherController = join(hub, "c2", "controller");
    const output = join(hub, "o1", "output");
    const primary = joinPrimary(hub, "p1");

    expect(hub.message("c1", RUN)).toBe(true);
    expect(primary).toContainEqual(RUN);
    expect(output.filter((m) => m.type === "run")).toHaveLength(0);
    expect(hub.getLastSketch()).toBe(null);
    expect(hub.pendingRunCount()).toBe(1);

    expect(hub.message("p1", { type: "result", id: "run-1", success: true })).toBe(true);
    // The primary output now has a sketch to show
    expect(controller.slice(-2)).toEqual([
      { type: "outputs", count: 2, primaries: 1 },
      { type: "result", id: "run-1", success: true },
    ]);
    expect(otherController.filter((m) => m.type === "result")).toHaveLength(0);
    expect(hub.pendingRunCount()).toBe(0);

    // Answered once: a second result for the same run is dropped
    expect(hub.message("p1", { type: "result", id: "run-1", success: true })).toBe(false);
  });

  test("the sketch that follows a run reaches every output with the run id", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    const primary = joinPrimary(hub, "p1");
    hub.message("c1", { ...SKETCH, runId: "run-1" });
    expect(output).toContainEqual({ ...SKETCH, runId: "run-1" });
    expect(primary).toContainEqual({ ...SKETCH, runId: "run-1" });
    expect(hub.getLastSketch()).toEqual({ ...SKETCH, runId: "run-1" });
  });

  test("a failed run is relayed with its message", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    joinPrimary(hub, "p1");
    hub.message("c1", RUN);
    hub.message("p1", { type: "result", id: "run-1", success: false, message: "osc is not here" });
    expect(controller.at(-1)).toEqual({
      type: "result",
      id: "run-1",
      success: false,
      message: "osc is not here",
    });
    expect(controller.filter((m) => m.type === "outputs").at(-1)).toEqual({
      type: "outputs",
      count: 1,
      primaries: 0,
    });
  });

  test("a run without a primary output is answered at once", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    expect(hub.message("c1", RUN)).toBe(true);
    expect(controller.at(-1)).toEqual({
      type: "result",
      id: "run-1",
      success: false,
      message: NO_OUTPUT_MESSAGE,
      reason: "no-output",
    });
    expect(output.filter((m) => m.type === "run")).toHaveLength(0);
    expect(hub.pendingRunCount()).toBe(0);
  });

  test("waiting runs are answered when the last primary output goes away", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    joinPrimary(hub, "p1");
    joinPrimary(hub, "p2");
    hub.message("c1", RUN);
    hub.disconnect("p1");
    expect(controller.filter((m) => m.type === "result")).toHaveLength(0);
    hub.disconnect("p2");
    expect(controller).toContainEqual({
      type: "result",
      id: "run-1",
      success: false,
      message: NO_OUTPUT_MESSAGE,
      reason: "no-output",
    });
    expect(hub.pendingRunCount()).toBe(0);
  });

  test("forgets the runs of a controller that leaves", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    joinPrimary(hub, "p1");
    hub.message("c1", RUN);
    hub.disconnect("c1");
    expect(hub.pendingRunCount()).toBe(0);
    expect(hub.message("p1", { type: "result", id: "run-1", success: true })).toBe(false);
  });

  test("keeps the waiting runs bounded", () => {
    const hub = createOutputHub();
    join(hub, "c1", "controller");
    joinPrimary(hub, "p1");
    for (let i = 0; i < MAX_PENDING_RUNS + 5; i++) hub.message("c1", { ...RUN, id: `r${i}` });
    expect(hub.pendingRunCount()).toBe(MAX_PENDING_RUNS);
    // The oldest were forgotten
    expect(hub.message("p1", { type: "result", id: "r0", success: true })).toBe(false);
  });

  test("only controllers run and only primary outputs answer", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    join(hub, "o1", "output");
    const primary = joinPrimary(hub, "p1");
    expect(hub.message("o1", RUN)).toBe(false);
    expect(hub.message("p1", RUN)).toBe(false);
    expect(primary.filter((m) => m.type === "run")).toHaveLength(0);

    hub.message("c1", RUN);
    expect(hub.message("o1", { type: "result", id: "run-1", success: true })).toBe(false);
    expect(hub.message("c1", { type: "result", id: "run-1", success: true })).toBe(false);
    expect(controller.filter((m) => m.type === "result")).toHaveLength(0);
  });
});

/** A Link session that only records what the hub asks of it. */
function fakeLink(available = true) {
  const calls: unknown[][] = [];
  let enabled = false;
  let tempo: { bpm: number; anchor: number } | null = null;
  const link: HubLink = {
    status: () => ({ available, enabled, peers: enabled ? 2 : 0 }),
    isEnabled: () => enabled,
    tempo: () => (enabled ? tempo : null),
    setEnabled(next, from) {
      calls.push(["setEnabled", next, from]);
      enabled = next;
    },
    commit(request) {
      calls.push(["commit", request]);
      // Peers keep the phase: Link answers with its own anchor
      tempo = { bpm: request.bpm, anchor: 5000 };
      return true;
    },
  };
  const setTempo = (next: { bpm: number; anchor: number }) => {
    tempo = next;
  };
  return { link, calls, setTempo };
}

describe("createOutputHub with Ableton Link", () => {
  const LOCKED = { type: "tempo", locked: true, bpm: 124, anchor: 1000 } as const;

  test("tells controllers whether Link is there, on hello and on every change", () => {
    const { link } = fakeLink();
    const hub = createOutputHub({ link });
    const controller = join(hub, "c1", "controller");
    expect(controller.at(-1)).toEqual({ type: "link", available: true, enabled: false, peers: 0 });

    hub.message("c1", { type: "link", enabled: true });
    hub.linkStatus();
    expect(controller.at(-1)).toEqual({ type: "link", available: true, enabled: true, peers: 2 });
    // Outputs don't hear about Link itself
    const output = join(hub, "o1", "output");
    hub.linkStatus();
    expect(output.filter((m) => m.type === "link")).toHaveLength(0);
  });

  test("starts Link from the controllers' tempo, and only for controllers", () => {
    const { link, calls } = fakeLink();
    const hub = createOutputHub({ link });
    join(hub, "c1", "controller");
    join(hub, "o1", "output");
    hub.message("c1", LOCKED);
    expect(hub.message("o1", { type: "link", enabled: true })).toBe(false);
    expect(hub.message("c1", { type: "link", enabled: true })).toBe(true);
    expect(calls).toEqual([["setEnabled", true, { locked: true, bpm: 124, anchor: 1000 }]]);
  });

  test("answers a controller that asks for Link where there is none", () => {
    const { link, calls } = fakeLink(false);
    const hub = createOutputHub({ link });
    const controller = join(hub, "c1", "controller");
    controller.length = 0;
    hub.message("c1", { type: "link", enabled: true });
    expect(calls).toEqual([]);
    expect(controller).toEqual([{ type: "link", available: false, enabled: false, peers: 0 }]);
  });

  test("sends Link's tempo to every client and replays it to late ones", () => {
    const { link } = fakeLink();
    const hub = createOutputHub({ link });
    const controller = join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    hub.message("c1", { type: "link", enabled: true });
    hub.linkTempo({ bpm: 132.9999468, anchor: 2000.5 });
    const fromLink = {
      type: "tempo",
      locked: true,
      bpm: 132.9999468,
      anchor: 2000.5,
      source: "link",
    } as const;
    expect(output.at(-1)).toEqual(fromLink);
    expect(controller.at(-1)).toEqual(fromLink);
    expect(join(hub, "o2", "output")).toEqual([fromLink]);
    expect(join(hub, "c2", "controller").at(-1)).toEqual(fromLink);
  });

  test("sends a locked tempo to Link, and Link's answer to everyone", () => {
    const { link, calls } = fakeLink();
    const hub = createOutputHub({ link });
    const controller = join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    hub.message("c1", { type: "link", enabled: true });
    calls.length = 0;

    hub.message("c1", LOCKED);
    expect(calls).toEqual([["commit", { locked: true, bpm: 124, anchor: 1000 }]]);
    const answer = { type: "tempo", locked: true, bpm: 124, anchor: 5000, source: "link" };
    expect(output.at(-1)).toEqual(answer);
    expect(controller.at(-1)).toEqual(answer);
  });

  test("lets Link's tempo win over the one a controller sends as it connects", () => {
    const { link, calls, setTempo } = fakeLink();
    const hub = createOutputHub({ link });
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    hub.message("c1", { type: "link", enabled: true });
    setTempo({ bpm: 90, anchor: 7 });
    hub.linkTempo({ bpm: 90, anchor: 7 });
    calls.length = 0;
    const before = output.length;

    expect(hub.message("c1", { ...LOCKED, initial: true })).toBe(true);
    expect(calls).toEqual([]);
    expect(output.length).toBe(before);
    expect(hub.getLastTempo()?.bpm).toBe(90);
  });

  test("turns Link off when a controller releases the tempo", () => {
    const { link, calls } = fakeLink();
    const hub = createOutputHub({ link });
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    hub.message("c1", { type: "link", enabled: true });
    calls.length = 0;

    const released = { ...LOCKED, locked: false };
    hub.message("c1", released);
    expect(calls).toEqual([["setEnabled", false, null]]);
    expect(output.at(-1)).toEqual(released);
  });

  test("passes the tempo straight on while Link is off", () => {
    const { link, calls } = fakeLink();
    const hub = createOutputHub({ link });
    join(hub, "c1", "controller");
    const output = join(hub, "o1", "output");
    hub.message("c1", { ...LOCKED, initial: true });
    expect(calls).toEqual([]);
    expect(output.at(-1)).toEqual(LOCKED);
  });
});

/** Registers a remote, as the remote-control port does, and returns what it received. */
function joinRemote(hub: ReturnType<typeof createOutputHub>, id: string) {
  const received: RemoteOutgoingMessage[] = [];
  hub.connectRemote(id, (text) => received.push(JSON.parse(text)));
  return received;
}

/** Registers a controller that carries out the remotes' commands. */
function joinExecutor(
  hub: ReturnType<typeof createOutputHub>,
  id: string,
  shows: { scene: number; slot: number; blank: boolean } = SHOWS,
) {
  const received = join(hub, id, "controller");
  hub.message(id, { type: "remote-status", ...shows });
  return received;
}

const SHOWS = { scene: 0, slot: 4, blank: false } as const;
const NOT_READY: RemoteOutgoingMessage = {
  type: "status",
  ready: false,
  scene: null,
  slot: null,
  blank: false,
};
const READY: RemoteOutgoingMessage = { type: "status", ready: true, ...SHOWS };
const EMPTY_BANK: RemoteOutgoingMessage = { type: "bank", slots: [] };
const THUMBNAIL = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
const BANK = [
  { scene: 0, slot: 4, thumbnail: THUMBNAIL },
  { scene: 1, slot: 0, thumbnail: null },
];

describe("parseIncomingMessage for remote control", () => {
  test("parses what a controller shows", () => {
    const status = { type: "remote-status", scene: 3, slot: 15, blank: true } as const;
    expect(parseIncomingMessage({ ...status, ready: true, code: "osc()" })).toEqual(status);
    expect(parseIncomingMessage(JSON.stringify(status))).toEqual(status);
    expect(parseIncomingMessage({ ...status, scene: 4 })).toBe(null);
    expect(parseIncomingMessage({ ...status, scene: -1 })).toBe(null);
    expect(parseIncomingMessage({ ...status, slot: 16 })).toBe(null);
    expect(parseIncomingMessage({ ...status, slot: 1.5 })).toBe(null);
    expect(parseIncomingMessage({ ...status, slot: "1" })).toBe(null);
    expect(parseIncomingMessage({ ...status, blank: "no" })).toBe(null);
    expect(parseIncomingMessage({ type: "remote-status", scene: 0, slot: 0 })).toBe(null);
  });

  test("parses the bank: each slot once, by scene and then slot", () => {
    expect(
      parseIncomingMessage({
        type: "remote-bank",
        slots: [
          { scene: 1, slot: 0, thumbnail: null, code: "osc().out()" },
          { scene: 0, slot: 15, thumbnail: THUMBNAIL },
          { scene: 0, slot: 4, thumbnail: THUMBNAIL },
          // Again: the first one stays
          { scene: 0, slot: 4, thumbnail: null },
          { scene: 3, slot: 2 },
        ],
      }),
    ).toEqual({
      type: "remote-bank",
      slots: [
        { scene: 0, slot: 4, thumbnail: THUMBNAIL },
        { scene: 0, slot: 15, thumbnail: THUMBNAIL },
        { scene: 1, slot: 0, thumbnail: null },
        { scene: 3, slot: 2, thumbnail: null },
      ],
    });
    expect(parseIncomingMessage({ type: "remote-bank", slots: [] })).toEqual({
      type: "remote-bank",
      slots: [],
    });
    expect(parseIncomingMessage({ type: "remote-bank" })).toBe(null);
    expect(parseIncomingMessage({ type: "remote-bank", slots: "all" })).toBe(null);
    expect(parseIncomingMessage({ type: "remote-bank", slots: { scene: 0, slot: 0 } })).toBe(null);
  });

  test("leaves out of the bank what isn't a slot", () => {
    expect(
      parseIncomingMessage({
        type: "remote-bank",
        slots: [
          null,
          "0/4",
          [0, 4],
          { scene: 4, slot: 0 },
          { scene: 0, slot: 16 },
          { scene: 0.5, slot: 1 },
          { slot: 1 },
          { scene: 2, slot: 3, thumbnail: null },
        ],
      }),
    ).toEqual({ type: "remote-bank", slots: [{ scene: 2, slot: 3, thumbnail: null }] });
  });

  test("keeps a thumbnail only when it is an image's data URL of a sane size", () => {
    const thumbnailOf = (thumbnail: unknown) => {
      const parsed = parseIncomingMessage({
        type: "remote-bank",
        slots: [{ scene: 0, slot: 0, thumbnail }],
      });
      return parsed?.type === "remote-bank" ? parsed.slots[0].thumbnail : undefined;
    };
    const longest = `data:image/png;base64,${"A".repeat(MAX_THUMBNAIL_LENGTH - 22)}`;
    expect(longest.length).toBe(MAX_THUMBNAIL_LENGTH);
    expect(thumbnailOf(THUMBNAIL)).toBe(THUMBNAIL);
    expect(thumbnailOf(longest)).toBe(longest);
    expect(thumbnailOf(`${longest}A`)).toBe(null);
    expect(thumbnailOf("https://example.com/slot.jpg")).toBe(null);
    expect(thumbnailOf("javascript:alert(1)")).toBe(null);
    expect(thumbnailOf("data:text/html,<script>alert(1)</script>")).toBe(null);
    expect(thumbnailOf(" data:image/png;base64,AAAA")).toBe(null);
    expect(thumbnailOf(42)).toBe(null);
    expect(thumbnailOf(undefined)).toBe(null);
  });

  test("takes no more slots than the interface has", () => {
    expect(MAX_BANK_SLOTS).toBe(64);
    const every = Array.from({ length: 200 }, (_, index) => ({
      scene: Math.floor(index / 16) % 4,
      slot: index % 16,
      thumbnail: null,
    }));
    const parsed = parseIncomingMessage({ type: "remote-bank", slots: every });
    expect(parsed?.type === "remote-bank" && parsed.slots).toHaveLength(64);
    // Only the first 64 entries are looked at
    const late = [
      ...Array.from({ length: 64 }, () => ({ scene: 0, slot: 0 })),
      { scene: 1, slot: 1 },
    ];
    expect(parseIncomingMessage({ type: "remote-bank", slots: late })).toEqual({
      type: "remote-bank",
      slots: [{ scene: 0, slot: 0, thumbnail: null }],
    });
  });

  test("never takes a command for a controller from a client", () => {
    expect(parseIncomingMessage({ type: "remote", command: { type: "blank" } })).toBe(null);
    expect(parseIncomingMessage({ type: "status", ready: true, scene: 0, slot: 0 })).toBe(null);
    expect(parseIncomingMessage({ type: "bank", slots: [] })).toBe(null);
    expect(parseIncomingMessage({ type: "hello", role: "remote" })).toBe(null);
  });
});

describe("createOutputHub with remotes", () => {
  test("tells a remote it isn't ready while no controller takes commands", () => {
    const hub = createOutputHub();
    expect(joinRemote(hub, "r1")).toEqual([NOT_READY, EMPTY_BANK]);
    expect(hub.remoteCount()).toBe(1);

    // A controller that hasn't said what it shows doesn't take commands
    join(hub, "c1", "controller");
    expect(joinRemote(hub, "r2")).toEqual([NOT_READY, EMPTY_BANK]);
    expect(hub.remoteCommand({ type: "blank" })).toBe(false);
    expect(hub.remoteMessage("r1", { type: "blank" })).toBe(false);
  });

  test("tells a remote the status, the bank and the tempo as it connects, in that order", () => {
    const hub = createOutputHub();
    joinExecutor(hub, "c1");
    hub.message("c1", { type: "remote-bank", slots: BANK });
    hub.message("c1", { type: "tempo", locked: true, bpm: 128, anchor: 1000.5, initial: true });

    expect(joinRemote(hub, "r1")).toEqual([
      READY,
      { type: "bank", slots: BANK },
      { type: "tempo", bpm: 128, locked: true, anchor: 1000.5 },
    ]);
  });

  test("sends a remote's command to the controller, and to nobody else", () => {
    const hub = createOutputHub();
    const controller = joinExecutor(hub, "c1");
    const output = join(hub, "o1", "output");
    const primary = joinPrimary(hub, "p1");
    const remote = joinRemote(hub, "r1");
    const other = joinRemote(hub, "r2");
    const before = [output.length, primary.length, remote.length, other.length];

    expect(hub.remoteMessage("r1", '{"type":"slot","scene":1,"slot":5}')).toBe(true);
    expect(controller.at(-1)).toEqual({
      type: "remote",
      command: { type: "slot", scene: 1, slot: 5 },
    });
    expect(hub.remoteMessage("r1", { type: "xy", x: 2, y: 0.5 })).toBe(true);
    expect(controller.at(-1)).toEqual({ type: "remote", command: { type: "xy", x: 1, y: 0.5 } });
    expect([output.length, primary.length, remote.length, other.length]).toEqual(before);
  });

  test("takes an OSC command, which comes from no client", () => {
    const hub = createOutputHub();
    const controller = joinExecutor(hub, "c1");
    expect(hub.remoteCommand({ type: "tempo", bpm: 128 })).toBe(true);
    expect(controller.at(-1)).toEqual({ type: "remote", command: { type: "tempo", bpm: 128 } });
  });

  test("drops commands while no controller takes them", () => {
    const hub = createOutputHub();
    joinRemote(hub, "r1");
    const quiet = join(hub, "c1", "controller");
    const count = quiet.length;
    expect(hub.remoteMessage("r1", { type: "blank" })).toBe(false);
    expect(hub.remoteCommand({ type: "blank" })).toBe(false);
    expect(quiet).toHaveLength(count);

    // Not kept for later either
    hub.message("c1", { type: "remote-status", ...SHOWS });
    expect(quiet.filter((m) => m.type === "remote")).toHaveLength(0);
  });

  test("drops what isn't a command, and never passes code on", () => {
    const hub = createOutputHub();
    const controller = joinExecutor(hub, "c1");
    const output = join(hub, "o1", "output");
    const primary = joinPrimary(hub, "p1");
    joinRemote(hub, "r1");
    const before = [controller.length, output.length, primary.length];

    expect(hub.remoteMessage("r1", SKETCH)).toBe(false);
    expect(hub.remoteMessage("r1", { type: "state", nanoX: 0.5 })).toBe(false);
    expect(hub.remoteMessage("r1", { type: "editor", code: "osc()" })).toBe(false);
    expect(hub.remoteMessage("r1", { type: "remote-status", ...SHOWS })).toBe(false);
    expect(hub.remoteMessage("r1", { type: "slot", slot: 16 })).toBe(false);
    expect(hub.remoteMessage("r1", "not json")).toBe(false);
    expect(hub.remoteMessage("r1", new Uint8Array([1, 2, 3]))).toBe(false);
    expect([controller.length, output.length, primary.length]).toEqual(before);
    expect(hub.getLastSketch()).toBe(null);
    expect(hub.getLastState()).toBe(null);

    // "run" runs the editor's code again; the code a remote adds goes nowhere
    expect(hub.remoteMessage("r1", RUN)).toBe(true);
    expect(controller.at(-1)).toEqual({ type: "remote", command: { type: "run" } });
    expect(primary.filter((m) => m.type === "run")).toHaveLength(0);
    expect(output.length).toBe(before[1]);
    expect(hub.pendingRunCount()).toBe(0);
  });

  test("a remote stays a remote: it can't say hello or speak as a controller", () => {
    const hub = createOutputHub();
    const output = join(hub, "o1", "output");
    const remote = joinRemote(hub, "r1");
    const count = output.length;

    expect(hub.message("r1", { type: "hello", role: "controller" })).toBe(false);
    expect(hub.message("r1", { type: "hello", role: "output", primary: true })).toBe(false);
    expect(hub.message("r1", SKETCH)).toBe(false);
    expect(hub.message("r1", { type: "remote-status", ...SHOWS })).toBe(false);
    expect(hub.remoteMessage("r1", { type: "hello", role: "controller" })).toBe(false);
    expect(hub.controllerCount()).toBe(0);
    expect(hub.outputCount()).toBe(1);
    expect(hub.primaryCount()).toBe(0);
    expect(output).toHaveLength(count);
    expect(remote).toEqual([NOT_READY, EMPTY_BANK]);
  });

  test("only remotes send commands", () => {
    const hub = createOutputHub();
    const controller = joinExecutor(hub, "c1");
    join(hub, "c2", "controller");
    join(hub, "o1", "output");
    join(hub, "anon");
    const count = controller.length;

    for (const id of ["c1", "c2", "o1", "anon", "ghost"]) {
      expect(hub.remoteMessage(id, { type: "blank" })).toBe(false);
      // Nor by wrapping one up the way the hub does
      expect(hub.message(id, { type: "remote", command: { type: "blank" } })).toBe(false);
    }
    expect(controller).toHaveLength(count);
  });

  test("only controllers say what they show", () => {
    const hub = createOutputHub();
    join(hub, "o1", "output");
    join(hub, "anon");
    const remote = joinRemote(hub, "r1");
    for (const id of ["o1", "anon", "ghost"]) {
      expect(hub.message(id, { type: "remote-status", ...SHOWS })).toBe(false);
      expect(hub.message(id, { type: "remote-bank", slots: BANK })).toBe(false);
    }
    expect(remote).toEqual([NOT_READY, EMPTY_BANK]);
  });

  test("never sends a remote anything but the status, the bank and the tempo", () => {
    const { link } = fakeLink();
    const hub = createOutputHub({ link });
    const remote = joinRemote(hub, "r1");
    joinExecutor(hub, "c1");
    join(hub, "o1", "output");
    joinPrimary(hub, "p1");

    hub.message("c1", SKETCH);
    hub.message("c1", RUN);
    hub.message("p1", { type: "result", id: "run-1", success: true });
    hub.message("c1", { type: "state", nanoX: 0.2, nanoY: 0.9 });
    hub.message("c1", { type: "overlay", visible: true });
    hub.message("c1", { type: "editor", tab: "main", code: "osc(7).out()" });
    hub.message("c1", { type: "slots", scene: 0, slot: 2, scenes: [true], slots: [true] });
    hub.message("c1", { type: "flash" });
    hub.message("c1", { type: "audio", deviceId: "9f2c", label: "USB Interface" });
    hub.message("o1", { type: "error", message: "osc is not defined" });
    hub.message("c1", { type: "link", enabled: true });
    hub.linkStatus();
    hub.disconnect("p1");
    hub.remoteMessage("r1", { type: "blank" });

    expect(remote).toEqual([NOT_READY, EMPTY_BANK, READY]);
    hub.message("c1", { type: "link", enabled: false });
    hub.message("c1", { type: "tempo", locked: false, bpm: 97, anchor: 3 });
    expect(remote.slice(3)).toEqual([{ type: "tempo", bpm: 97, locked: false, anchor: 3 }]);
  });

  test("tells remotes what the controller shows, each time it changes and only then", () => {
    const hub = createOutputHub();
    const remote = joinRemote(hub, "r1");
    const other = joinRemote(hub, "r2");
    join(hub, "c1", "controller");
    expect(remote).toHaveLength(2);

    expect(hub.message("c1", { type: "remote-status", ...SHOWS })).toBe(true);
    expect(remote.slice(2)).toEqual([READY]);

    // The same again: nothing to tell
    hub.message("c1", { type: "remote-status", ...SHOWS });
    expect(remote).toHaveLength(3);

    hub.message("c1", { type: "remote-status", scene: 2, slot: 0, blank: false });
    hub.message("c1", { type: "remote-status", scene: 2, slot: 0, blank: true });
    expect(remote.slice(3)).toEqual([
      { type: "status", ready: true, scene: 2, slot: 0, blank: false },
      { type: "status", ready: true, scene: 2, slot: 0, blank: true },
    ]);
    expect(other).toEqual(remote);
  });

  test("tells remotes the bank, each time it changes and only then", () => {
    const hub = createOutputHub();
    const remote = joinRemote(hub, "r1");
    joinExecutor(hub, "c1");
    remote.length = 0;

    expect(hub.message("c1", { type: "remote-bank", slots: BANK })).toBe(true);
    expect(remote).toEqual([{ type: "bank", slots: BANK }]);

    // The same slots, in another order and with one twice: the same bank
    hub.message("c1", { type: "remote-bank", slots: [BANK[1], BANK[0], BANK[0]] });
    expect(remote).toHaveLength(1);

    const changed = [{ ...BANK[0], thumbnail: null }, BANK[1]];
    hub.message("c1", { type: "remote-bank", slots: changed });
    hub.message("c1", { type: "remote-bank", slots: [] });
    expect(remote.slice(1)).toEqual([
      { type: "bank", slots: changed },
      { type: "bank", slots: [] },
    ]);
    // The status didn't change with it
    expect(remote.filter((m) => m.type === "status")).toHaveLength(0);
  });

  test("keeps a bank that comes before the status for when the status comes", () => {
    const hub = createOutputHub();
    const remote = joinRemote(hub, "r1");
    join(hub, "c1", "controller");
    expect(hub.message("c1", { type: "remote-bank", slots: BANK })).toBe(true);
    expect(remote).toEqual([NOT_READY, EMPTY_BANK]);

    hub.message("c1", { type: "remote-status", ...SHOWS });
    expect(remote.slice(2)).toEqual([READY, { type: "bank", slots: BANK }]);
  });

  test("sends commands to the controller that connected first, of those that take them", () => {
    const hub = createOutputHub();
    const first = join(hub, "c1", "controller");
    const second = join(hub, "c2", "controller");
    const third = join(hub, "c3", "controller");
    const remote = joinRemote(hub, "r1");
    const commandsOf = (received: OutgoingMessage[]) => received.filter((m) => m.type === "remote");

    hub.message("c3", { type: "remote-status", scene: 3, slot: 3, blank: false });
    hub.message("c2", { type: "remote-status", scene: 2, slot: 2, blank: false });
    hub.remoteMessage("r1", { type: "blank" });
    expect([first, second, third].map((r) => commandsOf(r).length)).toEqual([0, 1, 0]);

    // The one that connected before them says it takes commands too
    hub.message("c1", { type: "remote-status", scene: 1, slot: 1, blank: false });
    hub.remoteMessage("r1", { type: "run" });
    expect([first, second, third].map((r) => commandsOf(r).length)).toEqual([1, 1, 0]);

    expect(remote.filter((m) => m.type === "status").map((m) => m.scene)).toEqual([null, 3, 2, 1]);
  });

  test("moves on to the next controller when the one that took commands leaves", () => {
    const hub = createOutputHub();
    joinExecutor(hub, "c1");
    hub.message("c1", { type: "remote-bank", slots: BANK });
    const second = joinExecutor(hub, "c2", { scene: 1, slot: 7, blank: true });
    const otherBank = [{ scene: 1, slot: 7, thumbnail: null }];
    hub.message("c2", { type: "remote-bank", slots: otherBank });
    const remote = joinRemote(hub, "r1");
    expect(remote).toEqual([READY, { type: "bank", slots: BANK }]);

    hub.disconnect("c1");
    expect(remote.slice(2)).toEqual([
      { type: "status", ready: true, scene: 1, slot: 7, blank: true },
      { type: "bank", slots: otherBank },
    ]);
    expect(hub.remoteMessage("r1", { type: "tap" })).toBe(true);
    expect(second.at(-1)).toEqual({ type: "remote", command: { type: "tap" } });

    hub.disconnect("c2");
    expect(remote.slice(4)).toEqual([NOT_READY, EMPTY_BANK]);
    expect(hub.remoteMessage("r1", { type: "tap" })).toBe(false);
  });

  test("tells remotes nothing when a controller that didn't take commands comes or goes", () => {
    const hub = createOutputHub();
    joinExecutor(hub, "c1");
    const remote = joinRemote(hub, "r1");
    joinExecutor(hub, "c2", { scene: 3, slot: 3, blank: true });
    hub.message("c2", { type: "remote-bank", slots: BANK });
    join(hub, "c3", "controller");
    join(hub, "o1", "output");
    hub.disconnect("c2");
    hub.disconnect("c3");
    hub.disconnect("o1");
    expect(remote).toEqual([READY, EMPTY_BANK]);
  });

  test("forgets what a controller showed when it says hello again", () => {
    const hub = createOutputHub();
    joinExecutor(hub, "c1");
    hub.message("c1", { type: "remote-bank", slots: BANK });
    const remote = joinRemote(hub, "r1");
    remote.length = 0;

    hub.message("c1", { type: "hello", role: "output" });
    expect(remote).toEqual([NOT_READY, EMPTY_BANK]);
    expect(hub.remoteCommand({ type: "blank" })).toBe(false);

    hub.message("c1", { type: "hello", role: "controller" });
    expect(hub.remoteCommand({ type: "blank" })).toBe(false);
    hub.message("c1", { type: "remote-status", ...SHOWS });
    expect(remote.slice(2)).toEqual([READY]);
    expect(hub.remoteCommand({ type: "blank" })).toBe(true);
  });

  test("tells remotes the tempo, whichever controller it is from, when it changes", () => {
    const hub = createOutputHub();
    const remote = joinRemote(hub, "r1");
    join(hub, "c1", "controller");
    joinExecutor(hub, "c2");
    remote.length = 0;

    // Not from the controller that takes the commands: the tempo is the hub's
    hub.message("c1", { type: "tempo", locked: true, bpm: 124, anchor: 1000 });
    hub.message("c1", { type: "tempo", locked: true, bpm: 124, anchor: 1000 });
    hub.message("c2", { type: "tempo", locked: false, bpm: 124, anchor: 1000 });
    expect(remote).toEqual([
      { type: "tempo", bpm: 124, locked: true, anchor: 1000 },
      { type: "tempo", bpm: 124, locked: false, anchor: 1000 },
    ]);
    expect(joinRemote(hub, "r2").at(-1)).toEqual(remote[1]);
  });

  test("tells remotes Link's tempo while Link is on", () => {
    const { link, setTempo } = fakeLink();
    const hub = createOutputHub({ link });
    const remote = joinRemote(hub, "r1");
    join(hub, "c1", "controller");
    hub.message("c1", { type: "link", enabled: true });
    setTempo({ bpm: 132.9999468, anchor: 2000.5 });
    hub.linkTempo({ bpm: 132.9999468, anchor: 2000.5 });
    const fromLink = { type: "tempo", bpm: 132.9999468, locked: true, anchor: 2000.5 } as const;
    expect(remote.slice(2)).toEqual([fromLink]);

    // Link says the same again, and a controller connects with its own: no news
    hub.linkTempo({ bpm: 132.9999468, anchor: 2000.5 });
    hub.message("c1", { type: "tempo", locked: true, bpm: 90, anchor: 7, initial: true });
    expect(remote).toHaveLength(3);

    // A controller changes it: the remotes hear Link's answer
    hub.message("c1", { type: "tempo", locked: true, bpm: 75, anchor: 1 });
    expect(remote.slice(3)).toEqual([{ type: "tempo", bpm: 75, locked: true, anchor: 5000 }]);
    expect(joinRemote(hub, "r2")).toEqual([NOT_READY, EMPTY_BANK, remote[3]]);
  });

  test("forgets a remote that leaves", () => {
    const logs: string[] = [];
    const hub = createOutputHub({ log: (line) => logs.push(line) });
    joinExecutor(hub, "c1");
    const gone = joinRemote(hub, "r1");
    const stays = joinRemote(hub, "r2");
    hub.disconnect("r1");
    expect(hub.remoteCount()).toBe(1);
    expect(hub.remoteMessage("r1", { type: "blank" })).toBe(false);

    hub.message("c1", { type: "remote-status", scene: 1, slot: 1, blank: false });
    expect(gone).toHaveLength(2);
    expect(stays).toHaveLength(3);
    hub.disconnect("r1");
    hub.disconnect("r2");
    expect(hub.remoteCount()).toBe(0);
    expect(hub.controllerCount()).toBe(1);
    expect(logs.filter((line) => line.includes("remote r1"))).toHaveLength(2);
  });

  test("a failing send to a remote does not break the others", () => {
    const logs: string[] = [];
    const hub = createOutputHub({ log: (line) => logs.push(line) });
    hub.connectRemote("broken", () => {
      throw new Error("socket closed");
    });
    const healthy = joinRemote(hub, "r2");
    const controller = joinExecutor(hub, "c1");
    expect(healthy.at(-1)).toEqual(READY);
    expect(hub.remoteMessage("broken", { type: "blank" })).toBe(true);
    expect(controller.at(-1)).toEqual({ type: "remote", command: { type: "blank" } });
    expect(logs.some((line) => line.includes("broken"))).toBe(true);
  });

  test("doesn't count remotes as outputs, or tell controllers about them", () => {
    const hub = createOutputHub();
    const controller = join(hub, "c1", "controller");
    joinRemote(hub, "r1");
    hub.disconnect("r1");
    expect(controller).toEqual([{ type: "outputs", count: 0, primaries: 0 }, NO_LINK_STATUS]);
    expect(hub.outputCount()).toBe(0);
  });
});
