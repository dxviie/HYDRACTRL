# Changelog

All notable changes to HYDRACTRL are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The browser
version and the desktop app share one version number; see
[RELEASING.md](./RELEASING.md) for how a release is cut.

## [Unreleased]

### Added

- **Functions of hydra extensions in the editor and the docs**: once a sketch
  or its setup code loads one of hydra's community extensions, the
  suggestions offer what it adds, `sepia` after `osc().` for Color
  manipulation, and the parameter hint shows its parameters. In the docs an
  extension's page lists its functions with their defaults, the example that
  uses each and a button that inserts a call; the filter finds an extension
  by a function's name, and F1 on such a function opens its extension.
  Functions that take the place of hydra's own, such as hydra-blend's `luma`,
  are marked.
- **BPM widget with tap tempo**: the metronome button in the SYSTEM panel's
  title bar shows a small BPM widget. Tap the beat on its TAP pad, or press
  Alt/⌥+T anywhere, and hydra's `bpm` follows: arrays such as
  `[1, 2, 3].fast(2)` step on the beat you tapped, on every output too (the
  desktop app's Syphon/Spout output, `/output` pages, the breakout window).
  One tap on its own puts beat 1 there; −1/+1, ½× and 2× adjust the tempo
  without losing the beat. While LOCK is on the tempo wins over a sketch's
  own `bpm = …`; switch it off to hand `bpm` back to your sketches. The
  tempo and whether the widget shows are remembered.
- **Ableton Link** in the desktop app: the BPM widget's LINK button joins the
  Link session on your network, so hydra plays on the same tempo and the
  same bar as Ableton Live, Bitwig, Resolume and every other Link app, on
  the outputs too. The title bar counts the other apps. Changes from the
  widget go to the whole session; on its own it also takes your taps as the
  bar. Releasing LOCK leaves the session. On macOS the app asks once for
  local network access, and Windows may ask to let it through the firewall.
- **Remote control over OSC and a WebSocket**: other programs can choose a
  slot or a scene, blank the output, run the code again, move the XY pad and
  set or tap the tempo, without being able to send code. OSC over UDP for
  TouchOSC, Max for Live, TidalCycles and the like (`/hydractrl/slot 1 5`,
  `/hydractrl/xy 0.25 0.75`, `/hydractrl/tempo/tap`), and a WebSocket that
  also reports the slots that hold a sketch, their thumbnails, the active
  slot and the tempo, which [oscseq](https://github.com/dxviie/OSCTRL) uses
  to sequence your slots beside Resolume's clips. Both listen on one port of
  their own, off until you switch it on: in the desktop app under Settings ›
  Remote control, which applies at once, opens the port to other devices on
  the network if you allow it and shows the address to enter there; on a
  server you start yourself with `HYDRACTRL_REMOTE_PORT`. See
  [docs/REMOTE.md](./docs/REMOTE.md).

## [1.3.0] - 2026-12-03

An output window for projectors and second screens, built-in hydra docs with
live examples, and autocomplete that knows where the cursor is.

### Added

- **Output window** in the desktop app: the output's own frames, exactly
  what Syphon and Spout send, with nothing on top. Show it in a window of its
  own, or fullscreen on any connected display, such as a projector or a
  screen on HDMI, from **Output › Output Window** or the settings window.
  The display is remembered, and the window waits in a window while it isn't
  connected. `Esc` brings a fullscreen output window back to a window. A
  button matches the output's resolution to the display's.
- The landing page points newcomers to
  [hydraflow](https://hydraflow.d17e.dev/), HYDRACTRL's sibling for playing
  hydra with boxes and wires instead of code: a good first step for anyone
  new to hydra or wary of code.
- **Hydra docs**: a docs button in the editor's title bar, and F1 or
  Alt/⌥+H opens the docs on the function under the cursor. The functions are
  a tree on the left with a filter (arrow keys step through it), and every
  function has three to six examples, each with run, insert and copy. Run
  shows the example in a small preview of its own, so the sketch keeps
  playing. An example that needs a camera, a screen or a file says so on a
  tag that turns red when a click can't start it, and shows why when it
  fails (camera blocked, none found, no video at that address). `shift` is
  documented now, and parameters carry hydra's own names and defaults.
- **Smarter autocomplete**: suggestions fit where the cursor is. After a
  chain's dot it offers what chains take (and opens on the dot itself), after
  `a.` the audio, after `s0.` the ways to open an input, after an array its
  helpers, inside `.out(` the outputs, inside `.ease("` the easings, and at
  the start of a line what starts one, including names your sketch made,
  the XY pad's `nanoX` and `nanoY`, and `Math`. Nothing pops up in comments
  or strings. Letters can be skipped (`modr` finds `modulateRotate`), common
  functions come first, and the list is grouped by kind. Accepting a function writes `name()` with the cursor
  inside, and a hint above the line shows its parameters, the current one
  marked, with what it does.
- The hint and the suggestions know the functions your code makes, in both
  tabs and before it runs: a helper in Setup such as
  `const clamp = (value, min, max) => …` shows its parameters in the sketch,
  with what a `/** … @param min - lowest it goes */` comment above it says,
  and functions registered with `setFunction` are offered and hinted like
  hydra's own (ported from Antonio Moreno's
  [pull request 28](https://github.com/dxviie/HYDRACTRL/pull/28)).
- **Hydra extensions in the docs**: the community's extensions, external
  libraries and examples from
  [hydra-extensions](https://github.com/hydra-synth/hydra-extensions), the
  list hydra's own editor shows, sit under the functions in the docs panel
  (the puzzle button in the SYSTEM panel's title bar opens them, and the
  filter finds them by name, author or description). Each has its
  description, links to its documentation, the lines that load it with
  "add to sketch" and "to setup", which put them on top of your code once,
  and its examples with run, insert and copy. Run plays an example in a
  sandboxed preview that can't reach your sketches, your slots or the
  interface, and nothing is downloaded before you press it. The preview has
  no camera, microphone, screen share or MIDI and says so when an example
  asks for one; it does hear the audio bands your sketch hears. Entries that
  need something else, or don't work, carry a note. Extensions are loaded
  from their authors' servers, so they need an internet connection.
- In the editor, `loadScript(` offers the extensions by name and writes the
  address of the one you pick.

### Changed

- `loadScript` loads a script once. hydra's own added it to the page again
  on every run, so a sketch that loads an extension downloaded and ran the
  whole extension again each time its slot was chosen. A script that can't
  be loaded (offline, or its address is gone) is named in a notice, once,
  and the sketch carries on as before.
- Extensions find what they look for on hydra's own editor: the hydra
  instance as `hydraSynth` and its constructor as `Hydra`. hydra-datamosh
  needs both.
- The feedback panel is taller, so the contact form's new spam check and its
  send button both fit without scrolling.
- The output window replaces the desktop app's preview window, which showed
  its frame rate in green over the picture. If the preview window was on,
  the output window opens in a window.

### Fixed

- Undo and redo stay in their tab: undo in Setup no longer brings the
  sketch's code into it (or the other way round), which could end up saving
  Setup into a scene slot (ported from Antonio Moreno's
  [pull request 28](https://github.com/dxviie/HYDRACTRL/pull/28)).
- In a sketch longer than the editor, the editor scrolls to the cursor
  again, and the suggestions show wherever it is (ported from Antonio
  Moreno's [pull request 28](https://github.com/dxviie/HYDRACTRL/pull/28)).
- The parameter hint goes away when you click outside the editor.

## [1.2.2] - 2026-11-13

Choose the audio input `a.fft` listens to, a quieter code overlay, and setup
code that stays put when you change slots.

### Added

- **Audio input**: choose what `a.fft` listens to, under AUDIO INPUT in the
  system panel: the system default or any input your computer has, such as
  an audio interface or a loopback device. The desktop app had no way to
  pick one. The outputs listen to the same input (the desktop app's
  Syphon/Spout output, `/output` pages, the breakout window), and switching
  doesn't interrupt the visuals. Your choice is remembered. While the chosen
  input isn't connected, `a.fft` listens to the system default and goes back
  to it when it returns.

### Changed

- **Code overlay**: a quieter, squarer look. The code is set in Fira Code
  with its ligatures, as in the editor, with subtle colors that set comments,
  strings and numbers apart. Marks replace the words: a filled square while
  the code on screen runs, a hollow one once it is edited, and two small tabs
  while you edit Setup; the cursor is a block. The scenes and slots moved to
  the top right corner, clear of hydra's audio bins, as one tight grid: the
  four scenes stand in a column right of the pads, as tall as the two rows
  of pads. Lines beside them wrap short of them.

### Fixed

- The slots panel's clear button now works in the desktop app: it
  asks what to clear (this scene, all scenes or only the thumbnails) in a
  dialog of its own, where it used the browser's prompt, which the desktop
  app can't show. Clearing only the thumbnails now clears all of them, and a
  cleared scene's slots no longer keep the outline of the code they held.
- Picking a slot while the Setup tab is open no longer replaces your setup
  code with the slot's: the editor shows the Sketch tab with the slot's code
  and your setup code stays as you left it. Saving and sharing a link from
  the Setup tab now take the sketch too, where they took the setup code.

## [1.2.1] - 2026-10-22

Show your code to the audience: a live code overlay on the Syphon and Spout
output, and the nanoPAD2's scene button working in the desktop app.

### Added

- **Code overlay**: your code over the visuals as you type it, the way
  hydra's own editor shows it, so the audience can follow along. It goes out
  on the desktop app's Syphon/Spout output, on `/output` pages and in the
  breakout window, and the interface shows it too while its UI is hidden.
  - It follows the editor about 15 times a second, cursor and selection
    included, without costing the visuals a frame, and shows the Setup tab
    while you edit that.
  - A tag says whether the code on screen is RUNNING or EDITED since it last
    ran, a mark in the margin shows each line that differs from what runs,
    and the code flashes when it runs, like it does in the editor.
  - Optionally, a corner shows your scenes and slots: which slots hold a
    saved sketch, which scenes have any, and which slot is active.
  - It has a blend mode and an opacity of its own. Switch it on and set it up
    in the system panel, under CODE OVERLAY, or in the desktop app with
    **Output › Show Code on Output**.

### Changed

- `Ctrl/⌘ + `` ` `` now cycles through three states: the first press hides
  the UI, the second shows or hides the code overlay, the third brings the UI
  back. Hiding or showing the UI never changes what the outputs show, and
  `Esc` still brings the UI back straight away.
- The desktop app runs on Electron 45 (Chromium 156).

### Fixed

- The nanoPAD2's scene button works in the desktop app on macOS. The app ran
  on Chromium 152 (Electron 44), whose Web MIDI on macOS loses the start and
  end of SysEx messages, which is how the nanoPAD2 reports its scene.
- Should a scene change on the nanoPAD2 ever go unnoticed, its pads still
  work: each scene's pads play their own notes, so the first pad you press on
  another scene switches to that scene and selects its slot.

## [1.2.0] - 2026-10-10

HYDRACTRL Desktop, the standalone app with Syphon and Spout output, and a new
home for the project at [hydractrl.d17e.dev](https://hydractrl.d17e.dev/).

### Added

- **HYDRACTRL Desktop**: a standalone app for macOS (Apple Silicon and Intel)
  and Windows that runs the full interface and shares your visuals as a Syphon
  (macOS) or Spout (Windows) source for Resolume, MadMapper, VDMX,
  TouchDesigner, OBS and anything else that speaks either
  ([#6](https://github.com/dxviie/HYDRACTRL/issues/6)).
  - Each sketch renders once, on the output, and the interface shows the
    output's own frames: what you see is exactly what Resolume, MadMapper or
    OBS receive, letterboxed to the output's shape. While the output is
    stopped, the interface renders on its own.
  - A sketch with an error never reaches the output. The error shows in the
    editor and the output keeps playing the last sketch that worked.
  - An Output menu and settings window: resolution presets up to 4K or a
    custom size, 24 to 120 fps, sender name, preview window, alpha channel,
    start at launch and optional network access.
  - Output status, frame rate and a start/stop button in the interface's
    system panel.
  - Drop images and videos on the editor to use them in a sketch. The app
    copies them into its media folder and adds the line that loads each
    one, such as `s1.initVideo("/media/clip.mp4")`. Choose the folder in
    the settings window; files already in it stay where they are.
  - The macOS app is signed and notarized by Apple, so it opens like any
    other app.
- A chrome-less `/output` page that mirrors the interface live over a
  WebSocket, for OBS browser sources, TouchDesigner's Web Render TOP or a
  second browser window.
- Desktop builds for every release, attached to the GitHub release and
  linked from the landing page.
- A landing page at hydractrl.d17e.dev, set like a hydra session: the sketch
  playing behind it is code you can edit and run, and opens in the app with
  one click. It has the desktop downloads, a roadmap and a sign-up for an
  email when a new version is out.
- When you run a sketch with Ctrl/⌘ + Enter or the Run button, its code
  flashes for a moment in the interface theme's own colour, the way hydra's
  editor does. Auto-run leaves it alone, and so does a system set to reduce
  motion.
- The version number in the About panel, the server's startup banner and
  `/api/capabilities`.
- The server honours the `PORT` and `HOST` environment variables.
- The browser version works on iPads and other tablets. They get the full
  interface instead of the phone view, without MIDI and the breakout window,
  which don't work there, and it all works by touch: drag panels by their
  title bars, resize the editor, the docs and the slots by the grip in their
  corner, fling the XY pad, and tap anywhere to bring back a hidden
  interface.
- The browser version installs as an app: Chrome and Edge offer to install
  it, and phones and tablets can add it to the home screen. It then opens
  without the browser's toolbars.
- Send feedback from inside the interface: the About panel's Send feedback
  button, or the speech bubble in the system panel, opens the contact form in
  a panel. Your HYDRACTRL version, browser or desktop app, OS and browser go
  along with the message.

### Changed

- The browser version moved from the site root to
  [hydractrl.d17e.dev/app](https://hydractrl.d17e.dev/app). Links shared
  with the old address still open their sketch.
- Sketch links copied in the desktop app or on a local server point at the
  browser version, so anyone can open them.
- New starter scenes: Tide, Chained, Pulse and Mint, the sketches behind the
  landing page, replace the two old ones when you start with no saved scenes.
  Pulse follows the XY pad. Scenes you already have are left alone.
- A new logo: the hydra's heads each have a character of their own. One
  keeps its jaws shut and stays in control, one howls with its eyes closed
  and one rages. The chains wrap round the body and bite into it. The
  starter scenes that load the logo show the new one.
- New icons, a white hydra on black: the favicon, the home screen icons, the
  logo in the landing page header and the desktop app, whose icon now has
  rounded corners like the other apps in the Dock.
- The code editor uses [Fira Code](https://github.com/tonsky/FiraCode), with
  its ligatures, and the rest of the interface IBM Plex Mono. Both are
  bundled, so they work offline and in the desktop app.
- Tighter panels: the editor's Sketch and Setup tabs sit in its title bar,
  and every panel has less padding around its contents.
- Frame rates show as whole numbers, so the system panel keeps its width
  when the rate wobbles around 60.
- The Light and Pop 90s themes are redesigned, each with its own editor
  colors: Light is ink on white with a violet accent, Pop 90s has cream
  panels with black outlines, sunny title bars, hot pink and teal.
- The breakout window's size is a dropdown next to its Open button. It
  remembers the size you picked, and picking another resizes an open
  breakout window.
- The slots panel resizes by the grip in its corner, like the editor: the
  slots stay square and grow with the panel, from 40 to 100 pixels. This
  replaces the Slot Size slider in the system panel; the size you set there
  carries over.

### Removed

- The old project page at dxviie.github.io/HYDRACTRL. The project lives at
  [hydractrl.d17e.dev](https://hydractrl.d17e.dev/) now.

### Fixed

- Running a sketch that plays a video again no longer leaves the previous
  run's video playing in the background, one more on every run.
- Sketches that use `nanoX` and `nanoY` also render on phones, where there
  is no XY pad: both start at the centre (0.5).
- On touch screens, the first tap resumes suspended audio for `a.fft`.
- The docs panel fits the window, so its last functions and its resize
  corner stay within reach on shorter screens.
- `Alt/⌥ + X` and `Alt/⌥ + I` export and import banks on a Mac too, where
  Option turned them into other characters.

## [1.1.0] - 2026-07-06

### Added

- Share sketches as URLs: `Alt/⌥ + U` copies a link with the sketch in it,
  and opening the link runs the sketch without touching your saved banks
  ([#5](https://github.com/dxviie/HYDRACTRL/issues/5)).
- A plugin system with an event bus, quota-safe storage, notifications and
  error isolation. Plugins can also be registered at runtime from the
  browser console; see [docs/PLUGINS.md](./docs/PLUGINS.md).
- An audio watchdog that logs `a.fft` dropouts and resumes suspended audio
  ([#1](https://github.com/dxviie/HYDRACTRL/issues/1)).
- `Esc` brings back a hidden interface.
- Unit tests, and a CI workflow that runs the linter, the tests and the build.

### Changed

- The info panel, breakout view, mobile UI, MIDI controls, auto-run and slot
  advance became built-in plugins.

### Fixed

- The UI toggle (`Ctrl/⌘ + backtick`) works on every keyboard layout
  ([#7](https://github.com/dxviie/HYDRACTRL/issues/7)).
- Hiding the interface hides the slots panel too.
- Running out of browser storage no longer throws in the middle of a save,
  and a failed start shows an error instead of a black screen.

## [1.0.0] - 2025-06-12

The first public version.

### Added

- A live-coding editor built on CodeMirror 6, with hydra syntax
  highlighting, completions, error messages, five themes and auto-run.
- Scene management: 64 scenes in 4 banks of 16 slots with thumbnails,
  keyboard shortcuts and "move to next slot on save".
- MIDI control for the Korg nanoPAD2, including its XY pad (`nanoX` and
  `nanoY`) with a small physics engine. The XY pad works with a mouse too.
- A setup code tab that runs before every sketch.
- Audio reactivity with hydra's `a.fft`.
- The hydra documentation, built in.
- A breakout window at a chosen resolution.
- Import and export of scene banks as JSON, thumbnails included.
- p5.js inside sketches.
- A mobile mode that loads random scene banks, built from community sketches
  collected by Jamie Faye Fenton.
- A standalone executable (`bun run build:exe:full`) that also serves local
  images and videos to sketches.

[Unreleased]: https://github.com/dxviie/HYDRACTRL/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/dxviie/HYDRACTRL/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/dxviie/HYDRACTRL/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/dxviie/HYDRACTRL/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/dxviie/HYDRACTRL/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/dxviie/HYDRACTRL/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/dxviie/HYDRACTRL/releases/tag/v1.0.0
