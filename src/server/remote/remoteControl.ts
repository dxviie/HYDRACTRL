/**
 * Remote control's listeners (docs/REMOTE.md): one port number taken twice,
 * TCP for a WebSocket and UDP for OSC, apart from the port the interface and
 * the outputs use.
 *
 * A WebSocket client becomes a remote on the output hub
 * (src/server/outputHub.ts): it is sent `hello` and then what the hub has for
 * remotes (`status`, `bank`, `tempo`, and each again when it changes), and
 * every text frame it sends is a command or is ignored. An OSC datagram is
 * taken apart (./osc.ts) and each message that stands for a command
 * (./commands.ts) goes to the hub; HYDRACTRL sends no OSC. A plain GET on the
 * port says what is listening, for programs that look for it.
 *
 * Remote control is off until it is given a port: HYDRACTRL_REMOTE_PORT when
 * the server starts, with HYDRACTRL_REMOTE_HOST for where it listens (this
 * computer only unless that is 0.0.0.0), and from the desktop app, while the
 * server runs, a control line on stdin:
 *
 *   {"type":"remote","port":3010,"host":"127.0.0.1"}
 *
 * with "port":0 for off. A port that can't be taken never stops the server:
 * the other half keeps listening, and the reason is logged and reported in
 * `status()`, which is the `remote` entry of /api/capabilities.
 *
 * The two listeners are injected (`listenWebSocket`, `listenOsc`), so
 * everything here but Bun's own sockets is tested without a network.
 */
import { REMOTE_PROTOCOL, type RemoteCommand, oscToCommand } from "./commands";
import { decodeOsc } from "./osc";

/** Where remote control may listen: this computer only, or the network too. */
export const REMOTE_HOSTS: readonly string[] = Object.freeze(["127.0.0.1", "0.0.0.0"]);
export const DEFAULT_REMOTE_HOST = "127.0.0.1";
/** The ports it may take: none that needs special rights. */
export const MIN_REMOTE_PORT = 1024;
export const MAX_REMOTE_PORT = 65535;
/**
 * The longest frame taken from a WebSocket client, in bytes. A command is a
 * few dozen; a client that sends more than this is disconnected.
 */
export const MAX_REMOTE_FRAME = 1024;

/** The port remote control listens on, 0 for off, and the address it binds. */
export interface RemoteSettings {
  port: number;
  host: string;
}

/** What the port is doing: the `remote` entry of /api/capabilities. */
export interface RemoteControlStatus {
  port: number;
  host: string;
  /** The WebSocket listens (TCP). */
  websocket: boolean;
  /** OSC listens (UDP). */
  osc: boolean;
  /** Why a half that doesn't listen couldn't take the port. */
  errors: string[];
}

/** What remote control needs of the output hub (src/server/outputHub.ts). */
export interface RemoteHub {
  connectRemote(id: string, send: (text: string) => void): void;
  disconnect(id: string): void;
  remoteMessage(id: string, raw: unknown): boolean;
  remoteCommand(command: RemoteCommand): boolean;
}

/** Something that listens until it is closed. */
export interface Listener {
  close(): void;
}

export interface WebSocketListenerOptions {
  port: number;
  host: string;
  /** Longer frames are refused. */
  maxFrame: number;
  /** Answers a request that isn't a WebSocket upgrade. */
  respond(request: Request): Response;
  /** A client connected. Returns the id its frames and its leaving come back with. */
  open(send: (text: string) => void): string;
  message(id: string, data: string | Uint8Array): void;
  close(id: string): void;
}

/** Opens the WebSocket's listener; throws when the port can't be taken. */
export type ListenWebSocket = (options: WebSocketListenerOptions) => Listener;

export interface OscListenerOptions {
  port: number;
  host: string;
  /** A datagram arrived. Its bytes are only good until this returns. */
  datagram(bytes: Uint8Array): void;
  /** The socket reported an error; it goes on listening. */
  error(error: Error): void;
}

/** Opens OSC's UDP socket; rejects when the port can't be taken. */
export type ListenOsc = (options: OscListenerOptions) => Promise<Listener>;

/** The WebSocket's listener on Bun's own server. Any path upgrades. */
export const listenBunWebSocket: ListenWebSocket = ({
  port,
  host,
  maxFrame,
  respond,
  open,
  message,
  close,
}) => {
  // Each socket carries the id it was given when it connected
  const server = Bun.serve<{ id: string }, never>({
    port,
    hostname: host,
    fetch(request, server) {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return respond(request);
      if (server.upgrade(request, { data: { id: "" } })) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    },
    websocket: {
      maxPayloadLength: maxFrame,
      open(ws) {
        ws.data.id = open((text) => {
          ws.send(text);
        });
      },
      message(ws, data) {
        message(ws.data.id, data);
      },
      close(ws) {
        close(ws.data.id);
      },
    },
  });
  return {
    close() {
      // Its clients too: they belong to the settings that just went away
      server.stop(true);
    },
  };
};

