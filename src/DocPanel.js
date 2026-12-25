import extensionNotes from "./data/hydra-extensions-notes.json" assert { type: "json" };
import catalog from "./data/hydra-extensions.json" assert { type: "json" };
import hydraData from "./data/hydra-functions.json" assert { type: "json" };
import { createDocPreview } from "./docs/DocPreview.js";
/**
 * Documentation Panel: hydra's functions as a tree on the left (categories
 * that fold, a filter on top), the picked function on the right: what it
 * does, its parameters, and examples to run in a small preview of their own,
 * insert into the sketch or copy. F1 or Alt/⌥+H opens it on the function
 * under the editor's cursor (see `open`).
 *
 * Under hydra's functions the tree lists hydra's community extensions, the
 * external libraries and the example groups (docs/extensionCatalog.js); one
 * filter searches both. An entry of those has a page of another kind
 * (docs/extensionView.js), and is named in the selection by a key of its own
 * (`ext:<id>`), as its groups are in the set of open ones. The functions an
 * extension adds are on its page; the filter finds them too and lists them
 * under it, each with a key of its own (`ext:<id>#<function>`) that opens the
 * page with its row lit up.
 */
import {
  categoryOf,
  entryFor,
  examplesOf,
  filterCategories,
  firstAutoExample,
  runsByItself,
  signatureOf,
  signatureText,
  visibleFunctions,
} from "./docs/docsData.js";
import {
  entryKey,
  filterGroups,
  findEntry,
  functionKey,
  matchingFunctions,
} from "./docs/extensionCatalog.js";
import { prefixOf } from "./docs/extensionFunctions.js";
import { createExtensionView } from "./docs/extensionView.js";
import { NEEDS, copyButton, el, flash } from "./docs/panelDom.js";
import { trackPointerDrag } from "./utils/Draggable.js";
import { loadPanelPosition, savePanelPosition } from "./utils/PanelStorage.js";

const STATE_KEY = "hydractrl-doc-state";
const DEFAULT_SIZE = { width: 760, height: 620 };
const MIN_SIZE = { width: 420, height: 260 };

const ASKING = {
  camera: "asking for a camera: allow it in the browser…",
  screen: "pick a screen or window to share…",
  video: "loading the video…",
  image: "loading the picture…",
};

function readState() {
  try {
    const state = JSON.parse(localStorage.getItem(STATE_KEY) || "{}");
    return {
      selected: typeof state.selected === "string" ? state.selected : null,
      extension: typeof state.extension === "string" ? state.extension : null,
      open: Array.isArray(state.open) ? state.open : ["sources"],
      preview: state.preview !== false,
    };
  } catch (_error) {
    return { selected: null, extension: null, open: ["sources"], preview: true };
  }
}

function writeState(state) {
  try {
    localStorage.setItem(
      STATE_KEY,
      JSON.stringify({
        selected: state.selected,
        extension: state.extension,
        open: [...state.open],
        preview: state.preview,
      }),
    );
  } catch (_error) {
    // storage full or blocked: the panel works without it
  }
}

// A group of extensions in the set of open categories
const groupKey = (group) => entryKey(group.key);
// The entry's key in the key of one of its functions; any other key as it is
const withoutFunction = (key) => key?.split("#")[0];

/**
 * @param {object} [options]
 * @param {(code: string) => void} [options.insert] put an example into the sketch at the cursor
 * @param {(call: string) => void} [options.insertCall] put a call right where the cursor is
 * @param {(tab: "main" | "setup", load: string) => boolean} [options.addLoadLines] put an
 *   extension's load lines on top of the sketch or the setup code; false when they are there
 * @param {() => void} [options.onChange] called when the panel shows something else, or hides
 */
