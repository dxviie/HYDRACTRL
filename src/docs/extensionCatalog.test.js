import { describe, expect, test } from "bun:test";

import {
  buildCatalog,
  catalogFileUrl,
  decodeExample,
  entryId,
  entryKey,
  examplesOfEntry,
  filterGroups,
  findEntry,
  functionKey,
  loadLinesChange,
  matchingFunctions,
  scriptHosts,
  scriptUrls,
  thumbnailUrl,
} from "./extensionCatalog.js";

const COMMIT = "c8bb1b6f71d3abcfc8beb583b7e2d169eb23e612";

/** A sketch as one of hydra's share links, the way upstream keeps examples. */
const link = (code) =>
  `https://hydra.ojack.xyz/?code=${encodeURIComponent(btoa(encodeURIComponent(code)))}`;

const upstream = () => ({
  extensions: [
    {
      name: "Color manipulation",
      description: "Filters to manipulate\n  or generate colors.",
      documentation: "https://gitlab.com/metagrowing/extra-shaders-for-hydra",
      author: "Thomas Jourdan",
      thumbnail: "kandid-lib-color.png",
      load: 'await loadScript("https://metagrowing.org/extra-shaders-for-hydra/lib-color.js")',
      examples: [
        link(
          'await loadScript("https://metagrowing.org/extra-shaders-for-hydra/lib-color.js")\r\nosc().sepia().out()  \n',
        ),
      ],
    },
  ],
  libraries: [
    {
      name: "p5.js",
      description: "Creative coding",
      documentation: "https://github.com/hydra-synth/hydra#using-p5js-with-hydra",
      www: "https://p5js.org/",
      author: "Lauren Lee McCarthy + community",
      thumbnail: "p5-icon.png",
      load: "",
      examples: [link("p1 = new P5()\ns0.init({ src: p1.canvas })\nsrc(s0).out()")],
    },
  ],
  examples: [
    {
      name: "webcam",
      description: "use the camera as a source",
      author: "",
      documentation: "",
      thumbnail: "example-webcam.png",
      examples: [link("s0.initCam()\nsrc(s0).out()")],
    },
  ],
});

describe("building the snapshot", () => {
  test("names entries by an id made from their name", () => {
    expect(entryId("Noise Room (Audio Effects)")).toBe("noise-room-audio-effects");
    expect(entryId("p5.js")).toBe("p5-js");
    expect(entryId("  ")).toBe("");
  });

  test("reads the sketch out of a hydra link", () => {
    expect(decodeExample(link("osc(10, 0.1).out() // ñ ✓"))).toBe("osc(10, 0.1).out() // ñ ✓");
    expect(decodeExample("https://hydra.ojack.xyz/?sketch_id=abc")).toBeNull();
    expect(decodeExample("not a link")).toBeNull();
    expect(decodeExample("https://hydra.ojack.xyz/?code=%%%")).toBeNull();
  });

  test("reads a link whose base64 kept a bare plus sign", () => {
    // "~~~" packs to "fn5+", and an unescaped + in a query reads as a space
    expect(btoa("~~~")).toBe("fn5+");
    expect(decodeExample("https://hydra.ojack.xyz/?code=fn5+")).toBe("~~~");
  });

  test("finds the addresses code loads scripts from", () => {
    expect(
      scriptUrls(
        "await loadScript(\"https://a.example/x.js\")\nconst m = await import('https://b.example/m.js')\nloadScript(name)",
      ),
    ).toEqual(["https://a.example/x.js", "https://b.example/m.js"]);
  });

  test("keeps upstream's three lists in order, with examples as code", () => {
    const { catalog, problems } = buildCatalog(COMMIT, upstream());
    expect(problems).toEqual([]);
    expect(catalog.commit).toBe(COMMIT);
    expect(catalog.groups.map((group) => [group.key, group.entries.length])).toEqual([
      ["extensions", 1],
      ["libraries", 1],
      ["examples", 1],
    ]);
    const [color] = catalog.groups[0].entries;
    expect(color).toEqual({
      id: "color-manipulation",
      name: "Color manipulation",
      author: "Thomas Jourdan",
      description: "Filters to manipulate or generate colors.",
      documentation: "https://gitlab.com/metagrowing/extra-shaders-for-hydra",
      thumbnail: "kandid-lib-color.png",
      load: 'await loadScript("https://metagrowing.org/extra-shaders-for-hydra/lib-color.js")',
      examples: [
        'await loadScript("https://metagrowing.org/extra-shaders-for-hydra/lib-color.js")\nosc().sepia().out()',
      ],
    });
    const [p5] = catalog.groups[1].entries;
    expect(p5.www).toBe("https://p5js.org/");
    expect(p5).not.toHaveProperty("load");
    expect(catalog.groups[2].entries[0]).not.toHaveProperty("documentation");
  });

  test("says what it can't show as it is", () => {
    const lists = upstream();
    lists.extensions.push(
      { name: "Color manipulation", examples: [] },
      { name: "", examples: [] },
      {
        name: "Shady",
        documentation: "http://plain.example/docs",
        thumbnail: "../../secret.png",
        load: 'await loadScript("http://plain.example/x.js")',
        examples: ["https://hydra.ojack.xyz/?sketch_id=abc"],
      },
    );
    const { catalog, problems } = buildCatalog(COMMIT, lists);
    expect(problems).toEqual([
      'extensions: "Color manipulation" is listed twice',
      "extensions: an entry without a name",
      "Shady: its documentation link is not an https address",
      "Shady: its thumbnail is not a plain file name",
      "Shady: example 1 is not a hydra link with code",
      "Shady: loads http://plain.example/x.js, which is not an https address",
    ]);
    const shady = catalog.groups[0].entries.find((entry) => entry.id === "shady");
    expect(shady).not.toHaveProperty("documentation");
    expect(shady).not.toHaveProperty("thumbnail");
    expect(shady.examples).toEqual([]);
  });

  test("reads upstream's files at the commit", () => {
    expect(catalogFileUrl(COMMIT, "extensions.json")).toBe(
      `https://raw.githubusercontent.com/hydra-synth/hydra-extensions/${COMMIT}/extensions.json`,
    );
  });
});

