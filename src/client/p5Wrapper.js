/**
 * `P5`, as sketches use it: p5 in instance mode on a canvas of its own, which
 * a sketch hands to hydra (`s0.init({ src: p5.canvas })`). Made from whichever
 * p5 the page has: the bundled one (see p5-wrapper.ts) or, in the docs
 * panel's preview frame, the one loaded next to it.
 */
export function createP5Wrapper(p5) {
  return class P5Wrapper extends p5 {
    constructor({ width, height, mode } = {}) {
      const canvas = document.createElement("canvas");

      const w = width || window.innerWidth;
      const h = height || window.innerHeight;
      const m = mode || "p2d";

      super((p) => {
        p.setup = () => {
          // Create default renderer with canvas
          p.createCanvas(w, h, m, canvas);
        };
        p.draw = () => {};
      });

      this.width = w;
      this.height = h;
      this.mode = m;

      this.canvas = canvas;
      this.canvas.style.position = "absolute";
      this.canvas.style.top = "0px";
      this.canvas.style.left = "0px";
      this.canvas.style.zIndex = "-1";
    }

    show() {
      this.canvas.style.visibility = "visible";
    }

    hide() {
      this.canvas.style.visibility = "hidden";
    }
  };
}
