/**
 * OSC 1.0, as much of it as remote control needs (docs/REMOTE.md): taking a
 * UDP datagram apart into its messages. HYDRACTRL only listens, so the
 * encoders at the bottom are there for the tests.
 *
 * A packet is one message or a bundle of packets. A message is an address
 * ("/hydractrl/slot"), a string of type tags (",ii") and one argument per
 * tag. Strings end with a zero and are padded with zeros to a multiple of
 * four bytes, and numbers are big-endian. A bundle is "#bundle", a time tag
 * and its packets, each behind its size; bundles are taken apart, the ones
 * inside them too, and their time tags are not waited for.
 *
 * The datagram comes from the network, so nothing in it is trusted: a packet
 * that is cut short or malformed anywhere gives no messages at all, and
 * decoding never throws.
 */

/** An argument's value: numbers for i, f, d and h, true, false and null for T, F and N. */
export type OscValue = number | string | boolean | null;

export interface OscMessage {
  address: string;
  args: OscValue[];
}

const BUNDLE_HEADER = "#bundle\0";
/** The header and the time tag that follows it. */
const BUNDLE_PREFIX_LENGTH = 16;
/** Bundles inside bundles, as deep as anything sends; deeper is refused. */
export const MAX_BUNDLE_DEPTH = 8;

/**
 * The bytes each type tag's argument takes, for the tags of a fixed size.
 * Strings (s, S) and blobs (b) say their own.
 */
const ARGUMENT_SIZES: Readonly<Partial<Record<string, number>>> = Object.freeze({
  i: 4,
  f: 4,
  h: 8,
  d: 8,
  // Time tags, characters, colours and MIDI messages are stepped over
  t: 8,
  c: 4,
  r: 4,
  m: 4,
  T: 0,
  F: 0,
  N: 0,
  I: 0,
  // Arrays only group the arguments between them
  "[": 0,
  "]": 0,
});

const utf8 = new TextDecoder();

const padded = (length: number) => (length + 3) & ~3;

/** The string that starts at `start`, and where what follows it starts. */
function readString(
  bytes: Uint8Array,
  start: number,
  end: number,
): { value: string; next: number } | null {
  let stop = start;
  while (stop < end && bytes[stop] !== 0) stop += 1;
  // No zero at its end: cut short
  if (stop >= end) return null;
  const next = start + padded(stop - start + 1);
  if (next > end) return null;
  return { value: utf8.decode(bytes.subarray(start, stop)), next };
}

function readMessage(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
): OscMessage | null {
  const address = readString(bytes, start, end);
  if (!address || !address.value.startsWith("/")) return null;
  // Senders older than type tags: an address alone is a message without arguments
  if (address.next === end) return { address: address.value, args: [] };
  const tags = readString(bytes, address.next, end);
  if (!tags || !tags.value.startsWith(",")) return null;

  const args: OscValue[] = [];
  let offset = tags.next;
  for (let index = 1; index < tags.value.length; index++) {
    const tag = tags.value[index];
    if (tag === "s" || tag === "S") {
      const text = readString(bytes, offset, end);
      if (!text) return null;
      args.push(text.value);
      offset = text.next;
      continue;
    }
    if (tag === "b") {
      if (offset + 4 > end) return null;
      const size = view.getInt32(offset);
      // Against what is left before padding it: a size near 2^31 would wrap
      if (size < 0 || size > end - offset - 4) return null;
      offset += 4 + padded(size);
      if (offset > end) return null;
      continue;
    }
    const size = ARGUMENT_SIZES[tag];
    if (size === undefined || offset + size > end) return null;
    if (tag === "i") args.push(view.getInt32(offset));
    else if (tag === "f") args.push(view.getFloat32(offset));
    else if (tag === "d") args.push(view.getFloat64(offset));
    else if (tag === "h") args.push(Number(view.getBigInt64(offset)));
    else if (tag === "T") args.push(true);
    else if (tag === "F") args.push(false);
    else if (tag === "N") args.push(null);
    else if (tag === "I") args.push(Number.POSITIVE_INFINITY);
    offset += size;
  }
  // Bytes nobody announced: not a message this decoder understands
  return offset === end ? { address: address.value, args } : null;
}

function isBundle(bytes: Uint8Array, start: number, end: number) {
  if (end - start < BUNDLE_HEADER.length) return false;
  for (let index = 0; index < BUNDLE_HEADER.length; index++) {
    if (bytes[start + index] !== BUNDLE_HEADER.charCodeAt(index)) return false;
  }
  return true;
}

