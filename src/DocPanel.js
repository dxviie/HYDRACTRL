import hydraData from "./data/hydra-functions.json" assert { type: "json" };
import { createDocPreview } from "./docs/DocPreview.js";
/**
 * Documentation Panel: hydra's functions as a tree on the left (categories
 * that fold, a filter on top), the picked function on the right: what it
 * does, its parameters, and examples to run in a small preview of their own,
 * insert into the sketch or copy. F1 or Alt/⌥+H opens it on the function
 * under the editor's cursor (see `open`).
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
import { trackPointerDrag } from "./utils/Draggable.js";
import { loadPanelPosition, savePanelPosition } from "./utils/PanelStorage.js";

const STATE_KEY = "hydractrl-doc-state";
const DEFAULT_SIZE = { width: 760, height: 620 };
const MIN_SIZE = { width: 420, height: 260 };

const NEEDS = {
  camera: "needs a camera",
  screen: "needs a screen share",
  video: "needs a video",
  image: "the app's logo",
  stream: "needs a stream",
  element: "draws its own canvas",
};

const ASKING = {
  camera: "asking for a camera: allow it in the browser…",
  screen: "pick a screen or window to share…",
  video: "loading the video…",
  image: "loading the picture…",
};

const COPY_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M8 8h11v13H8zM5 16H4V3h11v1"/></svg>';

function readState() {
  try {
    const state = JSON.parse(localStorage.getItem(STATE_KEY) || "{}");
    return {
      selected: typeof state.selected === "string" ? state.selected : null,
      open: Array.isArray(state.open) ? state.open : ["sources"],
      preview: state.preview !== false,
    };
  } catch (_error) {
    return { selected: null, open: ["sources"], preview: true };
  }
}

function writeState(state) {
  try {
    localStorage.setItem(
      STATE_KEY,
      JSON.stringify({ selected: state.selected, open: [...state.open], preview: state.preview }),
    );
  } catch (_error) {
    // storage full or blocked: the panel works without it
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {object} [options]
 * @param {(code: string) => void} [options.insert] put an example into the sketch at the cursor
 */
export function createDocPanel({ insert } = {}) {
  const saved = readState();
  const state = {
    selected: entryFor(hydraData, saved.selected) ?? "osc",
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
  filter.setAttribute("aria-label", "Filter hydra functions");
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

  function save() {
    writeState(state);
  }

  // --- tree ---------------------------------------------------------------

  function renderTree() {
    const filtered = state.filter.trim() !== "";
    const categories = filterCategories(hydraData, state.filter);
    tree.replaceChildren();
    if (!categories.length) {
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
        if (name === state.selected) {
          item.classList.add("selected");
          item.setAttribute("aria-selected", "true");
        }
        tree.append(item);
      }
    }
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
    const shown = visibleFunctions(filterCategories(hydraData, state.filter), () => true, true);
    // Show the best match while typing: the name itself, or the first hit
    const exact = shown.find((name) => name.toLowerCase() === state.filter.trim().toLowerCase());
    if (state.filter.trim() && shown.length && !shown.includes(state.selected)) {
      select(exact ?? shown[0], { keepFocus: true });
    } else if (exact && exact !== state.selected) {
      select(exact, { keepFocus: true });
    } else {
      renderTree();
    }
  });

  function step(delta) {
    const filtered = state.filter.trim() !== "";
    const shown = visibleFunctions(
      filterCategories(hydraData, state.filter),
      (key) => state.open.has(key),
      filtered,
    );
    if (!shown.length) return;
    const at = shown.indexOf(state.selected);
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
    const entry = hydraData.functions[name];
    const category = categoryOf(hydraData, name);
    detail.replaceChildren();
    detail.scrollTop = 0;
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
    const copy = el("button", "doc-action doc-copy");
    copy.type = "button";
    copy.title = "Copy";
    copy.setAttribute("aria-label", "Copy the example");
    copy.innerHTML = COPY_ICON;
    copy.addEventListener("click", (event) => {
      event.stopPropagation();
      navigator.clipboard
        ?.writeText(example.code)
        .then(() => flash(copy, "copied"))
        .catch(() => flash(copy, "can't copy"));
    });
    actions.append(copy);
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

  function flash(button, text) {
    const before = button.innerHTML;
    button.textContent = text;
    button.classList.add("done");
    setTimeout(() => {
      button.innerHTML = before;
      button.classList.remove("done");
    }, 1200);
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
    if (!hydraData.functions[name]) return;
    state.selected = name;
    const category = categoryOf(hydraData, name);
    if (category && !state.open.has(category.key)) state.open.add(category.key);
    save();
    renderTree();
    renderDetail();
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
  }

  function hide() {
    panel.style.display = "none";
    preview.stop();
    state.example = -1;
    updateActive();
  }

  /**
   * Open the docs on `word` (a function name from the code) when it has docs;
   * with no such word, open as they were, or close them if they are open.
   */
  function open(word) {
    const name = entryFor(hydraData, word);
    if (name) {
      if (panel.style.display === "none") {
        state.selected = name;
        const category = categoryOf(hydraData, name);
        if (category) state.open.add(category.key);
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
    isVisible: () => panel.style.display !== "none",
  };
}
