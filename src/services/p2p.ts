import Peer, { type DataConnection } from 'peerjs';
import type {
  ActiveDocumentMeta,
  ChatMessage,
  ConnectionDiagnostics,
  ConnectionStatus,
  DriveDocumentPayload,
  IceState,
  MeteredTurnStatus,
  P2PMessage,
  ParticipantDocumentStatus,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  TransferProgress,
  VoteDirection,
} from '@/types/room';
import { normalizeRoomCode, roomCodeToHostPeerId } from '@/utils/roomCode';

export const CHUNK_SIZE = 64 * 1024; // 64 KB
export const CONNECTION_TIMEOUT_MS = 12_000;
const JOIN_RETRY_DELAY_MS = 2_500;
const ICE_DISCONNECTED_GRACE_MS = 4_000;
const IMMEDIATE_RECONNECT_COOLDOWN_MS = 1_500;
const METERED_CACHE_TTL_MS = 10 * 60 * 1000;
const METERED_FETCH_TIMEOUT_MS = 5_000;

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const HIGH_WATER_MARK = 512 * 1024; // 512 KB backpressure limit
const HEARTBEAT_INTERVAL_MS = 5000;
const HEARTBEAT_TIMEOUT_MS = 15000;
const MAX_HOST_ID_RETRIES = 4;
const MAX_CHAT_LENGTH = 500;

let cachedMeteredServers: {
  cacheKey: string;
  servers: RTCIceServer[];
  expiresAt: number;
} | null = null;

function isValidIceServerEntry(value: unknown): value is RTCIceServer {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<RTCIceServer>;
  if (typeof entry.urls === 'string' && entry.urls.trim().length > 0) {
    return true;
  }
  if (
    Array.isArray(entry.urls) &&
    entry.urls.length > 0 &&
    entry.urls.every((u) => typeof u === 'string' && u.trim().length > 0)
  ) {
    return true;
  }
  return false;
}

export function parseTurnServersJson(raw?: string): RTCIceServer[] {
  const trimmed = raw?.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidIceServerEntry);
  } catch {
    return [];
  }
}

export function hasTurnServer(servers: RTCIceServer[]): boolean {
  return servers.some((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((url) => /^turns?:/i.test(url.trim()));
  });
}

