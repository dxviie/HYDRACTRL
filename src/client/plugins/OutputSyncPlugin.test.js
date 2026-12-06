import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createEventBus } from "../core/EventBus.js";
import {
  MIRROR_STATE_POLL_MS,
  STATE_POLL_MS,
  createOutputSyncPlugin,
  readXyState,
  stateChanged,
} from "./OutputSyncPlugin.js";

describe("stateChanged", () => {
  test("is true without a previous state", () => {
    expect(stateChanged(null, { nanoX: 0.5, nanoY: 0.5 })).toBe(true);
  });

  test("ignores sub-epsilon jitter and reports real moves", () => {
    const previous = { nanoX: 0.5, nanoY: 0.5 };
    expect(stateChanged(previous, { nanoX: 0.50001, nanoY: 0.5 })).toBe(false);
    expect(stateChanged(previous, { nanoX: 0.51, nanoY: 0.5 })).toBe(true);
    expect(stateChanged(previous, { nanoX: 0.5, nanoY: 0.2 })).toBe(true);
  });
});

describe("readXyState", () => {
  test("reads finite numbers only", () => {
    expect(readXyState({ nanoX: 0.1, nanoY: 0.9 })).toEqual({ nanoX: 0.1, nanoY: 0.9 });
    expect(readXyState({})).toBe(null);
    expect(readXyState({ nanoX: "0.1", nanoY: 0.9 })).toBe(null);
    expect(readXyState({ nanoX: Number.NaN, nanoY: 0.9 })).toBe(null);
  });
});

/** A socket stand-in matching the ReconnectingSocket API. */
function createFakeSocket() {
  const sent = [];
  let open = false;
  let handlers = null;
  const factory = (options) => {
    handlers = options;
    return {
      connect: () => {},
      send: (message) => {
        if (!open) return false;
        sent.push(message);
        return true;
      },
      isOpen: () => open,
      dispose: () => {
        open = false;
      },
    };
  };
  return {
    factory,
    sent,
    open: () => {
      open = true;
      handlers.onOpen(handlers && { send: (m) => sent.push(m) });
    },
    receive: (message) => handlers.onMessage(message),
  };
}

