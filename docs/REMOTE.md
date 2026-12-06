# Remote control

Other programs can choose HYDRACTRL's slots and scenes, blank the output, move
the XY pad and set the tempo, without being able to send it code. There are
two ways in, with the same commands:

- **OSC over UDP**, for anything that sends OSC: TouchOSC, Max for Live,
  TidalCycles, QLab, Chataigne.
- **A WebSocket**, which also answers with HYDRACTRL's state: which slots hold
  a sketch, their thumbnails, the active slot and the tempo.
  [oscseq](https://github.com/dxviie/OSCTRL) connects this way to sequence
  slots next to Resolume's clips.

Both listen on one port, the remote-control port: TCP for the WebSocket, UDP
for OSC. It is separate from the port the interface and the outputs use, and
it only ever takes the commands on this page.

## Switching it on

Remote control is off until you switch it on:

- **Desktop app**: Settings (`Cmd/Ctrl+,`) › Remote control. *Let other
  programs control HYDRACTRL* opens the port, 3010 unless you choose another.
  *Allow other devices on this network* lets in oscseq's server on another
  computer or TouchOSC on a phone, and the window then shows the address to
  enter there; without it only programs on this computer can connect, which
  is all oscseq needs when its server runs here too. Changes apply at once,
  and the window says whether the port is listening.
- **A server you start yourself** (`bun dev`, the executable): start it with
  `HYDRACTRL_REMOTE_PORT=3010` (any port from 1024 to 65535). It listens on
  this computer only unless `HYDRACTRL_REMOTE_HOST=0.0.0.0` is set too.

There is no password. Whatever can reach the port can send these commands
and read what the WebSocket says, and on this computer that includes a web
page open in a browser. None of it is code, and the worst a stranger can do
is change what plays; still, leave remote control off when nothing uses it.

`/api/capabilities` on the interface's port says what is listening:

```json
{ "remote": { "port": 3010, "host": "127.0.0.1", "websocket": true, "osc": true, "errors": [] } }
```

`remote` is `null` while remote control is off. `websocket` or `osc` is
`false` when that half could not take the port, with the reason in `errors`.

A command needs an interface to carry it out: the slots live in the
interface's browser storage. With the desktop app that is its window. With
several interfaces open on one server, the one that connected first takes the
commands. Commands that arrive while there is none are dropped, not kept for
later.

## Commands

Scenes and slots count from 0 in the WebSocket's JSON and from 1 in OSC
addresses and arguments, as the interface shows them.

| What | WebSocket (JSON text frame) | OSC |
| --- | --- | --- |
| Show a slot: it loads into the editor and runs, as a MIDI pad does | `{ "type": "slot", "scene": 0, "slot": 4 }` | `/hydractrl/slot 1 5` |
| The same, in the active scene | `{ "type": "slot", "slot": 4 }` | `/hydractrl/slot 5` |
| Switch scene (lands on its first slot) | `{ "type": "scene", "scene": 1 }` | `/hydractrl/scene 2` |
| Blank the output until the next slot or run | `{ "type": "blank" }` | `/hydractrl/blank` |
| Run the editor's code again | `{ "type": "run" }` | `/hydractrl/run` |
| Move the XY pad (`nanoX`, `nanoY`, 0 to 1) | `{ "type": "xy", "x": 0.25, "y": 0.75 }` | `/hydractrl/xy 0.25 0.75` |
| One axis | `{ "type": "xy", "x": 0.25 }` | `/hydractrl/x 0.25`, `/hydractrl/y 0.75` |
| Set the BPM widget's tempo (it locks) | `{ "type": "tempo", "bpm": 128 }` | `/hydractrl/tempo/bpm 128` |
| Tap the tempo | `{ "type": "tap" }` | `/hydractrl/tempo/tap` |

A slot that holds no sketch becomes the active one and leaves the running
sketch as it is. A blanked output shows transparent black; the editor keeps
its code, and so does the code overlay where it is on, marked as edited
since nothing of it runs. XY values beyond 0 and 1 stop at 0 and 1. Anything
else that is malformed or out of range is ignored.

### OSC details

- Numbers may be sent as integers or floats (`i`, `f`, `d`, `h`); `1.0` is 1.
- Bundles are taken apart and their messages carried out at once; time tags
  are not waited for.
- A control that sends a fixed address works too: `/hydractrl/slot/1/5`,
  `/hydractrl/slot/5` (in the active scene), `/hydractrl/scene/2`. For these
  and for `/hydractrl/blank`, `/hydractrl/run` and `/hydractrl/tempo/tap`, a
  single argument of `0` is ignored, so a button that sends 1 when pressed
  and 0 when released acts once.
- HYDRACTRL only listens; it sends no OSC.

## What the WebSocket sends

Connect to `ws://<host>:<port>/`. A plain `GET /` on the same port answers
`{ "name": "hydractrl-remote", "version": "1.3.0", "protocol": 1 }`, for
finding out what is there.

Every message is a JSON text frame. On connecting a client gets `hello`,
`status`, `bank` and, once HYDRACTRL has one, `tempo`; after that each is sent
again when it changes. A client that sends a frame longer than 1024 bytes is
disconnected, and so is every client when remote control moves to another
port or is switched off.

```json
{ "type": "hello", "name": "hydractrl", "version": "1.3.0", "protocol": 1 }
```

```json
{ "type": "status", "ready": true, "scene": 0, "slot": 4, "blank": false }
```

`ready` says an interface is there to carry commands out. `scene` and `slot`
are the active ones, `null` while `ready` is `false`. `blank` is `true` from a
`blank` command until a sketch runs again.

```json
{ "type": "bank", "slots": [{ "scene": 0, "slot": 4, "thumbnail": "data:image/jpeg;base64,…" }] }
```

The slots that hold a sketch, by scene and then slot; empty while `ready` is
`false`. `thumbnail` is the slot's picture as a data URL (32 by 32 pixels), or
`null` when it has none.

```json
{ "type": "tempo", "bpm": 128, "locked": true, "anchor": 1765012345678.9 }
```

The BPM widget's tempo, Ableton Link's while Link is on. `anchor` is a moment
that fell on beat 1, in milliseconds since the epoch on HYDRACTRL's computer.
While `locked` is `false` sketches set their own `bpm` and this one is only
what the widget shows.

## Inside

For those working on HYDRACTRL itself:

- `src/server/remote/` holds the OSC decoder, the command checks shared by
  both ways in, and the listeners. The server reads `HYDRACTRL_REMOTE_PORT`
  and `HYDRACTRL_REMOTE_HOST` when it starts, and a control line on its stdin
  changes them while it runs:
  `{"type":"remote","port":3010,"host":"127.0.0.1"}` (`"port":0` for off).
- The desktop app sends both from its `remote` setting
  (`desktop/src/main/remote.js`) and reads `/api/capabilities` back to show
  what the port is doing.
- The output hub (`src/server/outputHub.ts`) has a third role next to
  `controller` and `output`: `remote`. A remote's commands go to one
  controller as `{ "type": "remote", "command": { … } }`. That controller says
  what it shows with `{ "type": "remote-status", scene, slot, blank }` and
  `{ "type": "remote-bank", slots }`, which the hub keeps and sends on to the
  remotes as `status` and `bank`, together with the tempo it already has.
- In the interface, the output sync plugin passes these on as events and the
  remote control plugin (`src/client/plugins/RemoteControlPlugin.js`) carries
  the commands out through the slots panel, the XY pad and the tempo plugin.
