# HYDRACTRL Desktop

The standalone HYDRACTRL app: the full live-coding interface plus a
**Syphon** (macOS) or **Spout** (Windows) output of your visuals, in one
package. Open it, and your set shows up as a video source in Resolume,
MadMapper, VDMX, TouchDesigner, OBS and anything else that speaks Syphon or
Spout, with zero GPU copies and no latency worth mentioning.

Verified on a Mac Studio M4 Max at 1080p and 4K, steady 60 fps into Resolume,
and on Windows with Spout into Resolume on a Dell XPS laptop.

## How it works

The app is an Electron shell around the regular HYDRACTRL server:

- It starts the bundled HYDRACTRL server (the same single-file Bun binary
  `bun run build:exe` produces) and shows the interface in its window.
- It renders the chrome-less `/output` page in a second, offscreen window
  using Electron's GPU shared-texture mode, and
  [texture-bridge](https://github.com/naporin0624/electron-texture-bridge)
  publishes every frame as a Syphon server or Spout sender.
- Every sketch renders once, on that output, and the interface shows the
  output's own frames: the app forwards each frame it shares to the
  interface window, zero-copy, where it is drawn in place of the interface's
  own hydra canvas, letterboxed to the output's shape. What you see is what
  your VJ software gets. The interface's hydra instance rests meanwhile.
- Sketches run on the output itself (`/output?primary`), which answers with
  the result over the server's WebSocket, so errors still show in the
  editor. A sketch with an error never reaches the output: it keeps playing
  the last sketch that worked. Slot changes and XY-pad moves follow the same
  way, and audio reactivity (`a.fft`) listens to the audio input chosen
  under AUDIO INPUT in the interface's system panel.
- When the output is stopped or restarting, or its frames stop coming, the
  interface renders on its own again with the last sketch that worked, and
  switches back once the output runs.
- The output window gets the same frames, forwarded the same way, and shows
  them with nothing on top: in a window of its own, or fullscreen on a
  display of your choice, such as a projector on HDMI.

Everything the web version does still works: MIDI, the breakout window,
`s0.initCam()` and `s0.initScreen()`. Your own images and videos come from the
media folder (see [Images and videos](#images-and-videos)).

## Install and run

Download the build for your machine from
[hydractrl.d17e.dev](https://hydractrl.d17e.dev/#download) or the
[releases page](https://github.com/dxviie/HYDRACTRL/releases/latest), or build
it yourself (below):

| Computer | File |
| --- | --- |
| Mac with Apple Silicon (M1 and later) | `HYDRACTRL-mac-arm64.dmg` |
| Mac with an Intel processor | `HYDRACTRL-mac-x64.dmg` |
| Windows 10 or 11, 64-bit | `HYDRACTRL-win-x64-setup.exe` |

- **macOS**: drag HYDRACTRL into Applications and open it. The app is
  signed and notarized by Apple, so macOS only asks once whether you meant to
  open an app from the internet.
- **Windows**: the installer isn't code-signed yet. When SmartScreen warns
  about an unrecognized app, click *More info*, then *Run anyway*.

To update, install the new version over the old one; settings and scenes
stay. The app's version is in its About box and in the interface's About
panel, and it matches the browser version's: see the
[changelog](../CHANGELOG.md).

On first launch macOS asks for microphone access. Allow it, or audio-reactive
sketches stay silent. `a.fft` listens to the system's default input until you
pick another under AUDIO INPUT in the system panel (expand it with the arrow
in its title bar): an audio interface, or a loopback device such as BlackHole
to react to what the computer plays. The output starts automatically and a source called
`HYDRACTRL` appears in your VJ software. The stats panel in the interface
shows the output state and live frame rate, with a Start/Stop button and a
shortcut to the settings.

### Output menu and settings

The **Output** menu (and the settings window, `Cmd/Ctrl+,`) controls:

| Setting | Notes |
| --- | --- |
| Start / Stop Output | `Cmd/Ctrl+Shift+O`. Also restarts on demand. |
| Resolution | 720p, 1080p, 1440p, 4K or a custom size. Applied live. |
| Frame rate | 24 to 120 fps. Changing it restarts the output. |
| Sender name | The name other apps see. Changing it restarts the output. |
| Output window | The frames being shared, with nothing on top: off, in a window, or fullscreen on one of the connected displays (see [Output window](#output-window)). Off by default. |
| Include alpha | Per-pixel alpha for overlay compositing. Off by default. |
| Show Code on Output | Draws your code over the visuals on the output as you type it, with the scenes and slots (Output menu only). Set its blend mode and opacity in the interface's system panel, under CODE OVERLAY. Off by default. |
| Start output at launch | On by default. |
| Allow network access | Lets OBS or TouchDesigner on another computer reach the server and its `/output` page. Off by default; applies on the next launch. |
| Remote control | Lets other programs choose slots and scenes, blank the output, move the XY pad and set the tempo, over OSC or from oscseq (settings window only; see [Remote control](#remote-control)). Off by default; applies at once. |

### Output window

**Output › Output Window** shows the output's own frames, the ones Resolume
or MadMapper receive, without anything on top: no text, no cursor, black
around the picture when its shape differs from the window's.

- **In a Window** opens a window you can move and resize. It comes back where
  you left it.
- **Fullscreen on …** fills one of the connected displays: a projector, a
  screen on HDMI, or your laptop's own. The display is remembered by its id
  and its name, so it is found again after a restart or when it is plugged
  into another port. While it isn't connected, the output window shows in a
  window instead, and goes back to fullscreen when the display returns.
- Press `Esc` on a fullscreen output window to bring it back to a window, and
  close it to switch it off. On the display the interface is on, the output
  window covers the interface and takes the keyboard, so `Esc` works there.
- **Match Output Resolution to …** sets the output's resolution to the
  display's, so every pixel of the output lands on one of the display's.
  Choosing a display never changes the resolution by itself: that is what
  your other apps receive too.
- On macOS the window floats above the menu bar and the Dock of its display
  rather than taking a fullscreen Space of its own, so the other displays
  stay as they are and it stays up while another app is in front. On
  Windows it uses the system's fullscreen on the chosen monitor.
- It needs the output: on Linux there is none. While the output is stopped,
  the window stays black.

It replaces the preview window earlier versions had: if that was on, the
output window opens in a window.

Settings live in the app's data folder (`Application Support/HYDRACTRL` on
macOS, `%APPDATA%\HYDRACTRL` on Windows) next to the log file, which the
settings window and the Help menu can open for you.

### Images and videos

Drop an image or a video on the editor to use it in a sketch. HYDRACTRL
copies the file into its media folder and adds a line that loads it into the
first free source:

```js
s1.initVideo("/media/clip.mp4");
```

The line goes where you drop the file, or above the chain you drop it on.
An empty sketch also gets `src(s0).out()`, so `Ctrl/⌘+Enter` shows the file
right away. Drop several files and each gets its own line and source.

Images can be PNG, JPG, GIF, WebP, AVIF, BMP or SVG, and videos MP4, MOV,
M4V, WebM or OGV. A video also needs a codec Chrome plays, such as H.264 or
VP9. ProRes doesn't play.

The media folder is `media` in the app's data folder until you choose
another one in the settings window, and **File → Show Media Folder** opens
it. A file you drop from inside the folder stays where it is, so a folder of
clips you already keep can be the media folder. Dropping the same file twice
reuses the first copy.

The app's server serves the folder at `/media/` to the interface, the
Syphon or Spout output and any `/output` page. When you choose another
folder, the server switches to it straight away, so move over the files your
sketches still use. A sketch holds only the file's address. A shared link or
an exported bank shows the image or video only on a computer with the same
file in its media folder.

### Remote control

Other programs can choose slots and scenes, blank the output, move the XY pad
and set the tempo: anything that sends OSC, such as TouchOSC, Max for Live or
QLab, and [oscseq](https://github.com/dxviie/OSCTRL), which connects over a
WebSocket. They cannot send code. [docs/REMOTE.md](../docs/REMOTE.md) lists
the commands.

It is off until you switch it on in the settings window, under **Remote
control**:

- **Let other programs control HYDRACTRL** opens the port.
- **Port** is one number for both ways in, the WebSocket (TCP) and OSC (UDP):
  3010 unless you choose another. It is not the port the interface uses.
- **Allow other devices on this network** is for oscseq's server or OSC
  from another computer, or TouchOSC on a phone. Without it only programs on
  this computer can connect, which is enough for oscseq when its server runs
  here too: its iPads talk to that server, not to HYDRACTRL. With it, the
  settings window shows the address to enter on the other device. Windows may ask to let `hydractrl.exe` through the firewall;
  allow it on private networks.

Changes apply straight away, without a restart. The line under the switches
says what the port is doing: listening, for this computer or the network, or
why it isn't, such as another program using the port.

The port has no password: whatever can reach it can send these commands, so
open it to networks you trust and leave it off when nothing uses it.

When the app uses a server that was started outside it (see below), these
settings don't reach that server: start it with `HYDRACTRL_REMOTE_PORT`
instead, as [docs/REMOTE.md](../docs/REMOTE.md) describes. The settings
window still shows what that server's port is doing.

### Things to know

- **Your banks live in the app.** The desktop app has its own browser storage,
  separate from Chrome or Safari. Move scenes over with the bank export and
  import (`Alt/⌥+X` and `Alt/⌥+I`).
- **The server is local by default.** It listens on `127.0.0.1` on port 3000,
  or the next free port if 3000 is taken by something else; the settings
  window shows the address. Your own images and videos go in the media
  folder, which the server serves at `/media/`.
- **A running `bun dev` is reused.** The app attaches to a HYDRACTRL server
  that is already running on its port (3000 by default) instead of starting
  its own, which is handy while developing. That server has no media folder,
  so the app turns down dropped files until you stop it.
- **Display sleep is blocked** while the output runs.
- **Ableton Link** comes with the app: the BPM widget's LINK button joins the
  Link session on your network. The server does the networking. On macOS
  the app asks once for local network access, and Windows may ask to let
  `hydractrl.exe` through the firewall; allow it on private networks, or
  Link sees no other apps.
- **Linux** runs the interface but has no shared output: neither Syphon nor
  Spout exist there.

## Develop

Requirements: [Bun](https://bun.sh/), and git, [CMake](https://cmake.org/) and
a C++ compiler for Ableton Link's library (Xcode's command line tools on
macOS, Visual Studio's "Desktop development with C++" on Windows; see
`native/link/README.md`). The native texture-sharing module ships prebuilt
for macOS (Apple Silicon and Intel) and Windows x64.

```bash
# from the repository root
bun install
bun run build:link   # Ableton Link for the server that `bun run start` runs
cd desktop
bun install          # downloads Electron; if the binary is missing afterwards, run: node node_modules/electron/install.js
bun run start        # builds the client, starts the server with Bun's watcher, opens the app
```

`bun test` at the repository root runs the desktop unit tests too; `bun run
lint` covers `desktop/src` and `desktop/scripts`.

`bun run smoke` launches a directory build (`bun run pack` first, or
`--dev` for the checkout), drives it through the main process's inspector
and checks startup, the server, the interface plugins, the output controls,
a file dropped on the editor, the media folder, the settings window,
persistence, menu sync and a clean shutdown. On macOS
and Windows it also starts and stops the real Syphon/Spout output. On a
headless Linux machine run it as `xvfb-run -a node scripts/smoke.mjs --software-gl`.

### Layout

```
desktop/
  src/main/        Electron main process
    index.js         wiring: single instance, lifecycle, IPC, menu, broadcast
    ipc.js           the IPC handlers the windows call
    server.js        find or spawn the HYDRACTRL server, restart with backoff
    output.js        Syphon/Spout bridge lifecycle and status, frames to the windows
    outputWindow.js  the output window: in a window or fullscreen on a display
    displays.js      the displays, named and found again
    media.js         copy dropped images and videos into the media folder
    remote.js        the remote-control port: what the server is asked, what it answers
    settings.js      defaults, validation, atomic JSON store
    security.js      permissions, navigation and popup policy
    windows.js       main + settings windows, crash recovery
    windowState.js   window bounds, kept on a connected screen
    menu.js          application menu template
    config.js        dev vs packaged paths and server command
    log.js           rotating file logger
  src/preload/     the window.hydractrlDesktop bridge, and the output
                   window's, which only takes frames (sandboxed)
  src/renderer/    loading screen, settings window and output window
  scripts/         server compile + electron-builder hooks
  resources/       icon and macOS entitlements
```

## Package

```bash
cd desktop
bun run dist:mac     # on macOS: a DMG for the current architecture
bun run dist:win     # on Windows: NSIS installer
bun run pack         # unpacked directory build for a quick check
```

Packaging compiles the server for the target platform with
`bun build --compile` (see `scripts/build-server.mjs`), builds Ableton Link's
library for the same target next to it (`scripts/build-link.js` at the
repository root), stages both with the web assets under `resources/server`
inside the app, where electron-builder signs them, and keeps the native
texture-sharing module outside the asar. Intel and Apple Silicon are separate
builds (`--x64` / `--arm64`); universal binaries are not supported.

The output files carry no version (`HYDRACTRL-mac-arm64.dmg`,
`HYDRACTRL-win-x64-setup.exe`, ...) so the website can link to
`releases/latest/download/<file>`; keep `src/site/downloads.js` in step if you
change `artifactName` (a test checks it).

Release builds of the macOS app are signed and notarized by the Release
workflow; local builds and the Windows installer are unsigned. To sign on
macOS, provide a Developer ID certificate through `CSC_LINK` /
`CSC_KEY_PASSWORD`; the build is notarized when Apple credentials are in the
environment too: an App Store Connect API
key (`APPLE_API_KEY`, the path to the `.p8` file, with `APPLE_API_KEY_ID` and
`APPLE_API_ISSUER`) or an Apple ID (`APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`). Without a certificate, sign ad
hoc with `bunx electron-builder --mac -c.mac.identity=- -c.mac.timestamp=none`:
a build with no signature at all won't open on Apple Silicon once it has been
downloaded. An `afterPack` hook (`scripts/after-pack.cjs`) restores the
symlinks of the Syphon framework that npm flattens, which codesign insists
on. The `afterSign` hook (`scripts/notarize.cjs`) does the notarizing in
place of electron-builder's own: it uploads the signed app, checks on it every
30 seconds, retrying when the network drops, and staples Apple's ticket to the
app before the DMG is built. The
entitlements in `resources/` already allow JIT for Electron and the Bun
server, library validation for the ad-hoc case, and microphone and camera
access.

The `Desktop app` GitHub Actions workflow builds all three targets on demand
and for pull requests from forks that touch the app, and uploads the DMGs and
the installer as artifacts. The `Release` workflow runs it for version tags
and publishes the result as a GitHub release, and the `Experimental build`
workflow runs it, signed, for every push to a branch of this repository and
publishes the result as that branch's pre-release; see
[RELEASING.md](../RELEASING.md).

## Roadmap

The project's roadmap is on [the website](https://hydractrl.d17e.dev/#roadmap).
Next for the desktop app itself:

- **NDI output**, next to Syphon and Spout, through a CPU readback of the same
  frames.
