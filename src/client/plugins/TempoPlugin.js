/**
 * TempoPlugin - the BPM widget: tap tempo, with hydra's `bpm` locked to it.
 *
 * The metronome button in the SYSTEM panel's title bar shows and hides the
 * widget (see core/tempoWidget.js); Alt/⌥+T taps whether it shows or not.
 * While the tempo is locked, every hydra instance plays its arrays on the
 * tempo's beat, over the sketch's own `bpm` (see core/tempo.js): the main
 * instance and the breakout window's here, and every output through the
 * output sync plugin, which sends each change (`tempo:changed`) on. That
 * includes the desktop app's own output, where its sketches run.
 *
 * Where the server can join an Ableton Link session (the desktop app, and
 * `bun dev` after `bun run build:link`), the widget has a LINK button: on,
 * the tempo and the bar are the session's, and the widget's changes go to
 * Link (see src/server/link/linkSession.ts). The output sync plugin carries
 * the wish to the server (`tempo:link`) and its answers back (`link:status`,
 * `link:tempo`). Releasing the lock leaves the session.
 *
 * The tempo (its bpm, and whether it is locked), whether Link is wanted and
 * whether the widget shows are kept in this browser. Phones, which only play
 * scenes, don't get it.
 */
import {
  clock,
  createTempoController,
  eventTime,
  lockHydraTempo,
  normalizeTempo,
} from "../core/tempo.js";
import { createTempoToggle, createTempoWidget } from "../core/tempoWidget.js";

export const TEMPO_KEY = "hydractrl-tempo";
export const VISIBLE_KEY = "hydractrl-tempo-visible";
export const LINK_KEY = "hydractrl-tempo-link";

/** Alt/⌥+T, by the physical key: Option+T types "†" on a Mac. */
export function isTapShortcut(event) {
  return (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.repeat &&
    (event.code === "KeyT" || event.key?.toLowerCase() === "t")
  );
}

/** The tempo kept in storage, or null. */
export function readStoredTempo(storage) {
  try {
    return normalizeTempo(JSON.parse(storage.get(TEMPO_KEY) || "null"));
  } catch (_error) {
    return null;
  }
}

