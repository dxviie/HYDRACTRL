/**
 * Output hub: fan-out between the HYDRACTRL UI (the "controller") and any
 * number of render heads (the "outputs"): the companion output app, an OBS
 * browser source, a TouchDesigner Web Render TOP, another browser window...
 *
 * The hub is transport-agnostic. The server registers each socket with a send
 * function; the hub owns the roles, validates messages, and remembers the last
 * sketch and XY-pad state so an output that connects late is brought up to
 * date immediately (the code overlay's settings, the audio input and the
 * tempo too).
 * Apart from calling the registered send functions it has no side effects,
 * so it is unit tested without a network.
 *
 * Protocol (JSON text frames):
 *   client -> hub   { type: "hello", role: "controller" | "output", primary? }
 *   controller -> hub { type: "sketch", setup, main, runId? } fan-out to outputs
 *   controller -> hub { type: "state", nanoX?, nanoY? }      fan-out to outputs
 *   controller -> hub { type: "overlay", visible, slots?, blendMode?, opacity? } fan-out to outputs
 *   controller -> hub { type: "editor", tab, code, anchor, head, dirty, changed, removed }
 *                                                            fan-out to outputs
 *   controller -> hub { type: "slots", scene, slot, scenes, slots } fan-out to outputs
 *   controller -> hub { type: "flash" }                       fan-out to outputs
 *   controller -> hub { type: "audio", deviceId, label }      fan-out to outputs
 *   controller -> hub { type: "tempo", locked, bpm, anchor, initial? }
 *                                                            fan-out to outputs, or to Link
 *   controller -> hub { type: "link", enabled }               Ableton Link on or off
 *   controller -> hub { type: "run", id, setup, main }       to primary outputs only
 *   output -> hub   { type: "result", id, success, message? } to the controller that asked
 *   output -> hub   { type: "error", message }               fan-out to controllers
 *   hub -> controller { type: "outputs", count, primaries }  on every change
 *   hub -> controller { type: "output-error", message, outputId }
 *   hub -> controller { type: "result", id, success: false, message, reason: "no-output" }
 *   hub -> controller { type: "link", available, enabled, peers } on hello and every change
 *   hub -> all        { type: "tempo", locked: true, bpm, anchor, source: "link" }
 *                                                            Link's tempo, while it is on
 *
 * A primary output is the desktop app's own output (`/output?primary`), which
 * the interface shows instead of rendering every sketch itself. The
 * interface sends it each sketch as a `run` and waits for the `result`; only a
 * sketch that worked then goes out to every output as a `sketch`, tagged with
 * the run's id so the primary output doesn't run it twice. `primaries`
 * counts the primary outputs that have a sketch to show. A `run` with no
 * primary output to take it, or whose primary output goes away, is answered
 * at once with reason "no-output", so the interface never waits in vain.
 *
 * With Ableton Link on (src/server/link/linkSession.ts, which the server
 * hands the hub), Link drives the tempo: the hub sends Link's to the
 * controllers and the outputs alike, and a locked tempo from a controller
 * goes to Link instead of the outputs, which hear the result from Link. The
 * tempo a controller sends as it connects (`initial`) gives way to Link's,
 * and a released one turns Link off.
 */

import type { LinkStatus, LinkTempo, LinkTempoRequest } from "./link/linkSession";

export type ClientRole = "controller" | "output";

export interface HelloMessage {
  type: "hello";
  role: ClientRole;
  /** An output that runs the interface's sketches itself (the desktop app's own). */
  primary?: boolean;
}

export interface SketchMessage {
  type: "sketch";
  setup: string;
  main: string;
  /** The run that produced this sketch, when a primary output ran it first. */
  runId?: string;
}

export interface RunMessage {
  type: "run";
  id: string;
  setup: string;
  main: string;
}

export interface ResultMessage {
  type: "result";
  id: string;
  success: boolean;
  message?: string;
}

export interface StateMessage {
  type: "state";
  nanoX?: number;
  nanoY?: number;
}

/** The code overlay's settings (see src/client/core/codeOverlay.js). */
export interface OverlayMessage {
  type: "overlay";
  visible: boolean;
  /** The scenes and slots indicator. */
  slots?: boolean;
  blendMode?: string;
  opacity?: number;
}

/** What the code overlay shows of the editor (see src/client/core/editorSnapshot.js). */
export interface EditorMessage {
  type: "editor";
  tab: "main" | "setup";
  code: string;
  /** The cursor, as offsets into `code`; -1 for none. */
  anchor: number;
  head: number;
  /** The code differs from the sketch that runs. */
  dirty: boolean;
  /** Lines that differ from the sketch that runs, and where lines were taken out. */
  changed: number[];
  removed: number[];
}

