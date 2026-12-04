#!/usr/bin/env bun
/**
 * Build Ableton Link's C API (abl_link) as a shared library for the server,
 * which loads it with bun:ffi (src/server/link). Fetches Link's sources at a
 * pinned release into native/link/src the first time, then builds with CMake.
 *
 *   bun run build:link                      # for this computer, into native/link/out
 *   bun scripts/build-link.js --platform darwin --arch x64 --out <dir>
 *
 * Needs git, CMake and a C++17 compiler (Xcode's command line tools, Visual
 * Studio's C++ workload, or g++).
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { linkLibraryName } from "../src/server/link/library.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, "..");
export const NATIVE_DIR = join(REPO_ROOT, "native", "link");
export const DEFAULT_OUT = join(NATIVE_DIR, "out");

/** The Link release the app is built with: its tag, and the commit it must name. */
export const LINK_RELEASE = Object.freeze({
  repository: "https://github.com/Ableton/link.git",
  tag: "Link-4.1.1",
  commit: "5ba907ae027a8c2ec8824463e37296dcefc5e9be",
});
/** Link's license, as it is shipped next to the library. */
export const LINK_LICENSE_NAME = "ableton-link-LICENSE.md";
/** The oldest macOS the desktop app runs on (desktop/electron-builder.yml). */
export const MACOS_DEPLOYMENT_TARGET = "11.0";

const CMAKE_ARCHES = Object.freeze({
  darwin: { arm64: "arm64", x64: "x86_64" },
  win32: { x64: "x64", arm64: "ARM64" },
});

export function parseArgs(argv) {
  const options = { platform: process.platform, arch: process.arch, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--platform") options.platform = argv[++i];
    else if (arg === "--arch") options.arch = argv[++i];
    else if (arg === "--out") options.out = resolve(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

/** CMake's configure arguments for a target platform and architecture. */
export function cmakeConfigureArgs({ platform, arch, sourceDir, buildDir, linkDir }) {
  const args = ["-S", sourceDir, "-B", buildDir, `-DLINK_SOURCE_DIR=${linkDir}`];
  args.push("-DCMAKE_BUILD_TYPE=Release");
  if (platform === "darwin") {
    const cmakeArch = CMAKE_ARCHES.darwin[arch];
    if (!cmakeArch) throw new Error(`no macOS architecture for ${arch}`);
    args.push(`-DCMAKE_OSX_ARCHITECTURES=${cmakeArch}`);
    args.push(`-DCMAKE_OSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`);
  } else if (platform === "win32") {
    const cmakeArch = CMAKE_ARCHES.win32[arch];
    if (!cmakeArch) throw new Error(`no Windows architecture for ${arch}`);
    args.push("-A", cmakeArch);
  } else if (arch !== process.arch) {
    throw new Error(`can't build Link for ${platform}-${arch} on ${process.arch}`);
  }
  return args;
}

/** The first file with this name under a folder (CMake's output folder differs per generator). */
export function findFile(dir, name, fs = { existsSync, readdirSync, statSync }) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir)) {
    const path = join(dir, entry);
    if (entry === name) return path;
    if (fs.statSync(path).isDirectory()) {
      const found = findFile(path, name, fs);
      if (found) return found;
    }
  }
  return null;
}

/** Link's sources at the pinned release, fetched once. */
export function fetchLink({
  dir = join(NATIVE_DIR, "src", LINK_RELEASE.tag),
  exec = execFileSync,
  fs = { existsSync, rmSync },
  log = () => {},
} = {}) {
  const head = () =>
    exec("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).toString().trim();
  const ready = () =>
    fs.existsSync(join(dir, "AbletonLinkConfig.cmake")) &&
    fs.existsSync(join(dir, "modules", "asio-standalone", "asio", "include"));
  if (ready() && head() === LINK_RELEASE.commit) return dir;

  log(`fetching Ableton Link ${LINK_RELEASE.tag}`);
  fs.rmSync(dir, { recursive: true, force: true });
  exec(
    "git",
    [
      "-c",
      "advice.detachedHead=false",
      "clone",
      "--quiet",
      "--depth",
      "1",
      "--branch",
      LINK_RELEASE.tag,
      "--recurse-submodules",
      "--shallow-submodules",
      LINK_RELEASE.repository,
      dir,
    ],
    { stdio: "inherit" },
  );
  const commit = head();
  if (commit !== LINK_RELEASE.commit) {
    throw new Error(
      `${LINK_RELEASE.tag} is at ${commit}, not ${LINK_RELEASE.commit}: the tag moved, check it before building with it`,
    );
  }
  return dir;
}

/** Build the library for a platform and architecture and copy it into `out`. */
export function buildLink({
  platform = process.platform,
  arch = process.arch,
  out = DEFAULT_OUT,
  exec = execFileSync,
  fs = { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync },
  log = (message) => console.log(`[build-link] ${message}`),
} = {}) {
  const name = linkLibraryName(platform);
  const linkDir = fetchLink({ exec, fs, log });
  const buildDir = join(NATIVE_DIR, "build", `${platform}-${arch}`);
  log(`building ${name} for ${platform}-${arch}`);
  exec("cmake", cmakeConfigureArgs({ platform, arch, sourceDir: NATIVE_DIR, buildDir, linkDir }), {
    stdio: "inherit",
  });
  exec("cmake", ["--build", buildDir, "--config", "Release", "--parallel"], { stdio: "inherit" });
  const built = findFile(buildDir, name, fs);
  if (!built) throw new Error(`CMake built no ${name} in ${buildDir}`);
  fs.mkdirSync(out, { recursive: true });
  const target = join(out, name);
  fs.copyFileSync(built, target);
  // Link is GPL v2 or later: its license goes wherever it does
  fs.copyFileSync(join(linkDir, "LICENSE.md"), join(out, LINK_LICENSE_NAME));
  log(`${name} is in ${out}`);
  return target;
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    buildLink(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(`[build-link] ${error.message}`);
    process.exit(1);
  }
}
