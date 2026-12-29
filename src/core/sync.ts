import type { SyncMessage, SyncStatus } from './types';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'jarvis-holo-v1-';

export function generateRoomCode(len = 4): string {
  let out = '';
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(len);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < len; i++) {
      out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
    }
    return out;
  }
  for (let i = 0; i < len; i++) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export interface SyncCallbacks {
  onMessage: (msg: SyncMessage) => void;
  onStatus: (status: SyncStatus, detail?: string) => void;
}

/**
 * Dual-channel sync transport:
 * 1) Always wires BroadcastChannel so two tabs on the same device (#base + #sim/#view) sync with zero network.
 * 2) Lazily imports PeerJS only when pairing across two physical phones via WebRTC DataChannel.
 */
export class SyncTransport {
  private bc: BroadcastChannel | null = null;
  private peer: import('peerjs').default | null = null;
  private conns = new Set<import('peerjs').DataConnection>();
  private role: 'host' | 'client' = 'host';
  private roomCode = '';
  private status: SyncStatus = 'disconnected';
  private callbacks: SyncCallbacks;
  private senderId = Math.random().toString(36).slice(2, 10);
  private lastSendByType = new Map<string, number>();
  private pendingByType = new Map<string, { timer: ReturnType<typeof setTimeout>; msg: SyncMessage }>();

  constructor(callbacks: SyncCallbacks) {
    this.callbacks = callbacks;
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel('jarvis-holo-local');
      this.bc.onmessage = (ev) => {
        const packet = ev.data as { senderId?: string; room?: string; msg?: SyncMessage } | null;
        if (!packet || packet.senderId === this.senderId || !packet.msg) return;
        this.callbacks.onMessage(packet.msg);
      };
      this.setStatus('local-tab', 'Local tab sync active');
    }
  }

  getRole(): 'host' | 'client' {
    return this.role;
  }

  getRoomCode(): string {
    return this.roomCode;
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  private setStatus(status: SyncStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatus(status, detail);
  }

  async hostRoom(code?: string): Promise<string> {
    this.closePeer();
    this.role = 'host';
    this.roomCode = normalizeRoomCode(code || generateRoomCode(4));
    this.setStatus('connecting', `Opening room ${this.roomCode}`);

    try {
      const { default: Peer } = await import('peerjs');
      const peerId = `${PEER_PREFIX}${this.roomCode}`;
      const peer = new Peer(peerId, { debug: 0 });
      this.peer = peer;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Signaling timeout'));
        }, 7000);

        peer.once('open', () => {
          clearTimeout(timer);
          this.setStatus('connecting', `Waiting for viewer (${this.roomCode})`);
          resolve();
        });
        peer.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      peer.on('connection', (conn) => {
        this.attachConnection(conn);
      });
      peer.on('error', () => {
        if (this.conns.size === 0) {
          this.setStatus('error', 'Peer relay unavailable — local sync active');
        }
      });
      peer.on('disconnected', () => {
        if (this.conns.size === 0) {
          this.setStatus('disconnected', 'Peer disconnected');
        }
      });
    } catch {
      this.setStatus('local-tab', 'Offline / local-tab mode');
    }
    return this.roomCode;
  }

  async joinRoom(code: string): Promise<boolean> {
    const clean = normalizeRoomCode(code);
    if (!clean) return false;
    this.closePeer();
    this.role = 'client';
    this.roomCode = clean;
    this.setStatus('connecting', `Joining ${clean}...`);

    try {
      const { default: Peer } = await import('peerjs');
      const peer = new Peer({ debug: 0 });
      this.peer = peer;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Signaling timeout')), 7000);
        peer.once('open', () => {
          clearTimeout(timer);
          resolve();
        });
        peer.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const conn = peer.connect(`${PEER_PREFIX}${clean}`, { reliable: true });
      this.attachConnection(conn);
      return true;
    } catch {
      this.setStatus('error', `Could not join room ${clean}`);
      return false;
    }
  }

  private attachConnection(conn: import('peerjs').DataConnection): void {
    conn.on('open', () => {
      this.conns.add(conn);
      this.setStatus('connected', `Linked (${this.roomCode})`);
    });
    conn.on('data', (raw) => {
      const msg = raw as SyncMessage;
      if (msg && typeof msg === 'object' && 'type' in msg) {
        this.callbacks.onMessage(msg);
      }
    });
    conn.on('close', () => {
      this.conns.delete(conn);
      if (this.conns.size === 0) {
        this.setStatus(this.role === 'host' ? 'connecting' : 'disconnected', 'Peer left');
      }
    });
    conn.on('error', () => {
      this.conns.delete(conn);
    });
  }

  private emitNow(msg: SyncMessage): void {
    if (this.bc) {
      this.bc.postMessage({ senderId: this.senderId, room: this.roomCode, msg });
    }
    for (const conn of this.conns) {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {
          // Ignore transient send failures.
        }
      }
    }
  }

  send(msg: SyncMessage): void {
    const throttled =
      msg.type === 'SET_TABLE_SCALE' ||
      msg.type === 'SET_BASE_DIMENSIONS' ||
      msg.type === 'UPSERT_WIDGET';
    if (!throttled) {
      this.emitNow(msg);
      return;
    }

    // Key UPSERT_WIDGET per widget id so rapid edits to two widgets never overwrite each other.
    const throttleKey =
      msg.type === 'UPSERT_WIDGET' ? `${msg.type}:${msg.widget.id}` : msg.type;
    const now = performance.now();
    const minIntervalMs = 45;
    const last = this.lastSendByType.get(throttleKey) ?? 0;
    const elapsed = now - last;

    if (elapsed >= minIntervalMs) {
      const existing = this.pendingByType.get(throttleKey);
      if (existing) {
        clearTimeout(existing.timer);
        this.pendingByType.delete(throttleKey);
      }
      this.lastSendByType.set(throttleKey, now);
      this.emitNow(msg);
      return;
    }

    const existing = this.pendingByType.get(throttleKey);
    if (existing) {
      existing.msg = msg;
      return;
    }

    const timer = setTimeout(() => {
      const pending = this.pendingByType.get(throttleKey);
      this.pendingByType.delete(throttleKey);
      if (pending) {
        this.lastSendByType.set(throttleKey, performance.now());
        this.emitNow(pending.msg);
      }
    }, minIntervalMs - elapsed);
    this.pendingByType.set(throttleKey, { timer, msg });
  }

  private closePeer(): void {
    for (const conn of this.conns) {
      try {
        conn.close();
      } catch {
        // noop
      }
    }
    this.conns.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // noop
      }
      this.peer = null;
    }
  }

  dispose(): void {
    for (const p of this.pendingByType.values()) {
      clearTimeout(p.timer);
    }
    this.pendingByType.clear();
    this.closePeer();
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
  }
}
