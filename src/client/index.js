import { createDocPanel } from "../DocPanel.js";
import { createMidiManager } from "../MidiManager.js";
import { createSlotsPanel } from "../SlotsPanel.js";
// Import utilities
import { createStatsPanel } from "../StatsPanel.js";
import { loadLinesChange } from "../docs/extensionCatalog.js";
import { createExtensionsButton } from "../docs/panelDom.js";
import { VERSION } from "../project.js";
import { SKETCHES, sketchSource } from "../sketches.js";
import { createCodeMirrorEditor } from "../utils/CodeMirrorEditor.js";
import { isPhone, isTablet, isTouchFirst } from "../utils/DeviceDetection.js";
import { makeDraggable, trackPointerDrag } from "../utils/Draggable.js";
import { savePanelPosition } from "../utils/PanelStorage.js";
import { createEventBus } from "./core/EventBus.js";
import { createPluginHost } from "./core/PluginHost.js";
import { createSafeStorage } from "./core/Storage.js";
import { createAudioInputs } from "./core/audioInput.js";
import { createEditorTabs } from "./core/editorTabs.js";
import { notify, notifyError } from "./core/notify.js";
import { createRenderLoop } from "./core/renderLoop.js";
import { prepareForExtensions } from "./core/scriptLoader.js";
import { executeSketch } from "./core/sketchRunner.js";
import { nextUiAction } from "./core/uiCycle.js";
import { createAudioInputPlugin } from "./plugins/AudioInputPlugin.js";
import { createAudioWatchdogPlugin } from "./plugins/AudioWatchdogPlugin.js";
import { createAutoRunPlugin } from "./plugins/AutoRunPlugin.js";
import { createBreakoutPlugin } from "./plugins/BreakoutPlugin.js";
import { createCodeOverlayPlugin } from "./plugins/CodeOverlayPlugin.js";
import { createDesktopMediaPlugin } from "./plugins/DesktopMediaPlugin.js";
import { createDesktopMirrorPlugin } from "./plugins/DesktopMirrorPlugin.js";
import { createDesktopOutputPlugin } from "./plugins/DesktopOutputPlugin.js";
import { createFeedbackPlugin } from "./plugins/FeedbackPlugin.js";
import { createInfoPanelPlugin } from "./plugins/InfoPanelPlugin.js";
import { createMidiUiPlugin } from "./plugins/MidiUiPlugin.js";
import { createMobileUiPlugin } from "./plugins/MobileUiPlugin.js";
import { createOutputSyncPlugin } from "./plugins/OutputSyncPlugin.js";
import { createRemoteControlPlugin } from "./plugins/RemoteControlPlugin.js";
import { createSlotAdvancePlugin } from "./plugins/SlotAdvancePlugin.js";
import { createTempoPlugin } from "./plugins/TempoPlugin.js";
import { createUrlSharePlugin, readSketchFromHash } from "./plugins/UrlSharePlugin.js";

// Shared application services: safe storage (never throws on quota errors or
// in private mode) and the event bus that panels and plugins communicate through.
const storage = createSafeStorage({
  onWriteError: () => {
    notifyError("Storage is full — changes may not persist. Export your banks and clear space.");
  },
});
const events = createEventBus();

// The audio input a.fft listens to, for every hydra instance on this page
// (the breakout window's too); the outputs follow through `audio:input`
const audioInputs = createAudioInputs({
  storage,
  onChange: (state) => events.emit("audio:input", state),
});

// Helper function to debounce events
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// The editor's code until a scene loads: the first starter scene
const DEFAULT_CODE = sketchSource(SKETCHES[0]);

// Runs the main instance's sketches somewhere else when a plugin sets it (the
// desktop app runs them on its Syphon/Spout output and shows that output's
// frames); null runs them on the main instance itself
let mainSketchRunner = null;

// The last sketch that ran on the main instance, { setup, main }
let runningSketch = null;

// The XY pad's values, for sketches that use them. The pad and MIDI take
// over on computers and tablets; on phones they stay centred instead of undefined.
window.nanoX ??= 0.5;
window.nanoY ??= 0.5;

// Hand focus back to the editor after a button press, as keyboard users
// expect. Not on touch screens, where it would pop up the on-screen keyboard.
function refocusEditor(editor) {
  if (!isTouchFirst()) editor.focus();
}