/** The scenes and slots for the code overlay's indicator. */
export interface SlotsMessage {
  type: "slots";
  scene: number;
  slot: number;
  scenes: boolean[];
  slots: boolean[];
}

/** The code just ran: the code overlay flashes. */
export interface FlashMessage {
  type: "flash";
}

/**
 * The audio input a.fft listens to (see src/client/core/audioInput.js): the
 * interface's id and label for it, both empty for the system default.
 */
export interface AudioMessage {
  type: "audio";
  deviceId: string;
  label: string;
}

/**
 * The tempo of the BPM widget (see src/client/core/tempo.js): while `locked`,
 * every hydra instance plays its arrays on the beat of `bpm`, with beat 1 at
 * `anchor`, in milliseconds since the epoch on the computer's own clock.
 */
export interface TempoMessage {
  type: "tempo";
  locked: boolean;
  bpm: number;
  anchor: number;
  /** From a controller as it connects: Link's tempo wins over it while Link is on. */
  initial?: boolean;
  /** From the hub: the tempo is Link's. */
  source?: "link";
}

/** A controller turns Ableton Link on or off. */
export interface LinkMessage {
  type: "link";
  enabled: boolean;
}

/** Whether the server can join a Link session, whether it has, and its peers. */
export interface LinkStatusMessage extends LinkStatus {
  type: "link";
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export type IncomingMessage =
  | HelloMessage
  | SketchMessage
  | StateMessage
  | OverlayMessage
  | EditorMessage
  | SlotsMessage
  | FlashMessage
  | AudioMessage
  | TempoMessage
  | LinkMessage
  | RunMessage
  | ResultMessage
  | ErrorMessage;

export interface OutputsMessage {
  type: "outputs";
  count: number;
  /** Primary outputs that have a sketch to show. */
  primaries: number;
}

export interface NoOutputResultMessage extends ResultMessage {
  success: false;
  reason: "no-output";
}

export interface OutputErrorMessage {
  type: "output-error";
  message: string;
  outputId: string;
}

export type OutgoingMessage =
  | SketchMessage
  | StateMessage
  | OverlayMessage
  | EditorMessage
  | SlotsMessage
  | FlashMessage
  | AudioMessage
  | TempoMessage
  | RunMessage
  | ResultMessage
  | NoOutputResultMessage
  | OutputsMessage
  | OutputErrorMessage
  | LinkStatusMessage;

interface HubClient {
  id: string;
  role: ClientRole | null;
  primary: boolean;
  /** A primary output that was sent a sketch to show. */
  hasSketch: boolean;
  send: (text: string) => void;
}

/** Upper bound for setup + main code, generous for any sketch, tight enough to stop abuse. */
export const MAX_SKETCH_LENGTH = 1_000_000;
/** Error messages relayed to controllers are truncated to this length. */
export const MAX_ERROR_LENGTH = 2_000;
/** Upper bound for run ids. */
export const MAX_RUN_ID_LENGTH = 64;
/** Runs waiting for a result; the oldest is forgotten beyond this. */
export const MAX_PENDING_RUNS = 256;
/** What a run with no primary output to take it is answered with. */
export const NO_OUTPUT_MESSAGE = "The output isn't connected";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Upper bound for the line numbers an editor message marks. */
export const MAX_MARKED_LINES = 10_000;
/** Upper bound for the scenes and the slots of a scene. */
const MAX_SLOTS = 64;

/** Upper bound for an audio input's id and for its label. */
export const MAX_AUDIO_INPUT_LENGTH = 512;
/** Beyond any tempo the interface sends; it keeps its own, narrower range. */
export const MAX_TEMPO_BPM = 1000;

/** A CSS blend mode's shape; the output page only applies the ones it knows. */
const BLEND_MODE_PATTERN = /^[a-z-]{1,32}$/;

function isIndex(value: unknown, below: number): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < below;
}

/** A cursor offset into code of this length, or -1 for none. */
function toOffset(value: unknown, length: number): number {
  if (!isFiniteNumber(value) || value < 0) return -1;
  return Math.min(Math.round(value), length);
}

function toLineNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_MARKED_LINES)
    .filter((line): line is number => isIndex(line, Number.MAX_SAFE_INTEGER));
}

function toFlags(value: unknown): boolean[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SLOTS).map((flag) => flag === true);
}

function isRunId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_RUN_ID_LENGTH;
}

