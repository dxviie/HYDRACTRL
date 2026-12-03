/**
 * The displays the output window can fill, described for the menu and the
 * settings window, and found again from what the settings remember.
 *
 * Pure: it takes Electron's Display objects (or anything shaped like them),
 * so the tests need no screens. A display is remembered by its id, and by
 * its name for when the id changes, which it can when a display is plugged
 * into another port or the system restarts.
 */

/** A display's size in pixels: what the output would need to fill it pixel for pixel. */
export function pixelSize(display) {
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1;
  return {
    width: Math.round(display.bounds.width * scale),
    height: Math.round(display.bounds.height * scale),
  };
}

/**
 * Describe the displays for people: a name each (the system's, numbered when
 * two share one), their size in pixels, and which one is the primary display
 * and which one the interface is on.
 */
export function describeDisplays(displays, { primaryId = null, interfaceId = null } = {}) {
  const list = Array.isArray(displays) ? displays : [];
  const baseNames = list.map((display, index) => {
    const label = typeof display.label === "string" ? display.label.trim() : "";
    if (label) return label;
    return display.internal ? "Built-in Display" : `Display ${index + 1}`;
  });
  return list.map((display, index) => {
    const base = baseNames[index];
    const twins = baseNames.filter((name) => name === base).length;
    const nth = baseNames.slice(0, index + 1).filter((name) => name === base).length;
    const { width, height } = pixelSize(display);
    return {
      id: String(display.id),
      // The system's own name, which is what the settings remember
      label: typeof display.label === "string" ? display.label.trim() : "",
      name: twins > 1 ? `${base} (${nth})` : base,
      width,
      height,
      bounds: { ...display.bounds },
      primary: primaryId !== null && String(primaryId) === String(display.id),
      interface: interfaceId !== null && String(interfaceId) === String(display.id),
    };
  });
}

/**
 * The display the settings point at: by id, else by name when exactly one
 * display has it. Null when it isn't connected.
 */
export function findDisplay(described, { displayId, displayName }) {
  if (displayId) {
    const byId = described.find((display) => display.id === displayId);
    if (byId) return byId;
  }
  if (displayName) {
    const byName = described.filter((display) => display.label === displayName);
    if (byName.length === 1) return byName[0];
  }
  return null;
}

/**
 * Where the output window goes. Fullscreen on a display that isn't
 * connected shows it in a window instead, until the display comes back.
 */
export function resolvePlacement(outputWindow, described) {
  if (outputWindow.mode === "windowed") return { mode: "windowed", display: null, missing: false };
  if (outputWindow.mode === "fullscreen") {
    const display = findDisplay(described, outputWindow);
    if (display) return { mode: "fullscreen", display, missing: false };
    return { mode: "windowed", display: null, missing: true };
  }
  return { mode: "off", display: null, missing: false };
}

/** What the settings remember of a display chosen for the output window. */
export function rememberDisplay(display) {
  return { displayId: display.id, displayName: display.label };
}
