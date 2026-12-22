import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionDiagnostics, ConnectionStatus, P2PMessage, SharedRoomState } from '@/types/room';

interface MockPeerHandlerMap {
  [event: string]: Array<(...args: unknown[]) => void>;
}

class MockEventEmitter {
  private handlers: MockPeerHandlerMap = {};
  on(event: string, fn: (...args: unknown[]) => void) {
    if (!this.handlers[event]) this.handlers[event] = [];
    this.handlers[event].push(fn);
  }
  off(event: string, fn: (...args: unknown[]) => void) {
    if (!this.handlers[event]) return;
    this.handlers[event] = this.handlers[event].filter((h) => h !== fn);
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.handlers[event] ?? []) {
      fn(...args);
    }
  }
}

let lastMockPeer: MockPeer | null = null;
let lastMockConn: MockDataConnection | null = null;

class MockDataConnection extends MockEventEmitter {
  peer: string;
  metadata: unknown;
  open = false;
  sent: P2PMessage[] = [];
  closed = false;
  peerConnection = {
    iceConnectionState: 'new' as RTCIceConnectionState,
    listeners: new Map<string, Set<() => void>>(),
    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)?.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    },
    setIceState(state: RTCIceConnectionState) {
      this.iceConnectionState = state;
      for (const fn of this.listeners.get('iceconnectionstatechange') ?? []) {
        fn();
      }
    },
  };
  constructor(peer: string, options?: { metadata?: unknown }) {
    super();
    this.peer = peer;
    this.metadata = options?.metadata;
    lastMockConn = this;
  }
  send(msg: P2PMessage) {
    this.sent.push(msg);
  }
  close() {
    this.closed = true;
    this.open = false;
    this.emit('close');
  }
}

class MockPeer extends MockEventEmitter {
  id: string;
  options: unknown;
  open = false;
  disconnected = false;
  destroyed = false;
  reconnectCalls = 0;

  constructor(id: string, options: unknown) {
    super();
    this.id = id;
    this.options = options;
    lastMockPeer = this;
  }
  connect(targetId: string, options?: { metadata?: unknown }) {
    return new MockDataConnection(targetId, options);
  }
  reconnect() {
    this.reconnectCalls += 1;
    this.disconnected = false;
  }
  destroy() {
    this.destroyed = true;
    this.open = false;
  }
}

vi.mock('peerjs', () => ({
  default: MockPeer,
}));

const SAMPLE_STATE: SharedRoomState = {
  roomCode: 'DUO-4821',
  hostId: 'host-1',
  participants: [
    { id: 'host-1', nickname: 'Lucas', isHost: true, connectedAt: 1 },
  ],
  activeDocument: null,
  playlist: [],
  activeEditionIndex: 0,
  readingMode: 'page',
  currentPage: 1,
  totalPages: 0,
  votes: { 'host-1': null },
  turnEpoch: 0,
  lastTurnDirection: null,
};