/** Add the messages of the packet between `start` and `end`; false when it is malformed. */
function readPacket(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  depth: number,
  messages: OscMessage[],
): boolean {
  if (!isBundle(bytes, start, end)) {
    const message = readMessage(bytes, view, start, end);
    if (message) messages.push(message);
    return message !== null;
  }
  if (depth >= MAX_BUNDLE_DEPTH || start + BUNDLE_PREFIX_LENGTH > end) return false;
  let offset = start + BUNDLE_PREFIX_LENGTH;
  while (offset < end) {
    if (offset + 4 > end) return false;
    const size = view.getInt32(offset);
    offset += 4;
    if (size < 0 || offset + size > end) return false;
    if (!readPacket(bytes, view, offset, offset + size, depth + 1, messages)) return false;
    offset += size;
  }
  return true;
}

/**
 * The messages of an OSC packet, in the order they were sent: one for a
 * message, any number for a bundle, none for anything else.
 */
export function decodeOsc(bytes: Uint8Array): OscMessage[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const messages: OscMessage[] = [];
  return readPacket(bytes, view, 0, bytes.byteLength, 0, messages) ? messages : [];
}

/**
 * An argument to encode. A plain number goes out as an integer (i) when it
 * is a whole number that fits one and as a float (f) otherwise; the tagged
 * form picks the type.
 */
export type OscArgument =
  | number
  | string
  | boolean
  | null
  | { type: "i" | "f" | "d" | "h" | "t"; value: number }
  | { type: "s" | "S"; value: string }
  | { type: "b"; value: Uint8Array }
  | { type: "I" };

const textEncoder = new TextEncoder();

function encodeString(value: string): Uint8Array {
  const text = textEncoder.encode(value);
  const bytes = new Uint8Array(padded(text.length + 1));
  bytes.set(text);
  return bytes;
}

function encodeNumber(size: 4 | 8, write: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size);
  write(new DataView(bytes.buffer));
  return bytes;
}

function isInt32(value: number) {
  return Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31;
}

const NO_BYTES = new Uint8Array(0);

/** An argument's type tag and its bytes. */
function encodeArgument(arg: OscArgument): [string, Uint8Array] {
  if (arg === null) return ["N", NO_BYTES];
  if (typeof arg === "boolean") return [arg ? "T" : "F", NO_BYTES];
  if (typeof arg === "string") return ["s", encodeString(arg)];
  if (typeof arg === "number") {
    return encodeArgument({ type: isInt32(arg) ? "i" : "f", value: arg });
  }
  switch (arg.type) {
    case "i":
      return ["i", encodeNumber(4, (view) => view.setInt32(0, arg.value))];
    case "f":
      return ["f", encodeNumber(4, (view) => view.setFloat32(0, arg.value))];
    case "d":
      return ["d", encodeNumber(8, (view) => view.setFloat64(0, arg.value))];
    case "h":
    case "t":
      return [
        arg.type,
        encodeNumber(8, (view) => view.setBigInt64(0, BigInt(Math.trunc(arg.value)))),
      ];
    case "s":
    case "S":
      return [arg.type, encodeString(arg.value)];
    case "b": {
      const bytes = new Uint8Array(4 + padded(arg.value.length));
      new DataView(bytes.buffer).setInt32(0, arg.value.length);
      bytes.set(arg.value, 4);
      return ["b", bytes];
    }
    case "I":
      return ["I", NO_BYTES];
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** An OSC message's bytes. */
export function encodeOsc(address: string, args: OscArgument[] = []): Uint8Array {
  const encoded = args.map(encodeArgument);
  return concat([
    encodeString(address),
    encodeString(`,${encoded.map(([tag]) => tag).join("")}`),
    ...encoded.map(([, bytes]) => bytes),
  ]);
}

/** A bundle of packets (messages, or bundles again), to be carried out at once. */
export function encodeOscBundle(packets: Uint8Array[]): Uint8Array {
  const parts = [encodeString("#bundle")];
  // The time tag for "immediately"
  parts.push(encodeNumber(8, (view) => view.setBigInt64(0, 1n)));
  for (const packet of packets) {
    parts.push(encodeNumber(4, (view) => view.setInt32(0, packet.length)));
    parts.push(packet);
  }
  return concat(parts);
}
