import {
  get,
  goOnline,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  runTransaction,
  set,
  update,
  type Database,
  type Unsubscribe,
} from 'firebase/database';
import {
  getFirebaseConfigStatus,
  getFirebaseDatabase,
  getFirebaseInitError,
} from '@/services/firebase';
import type {
  ActiveDocumentMeta,
  ChatMessage,
  ConnectionStatus,
  DocumentFormat,
  FileTransferStatus,
  FirebaseConnectionState,
  FirebaseParticipantRecord,
  FirebaseRoomRecord,
  FirebaseRoomSource,
  HostChangeInfo,
  KickedParticipant,
  Participant,
  PlaylistItem,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  VoteDirection,
} from '@/types/room';
import { normalizeRoomCode } from '@/utils/roomCode';

export const CONNECTION_TIMEOUT_MS = 12_000;
const MAX_CHAT_MESSAGES = 100;
const MAX_CHAT_LENGTH = 500;

function inferFormat(fileName: string, mimeType?: string): DocumentFormat {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();
  if (lowerName.endsWith('.cbz') || lowerMime === 'application/vnd.comicbook+zip') {
    return 'cbz';
  }
  if (
    lowerName.endsWith('.cbr') ||
    lowerMime === 'application/vnd.comicbook-rar' ||
    lowerMime === 'application/x-rar-compressed'
  ) {
    return 'cbr';
  }
  if (lowerName.endsWith('.epub') || lowerMime === 'application/epub+zip') {
    return 'epub';
  }
  return 'pdf';
}

function defaultMimeForFormat(format: DocumentFormat): string {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'cbr':
      return 'application/vnd.comicbook-rar';
    case 'epub':
      return 'application/epub+zip';
  }
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) {
        out[key] = stripUndefinedDeep(entry);
      }
    }
    return out as T;
  }
  return value;
}

function getParticipantEntries(
  participants?: Record<string, FirebaseParticipantRecord> | null,
): Array<[string, FirebaseParticipantRecord]> {
  if (!participants || typeof participants !== 'object') return [];
  return Object.entries(participants).filter(
    (entry): entry is [string, FirebaseParticipantRecord] =>
      Boolean(entry[1] && typeof entry[1] === 'object'),
  );
}

export function normalizePlaylist(raw: unknown): PlaylistItem[] {
  if (!raw || typeof raw !== 'object') return [];
  const values = Array.isArray(raw) ? raw : Object.values(raw);
  return values.filter(
    (item): item is PlaylistItem =>
      Boolean(item && typeof item === 'object' && typeof (item as PlaylistItem).name === 'string'),
  );
}

function getEffectiveTotalPages(record: FirebaseRoomRecord): number {
  return Math.max(
    0,
    Math.round(record.totalPages ?? record.source?.totalPages ?? 0),
  );
}

function canMoveFirebaseRoom(
  room: FirebaseRoomRecord,
  direction: VoteDirection,
): boolean {
  const totalPages = getEffectiveTotalPages(room);
  if (totalPages <= 0) return false;
  const currentPage = Math.max(1, Math.round(room.currentPage || 1));
  if (direction === 'prev') return currentPage > 1;
  const playlistLength = normalizePlaylist(room.source?.playlist).length;
  const activeEditionIndex = Math.max(0, Math.round(room.activeEditionIndex || 0));
  const hasNextEdition =
    playlistLength > 1 && activeEditionIndex < playlistLength - 1;
  return currentPage < totalPages || hasNextEdition;
}

function clearParticipantVotes(
  participants: Record<string, FirebaseParticipantRecord>,
  resetReady = false,
): Record<string, FirebaseParticipantRecord> {
  const next: Record<string, FirebaseParticipantRecord> = {};
  for (const [uid, participant] of getParticipantEntries(participants)) {
    next[uid] = {
      ...participant,
      vote: null,
      ...(resetReady ? { ready: false } : {}),
    };
  }
  return next;
}