function createCtx({ setup = "", main = "osc().out()" } = {}) {
  const notifications = [];
  return {
    ctx: {
      events: createEventBus(),
      notify: (message, opts) => notifications.push({ message, ...opts }),
      editor: { _editor: { getAllCode: () => ({ setup, main }) } },
    },
    notifications,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let plugin;
afterEach(() => {
  plugin?.dispose?.();
  plugin = null;
});

describe("createOutputSyncPlugin", () => {
  test("announces itself, pushes the current sketch on connect, then follows runs", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx({ setup: "a.setBins(6)", main: "osc(2).out()" });
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    fake.open();
    expect(fake.sent[0]).toEqual({ type: "hello", role: "controller" });
    expect(fake.sent[1]).toEqual({ type: "sketch", setup: "a.setBins(6)", main: "osc(2).out()" });

    ctx.events.emit("sketch:run", { setup: "", main: "noise(3).out()" });
    expect(fake.sent.at(-1)).toEqual({ type: "sketch", setup: "", main: "noise(3).out()" });
    expect(plugin.api.isConnected()).toBe(true);
  });

  test("stays idle when there is no output server", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => false,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    ctx.events.emit("sketch:run", { setup: "", main: "osc().out()" });
    expect(fake.sent).toEqual([]);
    expect(plugin.api.isConnected()).toBe(false);
  });

  test("notifies about outputs joining, leaving and failing", async () => {
    const fake = createFakeSocket();
    const { ctx, notifications } = createCtx();
    const counts = [];
    ctx.events.on("output:count", ({ count }) => counts.push(count));
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();
    fake.open();

    fake.receive({ type: "outputs", count: 0 });
    fake.receive({ type: "outputs", count: 1 });
    fake.receive({ type: "outputs", count: 1 });
    fake.receive({ type: "output-error", message: "boom", outputId: "o1" });
    fake.receive({ type: "outputs", count: 0 });

    expect(notifications.map((n) => n.message)).toEqual([
      "Output connected (1)",
      "Output error: boom",
      "Output disconnected (0)",
    ]);
    expect(notifications[1].type).toBe("error");
    expect(counts).toEqual([1, 0]);
    expect(plugin.api.outputCount()).toBe(0);
  });

  test("dispose stops following runs", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();
    fake.open();
    const sentBefore = fake.sent.length;

    plugin.dispose();
    plugin = null;
    ctx.events.emit("sketch:run", { setup: "", main: "osc().out()" });
    expect(fake.sent).toHaveLength(sentBefore);
  });

  test("passes on the id of a run the desktop app's output already ran", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();
    fake.open();

    ctx.events.emit("sketch:run", { setup: "", main: "shape(4).out()", runId: "ab-3" });
    expect(fake.sent.at(-1)).toEqual({
      type: "sketch",
      setup: "",
      main: "shape(4).out()",
      runId: "ab-3",
    });
  });

  test("sends the audio input on connect and whenever it changes", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    const input = { deviceId: "9f2c", label: "USB Interface" };
    ctx.audioInputs = { getChoice: () => input };
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    fake.open();
    expect(fake.sent).toContainEqual({ type: "audio", ...input });

    // Back to the system default
    ctx.events.emit("audio:input", { choice: null, device: null });
    expect(fake.sent.at(-1)).toEqual({ type: "audio", deviceId: "", label: "" });
  });

  test("says nothing of the audio input where the page has no say in it", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    fake.open();
    expect(fake.sent.some((message) => message.type === "audio")).toBe(false);
  });

  test("sends the tempo on connect and whenever it changes", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    // The BPM widget says before the socket is there
    ctx.events.emit("tempo:changed", { locked: true, bpm: 128, anchor: 5000 });
    await flush();

    fake.open();
    // As it connects, the server's Link tempo (if it has one) wins
    expect(fake.sent).toContainEqual({
      type: "tempo",
      locked: true,
      bpm: 128,
      anchor: 5000,
      initial: true,
    });

    ctx.events.emit("tempo:changed", { locked: false, bpm: 128, anchor: 5000, extra: 1 });
    expect(fake.sent.at(-1)).toEqual({ type: "tempo", locked: false, bpm: 128, anchor: 5000 });
    ctx.events.emit("tempo:changed", null);
    expect(fake.sent.at(-1).locked).toBe(false);

    // Link's own tempo came from the server: it doesn't go back
    const count = fake.sent.length;
    ctx.events.emit("tempo:changed", { locked: true, bpm: 133, anchor: 1, source: "link" });
    expect(fake.sent).toHaveLength(count);
  });

  test("carries Ableton Link to the server and back", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    const statuses = [];
    const tempos = [];
    ctx.events.on("link:status", (status) => statuses.push(status));
    ctx.events.on("link:tempo", (tempo) => tempos.push(tempo));
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    // Wanted before the socket is there: asked for as it connects
    ctx.events.emit("tempo:link", { enabled: true });
    await flush();
    fake.open();
    expect(fake.sent.at(-1)).toEqual({ type: "link", enabled: true });

    fake.receive({ type: "link", available: true, enabled: true, peers: 2 });
    expect(statuses).toEqual([{ available: true, enabled: true, peers: 2 }]);
    fake.receive({ type: "tempo", locked: true, bpm: 132.9999468, anchor: 9, source: "link" });
    expect(tempos).toEqual([{ locked: true, bpm: 132.9999468, anchor: 9 }]);

    ctx.events.emit("tempo:link", { enabled: false });
    expect(fake.sent.at(-1)).toEqual({ type: "link", enabled: false });
  });

  test("never turns Link off just by connecting", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    ctx.events.emit("tempo:link", { enabled: false });
    await flush();
    fake.open();
    expect(fake.sent.some((message) => message.type === "link")).toBe(false);
  });

  test("sends the code overlay's settings on connect and whenever they change", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    ctx.events.emit("overlay:changed", {
      visible: true,
      slots: true,
      blendMode: "difference",
      opacity: 0.8,
    });
    fake.open();
    expect(fake.sent).toContainEqual({
      type: "overlay",
      visible: true,
      slots: true,
      blendMode: "difference",
      opacity: 0.8,
    });

    ctx.events.emit("overlay:changed", {
      visible: false,
      slots: true,
      blendMode: "difference",
      opacity: 0.8,
    });
    expect(fake.sent.at(-1)).toEqual({
      type: "overlay",
      visible: false,
      slots: true,
      blendMode: "difference",
      opacity: 0.8,
    });
  });

  test("passes on the editor, the slots and the flash, and catches up on connect", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    const snapshot = {
      tab: "main",
      code: "osc(3).out()",
      anchor: 4,
      head: 4,
      dirty: true,
      changed: [0],
      removed: [],
    };
    const slots = { scene: 0, slot: 1, scenes: [true], slots: [true, true] };
    ctx.events.emit("overlay:editor", snapshot);
    ctx.events.emit("overlay:slots", slots);
    // A flash before connecting is old news by then
    ctx.events.emit("overlay:flash");
    fake.open();
    expect(fake.sent).toContainEqual({ type: "editor", ...snapshot });
    expect(fake.sent).toContainEqual({ type: "slots", ...slots });
    expect(fake.sent).not.toContainEqual({ type: "flash" });

    ctx.events.emit("overlay:flash");
    expect(fake.sent.at(-1)).toEqual({ type: "flash" });
  });

  test("passes on a remote command for the remote control plugin to carry out", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    const commands = [];
    ctx.events.on("remote:command", (command) => commands.push(command));
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();
    fake.open();

    fake.receive({ type: "remote", command: { type: "slot", scene: 1, slot: 4 } });
    fake.receive({ type: "remote", command: { type: "blank" } });
    // Nothing to carry out
    fake.receive({ type: "remote" });
    expect(commands).toEqual([{ type: "slot", scene: 1, slot: 4 }, { type: "blank" }]);
  });

  test("tells the server what this interface shows, on every connect and as it changes", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    const bank = [{ scene: 0, slot: 2, thumbnail: "data:image/jpeg;base64,AA" }];
    // The remote control plugin says before the socket is there
    ctx.events.emit("remote:status", { scene: 0, slot: 2, blank: false });
    ctx.events.emit("remote:bank", { slots: bank });
    await flush();

    const remote = () => fake.sent.filter((message) => message.type.startsWith("remote-"));
    fake.open();
    expect(fake.sent[0]).toEqual({ type: "hello", role: "controller" });
    // The status says this interface takes commands: it goes first
    expect(remote()).toEqual([
      { type: "remote-status", scene: 0, slot: 2, blank: false },
      { type: "remote-bank", slots: bank },
    ]);

    ctx.events.emit("remote:status", { scene: 1, slot: 0, blank: true, extra: 1 });
    expect(fake.sent.at(-1)).toEqual({ type: "remote-status", scene: 1, slot: 0, blank: true });
    ctx.events.emit("remote:bank", { slots: [] });
    expect(fake.sent.at(-1)).toEqual({ type: "remote-bank", slots: [] });
    ctx.events.emit("remote:status", null);
    ctx.events.emit("remote:bank", {});
    expect(remote()).toHaveLength(4);

    // Connected again: the server hears the latest of both
    fake.open();
    expect(remote().slice(4)).toEqual([
      { type: "remote-status", scene: 1, slot: 0, blank: true },
      { type: "remote-bank", slots: [] },
    ]);
  });

  test("says nothing of remote control where nothing takes its commands", async () => {
    const fake = createFakeSocket();
    const { ctx } = createCtx();
    plugin = createOutputSyncPlugin({
      url: "ws://test/ws/output",
      detect: async () => true,
      socketFactory: fake.factory,
    }).setup(ctx);
    await flush();

    // On a phone, say, where the remote control plugin does nothing
    fake.open();
    expect(fake.sent.some((message) => message.type.startsWith("remote-"))).toBe(false);
  });

  test("samples the XY pad every frame while the output's frames are shown", async () => {
    const intervals = spyOn(globalThis, "setInterval");
    try {
      const fake = createFakeSocket();
      const { ctx } = createCtx();
      plugin = createOutputSyncPlugin({
        url: "ws://test/ws/output",
        detect: async () => true,
        socketFactory: fake.factory,
      }).setup(ctx);
      await flush();
      expect(intervals.mock.calls.at(-1)[1]).toBe(STATE_POLL_MS);

      ctx.events.emit("mirror:changed", { active: true });
      expect(intervals.mock.calls.at(-1)[1]).toBe(MIRROR_STATE_POLL_MS);
      ctx.events.emit("mirror:changed", { active: false });
      expect(intervals.mock.calls.at(-1)[1]).toBe(STATE_POLL_MS);
    } finally {
      intervals.mockRestore();
    }
  });
});
