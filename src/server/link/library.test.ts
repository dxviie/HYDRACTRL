import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { findLinkLibrary, linkLibraryCandidates, linkLibraryName } from "./library";

describe("linkLibraryName", () => {
  test("names the library the way each platform's CMake builds it", () => {
    expect(linkLibraryName("darwin")).toBe("libabl_link.dylib");
    expect(linkLibraryName("win32")).toBe("abl_link.dll");
    expect(linkLibraryName("linux")).toBe("libabl_link.so");
  });
});

describe("findLinkLibrary", () => {
  const options = {
    platform: "darwin",
    executable: join("/app", "server", "hydractrl"),
    repoRoot: "/repo",
  };

  test("looks at the override, then next to the binary, then in the repository", () => {
    expect(linkLibraryCandidates({ ...options, override: " /custom/link.dylib " })).toEqual([
      "/custom/link.dylib",
      join("/app", "server", "libabl_link.dylib"),
      join("/repo", "native", "link", "out", "libabl_link.dylib"),
    ]);
    expect(linkLibraryCandidates({ platform: "win32", repoRoot: "/repo" })).toEqual([
      join("/repo", "native", "link", "out", "abl_link.dll"),
    ]);
  });

  test("answers the first that exists, or null", () => {
    const there = join("/repo", "native", "link", "out", "libabl_link.dylib");
    expect(findLinkLibrary({ ...options, exists: (path) => path === there })).toBe(there);
    expect(findLinkLibrary({ ...options, exists: () => false })).toBe(null);
  });
});
