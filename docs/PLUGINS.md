# HYDRACTRL Plugin System

HYDRACTRL has a small plugin system so new features can be added without
touching (or breaking) the core. A growing share of the app itself is built
on it — read the built-ins in `src/client/plugins/` as reference
implementations:

| Plugin | id | What it does |
| --- | --- | --- |
| `UrlSharePlugin` | `url-share` | Copy the sketch as a shareable URL (Alt/⌥+U), load sketches from `#sketch=` links. |
| `AudioWatchdogPlugin` | `audio-watchdog` | Detects `a.fft` dropouts, logs diagnostics, auto-resumes the AudioContext. |
| `AudioInputPlugin` | `audio-input` | The system panel's AUDIO INPUT list: chooses what `a.fft` listens to, on every output too. |
| `InfoPanelPlugin` | `info-panel` | The About panel with keyboard shortcuts and the "show on startup" preference. |
| `FeedbackPlugin` | `feedback` | The feedback panel: the site's contact form (Tally) in a sandboxed frame, with the version, app, OS and browser as hidden fields. |
| `AutoRunPlugin` | `auto-run` | Re-runs the sketch after typing pauses; Ctrl/⌘+Y toggle and toolbar checkbox. |
| `SlotAdvancePlugin` | `slot-advance` | "Move to next slot on save" behavior, wrapping across banks. |
| `CodeOverlayPlugin` | `code-overlay` | The editor's code over the visuals as you type, with a RUNNING/EDITED tag, marks on the lines not run yet, the run flash and the scenes and slots: on every output, here while the UI is hidden, switched by the second Ctrl/⌘+` press and set in the system panel. |
| `BreakoutPlugin` | `breakout-view` | Opens the visualization in a separate window at a chosen resolution. |
| `OutputSyncPlugin` | `output-sync` | Mirrors every run, the XY-pad values, the audio input chosen and the tempo to external outputs (`/output` pages) over the server's WebSocket, which also carries remote control's commands and what this interface shows. |
| `TempoPlugin` | `tempo` | The BPM widget (metronome button in the SYSTEM panel's title bar): tap tempo (also Alt/⌥+T), ±1, ½×, 2× and LOCK, which keeps hydra's `bpm` on the tempo's beat on every hydra instance and output (see `src/client/core/tempo.js`), and LINK where the server has Ableton Link. Not on phones. |
| `RemoteControlPlugin` | `remote-control` | Carries out what other programs ask through the server's remote-control port (see [REMOTE.md](REMOTE.md)): choose a slot or a scene as a MIDI pad does, blank the output, run again, move the XY pad, set or tap the tempo. Says back the active scene and slot and the slots that hold a sketch. Not on phones. |
| `DesktopOutputPlugin` | `desktop-output` | Inside the desktop app: Syphon/Spout output status, Start/Stop and a settings shortcut in the stats panel. No-op in a browser. |
| `DesktopMirrorPlugin` | `desktop-mirror` | Inside the desktop app: shows the Syphon/Spout output's own frames instead of rendering every sketch a second time, and runs sketches on that output. No-op in a browser. |
| `DesktopMediaPlugin` | `desktop-media` | Inside the desktop app: images and videos dropped on the editor go to the media folder, and the editor gets a line that loads each one into a free source. No-op in a browser. |
| `MidiUiPlugin` | `midi-ui` | MIDI device list, status and mapping controls in the stats panel. |
| `MobileUiPlugin` | `mobile-ui` | Phone UI: read-only code overlay, dice button, hides the editor. Tablets get the full interface. |

`UrlSharePlugin` and `AudioWatchdogPlugin` are the simplest starting points;
`SlotAdvancePlugin` shows how to keep the logic pure and testable.

## Anatomy of a plugin

A plugin is a plain object with an `id` and a `setup` function:

```js
export function createMyPlugin() {
  return {
    id: "my-plugin",              // required, unique
    name: "My Plugin",            // optional, shown in diagnostics
    description: "What it does",  // optional

    setup(ctx) {
      // Wire up your feature here. Runs once when the app initializes.
      const onKeyDown = (e) => { /* ... */ };
      document.addEventListener("keydown", onKeyDown);

      // Optionally return an API and/or cleanup:
      return {
        api: { doSomething() { /* ... */ } },
        dispose() {
          document.removeEventListener("keydown", onKeyDown);
        },
      };
      // (returning just a function is also supported — it's treated as dispose)
    },
  };
}
```

## The context object (`ctx`)

`setup` receives a shared application context:

| Field | Description |
| --- | --- |
| `hydra` | The main hydra-synth instance. |
| `editor` | The editor proxy (`editor.state.doc.toString()` reads the code, `editor.dispatch({changes: {insert}})` replaces it, `editor.focus()`). |
| `runCode()` | Run the current editor code on the main and breakout instances. |
| `runCodeOn(instance)` | Run the current editor code on one specific hydra instance only. |
| `runSketch(sketch)` | Run a given sketch, `{ setup, main }`, on the main and breakout instances the way the editor's code runs (through the sketch runner when one is set, and on to the outputs), without touching the editor. Resolves to whether it worked. The remote control plugin blanks the output with it. |
| `renderLoop` | The main instance's animation loop: `stop()`, `start()`, `isRunning()`. |
| `getRunningSketch()` | The last sketch that ran on the main instance, `{ setup, main }`, or `null`. |
| `setUiCycleStep(step)` | Add a step to Ctrl/⌘+` while the UI is hidden: the first press after hiding calls `step()` instead of bringing the UI back (the code overlay plugin switches the code with it). `null` removes it. |
| `setSketchRunner(runner)` | Run the main instance's sketches somewhere else: `runner({ setup, main })` resolves to `{ success, message?, runId? }`. `null` runs them on the main instance again. The desktop mirror plugin uses it. |
| `audioInputs` | The audio input `a.fft` listens to (see `src/client/core/audioInput.js`): `list()` resolves to `{ inputs: [{ deviceId, label }], defaultLabel }`, `choose(input)` listens to one (`null` for the system default) and resolves to `getState()`, which is `{ choice, device, missing, listening, error }`. `attach(create)` creates another hydra instance that follows the choice. |
| `events` | App-wide event bus: `on(event, fn)`, `once`, `off`, `emit(event, payload)`. |
| `storage` | Quota-safe localStorage wrapper: `get`, `set`, `remove`, `getJSON`, `setJSON`, `keys(prefix)`. Never throws. |
| `notify(msg, {type, duration})` | Toast notifications (`type`: `"info"`, `"success"`, `"error"`). |
| `isMobile` | `true` on phones, which get the mobile UI instead of the editor and panels; `false` on computers and tablets (see `isPhone()` in `src/utils/DeviceDetection.js`). |
| `midi` | `{ manager, supported }` — the MidiManager instance (or `undefined` on mobile) and whether Web MIDI initialized. |
| `getPanels()` | Returns `{ stats, slots, doc, xyPad }` panel objects (may contain `undefined` on mobile; on tablets the stats panel has no `midi` or `display` section). |
| `getPluginApi(id)` | The API another plugin's `setup` returned, by that plugin's id, or `null` when it has none or isn't there (the remote control plugin sets the tempo through the tempo plugin's). Ask when you need it rather than in `setup`, so the order plugins are registered in doesn't matter. |

## Events you can listen to

| Event | Payload | Emitted when |
| --- | --- | --- |
| `plugins:ready` | `{ ids }` | All plugins finished setup. |
| `plugin:activated` / `plugin:error` / `plugin:removed` | `{ id, ... }` | Plugin lifecycle changes. |
| `ui:visibility` | `{ visible }` | The UI is hidden/shown (Ctrl/⌘+`, Esc). |
| `overlay:changed` | `{ visible, slots, blendMode, opacity }` | The code overlay's settings changed, or were loaded (code overlay plugin; the output sync plugin sends them to the outputs, as it does the three below). |
| `overlay:editor` | `{ tab, code, anchor, head, dirty, changed, removed }` | What the code overlay shows of the editor changed: at most every 66ms while you type, and only while it is on (see `src/client/core/editorSnapshot.js`). |
| `overlay:slots` | `{ scene, slot, scenes, slots }` | The scenes and slots the code overlay shows changed. |
| `overlay:flash` | — | The code overlay flashed with the editor. |
| `editor:flash` | — | The editor lit its code up to show a run (Run button, Ctrl/⌘+Enter). |
| `slots:changed` | `{ scene, slot, scenes, slots }` | The active scene or slot changed, or which slots hold a sketch (the slots panel; `scenes` and `slots` are booleans). |
| `slots:content` | — | What the slots hold changed, in any scene: a save, the thumbnail it stores a moment later, a clear, an import, random scenes (the slots panel). |
| `sketch:shared` | `{ url }` | A sketch link was copied (URL share plugin). |
| `sketch:loaded-from-url` | `{}` | A sketch was loaded from a `#sketch=` URL. |
| `audio:suspended` / `audio:flatline` / `audio:recovered` | `{ at }` | Audio watchdog state changes. |
| `audio:input` | `{ choice, device, missing, listening, error }` | The audio input chosen for `a.fft`, the one in use or the inputs connected changed. `choice` and `device` are `{ deviceId, label }`, or `null` for the system default; `missing` says the chosen input isn't connected (the output sync plugin sends the choice to the outputs). |
| `tempo:changed` | `{ locked, bpm, anchor, source }` | The BPM widget's tempo changed, and once at startup: `anchor` is when beat 1 fell, in ms since the epoch; `source` is `"local"`, or `"link"` for Ableton Link's (tempo plugin; the output sync plugin sends the local ones to the server). |
| `tempo:link` | `{ enabled }` | The BPM widget wants Ableton Link on or off, and once at startup (tempo plugin; the output sync plugin asks the server). |
| `link:status` | `{ available, enabled, peers }` | What the server says of Ableton Link: whether it has it, whether it's on and how many other apps are in the session (output sync plugin). |
| `link:tempo` | `{ locked, bpm, anchor }` | Ableton Link's tempo, from the server while Link is on (output sync plugin; the tempo plugin takes it). |
| `tempo:tap` | `{ tempo }` | A tap on the BPM widget's pad or Alt/⌥+T. |
| `autorun:changed` | `{ enabled }` | Auto-run was toggled (checkbox or Ctrl/⌘+Y). |
| `slots:advanced` | `{ bank, slot }` | The active slot moved after a save (slot advance plugin). |
| `breakout:opened` / `breakout:closed` | `{ width, height }` / `{}` | Breakout window lifecycle. |
| `feedback:open` | — | Emit it to open the feedback panel (the About panel's "Send feedback" does). |
| `sketch:run` | `{ setup, main, runId? }` | A sketch ran successfully on the main hydra instance (any trigger: run button, shortcut, auto-run, slot load, a plugin's `runSketch`). `runId` is set when the desktop app's output ran it (desktop mirror plugin). |
| `mirror:changed` | `{ active }` | The desktop app's interface switched to showing the output's own frames (`true`) or back to rendering itself (desktop mirror plugin). |
| `output:count` | `{ count }` | The number of connected external outputs changed (output sync plugin). |
| `remote:command` | `{ type, ... }` | Another program asked for something through the server (output sync plugin; the remote control plugin carries it out). One of `{ type: "slot", scene?, slot }`, `{ type: "scene", scene }`, `{ type: "blank" }`, `{ type: "run" }`, `{ type: "xy", x?, y? }`, `{ type: "tempo", bpm }` and `{ type: "tap" }`, scenes and slots counting from 0 (see [REMOTE.md](REMOTE.md)). |
| `remote:status` | `{ scene, slot, blank }` | What other programs are told this interface shows changed, and once at startup: the active scene and slot, and whether a `blank` command blanked the output, which lasts until any sketch runs (remote control plugin; the output sync plugin sends it to the server). |
| `remote:bank` | `{ slots: [{ scene, slot, thumbnail }] }` | The slots that hold a sketch or their thumbnails changed, and once at startup: by scene and then slot, `thumbnail` a data URL or `null` (remote control plugin; the output sync plugin sends it to the server). |
| `media:added` | `{ files: [{ name, kind, url, source }] }` | Files dropped on the editor were added to the sketch, `kind` is `"image"` or `"video"` and `source` the number of the source they load into (desktop media plugin). |

Emit your own namespaced events (`"my-plugin:thing-happened"`) to let other
plugins integrate with yours.

## Registering a plugin

Built-in plugins are registered in `src/client/index.js`:

```js
pluginHost.register(createMyPlugin());
```

At runtime (browser console, userscripts, external integrations) you can use
the public hook:

```js
window.hydractrl.registerPlugin({
  id: "console-experiment",
  setup(ctx) {
    ctx.events.on("sketch:shared", ({ url }) => console.log("shared:", url));
  },
});

window.hydractrl.plugins.list();   // inspect plugin status
```

Plugins registered after startup are set up immediately.

## Rules of the road

- **Fail safe.** The host isolates plugins: if your `setup` throws, your plugin
  is disabled and logged but the app keeps running. Don't rely on that —
  guard your own async callbacks and intervals.
- **Clean up.** Return a `dispose` that removes listeners and timers, so the
  plugin can be unregistered cleanly.
- **Prefer `ctx` over globals.** `window.slotsPanel` & co. still exist for
  legacy reasons, but new code should use `ctx.getPanels()` / `ctx.storage` /
  `ctx.events`.
- **Keep it low-latency.** This is a live-performance tool; avoid heavy work
  on keystroke or animation paths.
- **Test the pure parts.** Export pure helpers separately from `setup` and
  cover them with `bun test` (see `UrlSharePlugin.test.js`).
