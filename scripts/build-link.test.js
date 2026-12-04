import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import {
  DEFAULT_OUT,
  LINK_LICENSE_NAME,
  LINK_RELEASE,
  MACOS_DEPLOYMENT_TARGET,
  buildLink,
  cmakeConfigureArgs,
  fetchLink,
  findFile,
  parseArgs,
} from "./build-link.js";

describe("parseArgs", () => {
  test("defaults to this computer and native/link/out", () => {
    expect(parseArgs([])).toEqual({
      platform: process.platform,
      arch: process.arch,
      out: DEFAULT_OUT,
    });
    expect(parseArgs(["--platform", "darwin", "--arch", "x64", "--out", "/tmp/o"])).toEqual({
      platform: "darwin",
      arch: "x64",
      out: resolve("/tmp/o"),
    });
    expect(() => parseArgs(["--fast"])).toThrow("unknown argument");
  });
});

describe("cmakeConfigureArgs", () => {
  const dirs = { sourceDir: "/n", buildDir: "/b", linkDir: "/l" };

  test("targets the Mac's architecture and the app's oldest macOS", () => {
    const args = cmakeConfigureArgs({ platform: "darwin", arch: "x64", ...dirs });
    expect(args).toContain("-DCMAKE_OSX_ARCHITECTURES=x86_64");
    expect(args).toContain(`-DCMAKE_OSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`);
    expect(args).toContain("-DLINK_SOURCE_DIR=/l");
    expect(cmakeConfigureArgs({ platform: "darwin", arch: "arm64", ...dirs })).toContain(
      "-DCMAKE_OSX_ARCHITECTURES=arm64",
    );
  });

  test("picks Visual Studio's platform on Windows", () => {
    const args = cmakeConfigureArgs({ platform: "win32", arch: "x64", ...dirs });
    expect(args.slice(args.indexOf("-A"), args.indexOf("-A") + 2)).toEqual(["-A", "x64"]);
    expect(() => cmakeConfigureArgs({ platform: "win32", arch: "ia32", ...dirs })).toThrow();
  });
});

describe("findFile", () => {
  test("finds the library wherever the generator put it", () => {
    const tree = { "/b": ["CMakeFiles", "Release"], "/b/Release": ["abl_link.dll"] };
    const fs = {
      existsSync: (path) => path in tree || path.endsWith(".dll"),
      readdirSync: (path) => tree[path.replaceAll("\\", "/")] ?? [],
      statSync: (path) => ({ isDirectory: () => path.replaceAll("\\", "/") in tree }),
    };
    tree["/b/CMakeFiles"] = [];
    expect(findFile("/b", "abl_link.dll", fs)).toBe(join("/b", "Release", "abl_link.dll"));
    expect(findFile("/b", "libabl_link.so", fs)).toBe(null);
  });
});

describe("fetchLink", () => {
  test("clones the pinned release once, and refuses a tag that moved", () => {
    const calls = [];
    let head = LINK_RELEASE.commit;
    let fetched = false;
    const exec = (file, args) => {
      calls.push([file, ...args]);
      if (args.includes("clone")) fetched = true;
      return head;
    };
    const fs = { existsSync: () => fetched, rmSync: () => {} };
    expect(fetchLink({ dir: "/src", exec, fs })).toBe("/src");
    const clone = calls.find((call) => call.includes("clone"));
    expect(clone).toContain(LINK_RELEASE.tag);
    expect(clone).toContain("--recurse-submodules");

    calls.length = 0;
    fetchLink({ dir: "/src", exec, fs });
    expect(calls.some((call) => call.includes("clone"))).toBe(false);

    fetched = false;
    head = "0000000";
    expect(() => fetchLink({ dir: "/src", exec, fs })).toThrow("the tag moved");
  });
});

describe("buildLink", () => {
  test("configures, builds and copies the library out", () => {
    const calls = [];
    const fs = {
      copyFileSync: (from, to) => calls.push(["copy", from, to]),
      existsSync: () => true,
      mkdirSync: () => {},
      readdirSync: () => ["libabl_link.dylib"],
      rmSync: () => {},
      statSync: () => ({ isDirectory: () => false }),
    };
    const exec = (file, args) => {
      calls.push([file, ...args]);
      return LINK_RELEASE.commit;
    };
    const target = buildLink({
      platform: "darwin",
      arch: "arm64",
      out: "/out",
      exec,
      fs,
      log() {},
    });
    expect(target).toBe(join("/out", "libabl_link.dylib"));
    const cmake = calls.filter((call) => call[0] === "cmake");
    expect(cmake).toHaveLength(2);
    expect(cmake[1]).toContain("--build");
    const copies = calls.filter((call) => call[0] === "copy").map((call) => call[2]);
    expect(copies).toEqual([join("/out", "libabl_link.dylib"), join("/out", LINK_LICENSE_NAME)]);
  });
});
