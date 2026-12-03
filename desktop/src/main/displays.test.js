import { describe, expect, test } from "bun:test";
import {
  describeDisplays,
  findDisplay,
  pixelSize,
  rememberDisplay,
  resolvePlacement,
} from "./displays.js";

const laptop = {
  id: 1,
  label: "Built-in Retina Display",
  internal: true,
  scaleFactor: 2,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
};
const projector = {
  id: 69733382,
  label: "EPSON PJ",
  internal: false,
  scaleFactor: 1,
  bounds: { x: 1512, y: 0, width: 1920, height: 1080 },
};

describe("displays", () => {
  test("measures a display in pixels, not in points", () => {
    expect(pixelSize(laptop)).toEqual({ width: 3024, height: 1964 });
    expect(pixelSize(projector)).toEqual({ width: 1920, height: 1080 });
    expect(pixelSize({ ...projector, scaleFactor: 1.5 })).toEqual({ width: 2880, height: 1620 });
  });

  test("names every display, numbering twins and those without a name", () => {
    const described = describeDisplays(
      [
        laptop,
        projector,
        { ...projector, id: 7, bounds: { ...projector.bounds, x: 3432 } },
        { id: 9, label: "", internal: false, scaleFactor: 1, bounds: projector.bounds },
      ],
      { primaryId: 1, interfaceId: 69733382 },
    );
    expect(described.map((display) => display.name)).toEqual([
      "Built-in Retina Display",
      "EPSON PJ (1)",
      "EPSON PJ (2)",
      "Display 4",
    ]);
    expect(described[0]).toMatchObject({ id: "1", primary: true, interface: false });
    expect(described[1]).toMatchObject({ id: "69733382", primary: false, interface: true });
    expect(described[1].label).toBe("EPSON PJ");
  });

  test("finds a display again by id, or by name when its id changed", () => {
    const described = describeDisplays([laptop, projector]);
    expect(findDisplay(described, { displayId: "69733382", displayName: "" })?.name).toBe(
      "EPSON PJ",
    );
    expect(findDisplay(described, { displayId: "12345", displayName: "EPSON PJ" })?.id).toBe(
      "69733382",
    );
    expect(findDisplay(described, { displayId: "12345", displayName: "Gone" })).toBeNull();
    expect(findDisplay(described, { displayId: "", displayName: "" })).toBeNull();
  });

  test("doesn't guess between two displays with the same name", () => {
    const described = describeDisplays([projector, { ...projector, id: 7 }]);
    expect(findDisplay(described, { displayId: "12345", displayName: "EPSON PJ" })).toBeNull();
  });

  test("places the output window, in a window while its display is away", () => {
    const described = describeDisplays([laptop, projector]);
    const chosen = { mode: "fullscreen", ...rememberDisplay(described[1]) };
    expect(chosen).toMatchObject({ displayId: "69733382", displayName: "EPSON PJ" });
    expect(resolvePlacement(chosen, described)).toMatchObject({
      mode: "fullscreen",
      display: { id: "69733382" },
      missing: false,
    });
    expect(resolvePlacement(chosen, describeDisplays([laptop]))).toEqual({
      mode: "windowed",
      display: null,
      missing: true,
    });
    expect(resolvePlacement({ ...chosen, mode: "windowed" }, described).mode).toBe("windowed");
    expect(resolvePlacement({ ...chosen, mode: "off" }, described).mode).toBe("off");
  });
});
