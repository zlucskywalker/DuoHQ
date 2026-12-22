import Peer, { type DataConnection } from 'peerjs';
import type {
  ActiveDocumentMeta,
  ConnectionStatus,
  DriveDocumentPayload,
  P2PMessage,
  ParticipantDocumentStatus,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  TransferProgress,
  TransportMode,
  VoteDirection,
} from '@/types/room';
import { roomCodeToHostPeerId } from '@/utils/roomCode';

export const CHUNK_SIZE = 64 * 1024; // 64 KB
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];
const HIGH_WATER_MARK = 512 * 1024; // 512 KB backpressure limit
const HEARTBEAT_INTERVAL_MS = 5000;
const HEARTBEAT_TIMEOUT_MS = 15000;

export interface TransportCallbacks {
  onStatusChange: (status: ConnectionStatus, errorMessage?: string) => void;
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
  onTransferProgress?: (progress: TransferProgress | null) => void;
}

export interface RoomTransport {
  readonly localPeerId: string;
  readonly mode: TransportMode;
  start: () => void;
  destroy: () => void;
  reconnect: () => void;
  broadcastState: (state: SharedRoomState) => void;
  sendVote: (direction: VoteDirection) => void;
  sendClearVote: () => void;
  sendModeChange: (mode: ReadingMode) => void;
  sendJumpToPage: (page: number) => void;
  requestFile: (docId: string) => void;
  sendDriveDocument: (payload: DriveDocumentPayload, targetPeerId?: string) => void;
  sendDocumentStatus: (docId: string, status: ParticipantDocumentStatus) => void;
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
  mode: TransportMode;
  callbacks: TransportCallbacks;
}

export class PeerJsRoomTransport implements RoomTransport {
  readonly localPeerId: string;
  readonly mode: TransportMode = 'webrtc';

  private readonly roomCode: string;
  private readonly role: RoomRole;
  private readonly nickname: string;
  private readonly callbacks: TransportCallbacks;
  private peer: Peer | null = null;
  private hostConnection: DataConnection | null = null;
  private guestConnections = new Map<string, DataConnection>();
  private lastPongByPeer = new Map<string, number>();
  private incomingFiles = new Map<string, IncomingFileAssembly>();
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private destroyed = false;

  constructor(options: CreateTransportOptions) {
    this.roomCode = options.roomCode;
    this.role = options.role;
    this.nickname = options.nickname;
    this.localPeerId = options.localPeerId;
    this.callbacks = options.callbacks;
  }

