#!/usr/bin/env bash
# Ableton Link spike: build both routes, then run an N-API peer and an FFI peer
# side by side from source, compiled, and (macOS) signed as the app signs its
# server. See README.md. Needs Bun, Node, a C++ compiler and CMake.
set -uo pipefail
cd "$(dirname "$0")"

case "$(uname -s)" in
  Darwin) LIB=libabl_link.dylib EXE="" ;;
  Linux) LIB=libabl_link.so EXE="" ;;
  *) LIB=abl_link.dll EXE=.exe ;;
esac

status=0
summary() {
  echo "$1"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $1" >> "$GITHUB_STEP_SUMMARY"; fi
}
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "### $(uname -s) $(uname -m), Bun $(bun --version)" >> "$GITHUB_STEP_SUMMARY"
fi

rm -rf vendor out logs build build-c bin
mkdir -p vendor out logs bin

# Link's sources, as bundled by the binding's package (without its prebuilt binary)
(cd vendor && npm pack @ktamas77/abletonlink@1.2.3 --silent > /dev/null &&
  tar xzf ktamas77-abletonlink-1.2.3.tgz && rm -rf package/build)

# N-API route: the binding, with our binding.gyp
napi=no
npm install --no-save --no-package-lock node-addon-api@8 node-gyp@latest > logs/npm.log 2>&1
if npx node-gyp rebuild > logs/node-gyp.log 2>&1; then
  cp build/Release/abletonlink.node out/
  napi=yes
  summary "built the N-API addon ($(du -k out/abletonlink.node | cut -f1) KB)"
else
  status=1
  summary "FAIL building the N-API addon (logs/node-gyp.log)"
  tail -40 logs/node-gyp.log
fi

# FFI route: Link's C API as a shared library
ffi=no
if cmake -S . -B build-c -DCMAKE_BUILD_TYPE=Release > logs/cmake.log 2>&1 &&
  cmake --build build-c --config Release >> logs/cmake.log 2>&1; then
  built=$(find build-c -name "$LIB" | head -1)
  if [ -n "$built" ]; then
    cp "$built" out/
    ffi=yes
    summary "built $LIB ($(du -k "out/$LIB" | cut -f1) KB)"
  fi
fi
if [ "$ffi" = no ]; then
  status=1
  summary "FAIL building $LIB (logs/cmake.log)"
  tail -40 logs/cmake.log
fi
printf 'import path from "./out/%s" with { type: "file" };\nexport default path;\n' "$LIB" > lib-path.js

# One peer that keeps the tempo, one that joins later and changes it
run_pair() {
  local label=$1 a=$2 b=$3
  $a A 120 -1 0 12000 > "logs/$label-a.log" 2> "logs/$label-a.err" &
  local pid=$!
  sleep 1
  $b B 90 3000 133 9000 > "logs/$label-b.log" 2> "logs/$label-b.err"
  wait "$pid"
  bun compare.js "$label" "logs/$label-a.log" "logs/$label-b.log" || {
    status=1
    tail -5 "logs/$label-a.err" "logs/$label-b.err"
  }
}

# Each route against the other where both built, else against itself
a_route=napi b_route=ffi
[ "$napi" = no ] && a_route=ffi
[ "$ffi" = no ] && b_route=napi
if [ "$napi" = no ] && [ "$ffi" = no ]; then
  summary "nothing to run"
  exit 1
fi

run_pair source "bun $a_route-peer.js" "bun $b_route-peer.js"

# Compiled, the way the server ships, and run from an empty folder
isolated=$(mktemp -d)
for route in $(printf '%s\n' "$a_route" "$b_route" | sort -u); do
  if bun build --compile "$route-peer.js" --outfile "bin/$route-peer$EXE" > "logs/compile-$route.log" 2>&1; then
    cp "bin/$route-peer$EXE" "$isolated/"
  else
    status=1
    summary "FAIL compiling the $route peer (logs/compile-$route.log)"
  fi
done
run_pair compiled "$isolated/$a_route-peer$EXE" "$isolated/$b_route-peer$EXE"

# macOS: signed as the desktop app signs its server, hardened runtime and all
if [ "$(uname -s)" = Darwin ]; then
  entitlements=../../desktop/resources/entitlements.mac.inherit.plist
  for binary in "$isolated"/*-peer; do
    codesign --force --sign - --options runtime --entitlements "$entitlements" "$binary" \
      >> logs/codesign.log 2>&1 || status=1
  done
  run_pair signed "$isolated/$a_route-peer" "$isolated/$b_route-peer"
fi

exit "$status"