/** OSC's listener on Bun's own UDP socket. */
export const listenBunUdp: ListenOsc = async ({ port, host, datagram, error }) => {
  const socket = await Bun.udpSocket({
    port,
    hostname: host,
    socket: {
      data(_socket, bytes) {
        datagram(bytes);
      },
      // Without a handler Bun raises a socket's error on the whole process
      error(_socket, problem) {
        error(problem);
      },
    },
  });
  return { close: () => socket.close() };
};

/**
 * A port and a host as remote control takes them, or null when it doesn't:
 * the port is 0 (off, whatever the host) or 1024 to 65535, the host 127.0.0.1
 * (also when none is given) or 0.0.0.0.
 */
export function checkRemoteSettings(port: unknown, host: unknown): RemoteSettings | null {
  const wanted = port ?? 0;
  if (typeof wanted !== "number" || !Number.isInteger(wanted)) return null;
  if (wanted === 0) return { port: 0, host: DEFAULT_REMOTE_HOST };
  if (wanted < MIN_REMOTE_PORT || wanted > MAX_REMOTE_PORT) return null;
  const address = host ?? DEFAULT_REMOTE_HOST;
  if (typeof address !== "string" || !REMOTE_HOSTS.includes(address)) return null;
  return { port: wanted, host: address };
}

/**
 * What the environment asks for when the server starts: the port in
 * HYDRACTRL_REMOTE_PORT (none, empty or 0: off) and the host in
 * HYDRACTRL_REMOTE_HOST. Not checked yet; `configure` does that.
 */
export function remoteSettingsFromEnv(env: Record<string, string | undefined>): RemoteSettings {
  const port = env.HYDRACTRL_REMOTE_PORT?.trim();
  const host = env.HYDRACTRL_REMOTE_HOST?.trim();
  return { port: port ? Number(port) : 0, host: host || DEFAULT_REMOTE_HOST };
}

/**
 * The port and host of a remote control line from the desktop app, as they
 * were written, or null for any other line.
 */
export function parseRemoteControlLine(line: string): { port: unknown; host: unknown } | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (!message || typeof message !== "object") return null;
  const { type, port, host } = message as Record<string, unknown>;
  return type === "remote" ? { port, host } : null;
}

export interface RemoteControlOptions {
  hub: RemoteHub;
  /** HYDRACTRL's version, for `hello` and for the answer to a plain GET. */
  version: string;
  log?: (message: string) => void;
  listenWebSocket?: ListenWebSocket;
  listenOsc?: ListenOsc;
}

const OFF: RemoteSettings = Object.freeze({ port: 0, host: DEFAULT_REMOTE_HOST });

function reasonOf(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error);
}