/** The setup and main code of a sketch or run, or null when malformed or too long. */
function parseCode(message: Record<string, unknown>): { setup: string; main: string } | null {
  const setup = typeof message.setup === "string" ? message.setup : "";
  if (typeof message.main !== "string") return null;
  if (setup.length + message.main.length > MAX_SKETCH_LENGTH) return null;
  return { setup, main: message.main };
}

/**
 * Validate a raw incoming message. Accepts a JSON string or an already-parsed
 * object (Elysia parses JSON frames before handing them over).
 * @returns The typed message, or null when it is malformed or unknown.
 */
export function parseIncomingMessage(raw: unknown): IncomingMessage | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;

  switch (message.type) {
    case "hello":
      if (message.role === "output" && message.primary === true) {
        return { type: "hello", role: "output", primary: true };
      }
      if (message.role === "controller" || message.role === "output") {
        return { type: "hello", role: message.role };
      }
      return null;
    case "sketch": {
      const code = parseCode(message);
      if (!code) return null;
      const sketch: SketchMessage = { type: "sketch", ...code };
      if (isRunId(message.runId)) sketch.runId = message.runId;
      return sketch;
    }
    case "run": {
      const code = parseCode(message);
      if (!code || !isRunId(message.id)) return null;
      return { type: "run", id: message.id, ...code };
    }
    case "result": {
      if (!isRunId(message.id) || typeof message.success !== "boolean") return null;
      const result: ResultMessage = { type: "result", id: message.id, success: message.success };
      if (typeof message.message === "string") {
        result.message = message.message.slice(0, MAX_ERROR_LENGTH);
      }
      return result;
    }
    case "state": {
      const state: StateMessage = { type: "state" };
      if (isFiniteNumber(message.nanoX)) state.nanoX = message.nanoX;
      if (isFiniteNumber(message.nanoY)) state.nanoY = message.nanoY;
      if (state.nanoX === undefined && state.nanoY === undefined) return null;
      return state;
    }
    case "overlay": {
      if (typeof message.visible !== "boolean") return null;
      const overlay: OverlayMessage = { type: "overlay", visible: message.visible };
      if (typeof message.slots === "boolean") overlay.slots = message.slots;
      if (typeof message.blendMode === "string" && BLEND_MODE_PATTERN.test(message.blendMode)) {
        overlay.blendMode = message.blendMode;
      }
      if (isFiniteNumber(message.opacity)) {
        overlay.opacity = Math.min(1, Math.max(0, message.opacity));
      }
      return overlay;
    }
    case "editor": {
      if (typeof message.code !== "string" || message.code.length > MAX_SKETCH_LENGTH) return null;
      return {
        type: "editor",
        tab: message.tab === "setup" ? "setup" : "main",
        code: message.code,
        anchor: toOffset(message.anchor, message.code.length),
        head: toOffset(message.head, message.code.length),
        dirty: message.dirty === true,
        changed: toLineNumbers(message.changed),
        removed: toLineNumbers(message.removed),
      };
    }
    case "slots":
      if (!isIndex(message.scene, MAX_SLOTS) || !isIndex(message.slot, MAX_SLOTS)) return null;
      return {
        type: "slots",
        scene: message.scene,
        slot: message.slot,
        scenes: toFlags(message.scenes),
        slots: toFlags(message.slots),
      };
    case "flash":
      return { type: "flash" };
    case "audio": {
      const deviceId = message.deviceId ?? "";
      const label = message.label ?? "";
      if (typeof deviceId !== "string" || typeof label !== "string") return null;
      if (deviceId.length > MAX_AUDIO_INPUT_LENGTH || label.length > MAX_AUDIO_INPUT_LENGTH) {
        return null;
      }
      return { type: "audio", deviceId, label };
    }
    case "tempo":
      if (typeof message.locked !== "boolean") return null;
      if (!isFiniteNumber(message.bpm) || message.bpm <= 0 || message.bpm > MAX_TEMPO_BPM) {
        return null;
      }
      if (!isFiniteNumber(message.anchor)) return null;
      return {
        type: "tempo",
        locked: message.locked,
        bpm: message.bpm,
        anchor: message.anchor,
        ...(message.initial === true ? { initial: true } : {}),
      };
    case "link":
      if (typeof message.enabled !== "boolean") return null;
      return { type: "link", enabled: message.enabled };
    case "error":
      if (typeof message.message !== "string") return null;
      return { type: "error", message: message.message.slice(0, MAX_ERROR_LENGTH) };
    default:
      return null;
  }
}

/** What the hub needs of the server's Link session (src/server/link/linkSession.ts). */
export interface HubLink {
  status(): LinkStatus;
  isEnabled(): boolean;
  tempo(): LinkTempo | null;
  setEnabled(enabled: boolean, tempo: LinkTempoRequest | null): void;
  commit(tempo: LinkTempoRequest): boolean;
}

