/**
 * Where the server finds Ableton Link's C API (abl_link), the shared library
 * scripts/build-link.js builds: next to the server binary in the desktop app
 * and the executable, in native/link/out when it runs from the sources, or
 * wherever HYDRACTRL_LINK_LIB says.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** The library's file name on a platform (process.platform's names). */
export function linkLibraryName(platform: string): string {
  if (platform === "darwin") return "libabl_link.dylib";
  if (platform === "win32") return "abl_link.dll";
  return "libabl_link.so";
}

export interface FindLinkLibraryOptions {
  platform?: string;
  /** HYDRACTRL_LINK_LIB: a path that wins over the others. */
  override?: string;
  /** The server binary's own path when it runs compiled, else null. */
  executable?: string | null;
  /** The repository's root when it runs from the sources. */
  repoRoot?: string;
  exists?: (path: string) => boolean;
}

/** The places to look, in order. */
export function linkLibraryCandidates({
  platform = process.platform,
  override,
  executable = null,
  repoRoot,
}: Omit<FindLinkLibraryOptions, "exists"> = {}): string[] {
  const name = linkLibraryName(platform);
  const candidates: string[] = [];
  if (override?.trim()) candidates.push(override.trim());
  if (executable) candidates.push(join(dirname(executable), name));
  if (repoRoot) candidates.push(join(repoRoot, "native", "link", "out", name));
  return candidates;
}

/** The library's path, or null when it isn't there (Link is then unavailable). */
export function findLinkLibrary({ exists = existsSync, ...options }: FindLinkLibraryOptions = {}) {
  return linkLibraryCandidates(options).find((path) => exists(path)) ?? null;
}