describe("what the panel shows", () => {
  const { catalog } = buildCatalog(COMMIT, upstream());

  test("finds an entry by its selection key", () => {
    const found = findEntry(catalog, entryKey("p5-js"));
    expect(found.entry.name).toBe("p5.js");
    expect(found.group.key).toBe("libraries");
    expect(findEntry(catalog, "p5-js")).toBeNull();
    expect(findEntry(catalog, entryKey("nope"))).toBeNull();
    expect(findEntry(catalog, null)).toBeNull();
  });

  test("filters by name, author and description, and drops empty groups", () => {
    const names = (query) =>
      filterGroups(catalog, query).flatMap((group) => group.entries.map((entry) => entry.name));
    expect(names("")).toEqual(["Color manipulation", "p5.js", "webcam"]);
    expect(names("COLOR")).toEqual(["Color manipulation"]);
    expect(names("jourdan")).toEqual(["Color manipulation"]);
    expect(names("camera")).toEqual(["webcam"]);
    expect(filterGroups(catalog, "camera").map((group) => group.key)).toEqual(["examples"]);
    expect(names("zzz")).toEqual([]);
  });

  test("finds an entry by its functions, and a function by its key", () => {
    const withFunctions = structuredClone(catalog);
    const entry = withFunctions.groups[0].entries[0];
    entry.functions = [
      { name: "sepia", kind: "chain" },
      { name: "colreflect", kind: "chain" },
    ];
    expect(filterGroups(withFunctions, "sepi")[0].entries).toEqual([entry]);
    expect(matchingFunctions(entry, "REFL").map((fn) => fn.name)).toEqual(["colreflect"]);
    expect(matchingFunctions(entry, " ")).toEqual([]);
    const key = functionKey(entry.id, "sepia");
    expect(findEntry(withFunctions, key).fn).toBe(entry.functions[0]);
    // One that is gone still leads to its extension
    expect(findEntry(withFunctions, functionKey(entry.id, "gone"))).toEqual({
      entry,
      group: withFunctions.groups[0],
    });
  });

  test("takes thumbnails from the commit the snapshot was taken at", () => {
    const [color] = catalog.groups[0].entries;
    expect(thumbnailUrl(catalog, color)).toBe(
      `https://raw.githubusercontent.com/hydra-synth/hydra-extensions/${COMMIT}/thumbnails/kandid-lib-color.png`,
    );
    expect(thumbnailUrl(catalog, { name: "bare" })).toBeNull();
  });

  test("lists an entry's examples with what each needs", () => {
    expect(examplesOfEntry(catalog.groups[2].entries[0])).toEqual([
      { title: "example 1", code: "s0.initCam()\nsrc(s0).out()", needs: "camera" },
    ]);
    expect(examplesOfEntry(catalog.groups[0].entries[0])[0].needs).toBeNull();
  });

  test("names the hosts an entry's code comes from", () => {
    expect(scriptHosts(catalog.groups[0].entries[0])).toEqual(["metagrowing.org"]);
    expect(scriptHosts(catalog.groups[1].entries[0])).toEqual([]);
  });
});

describe("loadLinesChange", () => {
  const load = 'await loadScript("https://metagrowing.org/lib-color.js")';

  test("puts the load lines on top of a sketch", () => {
    expect(loadLinesChange("osc().out()", load)).toEqual({ from: 0, to: 0, insert: `${load}\n\n` });
  });

  test("replaces blank lines at the top, and fills an empty sketch", () => {
    expect(loadLinesChange("\n\n  osc().out()", load)).toEqual({
      from: 0,
      to: 4,
      insert: `${load}\n\n`,
    });
    expect(loadLinesChange("", load)).toEqual({ from: 0, to: 0, insert: `${load}\n` });
    expect(loadLinesChange(" \n", load)).toEqual({ from: 0, to: 2, insert: `${load}\n` });
  });

  test("adds nothing to a sketch that loads the script already, however it is written", () => {
    expect(loadLinesChange(`${load}\nosc().out()`, load)).toBeNull();
    expect(
      loadLinesChange(
        "await loadScript('https://metagrowing.org/lib-color.js');\nosc().out()",
        load,
      ),
    ).toBeNull();
  });

  test("adds lines that load several scripts unless all of them are there", () => {
    const both = `${load}\nawait import("https://b.example/m.js")\nstart()`;
    expect(loadLinesChange(`${load}\nosc().out()`, both)?.insert).toBe(`${both}\n\n`);
    expect(loadLinesChange(`${both}\nosc().out()`, both)).toBeNull();
  });

  test("goes by the text for lines that load no script, and adds nothing for none", () => {
    expect(loadLinesChange("osc().out()", "p1 = new P5()")?.insert).toBe("p1 = new P5()\n\n");
    expect(loadLinesChange("p1 = new P5()\nosc().out()", "p1 = new P5()")).toBeNull();
    expect(loadLinesChange("osc().out()", "")).toBeNull();
    expect(loadLinesChange("osc().out()", undefined)).toBeNull();
  });
});