// Initialize a CodeMirror editor for Hydra
function initEditor() {
  const editorContent = document.getElementById("editor-content");
  const editorContainer = document.getElementById("editor-container");

  // Enable resizing on the editor container
  editorContainer.style.resize = "both";
  editorContainer.style.overflow = "auto";

  // Initialize tab state with persistent setup code
  const savedSetupCode =
    localStorage.getItem("hydractrl-setup-code") ||
    "// Setup code runs once before main code\n// Use this for audio settings, global variables, etc.\n// This only persists in your browser and will not be exported to JSON.\n\n";

  // Create the hydra editor with CodeMirror
  const editor = createCodeMirrorEditor(editorContent, DEFAULT_CODE);

  // The Sketch and Setup tabs. The setup code is saved when its tab is left.
  const tabButtons = document.querySelectorAll(".editor-tab");
  const tabs = createEditorTabs(editor, {
    main: DEFAULT_CODE,
    setup: savedSetupCode,
    saveSetup: (code) => storage.set("hydractrl-setup-code", code),
    onShow: (tab) => {
      tabButtons.forEach((button) => {
        button.classList.toggle("active", button.dataset.tab === tab);
      });
    },
  });
  tabButtons.forEach((button) => {
    button.addEventListener("click", () => {
      tabs.show(button.dataset.tab);
      refocusEditor(editor);
    });
  });
  editor.getTabCode = tabs.getTabCode;
  editor.getCurrentTab = tabs.current;
  editor.showTab = tabs.show;
  // Both tabs' code, whichever is open: setup always runs with the sketch
  editor.getAllCode = tabs.getAllCode;

  // Make the editor draggable by the handle with position persistence
  makeDraggable(editorContainer, document.getElementById("editor-handle"), "editor-panel");

  // Touch screens draw no handle for CSS resize, so styles.css shows this
  // grip in the corner instead
  const resizeGrip = document.createElement("div");
  resizeGrip.className = "resize-grip editor-resize-grip";
  editorContainer.appendChild(resizeGrip);
  let resizeFrom = null;
  trackPointerDrag(resizeGrip, {
    start: (e) => {
      e.preventDefault();
      const rect = editorContainer.getBoundingClientRect();
      resizeFrom = { x: e.clientX, y: e.clientY, rect };
    },
    move: (e) => {
      // CSS sets the minimum size; the window the maximum, so the grip stays in reach
      const { x, y, rect } = resizeFrom;
      const width = Math.min(rect.width + e.clientX - x, window.innerWidth - rect.left);
      const height = Math.min(rect.height + e.clientY - y, window.innerHeight - rect.top);
      editorContainer.style.width = `${width}px`;
      editorContainer.style.height = `${height}px`;
    },
  });

  // Add a resize observer to save dimensions when resized
  const resizeObserver = new ResizeObserver(
    debounce(() => {
      // Skip saving if editor is being dragged to avoid conflicts
      if (editorContainer.classList.contains("dragging")) return;

      // Get the position and dimensions
      const position = {
        left: Number.parseInt(editorContainer.style.left || "0"),
        top: Number.parseInt(editorContainer.style.top || "0"),
        width: editorContainer.offsetWidth,
        height: editorContainer.offsetHeight,
      };

      // Save to localStorage
      savePanelPosition("editor-panel", position);
    }, 100),
  );

  // Start observing the editor container
  resizeObserver.observe(editorContainer);

  // Create a simplified API that mimics our previous interface. Its document
  // is the sketch, whichever tab is open: slots, the autosave and shared
  // links read and replace the sketch, never the setup code.
  return {
    // Match our previous API
    state: {
      doc: {
        toString: () => tabs.getMainCode(),
        get length() {
          return tabs.getMainCode().length;
        },
      },
    },
    dispatch: ({ changes }) => {
      if (changes && changes.insert) {
        // For loadCode functionality: shows the Sketch tab with the new code
        tabs.setMainCode(changes.insert);
      }
    },
    focus: () => editor.focus(),
    // The code lights up to show it ran; the code overlay flashes with it
    flash: () => {
      editor.flash();
      events.emit("editor:flash");
    },
    // Add the raw editor object for direct access if needed
    _editor: editor,
  };
}

// Polyfill for Node.js 'global' that hydra-synth expects in the browser environment
if (typeof window !== "undefined" && typeof window.global === "undefined") {
  window.global = window;
}

// Check for WebGL support
function isWebGLSupported() {
  try {
    const canvas = document.createElement("canvas");
    return !!(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
    );
  } catch (e) {
    return false;
  }
}

