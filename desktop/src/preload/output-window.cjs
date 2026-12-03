// Preload for the output window (src/main/outputWindow.js). Runs sandboxed
// with context isolation and exposes one thing: start(onFrame), which tells
// the main process the page is ready, after which it forwards every frame
// the Syphon/Spout output shares, as a GPU texture. The page can't reach the
// rest of the app.
const { contextBridge, ipcRenderer, sharedTexture } = require("electron");

const READY_CHANNEL = "desktop:output-window-ready";

let onFrame = null;
let receiverSet = false;

function receiveFrames() {
  if (receiverSet || !sharedTexture) return;
  receiverSet = true;
  sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture: imported }) => {
    let frame = null;
    try {
      if (onFrame) {
        frame = imported.getVideoFrame();
        // The page gets its own copy of the frame, and closes it
        await onFrame(frame);
      }
    } catch (error) {
      console.warn("[output-window] could not show the output's frame:", error);
    } finally {
      frame?.close();
      imported.release();
    }
  });
}

contextBridge.exposeInMainWorld("hydractrlOutputWindow", {
  start: async (callback) => {
    if (typeof callback !== "function") throw new TypeError("start needs a callback");
    onFrame = callback;
    receiveFrames();
    const result = await ipcRenderer.invoke(READY_CHANNEL);
    if (!result?.ok) throw new Error(result?.error || "the output window could not start");
  },
});
