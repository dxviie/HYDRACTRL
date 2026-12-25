/**
 * The docs panel's page for one of hydra's community extensions (or external
 * libraries, or example groups): who made it and where its docs are, the
 * lines that load it with buttons to put them into the sketch or the setup
 * code, the functions it adds (docs/extensionFunctions.js), and its examples,
 * to run in the sandboxed preview, insert or copy.
 *
 * Nothing of an extension runs until run is pressed: its code comes from the
 * author's server, and the preview frame (docs/extensionPreview.js) is where
 * it runs, never the interface.
 */
import { examplesOfEntry, scriptHosts, thumbnailUrl } from "./extensionCatalog.js";
import { argsOf, callOf, exampleUsing, groupFunctions, prefixOf } from "./extensionFunctions.js";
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

// A list of functions longer than FOLD_ABOVE shows FOLDED of them, and a
// button for the rest
const FOLD_ABOVE = 20;
const FOLDED = 16;

/** What the tile says without a picture: the first letter or digit of the name. */
export function tileLetter(name) {
  return (name.replace(/^hydra[-\s]*/i, "").match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase();
}

/**
 * @param {object} options
 * @param {object} options.catalog - `src/data/hydra-extensions.json`.
 * @param {object} options.notes - `src/data/hydra-extensions-notes.json`.
 * @param {object} options.categories - hydra's own, from
 *   `src/data/hydra-functions.json`: what the functions are listed under.
 * @param {(code: string) => void} [options.insert] - Put code into the open tab.
 * @param {(call: string) => void} [options.insertCall] - Put a call where the
 *   cursor is, in the middle of a chain as well.
 * @param {(name: string | null) => void} [options.onFunction] - Told which of
 *   the functions was picked on the page, or null when none is any more.
 * @param {(tab: "main" | "setup", load: string) => boolean} [options.addLoadLines] -
 *   Put load lines on top of the sketch or the setup code; false when they
 *   are there already.
 */
export function createExtensionView({
  catalog,
  notes = {},
  categories = {},
  insert,
  insertCall,
  addLoadLines,
  onFunction = () => {},
}) {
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

  /** Light up one function's row (null for none), with its buttons. */
  function markFunction(name) {
    for (const row of root?.querySelectorAll(".doc-ext-fn") ?? []) {
      const picked = row.dataset.name === name;
      row.classList.toggle("selected", picked);
      row.querySelector(".doc-ext-fn-call").setAttribute("aria-pressed", String(picked));
    }
  }

  /** Bring example `index` into view, and light it up for a moment. */
  function showExample(index) {
    const card = root?.querySelector(`.doc-example[data-example="${index}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "nearest" });
    card.classList.add("pointed");
    setTimeout(() => card.classList.remove("pointed"), 1200);
  }

  function renderFunction(entry, fn) {
    const row = el("div", "doc-ext-fn");
    row.dataset.name = fn.name;
    // The call is the button that picks the row, which shows the row's own
    const call = el("button", "doc-ext-fn-call");
    call.type = "button";
    call.append(
      el("span", "doc-sig-args", prefixOf(fn)),
      el("span", "doc-ext-fn-name", fn.name),
      el("span", "doc-sig-args", `(${argsOf(fn)})`),
    );
    call.addEventListener("click", () => {
      const name = row.classList.contains("selected") ? null : fn.name;
      markFunction(name);
      onFunction(name);
    });
    row.append(call);
    if (Object.values(categories).some(({ functions }) => functions.includes(fn.name))) {
      const tag = el("span", "doc-example-needs", "replaces hydra's");
      tag.title = `Once a sketch has loaded it, ${fn.name} is this one, until the page is reloaded`;
      row.append(tag);
    }
    const index = exampleUsing(entry, fn);
    if (index >= 0) {
      const link = el("button", "doc-link doc-ext-fn-example", `in example ${index + 1}`);
      link.type = "button";
      link.addEventListener("click", () => showExample(index));
      row.append(link);
    }
    const actions = el("span", "doc-example-actions");
    if (insertCall) {
      const title = "Put it at the cursor (the sketch has to load the extension)";
      actions.append(
        actionButton("insert", title, (button) => {
          insertCall(callOf(fn));
          flash(button, "inserted");
        }),
      );
    }
    actions.append(copyButton(callOf(fn), "Copy the call"));
    row.append(actions);
    return row;
  }

  function renderFunctions(entry, picked) {
    const list = el("div", "doc-ext-functions");
    const rows = [];
    for (const { title, color, functions } of groupFunctions(entry, categories)) {
      const head = el("div", "doc-ext-fn-group");
      const swatch = el("i", "doc-swatch");
      if (color) swatch.style.background = color;
      else swatch.classList.add("community");
      head.append(swatch, el("span", "", title), el("span", "doc-count", `${functions.length}`));
      const own = functions.map((fn) => renderFunction(entry, fn));
      rows.push(...own.map((row) => ({ row, head })));
      list.append(head, ...own);
    }
    if (entry.functions.some((fn) => !fn.params)) {
      const text = "(…): the extension doesn't say its parameters, see its own docs";
      list.append(el("div", "doc-ext-fn-more", text));
    }

    const folds = rows.length > FOLD_ABOVE;
    const fold = (folded) => {
      const shown = new Set(rows.slice(0, folded ? FOLDED : rows.length).map(({ head }) => head));
      rows.forEach(({ row, head }, index) => {
        row.hidden = folded && index >= FOLDED;
        head.hidden = !shown.has(head);
      });
    };
    if (folds) {
      let folded = !rows.slice(FOLDED).some(({ row }) => row.dataset.name === picked);
      const more = el("button", "doc-action doc-ext-fn-all");
      more.type = "button";
      const say = () => {
        fold(folded);
        more.textContent = folded ? `show all ${rows.length}` : "show fewer";
        more.setAttribute("aria-expanded", String(!folded));
      };
      more.addEventListener("click", () => {
        folded = !folded;
        say();
      });
      say();
      list.append(more);
    }
    return list;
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

  /** Fill the panel's detail pane with an entry's page, one function (`fn`) lit up. */
  function render(detail, { entry, group, fn }) {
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
    if (entry.functions?.length) {
      const count = entry.functions.length;
      detail.append(
        el("div", "doc-section", count === 1 ? "adds 1 function" : `adds ${count} functions`),
        renderFunctions(entry, fn?.name),
      );
    }
    if (examples.length) renderExamples(detail, entry, broken);
    if (fn) showFunction(fn.name);
  }

  /** Light a function up on the page that shows, and bring it into view. */
  function showFunction(name) {
    markFunction(name);
    const row = root?.querySelector(".doc-ext-fn.selected");
    // One further down than the fold opens the list
    if (row?.hidden) root.querySelector(".doc-ext-fn-all")?.click();
    row?.scrollIntoView({ block: "nearest" });
  }

  function renderExamples(detail, entry, broken) {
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
    showFunction,
    stop,
    /** Stop, and say so where the caption shows (the panel was hidden). */
    rest(entry) {
      if (!preview.running) return;
      stop();
      if (entry) idle(entry);
    },
  };
}