// Initialize Hydra with proper canvas setup
async function initHydra() {
  try {
    // Check WebGL support first
    if (!isWebGLSupported()) {
      throw new Error("WebGL is not supported in your browser");
    }

    // Get or create the canvas element
    const canvasContainer = document.getElementById("hydra-canvas");
    const canvas = document.createElement("canvas");
    canvas.width = canvasContainer.clientWidth || 500;
    canvas.height = canvasContainer.clientHeight || 400;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvasContainer.innerHTML = "";
    canvasContainer.appendChild(canvas);

    // Ensure we have the buffer ready for WebGL to use
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Dynamically import hydra-synth
    const hydraModule = await import("hydra-synth");
    const HydraSynth = hydraModule.default || hydraModule;

    // Create a new hydra instance with explicit canvas reference
    // Thumbnails are always included in exports (small enough to fit)
    // We now use tiny 32x32 thumbnails with low quality compression

    return audioInputs.attach(
      () =>
        new HydraSynth({
          canvas: canvas,
          // Driven by our own render loop, which can be stopped (see core/renderLoop.js)
          autoLoop: false,
          detectAudio: true, // Enable audio reactivity for a.fft[]
          enableStreamCapture: false,
          numBins: 6, // Set bins for a.fft[0], a.fft[1], etc.
          numSources: 4, // Limit sources for better performance
          precision: "mediump", // Better performance
        }),
    );
  } catch (error) {
    console.error("Error initializing Hydra:", error);
    throw error; // Re-throw to handle in the calling function
  }
}

// Display error message to the user
function showErrorNotification(errorMessage) {
  // Remove any existing error notifications
  const existingErrors = document.querySelectorAll(".error-notification");
  existingErrors.forEach((el) => el.remove());

  // Create error notification element
  const errorNotification = document.createElement("div");
  errorNotification.className = "error-notification";

  // Create title
  const errorTitle = document.createElement("div");
  errorTitle.className = "error-title";
  errorTitle.textContent = "Hydra Error (click to dismiss)";

  // Create message
  const errorMessageEl = document.createElement("div");
  errorMessageEl.className = "error-message";
  errorMessageEl.textContent = errorMessage;

  // Add elements to notification
  errorNotification.appendChild(errorTitle);
  errorNotification.appendChild(errorMessageEl);

  // Add to body
  document.body.appendChild(errorNotification);

  // Allow clicking to dismiss
  errorNotification.addEventListener("click", () => {
    errorNotification.classList.add("fade-out");
    setTimeout(() => {
      if (errorNotification.parentNode) {
        document.body.removeChild(errorNotification);
      }
    }, 500);
  });

  // Auto-dismiss after 10 seconds
  setTimeout(() => {
    if (errorNotification.parentNode) {
      errorNotification.classList.add("fade-out");
      setTimeout(() => {
        if (errorNotification.parentNode) {
          document.body.removeChild(errorNotification);
        }
      }, 500);
    }
  }, 10000);
}

// Run hydra code with setup support: the editor's, or the sketch `given`
// ({ setup, main }) in its place, which leaves the editor as it is
async function runCode(editor, hydra, given = null) {
  try {
    // Get code from editor - check if it has tab support
    let setupCode = "";
    let mainCode;

    if (given) {
      setupCode = typeof given.setup === "string" ? given.setup : "";
      mainCode = typeof given.main === "string" ? given.main : "";
    } else if (editor._editor && editor._editor.getAllCode) {
      // Editor has tab support, get both setup and main code
      const allCode = editor._editor.getAllCode();
      setupCode = allCode.setup.trim();
      mainCode = allCode.main.trim();
    } else {
      // Fallback for direct editor access
      mainCode = editor.state ? editor.state.doc.toString() : editor.getCode();
    }
    // Remove any existing error notifications
    const existingErrors = document.querySelectorAll(".error-notification");
    existingErrors.forEach((el) => el.remove());

    // Shared with the output page so every render head runs sketches identically
    const sketch = { setup: setupCode, main: mainCode };
    const runner = hydra === window.mainHydra ? mainSketchRunner : null;
    const result = runner ? await runner(sketch) : await executeSketch(hydra, sketch);

    // Check if there was an error
    if (!result.success) {
      showErrorNotification(result.message);
      return false;
    }

    console.log("Hydra code executed successfully");

    // Let plugins react to a successful run on the main instance
    // (the output-sync plugin mirrors it to external render heads)
    if (hydra === window.mainHydra) {
      runningSketch = sketch;
      events.emit("sketch:run", result.runId ? { ...sketch, runId: result.runId } : sketch);
    }
    return true;
  } catch (error) {
    console.error("Error running Hydra code:", error);
    showErrorNotification(error.message || "Failed to execute Hydra code");
    return false;
  }
}

// Whether this page load has told a touch-screen user how to bring back the UI
let hiddenUiHintShown = false;

// A plugin's extra step for Ctrl/⌘+` while the UI is hidden (the code overlay
// plugin shows or hides the code over the visuals), and whether it was taken
// since the UI was last hidden (see core/uiCycle.js)
let hiddenUiStep = null;
let hiddenUiStepTaken = false;

