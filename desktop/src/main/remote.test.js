import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  ATTACHED_REASON,
  createRemoteControl,
  isNetworkHost,
  lanAddresses,
  parseRemoteStatus,
  readRemoteStatus,
  remoteControlLine,
  remoteEnv,
  remoteTarget,
} from "./remote.js";
import { createServerManager } from "./server.js";
import { validateSettings } from "./settings.js";

const OFF = validateSettings({}).remote;
const LOCAL = { enabled: true, port: 3010, allowNetwork: false };
const NETWORK = { enabled: true, port: 3010, allowNetwork: true };

const listening = (port = 3010, host = "127.0.0.1") => ({
  port,
  host,
  websocket: true,
  osc: true,
  errors: [],
});

/** A fetch stand-in that answers /api/capabilities with whatever `remote()` gives. */
function capabilities(remote, calls = []) {
  return async (url, options) => {
    calls.push({ url, options });
    const value = remote();
    return {
      ok: true,
      status: 200,
      json: async () => ({ name: "hydractrl", ...(value === undefined ? {} : { remote: value }) }),
    };
  };
}

describe("what the settings ask of the server", () => {
  test("off means port 0, whatever the port setting says", () => {
    expect(remoteTarget(OFF)).toEqual({ port: 0, host: "127.0.0.1" });
    expect(remoteTarget({ ...NETWORK, enabled: false })).toEqual({ port: 0, host: "0.0.0.0" });
  });

  test("this computer only, unless the network is allowed", () => {
    expect(remoteTarget(LOCAL)).toEqual({ port: 3010, host: "127.0.0.1" });
    expect(remoteTarget({ ...NETWORK, port: 9000 })).toEqual({ port: 9000, host: "0.0.0.0" });
  });

  test("as the environment of a server that starts", () => {
    expect(remoteEnv(OFF)).toEqual({
      HYDRACTRL_REMOTE_PORT: "0",
      HYDRACTRL_REMOTE_HOST: "127.0.0.1",
    });
    expect(remoteEnv(NETWORK)).toEqual({
      HYDRACTRL_REMOTE_PORT: "3010",
      HYDRACTRL_REMOTE_HOST: "0.0.0.0",
    });
  });

  test("as the control line for a server that runs", () => {
    expect(JSON.stringify(remoteControlLine(LOCAL))).toBe(
      '{"type":"remote","port":3010,"host":"127.0.0.1"}',
    );
    expect(JSON.stringify(remoteControlLine(NETWORK))).toBe(
      '{"type":"remote","port":3010,"host":"0.0.0.0"}',
    );
    expect(remoteControlLine(OFF)).toEqual({ type: "remote", port: 0, host: "127.0.0.1" });
  });
});

describe("parseRemoteStatus", () => {
  test("null while remote control is off, or the server knows nothing of it", () => {
    expect(parseRemoteStatus(null)).toBeNull();
    expect(parseRemoteStatus(undefined)).toBeNull();
    expect(parseRemoteStatus("3010")).toBeNull();
    expect(parseRemoteStatus({ port: 0, host: "127.0.0.1" })).toBeNull();
    expect(parseRemoteStatus({ port: "3010" })).toBeNull();
    expect(parseRemoteStatus({ port: 70000 })).toBeNull();
  });

  test("says where the port listens and which halves took it", () => {
    expect(parseRemoteStatus(listening())).toEqual({ ...listening(), network: false });
    expect(parseRemoteStatus(listening(3011, "0.0.0.0"))).toEqual({
      ...listening(3011, "0.0.0.0"),
      network: true,
    });
    expect(
      parseRemoteStatus({
        port: 3010,
        host: "127.0.0.1",
        websocket: false,
        osc: true,
        errors: ["WebSocket: port 3010 is in use"],
        more: "ignored",
      }),
    ).toEqual({
      port: 3010,
      host: "127.0.0.1",
      network: false,
      websocket: false,
      osc: true,
      errors: ["WebSocket: port 3010 is in use"],
    });
  });

  test("takes nothing on trust", () => {
    const status = parseRemoteStatus({
      port: 3010,
      websocket: "yes",
      errors: [" spaced ", "", 7, null, "x".repeat(1000), "c", "d", "e", "f", "g"],
    });
    expect(status.host).toBe("");
    expect(status.network).toBe(false);
    expect(status.websocket).toBe(false);
    expect(status.osc).toBe(false);
    expect(status.errors).toHaveLength(6);
    expect(status.errors[0]).toBe("spaced");
    expect(status.errors[1]).toHaveLength(300);
    expect(parseRemoteStatus({ port: 3010, errors: "nope" }).errors).toEqual([]);
  });

  test("tells this computer from the network", () => {
    for (const host of ["127.0.0.1", "127.0.1.1", "localhost", "::1", ""]) {
      expect(isNetworkHost(host)).toBe(false);
    }
    for (const host of ["0.0.0.0", "::", "192.168.1.20"]) {
      expect(isNetworkHost(host)).toBe(true);
    }
  });
});