export function normalizeMeteredDomain(rawDomain?: string): string {
  const cleaned = (rawDomain ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  return cleaned.includes('.') ? cleaned : `${cleaned}.metered.live`;
}

function buildMeteredCredentialsUrl(apiKeyOrUrl: string, domain?: string): string | null {
  const trimmed = apiKeyOrUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const normalizedHost = normalizeMeteredDomain(domain);
  if (!normalizedHost) return null;
  return `https://${normalizedHost}/api/v1/turn/credentials?apiKey=${encodeURIComponent(trimmed)}`;
}

async function fetchMeteredTurnResult(
  apiKey: string,
  domain?: string,
  signal?: AbortSignal,
): Promise<{ servers: RTCIceServer[]; ok: boolean; error: string | null }> {
  const url = buildMeteredCredentialsUrl(apiKey, domain);
  if (!url) {
    return { servers: [], ok: false, error: 'Metered domain/API key ausente' };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, METERED_FETCH_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        servers: [],
        ok: false,
        error: `Metered TURN HTTP ${response.status}`,
      };
    }
    const payload = await response.json();
    if (!Array.isArray(payload)) {
      return {
        servers: [],
        ok: false,
        error: 'Metered TURN resposta inválida',
      };
    }
    const valid = payload.filter(isValidIceServerEntry);
    if (valid.length === 0) {
      return {
        servers: [],
        ok: false,
        error: 'Metered TURN sem servidores válidos',
      };
    }
    return { servers: valid, ok: true, error: null };
  } catch (err) {
    if (timedOut) {
      return {
        servers: [],
        ok: false,
        error: 'Metered TURN timeout (5s)',
      };
    }
    const msg = err instanceof Error ? err.message : 'erro de rede';
    return {
      servers: [],
      ok: false,
      error: `Metered TURN falhou (${msg})`,
    };
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchMeteredTurnServers(
  apiKey: string,
  domain?: string,
  signal?: AbortSignal,
): Promise<RTCIceServer[]> {
  const result = await fetchMeteredTurnResult(apiKey, domain, signal);
  return result.servers;
}

export interface ResolveIceServersOverrides {
  turnServersJson?: string;
  meteredApiKey?: string;
  meteredDomain?: string;
}

export interface IceServersResult {
  iceServers: RTCIceServer[];
  usesTurn: boolean;
  meteredTurnStatus: MeteredTurnStatus;
  meteredError: string | null;
}

export async function getIceServers(
  overrides?: ResolveIceServersOverrides,
): Promise<IceServersResult> {
  const turnJson =
    overrides?.turnServersJson !== undefined
      ? overrides.turnServersJson
      : (import.meta.env?.VITE_TURN_SERVERS_JSON ?? '');
  const meteredKey =
    overrides?.meteredApiKey !== undefined
      ? overrides.meteredApiKey
      : (import.meta.env?.VITE_METERED_API_KEY ?? '');
  const meteredDomain =
    overrides?.meteredDomain !== undefined
      ? overrides.meteredDomain
      : (import.meta.env?.VITE_METERED_DOMAIN ?? '');

  const merged: RTCIceServer[] = [...DEFAULT_ICE_SERVERS];
  const staticTurn = parseTurnServersJson(turnJson);
  merged.push(...staticTurn);

  const trimmedMeteredKey = meteredKey.trim();
  const isFullUrl = /^https?:\/\//i.test(trimmedMeteredKey);
  const normalizedDomain = normalizeMeteredDomain(meteredDomain);
  let meteredTurnStatus: MeteredTurnStatus = 'not-configured';
  let meteredError: string | null = null;

  if (trimmedMeteredKey && (isFullUrl || normalizedDomain)) {
    const cacheKey = `${normalizedDomain}|${trimmedMeteredKey}`;
    const useCache = overrides === undefined;
    if (
      useCache &&
      cachedMeteredServers &&
      cachedMeteredServers.cacheKey === cacheKey &&
      cachedMeteredServers.expiresAt > Date.now()
    ) {
      merged.push(...cachedMeteredServers.servers);
      meteredTurnStatus = hasTurnServer(cachedMeteredServers.servers)
        ? 'loaded'
        : 'fallback';
      if (meteredTurnStatus === 'fallback') {
        meteredError = 'Metered TURN sem endpoints turn:';
      }
    } else {
      const result = await fetchMeteredTurnResult(
        trimmedMeteredKey,
        normalizedDomain,
      );
      if (result.ok && result.servers.length > 0) {
        if (hasTurnServer(result.servers)) {
          if (useCache) {
            cachedMeteredServers = {
              cacheKey,
              servers: result.servers,
              expiresAt: Date.now() + METERED_CACHE_TTL_MS,
            };
          }
          merged.push(...result.servers);
          meteredTurnStatus = 'loaded';
        } else {
          merged.push(...result.servers);
          meteredTurnStatus = 'fallback';
          meteredError = 'Metered retornou apenas STUN';
        }
      } else {
        meteredTurnStatus = 'fallback';
        meteredError = result.error ?? 'Metered TURN indisponível';
      }
    }
  }

  return {
    iceServers: merged,
    usesTurn: hasTurnServer(merged),
    meteredTurnStatus,
    meteredError,
  };
}

export const resolveIceServers = getIceServers;

export interface TransportCallbacks {
  onStatusChange: (status: ConnectionStatus, errorMessage?: string) => void;
  onDiagnosticsChange?: (diagnostics: ConnectionDiagnostics) => void;
  onHostUnavailable?: () => void;
  onHostIdInUse?: () => void;
  onPeerJoin?: (peerId: string, nickname: string) => void;
  onPeerLeave?: (peerId: string) => void;
  onStateSync?: (state: SharedRoomState) => void;
  onRemoteVote?: (peerId: string, direction: VoteDirection) => void;
  onRemoteClearVote?: (peerId: string) => void;
  onRemoteModeChange?: (peerId: string, mode: ReadingMode) => void;
  onRemoteJumpToPage?: (peerId: string, page: number) => void;
  onRequestFile?: (peerId: string, docId: string) => void;
  onFileReceived?: (doc: ActiveDocumentMeta, buffer: ArrayBuffer) => void;
  onDriveDocument?: (payload: DriveDocumentPayload) => void;
  onRemoteDocumentStatus?: (
    peerId: string,
    docId: string,
    status: ParticipantDocumentStatus,
  ) => void;
  onRemoteChatSend?: (peerId: string, nickname: string, text: string) => void;
  onChatMessage?: (message: ChatMessage) => void;
  onTransferProgress?: (progress: TransferProgress | null) => void;
}

export interface RoomTransport {
  readonly localPeerId: string;
  start: () => void;
  destroy: () => void;
  reconnect: () => void;
  forceReconnect: () => void;
  broadcastState: (state: SharedRoomState) => void;
  sendStateToPeer: (peerId: string, state: SharedRoomState) => void;
  sendVote: (direction: VoteDirection) => void;
  sendClearVote: () => void;
  sendModeChange: (mode: ReadingMode) => void;
  sendJumpToPage: (page: number) => void;
  requestFile: (docId: string) => void;
  sendDriveDocument: (payload: DriveDocumentPayload, targetPeerId?: string) => void;
  sendDocumentStatus: (docId: string, status: ParticipantDocumentStatus) => void;
  sendChatText: (text: string) => void;
  broadcastChatMessage: (message: ChatMessage) => void;
  sendDocumentBuffer: (
    doc: ActiveDocumentMeta,
    buffer: ArrayBuffer,
    targetPeerId?: string,
  ) => Promise<void>;
}

interface IncomingFileAssembly {
  doc: ActiveDocumentMeta;
  totalChunks: number;
  chunkSize: number;
  chunks: Array<Uint8Array | null>;
  receivedChunks: number;
  receivedBytes: number;
}

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  return new Uint8Array(data);
}

function waitForDrain(conn: DataConnection): Promise<void> {
  const dc = conn.dataChannel as RTCDataChannel | undefined;
  if (!dc || dc.readyState !== 'open' || dc.bufferedAmount < HIGH_WATER_MARK) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(fallbackTimer);
      try {
        dc.removeEventListener('bufferedamountlow', finish);
      } catch {
        // ignore
      }
      resolve();
    };
    try {
      dc.bufferedAmountLowThreshold = HIGH_WATER_MARK / 2;
      dc.addEventListener('bufferedamountlow', finish, { once: true });
    } catch {
      // ignore if browser rejects setting threshold
    }
    const fallbackTimer = window.setTimeout(finish, 40);
  });
}

