/**
 * The server's Ableton Link session: while it is on, the tempo of every
 * hydra instance comes from Link (see src/server/outputHub.ts).
 *
 * Link is read on a timer, every `pollMs`. Each read puts Link's timeline on
 * the shared clock the BPM widget uses (milliseconds since the epoch, see
 * src/client/core/tempo.js): a tempo `{ bpm, anchor }` whose anchor is when
 * beat 1 of a bar fell, so the widget's four beats are Link's bar (quantum 4)
 * and arrays play on Link's beat. `onTempo` hears it whenever the bpm changes
 * or the anchor moves by more than `ANCHOR_TOLERANCE_MS` (another peer moved
 * the beat, or the two clocks drifted apart); `onStatus` hears whether Link
 * is on and how many peers it sees.
 *
 * The bpm goes out as Link has it, not rounded: Link sends the tempo as whole
 * microseconds per beat, so 133 bpm set elsewhere reads 132.99995 here, and
 * rounding it would slowly put this computer off everyone else's beat.
 *
 * A change from the BPM widget (`commit`) sets Link's tempo. Alone in the
 * session it also puts beat 1 where the widget has it, so taps set the phase
 * too; with peers the session's phase stays, as in every Link app.
 */
import { LINK_QUANTUM, type LinkPeer } from "./abletonLink";

export interface LinkTempo {
  bpm: number;
  /** When beat 1 of a bar fell, in milliseconds since the epoch. */
  anchor: number;
}

export interface LinkStatus {
  /** The library loaded: Link can be turned on. */
  available: boolean;
  enabled: boolean;
  peers: number;
}

/** A tempo from the interface: its bpm, and beat 1 while it is locked. */
export interface LinkTempoRequest {
  bpm: number;
  anchor: number;
  locked: boolean;
}

/** How often Link is read while it is on. */
export const LINK_POLL_MS = 20;
/** How far the anchor may move before the new one goes out (ms). */
export const ANCHOR_TOLERANCE_MS = 1;
/** Link's own tempo range. */
export const LINK_MIN_BPM = 20;
export const LINK_MAX_BPM = 999;
export const LINK_DEFAULT_BPM = 120;

type Timer = ReturnType<typeof setInterval>;

export interface LinkSessionOptions {
  /** Makes the Link peer; throws when Link can't be loaded. Null: Link is unavailable. */
  open: ((bpm: number) => LinkPeer) | null;
  /** The shared clock: milliseconds since the epoch. */
  now?: () => number;
  onTempo?: (tempo: LinkTempo) => void;
  onStatus?: (status: LinkStatus) => void;
  log?: (message: string) => void;
  pollMs?: number;
  timers?: { set: (callback: () => void, ms: number) => Timer; clear: (timer: Timer) => void };
}

export function clampLinkBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return LINK_DEFAULT_BPM;
  return Math.min(LINK_MAX_BPM, Math.max(LINK_MIN_BPM, bpm));
}

export function epochClock(): number {
  return performance.timeOrigin + performance.now();
}

export function createLinkSession({
  open,
  now = epochClock,
  onTempo = () => {},
  onStatus = () => {},
  log = () => {},
  pollMs = LINK_POLL_MS,
  timers = { set: (callback, ms) => setInterval(callback, ms), clear: (t) => clearInterval(t) },
}: LinkSessionOptions) {
  let peer: LinkPeer | null = null;
  if (open) {
    try {
      peer = open(LINK_DEFAULT_BPM);
    } catch (error) {
      log(`[link] Ableton Link isn't available: ${String(error)}`);
    }
  }
  let enabled = false;
  let peers = 0;
  let last: LinkTempo | null = null;
  let timer: Timer | null = null;

  function status(): LinkStatus {
    return { available: peer !== null, enabled, peers };
  }

  /**
   * The shared clock minus Link's, in ms: from the tightest of a few
   * readings of Link's clock between two of the shared clock's.
   */
  function clockOffset(link: LinkPeer) {
    let best = Number.POSITIVE_INFINITY;
    let offset = 0;
    for (let i = 0; i < 3; i++) {
      const before = now();
      const micros = link.clockMicros();
      const after = now();
      if (after - before < best) {
        best = after - before;
        offset = (before + after) / 2 - micros / 1000;
      }
    }
    return offset;
  }

  function poll() {
    if (!peer || !enabled) return;
    const offset = clockOffset(peer);
    const { bpm, beat, timeAtBeat } = peer.capture((now() - offset) * 1000);
    // Beat 1 of the bar Link's beat 0 starts, or of the current bar while
    // this peer's beats are still below 0 (it just joined a session)
    const anchorBeat = beat >= 0 ? 0 : LINK_QUANTUM * Math.floor(beat / LINK_QUANTUM);
    const anchor = offset + timeAtBeat(anchorBeat) / 1000;
    if (!last || bpm !== last.bpm || Math.abs(anchor - last.anchor) > ANCHOR_TOLERANCE_MS) {
      last = { bpm, anchor };
      onTempo({ ...last });
    }
    const count = peer.peers();
    if (count !== peers) {
      peers = count;
      log(`[link] ${peers} ${peers === 1 ? "peer" : "peers"}`);
      onStatus(status());
    }
  }

  /** Set Link's tempo (and alone, its beat) from the interface's. */
  function apply(link: LinkPeer, tempo: LinkTempoRequest | null, alone: boolean) {
    const time = now();
    const offset = clockOffset(link);
    const bpm = clampLinkBpm(tempo?.bpm ?? LINK_DEFAULT_BPM);
    const anchor = tempo?.locked ? tempo.anchor : time;
    link.commit({
      bpm,
      micros: (time - offset) * 1000,
      ...(alone ? { beat: 0, beatMicros: (anchor - offset) * 1000 } : {}),
    });
  }

  return {
    status,
    isEnabled: () => enabled,
    /** Link's tempo as last read, while it is on. */
    tempo: () => (enabled && last ? { ...last } : null),
    /**
     * Join or leave the network's Link session. Joining starts from `tempo`
     * (the interface's), which other peers then override.
     */
    setEnabled(next: boolean, tempo: LinkTempoRequest | null = null) {
      if (!peer || next === enabled) return;
      if (next) {
        apply(peer, tempo, true);
        peer.enable(true);
        enabled = true;
        last = null;
        peers = 0;
        timer = timers.set(poll, pollMs);
        log("[link] on");
        onStatus(status());
        poll();
      } else {
        peer.enable(false);
        enabled = false;
        last = null;
        peers = 0;
        if (timer !== null) timers.clear(timer);
        timer = null;
        log("[link] off");
        onStatus(status());
      }
    },
    /** A change from the BPM widget. False while Link is off. */
    commit(tempo: LinkTempoRequest) {
      if (!peer || !enabled) return false;
      apply(peer, tempo, peer.peers() === 0);
      poll();
      return true;
    },
    poll,
    dispose() {
      if (timer !== null) timers.clear(timer);
      timer = null;
      enabled = false;
      peer?.destroy();
      peer = null;
    },
  };
}

export type LinkSession = ReturnType<typeof createLinkSession>;
