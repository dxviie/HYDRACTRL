/**
 * Remote control's commands (docs/REMOTE.md): everything another program may
 * ask of HYDRACTRL, and nothing else. A remote chooses slots and scenes,
 * blanks the output, moves the XY pad and sets the tempo; it never sends
 * code.
 *
 * Both ways in end here. The WebSocket's JSON goes through
 * `parseRemoteCommand`; an OSC message goes through `oscToCommand`, which
 * reads the address and the arguments and then asks `parseRemoteCommand` the
 * same question, so the two can't drift apart. What comes out holds only the
 * keys below, checked and in range: the hub (src/server/outputHub.ts) hands
 * it to the interface as it is.
 *
 * Scenes and slots count from 0 here and in the JSON, and from 1 in OSC
 * addresses and arguments, as the interface shows them.
 */
import type { OscMessage, OscValue } from "./osc";

/** The version of what the WebSocket says and takes; in its `hello`. */
export const REMOTE_PROTOCOL = 1;
/** The interface's scenes, and the slots of each. */
export const REMOTE_SCENES = 4;
export const REMOTE_SLOTS = 16;
/** The fastest tempo a remote may set: the hub's own bound, kept equal by a test. */
export const MAX_REMOTE_BPM = 1000;

/** Show a slot, as a MIDI pad does; without a scene, in the active one. */
export interface SlotCommand {
  type: "slot";
  scene?: number;
  slot: number;
}

/** Switch scene; it lands on the scene's first slot. */
export interface SceneCommand {
  type: "scene";
  scene: number;
}

/** Blank the output, run the editor's code again, or tap the tempo. */
export interface TriggerCommand {
  type: "blank" | "run" | "tap";
}

/** Move the XY pad (`nanoX`, `nanoY`), either axis or both, 0 to 1. */
export interface XyCommand {
  type: "xy";
  x?: number;
  y?: number;
}

/** Set the BPM widget's tempo; it locks. */
export interface TempoCommand {
  type: "tempo";
  bpm: number;
}

export type RemoteCommand = SlotCommand | SceneCommand | TriggerCommand | XyCommand | TempoCommand;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIndex(value: unknown, below: number): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < below;
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Validate a command. Accepts a JSON string (a WebSocket text frame) or an
 * already-parsed object.
 * @returns The command with only its known keys, or null when it is malformed,
 * out of range or not a command at all.
 */
export function parseRemoteCommand(raw: unknown): RemoteCommand | null {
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
    case "slot":
      if (!isIndex(message.slot, REMOTE_SLOTS)) return null;
      // No scene: the active one. A scene that is there has to be one
      if (message.scene === undefined || message.scene === null) {
        return { type: "slot", slot: message.slot };
      }
      if (!isIndex(message.scene, REMOTE_SCENES)) return null;
      return { type: "slot", scene: message.scene, slot: message.slot };
    case "scene":
      if (!isIndex(message.scene, REMOTE_SCENES)) return null;
      return { type: "scene", scene: message.scene };
    case "blank":
    case "run":
    case "tap":
      return { type: message.type };
    case "xy": {
      const xy: XyCommand = { type: "xy" };
      if (isFiniteNumber(message.x)) xy.x = clampUnit(message.x);
      if (isFiniteNumber(message.y)) xy.y = clampUnit(message.y);
      if (xy.x === undefined && xy.y === undefined) return null;
      return xy;
    }
    case "tempo":
      if (!isFiniteNumber(message.bpm) || message.bpm <= 0 || message.bpm > MAX_REMOTE_BPM) {
        return null;
      }
      return { type: "tempo", bpm: message.bpm };
    default:
      return null;
  }
}

/** Every OSC address HYDRACTRL answers to starts with this. */
export const OSC_PREFIX = "/hydractrl/";

/** A control with a fixed address: /hydractrl/slot/1/5, /hydractrl/slot/5, /hydractrl/scene/2. */
const FIXED_ADDRESS = /^(slot|scene)\/(\d+)(?:\/(\d+))?$/;

/** The arguments when there are `count` of them and all are finite numbers. */
function numbers(args: OscValue[], count: number): number[] | null {
  if (args.length !== count) return null;
  return args.every(isFiniteNumber) ? (args as number[]) : null;
}

/**
 * A button letting go: the only argument is 0 (or false). A button that
 * sends 1 when pressed and 0 when released then acts once.
 */
function isRelease(args: OscValue[]) {
  return args.length === 1 && (args[0] === 0 || args[0] === false);
}

/**
 * The command an OSC message stands for, or null for an address that isn't
 * HYDRACTRL's or arguments that don't fit it. Numbers may come as any of
 * OSC's number types; a scene or a slot has to be a whole number (5.0 is 5).
 */
export function oscToCommand({ address, args }: OscMessage): RemoteCommand | null {
  if (!address.startsWith(OSC_PREFIX)) return null;
  const name = address.slice(OSC_PREFIX.length);

  switch (name) {
    case "slot": {
      const [first, second] = numbers(args, 1) ?? numbers(args, 2) ?? [];
      if (first === undefined) return null;
      return second === undefined
        ? parseRemoteCommand({ type: "slot", slot: first - 1 })
        : parseRemoteCommand({ type: "slot", scene: first - 1, slot: second - 1 });
    }
    case "scene": {
      const [scene] = numbers(args, 1) ?? [];
      return scene === undefined ? null : parseRemoteCommand({ type: "scene", scene: scene - 1 });
    }
    case "blank":
    case "run":
      return isRelease(args) ? null : { type: name };
    case "tempo/tap":
      return isRelease(args) ? null : { type: "tap" };
    case "tempo/bpm": {
      const [bpm] = numbers(args, 1) ?? [];
      return bpm === undefined ? null : parseRemoteCommand({ type: "tempo", bpm });
    }
    case "xy": {
      const [x, y] = numbers(args, 2) ?? [];
      return x === undefined ? null : parseRemoteCommand({ type: "xy", x, y });
    }
    case "x":
    case "y": {
      const [value] = numbers(args, 1) ?? [];
      return value === undefined ? null : parseRemoteCommand({ type: "xy", [name]: value });
    }
  }

  const fixed = FIXED_ADDRESS.exec(name);
  if (!fixed || isRelease(args)) return null;
  const [, kind, first, second] = fixed;
  if (kind === "scene") {
    return second === undefined
      ? parseRemoteCommand({ type: "scene", scene: Number(first) - 1 })
      : null;
  }
  return second === undefined
    ? parseRemoteCommand({ type: "slot", slot: Number(first) - 1 })
    : parseRemoteCommand({ type: "slot", scene: Number(first) - 1, slot: Number(second) - 1 });
}