function assembleChunks(assembly: IncomingFileAssembly): ArrayBuffer {
  const totalBytes = assembly.chunks.reduce(
    (sum, chunk) => sum + (chunk ? chunk.byteLength : 0),
    0,
  );
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of assembly.chunks) {
    if (!chunk) continue;
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

export interface CreateTransportOptions {
  roomCode: string;
  role: RoomRole;
  nickname: string;
  localPeerId: string;
  callbacks: TransportCallbacks;
}

export class PeerJsRoomTransport implements RoomTransport {
  readonly localPeerId: string;

  private readonly roomCode: string;
  private readonly role: RoomRole;
  private readonly nickname: string;
  private readonly callbacks: TransportCallbacks;
  private readonly effectivePeerId: string;
  private peer: Peer | null = null;
  private hostConnection: DataConnection | null = null;
  private guestConnections = new Map<string, DataConnection>();
  private lastPongByPeer = new Map<string, number>();
  private incomingFiles = new Map<string, IncomingFileAssembly>();
  private attachedIceListeners = new WeakSet<DataConnection>();
  private iceCleanupFns = new Map<DataConnection, () => void>();
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private hostIdRetryTimer: number | null = null;
  private connectionTimeoutTimer: number | null = null;
  private joinRetryTimer: number | null = null;
  private iceDisconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private hostIdRetryCount = 0;
  private lastImmediateReconnectAt = 0;
  private startGeneration = 0;
  private hasReceivedRoomState = false;
  private sawPeerUnavailable = false;
  private guestHalted = false;
  private destroyed = false;
  private diagnostics: ConnectionDiagnostics;

  constructor(options: CreateTransportOptions) {
    this.roomCode = normalizeRoomCode(options.roomCode);
    this.role = options.role;
    this.nickname = options.nickname;
    this.localPeerId = options.localPeerId;
    this.effectivePeerId =
      this.role === 'host'
        ? roomCodeToHostPeerId(this.roomCode)
        : this.localPeerId;
    this.callbacks = options.callbacks;
    this.diagnostics = {
      localPeerId: this.effectivePeerId,
      signalingState: 'idle',
      iceState: 'idle',
      iceTransportMode: 'STUN',
      meteredTurnStatus: 'idle',
      phaseLabel: 'Preparando conexão...',
      lastError: null,
    };
  }

  private emitDiagnostics(patch: Partial<ConnectionDiagnostics>): void {
    this.diagnostics = {
      ...this.diagnostics,
      ...patch,
    };
    this.callbacks.onDiagnosticsChange?.(this.diagnostics);
  }

  private clearGuestTimers(): void {
    if (this.connectionTimeoutTimer !== null) {
      window.clearTimeout(this.connectionTimeoutTimer);
      this.connectionTimeoutTimer = null;
    }
    if (this.joinRetryTimer !== null) {
      window.clearTimeout(this.joinRetryTimer);
      this.joinRetryTimer = null;
    }
    if (this.iceDisconnectTimer !== null) {
      window.clearTimeout(this.iceDisconnectTimer);
      this.iceDisconnectTimer = null;
    }
  }

  private startGuestConnectionTimeout(reset = false): void {
    if (this.role !== 'guest' || this.destroyed) return;
    if (!reset && this.connectionTimeoutTimer !== null) {
      return;
    }
    if (this.connectionTimeoutTimer !== null) {
      window.clearTimeout(this.connectionTimeoutTimer);
    }
    this.connectionTimeoutTimer = window.setTimeout(() => {
      this.connectionTimeoutTimer = null;
      this.handleGuestConnectionTimeout();
    }, CONNECTION_TIMEOUT_MS);
  }

  private failGuestConnection(reason: string, lastError: string): void {
    if (this.destroyed || this.role !== 'guest') return;
    this.guestHalted = true;
    this.clearGuestTimers();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopHeartbeat();

    const stalledConn = this.hostConnection;
    this.hostConnection = null;
    if (stalledConn) {
      this.detachIceListeners(stalledConn);
      try {
        stalledConn.close();
      } catch {
        // ignore
      }
    }

    this.emitDiagnostics({
      phaseLabel: 'Conexão não estabelecida',
      lastError,
    });
    this.callbacks.onStatusChange('error', reason);
  }

  private handleGuestConnectionTimeout(): void {
    if (this.destroyed || this.role !== 'guest' || this.hasReceivedRoomState) {
      return;
    }

    const { signalingState, iceState } = this.diagnostics;
    if (signalingState !== 'open') {
      this.failGuestConnection(
        'Não foi possível conectar ao servidor de sinalização (timeout de 12s).',
        'Signaling timeout (12s)',
      );
      return;
    }
    if (this.sawPeerUnavailable) {
      this.failGuestConnection(
        `Host offline ou código de sala (${this.roomCode}) não encontrado (peer-unavailable).`,
        'peer-unavailable (12s)',
      );
      return;
    }
    if (this.hostConnection?.open && !this.hasReceivedRoomState) {
      this.failGuestConnection(
        'Canal P2P aberto, mas o Host não enviou ROOM_STATE (timeout de 12s).',
        'ROOM_STATE timeout (12s)',
      );
      return;
    }
    if (iceState === 'checking' || iceState === 'new' || iceState === 'disconnected') {
      this.failGuestConnection(
        `Host offline ou rede bloqueando P2P (ICE ${iceState}).`,
        `ICE ${iceState} (timeout 12s)`,
      );
      return;
    }
    this.failGuestConnection(
      'Host offline ou rede bloqueando P2P (timeout de 12s).',
      'Connection timeout (12s)',
    );
  }

  private detachIceListeners(conn: DataConnection): void {
    const cleanup = this.iceCleanupFns.get(conn);
    if (cleanup) {
      cleanup();
      this.iceCleanupFns.delete(conn);
    }
  }

  private attachIceListeners(
    conn: DataConnection,
    onState: (state: IceState) => void,
  ): void {
    if (this.attachedIceListeners.has(conn)) return;
    this.attachedIceListeners.add(conn);

    const handleIce = (rawState: RTCIceConnectionState) => {
      if (this.destroyed) return;
      onState(rawState as IceState);
    };

    const peerConn = conn.peerConnection;
    const domListener = () => {
      if (peerConn?.iceConnectionState) {
        handleIce(peerConn.iceConnectionState);
      }
    };

    try {
      conn.on('iceStateChanged', handleIce);
    } catch {
      // ignore if mock/connection doesn't emit iceStateChanged
    }

    if (peerConn && typeof peerConn.addEventListener === 'function') {
      try {
        peerConn.addEventListener('iceconnectionstatechange', domListener);
      } catch {
        // ignore
      }
    }

    this.iceCleanupFns.set(conn, () => {
      try {
        conn.off?.('iceStateChanged', handleIce);
      } catch {
        // ignore
      }
      if (peerConn && typeof peerConn.removeEventListener === 'function') {
        try {
          peerConn.removeEventListener('iceconnectionstatechange', domListener);
        } catch {
          // ignore
        }
      }
    });
  }

  start(): void {
    if (this.destroyed) return;
    const gen = ++this.startGeneration;
    this.guestHalted = false;
    this.hasReceivedRoomState = false;
    this.sawPeerUnavailable = false;

    if (this.hostIdRetryCount === 0) {
      this.emitDiagnostics({
        signalingState: 'connecting',
        iceState: 'idle',
        meteredTurnStatus: 'loading',
        phaseLabel: 'Obtendo servidores de conexão...',
        lastError: null,
      });
      this.callbacks.onStatusChange('connecting');
    } else {
      this.emitDiagnostics({
        signalingState: 'connecting',
        meteredTurnStatus: 'loading',
        phaseLabel: 'Reabrindo sala como Host...',
      });
    }

    void getIceServers().then(
      ({ iceServers, usesTurn, meteredTurnStatus, meteredError }) => {
        if (this.destroyed || gen !== this.startGeneration) return;

        this.emitDiagnostics({
          iceTransportMode: usesTurn ? 'STUN + TURN' : 'STUN',
          meteredTurnStatus,
          phaseLabel:
            this.hostIdRetryCount === 0
              ? 'Conectando ao servidor...'
              : 'Reabrindo sala como Host...',
          ...(meteredError ? { lastError: meteredError } : {}),
        });

        if (this.role === 'guest') {
          this.startGuestConnectionTimeout(true);
        }

        const peer = new Peer(this.effectivePeerId, {
          debug: 0,
          config: {
            iceServers,
            iceTransportPolicy: 'all',
          },
        });

        this.peer = peer;

        peer.on('open', () => {
          if (this.destroyed || this.peer !== peer) return;
          this.reconnectAttempt = 0;
          this.hostIdRetryCount = 0;
          this.emitDiagnostics({
            signalingState: 'open',
            ...(this.diagnostics.meteredTurnStatus === 'fallback'
              ? {}
              : { lastError: null }),
          });
          if (this.role === 'host') {
            this.emitDiagnostics({
              phaseLabel: 'Sala aberta (aguardando leitores)',
            });
            this.callbacks.onStatusChange('connected');
            this.startHostHeartbeat();
          } else {
            this.emitDiagnostics({
              phaseLabel: `Conectando ao Host (${this.roomCode})...`,
            });
            this.callbacks.onStatusChange('connecting');
            this.dialHost();
          }
        });

      peer.on('connection', (conn) => {
        if (this.role !== 'host' || this.destroyed || this.peer !== peer) {
          conn.close();
          return;
        }
        this.attachGuestConnection(conn);
      });

      peer.on('disconnected', () => {
        if (this.destroyed || this.peer !== peer || this.guestHalted) return;
        this.emitDiagnostics({
          signalingState: 'disconnected',
          phaseLabel: 'Reconectando ao servidor...',
          lastError: 'Signaling disconnected',
        });
        this.callbacks.onStatusChange('reconnecting');
        this.tryImmediatePeerReconnect(peer);
      });

      peer.on('error', (err) => {
        if (this.destroyed || this.peer !== peer) return;
        const errType = (err as { type?: string }).type ?? '';
        const errMsg = err.message || 'Falha na conexão P2P.';
        const formattedError = errType ? `${errType}: ${errMsg}` : errMsg;

        if (errType === 'unavailable-id' && this.role === 'host') {
          if (this.hostIdRetryCount < MAX_HOST_ID_RETRIES) {
            this.hostIdRetryCount += 1;
            const retryDelay = 1000 + this.hostIdRetryCount * 1000;
            try {
              peer.destroy();
            } catch {
              // ignore
            }
            if (this.peer === peer) {
              this.peer = null;
            }
            this.emitDiagnostics({
              signalingState: 'connecting',
              phaseLabel: 'Reabrindo sala como Host...',
              lastError: formattedError,
            });
            this.callbacks.onStatusChange(
              'reconnecting',
              'Reabrindo sala como Host...',
            );
            if (this.hostIdRetryTimer !== null) {
              window.clearTimeout(this.hostIdRetryTimer);
            }
            this.hostIdRetryTimer = window.setTimeout(() => {
              this.hostIdRetryTimer = null;
              this.start();
            }, retryDelay);
            return;
          }
          this.emitDiagnostics({
            signalingState: 'error',
            phaseLabel: 'Sala em uso',
            lastError: formattedError,
          });
          this.callbacks.onHostIdInUse?.();
          this.callbacks.onStatusChange(
            'error',
            `Esta sala (${this.roomCode}) já está ativa em outra aba ou dispositivo.`,
          );
          return;
        }

        if (errType === 'peer-unavailable' && this.role === 'guest') {
          if (this.guestHalted) return;
          this.sawPeerUnavailable = true;
          this.callbacks.onHostUnavailable?.();
          this.emitDiagnostics({
            phaseLabel: `Procurando Host (${this.roomCode})...`,
            lastError: formattedError,
          });
          this.callbacks.onStatusChange('connecting');
          this.scheduleReconnect(3000);
          return;
        }

        if (
          errType === 'network' ||
          errType === 'server-error' ||
          errType === 'socket-error'
        ) {
          this.emitDiagnostics({
            signalingState: 'disconnected',
            phaseLabel: 'Oscilação de rede — reconectando...',
            lastError: formattedError,
          });
          if (!this.guestHalted) {
            this.callbacks.onStatusChange(
              'reconnecting',
              'Oscilação de rede — reconectando...',
            );
            this.scheduleReconnect();
          }
          return;
        }

        this.emitDiagnostics({
          signalingState: 'error',
          phaseLabel: 'Erro na conexão',
          lastError: formattedError,
        });
        this.callbacks.onStatusChange('error', errMsg);
      });
    });
  }

  private tryImmediatePeerReconnect(peer: Peer): void {
    const now = Date.now();
    if (
      now - this.lastImmediateReconnectAt >= IMMEDIATE_RECONNECT_COOLDOWN_MS &&
      !peer.destroyed &&
      peer.disconnected
    ) {
      this.lastImmediateReconnectAt = now;
      try {
        peer.reconnect();
        return;
      } catch {
        // fallback to scheduled backoff
      }
    }
    this.scheduleReconnect();
  }

  private dialHost(): void {
    if (
      this.destroyed ||
      this.guestHalted ||
      !this.peer ||
      this.peer.destroyed
    ) {
      return;
    }
    if (this.hostConnection?.open && this.hasReceivedRoomState) {
      this.callbacks.onStatusChange('connected');
      return;
    }

    const hostPeerId = roomCodeToHostPeerId(this.roomCode);
    if (this.hostConnection) {
      this.detachIceListeners(this.hostConnection);
      try {
        this.hostConnection.close();
      } catch {
        // ignore
      }
    }

    this.hasReceivedRoomState = false;
    this.startGuestConnectionTimeout();
    this.emitDiagnostics({
      iceState: 'new',
      phaseLabel: `Conectando ao Host (${this.roomCode})...`,
    });

    const conn = this.peer.connect(hostPeerId, {
      reliable: true,
      serialization: 'binary',
      metadata: {
        peerId: this.localPeerId,
        nickname: this.nickname,
      },
    });

    this.hostConnection = conn;

    const handleGuestIce = (state: IceState) => {
      if (this.destroyed || this.hostConnection !== conn) return;
      this.emitDiagnostics({ iceState: state });

      if (state === 'checking' || state === 'new') {
        if (!this.hasReceivedRoomState) {
          this.emitDiagnostics({ phaseLabel: 'Negociando conexão P2P...' });
        }
        return;
      }

      if (state === 'connected' || state === 'completed') {
        if (this.iceDisconnectTimer !== null) {
          window.clearTimeout(this.iceDisconnectTimer);
          this.iceDisconnectTimer = null;
        }
        return;
      }

      if (state === 'failed') {
        this.failGuestConnection(
          'Host offline ou rede bloqueando P2P (ICE failed).',
          'ICE failed',
        );
        return;
      }

      if (state === 'disconnected') {
        this.emitDiagnostics({
          phaseLabel: 'Conexão P2P instável (ICE disconnected)...',
          lastError: 'ICE disconnected',
        });
        this.callbacks.onStatusChange(
          'reconnecting',
          'Conexão P2P instável (ICE disconnected)...',
        );
        if (this.iceDisconnectTimer === null) {
          this.iceDisconnectTimer = window.setTimeout(() => {
            this.iceDisconnectTimer = null;
            if (
              !this.destroyed &&
              this.hostConnection === conn &&
              this.diagnostics.iceState === 'disconnected'
            ) {
              this.failGuestConnection(
                'Host offline ou rede bloqueando P2P (ICE disconnected).',
                'ICE disconnected',
              );
            }
          }, ICE_DISCONNECTED_GRACE_MS);
        }
      }
    };

    this.attachIceListeners(conn, handleGuestIce);

    conn.on('open', () => {
      if (this.destroyed || this.hostConnection !== conn || this.guestHalted) {
        return;
      }
      this.sawPeerUnavailable = false;
      // Garante listener ICE mesmo se peerConnection só foi criado após connect()
      this.attachIceListeners(conn, handleGuestIce);
      this.emitDiagnostics({
        phaseLabel: 'Sincronizando estado da sala...',
      });
      this.sendMessage(conn, {
        type: 'JOIN_REQUEST',
        peerId: this.localPeerId,
        nickname: this.nickname,
      });

      if (this.joinRetryTimer !== null) {
        window.clearTimeout(this.joinRetryTimer);
      }
      this.joinRetryTimer = window.setTimeout(() => {
        this.joinRetryTimer = null;
        if (
          !this.destroyed &&
          this.hostConnection === conn &&
          conn.open &&
          !this.hasReceivedRoomState &&
          !this.guestHalted
        ) {
          this.sendMessage(conn, {
            type: 'JOIN_REQUEST',
            peerId: this.localPeerId,
            nickname: this.nickname,
          });
        }
      }, JOIN_RETRY_DELAY_MS);
    });

    conn.on('data', (raw) => {
      if (this.destroyed || this.hostConnection !== conn) return;
      this.handleMessage(raw as P2PMessage, conn);
    });

    conn.on('close', () => {
      if (this.destroyed || this.hostConnection !== conn || this.guestHalted) {
        return;
      }
      this.detachIceListeners(conn);
      if (this.hasReceivedRoomState) {
        this.hasReceivedRoomState = false;
        this.emitDiagnostics({
          iceState: 'closed',
          phaseLabel: 'Conexão com o Host perdida. Reconectando...',
          lastError: 'DataChannel closed',
        });
        this.callbacks.onStatusChange(
          'reconnecting',
          'Conexão com o Host perdida. Reconectando...',
        );
        this.scheduleReconnect();
      }
    });

    conn.on('error', (err) => {
      if (this.destroyed || this.hostConnection !== conn || this.guestHalted) {
        return;
      }
      const errText =
        err instanceof Error ? err.message : 'Erro no canal com o Host.';
      this.emitDiagnostics({
        phaseLabel: 'Erro no canal com o Host. Reconectando...',
        lastError: errText,
      });
      this.callbacks.onStatusChange(
        'reconnecting',
        'Erro no canal com o Host. Reconectando...',
      );
      this.scheduleReconnect();
    });
  }

  private attachGuestConnection(conn: DataConnection): void {
    const metadata = conn.metadata as { peerId?: string; nickname?: string } | undefined;
    const initialPeerId = metadata?.peerId || conn.peer;
    let resolvedPeerId = initialPeerId;

    this.attachIceListeners(conn, (state) => {
      if (this.destroyed) return;
      this.emitDiagnostics({ iceState: state });
    });

    const cleanupGuest = () => {
      this.detachIceListeners(conn);
      const activeConn = this.guestConnections.get(resolvedPeerId);
      if (activeConn && activeConn !== conn) return;
      if (this.guestConnections.delete(resolvedPeerId)) {
        this.lastPongByPeer.delete(resolvedPeerId);
        this.callbacks.onPeerLeave?.(resolvedPeerId);
      }
    };

    conn.on('open', () => {
      if (this.destroyed) {
        conn.close();
        return;
      }
      this.attachIceListeners(conn, (state) => {
        if (this.destroyed) return;
        this.emitDiagnostics({ iceState: state });
      });
      this.guestConnections.set(resolvedPeerId, conn);
      this.lastPongByPeer.set(resolvedPeerId, Date.now());
    });

    conn.on('data', (raw) => {
      const msg = raw as P2PMessage;
      if (msg?.type === 'JOIN_REQUEST' || msg?.type === 'hello') {
        if (msg.peerId && msg.peerId !== resolvedPeerId) {
          this.guestConnections.delete(resolvedPeerId);
          this.lastPongByPeer.delete(resolvedPeerId);
          resolvedPeerId = msg.peerId;
        }
        this.guestConnections.set(resolvedPeerId, conn);
        this.lastPongByPeer.set(resolvedPeerId, Date.now());
        this.callbacks.onPeerJoin?.(resolvedPeerId, msg.nickname || 'Leitor');
        return;
      }
      if (msg?.type === 'pong') {
        this.lastPongByPeer.set(resolvedPeerId, Date.now());
        return;
      }
      this.handleMessage(msg, conn, resolvedPeerId);
    });

    conn.on('close', cleanupGuest);
    conn.on('error', cleanupGuest);
  }

  private handleMessage(
    msg: P2PMessage,
    sourceConn: DataConnection,
    resolvedGuestId?: string,
  ): void {
    if (this.destroyed || !msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ping':
        this.sendMessage(sourceConn, { type: 'pong', timestamp: msg.timestamp });
        break;
      case 'pong':
        if (resolvedGuestId) {
          this.lastPongByPeer.set(resolvedGuestId, Date.now());
        }
        break;
      case 'ROOM_STATE':
      case 'state-sync':
        if (this.role === 'guest') {
          this.clearGuestTimers();
          const wasConnected = this.hasReceivedRoomState;
          this.hasReceivedRoomState = true;
          this.sawPeerUnavailable = false;
          this.guestHalted = false;
          this.reconnectAttempt = 0;
          if (!wasConnected) {
            this.emitDiagnostics({
              iceState:
                this.diagnostics.iceState === 'idle' ||
                this.diagnostics.iceState === 'new' ||
                this.diagnostics.iceState === 'checking'
                  ? 'connected'
                  : this.diagnostics.iceState,
              phaseLabel: 'Conectado ao Host',
              lastError: null,
            });
            this.callbacks.onStatusChange('connected');
            this.startGuestHeartbeat();
          }
          this.callbacks.onStateSync?.(msg.state);
        }
        break;
      case 'toggle-vote':
        if (this.role === 'host') {
          this.callbacks.onRemoteVote?.(resolvedGuestId ?? msg.peerId, msg.direction);
        }
        break;
      case 'clear-vote':
        if (this.role === 'host') {
          this.callbacks.onRemoteClearVote?.(resolvedGuestId ?? msg.peerId);
        }
        break;
      case 'set-mode':
        if (this.role === 'host') {
          this.callbacks.onRemoteModeChange?.(resolvedGuestId ?? msg.peerId, msg.mode);
        }
        break;
      case 'jump-to-page':
        if (this.role === 'host') {
          this.callbacks.onRemoteJumpToPage?.(resolvedGuestId ?? msg.peerId, msg.page);
        }
        break;
      case 'request-file':
        if (this.role === 'host') {
          this.callbacks.onRequestFile?.(resolvedGuestId ?? msg.peerId, msg.docId);
        }
        break;
      case 'file-meta': {
        if (this.role !== 'guest') break;
        const assembly: IncomingFileAssembly = {
          doc: msg.doc,
          totalChunks: msg.totalChunks,
          chunkSize: msg.chunkSize,
          chunks: new Array(msg.totalChunks).fill(null),
          receivedChunks: 0,
          receivedBytes: 0,
        };
        this.incomingFiles.set(msg.doc.id, assembly);
        this.callbacks.onTransferProgress?.({
          active: true,
          direction: 'receiving',
          fileName: msg.doc.name,
          transferredBytes: 0,
          totalBytes: msg.doc.sizeBytes,
          percent: 0,
        });
        break;
      }
      case 'file-chunk': {
        if (this.role !== 'guest') break;
        const assembly = this.incomingFiles.get(msg.docId);
        if (!assembly) break;
        const bytes = toUint8Array(msg.data);
        if (!assembly.chunks[msg.index]) {
          assembly.receivedChunks += 1;
          assembly.receivedBytes += bytes.byteLength;
        }
        assembly.chunks[msg.index] = bytes;
        const total = Math.max(assembly.doc.sizeBytes, assembly.receivedBytes, 1);
        this.callbacks.onTransferProgress?.({
          active: true,
          direction: 'receiving',
          fileName: assembly.doc.name,
          transferredBytes: assembly.receivedBytes,
          totalBytes: assembly.doc.sizeBytes,
          percent: Math.min(99, Math.round((assembly.receivedBytes / total) * 100)),
        });
        break;
      }
      case 'file-complete': {
        if (this.role !== 'guest') break;
        const assembly = this.incomingFiles.get(msg.docId);
        if (!assembly) break;
        this.incomingFiles.delete(msg.docId);
        const fullBuffer = assembleChunks(assembly);
        this.callbacks.onTransferProgress?.({
          active: true,
          direction: 'receiving',
          fileName: assembly.doc.name,
          transferredBytes: assembly.doc.sizeBytes,
          totalBytes: assembly.doc.sizeBytes,
          percent: 100,
        });
        this.callbacks.onFileReceived?.(assembly.doc, fullBuffer);
        window.setTimeout(() => {
          this.callbacks.onTransferProgress?.(null);
        }, 450);
        break;
      }
      case 'DOCUMENT_FROM_DRIVE': {
        if (this.role !== 'guest') break;
        this.callbacks.onDriveDocument?.({
          docId: msg.docId,
          fileId: msg.fileId,
          fileName: msg.fileName,
          mimeType: msg.mimeType,
          size: msg.size,
          totalPages: msg.totalPages,
          currentPage: msg.currentPage,
        });
        break;
      }
      case 'document-status': {
        if (this.role !== 'host') break;
        this.callbacks.onRemoteDocumentStatus?.(
          resolvedGuestId ?? msg.peerId,
          msg.docId,
          msg.status,
        );
        break;
      }
      case 'chat-send': {
        if (this.role !== 'host') break;
        const cleaned =
          typeof msg.text === 'string'
            ? msg.text.trim().slice(0, MAX_CHAT_LENGTH)
            : '';
        if (!cleaned) break;
        this.callbacks.onRemoteChatSend?.(
          resolvedGuestId ?? msg.peerId,
          typeof msg.nickname === 'string' ? msg.nickname : 'Leitor',
          cleaned,
        );
        break;
      }
      case 'chat-message': {
        if (this.role !== 'guest') break;
        if (!msg.message || typeof msg.message.text !== 'string') break;
        this.callbacks.onChatMessage?.(msg.message);
        break;
      }
      default:
        break;
    }
  }

  private sendMessage(conn: DataConnection | null | undefined, message: P2PMessage): void {
    if (!conn || !conn.open) return;
    try {
      conn.send(message);
    } catch {
      // swallow transient send errors while reconnecting
    }
  }

  private startHostHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.destroyed) return;
      const now = Date.now();
      for (const [peerId, conn] of Array.from(this.guestConnections.entries())) {
        const lastPong = this.lastPongByPeer.get(peerId) ?? now;
        if (!conn.open || now - lastPong > HEARTBEAT_TIMEOUT_MS) {
          this.detachIceListeners(conn);
          this.guestConnections.delete(peerId);
          this.lastPongByPeer.delete(peerId);
          try {
            conn.close();
          } catch {
            // ignore
          }
          this.callbacks.onPeerLeave?.(peerId);
        } else {
          this.sendMessage(conn, { type: 'ping', timestamp: now });
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private startGuestHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.destroyed) return;
      if (this.hostConnection?.open) {
        this.sendMessage(this.hostConnection, { type: 'ping', timestamp: Date.now() });
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(explicitDelayMs?: number): void {
    if (this.destroyed || this.guestHalted || this.reconnectTimer !== null) return;
    const delay =
      explicitDelayMs ?? Math.min(1000 * 2 ** this.reconnectAttempt, 10000);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnect();
    }, delay);
  }

  reconnect(): void {
    if (this.destroyed || this.guestHalted) return;
    if (this.hostIdRetryTimer !== null) return;
    if (!this.peer || this.peer.destroyed) {
      this.start();
      return;
    }
    if (this.peer.disconnected) {
      this.emitDiagnostics({
        signalingState: 'connecting',
        phaseLabel: 'Reconectando sinalização...',
      });
      try {
        this.peer.reconnect();
      } catch {
        this.start();
        return;
      }
    }
    if (
      this.role === 'guest' &&
      (!this.hostConnection || !this.hostConnection.open || !this.hasReceivedRoomState)
    ) {
      this.dialHost();
    }
  }

  forceReconnect(): void {
    if (this.destroyed) return;
    this.guestHalted = false;
    this.reconnectAttempt = 0;
    this.hostIdRetryCount = 0;
    this.hasReceivedRoomState = false;
    this.sawPeerUnavailable = false;
    this.clearGuestTimers();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.hostIdRetryTimer !== null) {
      window.clearTimeout(this.hostIdRetryTimer);
      this.hostIdRetryTimer = null;
    }
    if (this.hostConnection) {
      this.detachIceListeners(this.hostConnection);
      try {
        this.hostConnection.close();
      } catch {
        // ignore
      }
      this.hostConnection = null;
    }

    if (!this.peer || this.peer.destroyed) {
      this.start();
      return;
    }

    if (this.peer.disconnected) {
      this.emitDiagnostics({
        signalingState: 'connecting',
        phaseLabel: 'Conectando ao servidor...',
        lastError: null,
      });
      this.callbacks.onStatusChange('connecting');
      if (this.role === 'guest') {
        this.startGuestConnectionTimeout();
      }
      try {
        this.peer.reconnect();
        return;
      } catch {
        this.start();
        return;
      }
    }

    if (this.role === 'guest') {
      if (this.peer.open) {
        this.emitDiagnostics({
          phaseLabel: `Procurando Host (${this.roomCode})...`,
          lastError: null,
        });
        this.callbacks.onStatusChange('connecting');
        this.dialHost();
      } else {
        this.start();
      }
    } else if (this.peer.open) {
      this.emitDiagnostics({
        signalingState: 'open',
        phaseLabel: 'Sala aberta (aguardando leitores)',
        lastError: null,
      });
      this.callbacks.onStatusChange('connected');
    } else {
      this.start();
    }
  }

  sendStateToPeer(peerId: string, state: SharedRoomState): void {
    if (this.role !== 'host' || this.destroyed) return;
    this.sendMessage(this.guestConnections.get(peerId), {
      type: 'ROOM_STATE',
      state,
    });
  }

  broadcastState(state: SharedRoomState): void {
    if (this.role !== 'host' || this.destroyed) return;
    for (const conn of this.guestConnections.values()) {
      this.sendMessage(conn, { type: 'ROOM_STATE', state });
    }
  }

  sendVote(direction: VoteDirection): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'toggle-vote',
      peerId: this.localPeerId,
      direction,
    });
  }

  sendClearVote(): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'clear-vote',
      peerId: this.localPeerId,
    });
  }

  sendModeChange(mode: ReadingMode): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'set-mode',
      peerId: this.localPeerId,
      mode,
    });
  }

  sendJumpToPage(page: number): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'jump-to-page',
      peerId: this.localPeerId,
      page,
    });
  }

  requestFile(docId: string): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'request-file',
      peerId: this.localPeerId,
      docId,
    });
  }

  sendDriveDocument(payload: DriveDocumentPayload, targetPeerId?: string): void {
    if (this.role !== 'host' || this.destroyed) return;
    const message: P2PMessage = {
      type: 'DOCUMENT_FROM_DRIVE',
      ...payload,
    };
    if (targetPeerId) {
      this.sendMessage(this.guestConnections.get(targetPeerId), message);
      return;
    }
    for (const conn of this.guestConnections.values()) {
      this.sendMessage(conn, message);
    }
  }

  sendDocumentStatus(docId: string, status: ParticipantDocumentStatus): void {
    if (this.role !== 'guest') return;
    this.sendMessage(this.hostConnection, {
      type: 'document-status',
      peerId: this.localPeerId,
      docId,
      status,
    });
  }

  sendChatText(text: string): void {
    if (this.role !== 'guest' || this.destroyed) return;
    const cleaned = text.trim().slice(0, MAX_CHAT_LENGTH);
    if (!cleaned) return;
    this.sendMessage(this.hostConnection, {
      type: 'chat-send',
      peerId: this.localPeerId,
      nickname: this.nickname,
      text: cleaned,
    });
  }

  broadcastChatMessage(message: ChatMessage): void {
    if (this.role !== 'host' || this.destroyed) return;
    for (const conn of this.guestConnections.values()) {
      this.sendMessage(conn, { type: 'chat-message', message });
    }
  }

  async sendDocumentBuffer(
    doc: ActiveDocumentMeta,
    buffer: ArrayBuffer,
    targetPeerId?: string,
  ): Promise<void> {
    if (this.role !== 'host' || this.destroyed) return;

    const targets = targetPeerId
      ? (() => {
          const single = this.guestConnections.get(targetPeerId);
          return single ? [single] : [];
        })()
      : Array.from(this.guestConnections.values());

    const openTargets = targets.filter((conn) => conn.open);
    if (openTargets.length === 0) return;

    const totalBytes = buffer.byteLength;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE));
    const bytesView = new Uint8Array(buffer);

    for (const conn of openTargets) {
      this.sendMessage(conn, {
        type: 'file-meta',
        doc,
        totalChunks,
        chunkSize: CHUNK_SIZE,
      });
    }

    let sentBytes = 0;
    for (let index = 0; index < totalChunks; index++) {
      if (this.destroyed) return;
      const start = index * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, totalBytes);
      const slice = bytesView.slice(start, end);

      for (const conn of openTargets) {
        if (!conn.open) continue;
        await waitForDrain(conn);
        this.sendMessage(conn, {
          type: 'file-chunk',
          docId: doc.id,
          index,
          data: slice.buffer,
        });
      }

      sentBytes = end;
      if (index % 4 === 0 || index === totalChunks - 1) {
        this.callbacks.onTransferProgress?.({
          active: true,
          direction: 'sending',
          fileName: doc.name,
          transferredBytes: sentBytes,
          totalBytes,
          percent: totalBytes > 0 ? Math.min(100, Math.round((sentBytes / totalBytes) * 100)) : 100,
          peerLabel:
            openTargets.length === 1
              ? '1 leitor'
              : `${openTargets.length} leitores`,
        });
        await yieldMacrotask();
      }
    }

    for (const conn of openTargets) {
      this.sendMessage(conn, {
        type: 'file-complete',
        docId: doc.id,
      });
    }

    window.setTimeout(() => {
      this.callbacks.onTransferProgress?.(null);
    }, 450);
  }

  destroy(): void {
    this.destroyed = true;
    this.startGeneration += 1;
    this.stopHeartbeat();
    this.clearGuestTimers();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.hostIdRetryTimer !== null) {
      window.clearTimeout(this.hostIdRetryTimer);
      this.hostIdRetryTimer = null;
    }
    if (this.hostConnection) {
      this.detachIceListeners(this.hostConnection);
      try {
        this.hostConnection.close();
      } catch {
        // ignore
      }
      this.hostConnection = null;
    }
    for (const conn of this.guestConnections.values()) {
      this.detachIceListeners(conn);
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.guestConnections.clear();
    this.lastPongByPeer.clear();
    this.incomingFiles.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

export function createRoomTransport(options: CreateTransportOptions): RoomTransport {
  return new PeerJsRoomTransport(options);
}