describe('p2p ICE configuration and PeerJsRoomTransport handshake', () => {
  beforeEach(() => {
    lastMockPeer = null;
    lastMockConn = null;
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('includes Google STUN and Cloudflare STUN servers', async () => {
    const { DEFAULT_ICE_SERVERS } = await import('@/services/p2p');
    const urls = DEFAULT_ICE_SERVERS.flatMap((entry) =>
      Array.isArray(entry.urls) ? entry.urls : [entry.urls],
    );
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('stun:stun1.l.google.com:19302');
    expect(urls).toContain('stun:stun.cloudflare.com:3478');
  });

  it('normalizes Metered domain and handles dynamic TURN credentials, missing domain, and 5s timeout fallback', async () => {
    const {
      normalizeMeteredDomain,
      parseTurnServersJson,
      hasTurnServer,
      getIceServers,
    } = await import('@/services/p2p');

    expect(normalizeMeteredDomain('https://duohq.metered.live/')).toBe(
      'duohq.metered.live',
    );
    expect(normalizeMeteredDomain('http://duohq.metered.live/extra/path')).toBe(
      'duohq.metered.live',
    );
    expect(normalizeMeteredDomain('  duohq  ')).toBe('duohq.metered.live');
    expect(normalizeMeteredDomain('   ')).toBe('');

    expect(parseTurnServersJson('invalid-json')).toEqual([]);
    const staticServers = parseTurnServersJson(
      JSON.stringify([
        { urls: 'turn:relay.example.com:3478', username: 'u', credential: 'p' },
      ]),
    );
    expect(hasTurnServer(staticServers)).toBe(true);

    const staticResolved = await getIceServers({
      turnServersJson: JSON.stringify(staticServers),
      meteredApiKey: '',
      meteredDomain: '',
    });
    expect(staticResolved.usesTurn).toBe(true);
    expect(staticResolved.meteredTurnStatus).toBe('not-configured');
    expect(staticResolved.iceServers.length).toBeGreaterThanOrEqual(4);

    // Missing domain must skip fetch and fall back to STUN
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const missingDomainResolved = await getIceServers({
      turnServersJson: '',
      meteredApiKey: 'only-key',
      meteredDomain: '',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(missingDomainResolved.usesTurn).toBe(false);
    expect(missingDomainResolved.meteredTurnStatus).toBe('not-configured');
    expect(missingDomainResolved.iceServers).toHaveLength(3);

    // Valid domain + key cleans URL and returns loaded status
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { urls: 'turns:global.relay.metered.ca:443', username: 'm', credential: 'k' },
        ]),
        { status: 200 },
      ),
    );
    const meteredResolved = await getIceServers({
      turnServersJson: '',
      meteredApiKey: 'my-key',
      meteredDomain: 'https://duohq.metered.live/',
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://duohq.metered.live/api/v1/turn/credentials?apiKey=my-key',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(meteredResolved.usesTurn).toBe(true);
    expect(meteredResolved.meteredTurnStatus).toBe('loaded');
    expect(meteredResolved.meteredError).toBeNull();

    // Network failure falls back cleanly to STUN with error reason
    fetchSpy.mockRejectedValueOnce(new Error('offline'));
    const fallbackResolved = await getIceServers({
      turnServersJson: '',
      meteredApiKey: 'test-key',
      meteredDomain: 'my-app',
    });
    expect(fallbackResolved.usesTurn).toBe(false);
    expect(fallbackResolved.meteredTurnStatus).toBe('fallback');
    expect(fallbackResolved.meteredError).toMatch(/offline/i);
    expect(fallbackResolved.iceServers).toHaveLength(3);

    // 5s fetch timeout aborts and falls back to STUN
    fetchSpy.mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const timeoutPromise = getIceServers({
      turnServersJson: '',
      meteredApiKey: 'slow-key',
      meteredDomain: 'duohq.metered.live',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    const timedOutResolved = await timeoutPromise;
    expect(timedOutResolved.usesTurn).toBe(false);
    expect(timedOutResolved.meteredTurnStatus).toBe('fallback');
    expect(timedOutResolved.meteredError).toMatch(/timeout \(5s\)/i);
  });

  it('guest sends JOIN_REQUEST on open, waits for ROOM_STATE before connected, uses iceTransportPolicy all, and normalizes roomCode', async () => {
    const { PeerJsRoomTransport } = await import('@/services/p2p');
    const statuses: ConnectionStatus[] = [];
    let latestDiag: ConnectionDiagnostics | null = null;
    const phases: string[] = [];
    const syncedStates: SharedRoomState[] = [];

    const transport = new PeerJsRoomTransport({
      roomCode: '  duo-4821  ',
      role: 'guest',
      nickname: 'Ana',
      localPeerId: 'guest-ana',
      callbacks: {
        onStatusChange: (s) => statuses.push(s),
        onDiagnosticsChange: (d) => {
          latestDiag = d;
          if (phases[phases.length - 1] !== d.phaseLabel) {
            phases.push(d.phaseLabel);
          }
        },
        onStateSync: (state) => syncedStates.push(state),
      },
    });

    transport.start();
    await vi.runAllTicks();
    expect(lastMockPeer).not.toBeNull();
    expect(
      (lastMockPeer!.options as { config?: RTCConfiguration }).config
        ?.iceTransportPolicy,
    ).toBe('all');

    // Open signaling
    lastMockPeer!.open = true;
    lastMockPeer!.emit('open', 'guest-ana');
    expect(phases).toContain('Obtendo servidores de conexão...');
    expect(phases).toContain('Conectando ao servidor...');
    expect(phases).toContain('Conectando ao Host (DUO-4821)...');
    expect(phases.indexOf('Obtendo servidores de conexão...')).toBeLessThan(
      phases.indexOf('Conectando ao servidor...'),
    );
    expect(phases.indexOf('Conectando ao servidor...')).toBeLessThan(
      phases.indexOf('Conectando ao Host (DUO-4821)...'),
    );
    expect(lastMockConn).not.toBeNull();
    expect(lastMockConn!.peer).toBe('sala-de-leitura-v1-duo-4821');

    // Open DataChannel — must NOT mark connected yet!
    lastMockConn!.open = true;
    lastMockConn!.emit('open');
    expect(statuses).not.toContain('connected');
    expect(lastMockConn!.sent).toContainEqual({
      type: 'JOIN_REQUEST',
      peerId: 'guest-ana',
      nickname: 'Ana',
    });

    // Receiving ROOM_STATE completes the handshake
    lastMockConn!.emit('data', { type: 'ROOM_STATE', state: SAMPLE_STATE });
    expect(statuses[statuses.length - 1]).toBe('connected');
    expect(syncedStates).toHaveLength(1);
    expect(latestDiag!.phaseLabel).toBe('Conectado ao Host');

    transport.destroy();
  });

  it('guest enters error immediately when ICE state fails', async () => {
    const { PeerJsRoomTransport } = await import('@/services/p2p');
    const errors: string[] = [];
    const statuses: ConnectionStatus[] = [];

    const transport = new PeerJsRoomTransport({
      roomCode: 'DUO-7777',
      role: 'guest',
      nickname: 'Ana',
      localPeerId: 'guest-2',
      callbacks: {
        onStatusChange: (s, msg) => {
          statuses.push(s);
          if (msg) errors.push(msg);
        },
      },
    });

    transport.start();
    await vi.runAllTicks();
    lastMockPeer!.open = true;
    lastMockPeer!.emit('open', 'guest-2');

    lastMockConn!.peerConnection.setIceState('failed');
    expect(statuses[statuses.length - 1]).toBe('error');
    expect(errors[errors.length - 1]).toMatch(/ICE failed/i);
    expect(lastMockConn!.closed).toBe(true);

    transport.destroy();
  });

  it('guest times out after 12s when Host does not respond with ROOM_STATE', async () => {
    const { PeerJsRoomTransport, CONNECTION_TIMEOUT_MS } = await import('@/services/p2p');
    const statuses: ConnectionStatus[] = [];
    const errors: string[] = [];

    const transport = new PeerJsRoomTransport({
      roomCode: 'DUO-9999',
      role: 'guest',
      nickname: 'Ana',
      localPeerId: 'guest-3',
      callbacks: {
        onStatusChange: (s, msg) => {
          statuses.push(s);
          if (msg) errors.push(msg);
        },
      },
    });

    transport.start();
    await vi.runAllTicks();
    lastMockPeer!.open = true;
    lastMockPeer!.emit('open', 'guest-3');

    await vi.advanceTimersByTimeAsync(CONNECTION_TIMEOUT_MS);
    expect(statuses[statuses.length - 1]).toBe('error');
    expect(errors[errors.length - 1]).toMatch(/timeout|ICE/i);

    transport.destroy();
  });

  it('guest still times out after 12s when peer-unavailable retries every 3s', async () => {
    const { PeerJsRoomTransport, CONNECTION_TIMEOUT_MS } = await import('@/services/p2p');
    const statuses: ConnectionStatus[] = [];
    const errors: string[] = [];

    const transport = new PeerJsRoomTransport({
      roomCode: 'DUO-9999',
      role: 'guest',
      nickname: 'Ana',
      localPeerId: 'guest-4',
      callbacks: {
        onStatusChange: (s, msg) => {
          statuses.push(s);
          if (msg) errors.push(msg);
        },
      },
    });

    transport.start();
    await vi.runAllTicks();
    lastMockPeer!.open = true;
    lastMockPeer!.emit('open', 'guest-4');

    // Simulate peer-unavailable arriving after every 3s retry
    for (let elapsed = 0; elapsed < CONNECTION_TIMEOUT_MS; elapsed += 3000) {
      lastMockPeer!.emit('error', {
        type: 'peer-unavailable',
        message: 'Could not connect to peer sala-de-leitura-v1-duo-9999',
      });
      await vi.advanceTimersByTimeAsync(3000);
    }

    expect(statuses[statuses.length - 1]).toBe('error');
    expect(errors[errors.length - 1]).toMatch(/peer-unavailable/i);

    // Late peer-unavailable after halt must not reset state back to connecting
    lastMockPeer!.emit('error', {
      type: 'peer-unavailable',
      message: 'late error',
    });
    expect(statuses[statuses.length - 1]).toBe('error');

    transport.destroy();
  });

  it('host reconnects signaling immediately on disconnect and handles JOIN_REQUEST', async () => {
    const { PeerJsRoomTransport } = await import('@/services/p2p');
    const joins: Array<{ peerId: string; nickname: string }> = [];

    const transport = new PeerJsRoomTransport({
      roomCode: 'DUO-5555',
      role: 'host',
      nickname: 'Lucas',
      localPeerId: 'host-1',
      callbacks: {
        onStatusChange: () => {},
        onPeerJoin: (peerId, nickname) => joins.push({ peerId, nickname }),
      },
    });

    transport.start();
    await vi.runAllTicks();
    lastMockPeer!.open = true;
    lastMockPeer!.emit('open', 'sala-de-leitura-v1-duo-5555');

    // Simulate returning from WhatsApp / signaling drop
    lastMockPeer!.disconnected = true;
    lastMockPeer!.emit('disconnected');
    expect(lastMockPeer!.reconnectCalls).toBe(1);

    // Simulate incoming guest JOIN_REQUEST
    const guestConn = new MockDataConnection('guest-xyz', {
      metadata: { peerId: 'guest-xyz', nickname: 'Bia' },
    });
    lastMockPeer!.emit('connection', guestConn);
    guestConn.open = true;
    guestConn.emit('open');
    guestConn.emit('data', {
      type: 'JOIN_REQUEST',
      peerId: 'guest-xyz',
      nickname: 'Bia',
    });

    expect(joins).toEqual([{ peerId: 'guest-xyz', nickname: 'Bia' }]);
    transport.sendStateToPeer('guest-xyz', SAMPLE_STATE);
    expect(guestConn.sent).toContainEqual({
      type: 'ROOM_STATE',
      state: SAMPLE_STATE,
    });

    transport.destroy();
  });
});