export function resolveUnanimousFirebaseTurn(
  room: FirebaseRoomRecord,
  now = Date.now(),
): FirebaseRoomRecord {
  if (room.mode !== 'page') return room;
  const totalPages = getEffectiveTotalPages(room);
  if (totalPages <= 0) return room;

  const entries = getParticipantEntries(room.participants);
  const eligible = entries.filter(([, p]) => p.ready !== false);
  if (eligible.length === 0) return room;

  const currentPage = Math.max(1, Math.round(room.currentPage || 1));
  const activeEditionIndex = Math.max(0, Math.round(room.activeEditionIndex || 0));
  const playlist = normalizePlaylist(room.source?.playlist);
  const hasNextEdition =
    playlist.length > 1 && activeEditionIndex < playlist.length - 1;

  for (const direction of ['next', 'prev'] as const) {
    if (!canMoveFirebaseRoom(room, direction)) continue;

    const everyoneAgreed = eligible.every(([, p]) => p.vote === direction);
    if (!everyoneAgreed) continue;

    if (direction === 'next' && currentPage >= totalPages && hasNextEdition) {
      const nextIndex = activeEditionIndex + 1;
      const nextItem = playlist[nextIndex];
      const nextSource: FirebaseRoomSource | null = room.source
        ? {
            ...room.source,
            driveFileId:
              room.source.type === 'local-sync' ? undefined : nextItem?.id,
            docId:
              room.source.type === 'drive-folder' && nextItem?.id
                ? `drive-${nextItem.id}-ed-${nextIndex + 1}`
                : `local-ed-${nextIndex + 1}-${nextItem?.name ?? 'doc'}`,
            fileName: nextItem?.name,
            mimeType: nextItem?.mimeType,
            sizeBytes: nextItem?.size,
            totalPages: 0,
            playlist,
            fileTransferId: undefined,
            chunkSize: undefined,
            totalChunks: undefined,
            transferStatus:
              room.source.type === 'local-sync' ? 'uploading' : undefined,
          }
        : null;

      return stripUndefinedDeep({
        ...room,
        activeEditionIndex: nextIndex,
        currentPage: 1,
        totalPages: 0,
        source: nextSource,
        participants: clearParticipantVotes(room.participants ?? {}, true),
        turnEpoch: (room.turnEpoch ?? 0) + 1,
        lastTurnDirection: 'next',
        updatedAt: now,
      });
    }

    const nextPage = Math.min(
      Math.max(direction === 'next' ? currentPage + 1 : currentPage - 1, 1),
      totalPages,
    );

    return stripUndefinedDeep({
      ...room,
      currentPage: nextPage,
      totalPages,
      participants: clearParticipantVotes(room.participants ?? {}, false),
      turnEpoch: (room.turnEpoch ?? 0) + 1,
      lastTurnDirection: direction,
      updatedAt: now,
    });
  }

  return room;
}

export function applyVoteTransaction(
  room: FirebaseRoomRecord | null,
  uid: string,
  direction: VoteDirection,
  now = Date.now(),
): FirebaseRoomRecord | null {
  if (!room || room.mode !== 'page') return room;
  const totalPages = getEffectiveTotalPages(room);
  if (totalPages <= 0) return room;

  const participant = room.participants?.[uid];
  if (!participant || participant.ready === false) return room;
  if (!canMoveFirebaseRoom(room, direction)) return room;

  const previousVote = participant.vote ?? null;
  const nextVote: VoteDirection | null =
    previousVote === direction ? null : direction;

  const updated: FirebaseRoomRecord = {
    ...room,
    totalPages,
    participants: {
      ...(room.participants ?? {}),
      [uid]: {
        ...participant,
        vote: nextVote,
      },
    },
    updatedAt: now,
  };

  return resolveUnanimousFirebaseTurn(updated, now);
}

export function firebaseMessagesToList(
  messages?: Record<string, ChatMessage> | null,
): ChatMessage[] {
  if (!messages || typeof messages !== 'object') return [];
  const list = Object.entries(messages)
    .map(([key, value]) => ({
      ...value,
      id: value.id || key,
    }))
    .filter((m) => Boolean(m && typeof m.text === 'string' && m.text.length > 0))
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  return list.length > MAX_CHAT_MESSAGES
    ? list.slice(list.length - MAX_CHAT_MESSAGES)
    : list;
}

