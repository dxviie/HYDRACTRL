# Ableton Link spike (throwaway)

Answers one question before HYDRACTRL builds on it: can the Bun server join an
Ableton Link session on macOS and Windows, the way it ships (a `bun build
--compile` binary, signed with the desktop app's entitlements on macOS)?

Two routes are tried, each as a Link peer that reads Link's state on a timer
(no callbacks from Link's thread into JavaScript):

- **N-API**: the binding of `@ktamas77/abletonlink` 1.2.3 (its bundled Link
  sources), built with a corrected `binding.gyp` (per-platform defines, C++17).
- **FFI**: Link's own C API (`abl_link`, in the same sources) as a shared
  library, loaded with `bun:ffi`.

`run.sh` builds both, then runs an N-API peer and an FFI peer side by side:
from source, then compiled and copied to an empty folder, then (macOS)
re-signed with the hardened runtime and the desktop app's entitlements. Each
time the second peer changes the tempo, and `compare.js` checks that they see
each other, share the tempo and agree on where the bar starts.

The workflow is `.github/workflows/link-spike.yml`. Nothing here ships; the
branch goes once the answer is in.