// Show or hide the editor and all panels. Uses the visibility property to
// preserve layout. This is the single source of truth for UI visibility —
// used by the toggle button, the keyboard shortcut and startup restore.
function setUiVisibility(visible) {
  const editorContainer = document.getElementById("editor-container");
  const statsPanelElement = document.querySelector(".stats-panel");
  const slotsPanelElement = document.querySelector(".slots-panel");
  const docPanelElement = document.querySelector(".doc-panel");
  const xyPadPanelElement = document.querySelector(".xy-pad-panel");

  const xyPadVisible = storage.get("hydractrl-xy-pad-visible") === "true";
  const visibility = visible ? "visible" : "hidden";

  if (editorContainer) editorContainer.style.visibility = visibility;
  if (statsPanelElement) statsPanelElement.style.visibility = visibility;
  if (slotsPanelElement) slotsPanelElement.style.visibility = visibility;
  if (docPanelElement) docPanelElement.style.visibility = visibility;
  // Only touch the XY pad if it's supposed to be visible
  if (xyPadPanelElement && xyPadVisible) xyPadPanelElement.style.visibility = visibility;

  document.body.classList.toggle("ui-hidden", !visible);
  storage.set("hydractrl-ui-visible", visible ? "true" : "false");
  hiddenUiStepTaken = false;
  events.emit("ui:visibility", { visible });

  // Without a keyboard there is no Esc to press, so say it once
  if (!visible && isTouchFirst() && !hiddenUiHintShown) {
    hiddenUiHintShown = true;
    notify("Tap anywhere to bring back the interface", { duration: 3000 });
  }

  if (visible) {
    // Focus the editor and trigger resize after showing
    setTimeout(() => {
      if (window._editorProxy) {
        refocusEditor(window._editorProxy);
      }
      // Force a resize event to make sure sizes are updated
      window.dispatchEvent(new Event("resize"));
    }, 50);
  }
}

// Toggle editor and panel visibility
function toggleEditor() {
  const isVisible = storage.get("hydractrl-ui-visible") !== "false";
  setUiVisibility(!isVisible);
}

// Ctrl/⌘+`: hide the UI, take a plugin's step, bring the UI back
function cycleUi() {
  const visible = storage.get("hydractrl-ui-visible") !== "false";
  const action = nextUiAction({
    visible,
    hasStep: hiddenUiStep !== null,
    stepTaken: hiddenUiStepTaken,
  });
  if (action === "step") {
    hiddenUiStepTaken = true;
    hiddenUiStep();
  } else {
    setUiVisibility(action === "show");
  }
}

// Save code to local storage
function saveCode(editor) {
  const code = editor.state.doc.toString();
  storage.set("hydractrl-code", code);
}

// Load code from local storage
function loadCode(editor) {
  const savedCode = localStorage.getItem("hydractrl-code");
  if (savedCode) {
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: savedCode },
    });

    // Update mobile code overlay if available
    if (window.codeOverlay) {
      window.codeOverlay.update(savedCode);
    }
  }
}

// Check if any scenes are stored in localStorage and import default bank if none
async function importDefaultScenesIfEmpty() {
  // Check if any scenes exist in localStorage
  let hasSavedScenes = false;
  const STORAGE_KEY_PREFIX = "hydractrl-slot-";
  const getStorageKey = (bank, index) => `${STORAGE_KEY_PREFIX}bank-${bank}-slot-${index}`;

  for (let bank = 0; bank < 4; bank++) {
    for (let slot = 0; slot < 16; slot++) {
      if (localStorage.getItem(getStorageKey(bank, slot))) {
        hasSavedScenes = true;
        break;
      }
    }
    if (hasSavedScenes) break;
  }

  // If no scenes found, import the default extension pack
  if (!hasSavedScenes) {
    try {
      console.log("No saved scenes found. Importing default extension pack...");

      // Fetch the default extension pack
      const response = await fetch("/assets/banks/hydractrl-init-basic.json");
      if (!response.ok) {
        throw new Error(`Failed to fetch default extension pack: ${response.status}`);
      }

      const scenesData = await response.json();

      // Validate format
      if (!scenesData.version || !Array.isArray(scenesData.banks)) {
        throw new Error("Invalid scenes data format");
      }

      // Import all banks and slots
      scenesData.banks.forEach((bankData) => {
        const { bankIndex, slots } = bankData;

        if (bankIndex >= 0 && bankIndex < 4 && Array.isArray(slots)) {
          slots.forEach((slot) => {
            if (slot.slotIndex >= 0 && slot.slotIndex < 16 && slot.code) {
              try {
                // Decode base64 code and handle non-Latin1 characters
                const decodedCode = decodeURIComponent(atob(slot.code));

                // Save using the same key format as SlotsPanel; storage.set is
                // quota-safe so a full store can't abort the whole import
                const storageKey = getStorageKey(bankIndex, slot.slotIndex);
                storage.set(storageKey, decodedCode);

                // Save thumbnail if available in the imported data
                if (slot.thumbnail) {
                  storage.set(`${storageKey}-thumbnail`, slot.thumbnail);
                  storage.set(`${storageKey}-thumbnail-timestamp`, Date.now());
                }
              } catch (decodeError) {
                console.error("Error decoding slot data:", decodeError);
              }
            }
          });
        }
      });

      notify("Default scenes imported successfully!");

      return true;
    } catch (error) {
      console.error("Error importing default scenes:", error);
      return false;
    }
  }

  return hasSavedScenes;
}

