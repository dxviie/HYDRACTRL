import { describe, expect, test } from "bun:test";
import { MAX_BUNDLE_DEPTH, decodeOsc, encodeOsc, encodeOscBundle } from "./osc";

const bytesOf = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => new TextEncoder().encode(text);

describe("encodeOsc", () => {
  test("writes the address, the type tags and the arguments, padded to four bytes", () => {
    // The example of the OSC 1.0 specification
    expect([...encodeOsc("/oscillator/4/frequency", [440])]).toEqual([
      ...ascii("/oscillator/4/frequency\0"),
      ...ascii(",i\0\0"),
      ...[0, 0, 1, 0xb8],
    ]);
    expect([...encodeOsc("/foo", [1000, -1, "hello", 1.234, 5.678])]).toEqual([
      ...ascii("/foo\0\0\0\0"),
      ...ascii(",iisff\0\0"),
      ...[0, 0, 0x03, 0xe8],
      ...[0xff, 0xff, 0xff, 0xff],
      ...ascii("hello\0\0\0"),
      ...[0x3f, 0x9d, 0xf3, 0xb6],
      ...[0x40, 0xb5, 0xb2, 0x2d],
    ]);
  });

  test("writes a message without arguments with an empty type tag string", () => {
    expect([...encodeOsc("/hydractrl/run")]).toEqual([
      ...ascii("/hydractrl/run\0\0"),
      ...ascii(",\0\0\0"),
    ]);
  });

  test("puts messages in a bundle, each behind its size", () => {
    const message = encodeOsc("/a", [1]);
    const bundle = encodeOscBundle([message]);
    expect([...bundle]).toEqual([
      ...ascii("#bundle\0"),
      ...[0, 0, 0, 0, 0, 0, 0, 1],
      ...[0, 0, 0, message.length],
      ...message,
    ]);
  });
});

