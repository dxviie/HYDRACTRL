import { afterEach, describe, expect, test } from "bun:test";
import { type OutgoingMessage, createOutputHub } from "../outputHub";
import { encodeOsc, encodeOscBundle } from "./osc";
import {
  DEFAULT_REMOTE_HOST,
  type ListenOsc,
  type ListenWebSocket,
  type Listener,
  MAX_REMOTE_FRAME,
  type OscListenerOptions,
  type RemoteControl,
  type WebSocketListenerOptions,
  checkRemoteSettings,
  createRemoteControl,
  parseRemoteControlLine,
  remoteSettingsFromEnv,
} from "./remoteControl";

const VERSION = "9.8.7";
const HELLO = { type: "hello", name: "hydractrl", version: VERSION, protocol: 1 };
const IDENTITY = { name: "hydractrl-remote", version: VERSION, protocol: 1 };
const NOT_READY = { type: "status", ready: false, scene: null, slot: null, blank: false };
const READY = { type: "status", ready: true, scene: 0, slot: 4, blank: false };
const EMPTY_BANK = { type: "bank", slots: [] };

type Hub = ReturnType<typeof createOutputHub>;

/** A controller on the hub that carries the remotes' commands out; returns those it got. */
function joinExecutor(hub: Hub, id = "c1") {
  const received: OutgoingMessage[] = [];
  hub.connect(id, (text) => received.push(JSON.parse(text)));
  hub.message(id, { type: "hello", role: "controller" });
  hub.message(id, { type: "remote-status", scene: 0, slot: 4, blank: false });
  const commands = () =>
    received.flatMap((message) => (message.type === "remote" ? [message.command] : []));
  return { received, commands };
}

/**
 * Listeners that open nothing: they record what was asked of them, in order,
 * and hand the handlers back so a test can be the network. `refuse` makes a
 * half fail the way a taken port does.
 */
function fakeListeners() {
  const events: string[] = [];
  const refuse: { webSocket: Error | null; osc: Error | null } = { webSocket: null, osc: null };
  const webSockets: { options: WebSocketListenerOptions; closed: boolean }[] = [];
  const oscs: { options: OscListenerOptions; closed: boolean }[] = [];

  function opened<Options extends { host: string; port: number }>(
    kind: string,
    list: { options: Options; closed: boolean }[],
    options: Options,
  ): Listener {
    const entry = { options, closed: false };
    list.push(entry);
    return {
      close() {
        entry.closed = true;
        events.push(`${kind} closed ${options.host}:${options.port}`);
      },
    };
  }

  const listenWebSocket: ListenWebSocket = (options) => {
    events.push(`ws ${options.host}:${options.port}`);
    if (refuse.webSocket) throw refuse.webSocket;
    return opened("ws", webSockets, options);
  };
  const listenOsc: ListenOsc = async (options) => {
    events.push(`osc ${options.host}:${options.port}`);
    if (refuse.osc) throw refuse.osc;
    return opened("osc", oscs, options);
  };

  /** A WebSocket client of the listener that is open now; what it was sent, parsed. */
  function client() {
    const sent: unknown[] = [];
    const { options } = webSockets[webSockets.length - 1];
    const id = options.open((text) => sent.push(JSON.parse(text)));
    return {
      id,
      sent,
      say: (data: string | Uint8Array) => options.message(id, data),
      leave: () => options.close(id),
    };
  }

  /** A datagram for the OSC listener that is open now. */
  const datagram = (bytes: Uint8Array) => oscs[oscs.length - 1].options.datagram(bytes);
  const get = (path = "/", method = "GET") =>
    webSockets[webSockets.length - 1].options.respond(
      new Request(`http://127.0.0.1:3010${path}`, { method }),
    );

  return { events, refuse, webSockets, oscs, listenWebSocket, listenOsc, client, datagram, get };
}

function setup() {
  const hub = createOutputHub();
  const fake = fakeListeners();
  const logs: string[] = [];
  const remote = createRemoteControl({
    hub,
    version: VERSION,
    log: (line) => logs.push(line),
    listenWebSocket: fake.listenWebSocket,
    listenOsc: fake.listenOsc,
  });
  return { hub, fake, logs, remote };
}

const ON = { port: 3010, host: "127.0.0.1" };