describe("readRemoteStatus", () => {
  test("reads the remote entry of the server's capabilities", async () => {
    const calls = [];
    const result = await readRemoteStatus(
      capabilities(() => listening(), calls),
      "http://127.0.0.1:3000",
    );
    expect(result).toEqual({ ok: true, status: { ...listening(), network: false } });
    expect(calls[0].url).toBe("http://127.0.0.1:3000/api/capabilities");
    expect(calls[0].options.cache).toBe("no-store");
  });

  test("off, and a server that predates remote control, are both a null status", async () => {
    const url = "http://127.0.0.1:3000";
    const off = capabilities(() => null);
    const before = capabilities(() => undefined);
    expect(await readRemoteStatus(off, url)).toEqual({ ok: true, status: null });
    expect(await readRemoteStatus(before, url)).toEqual({ ok: true, status: null });
  });

  test("never throws: a server that can't be asked is reported", async () => {
    const url = "http://127.0.0.1:3000";
    const refused = await readRemoteStatus(async () => {
      throw new TypeError("fetch failed");
    }, url);
    expect(refused).toEqual({ ok: false, error: "fetch failed" });
    const notFound = await readRemoteStatus(async () => ({ ok: false, status: 404 }), url);
    expect(notFound).toEqual({ ok: false, error: "the server answered 404" });
    const notJson = await readRemoteStatus(
      async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("not JSON");
        },
      }),
      url,
    );
    expect(notJson).toEqual({ ok: false, error: "not JSON" });
  });

  test("gives up on a server that doesn't answer in time", async () => {
    const hangs = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    const result = await readRemoteStatus(hangs, "http://127.0.0.1:3000", 10);
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });
});

describe("lanAddresses", () => {
  const ipv4 = (address, internal = false) => ({ address, family: "IPv4", internal });

  test("lists IPv4 addresses, home and studio networks first", () => {
    const interfaces = {
      lo0: [ipv4("127.0.0.1", true), { address: "::1", family: "IPv6", internal: true }],
      utun3: [ipv4("100.101.102.103")],
      bridge0: [ipv4("169.254.12.7")],
      docker0: [ipv4("172.17.0.1")],
      en7: [ipv4("10.0.0.5")],
      en0: [{ address: "fe80::1c2d", family: "IPv6", internal: false }, ipv4("192.168.1.20")],
    };
    expect(lanAddresses(interfaces)).toEqual([
      "192.168.1.20",
      "10.0.0.5",
      "172.17.0.1",
      "100.101.102.103",
      "169.254.12.7",
    ]);
  });

  test("keeps the system's order within one kind, and each address once", () => {
    const interfaces = {
      en1: [ipv4("192.168.8.2")],
      en0: [ipv4("192.168.1.20"), ipv4("192.168.1.20")],
      en5: [ipv4("172.32.0.1"), ipv4("172.16.0.9")],
    };
    expect(lanAddresses(interfaces)).toEqual([
      "192.168.8.2",
      "192.168.1.20",
      "172.16.0.9",
      "172.32.0.1",
    ]);
  });

  test("reads the family as older Node versions gave it, and survives odd input", () => {
    expect(lanAddresses({ eth0: [{ address: "10.1.2.3", family: 4, internal: false }] })).toEqual([
      "10.1.2.3",
    ]);
    expect(lanAddresses({ lo: [ipv4("127.0.0.1")], any: [ipv4("0.0.0.0")] })).toEqual([]);
    expect(lanAddresses({ eth0: undefined, eth1: [null, { family: "IPv4" }] })).toEqual([]);
    expect(lanAddresses(undefined)).toEqual([]);
    expect(lanAddresses({})).toEqual([]);
  });
});