export function firebaseRoomToSharedState(
  roomCode: string,
  record: FirebaseRoomRecord,
): SharedRoomState {
  const normalizedCode = normalizeRoomCode(roomCode);
  const participantEntries = getParticipantEntries(record.participants);

  const isParticipantHost = (id: string, p: FirebaseParticipantRecord): boolean =>
    record.hostId ? id === record.hostId : Boolean(p.isHost);

  participantEntries.sort(([idA, a], [idB, b]) => {
    const aIsHost = isParticipantHost(idA, a);
    const bIsHost = isParticipantHost(idB, b);
    if (aIsHost !== bIsHost) return aIsHost ? -1 : 1;
    return (a.joinedAt ?? 0) - (b.joinedAt ?? 0);
  });

  const participants: Participant[] = participantEntries.map(([id, p]) => {
    const isHost = isParticipantHost(id, p);
    return {
      id,
      nickname: (p.name || (isHost ? 'Proprietário' : 'Leitor')).trim(),
      isHost,
      documentStatus: p.ready === false ? 'downloading' : 'ready',
      connectedAt: p.joinedAt ?? record.createdAt ?? 0,
    };
  });

  const kickedParticipants: KickedParticipant[] =
    record.kicked && typeof record.kicked === 'object'
      ? Object.entries(record.kicked)
          .filter(
            (entry): entry is [string, NonNullable<FirebaseRoomRecord['kicked']>[string]] =>
              Boolean(entry[1] && typeof entry[1] === 'object'),
          )
          .map(([id, k]) => ({
            id,
            nickname: (k.name || 'Leitor').trim(),
            kickedAt: k.kickedAt ?? 0,
            kickedBy: k.kickedBy ?? '',
          }))
          .sort((a, b) => b.kickedAt - a.kickedAt)
      : [];

  const votes: Record<string, VoteDirection | null> = {};
  for (const [id, p] of participantEntries) {
    votes[id] = p.vote === 'next' || p.vote === 'prev' ? p.vote : null;
  }

  const source = record.source ?? null;
  const playlist: PlaylistItem[] = normalizePlaylist(source?.playlist);
  const activeEditionIndex =
    playlist.length > 0
      ? Math.min(Math.max(Math.round(record.activeEditionIndex || 0), 0), playlist.length - 1)
      : Math.max(0, Math.round(record.activeEditionIndex || 0));

  let activeDocument: ActiveDocumentMeta | null = null;
  if (source) {
    const fallbackItem = playlist[activeEditionIndex];
    const fileName = source.fileName || fallbackItem?.name || '';
    const driveFileId =
      source.type === 'local-sync'
        ? undefined
        : source.driveFileId || fallbackItem?.id;

    if (fileName || driveFileId) {
      const format = inferFormat(fileName || 'documento.pdf', source.mimeType || fallbackItem?.mimeType);
      const mimeType = source.mimeType || fallbackItem?.mimeType || defaultMimeForFormat(format);
      const totalPages = getEffectiveTotalPages(record);
      const docId =
        source.docId ||
        (driveFileId
          ? `drive-${driveFileId}-ed-${activeEditionIndex + 1}`
          : `local-ed-${activeEditionIndex + 1}-${fileName}`);

      activeDocument = {
        id: docId,
        name: fileName || 'Documento do Google Drive',
        format,
        mimeType,
        sizeBytes: source.sizeBytes ?? fallbackItem?.size ?? 0,
        totalPages,
        source: source.type === 'local-sync' ? 'local' : 'drive',
        driveFileId,
        ...(source.type === 'local-sync'
          ? {
              fileTransferId: source.fileTransferId,
              chunkSize: source.chunkSize,
              totalChunks: source.totalChunks,
              transferStatus: source.transferStatus,
            }
          : {}),
      };
    }
  }

  const totalPages = activeDocument ? Math.max(activeDocument.totalPages, getEffectiveTotalPages(record)) : 0;
  const rawPage = Math.max(1, Math.round(record.currentPage || 1));
  const currentPage = totalPages > 0 ? Math.min(rawPage, totalPages) : rawPage;

  return {
    roomCode: normalizedCode,
    hostId: record.hostId,
    createdAt: record.createdAt,
    participants,
    kickedParticipants,
    activeDocument,
    sourceType: source?.type,
    driveFolderId: source?.type === 'drive-folder' ? source.driveFolderId : undefined,
    driveFolderName: source?.type === 'drive-folder' ? source.driveFolderName : undefined,
    playlist,
    activeEditionIndex,
    pendingAdvanceEditionIndex: null,
    readingMode: record.mode === 'scroll' ? 'scroll' : 'page',
    currentPage,
    totalPages,
    votes,
    turnEpoch: record.turnEpoch ?? 0,
    lastTurnDirection:
      record.lastTurnDirection === 'next' || record.lastTurnDirection === 'prev'
        ? record.lastTurnDirection
        : null,
  };
}

function formatFirebaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (raw.trim() === 'set') {
    return 'A sala foi atualizada simultaneamente. Tente novamente.';
  }
  if (/PERMISSION_DENIED/i.test(raw)) {
    return 'Permissão negada no Firebase Realtime Database. Confira as regras de leitura/escrita em /rooms.';
  }
  return raw || 'Erro ao sincronizar com o Firebase Realtime Database.';
}

export interface FirebaseRoomSessionCallbacks {
  onStatusChange: (status: ConnectionStatus, errorMessage?: string) => void;
  onConnectionInfoChange?: (info: FirebaseConnectionState) => void;
  onRoomNotFound?: () => void;
  onBootstrapComplete?: (existingHasSource: boolean) => void;
  onStateSync?: (state: SharedRoomState) => void;
  onChatMessages?: (messages: ChatMessage[]) => void;
  onRoleChange?: (newRole: RoomRole, info: HostChangeInfo) => void;
  onHostChanged?: (info: HostChangeInfo) => void;
  onKicked?: (reason: string) => void;
}

export interface FirebaseRoomSessionOptions {
  roomCode: string;
  role: RoomRole;
  nickname: string;
  localUserId: string;
  callbacks: FirebaseRoomSessionCallbacks;
}

export interface SetDocumentSourceParams {
  source: FirebaseRoomSource | null;
  initialPage?: number;
  activeEditionIndex?: number;
  totalPages?: number;
  guestInitialReady?: boolean;
}

export class FirebaseRoomSession {
  readonly roomCode: string;
  readonly localUserId: string;

  private currentRole: RoomRole;
  private readonly nickname: string;
  private readonly callbacks: FirebaseRoomSessionCallbacks;
  private db: Database | null = null;
  private unsubscribers: Unsubscribe[] = [];
  private connectionTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private kicked = false;
  private started = false;
  private hasJoinedRoom = false;
  private isCurrentlyConnected = false;
  private lastKnownRoom: FirebaseRoomRecord | null = null;
  private autoResolveInFlight = false;
  private localReady = true;
  private localJoinedAt = Date.now();
  private bootstrapPromise: Promise<void> | null = null;
  private presenceNeedsSync = false;
  private connectionInfo: FirebaseConnectionState;

  get role(): RoomRole {
    return this.currentRole;
  }

  constructor(options: FirebaseRoomSessionOptions) {
    this.roomCode = normalizeRoomCode(options.roomCode);
    this.currentRole = options.role;
    this.nickname = options.nickname.trim() || (options.role === 'host' ? 'Proprietário' : 'Leitor');
    this.localUserId = options.localUserId;
    this.callbacks = options.callbacks;
    this.connectionInfo = {
      localUserId: this.localUserId,
      connected: false,
      databaseConfigured: getFirebaseConfigStatus().configured,
      phaseLabel: 'Preparando conexão...',
      lastError: null,
    };
  }