describe("checkRemoteSettings", () => {
  test("takes a port without special rights on this computer or the network", () => {
    expect(checkRemoteSettings(3010, "127.0.0.1")).toEqual({ port: 3010, host: "127.0.0.1" });
    expect(checkRemoteSettings(1024, "0.0.0.0")).toEqual({ port: 1024, host: "0.0.0.0" });
    expect(checkRemoteSettings(65535, "0.0.0.0")).toEqual({ port: 65535, host: "0.0.0.0" });
  });

  test("listens on this computer only when no host is given", () => {
    expect(DEFAULT_REMOTE_HOST).toBe("127.0.0.1");
    expect(checkRemoteSettings(3010, undefined)).toEqual({ port: 3010, host: "127.0.0.1" });
    expect(checkRemoteSettings(3010, null)).toEqual({ port: 3010, host: "127.0.0.1" });
  });

  test("reads port 0 or none as off, whatever the host", () => {
    const off = { port: 0, host: "127.0.0.1" };
    expect(checkRemoteSettings(0, "0.0.0.0")).toEqual(off);
    expect(checkRemoteSettings(null, undefined)).toEqual(off);
    expect(checkRemoteSettings(undefined, "nowhere")).toEqual(off);
  });

  test("refuses other ports and other hosts", () => {
    for (const port of [1, 80, 1023, 65536, -3010, 3010.5, Number.NaN, "3010", true, {}]) {
      expect(checkRemoteSettings(port, "127.0.0.1")).toBe(null);
    }
    for (const host of ["localhost", "::", "192.168.1.20", "example.com", "", 127, {}]) {
      expect(checkRemoteSettings(3010, host)).toBe(null);
    }
  });
});

describe("remoteSettingsFromEnv", () => {
  test("reads the port and the host, this computer only by default", () => {
    expect(remoteSettingsFromEnv({ HYDRACTRL_REMOTE_PORT: "3010" })).toEqual(ON);
    expect(
      remoteSettingsFromEnv({
        HYDRACTRL_REMOTE_PORT: " 3010 ",
        HYDRACTRL_REMOTE_HOST: " 0.0.0.0 ",
      }),
    ).toEqual({ port: 3010, host: "0.0.0.0" });
  });

  test("is off without a port, with an empty one or with 0", () => {
    expect(remoteSettingsFromEnv({}).port).toBe(0);
    expect(remoteSettingsFromEnv({ HYDRACTRL_REMOTE_PORT: "" }).port).toBe(0);
    expect(remoteSettingsFromEnv({ HYDRACTRL_REMOTE_PORT: "0" }).port).toBe(0);
    expect(remoteSettingsFromEnv({ HYDRACTRL_REMOTE_HOST: "0.0.0.0" }).port).toBe(0);
  });

  test("leaves a port that isn't one for configure to refuse", async () => {
    const { remote, logs, fake } = setup();
    const settings = remoteSettingsFromEnv({ HYDRACTRL_REMOTE_PORT: "osc" });
    expect(await remote.configure(settings)).toBe(false);
    expect(remote.status()).toBe(null);
    expect(fake.events).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("ignored port NaN");
  });
});

describe("parseRemoteControlLine", () => {
  test("reads the desktop app's line", () => {
    expect(parseRemoteControlLine('{"type":"remote","port":3010,"host":"127.0.0.1"}')).toEqual(ON);
    expect(parseRemoteControlLine('{"type":"remote","port":0}')).toEqual({
      port: 0,
      host: undefined,
    });
  });

  test("gives nothing for any other line", () => {
    expect(parseRemoteControlLine('{"type":"media-folder","path":"/Users/me/Movies"}')).toBe(null);
    expect(parseRemoteControlLine('{"port":3010,"host":"127.0.0.1"}')).toBe(null);
    expect(parseRemoteControlLine("remote 3010")).toBe(null);
    expect(parseRemoteControlLine('"remote"')).toBe(null);
    expect(parseRemoteControlLine("null")).toBe(null);
    expect(parseRemoteControlLine("")).toBe(null);
  });
});

