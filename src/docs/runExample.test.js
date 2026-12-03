import { describe, expect, test } from "bun:test";

import { exampleNeeds, previewAudio, runExample } from "./runExample.js";

describe("running a docs example in the preview", () => {
  test("uses the preview's hydra and reads its time live", () => {
    const seen = [];
    const synth = { time: 1, osc: (f) => ({ out: () => seen.push(f) }) };
    expect(runExample("osc(() => time * 2).out()", synth)).toEqual({ success: true });
    synth.time = 5;
    expect(seen[0]()).toBe(10);
  });

  test("sets the preview's speed and update, not the sketch's", () => {
    const synth = { speed: 1, update: null };
    globalThis.speed = 1;
    runExample("speed = 3\nupdate = () => 1", synth);
    expect(synth.speed).toBe(3);
    expect(typeof synth.update).toBe("function");
    expect(globalThis.speed).toBe(1);
    globalThis.speed = undefined;
  });

  test("reports a mistake instead of throwing", () => {
    expect(runExample("osc(", {})).toMatchObject({ success: false });
    expect(runExample("nope()", {}).message).toContain("nope");
  });

  test("hears the sketch's sound but keeps its audio settings to itself", () => {
    const sketch = { fft: [0.5, 0.25], bins: 2, setBins: () => {} };
    const a = previewAudio(() => sketch);
    let read = null;
    runExample("a.setBins(8)\nread = a.fft[0]", {
      a,
      set read(v) {
        read = v;
      },
    });
    expect(read).toBe(0.5);
    expect(a.bins).toBe(8);
    expect(sketch.bins).toBe(2);
  });

  test("has as many bands as the example asked for, silent past the sketch's", () => {
    const a = previewAudio(() => ({ fft: [0.5, 0.25] }));
    expect(Array.from(a.fft)).toEqual([0.5, 0.25]);
    a.setBins(4);
    expect(Array.from(a.fft)).toEqual([0.5, 0.25, 0, 0]);
    a.reset();
    expect(Array.from(a.fft)).toEqual([0.5, 0.25]);
  });

  test("is quiet when the sketch has no sound", () => {
    expect(Array.from(previewAudio(() => undefined).fft)).toEqual([0, 0, 0, 0]);
  });

  test("says when an example needs a camera, a screen or a file", () => {
    expect(exampleNeeds("s0.initCam()\nsrc(s0).out()")).toBe("camera");
    expect(exampleNeeds("s1.initScreen()")).toBe("screen");
    expect(exampleNeeds('s0.initVideo("/media/clip.mp4")')).toBe("video");
    expect(exampleNeeds('s0.initImage("/assets/img/x.png")')).toBe("image");
    expect(exampleNeeds("s0.init({ src: canvas })")).toBe("element");
    expect(exampleNeeds("osc().out()")).toBeNull();
  });
});
