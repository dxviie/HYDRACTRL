import { readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Elysia } from "elysia";
import { VERSION } from "./project.js";
import { openLinkPeer } from "./server/link/abletonLink";
import { findLinkLibrary } from "./server/link/library";
import { createLinkSession } from "./server/link/linkSession";
import { createMediaFolder, readLines } from "./server/mediaFolder";
import { createOutputHub } from "./server/outputHub";
import { createRemoteControl, remoteSettingsFromEnv } from "./server/remote/remoteControl";

const __dirname = dirname(fileURLToPath(import.meta.url));

// When running as executable, public dir is relative to executable location
// When running in dev/build, public dir is relative to project root
const isExecutable =
  process.execPath.endsWith("hydractrl.exe") || process.execPath.endsWith("hydractrl");
const publicDir = isExecutable
  ? join(dirname(process.execPath), "hydractrl-public")
  : join(__dirname, "..", "public");

// Load HTML and serve static assets. The interface is app.html; on the hosted
// site public/index.html is the landing page and the interface lives at /app,
// while this server (the executable, the desktop app, `bun dev`) opens
// straight into the interface at / and answers on /app too.
const appHtml = readFileSync(join(publicDir, "app.html"), "utf-8");
const outputHtml = readFileSync(join(publicDir, "output.html"), "utf-8");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".avi": "video/x-msvideo",
  ".mov": "video/quicktime",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function contentTypeFor(path: string) {
  return CONTENT_TYPES[extname(path).toLowerCase()] || "application/octet-stream";
}

const html = (content: string) =>
  new Response(content, { headers: { "Content-Type": "text/html; charset=utf-8" } });

// Ableton Link (see src/server/link): available where the library is, next
// to the executable (the desktop app ships it) or in native/link/out from
// `bun run build:link`; off until the BPM widget turns it on
const linkLibrary = findLinkLibrary({
  override: process.env.HYDRACTRL_LINK_LIB,
  executable: isExecutable ? process.execPath : null,
  repoRoot: join(__dirname, ".."),
});
const link = createLinkSession({
  open: linkLibrary ? (bpm) => openLinkPeer(linkLibrary, bpm) : null,
  onTempo: (tempo) => outputHub.linkTempo(tempo),
  onStatus: () => outputHub.linkStatus(),
  log: (message) => console.log(message),
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  // Link says goodbye, so its peers drop this one at once, and remote
  // control gives its port back
  process.once(signal, () => {
    link.dispose();
    remote.dispose();
    process.exit(0);
  });
}

// Fan-out between the UI and external render heads (see src/server/outputHub.ts)
const outputHub = createOutputHub({ log: (message) => console.log(message), link });

// Remote control (see docs/REMOTE.md and src/server/remote): other programs
// choose slots and scenes, blank the output, move the XY pad and set the
// tempo, over OSC and a WebSocket on a port of their own. Off unless
// HYDRACTRL_REMOTE_PORT names that port; it listens on this computer only
// unless HYDRACTRL_REMOTE_HOST is 0.0.0.0.
const remote = createRemoteControl({
  hub: outputHub,
  version: VERSION,
  log: (message) => console.log(message),
});
remote.configure(remoteSettingsFromEnv(process.env));

// Images and videos for sketches at /media/ (see src/server/mediaFolder.ts).
// Only the desktop app names a folder; other servers have no media folder.
const mediaDir = process.env.HYDRACTRL_MEDIA_DIR?.trim();
const media = mediaDir ? createMediaFolder({ log: (message) => console.log(message) }) : null;
if (media) media.setFolder(mediaDir);

// The desktop app changes the media folder and remote control while the
// server runs, with control lines on stdin. It is the one that starts the
// server with these two variables, set even when they are empty or "0".
const startedByApp =
  process.env.HYDRACTRL_MEDIA_DIR !== undefined || process.env.HYDRACTRL_REMOTE_PORT !== undefined;
if (startedByApp && !process.stdin.isTTY) {
  readLines(process.stdin, (line) => {
    media?.control(line);
    remote.control(line);
  });
}

// Port and bind address are overridable for hosts such as the desktop app:
// PORT picks the port (default 3000), HOST the interface (default: all).
const port = Number.parseInt(process.env.PORT || "", 10) || 3000;
const hostname = process.env.HOST?.trim() || undefined;
const listenOptions = hostname ? { port, hostname } : port;

// Create Elysia server
const app = new Elysia()
  .get("/", () => html(appHtml))
  .get("/app", () => html(appHtml))
  // Chrome-less render head that mirrors the UI over the output socket
  .get("/output", () => html(outputHtml))
  // Lets the client tell this server apart from a static host
  .get("/api/capabilities", () => ({
    name: "hydractrl",
    outputSync: true,
    link: link.status().available,
    // What listens on the remote-control port; null while it is off
    remote: remote.status(),
    version: VERSION,
  }))
  .ws("/ws/output", {
    open(ws) {
      outputHub.connect(ws.id, (text) => {
        ws.raw.send(text);
      });
    },
    message(ws, message) {
      outputHub.message(ws.id, message);
    },
    close(ws) {
      outputHub.disconnect(ws.id);
    },
  })
  .get("/assets/*", ({ path }) => {
    try {
      // Extract the part of the path after "/assets/"
      const assetPath = path.replace(/^\/assets\//, "");
      const filePath = join(publicDir, "assets", assetPath);

      // Read file as buffer to handle both text and binary files
      const content = readFileSync(filePath);
      return new Response(content, { headers: { "Content-Type": contentTypeFor(assetPath) } });
    } catch (err) {
      console.error(`Failed to serve asset: ${path}`);
      return new Response("Not found", { status: 404 });
    }
  })
  .get("/styles.css", () => {
    const css = readFileSync(join(publicDir, "styles.css"), "utf-8");
    return new Response(css, { headers: { "Content-Type": "text/css" } });
  })
  .get("/*", ({ path, request }) => {
    if (media && path.startsWith("/media/")) return media.respond(request);

    // Skip if it's already handled by other routes
    if (
      path === "/" ||
      path === "/app" ||
      path === "/output" ||
      path.startsWith("/api/") ||
      path.startsWith("/assets/") ||
      path === "/styles.css"
    ) {
      return;
    }

    try {
      // Remove leading slash and serve from public directory root
      const filePath = join(publicDir, path.slice(1));
      const content = readFileSync(filePath);
      return new Response(content, { headers: { "Content-Type": contentTypeFor(path) } });
    } catch (err) {
      console.error(`Failed to serve file: ${path}`);
      return new Response("Not found", { status: 404 });
    }
  })
  .listen(listenOptions);

const versionLabel = `v${VERSION}`.padEnd(12);

console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                    HYDRACTRL ${versionLabel}                     ║
║                                                               ║
║  🎛️  Live visual performance tool powered by hydra-synth      ║
║  🌐  Server running at http://localhost:${app.server?.port}                  ║
║  🎥  Output page at http://localhost:${app.server?.port}/output              ║
║  💫  Ready for visual synthesis                               ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
`);
