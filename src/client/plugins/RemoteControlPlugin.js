/**
 * RemoteControlPlugin - carries out what other programs ask of this interface.
 *
 * OSC tools and sequencers reach the server's remote-control port (see
 * docs/REMOTE.md). The server hands their commands to one interface over the
 * output socket, and the output sync plugin passes each on as
 * `remote:command`. A command chooses a slot or a scene, as a MIDI pad does,
 * blanks the output, runs the editor's code again, moves the XY pad, or sets
 * or taps the tempo. None of them carries code: a blank runs `hush()` the way
 * any sketch runs, so every output gets it (in the desktop app it runs on the
 * Syphon/Spout output), and the editor keeps its code.
 *
 * What this interface shows goes back the same way, for the programs that
 * listen: the active scene and slot and whether the output is blanked
 * (`remote:status`), and the slots that hold a sketch, with their thumbnails
 * (`remote:bank`). The output sync plugin sends both to the server, which is
 * also how the server knows that this interface takes commands. Phones, which
 * only play scenes, don't.
 */
import { readStoredBank } from "../../SlotsPanel.js";

/** What a `blank` command runs: nothing, on every output. */
export const BLANK_SKETCH = Object.freeze({ setup: "", main: "hush()" });

/** How long after the stored slots changed the bank is read again (ms). */
export const BANK_DEBOUNCE_MS = 100;

const SCENE_COUNT = 4;
const SLOT_COUNT = 16;

const isIndex = (value, count) => Number.isInteger(value) && value >= 0 && value < count;
const isUnit = (value) => typeof value === "number" && value >= 0 && value <= 1;

/**
 * Where a `slot` command lands: `{ scene, slot, sameScene }`, in the active
 * scene when it names none. null for a scene or a slot that doesn't exist.
 */
export function slotTarget(command, activeScene) {
  const scene = command?.scene ?? activeScene;
  const slot = command?.slot;
  if (!isIndex(scene, SCENE_COUNT) || !isIndex(slot, SLOT_COUNT)) return null;
  return { scene, slot, sameScene: scene === activeScene };
}

/** The axes an `xy` command moves, `{ x?, y? }`: those it gives a value from 0 to 1. */
export function xyAxes(command) {
  const axes = {};
  if (isUnit(command?.x)) axes.x = command.x;
  if (isUnit(command?.y)) axes.y = command.y;
  return axes;
}

/** True for the sketch a `blank` command runs. */
export function isBlankSketch(sketch) {
  return (sketch?.setup || "") === BLANK_SKETCH.setup && sketch?.main === BLANK_SKETCH.main;
}

/** True when two statuses say the same scene, slot and blank. */
export function sameStatus(a, b) {
  return Boolean(a && b) && a.scene === b.scene && a.slot === b.slot && a.blank === b.blank;
}

/** True when two banks hold the same slots, with the same thumbnails. */
export function sameBank(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every(
    (entry, index) =>
      entry.scene === b[index].scene &&
      entry.slot === b[index].slot &&
      entry.thumbnail === b[index].thumbnail,
  );
}