  private emitConnectionInfo(patch: Partial<FirebaseConnectionState>): void {
    this.connectionInfo = {
      ...this.connectionInfo,
      ...patch,
    };
    this.callbacks.onConnectionInfoChange?.(this.connectionInfo);
  }

  private clearTimeoutTimer(): void {
    if (this.connectionTimeoutTimer !== null) {
      globalThis.clearTimeout(this.connectionTimeoutTimer);
      this.connectionTimeoutTimer = null;
    }
  }

  private startInitialTimeout(): void {
    this.clearTimeoutTimer();
    this.connectionTimeoutTimer = globalThis.setTimeout(() => {
      this.connectionTimeoutTimer = null;
      if (this.destroyed || (this.hasJoinedRoom && this.isCurrentlyConnected)) {
        return;
      }
      const message =
        'Não foi possível conectar ao Firebase Realtime Database (timeout de 12s). Verifique sua conexão.';
      this.emitConnectionInfo({
        connected: false,
        phaseLabel: 'Timeout de conexão',
        lastError: 'Timeout (12s)',
      });
      this.callbacks.onStatusChange('error', message);
    }, CONNECTION_TIMEOUT_MS);
  }

  private getRoomRef() {
    return this.db ? ref(this.db, `rooms/${this.roomCode}`) : null;
  }

  private getParticipantRef() {
    return this.db
      ? ref(this.db, `rooms/${this.roomCode}/participants/${this.localUserId}`)
      : null;
  }

  private async ensurePresence(): Promise<void> {
    if (
      this.destroyed ||
      this.kicked ||
      !this.hasJoinedRoom ||
      !this.lastKnownRoom ||
      this.lastKnownRoom.kicked?.[this.localUserId]
    ) {
      return;
    }
    const participantRef = this.getParticipantRef();
    if (!participantRef) return;

    await onDisconnect(participantRef).remove();
    await update(
      participantRef,
      stripUndefinedDeep({
        name: this.nickname,
        isHost: this.currentRole === 'host',
        ready: this.localReady,
        joinedAt: this.localJoinedAt,
      }),
    );
  }

  private cleanupListeners(): void {
    this.clearTimeoutTimer();
    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    this.unsubscribers = [];
  }

