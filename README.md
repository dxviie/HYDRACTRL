![HYDRACTRL screenshot](./public/site/hydractrl-preview.jpg)

# HYDRACTRL

[![CI](https://github.com/dxviie/HYDRACTRL/actions/workflows/ci.yml/badge.svg)](https://github.com/dxviie/HYDRACTRL/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/dxviie/HYDRACTRL?label=desktop%20app)](https://github.com/dxviie/HYDRACTRL/releases/latest)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue)](./LICENSE)

A performance wrapper around [hydra](https://hydra.ojack.xyz/) for live visuals — for the moments where you don't necessarily want to be coding.

**[Open it in your browser](https://hydractrl.d17e.dev/app)** · **[Download the desktop app](https://hydractrl.d17e.dev/#download)** · [Website](https://hydractrl.d17e.dev/) · [Roadmap](https://hydractrl.d17e.dev/#roadmap) · [Changelog](./CHANGELOG.md) · [Plugin docs](./docs/PLUGINS.md)

## Browser or desktop

HYDRACTRL comes in two flavours with the same interface, scenes and shortcuts:

| | Browser | Desktop app |
| --- | --- | --- |
| Where | [hydractrl.d17e.dev/app](https://hydractrl.d17e.dev/app), nothing to install | macOS 11+ (Apple Silicon or Intel) and Windows 10/11 (64-bit), [download](https://hydractrl.d17e.dev/#download) |
| Editor, 64 scenes, XY pad, docs, audio reactivity | Yes | Yes |
| MIDI (Korg nanoPAD2) | Chrome and Edge | Yes |
| Syphon (macOS) / Spout (Windows) output | No | Yes, 720p to 4K, 24 to 120 fps, optional alpha |
| Images and videos dropped on the editor | No | Yes, from a media folder |
| Remote control over OSC, sequencing from [oscseq](https://github.com/dxviie/OSCTRL) | Only on a server you run yourself | Yes, a switch in the settings |

The desktop app is an Electron shell around the same interface, with a live
Syphon or Spout feed of your visuals for Resolume, MadMapper, VDMX,
TouchDesigner, OBS and the like. See [desktop/README.md](./desktop/README.md)
for how it works and how to build it.

## Features

- **Scene management** — store and recall up to 64 scenes (4 banks × 16 slots) with thumbnail previews
- **MIDI integration** — built for the Korg nanoPAD2, including its XY pad with a small physics engine for expressive control (mouse works too)
- **Advanced code editor** — CodeMirror 6 with Hydra syntax highlighting, code completion, multiple themes and error reporting
- **Setup code tab** — code that runs before each sketch, for audio settings and globals
- **Audio reactivity** — Hydra's `a.fft` data out of the box, from the audio input you choose in the system panel (the outputs listen to the same one), guarded by an audio watchdog that logs dropouts and auto-resumes suspended audio
- **BPM widget with tap tempo and Ableton Link** — tap the beat (or `Alt/⌥ + T`) and hydra's arrays step on it, on every output, over the sketch's own `bpm`; in the desktop app, LINK joins the Ableton Link session on your network and follows its tempo and bar
- **Built-in Hydra documentation** — always at hand while coding
- **Hydra extensions** — browse the community's [extensions, libraries and examples](https://github.com/hydra-synth/hydra-extensions) in the docs panel, try their examples in a sandboxed preview and add one to your sketch or setup code with a click; `loadScript(` in the editor offers them by name, and the functions of the ones you load are suggested with their parameters
- **Code overlay** — show your code over the visuals as you type it, on the outputs too (the desktop app's Syphon/Spout output, `/output` pages, the breakout window): set in Fira Code with ligatures and subtle syntax colors, with the cursor, a mark for running or edited, marks on the lines not run yet, the run flash and the scenes and slots, in its own blend mode and opacity
- **Breakout view** — send visuals to a second window at a precise size for projections or recordings ([OBS](https://obsproject.com/) and [NDI](https://ndi.video/) work great)
- **Desktop app with Syphon/Spout output** — share your visuals with Resolume, MadMapper, VDMX, TouchDesigner or OBS as a GPU texture, plus a chrome-less `/output` page for OBS and TouchDesigner browser sources (see below)
- **Your own images and videos** — drop them on the editor in the desktop app, which copies them into its media folder and writes the line that loads them (see below)
- **Remote control over OSC** — other programs choose slots and scenes, blank the output, move the XY pad and set the tempo, over OSC or a WebSocket, and can't send code; [oscseq](https://github.com/dxviie/OSCTRL) sequences your slots this way, next to Resolume's clips (see below)
- **Import/export banks** — save and share entire scene banks as JSON
- **Share sketches as URLs** — `Alt/⌥ + U` copies a link with your sketch encoded in it
- **Plugin system** — new features are isolated plugins; write your own (see below)

## Keyboard Shortcuts

| Shortcut | Function |
| --- | --- |
| `Ctrl/⌘ + `` ` `` | Hide the UI; pressed again, show or hide the code over the visuals; a third time, bring the UI back (works on any keyboard layout) |
| `Esc` | Bring back the hidden UI |
| `Ctrl/⌘ + Enter` | Run the current code |
| `Ctrl/⌘ + S` | Save code to the active slot |
| `Ctrl/⌘ + Y` | Toggle auto-run |
| `Alt/⌥ + U` | Copy the current sketch as a shareable URL |
| `Alt/⌥ + T` | Tap the tempo (BPM widget) |
| `Alt/⌥ + 0-9 / A-F` | Select slot 1-16 (HEX) in the current bank |
| `Alt/⌥ + ←/→` | Cycle between banks (when no MIDI device is connected) |
| `Alt/⌥ + X` | Export scene bank |
| `Alt/⌥ + I` | Import scene bank |

## Quick Start

### Requirements:

- [bun](https://bun.sh/)

```bash
# Install dependencies
bun install

# Build the bundles and start the server (it restarts when server code changes)
bun dev
```

After changing the interface or the landing page (`src/client`, `src/site`),
run `bun run build` and reload the page.

Then open http://localhost:3000 in your browser. A local server opens straight
into the interface (at `/` and `/app`); the landing page of the hosted site is
at http://localhost:3000/index.html.

## The website

[hydractrl.d17e.dev](https://hydractrl.d17e.dev/) is a static
[Cloudflare Pages](https://pages.cloudflare.com/) site built from `public/`
with `bun run build:production`:

| Path | File | What |
| --- | --- | --- |
| `/` | `public/index.html` | The landing page; its scripts live in `src/site/` and its media in `public/site/` |
| `/app` | `public/app.html` | The interface |
| `/output` | `public/output.html` | The chrome-less render head |

The landing page plays a few hydra sketches in the background
(`src/sketches.js`, which are also the interface's starter scenes), at reduced
resolution and frame rate, paused for people who prefer reduced motion. Links
shared before the landing page existed (`/#sketch=...`) are forwarded to
`/app`.

## Building a Standalone Executable

Create a portable executable that includes all dependencies:

```bash
# Build executable with assets
bun run build:exe:full
```

This creates:
- `hydractrl.XXX` - The standalone executable. XXX depends on the OS you're building on, e.g. will produce an exe file on Windows.
- `hydractrl-public/` - Directory containing web assets (the website's landing page and its media are left out)

Ableton Link isn't included out of the box: the executable, like `bun dev`,
has no LINK button unless it finds Link's library. To add it, run
`bun run build:link` (needs git, CMake and a C++ compiler) and copy the
library from `native/link/out` next to the executable
(`libabl_link.dylib` on macOS, `abl_link.dll` on Windows, `libabl_link.so`
on Linux). The desktop app ships with it. See
[native/link/README.md](./native/link/README.md).

### Local File Support

In the desktop app you drop images and videos on the editor instead, as
described in [Your own images and videos](#your-own-images-and-videos).

When using the executable, you can serve local images and videos by placing them in a `local-assets/` directory before building. These files will be available at `http://localhost:3000/filename.ext` in your hydra sketches:

```javascript
// Example usage in hydra
await s0.initImage("http://localhost:3000/my-image.jpg");
await s0.initImage("http://localhost:3000/subfolder/nested-image.png");
await s0.initVideo("http://localhost:3000/my-video.mp4");
```

Supported formats:
- **Images**: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.svg`, `.ico`
- **Videos**: `.mp4`, `.webm`, `.ogg`, `.avi`, `.mov`

## Sharing Sketches as URLs

Press `Alt/⌥ + U` to copy a link with your current sketch encoded in the URL.
Opening such a link loads and runs the sketch without touching the recipient's
saved banks — nothing is persisted unless they explicitly save it. Links
copied in the desktop app or on a local server point at the browser version,
so anyone can open them.

## Your own images and videos

In the desktop app, drop an image or a video on the editor. HYDRACTRL copies
it into its media folder and adds the line that loads it into a free source:

```javascript
s0.initVideo("/media/clip.mp4");
```

The line goes where you drop the file, or above the chain you drop it on, and
an empty sketch also gets `src(s0).out()`. The app's server serves the media
folder at `/media/`, so the Syphon or Spout output and any `/output` page play
the same file. Images can be PNG, JPG, GIF, WebP, AVIF, BMP or SVG, and videos
MP4, MOV, M4V, WebM or OGV. You choose the folder in the settings window; the
[desktop README](./desktop/README.md#images-and-videos) has the details.

A sketch keeps only the file's address, so a shared link or an exported bank
shows the image or video only on a computer with the same file in its media
folder. The browser version can't read files from your computer. It loads
images and videos from web addresses that allow it, such as
`s0.initImage("https://…")`. The standalone executable serves files from a
`local-assets/` folder, described under [Local File Support](#local-file-support).

## External Outputs (Syphon, Spout, OBS, TouchDesigner)

The quickest route to a Syphon or Spout source is the desktop app: one app
that runs the interface and shares the output. The pieces it builds on are
available to any setup:

The server exposes a chrome-less render head at
[http://localhost:3000/output](http://localhost:3000/output): one full-window
hydra instance, no panels. It follows the main UI live over a WebSocket: every
successful run, the XY-pad values (`nanoX`/`nanoY`) and the BPM widget's
tempo are mirrored to every connected output, and an output that connects later gets the current sketch
straight away. Audio reactivity (`a.fft`) comes from the output's own
audio input: the one chosen under AUDIO INPUT in the interface's system
panel when the output has an input of that name, the system default
otherwise.

Anything that can render a web page can be an output:

- **HYDRACTRL Desktop** — the standalone app: the full interface
  plus a **Syphon** (macOS) or **Spout** (Windows) output of your visuals with
  zero GPU copies, controlled from the Output menu. Each sketch renders once,
  on that output, and the interface shows the very frames it shares. See
  [desktop/README.md](./desktop/README.md).
- **OBS** — a Browser Source pointing at `/output`, then NDI, Spout or Syphon
  output plugins. Launch OBS with `--enable-media-stream` for microphone access.
- **TouchDesigner** — a Web Render TOP loading `/output`, then the NDI Out or
  Syphon Spout Out TOP.
- **A second browser window** on a projector, when a breakout window doesn't fit.

The page also runs a `#sketch=` share link on load, so it works on its own or
on a static host. The socket is open to anyone who can reach the server, like
the rest of the app, so keep it on a trusted network during shows.

## Remote control (OSC, oscseq)

Other programs can play HYDRACTRL: choose a slot or a scene, blank the
output, run the code again, move the XY pad and set or tap the tempo. They
can't send code. There are two ways in, on one port:

- **OSC over UDP**, for TouchOSC, Max for Live, TidalCycles, QLab and the
  like: `/hydractrl/slot 1 5` shows slot 5 of scene 1, `/hydractrl/xy 0.25 0.75`
  moves the XY pad, `/hydractrl/tempo/tap` taps the tempo.
- **A WebSocket** that also says which slots hold a sketch, with their
  thumbnails, which one is active and the tempo.
  [oscseq](https://github.com/dxviie/OSCTRL) uses it to show your slots as a
  row beside Resolume's layers and to sequence them on the same transport.

It is off until you switch it on. In the desktop app that is Settings ›
Remote control, where *Allow other devices on this network* lets in oscseq's
server on another computer or TouchOSC on a phone and shows the address to
enter there.
A server you start yourself takes `HYDRACTRL_REMOTE_PORT=3010`, with
`HYDRACTRL_REMOTE_HOST=0.0.0.0` for the network. The port is separate from
the interface's and takes nothing but these commands.
**[docs/REMOTE.md](./docs/REMOTE.md)** lists every command and message.

## Plugins

New features are built as plugins on a small plugin system with an event bus,
quota-safe storage and error isolation — a broken plugin can't take down a live
set. Much of the app itself runs as built-in plugins (see
`src/client/plugins/`): URL sketch sharing, the audio watchdog, the info
panel, the feedback panel, auto-run, slot advance on save, the breakout view,
output sync, the desktop app's output, mirror and media drop, the MIDI device
UI and the mobile UI.

Want to implement your own? **[Read the plugin documentation](./docs/PLUGINS.md)** —
it covers the plugin shape, the context object you get, and the events you can
listen to. Plugins can even be registered at runtime from the browser console
via `window.hydractrl.registerPlugin(...)`.

## Development

```bash
bun run lint   # Biome checks (enforced in CI)
bun test       # unit tests (enforced in CI)
bun run build  # build the interface and landing page bundles
bun run build:link  # Ableton Link's library for `bun dev` (needs git, CMake and a C++ compiler; see native/link/README.md)
```

Contributions are welcome. Bug reports and feature requests go in
[GitHub issues](https://github.com/dxviie/HYDRACTRL/issues); what's planned is
on the [roadmap](https://hydractrl.d17e.dev/#roadmap).

## Versions and releases

HYDRACTRL uses [semantic versioning](https://semver.org/), with one version
for the browser version and the desktop app; the About panel shows which one
you are running. Changes are listed in the [changelog](./CHANGELOG.md), and
[RELEASING.md](./RELEASING.md) describes how a release is cut: pushing a
`v1.2.3` tag builds the desktop app for macOS and Windows and publishes it on
the [releases page](https://github.com/dxviie/HYDRACTRL/releases), which the
website's download buttons point at. Work in progress is there too:
every branch has an experimental pre-release, signed but not finished,
for trying what's coming before it's released.

## Credits & License

Built on top of [Hydra](https://hydra.ojack.xyz/) by [Olivia Jack](https://ojack.xyz/),
with [Bun](https://bun.sh/), [CodeMirror 6](https://codemirror.net/) and the Web MIDI API.
Made with ❤️ by [D17E](https://www.d17e.dev).

Licensed under the [GNU AGPL v3](./LICENSE). The desktop app includes
[Ableton Link](https://github.com/Ableton/link), © Ableton AG, under the GNU GPL v2 or later.