  start(): void {
    if (this.destroyed) return;
    this.callbacks.onStatusChange('connecting');

    const peerId =
      this.role === 'host'
        ? roomCodeToHostPeerId(this.roomCode)
        : this.localPeerId;

    const peer = new Peer(peerId, {
      debug: 0,
      config: {
        iceServers: DEFAULT_ICE_SERVERS,
      },
    });

    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this.reconnectAttempt = 0;
      if (this.role === 'host') {
        this.callbacks.onStatusChange('connected');
        this.startHostHeartbeat();
      } else {
        this.dialHost();
      }
    });

    peer.on('connection', (conn) => {
      if (this.role !== 'host' || this.destroyed) {
        conn.close();
        return;
      }
      this.attachGuestConnection(conn);
    });

    peer.on('disconnected', () => {
      if (this.destroyed) return;
      this.callbacks.onStatusChange('reconnecting');
      this.scheduleReconnect();
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'unavailable-id' && this.role === 'host') {
        this.callbacks.onStatusChange(
          'error',
          `O código ${this.roomCode} já está em uso por outro Host. Crie uma nova sala ou entre como convidado.`,
        );
        return;
      }
      if (errType === 'peer-unavailable' && this.role === 'guest') {
        this.callbacks.onStatusChange(
          'reconnecting',
          'Aguardando o Host da sala ficar disponível...',
        );
        this.scheduleReconnect();
        return;
      }
      if (errType === 'network' || errType === 'server-error' || errType === 'socket-error') {
        this.callbacks.onStatusChange('reconnecting', 'Oscilação de rede — reconectando...');
        this.scheduleReconnect();
        return;
      }
      this.callbacks.onStatusChange(
        'error',
        err.message || 'Falha na conexão P2P.',
      );
    });
  }

  private dialHost(): void {
    if (this.destroyed || !this.peer || this.peer.destroyed) return;
    if (this.hostConnection?.open) {
      this.callbacks.onStatusChange('connected');
      return;
    }

    const hostPeerId = roomCodeToHostPeerId(this.roomCode);
    if (this.hostConnection) {
      try {
        this.hostConnection.close();
      } catch {
        // ignore
      }
    }

    const conn = this.peer.connect(hostPeerId, {
      reliable: true,
      serialization: 'binary',
      metadata: {
        peerId: this.localPeerId,
        nickname: this.nickname,
      },
    });

    this.hostConnection = conn;

    conn.on('open', () => {
      if (this.destroyed || this.hostConnection !== conn) return;
      this.reconnectAttempt = 0;
      this.callbacks.onStatusChange('connected');
      this.sendMessage(conn, {
        type: 'hello',
        peerId: this.localPeerId,
        nickname: this.nickname,
      });
      this.startGuestHeartbeat();
    });

    conn.on('data', (raw) => {
      this.handleMessage(raw as P2PMessage, conn);
    });

    conn.on('close', () => {
      if (this.destroyed || this.hostConnection !== conn) return;
      this.callbacks.onStatusChange('reconnecting', 'Conexão com o Host perdida. Reconectando...');
      this.scheduleReconnect();
    });

    conn.on('error', () => {
      if (this.destroyed || this.hostConnection !== conn) return;
      this.callbacks.onStatusChange('reconnecting', 'Erro no canal com o Host. Reconectando...');
      this.scheduleReconnect();
    });
  }

  private attachGuestConnection(conn: DataConnection): void {
    const metadata = conn.metadata as { peerId?: string; nickname?: string } | undefined;
    const initialPeerId = metadata?.peerId || conn.peer;
    let resolvedPeerId = initialPeerId;

    const cleanupGuest = () => {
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
      this.guestConnections.set(resolvedPeerId, conn);
      this.lastPongByPeer.set(resolvedPeerId, Date.now());
    });

    conn.on('data', (raw) => {
      const msg = raw as P2PMessage;
      if (msg?.type === 'hello') {
        if (msg.peerId !== resolvedPeerId) {
          this.guestConnections.delete(resolvedPeerId);
          this.lastPongByPeer.delete(resolvedPeerId);
          resolvedPeerId = msg.peerId;
        }
        this.guestConnections.set(resolvedPeerId, conn);
        this.lastPongByPeer.set(resolvedPeerId, Date.now());
        this.callbacks.onPeerJoin?.(resolvedPeerId, msg.nickname);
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
      case 'state-sync':
        if (this.role === 'guest') {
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

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 10000);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnect();
    }, delay);
  }

  reconnect(): void {
    if (this.destroyed) return;
    if (!this.peer || this.peer.destroyed) {
      this.start();
      return;
    }
    if (this.peer.disconnected) {
      try {
        this.peer.reconnect();
      } catch {
        // ignore
      }
    }
    if (this.role === 'guest' && (!this.hostConnection || !this.hostConnection.open)) {
      this.dialHost();
    }
  }

  broadcastState(state: SharedRoomState): void {
    if (this.role !== 'host') return;
    for (const conn of this.guestConnections.values()) {
      this.sendMessage(conn, { type: 'state-sync', state });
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
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.hostConnection) {
      try {
        this.hostConnection.close();
      } catch {
        // ignore
      }
      this.hostConnection = null;
    }
    for (const conn of this.guestConnections.values()) {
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

interface LocalChannelEnvelope {
  from: string;
  to?: string;
  kind: 'protocol' | 'leave';
  payload?: P2PMessage;
}

/**
 * Transporte local em BroadcastChannel para testar duas abas do mesmo navegador
 * sem depender de internet ou servidor de sinalização PeerJS.
 */
export class BroadcastChannelRoomTransport implements RoomTransport {
  readonly localPeerId: string;
  readonly mode: TransportMode = 'local-tabs';

  private readonly channelName: string;
  private readonly role: RoomRole;
  private readonly nickname: string;
  private readonly callbacks: TransportCallbacks;
  private channel: BroadcastChannel | null = null;
  private knownGuests = new Set<string>();
  private incomingFiles = new Map<string, IncomingFileAssembly>();
  private destroyed = false;

  constructor(options: CreateTransportOptions) {
    this.channelName = `sala-de-leitura:${roomCodeToHostPeerId(options.roomCode)}`;
    this.role = options.role;
    this.nickname = options.nickname;
    this.localPeerId = options.localPeerId;
    this.callbacks = options.callbacks;
  }

  start(): void {
    if (this.destroyed) return;
    if (typeof BroadcastChannel === 'undefined') {
      this.callbacks.onStatusChange(
        'error',
        'BroadcastChannel não é suportado neste navegador.',
      );
      return;
    }

    const channel = new BroadcastChannel(this.channelName);
    this.channel = channel;

    channel.onmessage = (event: MessageEvent<LocalChannelEnvelope>) => {
      const envelope = event.data;
      if (!envelope || envelope.from === this.localPeerId) return;
      if (envelope.to && envelope.to !== this.localPeerId) return;

      if (envelope.kind === 'leave') {
        if (this.role === 'host' && this.knownGuests.delete(envelope.from)) {
          this.callbacks.onPeerLeave?.(envelope.from);
        }
        return;
      }

      if (envelope.payload) {
        this.handleProtocolMessage(envelope.payload, envelope.from);
      }
    };

    window.addEventListener('beforeunload', this.handleBeforeUnload);

    if (this.role === 'host') {
      this.callbacks.onStatusChange('connected');
    } else {
      this.callbacks.onStatusChange('connecting');
      this.post({
        type: 'hello',
        peerId: this.localPeerId,
        nickname: this.nickname,
      });
      // Marca conectado mesmo esperando state-sync logo em seguida
      window.setTimeout(() => {
        if (!this.destroyed) {
          this.callbacks.onStatusChange('connected');
        }
      }, 150);
    }
  }

  private handleBeforeUnload = () => {
    try {
      this.channel?.postMessage({
        from: this.localPeerId,
        kind: 'leave',
      } satisfies LocalChannelEnvelope);
    } catch {
      // ignore
    }
  };

  private post(payload: P2PMessage, to?: string): void {
    if (!this.channel || this.destroyed) return;
    this.channel.postMessage({
      from: this.localPeerId,
      to,
      kind: 'protocol',
      payload,
    } satisfies LocalChannelEnvelope);
  }

  private handleProtocolMessage(msg: P2PMessage, fromPeerId: string): void {
    switch (msg.type) {
      case 'hello':
        if (this.role === 'host') {
          this.knownGuests.add(msg.peerId);
          this.callbacks.onPeerJoin?.(msg.peerId, msg.nickname);
        }
        break;
      case 'state-sync':
        if (this.role === 'guest') {
          this.callbacks.onStatusChange('connected');
          this.callbacks.onStateSync?.(msg.state);
        }
        break;
      case 'toggle-vote':
        if (this.role === 'host') {
          this.callbacks.onRemoteVote?.(fromPeerId, msg.direction);
        }
        break;
      case 'clear-vote':
        if (this.role === 'host') {
          this.callbacks.onRemoteClearVote?.(fromPeerId);
        }
        break;
      case 'set-mode':
        if (this.role === 'host') {
          this.callbacks.onRemoteModeChange?.(fromPeerId, msg.mode);
        }
        break;
      case 'jump-to-page':
        if (this.role === 'host') {
          this.callbacks.onRemoteJumpToPage?.(fromPeerId, msg.page);
        }
        break;
      case 'request-file':
        if (this.role === 'host') {
          this.callbacks.onRequestFile?.(fromPeerId, msg.docId);
        }
        break;
      case 'file-meta': {
        if (this.role !== 'guest') break;
        this.incomingFiles.set(msg.doc.id, {
          doc: msg.doc,
          totalChunks: msg.totalChunks,
          chunkSize: msg.chunkSize,
          chunks: new Array(msg.totalChunks).fill(null),
          receivedChunks: 0,
          receivedBytes: 0,
        });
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
        this.callbacks.onFileReceived?.(assembly.doc, fullBuffer);
        this.callbacks.onTransferProgress?.(null);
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
          fromPeerId,
          msg.docId,
          msg.status,
        );
        break;
      }
      default:
        break;
    }
  }

  reconnect(): void {
    if (this.destroyed || this.role !== 'guest') return;
    this.post({
      type: 'hello',
      peerId: this.localPeerId,
      nickname: this.nickname,
    });
  }

  broadcastState(state: SharedRoomState): void {
    if (this.role !== 'host') return;
    this.post({ type: 'state-sync', state });
  }

  sendVote(direction: VoteDirection): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'toggle-vote',
      peerId: this.localPeerId,
      direction,
    });
  }

  sendClearVote(): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'clear-vote',
      peerId: this.localPeerId,
    });
  }

  sendModeChange(mode: ReadingMode): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'set-mode',
      peerId: this.localPeerId,
      mode,
    });
  }

  sendJumpToPage(page: number): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'jump-to-page',
      peerId: this.localPeerId,
      page,
    });
  }

  requestFile(docId: string): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'request-file',
      peerId: this.localPeerId,
      docId,
    });
  }

  sendDriveDocument(payload: DriveDocumentPayload, targetPeerId?: string): void {
    if (this.role !== 'host' || this.destroyed) return;
    this.post(
      {
        type: 'DOCUMENT_FROM_DRIVE',
        ...payload,
      },
      targetPeerId,
    );
  }

  sendDocumentStatus(docId: string, status: ParticipantDocumentStatus): void {
    if (this.role !== 'guest') return;
    this.post({
      type: 'document-status',
      peerId: this.localPeerId,
      docId,
      status,
    });
  }

  async sendDocumentBuffer(
    doc: ActiveDocumentMeta,
    buffer: ArrayBuffer,
    targetPeerId?: string,
  ): Promise<void> {
    if (this.role !== 'host' || this.destroyed) return;
    const totalBytes = buffer.byteLength;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE));
    const bytesView = new Uint8Array(buffer);

    this.post(
      {
        type: 'file-meta',
        doc,
        totalChunks,
        chunkSize: CHUNK_SIZE,
      },
      targetPeerId,
    );

    for (let index = 0; index < totalChunks; index++) {
      if (this.destroyed) return;
      const start = index * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, totalBytes);
      const slice = bytesView.slice(start, end);
      this.post(
        {
          type: 'file-chunk',
          docId: doc.id,
          index,
          data: slice.buffer,
        },
        targetPeerId,
      );
      if (index % 8 === 0 || index === totalChunks - 1) {
        this.callbacks.onTransferProgress?.({
          active: true,
          direction: 'sending',
          fileName: doc.name,
          transferredBytes: end,
          totalBytes,
          percent: totalBytes > 0 ? Math.min(100, Math.round((end / totalBytes) * 100)) : 100,
          peerLabel: 'abas locais',
        });
        await yieldMacrotask();
      }
    }

    this.post({ type: 'file-complete', docId: doc.id }, targetPeerId);
    window.setTimeout(() => {
      this.callbacks.onTransferProgress?.(null);
    }, 300);
  }

  destroy(): void {
    this.destroyed = true;
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    this.handleBeforeUnload();
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this.knownGuests.clear();
    this.incomingFiles.clear();
  }
}

export function createRoomTransport(options: CreateTransportOptions): RoomTransport {
  if (options.mode === 'local-tabs') {
    return new BroadcastChannelRoomTransport(options);
  }
  return new PeerJsRoomTransport(options);
}
