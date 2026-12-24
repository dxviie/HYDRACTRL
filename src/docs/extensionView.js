/**
 * The docs panel's page for one of hydra's community extensions (or external
 * libraries, or example groups): who made it and where its docs are, the
 * lines that load it with buttons to put them into the sketch or the setup
 * code, and its examples, to run in the sandboxed preview, insert or copy.
 *
 * Nothing of an extension runs until run is pressed: its code comes from the
 * author's server, and the preview frame (docs/extensionPreview.js) is where
 * it runs, never the interface.
 */
import { examplesOfEntry, scriptHosts, thumbnailUrl } from "./extensionCatalog.js";
import { createExtensionPreview } from "./extensionPreview.js";
import { NEEDS, actionButton, copyButton, el, flash } from "./panelDom.js";

/** A color of its own for an entry's tile, shown until its picture loads. */
export function tileColor(id) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return `hsl(${hash} 42% 36%)`;
}

/** The devices a preview doesn't have, as the caption names them. */
const DEVICE_NAMES = {
  camera: "camera",
  microphone: "microphone",
  screen: "screen share",
  midi: "MIDI",
};

/** What the tile says without a picture: the first letter or digit of the name. */
export function tileLetter(name) {
  return (name.replace(/^hydra[-\s]*/i, "").match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase();
}

/**
 * @param {object} options
 * @param {object} options.catalog - `src/data/hydra-extensions.json`.
 * @param {object} options.notes - `src/data/hydra-extensions-notes.json`.
 * @param {(code: string) => void} [options.insert] - Put code into the open tab.
 * @param {(tab: "main" | "setup", load: string) => boolean} [options.addLoadLines] -
 *   Put load lines on top of the sketch or the setup code; false when they
 *   are there already.
 */
export function createExtensionView({ catalog, notes = {}, insert, addLoadLines }) {
  const caption = el("span", "doc-preview-caption");
  let root = null;
  let examples = [];
  let running = -1;
  let runToken = 0;

  function say(text, isError = false) {
    caption.textContent = text;
    caption.classList.toggle("error", isError);
  }

  // How the run went, and the devices the example asked the preview for
  let outcome = null;
  const lacking = new Set();

  /** The caption for the example running: its result, then what it couldn't have. */
  function report() {
    if (!outcome) return;
    if (!lacking.size) return say(outcome.text, outcome.isError);
    const devices = [...lacking].map((what) => DEVICE_NAMES[what]).join(", ");
    // Without its device an example fails or stays dark: say that instead
    const title = examples[running]?.title ?? "";
    say(`${title} · the preview has no ${devices}: insert it into the sketch to try it`);
  }

  const preview = createExtensionPreview({
    // A shader that doesn't compile, a script that throws later on
    onError: (message) => {
      if (running < 0 || !message) return;
      outcome = { text: `error: ${message}`, isError: true };
      report();
    },
    onDevice: (what) => {
      if (running < 0) return;
      lacking.add(what);
      report();
    },
  });

  function markRunning() {
    for (const card of root?.querySelectorAll(".doc-example[data-example]") ?? []) {
      card.classList.toggle("running", Number(card.dataset.example) === running);
    }
  }

  function idle(entry) {
    const hosts = scriptHosts(entry);
    say(
      hosts.length
        ? `press run to try one: it loads code from ${hosts.join(", ")}, in a sandbox`
        : "press run to try one",
    );
  }

  async function run(index) {
    const example = examples[index];
    if (!example) return;
    running = index;
    markRunning();
    const token = ++runToken;
    outcome = null;
    lacking.clear();
    say("loading…");
    const result = await preview.run(example.code);
    if (token !== runToken || result.stopped) return;
    // A script it couldn't load explains most errors, and a black preview
    const unloaded = result.unloaded?.length ? result.unloaded.join("; ") : "";
    if (!result.success) {
      const text = `error: ${[result.message, unloaded].filter(Boolean).join(" · ")}`;
      outcome = { text, isError: true };
    } else {
      // An error that came while it ran (the first frame it drew) stays
      const text = [outcome?.text ?? example.title, unloaded].filter(Boolean).join(" · ");
      outcome = { text, isError: Boolean(outcome?.isError || unloaded) };
    }
    report();
  }

  /** Let go of the frame and whatever the example started in it. */
  function stop() {
    runToken++;
    running = -1;
    outcome = null;
    lacking.clear();
    preview.stop();
    markRunning();
  }

  function renderHead(entry) {
    const head = el("div", "doc-ext-head");
    const thumb = el("div", "doc-ext-thumb", tileLetter(entry.name));
    thumb.style.background = tileColor(entry.id);
    const url = thumbnailUrl(catalog, entry);
    if (url) {
      // The picture comes from the extensions list on GitHub; offline, or
      // when it is gone, the tile stays
      const image = el("img");
      image.alt = "";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => image.remove());
      image.src = url;
      thumb.append(image);
    }
    const about = el("div", "doc-ext-about");
    about.append(el("div", "doc-ext-name", entry.name));
    if (entry.author) about.append(el("div", "doc-ext-by", `by ${entry.author}`));
    const links = el("div", "doc-ext-links");
    for (const [label, href] of [
      ["docs", entry.documentation],
      ["website", entry.www],
    ]) {
      if (!href) continue;
      const link = el("a", "doc-link", `${label} ↗`);
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    }
    if (links.childElementCount) about.append(links);
    head.append(thumb, about);
    return head;
  }

  // An entry marked broken does harm in a sketch (hydra-vertex stops the
  // output until the page is reloaded): its page keeps run, which is
  // sandboxed, and copy, and leaves out the buttons that put it in the sketch.
  function renderLoad(entry, broken) {
    const card = el("div", "doc-example doc-load");
    const head = el("div", "doc-example-head");
    const title = broken ? "the lines that load it" : "put this in a sketch to use it";
    head.append(el("span", "doc-example-title", title));
    const actions = el("span", "doc-example-actions");
    if (addLoadLines && !broken) {
      for (const [tab, label, title, done] of [
        ["main", "add to sketch", "Put it on top of your sketch", "added"],
        [
          "setup",
          "to setup",
          "Put it on top of the setup code, which runs before every sketch: a slot that needs it then only works with your setup",
          "added to setup",
        ],
      ]) {
        actions.append(
          actionButton(label, title, (button) => {
            flash(button, addLoadLines(tab, entry.load) ? done : "already there");
          }),
        );
      }
    }
    actions.append(copyButton(entry.load, "Copy the load lines"));
    head.append(actions);
    card.append(head, el("pre", "doc-example-code", entry.load));
    return card;
  }

  function renderExample(example, index, broken) {
    const card = el("div", "doc-example");
    card.dataset.example = String(index);
    const head = el("div", "doc-example-head");
    head.append(el("span", "doc-example-title", example.title));
    if (example.needs && NEEDS[example.needs]) {
      head.append(el("span", "doc-example-needs", NEEDS[example.needs]));
    }
    const actions = el("span", "doc-example-actions");
    actions.append(
      actionButton("run", "Show it in the preview (your sketch keeps playing)", () => run(index)),
    );
    if (insert && !broken) {
      actions.append(
        actionButton("insert", "Put it into your sketch at the cursor", (button) => {
          insert(example.code);
          flash(button, "inserted");
        }),
      );
    }
    actions.append(copyButton(example.code, "Copy the example"));
    head.append(actions);
    card.append(head, el("pre", "doc-example-code", example.code));
    return card;
  }

  /** Fill the panel's detail pane with an entry's page. */
  function render(detail, { entry, group }) {
    stop();
    root = detail;
    examples = examplesOfEntry(entry);
    detail.style.setProperty("--doc-category", "currentColor");
    detail.append(
      el("div", "doc-crumb", `${group.title.toLowerCase()} › ${entry.name}`),
      renderHead(entry),
    );
    if (entry.description) detail.append(el("p", "doc-description", entry.description));
    const note = notes[entry.id];
    const broken = note?.broken === true;
    if (note?.text) {
      const tag = el("p", "doc-ext-note", note.text);
      if (broken) tag.classList.add("broken");
      detail.append(tag);
    }
    if (entry.load) detail.append(renderLoad(entry, broken));

    if (!examples.length) return;
    const layout = el("div", "doc-examples-layout");
    const list = el("div", "doc-examples");
    examples.forEach((example, index) => list.append(renderExample(example, index, broken)));
    const box = el("div", "doc-preview");
    const frame = el("div", "doc-preview-frame");
    frame.append(preview.element);
    const foot = el("div", "doc-preview-foot");
    foot.append(caption);
    box.append(frame, foot);
    layout.append(list, box);
    detail.append(el("div", "doc-section", "examples"), layout);
    idle(entry);
  }

  return {
    render,
    stop,
    /** Stop, and say so where the caption shows (the panel was hidden). */
    rest(entry) {
      if (!preview.running) return;
      stop();
      if (entry) idle(entry);
    },
  };
}