export function createDocPanel({ insert, insertCall, addLoadLines, onChange = () => {} } = {}) {
  const saved = readState();
  const known = (key) => entryFor(hydraData, key) ?? (findEntry(catalog, key) ? key : null);
  const state = {
    selected: known(saved.selected) ?? "osc",
    // The extension looked at last, which the extensions button comes back to
    extension: findEntry(catalog, saved.extension) ? saved.extension : null,
    open: new Set(saved.open),
    preview: saved.preview,
    filter: "",
    example: -1,
  };

  const savedPosition = loadPanelPosition("doc-panel");
  const panel = el("div", "doc-panel");
  panel.id = "doc-panel";
  panel.style.display = "none";
  panel.style.left = `${savedPosition?.left ?? 60}px`;
  panel.style.top = `${savedPosition?.top ?? 60}px`;
  // Panels saved before the tree was there are too narrow for it
  panel.style.width = `${Math.max(savedPosition?.width ?? 0, DEFAULT_SIZE.width)}px`;
  panel.style.height = `${savedPosition?.height ?? DEFAULT_SIZE.height}px`;

  // Title bar
  const handle = el("div", "doc-handle");
  handle.append(el("div", "doc-title", "HYDRA DOCS"));
  const keys = el("span", "doc-keys shortcut", "F1 · Alt/⌥+H");
  keys.title = "Open the docs on the function under the cursor";
  handle.append(keys);
  const closeButton = el("button", "doc-close", "×");
  closeButton.title = "Close (Esc)";
  closeButton.setAttribute("aria-label", "Close the docs");
  closeButton.addEventListener("click", () => hide());
  handle.append(closeButton);

  // Tree
  const side = el("div", "doc-side");
  const filter = el("input", "doc-filter");
  filter.type = "search";
  filter.placeholder = "filter… ↑↓";
  filter.setAttribute("aria-label", "Filter hydra's functions and extensions");
  filter.spellcheck = false;
  const tree = el("div", "doc-tree");
  tree.setAttribute("role", "tree");
  side.append(filter, tree);

  // Detail
  const detail = el("div", "doc-detail");
  const body = el("div", "doc-body");
  body.append(side, detail);

  const grip = el("div", "resize-grip");
  panel.append(handle, body, grip);

  const preview = createDocPreview();
  const previewCaption = el("span", "doc-preview-caption");
  let runToken = 0;
  const extensionView = createExtensionView({
    catalog,
    notes: extensionNotes,
    categories: hydraData.categories,
    insert,
    insertCall,
    addLoadLines,
    // A row picked on the page: the page stays as it is, examples running
    onFunction: (name) => {
      const { entry } = findEntry(catalog, state.selected);
      state.selected = name ? functionKey(entry.id, name) : entryKey(entry.id);
      state.extension = state.selected;
      save();
      renderTree();
    },
  });

  function save() {
    writeState(state);
  }

  // --- tree ---------------------------------------------------------------

  function renderTree() {
    const filtered = state.filter.trim() !== "";
    const selected = shownKey();
    const categories = filterCategories(hydraData, state.filter);
    const groups = filterGroups(catalog, state.filter);
    tree.replaceChildren();
    if (!categories.length && !groups.length) {
      tree.append(el("div", "doc-empty", "nothing matches"));
      return;
    }
    for (const category of categories) {
      const open = filtered || state.open.has(category.key);
      const row = el("button", "doc-cat");
      row.type = "button";
      row.setAttribute("aria-expanded", String(open));
      row.dataset.category = category.key;
      const swatch = el("i", "doc-swatch");
      swatch.style.background = category.color;
      row.append(
        el("span", "doc-fold", open ? "▾" : "▸"),
        swatch,
        el("span", "doc-cat-name", category.title.toLowerCase()),
        el("span", "doc-count", String(category.functions.length)),
      );
      tree.append(row);
      if (!open) continue;
      for (const name of category.functions) {
        const item = el("button", "doc-fn", name);
        item.type = "button";
        item.dataset.fn = name;
        item.setAttribute("role", "treeitem");
        if (name === selected) {
          item.classList.add("selected");
          item.setAttribute("aria-selected", "true");
        }
        tree.append(item);
      }
    }

    // hydra's community extensions, external libraries and example groups
    if (groups.length) tree.append(el("div", "doc-divider", "community"));
    for (const group of groups) {
      const open = filtered || state.open.has(groupKey(group));
      const row = el("button", "doc-cat");
      row.type = "button";
      row.setAttribute("aria-expanded", String(open));
      row.dataset.category = groupKey(group);
      row.append(
        el("span", "doc-fold", open ? "▾" : "▸"),
        el("i", "doc-swatch community"),
        el("span", "doc-cat-name", group.title.toLowerCase()),
        el("span", "doc-count", String(group.entries.length)),
      );
      tree.append(row);
      if (!open) continue;
      for (const entry of group.entries) {
        const item = el("button", "doc-fn doc-ext", entry.name);
        item.type = "button";
        item.dataset.fn = entryKey(entry.id);
        item.title = entry.name;
        item.setAttribute("role", "treeitem");
        if (item.dataset.fn === selected) {
          item.classList.add("selected");
          item.setAttribute("aria-selected", "true");
        }
        tree.append(item);
        // The functions the filter found it by, or found besides
        const found = matchingFunctions(entry, state.filter);
        item.classList.toggle("found", found.length > 0);
        for (const fn of found) {
          const row = el("button", "doc-fn doc-ext-hit", `${prefixOf(fn)}${fn.name}`);
          row.type = "button";
          row.dataset.fn = functionKey(entry.id, fn.name);
          row.setAttribute("role", "treeitem");
          if (row.dataset.fn === selected) {
            row.classList.add("selected");
            row.setAttribute("aria-selected", "true");
          }
          tree.append(row);
        }
      }
    }
  }

  // What the tree lists, top to bottom: function names, then entry keys.
  // Folded categories are skipped unless the tree is filtered.
  function shownKeys() {
    const filtered = state.filter.trim() !== "";
    const functions = visibleFunctions(
      filterCategories(hydraData, state.filter),
      (key) => state.open.has(key),
      filtered,
    );
    const entries = filterGroups(catalog, state.filter).flatMap((group) =>
      filtered || state.open.has(groupKey(group))
        ? group.entries.flatMap((entry) => [
            entryKey(entry.id),
            ...matchingFunctions(entry, state.filter).map((fn) => functionKey(entry.id, fn.name)),
          ])
        : [],
    );
    return [...functions, ...entries];
  }

  // What the tree lights up for the selection: a function of an extension is
  // listed only while the filter finds it, else its extension stands for it
  function shownKey() {
    const found = findEntry(catalog, state.selected);
    if (!found?.fn || matchingFunctions(found.entry, state.filter).includes(found.fn)) {
      return state.selected;
    }
    return withoutFunction(state.selected);
  }

  // A key as the tree shows it: the function's name, the entry's name
  function labelOf(key) {
    const found = findEntry(catalog, key);
    return found ? (found.fn ?? found.entry).name : key;
  }

  tree.addEventListener("click", (event) => {
    const fn = event.target.closest("[data-fn]");
    if (fn) {
      select(fn.dataset.fn);
      return;
    }
    const cat = event.target.closest("[data-category]");
    if (cat && !state.filter.trim()) {
      const key = cat.dataset.category;
      if (state.open.has(key)) state.open.delete(key);
      else state.open.add(key);
      save();
      renderTree();
    }
  });

  filter.addEventListener("input", () => {
    state.filter = filter.value;
    const shown = shownKeys();
    // Show the best match while typing: the name itself, the first name it is
    // in, or the first hit
    const needle = state.filter.trim().toLowerCase();
    const exact = shown.find((key) => labelOf(key).toLowerCase() === needle);
    if (needle && shown.length && !shown.includes(state.selected)) {
      const named = shown.find((key) => labelOf(key).toLowerCase().includes(needle));
      select(exact ?? named ?? shown[0], { keepFocus: true });
    } else if (exact && exact !== state.selected) {
      select(exact, { keepFocus: true });
    } else {
      renderTree();
    }
  });

  function step(delta) {
    const shown = shownKeys();
    if (!shown.length) return;
    const at = shown.indexOf(shownKey());
    const next = at === -1 ? 0 : Math.min(shown.length - 1, Math.max(0, at + delta));
    select(shown[next], { keepFocus: true });
  }

  filter.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape") {
      event.stopPropagation();
      if (filter.value) {
        filter.value = "";
        state.filter = "";
        renderTree();
      } else {
        hide();
      }
    }
  });

  tree.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
      tree.querySelector(".doc-fn.selected")?.focus();
    }
  });

  // --- detail -------------------------------------------------------------

  function renderDetail() {
    const name = state.selected;
    detail.replaceChildren();
    detail.scrollTop = 0;
    extensionView.stop();
    const found = findEntry(catalog, name);
    onChange();
    if (found) {
      // An extension's page; the functions' preview rests meanwhile
      preview.stop();
      state.example = -1;
      extensionView.render(detail, found);
      return;
    }
    const entry = hydraData.functions[name];
    const category = categoryOf(hydraData, name);
    if (!entry) {
      detail.append(el("div", "doc-empty", "pick a function on the left"));
      return;
    }
    detail.style.setProperty("--doc-category", category?.color ?? "currentColor");

    const crumb = el("div", "doc-crumb", `${category?.title.toLowerCase() ?? ""} › ${name}`);
    const signature = signatureOf(hydraData, name);
    const sig = el("div", "doc-signature");
    sig.append(
      el("span", "doc-sig-prefix", signature.prefix),
      el("span", "doc-sig-name", signature.name),
      el("span", "doc-sig-args", signature.call ? `(${signature.args})` : signature.args),
    );
    sig.title = signatureText(signature);
    const description = el("p", "doc-description", entry.description);
    detail.append(crumb, sig, description);

    if (entry.params?.length) {
      const params = el("div", "doc-params");
      for (const param of entry.params) {
        params.append(
          el("span", "doc-param-name", param.name),
          el("span", "doc-param-default", param.default ?? ""),
          el("span", "doc-param-text", param.description ?? ""),
        );
      }
      detail.append(params);
    }

    const examples = examplesOf(hydraData, name);
    const layout = el("div", "doc-examples-layout");
    const list = el("div", "doc-examples");
    examples.forEach((example, index) => {
      list.append(renderExample(example, index));
    });

    const box = el("div", "doc-preview");
    const frame = el("div", "doc-preview-frame");
    frame.append(preview.canvas);
    const toggle = el("label", "doc-preview-toggle");
    const checkbox = el("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.preview;
    checkbox.addEventListener("change", () => {
      state.preview = checkbox.checked;
      save();
      if (state.preview) {
        const index = state.example >= 0 ? state.example : firstAutoExample(examples);
        if (index >= 0) runInPreview(index);
      } else {
        preview.stop();
        state.example = -1;
        markRunning();
        previewCaption.textContent = "preview off";
      }
      updateActive();
    });
    toggle.append(checkbox, el("span", "", "preview"));
    const foot = el("div", "doc-preview-foot");
    foot.append(previewCaption, toggle);
    box.append(frame, foot);

    layout.append(list, box);
    detail.append(el("div", "doc-section", "examples"), layout);

    if (entry.seeAlso?.length) {
      const also = el("div", "doc-see-also");
      also.append(el("span", "", "see also"));
      for (const other of entry.seeAlso) {
        if (!hydraData.functions[other]) continue;
        const link = el("button", "doc-link", other);
        link.type = "button";
        link.addEventListener("click", () => select(other));
        also.append(link);
      }
      detail.append(also);
    }

    state.example = -1;
    if (!state.preview) {
      preview.stop();
      previewCaption.textContent = "preview off";
    } else {
      const first = firstAutoExample(examples);
      if (first >= 0) runInPreview(first);
      else {
        preview.stop();
        previewCaption.textContent = "press run to try one";
      }
    }
  }

  function renderExample(example, index) {
    const card = el("div", "doc-example");
    card.dataset.example = String(index);
    const head = el("div", "doc-example-head");
    head.append(el("span", "doc-example-title", example.title));
    if (example.needs) {
      const needs = el("span", "doc-example-needs", NEEDS[example.needs] ?? "");
      needs.dataset.label = needs.textContent;
      head.append(needs);
    }
    const actions = el("span", "doc-example-actions");
    const run = el("button", "doc-action", "run");
    run.type = "button";
    run.title = runsByItself(example)
      ? "Show it in the preview (your sketch keeps playing)"
      : `${NEEDS[example.needs]}: run asks for it, then shows it in the preview`;
    run.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!state.preview) {
        state.preview = true;
        save();
        const box = detail.querySelector(".doc-preview-toggle input");
        if (box) box.checked = true;
        updateActive();
      }
      runInPreview(index);
    });
    actions.append(run);
    if (insert) {
      const put = el("button", "doc-action", "insert");
      put.type = "button";
      put.title = "Put it into your sketch at the cursor";
      put.addEventListener("click", (event) => {
        event.stopPropagation();
        insert(example.code);
        flash(put, "inserted");
      });
      actions.append(put);
    }
    actions.append(copyButton(example.code, "Copy the example"));
    head.append(actions);
    const code = el("pre", "doc-example-code", example.code);
    card.append(head, code);
    // A click on the card shows it. One that would ask for a camera or a
    // screen waits for run, and its tag lights up to say why.
    card.addEventListener("click", (event) => {
      if (window.getSelection?.().toString()) return; // selecting code to copy
      if (event.target.closest("button")) return;
      if (!state.preview) return;
      if (runsByItself(example)) runInPreview(index);
      else pointToNeeds(card, example);
    });
    return card;
  }

  // Light up why an example didn't start: what it needs, and that run asks
  function pointToNeeds(card, example) {
    const needs = card.querySelector(".doc-example-needs");
    if (!needs || needs.classList.contains("error")) return;
    needs.textContent = `${needs.dataset.label} · press run`;
    needs.classList.remove("alert");
    void needs.offsetWidth; // restart the animation on a second click
    needs.classList.add("alert");
    previewCaption.textContent = `${NEEDS[example.needs]}: press run to allow it`;
    previewCaption.classList.remove("error");
    clearTimeout(needs._reset);
    needs._reset = setTimeout(() => {
      if (needs.classList.contains("error")) return;
      needs.classList.remove("alert");
      needs.textContent = needs.dataset.label;
    }, 2400);
  }

  // Show on the example's own tag why it couldn't start, until the next run
  function markFailure(index, message) {
    const card = detail.querySelector(`.doc-example[data-example="${index}"]`);
    const needs = card?.querySelector(".doc-example-needs");
    if (!needs) return;
    clearTimeout(needs._reset);
    needs.classList.remove("alert");
    needs.classList.add("error");
    needs.textContent = message;
  }

  function clearFailures() {
    for (const needs of detail.querySelectorAll(".doc-example-needs")) {
      clearTimeout(needs._reset);
      needs.classList.remove("error", "alert");
      needs.textContent = needs.dataset.label;
    }
  }

  function markRunning() {
    for (const card of detail.querySelectorAll(".doc-example")) {
      card.classList.toggle("running", Number(card.dataset.example) === state.example);
    }
  }

  async function runInPreview(index) {
    const example = examplesOf(hydraData, state.selected)[index];
    if (!example) return;
    state.example = index;
    markRunning();
    const token = ++runToken;
    clearFailures();
    previewCaption.classList.remove("error");
    previewCaption.textContent = ASKING[example.needs] ?? "…";
    const result = await preview.run(example.code);
    if (token !== runToken) return;
    previewCaption.textContent = result.success ? example.title : `error: ${result.message}`;
    previewCaption.classList.toggle("error", !result.success);
    if (!result.success && example.needs) markFailure(index, result.message);
  }

  function select(name, { keepFocus = false } = {}) {
    const found = findEntry(catalog, name);
    if (!found && !hydraData.functions[name]) return;
    // From one function to another of the same extension the page stays
    const samePage =
      found?.fn &&
      panel.style.display !== "none" &&
      withoutFunction(name) === withoutFunction(state.selected);
    state.selected = name;
    if (found) state.extension = name;
    const category = found ? groupKey(found.group) : categoryOf(hydraData, name)?.key;
    if (category && !state.open.has(category)) state.open.add(category);
    save();
    renderTree();
    if (samePage) extensionView.showFunction(found.fn.name);
    else renderDetail();
    const item = tree.querySelector(".doc-fn.selected");
    item?.scrollIntoView({ block: "nearest" });
    if (!keepFocus) item?.focus({ preventScroll: true });
  }

  // --- show and hide ------------------------------------------------------

  // Draw the preview only while it can be seen
  function updateActive() {
    const visible =
      panel.style.display !== "none" && !document.body.classList.contains("ui-hidden");
    preview.setActive(visible && state.preview);
    // An extension's example is not paused but ended: its frame goes
    if (!visible) extensionView.rest(findEntry(catalog, state.selected)?.entry);
  }
  new MutationObserver(updateActive).observe(document.body, {
    attributes: true,
    attributeFilter: ["class"],
  });

  function fitToWindow() {
    const top = Math.max(0, Number.parseInt(panel.style.top) || 0);
    const maxHeight = Math.max(MIN_SIZE.height, window.innerHeight - top - 20);
    if (panel.offsetHeight > maxHeight) panel.style.height = `${maxHeight}px`;
    const left = Number.parseInt(panel.style.left) || 0;
    const maxWidth = Math.max(MIN_SIZE.width, window.innerWidth - left - 10);
    if (panel.offsetWidth > maxWidth) panel.style.width = `${maxWidth}px`;
  }

  function show() {
    const wasHidden = panel.style.display === "none";
    panel.style.display = "flex";
    fitToWindow();
    if (wasHidden) {
      renderTree();
      renderDetail();
    }
    updateActive();
    onChange();
  }

  function hide() {
    panel.style.display = "none";
    preview.stop();
    state.example = -1;
    updateActive();
    onChange();
  }

  /**
   * Open the docs on `word` (a function name from the code) when it has docs,
   * hydra's or, with `extension` (an entry's id), that extension's; with no
   * such word, open as they were, or close them if they are open.
   */
  function open(word, extension = null) {
    const key = extension ? functionKey(extension, word) : null;
    const found = findEntry(catalog, key);
    const name = found?.fn ? key : entryFor(hydraData, word);
    if (name) {
      if (panel.style.display === "none") {
        state.selected = name;
        if (found) state.extension = name;
        const category = found ? groupKey(found.group) : categoryOf(hydraData, name)?.key;
        if (category) state.open.add(category);
        save();
        show();
      } else select(name);
      tree.querySelector(".doc-fn.selected")?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (panel.style.display === "none") {
      show();
      filter.focus();
    } else hide();
  }

  /**
   * Open the docs on the extensions: the one looked at last, or the first.
   * Closes them when they are open on an extension already.
   */
  function openExtensions() {
    const visible = panel.style.display !== "none";
    if (visible && findEntry(catalog, state.selected)) {
      hide();
      return;
    }
    const first = catalog.groups.find((group) => group.entries.length);
    if (!first) return;
    const key = state.extension ?? entryKey(first.entries[0].id);
    if (!visible) {
      state.selected = key;
      state.extension = key;
      state.open.add(groupKey(findEntry(catalog, key).group));
      save();
      show();
    } else select(key);
    tree.querySelector(".doc-fn.selected")?.scrollIntoView({ block: "nearest" });
  }

  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target !== filter) {
      event.stopPropagation();
      hide();
    }
  });

  // --- move and resize ------------------------------------------------------

  function savePosition() {
    savePanelPosition("doc-panel", {
      left: Number.parseInt(panel.style.left),
      top: Number.parseInt(panel.style.top),
      width: Number.parseInt(panel.style.width),
      height: Number.parseInt(panel.style.height),
    });
  }

  let resizeFrom = null;
  trackPointerDrag(grip, {
    start: (e) => {
      resizeFrom = { x: e.clientX, y: e.clientY, w: panel.offsetWidth, h: panel.offsetHeight };
      e.preventDefault();
      e.stopPropagation();
    },
    move: (e) => {
      const width = Math.max(MIN_SIZE.width, resizeFrom.w + e.clientX - resizeFrom.x);
      const height = Math.max(MIN_SIZE.height, resizeFrom.h + e.clientY - resizeFrom.y);
      panel.style.width = `${width}px`;
      panel.style.height = `${height}px`;
      savePosition();
    },
  });

  let offsetX = 0;
  let offsetY = 0;
  trackPointerDrag(handle, {
    start: (e) => {
      if (e.target.closest("button")) return false;
      panel.classList.add("dragging");
      const rect = panel.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
    },
    move: (e) => {
      // Keep the title bar on screen, or there is nothing left to drag it back by
      const top = Math.min(
        Math.max(0, e.clientY - offsetY),
        window.innerHeight - handle.offsetHeight,
      );
      panel.style.left = `${e.clientX - offsetX}px`;
      panel.style.top = `${top}px`;
    },
    end: () => {
      panel.classList.remove("dragging");
      savePosition();
    },
  });

  document.body.appendChild(panel);

  return {
    panel,
    toggle: () => (panel.style.display === "none" ? show() : hide()),
    show,
    hide,
    open,
    openExtensions,
    isVisible: () => panel.style.display !== "none",
    /** Whether the panel is open on an extension rather than a function. */
    showsExtension: () =>
      panel.style.display !== "none" && Boolean(findEntry(catalog, state.selected)),
  };
}