describe("decodeOsc", () => {
  test("reads a message's address and arguments", () => {
    expect(decodeOsc(encodeOsc("/hydractrl/slot", [1, 5]))).toEqual([
      { address: "/hydractrl/slot", args: [1, 5] },
    ]);
    expect(decodeOsc(encodeOsc("/hydractrl/xy", [0.25, 0.75]))).toEqual([
      { address: "/hydractrl/xy", args: [0.25, 0.75] },
    ]);
    expect(decodeOsc(encodeOsc("/hydractrl/blank"))).toEqual([
      { address: "/hydractrl/blank", args: [] },
    ]);
  });

  test("reads every kind of number, strings and the tags that carry no bytes", () => {
    const [message] = decodeOsc(
      encodeOsc("/all", [
        { type: "i", value: -7 },
        { type: "f", value: 1.5 },
        { type: "d", value: 128.125 },
        { type: "h", value: 2 ** 40 },
        "text",
        { type: "S", value: "symbol" },
        true,
        false,
        null,
        { type: "I" },
      ]),
    );
    expect(message).toEqual({
      address: "/all",
      args: [
        -7,
        1.5,
        128.125,
        2 ** 40,
        "text",
        "symbol",
        true,
        false,
        null,
        Number.POSITIVE_INFINITY,
      ],
    });
  });

  test("reads strings of every length up to their padding", () => {
    for (const text of ["", "a", "ab", "abc", "abcd", "abcde", "héllo ✓"]) {
      expect(decodeOsc(encodeOsc("/s", [text, 9]))).toEqual([{ address: "/s", args: [text, 9] }]);
    }
  });

  test("steps over blobs and time tags, and what follows them still lands", () => {
    const packet = encodeOsc("/hydractrl/slot", [
      { type: "b", value: bytesOf(1, 2, 3, 4, 5) },
      2,
      { type: "t", value: 1 },
      { type: "b", value: bytesOf() },
      7,
    ]);
    expect(decodeOsc(packet)).toEqual([{ address: "/hydractrl/slot", args: [2, 7] }]);
  });

  test("steps over characters, colours and MIDI, and reads through arrays", () => {
    const packet = new Uint8Array([
      ...ascii("/x\0\0"),
      ...ascii(",c[ir]mi\0\0\0\0"),
      ...[0, 0, 0, 65],
      ...[0, 0, 0, 1],
      ...[255, 0, 0, 255],
      ...[0, 0x90, 60, 127],
      ...[0, 0, 0, 2],
    ]);
    expect(decodeOsc(packet)).toEqual([{ address: "/x", args: [1, 2] }]);
  });

  test("takes an address alone as a message without arguments", () => {
    expect(decodeOsc(ascii("/hydractrl/run\0\0"))).toEqual([
      { address: "/hydractrl/run", args: [] },
    ]);
  });

  test("takes bundles apart, the ones inside them too, in order", () => {
    const bundle = encodeOscBundle([
      encodeOsc("/a", [1]),
      encodeOscBundle([encodeOsc("/b", [2]), encodeOscBundle([encodeOsc("/c", ["three"])])]),
      encodeOsc("/d"),
    ]);
    expect(decodeOsc(bundle)).toEqual([
      { address: "/a", args: [1] },
      { address: "/b", args: [2] },
      { address: "/c", args: ["three"] },
      { address: "/d", args: [] },
    ]);
    expect(decodeOsc(encodeOscBundle([]))).toEqual([]);
  });

  test("ignores a bundle's time tag, whenever it is for", () => {
    const bundle = encodeOscBundle([encodeOsc("/later", [1])]);
    // A time tag far in the future
    bundle.set([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0], 8);
    expect(decodeOsc(bundle)).toEqual([{ address: "/later", args: [1] }]);
  });

  test("reads a packet that sits inside a larger buffer", () => {
    const message = encodeOsc("/hydractrl/tempo/bpm", [128]);
    const pool = new Uint8Array(message.length + 24).fill(0x2f);
    pool.set(message, 12);
    expect(decodeOsc(pool.subarray(12, 12 + message.length))).toEqual([
      { address: "/hydractrl/tempo/bpm", args: [128] },
    ]);
  });

  test("gives nothing for what is not OSC", () => {
    expect(decodeOsc(bytesOf())).toEqual([]);
    expect(decodeOsc(bytesOf(0, 0, 0, 0))).toEqual([]);
    expect(decodeOsc(ascii("hello"))).toEqual([]);
    expect(decodeOsc(ascii('{"type":"blank"}'))).toEqual([]);
    // No address
    expect(decodeOsc(ascii("slot\0\0\0\0,i\0\0\0\0\0\u0001"))).toEqual([]);
    // No zero after the address
    expect(decodeOsc(ascii("/hydractrl/blank"))).toEqual([]);
    // Something where the type tags belong
    expect(decodeOsc(ascii("/a\0\0i\0\0\0\0\0\0\u0001"))).toEqual([]);
  });

  test("gives nothing for a packet that is cut short, wherever", () => {
    // Each with the lengths at which what is left is a whole packet again: a
    // message's address alone, a bundle's header, a bundle's first packets
    const first = encodeOsc("/a", [1]);
    const packets: [Uint8Array, number[]][] = [
      [encodeOsc("/hydractrl/slot", [1, 5]), [16]],
      [encodeOsc("/hydractrl/xy", [{ type: "d", value: 0.25 }, 0.75]), [16]],
      [
        encodeOsc("/s", ["text", { type: "b", value: bytesOf(1, 2, 3) }, { type: "h", value: 9 }]),
        [4],
      ],
      [encodeOscBundle([first, encodeOsc("/b", ["two"])]), [16, 16 + 4 + first.length]],
    ];
    for (const [packet, whole] of packets) {
      expect(decodeOsc(packet).length).toBeGreaterThan(0);
      for (let length = 0; length < packet.length; length++) {
        if (!whole.includes(length)) expect(decodeOsc(packet.subarray(0, length))).toEqual([]);
      }
    }
    expect(decodeOsc(packets[3][0].subarray(0, 16 + 4 + first.length))).toEqual([
      { address: "/a", args: [1] },
    ]);
  });

  test("gives nothing for arguments nobody announced, or tags it doesn't know", () => {
    const message = encodeOsc("/hydractrl/slot", [5]);
    expect(decodeOsc(new Uint8Array([...message, 0, 0, 0, 1]))).toEqual([]);
    expect(decodeOsc(new Uint8Array([...ascii("/a\0\0"), ...ascii(",z\0\0"), 0, 0, 0, 1]))).toEqual(
      [],
    );
  });

  test("gives nothing for a blob whose size would wrap around, whatever follows it", () => {
    const header = [...ascii("/a\0\0"), ...ascii(",bi\0")];
    for (const size of [0x7fffffff, 0x7ffffffe, 0x7ffffffd, 0x7ffffffc, 0x80000000, 0xfffffffc]) {
      const bytes = [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255];
      expect(decodeOsc(new Uint8Array([...header, ...bytes, 0, 0, 0, 1]))).toEqual([]);
      expect(decodeOsc(new Uint8Array([...header, ...bytes, 0, 0, 0, 1, 0, 0, 0, 2]))).toEqual([]);
    }
    // One whose padding alone runs past the end
    expect(decodeOsc(new Uint8Array([...header, 0, 0, 0, 5, 1, 2, 3, 4, 5, 0, 0, 0]))).toEqual([]);
  });

  test("gives nothing for a blob that claims more than there is, or less than nothing", () => {
    const header = [...ascii("/a\0\0"), ...ascii(",b\0\0")];
    expect(decodeOsc(new Uint8Array([...header, 0, 0, 0, 9, 1, 2, 3, 4]))).toEqual([]);
    expect(decodeOsc(new Uint8Array([...header, 0x7f, 0xff, 0xff, 0xff, 1, 2, 3, 4]))).toEqual([]);
    expect(decodeOsc(new Uint8Array([...header, 0xff, 0xff, 0xff, 0xff]))).toEqual([]);
  });

  test("gives nothing for a bundle with one bad packet, even beside good ones", () => {
    const good = encodeOsc("/hydractrl/blank");
    const bundle = encodeOscBundle([good, ascii("nope"), good]);
    expect(decodeOsc(bundle)).toEqual([]);
    // A size that reaches past the end, and a negative one
    const oversized = encodeOscBundle([good]);
    oversized.set([0, 0, 1, 0], 16);
    expect(decodeOsc(oversized)).toEqual([]);
    const negative = encodeOscBundle([good]);
    negative.set([0xff, 0xff, 0xff, 0xf0], 16);
    expect(decodeOsc(negative)).toEqual([]);
    expect(decodeOsc(new Uint8Array([...encodeOscBundle([good]), 0, 0]))).toEqual([]);
  });

  test("refuses bundles nested deeper than anything sends", () => {
    const nest = (depth: number) => {
      let packet = encodeOsc("/deep", [1]);
      for (let level = 0; level < depth; level++) packet = encodeOscBundle([packet]);
      return packet;
    };
    expect(decodeOsc(nest(MAX_BUNDLE_DEPTH))).toEqual([{ address: "/deep", args: [1] }]);
    expect(decodeOsc(nest(MAX_BUNDLE_DEPTH + 1))).toEqual([]);
    expect(decodeOsc(nest(2000))).toEqual([]);
  });

  test("never throws, whatever the bytes", () => {
    // A small generator with a fixed seed: the same bytes on every run
    let seed = 0x2f6e2b1;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const samples = [
      encodeOsc("/hydractrl/slot", [1, 5]),
      encodeOsc("/s", ["text", { type: "b", value: bytesOf(1, 2, 3) }, 0.5, true, null]),
      encodeOsc("/b", [{ type: "b", value: bytesOf(1) }, 2, { type: "b", value: bytesOf() }, "x"]),
      encodeOscBundle([encodeOsc("/a", [1]), encodeOscBundle([encodeOsc("/b", ["two"])])]),
    ];
    const EDGES = [
      [0x7f, 0xff, 0xff, 0xff],
      [0x7f, 0xff, 0xff, 0xfd],
      [0x7f, 0xff, 0xff, 0xfc],
      [0x80, 0x00, 0x00, 0x00],
      [0xff, 0xff, 0xff, 0xff],
      [0xff, 0xff, 0xff, 0xfc],
      [0x00, 0x00, 0xff, 0xff],
    ];
    for (let round = 0; round < 5000; round++) {
      const noise = new Uint8Array(Math.floor(random() * 64));
      for (let index = 0; index < noise.length; index++) noise[index] = Math.floor(random() * 256);
      expect(Array.isArray(decodeOsc(noise))).toBe(true);

      // A real packet with a few of its bytes changed
      const packet = samples[round % samples.length].slice();
      for (let flips = 0; flips < 3; flips++) {
        packet[Math.floor(random() * packet.length)] = Math.floor(random() * 256);
      }
      for (const message of decodeOsc(packet)) {
        expect(typeof message.address).toBe("string");
        expect(Array.isArray(message.args)).toBe(true);
      }

      // And with a size at the edge of what four bytes hold, wherever a size may sit
      const edged = samples[round % samples.length].slice();
      const edge = EDGES[Math.floor(random() * EDGES.length)];
      edged.set(edge, 4 * Math.floor((random() * (edged.length - 3)) / 4));
      expect(Array.isArray(decodeOsc(edged))).toBe(true);
    }
  });
});
