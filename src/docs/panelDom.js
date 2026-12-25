/**
 * Small pieces of the docs panel's DOM that its function pages and its
 * extension pages share.
 */

const COPY_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M8 8h11v13H8zM5 16H4V3h11v1"/></svg>';

/** What an example needs that a preview doesn't open by itself, as its tag says it. */
export const NEEDS = {
  camera: "needs a camera",
  screen: "needs a screen share",
  video: "needs a video",
  image: "the app's logo",
  stream: "needs a stream",
  element: "draws its own canvas",
};

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// What a flashing button says at rest, and the timer that brings it back
const flashing = new WeakMap();

/**
 * Show `text` on a button for a moment, to say what it just did. A second
 * click within that moment starts the moment again.
 */
export function flash(button, text) {
  const state = flashing.get(button) ?? { html: button.innerHTML };
  clearTimeout(state.timer);
  button.textContent = text;
  button.classList.add("done");
  state.timer = setTimeout(() => {
    button.innerHTML = state.html;
    button.classList.remove("done");
    flashing.delete(button);
  }, 1200);
  flashing.set(button, state);
}

/** One of the small buttons on an example or a load line. */
export function actionButton(label, title, onClick) {
  const button = el("button", "doc-action", label);
  button.type = "button";
  button.title = title;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick(button);
  });
  return button;
}

/** A button that copies `text` and says whether it could. */
export function copyButton(text, label) {
  const copy = actionButton("", "Copy", () => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => flash(copy, "copied"))
      .catch(() => flash(copy, "can't copy"));
  });
  copy.classList.add("doc-copy");
  copy.setAttribute("aria-label", label);
  copy.innerHTML = COPY_ICON;
  return copy;
}

const PUZZLE_ICON =
  "<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' aria-hidden='true'><path fill='none' stroke='currentColor' stroke-linecap='round' stroke-linejoin='round' stroke-width='2.2' d='M10 5V4a2 2 0 1 1 4 0v1h4a1 1 0 0 1 1 1v4h1a2 2 0 1 1 0 4h-1v5a1 1 0 0 1-1 1h-4v-1a2 2 0 1 0-4 0v1H6a1 1 0 0 1-1-1v-4H4a2 2 0 1 1 0-4h1V6a1 1 0 0 1 1-1z'/></svg>";

/** The SYSTEM panel's button that opens the docs on hydra's extensions. */
export function createExtensionsButton(doc = document) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "extensions-toggle";
  button.innerHTML = PUZZLE_ICON;
  button.title = "Hydra extensions: browse them, try their examples, add one to a sketch";
  button.setAttribute("aria-label", "Hydra extensions");
  button.setAttribute("aria-pressed", "false");
  return button;
}