  private async runRoomTransactionWithRetry(
    updater: (current: unknown) => unknown,
    maxAttempts = 3,
  ): Promise<void> {
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed) return;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await runTransaction(roomRef, updater);
        return;
      } catch (err) {
        const isSetAbort = err instanceof Error && err.message === 'set';
        if (!isSetAbort || attempt >= maxAttempts || this.destroyed) {
          throw err;
        }
        await new Promise<void>((resolve) => {
          globalThis.setTimeout(resolve, 120 * attempt);
        });
      }
    }
  }

  private maybeResolveQuorumAfterChange(record: FirebaseRoomRecord): void {
    if (this.destroyed || this.autoResolveInFlight || record.mode !== 'page') {
      return;
    }
    const resolved = resolveUnanimousFirebaseTurn(record);
    if (resolved === record) return;

    const entries = getParticipantEntries(record.participants);
    const hostPresent = Boolean(record.participants?.[record.hostId]);
    const readySorted = entries
      .filter(([, p]) => p.ready !== false)
      .sort(([, a], [, b]) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));

    const shouldAct =
      this.localUserId === record.hostId ||
      (!hostPresent && readySorted[0]?.[0] === this.localUserId);

    if (!shouldAct) return;
    if (!this.getRoomRef()) return;

    this.autoResolveInFlight = true;
    void this.runRoomTransactionWithRetry((current) => {
      if (current === null) return current;
      if (typeof current !== 'object') return undefined;
      const room = current as FirebaseRoomRecord;
      const next = resolveUnanimousFirebaseTurn(room);
      return next === room ? undefined : next;
    })
      .catch(() => {
        // ignore transient transaction abort
      })
      .finally(() => {
        this.autoResolveInFlight = false;
      });
  }

  start(): void {
    if (this.destroyed || this.started) return;
    this.started = true;

    const configStatus = getFirebaseConfigStatus();
    if (!configStatus.configured) {
      const message =
        configStatus.errorMessage ?? 'Firebase Realtime Database não configurado.';
      this.emitConnectionInfo({
        connected: false,
        databaseConfigured: false,
        phaseLabel: 'Firebase não configurado',
        lastError: message,
      });
      this.callbacks.onStatusChange('error', message);
      return;
    }

    const db = getFirebaseDatabase();
    if (!db) {
      const message =
        getFirebaseInitError() ?? 'Não foi possível inicializar o Firebase.';
      this.emitConnectionInfo({
        connected: false,
        databaseConfigured: false,
        phaseLabel: 'Falha ao inicializar',
        lastError: message,
      });
      this.callbacks.onStatusChange('error', message);
      return;
    }

    this.db = db;
    this.hasJoinedRoom = false;
    this.isCurrentlyConnected = false;
    this.presenceNeedsSync = false;
    this.emitConnectionInfo({
      connected: false,
      databaseConfigured: true,
      phaseLabel: 'Conectando ao Firebase...',
      lastError: null,
    });
    this.callbacks.onStatusChange('connecting');
    this.startInitialTimeout();

    try {
      goOnline(db);
    } catch {
      // ignore if already online
    }

    this.bootstrapPromise = this.bootstrapRoom(db).finally(() => {
      this.bootstrapPromise = null;
    });
  }

  private async bootstrapRoom(db: Database): Promise<void> {
    const roomRef = ref(db, `rooms/${this.roomCode}`);
    const participantRef = ref(
      db,
      `rooms/${this.roomCode}/participants/${this.localUserId}`,
    );

    try {
      const snapshot = await get(roomRef);
      if (this.destroyed) return;

      const now = Date.now();
      if (snapshot.exists()) {
        const existingCheck = snapshot.val() as FirebaseRoomRecord;
        if (existingCheck?.kicked?.[this.localUserId]) {
          this.kicked = true;
          this.clearTimeoutTimer();
          const msg = `Você foi removido da sala ${this.roomCode} pelo Proprietário e não pode entrar novamente.`;
          this.emitConnectionInfo({
            connected: false,
            phaseLabel: 'Acesso removido',
            lastError: msg,
          });
          this.callbacks.onKicked?.(msg);
          return;
        }
      }

      if (this.currentRole === 'host') {
        if (!snapshot.exists()) {
          this.localJoinedAt = now;
          this.localReady = true;
          const initialRecord: FirebaseRoomRecord = {
            hostId: this.localUserId,
            createdAt: now,
            updatedAt: now,
            mode: 'page',
            currentPage: 1,
            totalPages: 0,
            activeEditionIndex: 0,
            turnEpoch: 0,
            lastTurnDirection: null,
            participants: {
              [this.localUserId]: {
                name: this.nickname,
                isHost: true,
                ready: this.localReady,
                vote: null,
                joinedAt: this.localJoinedAt,
              },
            },
          };
          await onDisconnect(participantRef).remove();
          await set(roomRef, stripUndefinedDeep(initialRecord));
          this.lastKnownRoom = initialRecord;
        } else {
          const existing = snapshot.val() as FirebaseRoomRecord;
          this.localJoinedAt = existing.participants?.[this.localUserId]?.joinedAt ?? now;
          this.localReady =
            existing.participants?.[this.localUserId]?.ready ?? !existing.source;
          const patch: Record<string, unknown> = {
            hostId: this.localUserId,
            updatedAt: now,
            [`participants/${this.localUserId}`]: {
              name: this.nickname,
              isHost: true,
              ready: this.localReady,
              vote: existing.participants?.[this.localUserId]?.vote ?? null,
              joinedAt: this.localJoinedAt,
            },
          };
          if (existing.hostId && existing.hostId !== this.localUserId && existing.participants?.[existing.hostId]) {
            patch[`participants/${existing.hostId}/isHost`] = false;
          }
          await onDisconnect(participantRef).remove();
          await update(roomRef, stripUndefinedDeep(patch));
          this.lastKnownRoom = {
            ...existing,
            hostId: this.localUserId,
          };
        }
      } else {
        if (!snapshot.exists()) {
          this.clearTimeoutTimer();
          const msg = `Sala ${this.roomCode} não encontrada. Verifique o código ou aguarde o Proprietário abri-la.`;
          this.emitConnectionInfo({
            connected: false,
            phaseLabel: 'Sala não encontrada',
            lastError: msg,
          });
          this.callbacks.onRoomNotFound?.();
          this.callbacks.onStatusChange('error', msg);
          return;
        }
        const existing = snapshot.val() as FirebaseRoomRecord;
        this.localJoinedAt = now;
        this.localReady = !existing.source;
        const guestRecord: FirebaseParticipantRecord = {
          name: this.nickname,
          isHost: false,
          ready: this.localReady,
          vote: null,
          joinedAt: this.localJoinedAt,
        };
        await onDisconnect(participantRef).remove();
        await set(participantRef, guestRecord);
        this.lastKnownRoom = existing;
      }

      if (this.destroyed) return;
      this.hasJoinedRoom = true;
      this.presenceNeedsSync = false;
      this.subscribeToRealtime(db);
      this.callbacks.onBootstrapComplete?.(Boolean(this.lastKnownRoom?.source));
    } catch (err) {
      if (this.destroyed) return;
      this.clearTimeoutTimer();
      const formatted = formatFirebaseError(err);
      this.emitConnectionInfo({
        connected: false,
        phaseLabel: 'Erro de conexão',
        lastError: formatted,
      });
      this.callbacks.onStatusChange('error', formatted);
    }
  }

  private subscribeToRealtime(db: Database): void {
    const roomRef = ref(db, `rooms/${this.roomCode}`);
    const connectedRef = ref(db, '.info/connected');

    const unsubConnected = onValue(connectedRef, (snap) => {
      if (this.destroyed) return;
      const connected = snap.val() === true;
      this.isCurrentlyConnected = connected;

      if (connected) {
        this.clearTimeoutTimer();
        if (this.presenceNeedsSync) {
          this.presenceNeedsSync = false;
          void this.ensurePresence().catch(() => {
            // ignore transient presence errors
          });
        }
        this.emitConnectionInfo({
          connected: true,
          phaseLabel: 'Conectado em tempo real',
          lastError: null,
        });
        this.callbacks.onStatusChange('connected');
      } else if (this.hasJoinedRoom) {
        this.presenceNeedsSync = true;
        this.emitConnectionInfo({
          connected: false,
          phaseLabel: 'Reconectando ao Firebase...',
        });
        this.callbacks.onStatusChange('reconnecting', 'Reconectando ao Firebase...');
      }
    });

    const unsubRoom = onValue(
      roomRef,
      (snap) => {
        if (this.destroyed) return;
        if (!snap.exists()) {
          if (this.currentRole === 'guest') {
            this.hasJoinedRoom = false;
            this.lastKnownRoom = null;
            this.callbacks.onRoomNotFound?.();
            this.emitConnectionInfo({
              connected: false,
              phaseLabel: 'Sala encerrada',
              lastError: `Sala ${this.roomCode} não está mais disponível.`,
            });
            this.callbacks.onStatusChange(
              'error',
              `Sala ${this.roomCode} não está mais disponível.`,
            );
          }
          return;
        }
        const record = snap.val() as FirebaseRoomRecord;
        if (record.kicked?.[this.localUserId] && record.hostId !== this.localUserId) {
          this.kicked = true;
          this.hasJoinedRoom = false;
          this.lastKnownRoom = record;
          this.cleanupListeners();
          const participantRef = this.getParticipantRef();
          if (participantRef) {
            void onDisconnect(participantRef)
              .cancel()
              .catch(() => {
                // ignore
              });
          }
          const msg = `Você foi removido da sala ${this.roomCode} pelo Proprietário.`;
          this.emitConnectionInfo({
            connected: false,
            phaseLabel: 'Removido da sala',
            lastError: msg,
          });
          this.callbacks.onKicked?.(msg);
          return;
        }

        const previousHostId = this.lastKnownRoom?.hostId ?? null;
        this.lastKnownRoom = record;

        if (record.hostId) {
          const derivedRole: RoomRole =
            record.hostId === this.localUserId ? 'host' : 'guest';
          const newHostName = record.participants?.[record.hostId]?.name;
          if (derivedRole !== this.currentRole) {
            this.currentRole = derivedRole;
            this.callbacks.onRoleChange?.(derivedRole, {
              previousHostId,
              newHostId: record.hostId,
              newHostName,
            });
          } else if (previousHostId && previousHostId !== record.hostId) {
            this.callbacks.onHostChanged?.({
              previousHostId,
              newHostId: record.hostId,
              newHostName,
            });
          }
        }

        const shared = firebaseRoomToSharedState(this.roomCode, record);
        this.callbacks.onStateSync?.(shared);
        this.callbacks.onChatMessages?.(firebaseMessagesToList(record.messages));
        this.maybeResolveQuorumAfterChange(record);
      },
      (err) => {
        if (this.destroyed) return;
        const formatted = formatFirebaseError(err);
        this.emitConnectionInfo({
          connected: false,
          phaseLabel: 'Erro ao sincronizar',
          lastError: formatted,
        });
        this.callbacks.onStatusChange('error', formatted);
      },
    );

    this.unsubscribers.push(unsubConnected, unsubRoom);
  }

  async setDocumentSource(params: SetDocumentSourceParams): Promise<void> {
    if (this.bootstrapPromise) {
      await this.bootstrapPromise;
    }
    const roomRef = this.getRoomRef();
    if (!roomRef || !this.db || this.destroyed) return;

    this.localReady = true;
    const now = Date.now();
    let currentParticipants = this.lastKnownRoom?.participants;
    let currentTurnEpoch = this.lastKnownRoom?.turnEpoch ?? 0;

    if (!currentParticipants) {
      const snap = await get(roomRef);
      if (this.destroyed) return;
      const val = snap.exists() ? (snap.val() as FirebaseRoomRecord | null) : null;
      currentParticipants = val?.participants;
      currentTurnEpoch = val?.turnEpoch ?? currentTurnEpoch;
    }

    const totalPages = params.source
      ? Math.max(0, Math.round(params.totalPages ?? params.source.totalPages ?? 0))
      : 0;
    const initialPage =
      totalPages > 0
        ? Math.min(Math.max(Math.round(params.initialPage ?? 1), 1), totalPages)
        : 1;
    const nextEditionIndex = params.source
      ? Math.max(0, Math.round(params.activeEditionIndex ?? 0))
      : 0;

    const patch: Record<string, unknown> = {
      source: params.source
        ? stripUndefinedDeep({ ...params.source, totalPages })
        : null,
      totalPages,
      currentPage: initialPage,
      activeEditionIndex: nextEditionIndex,
      mode: 'page',
      turnEpoch: currentTurnEpoch + 1,
      lastTurnDirection: null,
      updatedAt: now,
    };

    const entries = getParticipantEntries(currentParticipants);
    let hasLocal = false;
    for (const [uid] of entries) {
      if (uid === this.localUserId) {
        hasLocal = true;
      }
      patch[`participants/${uid}/vote`] = null;
      patch[`participants/${uid}/ready`] =
        !params.source || uid === this.localUserId
          ? true
          : (params.guestInitialReady ?? false);
    }

    if (!hasLocal) {
      patch[`participants/${this.localUserId}`] = stripUndefinedDeep({
        name: this.nickname,
        isHost: this.currentRole === 'host',
        ready: true,
        vote: null,
        joinedAt: this.localJoinedAt,
      });
    }

    await update(roomRef, patch);
  }

  async reportDocumentTotalPages(docId: string, totalPages: number): Promise<void> {
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed || totalPages <= 0) return;

    const current = this.lastKnownRoom;
    if (current) {
      if (!current.source) return;
      if (current.source.docId && current.source.docId !== docId) return;
      if (getEffectiveTotalPages(current) > 0) return;
    }

    const rounded = Math.round(totalPages);
    await update(roomRef, {
      totalPages: rounded,
      'source/totalPages': rounded,
      updatedAt: Date.now(),
    });
  }

  async setLocalReady(ready: boolean): Promise<void> {
    this.localReady = ready;
    if (!this.hasJoinedRoom || this.destroyed) return;
    const participantRef = this.getParticipantRef();
    if (!participantRef) return;

    await update(
      participantRef,
      ready ? { ready: true } : { ready: false, vote: null },
    );
  }

  async toggleVote(direction: VoteDirection): Promise<void> {
    if (!this.getRoomRef() || this.destroyed) return;

    await this.runRoomTransactionWithRetry((raw) => {
      if (raw === null) return raw;
      if (typeof raw !== 'object') return undefined;
      const current = raw as FirebaseRoomRecord;
      const next = applyVoteTransaction(current, this.localUserId, direction);
      return next === current ? undefined : next;
    });
  }

  async clearVote(): Promise<void> {
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed) return;

    await update(roomRef, {
      [`participants/${this.localUserId}/vote`]: null,
      updatedAt: Date.now(),
    });
  }

  async setReadingMode(mode: ReadingMode): Promise<void> {
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed) return;
    if (this.lastKnownRoom?.mode === mode) return;

    const patch: Record<string, unknown> = {
      mode,
      updatedAt: Date.now(),
    };
    for (const [uid] of getParticipantEntries(this.lastKnownRoom?.participants)) {
      patch[`participants/${uid}/vote`] = null;
    }
    await update(roomRef, patch);
  }

  async jumpToPage(page: number): Promise<void> {
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed) return;

    const now = Date.now();
    const current = this.lastKnownRoom;
    const participants = getParticipantEntries(current?.participants);
    const hasVotes = participants.some(([, p]) => p.vote != null);
    const totalPages = current ? getEffectiveTotalPages(current) : 0;

    if (totalPages <= 0) {
      if (current?.mode === 'page' && !hasVotes) return;
      const patch: Record<string, unknown> = {
        mode: 'page',
        updatedAt: now,
      };
      for (const [uid] of participants) {
        patch[`participants/${uid}/vote`] = null;
      }
      await update(roomRef, patch);
      return;
    }

    const clampedPage = Math.min(Math.max(Math.round(page), 1), totalPages);
    const changed = clampedPage !== current?.currentPage;
    if (!changed && current?.mode === 'page' && !hasVotes) return;

    const patch: Record<string, unknown> = {
      currentPage: clampedPage,
      mode: 'page',
      turnEpoch: changed
        ? (current?.turnEpoch ?? 0) + 1
        : (current?.turnEpoch ?? 0),
      lastTurnDirection: null,
      updatedAt: now,
    };
    for (const [uid] of participants) {
      patch[`participants/${uid}/vote`] = null;
    }
    await update(roomRef, patch);
  }

  async updateSourceTransferStatus(params: {
    docId: string;
    transferStatus: FileTransferStatus;
    fileTransferId?: string;
    chunkSize?: number;
    totalChunks?: number;
    sizeBytes?: number;
    totalPages?: number;
  }): Promise<void> {
    if (this.bootstrapPromise) {
      await this.bootstrapPromise;
    }
    const roomRef = this.getRoomRef();
    if (!roomRef || this.destroyed) return;

    const snap = await get(roomRef);
    if (!snap.exists() || this.destroyed) return;
    const current = snap.val() as FirebaseRoomRecord;
    if (!current?.source || current.source.docId !== params.docId) {
      return;
    }

    const patch: Record<string, unknown> = {
      'source/transferStatus': params.transferStatus,
      updatedAt: Date.now(),
    };
    if (params.fileTransferId !== undefined) {
      patch['source/fileTransferId'] = params.fileTransferId;
    }
    if (params.chunkSize !== undefined) {
      patch['source/chunkSize'] = params.chunkSize;
    }
    if (params.totalChunks !== undefined) {
      patch['source/totalChunks'] = params.totalChunks;
    }
    if (params.sizeBytes !== undefined) {
      patch['source/sizeBytes'] = params.sizeBytes;
    }
    if (typeof params.totalPages === 'number' && params.totalPages > 0) {
      const rounded = Math.round(params.totalPages);
      patch['source/totalPages'] = rounded;
      patch.totalPages = rounded;
    }

    await update(roomRef, patch);
  }

  async sendChatMessage(text: string): Promise<void> {
    if (!this.db || this.destroyed) return;
    const cleaned = text.trim().slice(0, MAX_CHAT_LENGTH);
    if (!cleaned) return;

    const messagesRef = ref(this.db, `rooms/${this.roomCode}/messages`);
    const newMsgRef = push(messagesRef);
    const message: ChatMessage = {
      id: newMsgRef.key || `msg-${Date.now()}`,
      senderId: this.localUserId,
      senderNickname: this.nickname,
      text: cleaned,
      timestamp: Date.now(),
    };
    await set(newMsgRef, message);
  }

  async kickParticipant(
    targetUserId: string,
  ): Promise<{ ok: boolean; nickname?: string; error?: string }> {
    const roomRef = this.getRoomRef();
    const cleanedTargetId = targetUserId.trim();
    if (!roomRef || this.destroyed || this.kicked) {
      return { ok: false, error: 'Sessão indisponível no momento.' };
    }
    if (
      this.currentRole !== 'host' ||
      this.lastKnownRoom?.hostId !== this.localUserId
    ) {
      return { ok: false, error: 'Apenas o Proprietário pode expulsar participantes.' };
    }
    if (!cleanedTargetId || cleanedTargetId === this.localUserId) {
      return { ok: false, error: 'Não é possível expulsar você mesmo.' };
    }
    const target = this.lastKnownRoom?.participants?.[cleanedTargetId];
    if (!target) {
      return { ok: false, error: 'Participante não encontrado na sala.' };
    }

    const targetName = (target.name || 'Leitor').trim();
    const now = Date.now();
    await update(roomRef, {
      [`participants/${cleanedTargetId}`]: null,
      [`kicked/${cleanedTargetId}`]: {
        name: targetName,
        kickedAt: now,
        kickedBy: this.localUserId,
      },
      updatedAt: now,
    });
    return { ok: true, nickname: targetName };
  }

  async unbanParticipant(
    targetUserId: string,
  ): Promise<{ ok: boolean; nickname?: string; error?: string }> {
    const roomRef = this.getRoomRef();
    const cleanedTargetId = targetUserId.trim();
    if (!roomRef || this.destroyed || this.kicked) {
      return { ok: false, error: 'Sessão indisponível no momento.' };
    }
    if (
      this.currentRole !== 'host' ||
      this.lastKnownRoom?.hostId !== this.localUserId
    ) {
      return { ok: false, error: 'Apenas o Proprietário pode desbloquear participantes.' };
    }
    if (!cleanedTargetId) {
      return { ok: false, error: 'Participante inválido.' };
    }
    const entry = this.lastKnownRoom?.kicked?.[cleanedTargetId];
    if (!entry) {
      return { ok: false, error: 'Registro não encontrado na lista de removidos.' };
    }

    await update(roomRef, {
      [`kicked/${cleanedTargetId}`]: null,
      updatedAt: Date.now(),
    });
    return { ok: true, nickname: (entry.name || 'Leitor').trim() };
  }

  async transferLeadership(
    targetUserId: string,
  ): Promise<{ ok: boolean; nickname?: string; error?: string }> {
    const roomRef = this.getRoomRef();
    const cleanedTargetId = targetUserId.trim();
    if (!roomRef || this.destroyed || this.kicked) {
      return { ok: false, error: 'Sessão indisponível no momento.' };
    }
    if (
      this.currentRole !== 'host' ||
      this.lastKnownRoom?.hostId !== this.localUserId
    ) {
      return { ok: false, error: 'Apenas o Proprietário pode transferir a liderança.' };
    }
    if (!cleanedTargetId || cleanedTargetId === this.localUserId) {
      return { ok: false, error: 'Escolha outro participante para receber a liderança.' };
    }
    const target = this.lastKnownRoom?.participants?.[cleanedTargetId];
    if (!target) {
      return { ok: false, error: 'Participante não encontrado na sala.' };
    }

    const targetName = (target.name || 'Leitor').trim();
    const now = Date.now();
    const patch: Record<string, unknown> = {
      hostId: cleanedTargetId,
      [`participants/${this.localUserId}/isHost`]: false,
      [`participants/${cleanedTargetId}/isHost`]: true,
      updatedAt: now,
    };
    for (const [uid, p] of getParticipantEntries(this.lastKnownRoom?.participants)) {
      if (uid !== cleanedTargetId && uid !== this.localUserId && p.isHost) {
        patch[`participants/${uid}/isHost`] = false;
      }
    }
    await update(roomRef, patch);
    return { ok: true, nickname: targetName };
  }

  reconnect(): void {
    if (this.destroyed || this.kicked || !this.db) return;
    try {
      goOnline(this.db);
    } catch {
      // ignore
    }
    if (!this.hasJoinedRoom) {
      this.cleanupListeners();
      this.started = false;
      this.start();
      return;
    }
    if (this.isCurrentlyConnected) {
      const participantRef = this.getParticipantRef();
      const existing = this.lastKnownRoom?.participants?.[this.localUserId];
      if (
        participantRef &&
        existing &&
        existing.name === this.nickname &&
        existing.isHost === (this.currentRole === 'host') &&
        existing.ready === this.localReady
      ) {
        void onDisconnect(participantRef)
          .remove()
          .catch(() => {
            // ignore
          });
        return;
      }
      this.presenceNeedsSync = true;
      void this.ensurePresence().catch(() => {
        // ignore
      });
    }
  }

  forceReconnect(): void {
    if (this.destroyed || this.kicked) return;
    this.cleanupListeners();
    this.started = false;
    this.start();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cleanupListeners();

    const participantRef = this.getParticipantRef();
    if (participantRef) {
      void onDisconnect(participantRef)
        .cancel()
        .catch(() => {
          // ignore
        });
      if (!this.kicked) {
        void remove(participantRef).catch(() => {
          // ignore
        });
      }
    }
  }
}

export function createFirebaseRoomSession(
  options: FirebaseRoomSessionOptions,
): FirebaseRoomSession {
  return new FirebaseRoomSession(options);
}