export function createTempoPlugin(options = {}) {
  return {
    id: "tempo",
    name: "Tempo",
    description: "BPM widget with tap tempo; locks hydra's bpm to the beat on every output",

    setup(ctx) {
      if (ctx.isMobile) return;
      const now = options.now || clock;
      const requestFrame = options.requestFrame || ((callback) => requestAnimationFrame(callback));
      const cancelFrame = options.cancelFrame || ((handle) => cancelAnimationFrame(handle));

      const controller = createTempoController({
        initial: readStoredTempo(ctx.storage),
        now,
        onChange: (tempo, source) => {
          const { locked, bpm } = tempo;
          ctx.storage.set(TEMPO_KEY, JSON.stringify({ locked, bpm }));
          ctx.events.emit("tempo:changed", { ...tempo, source });
          widget.render(tempo, now());
        },
      });

      // Ableton Link, as the server has it; unavailable until it says
      let link = { available: false, enabled: false, peers: 0 };
      let linkWanted = ctx.storage.get(LINK_KEY) === "true";
      function setLinkWanted(enabled) {
        linkWanted = enabled;
        ctx.storage.set(LINK_KEY, enabled);
        ctx.events.emit("tempo:link", { enabled });
      }
      const offLinkStatus = ctx.events.on("link:status", (status) => {
        if (!status) return;
        link = { ...status };
        widget.renderLink(link);
      });
      const offLinkTempo = ctx.events.on("link:tempo", (tempo) => {
        controller.apply({ ...tempo, locked: true });
      });
      const getTempo = () => controller.get();

      // Every hydra instance on this page
      const unlocks = [];
      if (ctx.hydra) unlocks.push(lockHydraTempo(ctx.hydra, getTempo, { now }));
      let unlockBreakout = null;
      const offBreakoutOpened = ctx.events.on("breakout:opened", () => {
        unlockBreakout?.();
        unlockBreakout = window.breakoutHydra
          ? lockHydraTempo(window.breakoutHydra, getTempo, { now })
          : null;
      });
      const offBreakoutClosed = ctx.events.on("breakout:closed", () => {
        unlockBreakout?.();
        unlockBreakout = null;
      });

      /** Released, the tempo leaves the Link session too. */
      function toggleLock() {
        const locked = !controller.get().locked;
        if (!locked && link.enabled) setLinkWanted(false);
        controller.setLocked(locked);
      }

      function tap(event) {
        controller.tap(eventTime(event, now));
        widget.flashTap();
        ctx.events.emit("tempo:tap", { tempo: controller.get() });
      }

      const widget = createTempoWidget({
        tap,
        nudge: (direction) => controller.nudge(direction),
        scale: (factor) => controller.scale(factor),
        toggleLock,
        toggleLink: () => setLinkWanted(!link.enabled),
        close: () => setShown(false),
      });

      // The beat dots follow the beat while the widget shows
      let frame = null;
      let uiVisible = !document.body.classList.contains("ui-hidden");
      function tick() {
        frame = requestFrame(tick);
        widget.render(controller.get(), now());
      }
      function updateLoop() {
        const running = widget.isShown() && uiVisible;
        if (running && frame === null) {
          frame = requestFrame(tick);
        } else if (!running && frame !== null) {
          cancelFrame(frame);
          frame = null;
        }
      }

      const toggle = createTempoToggle();
      const headerButtons = ctx.getPanels?.().stats?.header?.buttons;
      headerButtons?.prepend(toggle);
      toggle.addEventListener("click", () => setShown(!widget.isShown()));
      toggle.addEventListener("pointerdown", (event) => event.stopPropagation());

      function setShown(shown) {
        widget.setShown(shown);
        toggle.setAttribute("aria-pressed", String(shown));
        toggle.setAttribute("aria-label", shown ? "Hide the BPM widget" : "Show the BPM widget");
        toggle.classList.toggle("is-active", shown);
        ctx.storage.set(VISIBLE_KEY, shown);
        widget.render(controller.get(), now());
        updateLoop();
      }

      const offUi = ctx.events.on("ui:visibility", ({ visible } = {}) => {
        uiVisible = visible !== false;
        updateLoop();
      });

      const onKeyDown = (event) => {
        if (!isTapShortcut(event)) return;
        event.preventDefault();
        tap(event);
      };
      document.addEventListener("keydown", onKeyDown);

      setShown(ctx.storage.get(VISIBLE_KEY) === "true");
      // The outputs hear the tempo from the start (output sync sends it once
      // connected), and the server whether Link is wanted
      ctx.events.emit("tempo:changed", { ...controller.get(), source: "local" });
      ctx.events.emit("tempo:link", { enabled: linkWanted });

      return {
        api: {
          getTempo: () => ({ ...controller.get() }),
          /** A tap now, or at an input event's time. */
          tap: (event) => tap(event),
          nudge: (direction) => controller.nudge(direction),
          scale: (factor) => controller.scale(factor),
          setBpm: (bpm) => controller.setBpm(bpm),
          setLocked: (locked) => {
            if (locked !== controller.get().locked) toggleLock();
          },
          /** Ableton Link as the server has it: `{ available, enabled, peers }`. */
          getLink: () => ({ ...link }),
          /** Join or leave the Link session (where the server has Link). */
          setLink: (enabled) => setLinkWanted(enabled === true),
          show: () => setShown(true),
          hide: () => setShown(false),
          toggle: () => setShown(!widget.isShown()),
          isShown: () => widget.isShown(),
        },
        dispose() {
          document.removeEventListener("keydown", onKeyDown);
          offUi();
          offLinkStatus();
          offLinkTempo();
          offBreakoutOpened();
          offBreakoutClosed();
          for (const unlock of unlocks) unlock();
          unlockBreakout?.();
          if (frame !== null) cancelFrame(frame);
          toggle.remove();
          widget.dispose();
        },
      };
    },
  };
}