describe("createRemoteControl", () => {
  test("is off until it is given a port", async () => {
    const { remote, fake, logs } = setup();
    expect(remote.status()).toBe(null);
    expect(await remote.configure({ port: 0 })).toBe(true);
    expect(await remote.configure({ port: null, host: "0.0.0.0" })).toBe(true);
    expect(remote.status()).toBe(null);
    expect(fake.events).toEqual([]);
    expect(logs).toEqual([]);
  });

  test("takes the port twice, for the WebSocket and for OSC", async () => {
    const { remote, fake, logs } = setup();
    expect(await remote.configure(ON)).toBe(true);
    expect(fake.events).toEqual(["ws 127.0.0.1:3010", "osc 127.0.0.1:3010"]);
    expect(fake.webSockets[0].options.maxFrame).toBe(MAX_REMOTE_FRAME);
    expect(remote.status()).toEqual({
      port: 3010,
      host: "127.0.0.1",
      websocket: true,
      osc: true,
      errors: [],
    });
    expect(logs).toEqual([
      "[remote] remote control listens on 127.0.0.1:3010: the WebSocket (TCP) and OSC (UDP)",
    ]);
  });

  test("listens on this computer only unless told otherwise", async () => {
    const { remote, fake } = setup();
    await remote.configure({ port: 3010 });
    expect(remote.status()?.host).toBe("127.0.0.1");
    await remote.configure({ port: 3010, host: "0.0.0.0" });
    expect(remote.status()?.host).toBe("0.0.0.0");
    expect(fake.events.at(-1)).toBe("osc 0.0.0.0:3010");
  });

  test("gives its status as a copy", async () => {
    const { remote } = setup();
    await remote.configure(ON);
    const status = remote.status();
    status?.errors.push("mine");
    if (status) status.port = 1;
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: true, errors: [] });
  });

  test("greets a WebSocket client: hello, status, bank, tempo", async () => {
    const { remote, fake, hub } = setup();
    await remote.configure(ON);
    expect(fake.client().sent).toEqual([HELLO, NOT_READY, EMPTY_BANK]);

    joinExecutor(hub);
    const bank = [{ scene: 0, slot: 4, thumbnail: "data:image/jpeg;base64,/9j/4AAQ" }];
    hub.message("c1", { type: "remote-bank", slots: bank });
    hub.message("c1", { type: "tempo", locked: true, bpm: 128, anchor: 1000.5 });
    expect(fake.client().sent).toEqual([
      HELLO,
      READY,
      { type: "bank", slots: bank },
      { type: "tempo", bpm: 128, locked: true, anchor: 1000.5 },
    ]);
  });

  test("keeps a WebSocket client up to date", async () => {
    const { remote, fake, hub } = setup();
    await remote.configure(ON);
    const { sent } = fake.client();
    joinExecutor(hub);
    hub.message("c1", { type: "remote-status", scene: 1, slot: 0, blank: true });
    hub.disconnect("c1");
    expect(sent.slice(3)).toEqual([
      READY,
      { type: "status", ready: true, scene: 1, slot: 0, blank: true },
      NOT_READY,
    ]);
  });

  test("passes a WebSocket client's commands to the controller", async () => {
    const { remote, fake, hub } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    const client = fake.client();
    client.say('{"type":"slot","scene":1,"slot":5}');
    client.say('{ "type": "tap", "extra": true }');
    expect(controller.commands()).toEqual([{ type: "slot", scene: 1, slot: 5 }, { type: "tap" }]);
  });

  test("takes only small text frames that are commands", async () => {
    const { remote, fake, hub } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    const client = fake.client();
    client.say(new TextEncoder().encode('{"type":"blank"}'));
    client.say("blank");
    client.say('{"type":"sketch","setup":"","main":"osc().out()"}');
    client.say('{"type":"hello","role":"controller"}');
    client.say(`{"type":"blank","padding":"${"x".repeat(MAX_REMOTE_FRAME)}"}`);
    expect(controller.commands()).toEqual([]);
    expect(hub.controllerCount()).toBe(1);
    expect(hub.getLastSketch()).toBe(null);

    const largest = `{"type":"blank","padding":"${"x".repeat(MAX_REMOTE_FRAME - 29)}"}`;
    expect(largest.length).toBe(MAX_REMOTE_FRAME);
    client.say(largest);
    expect(controller.commands()).toEqual([{ type: "blank" }]);
  });

  test("gives each WebSocket client an id of its own and forgets it when it leaves", async () => {
    const { remote, fake, hub } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    const first = fake.client();
    const second = fake.client();
    expect(first.id).not.toBe(second.id);
    expect(hub.remoteCount()).toBe(2);

    first.leave();
    first.leave();
    expect(hub.remoteCount()).toBe(1);
    first.say('{"type":"blank"}');
    expect(controller.commands()).toEqual([]);
    second.say('{"type":"run"}');
    expect(controller.commands()).toEqual([{ type: "run" }]);
  });

  test("carries out OSC messages, a bundle's all at once", async () => {
    const { remote, fake, hub } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    fake.datagram(encodeOsc("/hydractrl/slot", [1, 5]));
    fake.datagram(
      encodeOscBundle([
        encodeOsc("/hydractrl/scene", [2]),
        encodeOsc("/resolume/not/ours", [1]),
        encodeOscBundle([encodeOsc("/hydractrl/xy", [0.25, 0.75])]),
        encodeOsc("/hydractrl/tempo/bpm", [{ type: "f", value: 127.5 }]),
      ]),
    );
    expect(controller.commands()).toEqual([
      { type: "slot", scene: 0, slot: 4 },
      { type: "scene", scene: 1 },
      { type: "xy", x: 0.25, y: 0.75 },
      { type: "tempo", bpm: 127.5 },
    ]);
  });

  test("ignores datagrams that aren't OSC, or aren't commands", async () => {
    const { remote, fake, hub } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    fake.datagram(new Uint8Array(0));
    fake.datagram(new TextEncoder().encode('{"type":"blank"}'));
    fake.datagram(encodeOsc("/hydractrl/slot", [0]));
    fake.datagram(encodeOsc("/hydractrl/blank", [0]));
    fake.datagram(encodeOsc("/hydractrl/sketch", ["osc().out()"]));
    fake.datagram(encodeOsc("/hydractrl/slot", [1, 5]).subarray(0, 22));
    expect(controller.commands()).toEqual([]);
  });

  test("drops commands while no interface is there, and doesn't mind", async () => {
    const { remote, fake, hub } = setup();
    await remote.configure(ON);
    const client = fake.client();
    client.say('{"type":"blank"}');
    fake.datagram(encodeOsc("/hydractrl/blank"));
    const controller = joinExecutor(hub);
    expect(controller.commands()).toEqual([]);
  });

  test("says what is listening to a plain GET, from any page", async () => {
    const { remote, fake } = setup();
    await remote.configure(ON);
    const response = fake.get("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual(IDENTITY);
    expect(fake.get("/", "HEAD").status).toBe(200);

    expect(fake.get("/api/capabilities").status).toBe(404);
    expect(fake.get("/ws/output").status).toBe(404);
    expect(fake.get("/", "POST").status).toBe(405);
    expect(fake.get("/", "DELETE").status).toBe(405);
  });

  test("keeps OSC when the WebSocket can't take the port", async () => {
    const { remote, fake, hub, logs } = setup();
    const controller = joinExecutor(hub);
    fake.refuse.webSocket = new Error("Failed to start server. Is port 3010 in use?");
    expect(await remote.configure(ON)).toBe(true);
    const reason =
      "The WebSocket can't listen on TCP port 3010: Failed to start server. Is port 3010 in use?";
    expect(remote.status()).toEqual({ ...ON, websocket: false, osc: true, errors: [reason] });
    expect(logs).toEqual([
      `[remote] ${reason}`,
      "[remote] remote control listens on 127.0.0.1:3010: OSC (UDP)",
    ]);
    fake.datagram(encodeOsc("/hydractrl/run"));
    expect(controller.commands()).toEqual([{ type: "run" }]);
  });

  test("keeps the WebSocket when OSC can't take the port", async () => {
    const { remote, fake, hub, logs } = setup();
    const controller = joinExecutor(hub);
    fake.refuse.osc = new Error("bind EADDRINUSE 127.0.0.1");
    await remote.configure(ON);
    const reason = "OSC can't listen on UDP port 3010: bind EADDRINUSE 127.0.0.1";
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: false, errors: [reason] });
    expect(logs).toEqual([
      `[remote] ${reason}`,
      "[remote] remote control listens on 127.0.0.1:3010: the WebSocket (TCP)",
    ]);
    fake.client().say('{"type":"run"}');
    expect(controller.commands()).toEqual([{ type: "run" }]);
  });

  test("reports both halves when neither can take the port, and stays up", async () => {
    const { remote, fake, logs } = setup();
    fake.refuse.webSocket = new Error("EACCES");
    fake.refuse.osc = new Error("EACCES");
    await remote.configure(ON);
    expect(remote.status()).toEqual({
      ...ON,
      websocket: false,
      osc: false,
      errors: [
        "The WebSocket can't listen on TCP port 3010: EACCES",
        "OSC can't listen on UDP port 3010: EACCES",
      ],
    });
    expect(logs.some((line) => line.includes("listens"))).toBe(false);

    // Another port works
    fake.refuse.webSocket = null;
    fake.refuse.osc = null;
    await remote.configure({ port: 3011 });
    expect(remote.status()).toEqual({
      port: 3011,
      host: "127.0.0.1",
      websocket: true,
      osc: true,
      errors: [],
    });
  });

  test("changes nothing when asked for what it already does", async () => {
    const { remote, fake, hub, logs } = setup();
    await remote.configure(ON);
    const client = fake.client();
    const events = fake.events.length;
    await remote.configure({ ...ON });
    await remote.configure({ port: 3010 });
    remote.control('{"type":"remote","port":3010,"host":"127.0.0.1"}');
    await remote.configure(ON);
    expect(fake.events).toHaveLength(events);
    expect(logs).toHaveLength(1);
    expect(hub.remoteCount()).toBe(1);
    expect(fake.webSockets[0].closed).toBe(false);
    expect(client.sent).toHaveLength(3);
  });

  test("tries the half that couldn't take the port again, and leaves the other alone", async () => {
    const { remote, fake, hub, logs } = setup();
    fake.refuse.osc = new Error("bind EADDRINUSE 127.0.0.1");
    await remote.configure(ON);
    fake.client();
    fake.events.length = 0;
    logs.length = 0;

    // Still taken: the reason once, not twice
    await remote.configure(ON);
    expect(fake.events).toEqual(["osc 127.0.0.1:3010"]);
    expect(remote.status()?.errors).toHaveLength(1);
    expect(logs).toEqual(["[remote] OSC can't listen on UDP port 3010: bind EADDRINUSE 127.0.0.1"]);

    fake.refuse.osc = null;
    await remote.configure(ON);
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: true, errors: [] });
    expect(fake.webSockets).toHaveLength(1);
    expect(fake.webSockets[0].closed).toBe(false);
    expect(hub.remoteCount()).toBe(1);
    expect(logs.at(-1)).toBe(
      "[remote] remote control listens on 127.0.0.1:3010: the WebSocket (TCP) and OSC (UDP)",
    );
  });

  test("closes the old listeners before it opens the new ones", async () => {
    const { remote, fake, hub } = setup();
    await remote.configure(ON);
    const client = fake.client();
    fake.events.length = 0;

    await remote.configure({ port: 3010, host: "0.0.0.0" });
    expect(fake.events).toEqual([
      "ws closed 127.0.0.1:3010",
      "osc closed 127.0.0.1:3010",
      "ws 0.0.0.0:3010",
      "osc 0.0.0.0:3010",
    ]);
    expect(remote.status()).toEqual({
      port: 3010,
      host: "0.0.0.0",
      websocket: true,
      osc: true,
      errors: [],
    });
    // Its clients went with the old listener, whether or not their sockets said so yet
    expect(hub.remoteCount()).toBe(0);
    client.leave();
    client.say('{"type":"blank"}');
    expect(hub.remoteCount()).toBe(0);
  });

  test("turns off: nothing listens, no client stays", async () => {
    const { remote, fake, hub, logs } = setup();
    const controller = joinExecutor(hub);
    await remote.configure(ON);
    const client = fake.client();
    await remote.configure({ port: 0 });
    expect(remote.status()).toBe(null);
    expect(fake.webSockets[0].closed).toBe(true);
    expect(fake.oscs[0].closed).toBe(true);
    expect(hub.remoteCount()).toBe(0);
    expect(logs.at(-1)).toBe("[remote] remote control is off");
    client.say('{"type":"blank"}');
    expect(controller.commands()).toEqual([]);

    // And on again
    await remote.configure(ON);
    expect(remote.status()?.websocket).toBe(true);
    expect(fake.webSockets).toHaveLength(2);
  });

  test("refuses settings that aren't valid and stays as it was", async () => {
    const { remote, fake, logs } = setup();
    await remote.configure(ON);
    const events = fake.events.length;
    expect(await remote.configure({ port: 80 })).toBe(false);
    expect(await remote.configure({ port: 3011, host: "192.168.1.20" })).toBe(false);
    expect(await remote.configure({ port: 3011.5 })).toBe(false);
    expect(fake.events).toHaveLength(events);
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: true, errors: [] });
    expect(logs.slice(1)).toEqual([
      "[remote] ignored port 80: the port is 0 (off) or 1024 to 65535, " +
        "the host 127.0.0.1 or 0.0.0.0",
      '[remote] ignored port 3011 on host "192.168.1.20": the port is 0 (off) or 1024 to 65535, ' +
        "the host 127.0.0.1 or 0.0.0.0",
      "[remote] ignored port 3011.5: the port is 0 (off) or 1024 to 65535, " +
        "the host 127.0.0.1 or 0.0.0.0",
    ]);
  });

  test("follows the desktop app's control lines", async () => {
    const { remote, fake } = setup();
    expect(remote.control('{"type":"remote","port":3010,"host":"127.0.0.1"}')).toBe(true);
    await remote.configure(ON);
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: true, errors: [] });

    expect(remote.control('{"type":"remote","port":3020,"host":"0.0.0.0"}')).toBe(true);
    expect(remote.control('{"type":"remote","port":0,"host":"0.0.0.0"}')).toBe(true);
    await remote.configure({ port: 0 });
    expect(remote.status()).toBe(null);
    expect(fake.events).toEqual([
      "ws 127.0.0.1:3010",
      "osc 127.0.0.1:3010",
      "ws closed 127.0.0.1:3010",
      "osc closed 127.0.0.1:3010",
      "ws 0.0.0.0:3020",
      "osc 0.0.0.0:3020",
      "ws closed 0.0.0.0:3020",
      "osc closed 0.0.0.0:3020",
    ]);
  });

  test("leaves other lines to whoever they are for", async () => {
    const { remote, fake } = setup();
    expect(remote.control('{"type":"media-folder","path":"/Users/me/Movies"}')).toBe(false);
    expect(remote.control("not json")).toBe(false);
    expect(remote.control('{"port":3010}')).toBe(false);
    await remote.configure({ port: 0 });
    expect(fake.events).toEqual([]);
  });

  test("refuses a control line with a port or a host it doesn't take", async () => {
    const { remote, fake, logs } = setup();
    await remote.configure(ON);
    const events = fake.events.length;
    // Remote control lines all the same: nobody else needs to look at them
    expect(remote.control('{"type":"remote","port":22,"host":"0.0.0.0"}')).toBe(true);
    expect(remote.control('{"type":"remote","port":"3011","host":"0.0.0.0"}')).toBe(true);
    expect(remote.control('{"type":"remote","port":3011,"host":"10.0.0.5"}')).toBe(true);
    expect(remote.control('{"type":"remote"}')).toBe(true);
    await remote.configure({ port: 0 });
    expect(logs.filter((line) => line.includes("ignored"))).toHaveLength(3);
    // The last one named no port: off
    expect(fake.events.slice(events)).toEqual([
      "ws closed 127.0.0.1:3010",
      "osc closed 127.0.0.1:3010",
    ]);
  });

  test("applies changes that come in quick succession one after the other", async () => {
    const { remote, fake } = setup();
    const changes = [
      remote.configure(ON),
      remote.configure({ port: 3011 }),
      remote.configure({ port: 0 }),
      remote.configure({ port: 3012, host: "0.0.0.0" }),
    ];
    // Nothing has happened yet: the first is still on its way
    expect(remote.status()).toBe(null);
    expect(await Promise.all(changes)).toEqual([true, true, true, true]);
    expect(fake.events).toEqual([
      "ws 127.0.0.1:3010",
      "osc 127.0.0.1:3010",
      "ws closed 127.0.0.1:3010",
      "osc closed 127.0.0.1:3010",
      "ws 127.0.0.1:3011",
      "osc 127.0.0.1:3011",
      "ws closed 127.0.0.1:3011",
      "osc closed 127.0.0.1:3011",
      "ws 0.0.0.0:3012",
      "osc 0.0.0.0:3012",
    ]);
    expect(remote.status()).toEqual({
      port: 3012,
      host: "0.0.0.0",
      websocket: true,
      osc: true,
      errors: [],
    });
  });

  test("stops for good when disposed", async () => {
    const { remote, fake, hub } = setup();
    await remote.configure(ON);
    fake.client();
    remote.dispose();
    expect(remote.status()).toBe(null);
    expect(fake.webSockets[0].closed).toBe(true);
    expect(fake.oscs[0].closed).toBe(true);
    expect(hub.remoteCount()).toBe(0);

    const events = fake.events.length;
    await remote.configure({ port: 3011 });
    expect(remote.control('{"type":"remote","port":3012}')).toBe(true);
    await remote.configure({ port: 3013 });
    expect(fake.events).toHaveLength(events);
    expect(remote.status()).toBe(null);
  });

  test("closes a UDP socket that only opens after it was disposed", async () => {
    const hub = createOutputHub();
    const fake = fakeListeners();
    let open: (listener: Listener) => void = () => {};
    let closed = false;
    const remote = createRemoteControl({
      hub,
      version: VERSION,
      listenWebSocket: fake.listenWebSocket,
      listenOsc: () =>
        new Promise<Listener>((resolve) => {
          open = resolve;
        }),
    });
    const configured = remote.configure(ON);
    await Promise.resolve();
    await Promise.resolve();
    // The WebSocket is there at once; OSC is still on its way
    expect(remote.status()).toEqual({ ...ON, websocket: true, osc: false, errors: [] });

    remote.dispose();
    expect(fake.webSockets[0].closed).toBe(true);
    open({
      close() {
        closed = true;
      },
    });
    await configured;
    expect(closed).toBe(true);
    expect(remote.status()).toBe(null);
  });
});

