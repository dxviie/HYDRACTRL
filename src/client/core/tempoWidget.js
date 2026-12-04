/**
 * The BPM widget's view (TempoPlugin): a small panel that floats over the
 * visuals, moved by its title bar, with the tempo, the beats of the bar, a
 * TAP pad, ±1 bpm, ½× and 2×, and LOCK, which says whether hydra's `bpm`
 * follows the tempo. It knows nothing of the tempo itself: it shows what it
 * is given and hands every press to `actions`.
 */
import { makeDraggable } from "../../utils/Draggable.js";
import { beatAt } from "./tempo.js";

/** Beats shown, one bar of four. */
export const BEATS_PER_BAR = 4;

/** A bpm as the widget shows it: one decimal. */
export function formatBpm(bpm) {
  return Number.isFinite(bpm) ? bpm.toFixed(1) : "–";
}

/** The beat of the bar (0 to 3) the tempo is on at `now`, or -1 while it isn't locked. */
export function beatOfBar(tempo, now) {
  if (!tempo?.locked) return -1;
  const beat = Math.floor(beatAt(tempo, now));
  return ((beat % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
}

const METRONOME_ICON =
  "<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' aria-hidden='true'><g fill='none' stroke='currentColor' stroke-linecap='round' stroke-linejoin='round' stroke-width='2.2'><path d='M9.2 3h5.6l4.2 18H5z'/><path d='M7 15h10M12 15l5-9'/></g></svg>";

/** The metronome icon of the SYSTEM panel's button that shows and hides the widget. */
export function createTempoToggle(doc = document) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "tempo-toggle";
  button.innerHTML = METRONOME_ICON;
  button.title = "BPM and tap tempo (Alt/⌥+T taps)";
  button.setAttribute("aria-label", "Show the BPM widget");
  button.setAttribute("aria-pressed", "false");
  return button;
}

function button(doc, className, text, title) {
  const element = doc.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = text;
  if (title) element.title = title;
  return element;
}

/** What the title bar says of Ableton Link: nothing while it's off. */
export function linkLabel(link) {
  if (!link?.enabled) return "";
  if (!link.peers) return "LINK";
  return `LINK · ${link.peers}`;
}

/**
 * @param {object} actions - `tap(event)`, `nudge(direction)`, `scale(factor)`,
 *   `toggleLock()`, `toggleLink()`, `close()`.
 */
export function createTempoWidget(actions, { doc = document, parent = doc.body } = {}) {
  const panel = doc.createElement("div");
  // Hidden by visibility, not display, so it keeps its place and size
  panel.className = "tempo-panel is-hidden";

  const handle = doc.createElement("div");
  handle.className = "tempo-handle";
  const title = doc.createElement("div");
  title.className = "tempo-title";
  title.textContent = "BPM";
  const linkState = doc.createElement("span");
  linkState.className = "tempo-link-state";
  const close = button(doc, "tempo-close", "×", "Hide the BPM widget");
  handle.append(title, linkState, close);

  const readout = doc.createElement("div");
  readout.className = "tempo-readout";
  const value = doc.createElement("span");
  value.className = "tempo-bpm";
  const beats = doc.createElement("div");
  beats.className = "tempo-beats";
  const dots = [];
  for (let i = 0; i < BEATS_PER_BAR; i++) {
    const dot = doc.createElement("span");
    dot.className = "tempo-beat";
    beats.appendChild(dot);
    dots.push(dot);
  }
  readout.append(value, beats);

  const adjust = doc.createElement("div");
  adjust.className = "tempo-adjust";
  const minus = button(doc, "tempo-nudge", "−1", "One bpm slower");
  const half = button(doc, "tempo-scale", "½×", "Half the tempo");
  const double = button(doc, "tempo-scale", "2×", "Double the tempo");
  const plus = button(doc, "tempo-nudge", "+1", "One bpm faster");
  adjust.append(minus, half, double, plus);

  const play = doc.createElement("div");
  play.className = "tempo-play";
  const tap = button(
    doc,
    "tempo-tap",
    "TAP",
    "Tap the beat (Alt/⌥+T). One tap on its own puts beat 1 there.",
  );
  const lock = button(doc, "tempo-lock", "LOCK", "");
  // Only where the server can join a Link session (the desktop app, `bun dev`)
  const link = button(doc, "tempo-link", "LINK", "");
  link.hidden = true;
  link.setAttribute("aria-pressed", "false");
  play.append(tap, lock, link);

  panel.append(handle, readout, adjust, play);
  parent.appendChild(panel);
  makeDraggable(panel, handle, "tempo");

  // A tap counts when the finger or button goes down, not when it lets go
  tap.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    actions.tap(event);
  });
  // Space or Enter while the pad has the focus
  tap.addEventListener("keydown", (event) => {
    if ((event.key === " " || event.key === "Enter") && !event.repeat) {
      event.preventDefault();
      actions.tap(event);
    }
  });
  minus.addEventListener("click", () => actions.nudge(-1));
  plus.addEventListener("click", () => actions.nudge(1));
  half.addEventListener("click", () => actions.scale(0.5));
  double.addEventListener("click", () => actions.scale(2));
  lock.addEventListener("click", () => actions.toggleLock());
  link.addEventListener("click", () => actions.toggleLink?.());
  close.addEventListener("click", () => actions.close());
  close.addEventListener("pointerdown", (event) => event.stopPropagation());

  let shownBeat = null;
  let flashTimer = null;

  /** Show a tempo: its bpm, whether it is locked, and the beat it is on at `now`. */
  function render(tempo, now) {
    if (!tempo) return;
    value.textContent = formatBpm(tempo.bpm);
    panel.classList.toggle("is-locked", tempo.locked);
    lock.setAttribute("aria-pressed", String(tempo.locked));
    lock.title = tempo.locked
      ? "hydra's bpm follows this tempo, over the sketch's own. Click to release it."
      : "hydra's bpm is the sketch's own. Click to lock it to this tempo.";
    const beat = beatOfBar(tempo, now);
    if (beat === shownBeat) return;
    shownBeat = beat;
    dots.forEach((dot, index) => dot.classList.toggle("is-on", index === beat));
  }

  /** Show Ableton Link: whether the server has it, whether it's on, and its peers. */
  function renderLink(status) {
    const available = status?.available === true;
    const enabled = available && status.enabled === true;
    link.hidden = !available;
    link.setAttribute("aria-pressed", String(enabled));
    const peers = status?.peers || 0;
    link.title = enabled
      ? `In the network's Ableton Link session, with ${peers === 1 ? "1 other app" : `${peers} other apps`}: the tempo and the bar are the session's. Click to leave it.`
      : "Join the network's Ableton Link session: the tempo and the bar follow every app in it.";
    linkState.textContent = linkLabel({ enabled, peers });
    panel.classList.toggle("is-linked", enabled);
  }

  /** Light the pad for a moment: a tap was heard. */
  function flashTap() {
    tap.classList.add("is-hit");
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => tap.classList.remove("is-hit"), 90);
  }

  return {
    panel,
    render,
    renderLink,
    flashTap,
    setShown(shown) {
      panel.classList.toggle("is-hidden", !shown);
    },
    isShown: () => !panel.classList.contains("is-hidden"),
    dispose() {
      clearTimeout(flashTimer);
      panel.remove();
    },
  };
}