/** A value somebody asked for, for the log. */
function shown(value: unknown) {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

export function createRemoteControl({
  hub,
  version,
  log = () => {},
  listenWebSocket = listenBunWebSocket,
  listenOsc = listenBunUdp,
}: RemoteControlOptions) {
  /** The first thing a WebSocket client hears. */
  const hello = JSON.stringify({
    type: "hello",
    name: "hydractrl",
    version,
    protocol: REMOTE_PROTOCOL,
  });
  /** What a plain GET hears. */
  const identity = { name: "hydractrl-remote", version, protocol: REMOTE_PROTOCOL };

  /** The settings in force, and what became of them (null while off). */
  let settings = OFF;
  let state: RemoteControlStatus | null = null;
  let webSocket: Listener | null = null;
  let osc: Listener | null = null;
  /** The WebSocket clients, by the id the hub knows them by. */
  const clients = new Set<string>();
  let clientCount = 0;
  let disposed = false;
  /** Changes wait for one another: the UDP socket takes a moment to open. */
  let changes: Promise<unknown> = Promise.resolve();

  /** Answer a request on the port that isn't a WebSocket upgrade. */
  function respond(request: Request): Response {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (new URL(request.url).pathname !== "/") return new Response("Not found", { status: 404 });
    // Any page may ask what is here; there is nothing else to read
    return Response.json(identity, { headers: { "Access-Control-Allow-Origin": "*" } });
  }

  function openClient(send: (text: string) => void): string {
    clientCount += 1;
    const id = `remote-${clientCount}`;
    clients.add(id);
    // hello first: the hub follows with the status, the bank and the tempo
    send(hello);
    hub.connectRemote(id, send);
    return id;
  }

  function clientMessage(id: string, data: string | Uint8Array) {
    // Commands are small JSON text frames; nothing else is looked at
    if (typeof data !== "string" || data.length > MAX_REMOTE_FRAME) return;
    if (clients.has(id)) hub.remoteMessage(id, data);
  }

  function closeClient(id: string) {
    if (clients.delete(id)) hub.disconnect(id);
  }

  function datagram(bytes: Uint8Array) {
    for (const message of decodeOsc(bytes)) {
      const command = oscToCommand(message);
      if (command) hub.remoteCommand(command);
    }
  }

  function oscError(error: Error) {
    log(`[remote] OSC: ${reasonOf(error)}`);
  }

  function closeListeners() {
    webSocket?.close();
    webSocket = null;
    osc?.close();
    osc = null;
    // The hub forgets the clients now, whenever their sockets say they closed
    for (const id of [...clients]) closeClient(id);
  }

  function fail(current: RemoteControlStatus, what: string, error: unknown) {
    const reason = `${what} ${current.port}: ${reasonOf(error)}`;
    current.errors.push(reason);
    log(`[remote] ${reason}`);
  }

  /** Open whichever half isn't listening on the settings in force. */
  async function listen(current: RemoteControlStatus) {
    const { port, host } = current;
    const before = Number(current.websocket) + Number(current.osc);
    current.errors = [];
    if (!webSocket) {
      try {
        webSocket = listenWebSocket({
          port,
          host,
          maxFrame: MAX_REMOTE_FRAME,
          respond,
          open: openClient,
          message: clientMessage,
          close: closeClient,
        });
      } catch (error) {
        fail(current, "The WebSocket can't listen on TCP port", error);
      }
      current.websocket = webSocket !== null;
    }
    if (!osc) {
      try {
        const listener = await listenOsc({ port, host, datagram, error: oscError });
        if (disposed) {
          listener.close();
          return;
        }
        osc = listener;
      } catch (error) {
        if (disposed) return;
        fail(current, "OSC can't listen on UDP port", error);
      }
      current.osc = osc !== null;
    }
    const halves = [webSocket && "the WebSocket (TCP)", osc && "OSC (UDP)"].filter(Boolean);
    if (halves.length > before) {
      log(`[remote] remote control listens on ${host}:${port}: ${halves.join(" and ")}`);
    }
  }

  async function apply(next: RemoteSettings) {
    if (disposed) return;
    if (next.port === settings.port && next.host === settings.host) {
      // Nothing changed; a half that couldn't take the port gets another try
      if (state && !(webSocket && osc)) await listen(state);
      return;
    }
    closeListeners();
    settings = next;
    if (next.port === 0) {
      state = null;
      log("[remote] remote control is off");
      return;
    }
    state = { port: next.port, host: next.host, websocket: false, osc: false, errors: [] };
    await listen(state);
  }

  /**
   * Listen on another port or host from now on; port 0 or null turns remote
   * control off. The old listeners close first, and their WebSocket clients
   * with them. Asking for what is already in force changes nothing, except
   * that a half that couldn't take the port tries again.
   * @returns Once the listeners are open (or couldn't be): false when the
   * settings weren't valid, which leaves everything as it was.
   */
  function configure({
    port,
    host,
  }: { port: number | null; host?: string | null }): Promise<boolean> {
    return request(port, host);
  }

  function request(port: unknown, host: unknown): Promise<boolean> {
    const next = checkRemoteSettings(port, host);
    if (!next) {
      const where = host === undefined || host === null ? "" : ` on host ${shown(host)}`;
      log(
        `[remote] ignored port ${shown(port)}${where}: the port is 0 (off) or ` +
          `${MIN_REMOTE_PORT} to ${MAX_REMOTE_PORT}, the host ${REMOTE_HOSTS.join(" or ")}`,
      );
      return Promise.resolve(false);
    }
    const applied = changes
      .then(() => apply(next))
      .then(
        () => true,
        (error) => {
          // Nothing here should throw; if it does, later changes still apply
          log(`[remote] ${reasonOf(error)}`);
          return true;
        },
      );
    changes = applied;
    return applied;
  }

  /**
   * Apply a control line from the desktop app.
   * @returns Whether the line was a remote control line; one whose port or
   * host isn't valid is logged and changes nothing.
   */
  function control(line: string): boolean {
    const message = parseRemoteControlLine(line);
    if (!message) return false;
    request(message.port, message.host);
    return true;
  }

  /** What the port is doing, for /api/capabilities; null while remote control is off. */
  function status(): RemoteControlStatus | null {
    return state ? { ...state, errors: [...state.errors] } : null;
  }

  /** Stop listening, for good. */
  function dispose() {
    disposed = true;
    closeListeners();
    settings = OFF;
    state = null;
  }

  return { configure, control, status, dispose };
}

export type RemoteControl = ReturnType<typeof createRemoteControl>;