/** A port number that is free for both TCP and UDP on this computer right now. */
async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const udp = await Bun.udpSocket({ port: 0, hostname: "127.0.0.1" });
    const { port } = udp;
    udp.close();
    if (port < 1024) continue;
    try {
      Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("") }).stop(true);
      return port;
    } catch {
      // Taken for TCP: try another
    }
  }
  throw new Error("no port is free for both TCP and UDP");
}

async function waitFor(condition: () => boolean, what: string, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(5);
  }
}

/** A WebSocket client of the real listener: what it was sent, parsed, and why it closed. */
async function connectClient(port: number, path = "/") {
  const received: { type: string; [key: string]: unknown }[] = [];
  const closed: { code: number | null } = { code: null };
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  socket.addEventListener("message", (event) => received.push(JSON.parse(String(event.data))));
  socket.addEventListener("close", (event) => {
    closed.code = event.code;
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error(`can't connect to port ${port}`)));
  });
  return { socket, received, closed };
}

describe("remote control on real sockets", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  /** Remote control on a free port, a hub with a controller that takes commands, and a UDP sender. */
  async function start() {
    const hub = createOutputHub();
    const controller = joinExecutor(hub);
    const logs: string[] = [];
    const remote: RemoteControl = createRemoteControl({
      hub,
      version: VERSION,
      log: (line) => logs.push(line),
    });
    cleanups.push(() => remote.dispose());
    const port = await freePort();
    // A datagram for a port nobody listens on comes back as an error: not this test's concern
    const sender = await Bun.udpSocket({ socket: { error() {} } });
    cleanups.push(() => sender.close());
    const sendOsc = (bytes: Uint8Array, to = port) => sender.send(bytes, to, "127.0.0.1");
    return { hub, controller, logs, remote, port, sendOsc };
  }

  test("an OSC datagram becomes a command at the controller", async () => {
    const { remote, controller, port, sendOsc, logs } = await start();
    expect(await remote.configure({ port, host: "127.0.0.1" })).toBe(true);
    expect(remote.status()).toEqual({
      port,
      host: "127.0.0.1",
      websocket: true,
      osc: true,
      errors: [],
    });
    expect(logs).toEqual([
      `[remote] remote control listens on 127.0.0.1:${port}: the WebSocket (TCP) and OSC (UDP)`,
    ]);

    sendOsc(encodeOsc("/hydractrl/slot", [1, 5]));
    await waitFor(() => controller.commands().length === 1, "the slot command");
    expect(controller.commands()).toEqual([{ type: "slot", scene: 0, slot: 4 }]);

    // What isn't OSC changes nothing; the bundle after it still lands, in order
    sendOsc(new TextEncoder().encode('{"type":"blank"}'));
    sendOsc(encodeOsc("/hydractrl/blank", [0]));
    sendOsc(
      encodeOscBundle([
        encodeOsc("/hydractrl/scene/2"),
        encodeOsc("/hydractrl/xy", [0.25, 0.75]),
        encodeOsc("/hydractrl/tempo/tap", [1]),
      ]),
    );
    await waitFor(() => controller.commands().length === 4, "the bundle's commands");
    expect(controller.commands().slice(1)).toEqual([
      { type: "scene", scene: 1 },
      { type: "xy", x: 0.25, y: 0.75 },
      { type: "tap" },
    ]);
  });

  test("a WebSocket client hears hello, status, bank and tempo, and its command arrives", async () => {
    const { remote, hub, controller, port } = await start();
    const bank = [
      { scene: 0, slot: 4, thumbnail: `data:image/jpeg;base64,${"A".repeat(40_000)}` },
      { scene: 2, slot: 0, thumbnail: null },
    ];
    hub.message("c1", { type: "remote-bank", slots: bank });
    hub.message("c1", { type: "tempo", locked: true, bpm: 128, anchor: 1765012345678.9 });
    await remote.configure({ port });

    const client = await connectClient(port);
    await waitFor(() => client.received.length === 4, "the greeting");
    expect(client.received).toEqual([
      HELLO,
      READY,
      { type: "bank", slots: bank },
      { type: "tempo", bpm: 128, locked: true, anchor: 1765012345678.9 },
    ]);
    expect(hub.remoteCount()).toBe(1);

    client.socket.send(JSON.stringify({ type: "slot", scene: 2, slot: 0 }));
    client.socket.send("not a command");
    client.socket.send(new Uint8Array([1, 2, 3]));
    client.socket.send(JSON.stringify({ type: "tempo", bpm: 90 }));
    await waitFor(() => controller.commands().length === 2, "the client's commands");
    expect(controller.commands()).toEqual([
      { type: "slot", scene: 2, slot: 0 },
      { type: "tempo", bpm: 90 },
    ]);

    // The interface shows the slot: the client hears it
    hub.message("c1", { type: "remote-status", scene: 2, slot: 0, blank: false });
    await waitFor(() => client.received.length === 5, "the new status");
    expect(client.received[4]).toEqual({
      type: "status",
      ready: true,
      scene: 2,
      slot: 0,
      blank: false,
    });

    client.socket.close();
    await waitFor(() => hub.remoteCount() === 0, "the client to be forgotten");
  });

  test("any path upgrades, and each client hears the same", async () => {
    const { remote, hub, port } = await start();
    await remote.configure({ port });
    const first = await connectClient(port, "/");
    const second = await connectClient(port, "/remote/control?name=oscseq");
    await waitFor(() => first.received.length === 3 && second.received.length === 3, "greetings");
    expect(second.received).toEqual([HELLO, READY, EMPTY_BANK]);

    hub.disconnect("c1");
    // The bank was empty and stays empty: only the status is news
    await waitFor(() => first.received.length === 4 && second.received.length === 4, "the news");
    await Bun.sleep(20);
    expect(first.received.slice(3)).toEqual([NOT_READY]);
    expect(second.received.slice(3)).toEqual([NOT_READY]);
  });

  test("a plain GET says what is listening", async () => {
    const { remote, port } = await start();
    await remote.configure({ port });
    const response = await fetch(`http://127.0.0.1:${port}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual(IDENTITY);
    expect((await fetch(`http://127.0.0.1:${port}/api/capabilities`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/`, { method: "POST" })).status).toBe(405);
  });

  test("a client that sends more than a command's worth is disconnected", async () => {
    const { remote, hub, controller, port } = await start();
    await remote.configure({ port });
    const client = await connectClient(port);
    await waitFor(() => client.received.length === 3, "the greeting");
    client.socket.send(`{"type":"blank","padding":"${"x".repeat(MAX_REMOTE_FRAME * 4)}"}`);
    await waitFor(() => client.closed.code !== null, "the client to be closed");
    await waitFor(() => hub.remoteCount() === 0, "the client to be forgotten");
    expect(controller.commands()).toEqual([]);

    // The port still takes the next one
    const next = await connectClient(port);
    next.socket.send('{"type":"blank"}');
    await waitFor(() => controller.commands().length === 1, "the next client's command");
  });

  test("a taken TCP port leaves OSC working, and the reason in the status", async () => {
    const { remote, controller, port, sendOsc, logs } = await start();
    const squatter = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("") });
    cleanups.push(() => squatter.stop(true));
    expect(await remote.configure({ port })).toBe(true);
    const status = remote.status();
    expect(status).toMatchObject({ port, host: "127.0.0.1", websocket: false, osc: true });
    expect(status?.errors).toHaveLength(1);
    expect(status?.errors[0]).toStartWith(`The WebSocket can't listen on TCP port ${port}: `);
    expect(logs[0]).toBe(`[remote] ${status?.errors[0]}`);

    sendOsc(encodeOsc("/hydractrl/run"));
    await waitFor(() => controller.commands().length === 1, "the run command");

    // The port comes free: asking again takes it, and OSC was never away
    squatter.stop(true);
    await remote.configure({ port });
    expect(remote.status()).toEqual({
      port,
      host: "127.0.0.1",
      websocket: true,
      osc: true,
      errors: [],
    });
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).json()).toEqual(IDENTITY);
  });

  test("a taken UDP port leaves the WebSocket working, and the reason in the status", async () => {
    const { remote, controller, port } = await start();
    const squatter = await Bun.udpSocket({ port, hostname: "127.0.0.1" });
    cleanups.push(() => squatter.close());
    await remote.configure({ port });
    const status = remote.status();
    expect(status).toMatchObject({ port, host: "127.0.0.1", websocket: true, osc: false });
    expect(status?.errors).toHaveLength(1);
    expect(status?.errors[0]).toStartWith(`OSC can't listen on UDP port ${port}: `);

    const client = await connectClient(port);
    client.socket.send('{"type":"tap"}');
    await waitFor(() => controller.commands().length === 1, "the tap command");
  });

  test("moves to another port, and off, while it runs", async () => {
    const { remote, hub, controller, port, sendOsc } = await start();
    await remote.configure({ port });
    const client = await connectClient(port);
    await waitFor(() => hub.remoteCount() === 1, "the client");

    const other = await freePort();
    expect(remote.control(JSON.stringify({ type: "remote", port: other, host: "0.0.0.0" }))).toBe(
      true,
    );
    await remote.configure({ port: other, host: "0.0.0.0" });
    expect(remote.status()).toEqual({
      port: other,
      host: "0.0.0.0",
      websocket: true,
      osc: true,
      errors: [],
    });
    // The old port's client was let go, and the old port takes nothing more
    await waitFor(() => client.closed.code !== null, "the old client to be closed");
    expect(hub.remoteCount()).toBe(0);
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();

    sendOsc(encodeOsc("/hydractrl/slot/1/5", [1]), other);
    await waitFor(() => controller.commands().length === 1, "a command on the new port");
    expect(await (await fetch(`http://127.0.0.1:${other}/`)).json()).toEqual(IDENTITY);

    // The same port on the other host: the old listeners are gone before the new ones open
    await remote.configure({ port: other, host: "127.0.0.1" });
    expect(remote.status()).toEqual({
      port: other,
      host: "127.0.0.1",
      websocket: true,
      osc: true,
      errors: [],
    });

    await remote.configure({ port: 0 });
    expect(remote.status()).toBe(null);
    await expect(fetch(`http://127.0.0.1:${other}/`)).rejects.toThrow();
    sendOsc(encodeOsc("/hydractrl/blank"), other);
    await Bun.sleep(50);
    expect(controller.commands()).toHaveLength(1);
  });
});
