// Output window: draws each frame the Syphon/Spout output shares, at its own
// size, letterboxed into the window by CSS. Nothing else goes on screen: no
// text, no cursor. Until the output runs, the window stays black.
(() => {
  const api = window.hydractrlOutputWindow;
  const canvas = document.getElementById("frame");
  if (!api || !canvas) return;

  let context = null;
  let drawErrorLogged = false;

  function draw(frame) {
    try {
      const width = frame.displayWidth;
      const height = frame.displayHeight;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        context = null;
      }
      if (!context) {
        context = canvas.getContext("2d");
        // Replace the pixels, alpha included, rather than blend over the last frame
        context.globalCompositeOperation = "copy";
      }
      context.drawImage(frame, 0, 0, width, height);
    } catch (error) {
      if (!drawErrorLogged) {
        drawErrorLogged = true;
        console.warn("[output-window] could not draw the output's frame:", error);
      }
    } finally {
      frame.close();
    }
  }

  api.start(draw).catch((error) => console.error("[output-window] could not start:", error));
})();