export interface OutputHubOptions {
  /** Diagnostic logger; silent by default. */
  log?: (message: string) => void;
  /** Ableton Link, where the server has it. */
  link?: HubLink | null;
}

const NO_LINK: LinkStatus = { available: false, enabled: false, peers: 0 };

export function createOutputHub({ log = () => {}, link = null }: OutputHubOptions = {}) {
  const clients = new Map<string, HubClient>();
  let lastSketch: SketchMessage | null = null;
  let lastState: StateMessage | null = null;
  let lastOverlay: OverlayMessage | null = null;
  let lastEditor: EditorMessage | null = null;
  let lastSlots: SlotsMessage | null = null;
  let lastAudio: AudioMessage | null = null;
  let lastTempo: TempoMessage | null = null;
  /** Runs sent to the primary outputs: run id -> id of the controller that asked. */
  const pendingRuns = new Map<string, string>();

  function safeSend(client: HubClient, text: string) {
    try {
      client.send(text);
    } catch (error) {
      log(`[output-hub] send to ${client.id} failed: ${String(error)}`);
    }
  }

  function deliver(client: HubClient, message: OutgoingMessage) {
    safeSend(client, JSON.stringify(message));
  }

  function broadcast(role: ClientRole, message: OutgoingMessage) {
    const text = JSON.stringify(message);
    for (const client of clients.values()) {
      if (client.role === role) safeSend(client, text);
    }
  }

  function count(role: ClientRole) {
    let total = 0;
    for (const client of clients.values()) {
      if (client.role === role) total += 1;
    }
    return total;
  }

  function primaryOutputs() {
    return [...clients.values()].filter((client) => client.role === "output" && client.primary);
  }

  function outputsStatus(): OutputsMessage {
    const primaries = primaryOutputs().filter((client) => client.hasSketch).length;
    return { type: "outputs", count: count("output"), primaries };
  }

  function announceOutputs() {
    broadcast("controller", outputsStatus());
  }

  function linkStatus(): LinkStatusMessage {
    return { type: "link", ...(link?.status() ?? NO_LINK) };
  }

  /** Link's tempo, to every client: the controllers follow it too. */
  function sendLinkTempo(tempo: LinkTempo) {
    lastTempo = {
      type: "tempo",
      locked: true,
      bpm: tempo.bpm,
      anchor: tempo.anchor,
      source: "link",
    };
    broadcast("output", lastTempo);
    broadcast("controller", lastTempo);
  }

  /** A tempo from a controller; false when it was ignored. */
  function receiveTempo(tempo: TempoMessage) {
    const { locked, bpm, anchor } = tempo;
    if (link?.isEnabled()) {
      // Link's tempo is the one the controller hears back on hello
      if (tempo.initial) return true;
      if (locked) {
        link.commit({ locked, bpm, anchor });
        // Back to every controller, even when Link didn't move: the one that
        // changed it may have moved its beat where Link keeps it
        const current = link.tempo();
        if (current) sendLinkTempo(current);
        return true;
      }
      // Released: Link off, and the tempo goes out as it is
      link.setEnabled(false, null);
    }
    lastTempo = { type: "tempo", locked, bpm, anchor };
    broadcast("output", lastTempo);
    return true;
  }

  /** Mark primary outputs as having a sketch; true when that changed any. */
  function markHasSketch(targets: HubClient[]) {
    let changed = false;
    for (const client of targets) {
      if (!client.hasSketch) {
        client.hasSketch = true;
        changed = true;
      }
    }
    return changed;
  }

  function noOutput(id: string): NoOutputResultMessage {
    return { type: "result", id, success: false, message: NO_OUTPUT_MESSAGE, reason: "no-output" };
  }

  /** Answer every waiting run with "no-output" (the last primary output went away). */
  function failPendingRuns() {
    for (const [runId, controllerId] of pendingRuns) {
      const controller = clients.get(controllerId);
      if (controller) deliver(controller, noOutput(runId));
    }
    pendingRuns.clear();
  }

  /** Register a freshly opened socket. Its role is unknown until it says hello. */
  function connect(id: string, send: (text: string) => void) {
    clients.set(id, { id, role: null, primary: false, hasSketch: false, send });
  }

  function disconnect(id: string) {
    const client = clients.get(id);
    if (!client) return;
    clients.delete(id);
    if (client.role === "output") {
      log(`[output-hub] output ${id} disconnected (${count("output")} left)`);
      if (client.primary && primaryOutputs().length === 0) failPendingRuns();
      announceOutputs();
    } else if (client.role === "controller") {
      for (const [runId, controllerId] of pendingRuns) {
        if (controllerId === id) pendingRuns.delete(runId);
      }
    }
  }

  /**
   * Handle a message from a registered client.
   * @returns true when the message was valid and acted upon.
   */
  function message(id: string, raw: unknown): boolean {
    const client = clients.get(id);
    if (!client) return false;
    const parsed = parseIncomingMessage(raw);
    if (!parsed) return false;

    switch (parsed.type) {
      case "hello":
        client.role = parsed.role;
        client.primary = parsed.primary === true;
        if (parsed.role === "output") {
          log(`[output-hub] ${client.primary ? "primary " : ""}output ${id} connected`);
          if (lastSketch) {
            deliver(client, lastSketch);
            if (client.primary) client.hasSketch = true;
          }
          if (lastState) deliver(client, lastState);
          if (lastOverlay) deliver(client, lastOverlay);
          if (lastEditor) deliver(client, lastEditor);
          if (lastSlots) deliver(client, lastSlots);
          if (lastAudio) deliver(client, lastAudio);
          if (lastTempo) deliver(client, lastTempo);
          announceOutputs();
        } else {
          deliver(client, outputsStatus());
          deliver(client, linkStatus());
          if (link?.isEnabled() && lastTempo?.source === "link") deliver(client, lastTempo);
        }
        return true;
      case "sketch":
        if (client.role !== "controller") return false;
        lastSketch = parsed;
        broadcast("output", parsed);
        if (markHasSketch(primaryOutputs())) announceOutputs();
        return true;
      case "run": {
        if (client.role !== "controller") return false;
        const targets = primaryOutputs();
        if (targets.length === 0) {
          deliver(client, noOutput(parsed.id));
          return true;
        }
        if (pendingRuns.size >= MAX_PENDING_RUNS) {
          const oldest = pendingRuns.keys().next().value;
          if (oldest !== undefined) pendingRuns.delete(oldest);
        }
        pendingRuns.set(parsed.id, client.id);
        const text = JSON.stringify(parsed);
        for (const target of targets) safeSend(target, text);
        return true;
      }
      case "result": {
        if (client.role !== "output" || !client.primary) return false;
        const controllerId = pendingRuns.get(parsed.id);
        // Already answered (by another primary output) or never asked
        if (controllerId === undefined) return false;
        pendingRuns.delete(parsed.id);
        if (parsed.success && markHasSketch([client])) announceOutputs();
        const controller = clients.get(controllerId);
        if (controller) deliver(controller, parsed);
        return true;
      }
      case "state":
        if (client.role !== "controller") return false;
        lastState = { ...(lastState ?? { type: "state" }), ...parsed };
        broadcast("output", parsed);
        return true;
      case "overlay":
      case "editor":
      case "slots":
      case "flash":
      case "audio":
        if (client.role !== "controller") return false;
        if (parsed.type === "overlay") lastOverlay = parsed;
        else if (parsed.type === "editor") lastEditor = parsed;
        else if (parsed.type === "slots") lastSlots = parsed;
        else if (parsed.type === "audio") lastAudio = parsed;
        broadcast("output", parsed);
        return true;
      case "tempo":
        if (client.role !== "controller") return false;
        return receiveTempo(parsed);
      case "link":
        if (client.role !== "controller") return false;
        if (!link?.status().available) {
          deliver(client, linkStatus());
          return true;
        }
        // Joining starts from the controllers' tempo (Link's own while it is on)
        link.setEnabled(
          parsed.enabled,
          lastTempo
            ? { locked: lastTempo.locked, bpm: lastTempo.bpm, anchor: lastTempo.anchor }
            : null,
        );
        return true;
      case "error":
        if (client.role !== "output") return false;
        broadcast("controller", { type: "output-error", message: parsed.message, outputId: id });
        return true;
      default:
        return false;
    }
  }

  return {
    connect,
    disconnect,
    message,
    outputCount: () => count("output"),
    primaryCount: () => primaryOutputs().length,
    controllerCount: () => count("controller"),
    pendingRunCount: () => pendingRuns.size,
    getLastSketch: () => lastSketch,
    getLastState: () => lastState,
    getLastOverlay: () => lastOverlay,
    getLastEditor: () => lastEditor,
    getLastAudio: () => lastAudio,
    getLastTempo: () => lastTempo,
    /** From the Link session: its tempo changed. */
    linkTempo: sendLinkTempo,
    /** From the Link session: it went on or off, or its peers changed. */
    linkStatus: () => broadcast("controller", linkStatus()),
  };
}

export type OutputHub = ReturnType<typeof createOutputHub>;
