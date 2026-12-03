import { describe, expect, test } from "bun:test";

import {
  explainMediaError,
  mediaUrlOf,
  missingFileMessage,
  watchMediaRequest,
} from "./sourceCheck.js";

const named = (name) => Object.assign(new Error(`${name} happened`), { name });

describe("why an example can't show", () => {
  test("names the file it opens", () => {
    expect(mediaUrlOf('s0.initVideo("/media/clip.mp4")\nsrc(s0).out()')).toBe("/media/clip.mp4");
    expect(mediaUrlOf("s1.initImage('/assets/img/logo.png')")).toBe("/assets/img/logo.png");
    expect(mediaUrlOf("s0.initCam()")).toBeNull();
  });

  test("says a refused camera or screen in words to act on", () => {
    expect(explainMediaError("camera", named("NotAllowedError"))).toBe(
      "camera blocked: allow it in the browser's site settings",
    );
    expect(explainMediaError("screen", named("NotAllowedError"))).toBe(
      "screen sharing was cancelled or blocked",
    );
    expect(explainMediaError("camera", named("NotFoundError"))).toBe("no camera found");
    expect(explainMediaError("camera", named("NotReadableError"))).toBe(
      "the camera is busy in another app",
    );
    expect(explainMediaError("camera", named("Weird"))).toBe("no camera: Weird happened");
  });

  test("points a missing media file to the media folder", () => {
    expect(missingFileMessage("video", "/media/clip.mp4", 404)).toBe(
      "no video at /media/clip.mp4 (404): put one in your media folder (desktop app), or change the address",
    );
    expect(missingFileMessage("image", "/a.png")).toBe("no picture at /a.png");
  });
});

describe("watching the example's camera request", () => {
  const devices = (answer) => ({
    getUserMedia: (constraints) =>
      constraints.video ? answer() : Promise.resolve({ audio: true }),
  });

  test("hears the browser say no, and puts the original back", async () => {
    const md = devices(() => Promise.reject(named("NotAllowedError")));
    const original = md.getUserMedia;
    const watch = watchMediaRequest(md, "getUserMedia", (c) => Boolean(c?.video));
    await md.getUserMedia({ audio: true }); // the listener's microphone: not ours
    expect(md.getUserMedia).not.toBe(original);
    await md.getUserMedia({ video: true }).catch(() => {});
    expect(md.getUserMedia).toBe(original);
    const answer = await watch.outcome;
    expect(answer.success).toBe(false);
    expect(answer.error.name).toBe("NotAllowedError");
  });

  test("hears the browser say yes", async () => {
    const md = devices(() => Promise.resolve({ video: true }));
    const watch = watchMediaRequest(md, "getUserMedia", (c) => Boolean(c?.video));
    await md.getUserMedia({ video: true });
    expect(await watch.outcome).toEqual({ success: true });
  });

  test("gives up quietly when no request comes, or when stopped", async () => {
    const md = devices(() => Promise.resolve({}));
    const original = md.getUserMedia;
    expect(await watchMediaRequest(md, "getUserMedia", () => true, { timeout: 5 }).outcome).toBe(
      null,
    );
    expect(md.getUserMedia).toBe(original);
    const watch = watchMediaRequest(md, "getUserMedia", () => true);
    watch.stop();
    expect(await watch.outcome).toBe(null);
    expect(md.getUserMedia).toBe(original);
  });

  test("leaves a request it can't watch to the caller", async () => {
    const watch = watchMediaRequest({}, "getDisplayMedia", () => true);
    expect(watch.available).toBe(false);
    expect(await watch.outcome).toBe(null);
  });
});
