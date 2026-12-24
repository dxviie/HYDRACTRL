import p5 from "p5";

import { createP5Wrapper } from "./p5Wrapper.js";

/** `P5` for sketches, on the p5 bundled with the app (see p5Wrapper.js). */
export const P5Wrapper = createP5Wrapper(p5);