// Run Hydra code on both main and breakout windows: the editor's, or the
// sketch `given` in its place (see runCode)
async function runCodeOnAllInstances(editor, mainHydra, given = null) {
  // Run on main Hydra instance
  const success = await runCode(editor, mainHydra, given);

  // If breakout window is active, run the same code there
  if (window.breakoutHydra && window.breakoutWindow && !window.breakoutWindow.closed) {
    try {
      await runCode(editor, window.breakoutHydra, given);
    } catch (error) {
      console.error("Error running Hydra code in breakout window:", error);
    }
  }

  return success;
}

// Initialize the application
async function init() {
  try {
    // Phones get the mobile UI; tablets such as the iPad get the full interface
    // except MIDI and the breakout window, which don't work there
    const isMobile = isPhone();
    const tablet = isTablet();

    const editor = initEditor(); // No longer async
    const hydra = await initHydra();
    const renderLoop = createRenderLoop((dt) => hydra.tick(dt));
    renderLoop.start();

    // Apply UI visibility state from localStorage right after panels are created.
    // Only applies when explicitly hidden, so first-time users see the UI.
    const applyUiVisibility = () => {
      if (storage.get("hydractrl-ui-visible") === "false") {
        setUiVisibility(false);
      }
    };

    const { P5Wrapper } = await import("./p5-wrapper.ts");

    window.P5 = P5Wrapper; // Expose P5 globally for use in the editor

    // Store references to these globally
    window.mainHydra = hydra;
    // loadScript, hydraSynth and Hydra, for extensions (see core/scriptLoader.js).
    // A script that can't be loaded doesn't stop the sketch; say which one.
    prepareForExtensions(window, hydra, {
      onFail: (message) => {
        console.warn(message);
        notifyError(message, { duration: 6000 });
      },
    });
    window.breakoutHydra = null;
    window.breakoutWindow = null;

    // Set up event listeners
    document.getElementById("run-btn").addEventListener("click", async () => {
      const success = await runCodeOnAllInstances(editor, hydra);
      if (success) {
        editor.flash(); // The code lights up to show it ran
        refocusEditor(editor); // Return focus to editor after successful run
      }
    });

    document.getElementById("save-btn").addEventListener("click", () => {
      // First save to regular storage
      saveCode(editor);

      // Then save to active slot if slots panel exists
      if (window.slotsPanel) {
        const savedSlotInfo = window.slotsPanel.saveToActiveSlot();

        // Move to next slot if the option is enabled, passing the slot we just saved to
        if (window.moveToNextSlotOnSave && window.moveToNextSlot) {
          // Add debug to check what's happening
          console.log("Save button: Moving to next slot with info:", savedSlotInfo);
          window.moveToNextSlot(savedSlotInfo);
        }
      } else {
        // Show temporary "Saved!" notification only if not using slots
        notify("Saved!", { duration: 1500 });
      }

      refocusEditor(editor); // Return focus to editor after saving
    });

    // Add keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      // Ctrl+Enter or Cmd+Enter to run code
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runCodeOnAllInstances(editor, hydra).then((success) => {
          if (success) {
            editor.flash(); // The code lights up to show it ran
            editor.focus();
          }
        });
      }

      // Ctrl+S or Cmd+S to save code
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        saveCode(editor);
        // Also save to active slot if slots panel exists
        if (window.slotsPanel) {
          const savedSlotInfo = window.slotsPanel.saveToActiveSlot();

          // Move to next slot if the option is enabled, passing the slot we just saved to
          if (window.moveToNextSlotOnSave && window.moveToNextSlot) {
            // Add debug to check what's happening
            console.log("Moving to next slot with info:", savedSlotInfo);
            window.moveToNextSlot(savedSlotInfo);
          }
        }
      }

      // (Ctrl/⌘+Y auto-run toggle lives in the AutoRunPlugin)

      // Ctrl/Cmd+` (backtick) to hide the UI, then show or hide the code over
      // the visuals, then bring the UI back. Match on the physical key (e.code)
      // so this works on international keyboard layouts where "`" needs a
      // modifier or doesn't exist (issue #7).
      if (e.code === "Backquote" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        cycleUi();
      }

      // Escape always brings the UI back when it is hidden, so there is a
      // layout-independent way to recover from a hidden UI (issue #7).
      if (e.key === "Escape" && document.body.classList.contains("ui-hidden")) {
        e.preventDefault();
        setUiVisibility(true);
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        // Hexadecimal keys 0-F (physical keys) to select slots 0-15
        let slotIndex = -1;
        const keyCode = e.code; // Use e.code for physical key identification

        // Handle Digit0 to Digit9 for slots 0-9
        if (keyCode.startsWith("Digit")) {
          const digit = Number.parseInt(keyCode.substring(5)); // e.g., "Digit0" -> 0
          if (!Number.isNaN(digit) && digit >= 0 && digit <= 9) {
            slotIndex = digit; // Digit0 maps to slot 0, Digit1 to 1, ..., Digit9 to 9
          }
        }
        // Handle KeyA to KeyF for slots 10-15
        else if (keyCode.startsWith("Key")) {
          const keyChar = keyCode.substring(3); // e.g., "KeyA" -> "A"
          if (keyChar.length === 1) {
            // Ensure it's a single character like 'A', not 'F1' etc.
            const charCode = keyChar.charCodeAt(0);
            if (charCode >= "A".charCodeAt(0) && charCode <= "F".charCodeAt(0)) {
              slotIndex = charCode - "A".charCodeAt(0) + 10; // KeyA maps to slot 10
            }
          }
        }

        // Alt/Opt+X to export scene bank. On a Mac, Option turns the key into
        // another character (≈), so the physical key counts too.
        const letter = e.key.toLowerCase();
        if (
          (letter === "x" || keyCode === "KeyX") &&
          window.slotsPanel &&
          window.slotsPanel.exportAllSlots
        ) {
          e.preventDefault();
          window.slotsPanel.exportAllSlots();
        }
        // Alt/Opt+I to import scene bank (Option+I is a dead key on a Mac)
        if (
          (letter === "i" || keyCode === "KeyI") &&
          window.slotsPanel &&
          window.slotsPanel.importSlots
        ) {
          e.preventDefault();
          window.slotsPanel.importSlots();
        }

        if (slotIndex !== -1 && window.slotsPanel) {
          e.preventDefault(); // Prevent default browser/OS action (e.g., typing special chars on Mac)
          window.slotsPanel.setActiveSlot(slotIndex);
        }
      }

      // Alt+Left/Right arrow keys to cycle between banks (only when no MIDI device is connected)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.code === "ArrowLeft" && window.slotsPanel && window.slotsPanel.cycleBank) {
          /* Use e.code */
          // Check if MIDI device is connected
          const midiConnected =
            window.midiManager &&
            window.midiManager.isConnected &&
            window.midiManager.isConnected();

          // Only allow keyboard navigation when no MIDI device is connected
          if (!midiConnected) {
            e.preventDefault();
            window.slotsPanel.cycleBank(-1); // Previous bank

            // Flash the bank dot for visual feedback
            if (window.flashActiveBankDot) {
              window.flashActiveBankDot(window.slotsPanel.getBank());
            }
          }
        }

        if (e.code === "ArrowRight" && window.slotsPanel && window.slotsPanel.cycleBank) {
          /* Use e.code */
          // Check if MIDI device is connected
          const midiConnected =
            window.midiManager &&
            window.midiManager.isConnected &&
            window.midiManager.isConnected();

          // Only allow keyboard navigation when no MIDI device is connected
          if (!midiConnected) {
            e.preventDefault();
            window.slotsPanel.cycleBank(1); // Next bank

            // Flash the bank dot for visual feedback
            if (window.flashActiveBankDot) {
              window.flashActiveBankDot(window.slotsPanel.getBank());
            }
          }
        }
      }
    });

    // Touch screens have no Esc key, so a tap brings back a hidden UI. Cancelling
    // the touch keeps its click from landing on a panel that reappears under
    // the finger.
    document.addEventListener(
      "touchend",
      (e) => {
        if (!document.body.classList.contains("ui-hidden")) return;
        e.preventDefault();
        setUiVisibility(true);
      },
      { passive: false },
    );

    // A sketch shared via URL (#sketch=...) takes precedence over saved code
    // and is deliberately NOT persisted — the user's banks stay untouched
    // unless they explicitly save (issue #5).
    const urlSketch = readSketchFromHash(window.location.hash);
    if (urlSketch !== null) {
      editor.dispatch({ changes: { insert: urlSketch } });
      notify("Loaded sketch from URL (not saved to your banks)");
    } else {
      // Load saved code if available
      loadCode(editor);
    }

    // Run initial code
    await runCodeOnAllInstances(editor, hydra);

    // Focus the editor initially
    if (!isMobile) {
      refocusEditor(editor);
    }

    // Only create certain panels based on device type
    let statsPanel, docPanel, midiManager;

    if (!isMobile) {
      // Create the stats panel using our simple implementation
      statsPanel = createStatsPanel({ midi: !tablet, breakout: !tablet });

      // Create the documentation panel (hidden by default). Its examples go
      // into the open tab at the cursor, between statements.
      const codeEditor = editor._editor;
      const extensionsButton = createExtensionsButton();
      docPanel = createDocPanel({
        onChange: () => {
          const shown = Boolean(docPanel?.showsExtension());
          extensionsButton.classList.toggle("is-active", shown);
          extensionsButton.setAttribute("aria-pressed", String(shown));
        },
        insert: (code) => {
          const { head } = codeEditor.getSelection();
          codeEditor.insertLines(head, code.split("\n"));
          codeEditor.focus();
        },
        insertCall: (call) => {
          codeEditor.insertText(call);
          codeEditor.focus();
        },
        // An extension's load lines go on top of the sketch or of the setup
        // code, in its tab, unless that code loads the extension already
        addLoadLines: (tab, load) => {
          codeEditor.showTab(tab);
          const change = loadLinesChange(codeEditor.getCode(), load);
          if (!change) return false;
          codeEditor.replaceRange(change.from, change.to, change.insert);
          return true;
        },
      });
      const docsButton = document.getElementById("docs-btn");
      const markDocsButton = () => docsButton?.classList.toggle("open", docPanel.isVisible());
      new MutationObserver(markDocsButton).observe(docPanel.panel, {
        attributes: true,
        attributeFilter: ["style"],
      });
      const openDocs = () => {
        const help = codeEditor.helpAtCursor();
        docPanel.open(help?.word, help?.extension);
      };
      docsButton?.addEventListener("click", openDocs);
      // The system panel's book opens them too
      statsPanel.docsButton.addEventListener("click", () => docPanel.toggle());
      // and the puzzle piece next to it opens them on hydra's extensions
      extensionsButton.addEventListener("click", () => docPanel.openExtensions());
      extensionsButton.addEventListener("pointerdown", (event) => event.stopPropagation());
      statsPanel.docsButton.before(extensionsButton);

      // F1 or Alt/⌥+H: the docs on the function under the cursor (the
      // physical key, as Option+H types a character on a Mac)
      document.addEventListener("keydown", (e) => {
        const altH = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === "KeyH";
        const f1 = e.key === "F1" && !e.altKey && !e.ctrlKey && !e.metaKey;
        if (!altH && !f1) return;
        e.preventDefault();
        if (document.body.classList.contains("ui-hidden")) return;
        openDocs();
      });
    } else {
      document.getElementById("docs-btn")?.remove();
    }

    // Import default scenes if there are no saved scenes in localStorage
    await importDefaultScenesIfEmpty();

    // Create the slots panel (always shown, but positioned differently on mobile)
    const slotsPanel = createSlotsPanel(editor, hydra, runCode, isMobile, {
      // Don't let slot 0 overwrite a sketch that was loaded from the URL
      keepEditorContent: urlSketch !== null,
      // For the code overlay's scenes and slots indicator
      onChange: (state) => events.emit("slots:changed", state),
      // For remote control, which tells other programs what the slots hold
      onContentChange: () => events.emit("slots:content"),
    });

    if (!isMobile) {
      // Initialize MIDI support with the slots panel (desktop only)
      midiManager = createMidiManager(slotsPanel);

      // Create XY pad panel (desktop only)
      import("./../XYPadPanel.js").then((module) => {
        const xyPadPanel = module.createXYPadPanel();
        window.xyPadPanel = xyPadPanel;

        // Set the XY pad panel in the MIDI manager
        midiManager.setXYPadPanel(xyPadPanel);

        // Set initial visibility based on localStorage
        const xyPadVisible = localStorage.getItem("hydractrl-xy-pad-visible") === "true";
        xyPadPanel.togglePanel(xyPadVisible);
      });
    }

    // (Mobile-specific UI — code overlay, dice button, hidden editor — is
    // handled by the MobileUiPlugin; the About panel by the InfoPanelPlugin.)

    // Apply UI visibility state after all panels are created
    applyUiVisibility();

    // Initialize MIDI access (not on phones or tablets)
    let midiSupported = false;
    if (!isMobile && !tablet && midiManager) {
      midiSupported = midiManager.init();
    }

    // Set up the toggle editor button
    const toggleEditorBtn = document.getElementById("toggle-editor-btn");
    if (toggleEditorBtn) {
      toggleEditorBtn.addEventListener("click", toggleEditor);
    }

    // Add to window for debugging and access
    window.statsPanel = statsPanel;
    window.slotsPanel = slotsPanel;
    window.midiManager = midiManager;
    window.docPanel = docPanel; // Expose doc panel for access
    window._editorProxy = editor; // Expose editor proxy for focus etc.
    window.toggleEditor = toggleEditor; // Expose toggle editor function

    // Set up the plugin system. Plugins receive a stable context object and
    // communicate with the rest of the app through the event bus, so they
    // can be added or removed without touching the core (see docs/PLUGINS.md).
    const pluginContext = {
      hydra,
      editor,
      runCode: () => runCodeOnAllInstances(editor, hydra),
      // Run the current code on one specific hydra instance (e.g. a breakout
      // window's), without touching the main instance
      runCodeOn: (instance) => runCode(editor, instance),
      // Run a sketch, { setup, main }, on the main and breakout instances as
      // the editor's code runs, without touching the editor; resolves to
      // whether it worked
      runSketch: (sketch) => runCodeOnAllInstances(editor, hydra, sketch || {}),
      // The main instance's animation loop: stop() and start()
      renderLoop,
      // Run the main instance's sketches elsewhere: runner(sketch) resolves to
      // { success, message?, runId? }; null runs them on the main instance again
      setSketchRunner: (runner) => {
        mainSketchRunner = typeof runner === "function" ? runner : null;
      },
      // The last sketch that ran on the main instance, { setup, main }, or null
      getRunningSketch: () => (runningSketch ? { ...runningSketch } : null),
      // Add a step to Ctrl/⌘+` while the UI is hidden: the first press after
      // hiding calls step() instead of bringing the UI back; null removes it
      setUiCycleStep: (step) => {
        hiddenUiStep = typeof step === "function" ? step : null;
      },
      // The audio input a.fft listens to: list(), choose(input), getState(),
      // and attach(create) for another hydra instance (see core/audioInput.js)
      audioInputs,
      events,
      storage,
      notify,
      isMobile,
      midi: { manager: midiManager, supported: midiSupported },
      getPanels: () => ({
        stats: statsPanel,
        slots: slotsPanel,
        doc: docPanel,
        xyPad: window.xyPadPanel,
      }),
      // The API another plugin's setup returned, by the plugin's id, or null
      getPluginApi: (id) => pluginHost.getApi(id),
    };
    const pluginHost = createPluginHost(pluginContext);
    pluginHost.register(createUrlSharePlugin());
    pluginHost.register(createAudioWatchdogPlugin());
    pluginHost.register(createAudioInputPlugin());
    pluginHost.register(createInfoPanelPlugin());
    pluginHost.register(createFeedbackPlugin());
    pluginHost.register(createAutoRunPlugin());
    pluginHost.register(createSlotAdvancePlugin());
    pluginHost.register(createBreakoutPlugin());
    pluginHost.register(createOutputSyncPlugin());
    // After output sync, which hears the tempo it starts with
    pluginHost.register(createTempoPlugin());
    // After output sync, which hears what this interface shows from the start
    pluginHost.register(createRemoteControlPlugin());
    pluginHost.register(createDesktopOutputPlugin());
    pluginHost.register(createDesktopMirrorPlugin());
    pluginHost.register(createDesktopMediaPlugin());
    pluginHost.register(createCodeOverlayPlugin());
    pluginHost.register(createMidiUiPlugin());
    pluginHost.register(createMobileUiPlugin());
    pluginHost.init();

    // Public extension point: external code (console, userscripts, future
    // built-ins) can register plugins via window.hydractrl.
    window.hydractrl = {
      version: VERSION,
      events,
      storage,
      plugins: pluginHost,
      registerPlugin: (plugin) => pluginHost.register(plugin),
    };
  } catch (error) {
    console.error("Error initializing application:", error);
    // Never fail silently into a black screen: tell the user what happened.
    showErrorNotification(
      `HYDRACTRL failed to start: ${error.message || error}. ` +
        "Check the console for details (WebGL support is required).",
    );
  }
}

// Start the app when DOM is loaded
document.addEventListener("DOMContentLoaded", init);
