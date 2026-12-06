/**
 * Remote control: the port on which other programs choose slots and scenes,
 * blank the output, move the XY pad and set the tempo, over OSC (UDP) or a
 * WebSocket (TCP), without being able to send code. docs/REMOTE.md has the
 * commands.
 *
 * The HYDRACTRL server does the listening. This is the app's side of it:
 * what the settings ask of the server, as the environment it starts with and
 * as the control line that changes it while it runs; what the server says
 * its port is doing, read from /api/capabilities; and the addresses another
 * device on the network enters to reach this computer.
 *
 * A server that was started outside the app takes no control lines. Remote
 * control is then set where that server was started, and only reported here.
 *
 * fetch, the network interfaces and the timers are injected.
 */

/** Where the server listens: for this computer only, or for the network too. */
export const REMOTE_HOSTS = Object.freeze({ local: "127.0.0.1", network: "0.0.0.0" });

/** Why the settings change nothing while the app uses someone else's server. */
export const ATTACHED_REASON =
  "HYDRACTRL is using a server that was started outside the app, which these settings " +
  "don't reach. Remote control is set where that server was started, with " +
  "HYDRACTRL_REMOTE_PORT. Quit that server and restart HYDRACTRL to set it here.";

/** As many of the server's reasons as the settings window has room for. */
const MAX_ERRORS = 6;
const MAX_ERROR_LENGTH = 300;

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** What the settings ask of the server: its port, 0 for off, and where it listens. */
export function remoteTarget(remote) {
  return {
    port: remote.enabled ? remote.port : 0,
    host: remote.allowNetwork ? REMOTE_HOSTS.network : REMOTE_HOSTS.local,
  };
}

/** The environment a server starts with, so it comes up as the settings say. */
export function remoteEnv(remote) {
  const { port, host } = remoteTarget(remote);
  return { HYDRACTRL_REMOTE_PORT: String(port), HYDRACTRL_REMOTE_HOST: host };
}

/** The control line that makes a running server follow the settings at once. */
export function remoteControlLine(remote) {
  const { port, host } = remoteTarget(remote);
  return { type: "remote", port, host };
}

/** Whether a host the server listens on is one other devices can reach. */
export function isNetworkHost(host) {
  return Boolean(host) && host !== "localhost" && host !== "::1" && !host.startsWith("127.");
}

/**
 * The `remote` entry of the server's /api/capabilities, checked: null while
 * remote control is off, else the port, where it listens (`network` says
 * whether other devices can reach it), which halves took the port, and the
 * server's reasons for the ones that didn't.
 */
export function parseRemoteStatus(value) {
  if (!value || typeof value !== "object") return null;
  const { port } = value;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const host = typeof value.host === "string" ? value.host : "";
  const errors = Array.isArray(value.errors)
    ? value.errors
        .filter((error) => typeof error === "string" && error.trim())
        .slice(0, MAX_ERRORS)
        .map((error) => error.trim().slice(0, MAX_ERROR_LENGTH))
    : [];
  return {
    port,
    host,
    network: isNetworkHost(host),
    websocket: value.websocket === true,
    osc: value.osc === true,
    errors,
  };
}

/**
 * Ask a server what its remote-control port is doing. Never throws: the
 * answer is { ok: true, status }, with a null status while remote control is
 * off (or the server knows nothing of it), or { ok: false, error } when the
 * server could not be asked.
 */
