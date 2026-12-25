/**
 * What each of hydra's community extensions adds to hydra, found by loading
 * it: every extension gets a page of its own in headless Chromium
 * (recordPage.js), which runs its load lines and nothing else.
 *
 * That is other people's code, run on the machine that takes the snapshot, as
 * it would be by trying the extension in hydra's editor. The page is served
 * by a server that knows only the page itself, so it can't read the
 * repository.
 *
 * Needs Playwright's Chromium (bunx playwright-core install chromium, or
 * CHROMIUM=/path/to/chrome).
 */
import { join } from "node:path";
import { chromium } from "playwright-core";

const AT_ONCE = 6;
const TIMEOUT = 25000;
const PAGE =
  '<!doctype html><meta charset="utf-8"><body><script>var global = window;</script><script src="/record.js"></script>';

async function servePage() {
  const build = await Bun.build({
    entrypoints: [join(import.meta.dir, "recordPage.js")],
    target: "browser",
    format: "iife",
  });
  if (!build.success) throw new AggregateError(build.logs, "recordPage.js doesn't build");
  const script = await build.outputs[0].text();
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") {
        return new Response(PAGE, { headers: { "Content-Type": "text/html" } });
      }
      if (pathname === "/record.js") {
        return new Response(script, { headers: { "Content-Type": "text/javascript" } });
      }
      return new Response("", { status: 404 });
    },
  });
}

async function recordOne(browser, url, entry) {
  const context = await browser.newContext();
  let timer;
  try {
    const page = await context.newPage();
    const work = async () => {
      await page.goto(url);
      return page.evaluate((load) => window.recordExtension(load), entry.load);
    };
    const tooLong = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("no answer in time")), TIMEOUT);
    });
    const recorded = await Promise.race([work(), tooLong]);
    // Without its script there is nothing to go by
    return recorded.unloaded.length ? { failed: recorded.unloaded.join("; ") } : { recorded };
  } catch (error) {
    return { failed: String(error.message ?? error).split("\n")[0] };
  } finally {
    clearTimeout(timer);
    await context.close().catch(() => {});
  }
}

/**
 * Load `entries` (each with `load` lines) and say what they added: a map of
 * entry id to `{ recorded }`, or to `{ failed }` with the reason when an
 * extension couldn't be loaded, tried twice.
 */
export async function recordExtensions(entries) {
  const server = await servePage();
  const results = new Map();
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || undefined,
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    const waiting = [...entries];
    const work = async () => {
      for (let entry = waiting.shift(); entry; entry = waiting.shift()) {
        let result = await recordOne(browser, server.url.href, entry);
        if (result.failed) result = await recordOne(browser, server.url.href, entry);
        results.set(entry.id, result);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  } finally {
    await browser?.close();
    server.stop(true);
  }
  return results;
}