export function createRemoteControlPlugin(options = {}) {
  return {
    id: "remote-control",
    name: "Remote Control",
    description:
      "Lets other programs choose slots and scenes, blank the output, move the XY pad and set the tempo",

    setup(ctx) {
      if (ctx.isMobile) return;
      // Where sketches read the XY pad's values, `nanoX` and `nanoY`
      const target = options.target || globalThis;
      // Wrapped: the browser's timer functions refuse to be called as methods of another object
      const timers = options.timers || {
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (id) => clearTimeout(id),
      };
      const slots = ctx.getPanels?.().slots;

      const initial = slots?.getState?.();
      let status = { scene: initial?.scene ?? 0, slot: initial?.slot ?? 0, blank: false };
      // The last status and bank the outside heard
      let sentStatus = null;
      let bank = null;
      let statusQueued = false;
      let bankTimer = null;
      // Blank commands whose run is still on its way
      let blanking = 0;
      let disposed = false;

      function publishStatus() {
        if (sameStatus(status, sentStatus)) return;
        sentStatus = { ...status };
        ctx.events.emit("remote:status", { ...status });
      }

      // Said once the change is over: the slots panel moves to a scene first
      // and to the slot after, and no one should hear of the step in between
      function queueStatus() {
        if (statusQueued) return;
        statusQueued = true;
        queueMicrotask(() => {
          statusQueued = false;
          if (!disposed) publishStatus();
        });
      }

      function publishBank() {
        bankTimer = null;
        const next = readStoredBank({ getItem: (key) => ctx.storage.get(key) });
        if (sameBank(next, bank)) return;
        bank = next;
        ctx.events.emit("remote:bank", { slots: bank });
      }

      /** A slot, as a MIDI pad shows it: a pad of another scene takes the panel there. */
      function showSlot(command) {
        const to = slots ? slotTarget(command, slots.getBank()) : null;
        if (!to) return undefined;
        return to.sameScene ? slots.setActiveSlot(to.slot) : slots.switchBank(to.scene, to.slot);
      }

      function showScene(command) {
        if (slots && isIndex(command.scene, SCENE_COUNT)) slots.switchBank(command.scene);
      }

      /** Nothing on any output, until a slot or a run; the editor keeps its code. */
      async function blank() {
        blanking += 1;
        try {
          await ctx.runSketch({ ...BLANK_SKETCH });
        } finally {
          blanking -= 1;
        }
      }

      /** As the XY pad's MIDI messages move it: the pad's ball stops where it is put. */
      function moveXy(command) {
        const { x, y } = xyAxes(command);
        const pad = ctx.getPanels?.().xyPad;
        if (x !== undefined) {
          target.nanoX = x;
          pad?.updateFromMIDIX?.(x);
        }
        if (y !== undefined) {
          target.nanoY = y;
          pad?.updateFromMIDIY?.(y);
        }
      }

      // The BPM widget, through the tempo plugin; a page without it has no tempo to set
      const tempo = () => ctx.getPluginApi?.("tempo");

      function setTempo(command) {
        if (Number.isFinite(command.bpm) && command.bpm > 0) tempo()?.setBpm(command.bpm);
      }

      /** Carries a command out; answers a promise for one that takes a while. */
      function carryOut(command) {
        switch (command?.type) {
          case "slot":
            return showSlot(command);
          case "scene":
            return showScene(command);
          case "blank":
            return blank();
          case "run":
            return ctx.runCode();
          case "xy":
            return moveXy(command);
          case "tempo":
            return setTempo(command);
          case "tap":
            return tempo()?.tap();
          default:
            return undefined;
        }
      }

      // Each command is carried out as it arrives; one that fails on its way
      // (a slot whose sketch can't load, say) must not stop the next
      const offCommand = ctx.events.on("remote:command", async (command) => {
        try {
          await carryOut(command);
        } catch (error) {
          console.warn(`[remote-control] could not carry out "${command?.type}":`, error);
        }
      });

      const offSlots = ctx.events.on("slots:changed", (state) => {
        if (!state) return;
        status = { ...status, scene: state.scene, slot: state.slot };
        queueStatus();
      });

      // Blanked by a blank command's own run, until any other sketch runs
      const offRun = ctx.events.on("sketch:run", (sketch) => {
        status = { ...status, blank: blanking > 0 && isBlankSketch(sketch) };
        queueStatus();
      });

      // Read a moment later, and once however many slots changed (an import,
      // a clear)
      const offContent = ctx.events.on("slots:content", () => {
        if (bankTimer !== null) return;
        bankTimer = timers.setTimeout(publishBank, BANK_DEBOUNCE_MS);
      });

      // The output sync plugin keeps both for the server: the status first,
      // which says that this interface takes commands
      publishStatus();
      publishBank();

      return {
        api: {
          /** What other programs are told: `{ scene, slot, blank }`. */
          getStatus: () => ({ ...status }),
          /** The slots that hold a sketch: `[{ scene, slot, thumbnail }]`. */
          getBank: () => bank.map((entry) => ({ ...entry })),
        },
        dispose() {
          disposed = true;
          offCommand();
          offSlots();
          offRun();
          offContent();
          if (bankTimer !== null) timers.clearTimeout(bankTimer);
          bankTimer = null;
        },
      };
    },
  };
}