export async function readRemoteStatus(fetchImpl, serverUrl, timeoutMs = 1500) {
  try {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    const response = await fetchImpl(`${serverUrl}/api/capabilities`, {
      signal,
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, error: `the server answered ${response.status}` };
    const body = await response.json();
    return { ok: true, status: parseRemoteStatus(body?.remote) };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

/** Home and studio networks first, self-assigned addresses last. */
function addressRank(address) {
  const [first, second] = address.split(".").map(Number);
  if (first === 192 && second === 168) return 0;
  if (first === 10) return 1;
  if (first === 172 && second >= 16 && second <= 31) return 2;
  if (first === 169 && second === 254) return 4;
  return 3;
}

/**
 * This computer's IPv4 addresses on the networks it is connected to, the
 * likeliest to be the one another device needs first: 192.168.x.x, then
 * 10.x.x.x, then 172.16 to 172.31, then the rest. Takes what
 * os.networkInterfaces() returns and leaves out the computer's own loopback.
 */
export function lanAddresses(interfaces) {
  const found = [];
  for (const entries of Object.values(interfaces ?? {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || entry.internal) continue;
      if (entry.family !== "IPv4" && entry.family !== 4) continue;
      const { address } = entry;
      if (typeof address !== "string" || !IPV4.test(address)) continue;
      if (address.startsWith("127.") || address === "0.0.0.0") continue;
      if (!found.includes(address)) found.push(address);
    }
  }
  // The sort is stable: addresses of one kind stay in the system's order
  return found.sort((a, b) => addressRank(a) - addressRank(b));
}

/** "off", or "port 3010 on 127.0.0.1", for the log. */
function describeTarget(target) {
  return target?.port ? `port ${target.port} on ${target.host}` : "off";
}

/** Whether the server does what the settings ask. */
function agrees(status, target) {
  if (!target.port) return status === null;
  return status !== null && status.port === target.port && status.host === target.host;
}

/**
 * Whether the server is done opening the port: each half that doesn't listen
 * has its reason. One without a reason yet is still being opened.
 */
function isSettled(status) {
  if (!status) return true;
  const waiting = Number(!status.websocket) + Number(!status.osc);
  return waiting <= status.errors.length;
}

/** A server that doesn't answer at all is given up on after this many tries. */
const MAX_UNANSWERED = 3;

const defaultTimers = { setTimeout };

/**
 * Keeps the server's remote-control port in step with the settings and
 * remembers what the server last said about it.
 *
 * - `getSettings()` gives the `remote` settings, `getServer()` the server
 *   manager's state (or null before there is one).
 * - `send(message)` writes a control line to the server we spawned and says
 *   whether there was one to write to.
 * - `onChange(state)` is called when the server's answer arrives. apply()
 *   and refresh() change the state at once too, without calling it: their
 *   caller is about to tell the windows anyway.
 *
 * The server takes a moment to open or close the port, so its status is read
 * again, up to `attempts` times `retryMs` apart, until it agrees with the
 * settings and has opened the port or says why not; what it says after that
 * is shown as it is. The network addresses are listed again once they are
 * `addressMaxAgeMs` old.
 */
export function createRemoteControl({
  getSettings,
  getServer,
  send,
  fetch: fetchImpl,
  networkInterfaces,
  onChange = () => {},
  log,
  timers = defaultTimers,
  now = () => Date.now(),
  attempts = 25,
  retryMs = 60,
  timeoutMs = 1500,
  addressMaxAgeMs = 3000,
}) {
  let status = null;
  // Waiting for the server to say what the port does
  let pending = false;
  // Only the latest refresh may change the state
  let generation = 0;
  let addressList = [];
  let addressesReadAt = null;

  const sleep = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms));

  /**
   * The windows get the state many times a second while the output runs,
   * and listing the interfaces is slow on some systems: ask now and then.
   */
  function addresses() {
    const time = now();
    if (addressesReadAt !== null && time - addressesReadAt < addressMaxAgeMs) return addressList;
    addressesReadAt = time;
    try {
      addressList = lanAddresses(networkInterfaces());
    } catch (error) {
      log.warn(`remote control: could not list the network addresses (${error.message})`);
      addressList = [];
    }
    return addressList;
  }

  /**
   * What the windows show: the settings, what the server's port is doing
   * (`status`, null while it is off or not known; `pending` while it is
   * being asked), this computer's addresses for other devices, and whether
   * the settings reach the server at all.
   */
  function getState() {
    const settings = getSettings();
    const attached = getServer()?.mode === "attached";
    return {
      enabled: settings.enabled,
      port: settings.port,
      allowNetwork: settings.allowNetwork,
      status,
      pending,
      addresses: addresses(),
      available: !attached,
      unavailableReason: attached ? ATTACHED_REASON : null,
    };
  }

  function logOutcome(result, target) {
    if (!result.ok) {
      log.warn(`remote control: could not ask the server (${result.error})`);
    } else if (target && !agrees(result.status, target)) {
      log.warn(
        `remote control: the server has ${describeTarget(result.status)}, ` +
          `not ${describeTarget(target)} as the settings ask`,
      );
    } else if (!result.status) {
      log.info("remote control: off");
    } else if (result.status.websocket && result.status.osc) {
      log.info(`remote control: listening on ${describeTarget(result.status)}`);
    } else {
      const { websocket, osc, errors } = result.status;
      log.warn(
        `remote control: ${describeTarget(result.status)}: ` +
          `WebSocket ${websocket ? "listening" : "failed"}, OSC ${osc ? "listening" : "failed"}` +
          (errors.length > 0 ? ` (${errors.join("; ")})` : ""),
      );
    }
  }

  async function poll(run, server) {
    // Only the server we started follows the settings; another one is taken as it is
    const target = server.mode === "attached" ? null : remoteTarget(getSettings());
    let result = null;
    let unanswered = 0;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) await sleep(retryMs);
      if (run !== generation) return status;
      result = await readRemoteStatus(fetchImpl, server.url, timeoutMs);
      if (run !== generation) return status;
      if (!result.ok) {
        if (++unanswered >= MAX_UNANSWERED) break;
      } else if (isSettled(result.status) && (!target || agrees(result.status, target))) {
        break;
      }
    }
    status = result?.ok ? result.status : null;
    pending = false;
    if (result) logOutcome(result, target);
    onChange(getState());
    return status;
  }

  /**
   * Read what the server's port is doing: when the server becomes ready, and
   * after a change. Without a server that is ready there is nothing to read.
   * Resolves to the status, never rejects.
   */
  function refresh() {
    const run = ++generation;
    const server = getServer();
    if (server?.status !== "ready" || !server.url) {
      status = null;
      pending = false;
      return Promise.resolve(null);
    }
    pending = true;
    return poll(run, server);
  }

  /**
   * The settings changed: tell the server we spawned, then read what it did.
   * A server that isn't running yet gets the settings in its environment.
   */
  function apply() {
    const line = remoteControlLine(getSettings());
    if (send(line)) log.info(`remote control: asked the server for ${describeTarget(line)}`);
    return refresh();
  }

  return { apply, refresh, getState };
}