describe("createRemoteControl", () => {
  /**
   * A server stand-in: it takes control lines like the real one, a number of
   * status reads late (`lag`), and answers /api/capabilities.
   */
  function setup({
    settings = OFF,
    server = { status: "ready", url: "http://127.0.0.1:3000", mode: "spawned" },
    remote = null,
    lag = 0,
    interfaces = { en0: [{ address: "192.168.1.20", family: "IPv4", internal: false }] },
    fetch,
    attempts = 5,
  } = {}) {
    const world = {
      settings,
      server,
      remote,
      lag,
      interfaces,
      time: 1000,
      sent: [],
      reads: 0,
      changes: [],
      logged: { info: [], warn: [] },
    };
    let waiting = null;
    const answer = () => {
      world.reads++;
      if (waiting && --waiting.reads < 0) {
        world.remote = waiting.remote;
        waiting = null;
      }
      return world.remote;
    };
    const control = createRemoteControl({
      getSettings: () => world.settings,
      getServer: () => world.server,
      send: (message) => {
        if (world.server?.mode !== "spawned") return false;
        world.sent.push(message);
        waiting = {
          reads: world.lag,
          remote: message.port ? listening(message.port, message.host) : null,
        };
        return true;
      },
      fetch: fetch ?? capabilities(answer),
      networkInterfaces: () => world.interfaces,
      onChange: (state) => world.changes.push(state),
      log: {
        info: (message) => world.logged.info.push(message),
        warn: (message) => world.logged.warn.push(message),
        error() {},
      },
      now: () => world.time,
      attempts,
      retryMs: 1,
    });
    return { control, world };
  }

  test("starts off, with the settings and this computer's addresses", () => {
    const { control, world } = setup({ server: null });
    expect(control.getState()).toEqual({
      enabled: false,
      port: 3010,
      allowNetwork: false,
      status: null,
      pending: false,
      addresses: ["192.168.1.20"],
      available: true,
      unavailableReason: null,
    });
    world.settings = NETWORK;
    expect(control.getState()).toMatchObject({ enabled: true, port: 3010, allowNetwork: true });
  });

  test("reads what the server's port does when the server is ready", async () => {
    const { control, world } = setup({ settings: LOCAL, remote: listening() });
    const done = control.refresh();
    // Until the answer is there the state says so, and nobody is told twice
    expect(control.getState()).toMatchObject({ status: null, pending: true });
    expect(world.changes).toHaveLength(0);
    expect(await done).toEqual({ ...listening(), network: false });
    expect(control.getState()).toMatchObject({
      status: { port: 3010, host: "127.0.0.1", network: false, websocket: true, osc: true },
      pending: false,
    });
    expect(world.changes).toHaveLength(1);
    expect(world.changes[0]).toEqual(control.getState());
    expect(world.reads).toBe(1);
    expect(world.logged.info).toContain("remote control: listening on port 3010 on 127.0.0.1");
  });

  test("a change goes to the server as a control line, and its answer is waited for", async () => {
    const { control, world } = setup({ lag: 2 });
    await control.refresh();
    expect(control.getState().status).toBeNull();

    world.settings = NETWORK;
    const applied = control.apply();
    expect(world.sent).toEqual([{ type: "remote", port: 3010, host: "0.0.0.0" }]);
    expect(control.getState()).toMatchObject({ status: null, pending: true });
    expect(await applied).toMatchObject({ port: 3010, host: "0.0.0.0", network: true });
    // Two answers still said "off", the third had the port
    expect(world.reads).toBe(1 + 3);
    expect(control.getState().pending).toBe(false);
    expect(world.logged.warn).toEqual([]);

    // Switching it off waits for the port to close, showing the old status meanwhile
    world.settings = { ...NETWORK, enabled: false };
    const closed = control.apply();
    expect(world.sent[1]).toEqual({ type: "remote", port: 0, host: "0.0.0.0" });
    expect(control.getState()).toMatchObject({ status: { port: 3010 }, pending: true });
    expect(await closed).toBeNull();
    expect(control.getState()).toMatchObject({ status: null, pending: false });
    expect(world.logged.info.at(-1)).toBe("remote control: off");
  });

  test("moving the port waits for the new one", async () => {
    const { control, world } = setup({ settings: LOCAL, remote: listening(), lag: 1 });
    await control.refresh();
    world.settings = { ...LOCAL, port: 3011 };
    expect(await control.apply()).toMatchObject({ port: 3011, host: "127.0.0.1" });
    expect(world.sent).toEqual([{ type: "remote", port: 3011, host: "127.0.0.1" }]);
  });

  test("a port that could not be taken is the status, with the server's reasons", async () => {
    const failed = {
      port: 3010,
      host: "127.0.0.1",
      websocket: false,
      osc: true,
      errors: ["WebSocket: port 3010 is in use"],
    };
    const { control, world } = setup({ settings: LOCAL, remote: failed });
    expect(await control.refresh()).toEqual({ ...failed, network: false });
    // It agrees with the settings: asking again would change nothing
    expect(world.reads).toBe(1);
    expect(world.logged.warn).toEqual([
      "remote control: port 3010 on 127.0.0.1: WebSocket failed, OSC listening " +
        "(WebSocket: port 3010 is in use)",
    ]);
  });

  test("a half without a reason is still being opened, and waited for", async () => {
    const opening = { ...listening(), osc: false };
    // The WebSocket could not take the port; OSC hasn't said yet, then does
    const refused = {
      ...listening(),
      websocket: false,
      osc: false,
      errors: ["The WebSocket can't listen on TCP port 3010: address in use"],
    };
    for (const [answers, final] of [
      [[opening, opening], listening()],
      [[refused], { ...refused, osc: true }],
    ]) {
      const { control, world } = setup({
        settings: LOCAL,
        fetch: capabilities(() => answers.shift() ?? final),
      });
      expect(await control.refresh()).toEqual({ ...final, network: false });
      expect(answers).toEqual([]);
      expect(world.changes).toHaveLength(1);
    }

    // One that never opens and never says why is shown as it is in the end
    const { control, world } = setup({ settings: LOCAL, remote: opening, attempts: 3 });
    expect(await control.refresh()).toMatchObject({ websocket: true, osc: false, errors: [] });
    expect(world.reads).toBe(3);
  });

  test("a server that doesn't follow is shown as it is, and logged", async () => {
    const { control, world } = setup({ settings: LOCAL, attempts: 3 });
    // Its capabilities have no `remote` at all, as before remote control existed
    world.remote = undefined;
    expect(await control.refresh()).toBeNull();
    expect(world.reads).toBe(3);
    expect(control.getState()).toMatchObject({ enabled: true, status: null, pending: false });
    expect(world.logged.warn).toEqual([
      "remote control: the server has off, not port 3010 on 127.0.0.1 as the settings ask",
    ]);
    expect(world.changes).toHaveLength(1);
  });

  test("a server that can't be asked leaves no status, and never rejects", async () => {
    let asked = 0;
    const { control, world } = setup({
      settings: LOCAL,
      attempts: 20,
      fetch: async () => {
        asked++;
        throw new TypeError("fetch failed");
      },
    });
    expect(await control.refresh()).toBeNull();
    // Three tries, not twenty: each can take as long as the timeout
    expect(asked).toBe(3);
    expect(control.getState()).toMatchObject({ status: null, pending: false });
    expect(world.logged.warn).toEqual(["remote control: could not ask the server (fetch failed)"]);
    expect(await control.apply()).toBeNull();
  });

  test("a server started outside the app is only reported", async () => {
    const { control, world } = setup({
      settings: OFF,
      server: { status: "ready", url: "http://127.0.0.1:3000", mode: "attached" },
      // Started with HYDRACTRL_REMOTE_PORT=3010 HYDRACTRL_REMOTE_HOST=0.0.0.0
      remote: listening(3010, "0.0.0.0"),
    });
    expect(await control.refresh()).toMatchObject({ port: 3010, network: true });
    // The settings say off: it is taken as it is, in one read
    expect(world.reads).toBe(1);
    expect(world.logged.warn).toEqual([]);
    expect(control.getState()).toMatchObject({
      enabled: false,
      status: { port: 3010, host: "0.0.0.0" },
      available: false,
      unavailableReason: ATTACHED_REASON,
    });
    expect(ATTACHED_REASON).toContain("HYDRACTRL_REMOTE_PORT");

    world.settings = LOCAL;
    await control.apply();
    expect(world.sent).toEqual([]);
    expect(control.getState().status).toMatchObject({ port: 3010, host: "0.0.0.0" });
  });

  test("without a server that is ready there is no status", async () => {
    const { control, world } = setup({ settings: LOCAL, remote: listening() });
    await control.refresh();
    expect(control.getState().status).not.toBeNull();

    world.server = { status: "failed", url: "http://127.0.0.1:3000", mode: "spawned" };
    expect(await control.refresh()).toBeNull();
    expect(control.getState()).toMatchObject({ status: null, pending: false });
    world.server = null;
    expect(await control.refresh()).toBeNull();
    // Neither needed the server
    expect(world.reads).toBe(1);
  });

  test("a control line for a server that is still starting is sent, not waited for", async () => {
    const { control, world } = setup({
      server: { status: "starting", url: "http://127.0.0.1:3000", mode: "spawned" },
    });
    world.settings = LOCAL;
    expect(await control.apply()).toBeNull();
    expect(world.sent).toEqual([{ type: "remote", port: 3010, host: "127.0.0.1" }]);
    expect(world.reads).toBe(0);
    expect(control.getState().pending).toBe(false);
  });

  test("only the latest change counts when two overlap", async () => {
    const { control, world } = setup({ lag: 2 });
    world.settings = LOCAL;
    const first = control.apply();
    world.settings = { ...LOCAL, port: 3015 };
    const second = control.apply();
    await Promise.all([first, second]);
    expect(world.sent.map((message) => message.port)).toEqual([3010, 3015]);
    expect(control.getState()).toMatchObject({ status: { port: 3015 }, pending: false });
    // The first one gave way without a word
    expect(world.changes).toHaveLength(1);
    expect(world.changes[0].status.port).toBe(3015);
  });

  test("a server that went away while it was asked changes nothing", async () => {
    const { control, world } = setup({ settings: LOCAL, remote: listening() });
    const reading = control.refresh();
    world.server = { status: "failed", url: null, mode: null };
    await control.refresh();
    await reading;
    expect(control.getState()).toMatchObject({ status: null, pending: false });
    expect(world.changes).toHaveLength(0);
  });

  test("asks the system for its addresses now and then, not for every state", () => {
    const { control, world } = setup();
    let asked = 0;
    const wifi = { address: "192.168.1.20", family: "IPv4", internal: false };
    const cable = { address: "10.0.0.5", family: "IPv4", internal: false };
    Object.defineProperty(world, "interfaces", {
      get() {
        asked++;
        return world.time < 4000 ? { en0: [wifi] } : { en7: [cable], en0: [wifi] };
      },
    });
    expect(control.getState().addresses).toEqual(["192.168.1.20"]);
    world.time = 3999;
    expect(control.getState().addresses).toEqual(["192.168.1.20"]);
    expect(asked).toBe(1);
    // A cable was plugged in: it shows once the list is three seconds old
    world.time = 4000;
    expect(control.getState().addresses).toEqual(["192.168.1.20", "10.0.0.5"]);
    expect(control.getState().addresses).toEqual(["192.168.1.20", "10.0.0.5"]);
    expect(asked).toBe(2);
  });

  test("lists no addresses when the system can't be asked for them", () => {
    const broken = createRemoteControl({
      getSettings: () => OFF,
      getServer: () => null,
      send: () => false,
      fetch: async () => ({ ok: false, status: 500 }),
      networkInterfaces: () => {
        throw new Error("uv_interface_addresses failed");
      },
      log: { info() {}, warn() {}, error() {} },
    });
    expect(broken.getState().addresses).toEqual([]);
  });
});

describe("with the server manager, as index.js wires them", () => {
  const silentLog = { info() {}, warn() {}, error() {} };

  /**
   * A HYDRACTRL server stand-in: it opens the port its environment names,
   * follows the control lines on its stdin and answers /api/capabilities.
   */
  function setup({ settings, running = null }) {
    const world = { settings, env: null, lines: [], remote: running, up: running !== null };
    const follow = (port, host) => {
      world.remote = port ? listening(port, host) : null;
    };
    const spawn = (_file, _args, options) => {
      const child = new EventEmitter();
      child.pid = 7;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = Object.assign(new EventEmitter(), {
        write(text) {
          world.lines.push(text);
          const message = JSON.parse(text);
          if (message.type === "remote") follow(message.port, message.host);
          return true;
        },
      });
      child.kill = () => setTimeout(() => child.emit("exit", null, "SIGTERM"), 0);
      world.env = options.env;
      follow(Number(options.env.HYDRACTRL_REMOTE_PORT), options.env.HYDRACTRL_REMOTE_HOST);
      world.up = true;
      return child;
    };
    const fetch = async () => {
      if (!world.up) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
      return {
        ok: true,
        headers: { get: () => "application/json" },
        json: async () => ({ name: "hydractrl", remote: world.remote }),
      };
    };
    const refreshes = [];
    const control = createRemoteControl({
      getSettings: () => world.settings,
      getServer: () => manager.getState(),
      send: (message) => manager.send(message),
      fetch,
      networkInterfaces: () => ({}),
      log: silentLog,
      retryMs: 1,
    });
    const manager = createServerManager({
      port: 3000,
      command: { file: "hydractrl", args: [], cwd: "/app" },
      spawn,
      fetch,
      findFreePort: async (port) => port,
      log: silentLog,
      baseEnv: {},
      pollIntervalMs: 5,
      getEnv: () => remoteEnv(world.settings),
      onState: () => refreshes.push(control.refresh()),
    });
    return { world, control, manager, settled: () => Promise.all(refreshes) };
  }

  test("a server the app starts comes up as the settings say, and follows them", async () => {
    const { world, control, manager, settled } = setup({ settings: NETWORK });
    await manager.start();
    await settled();
    expect(world.env.HYDRACTRL_REMOTE_PORT).toBe("3010");
    expect(world.env.HYDRACTRL_REMOTE_HOST).toBe("0.0.0.0");
    expect(world.lines).toEqual([]);
    expect(control.getState()).toMatchObject({
      available: true,
      pending: false,
      status: { port: 3010, host: "0.0.0.0", network: true, websocket: true, osc: true },
    });

    world.settings = { ...LOCAL, port: 3011 };
    await control.apply();
    expect(world.lines).toEqual(['{"type":"remote","port":3011,"host":"127.0.0.1"}\n']);
    expect(control.getState().status).toMatchObject({ port: 3011, network: false });

    world.settings = { ...LOCAL, port: 3011, enabled: false };
    await control.apply();
    expect(world.lines[1]).toBe('{"type":"remote","port":0,"host":"127.0.0.1"}\n');
    expect(control.getState().status).toBeNull();

    await manager.stop();
    await settled();
    expect(control.getState()).toMatchObject({ status: null, pending: false });
  });

  test("a server that was already running is reported, not told", async () => {
    // Someone started it with HYDRACTRL_REMOTE_PORT=3010
    const { world, control, manager, settled } = setup({
      settings: OFF,
      running: listening(3010, "127.0.0.1"),
    });
    await manager.start();
    await settled();
    expect(manager.getState().mode).toBe("attached");
    expect(world.env).toBeNull();
    expect(control.getState()).toMatchObject({
      enabled: false,
      available: false,
      unavailableReason: ATTACHED_REASON,
      status: { port: 3010, network: false },
    });

    world.settings = NETWORK;
    await control.apply();
    expect(world.lines).toEqual([]);
    expect(control.getState().status).toMatchObject({ port: 3010, host: "127.0.0.1" });
    await manager.stop();
  });
});
