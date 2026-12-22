import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirebaseRoomRecord } from '@/types/room';

const {
  mockDb,
  callOrder,
  mockSnapshots,
  valueListeners,
  mockRef,
  mockGet,
  mockSet,
  mockUpdate,
  mockRemove,
  mockOnDisconnectCancel,
  mockOnDisconnect,
  mockOnValue,
  mockRunTransaction,
  mockPush,
  mockGoOnline,
} = vi.hoisted(() => {
  const mockDb = { __mockDb: true };
  const callOrder: string[] = [];
  const mockSnapshots = new Map<string, { exists: () => boolean; val: () => unknown }>();
  const valueListeners = new Map<
    string,
    Array<(snap: { exists: () => boolean; val: () => unknown }) => void>
  >();

  const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
  const mockGet = vi.fn(async (target: { path: string }) => {
    callOrder.push(`get:${target.path}`);
    return (
      mockSnapshots.get(target.path) ?? {
        exists: () => false,
        val: () => null,
      }
    );
  });
  const mockSet = vi.fn(async (target: { path: string }, value: unknown) => {
    callOrder.push(`set:${target.path}`);
    mockSnapshots.set(target.path, {
      exists: () => value !== null && value !== undefined,
      val: () => value,
    });
  });
  const mockUpdate = vi.fn(async (target: { path: string }, value: unknown) => {
    callOrder.push(`update:${target.path}`);
    if (value && typeof value === 'object') {
      const existingSnap = mockSnapshots.get(target.path);
      const base =
        existingSnap?.exists() &&
        existingSnap.val() &&
        typeof existingSnap.val() === 'object'
          ? JSON.parse(JSON.stringify(existingSnap.val()))
          : {};
      for (const [rawKey, entry] of Object.entries(value as Record<string, unknown>)) {
        const parts = rawKey.split('/');
        let cursor = base as Record<string, unknown>;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const part = parts[i];
          if (!cursor[part] || typeof cursor[part] !== 'object') {
            cursor[part] = {};
          }
          cursor = cursor[part] as Record<string, unknown>;
        }
        const leaf = parts[parts.length - 1];
        if (entry === null) {
          delete cursor[leaf];
        } else {
          cursor[leaf] = entry;
        }
      }
      mockSnapshots.set(target.path, {
        exists: () => true,
        val: () => base,
      });
    }
    return value;
  });
  const mockRemove = vi.fn(async (target: { path: string }) => {
    callOrder.push(`remove:${target.path}`);
  });
  const mockOnDisconnectRemove = vi.fn(async () => {});
  const mockOnDisconnectCancel = vi.fn(async () => {});
  const mockOnDisconnect = vi.fn((target: { path: string }) => ({
    remove: async () => {
      callOrder.push(`onDisconnect.remove:${target.path}`);
      return mockOnDisconnectRemove();
    },
    cancel: async () => {
      callOrder.push(`onDisconnect.cancel:${target.path}`);
      return mockOnDisconnectCancel();
    },
  }));
  const mockOnValue = vi.fn(
    (
      target: { path: string },
      callback: (snap: { exists: () => boolean; val: () => unknown }) => void,
    ) => {
      const existing = valueListeners.get(target.path) ?? [];
      existing.push(callback);
      valueListeners.set(target.path, existing);
      return () => {
        const list = valueListeners.get(target.path);
        if (!list) return;
        const idx = list.indexOf(callback);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
  );
  const mockRunTransaction = vi.fn(
    async (
      target: { path: string },
      updater: (current: unknown) => unknown,
    ) => {
      callOrder.push(`transaction:${target.path}`);
      const currentSnap = mockSnapshots.get(target.path);
      const currentVal = currentSnap?.exists() ? currentSnap.val() : null;
      const nextVal = updater(currentVal);
      if (nextVal === undefined) {
        return { committed: false, snapshot: currentSnap };
      }
      const nextSnap = {
        exists: () => nextVal !== null && nextVal !== undefined,
        val: () => nextVal,
      };
      mockSnapshots.set(target.path, nextSnap);
      return { committed: true, snapshot: nextSnap };
    },
  );
  const mockPush = vi.fn((target: { path: string }) => ({
    path: `${target.path}/msg-1`,
    key: 'msg-1',
  }));
  const mockGoOnline = vi.fn();

  return {
    mockDb,
    callOrder,
    mockSnapshots,
    valueListeners,
    mockRef,
    mockGet,
    mockSet,
    mockUpdate,
    mockRemove,
    mockOnDisconnectRemove,
    mockOnDisconnectCancel,
    mockOnDisconnect,
    mockOnValue,
    mockRunTransaction,
    mockPush,
    mockGoOnline,
  };
});

vi.mock('firebase/database', () => ({
  getDatabase: vi.fn(() => mockDb),
  ref: mockRef,
  get: mockGet,
  set: mockSet,
  update: mockUpdate,
  remove: mockRemove,
  onDisconnect: mockOnDisconnect,
  onValue: mockOnValue,
  runTransaction: mockRunTransaction,
  push: mockPush,
  goOnline: mockGoOnline,
}));

vi.mock('@/services/firebase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/firebase')>();
  return {
    ...actual,
    getFirebaseConfigStatus: (
      override?: Parameters<typeof actual.getFirebaseConfigStatus>[0],
    ) =>
      override
        ? actual.getFirebaseConfigStatus(override)
        : { configured: true, missingVars: [], errorMessage: null },
    getFirebaseDatabase: () => mockDb,
    getFirebaseInitError: () => null,
  };
});

import { getFirebaseConfigStatus } from '@/services/firebase';
import {
  applyVoteTransaction,
  createFirebaseRoomSession,
  firebaseRoomToSharedState,
  normalizePlaylist,
  resolveUnanimousFirebaseTurn,
  stripUndefinedDeep,
} from '@/services/firebaseRoom';

const full = {
  apiKey: 'k',
  authDomain: 'a',
  databaseURL: 'https://x-default-rtdb.firebaseio.com',
  projectId: 'p',
  appId: 'i',
};

function room(extra: Partial<FirebaseRoomRecord> = {}): FirebaseRoomRecord {
  return {
    hostId: 'h',
    createdAt: 1,
    updatedAt: 1,
    mode: 'page',
    currentPage: 1,
    totalPages: 10,
    activeEditionIndex: 0,
    participants: {
      h: { name: 'Host', isHost: true, ready: true, vote: null, joinedAt: 1 },
      g: { name: 'Guest', isHost: false, ready: true, vote: null, joinedAt: 2 },
    },
    ...extra,
  } as FirebaseRoomRecord;
}

function emitValue(path: string, value: unknown): void {
  const listeners = valueListeners.get(path) ?? [];
  const snap = {
    exists: () => value !== null && value !== undefined,
    val: () => value,
  };
  for (const cb of [...listeners]) {
    cb(snap);
  }
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  callOrder.length = 0;
  mockSnapshots.clear();
  valueListeners.clear();
  vi.clearAllMocks();
});

describe('firebase config', () => {
  it('detects configured / missing / malformed', () => {
    expect(getFirebaseConfigStatus(full).configured).toBe(true);
    const missing = getFirebaseConfigStatus({ ...full, databaseURL: '' });
    expect(missing.configured).toBe(false);
    expect(missing.missingVars).toContain('VITE_FIREBASE_DATABASE_URL');
    expect(getFirebaseConfigStatus({ ...full, databaseURL: 'foo' }).configured).toBe(false);
  });
});

describe('firebaseRoom helpers', () => {
  it('strips undefined deeply', () => {
    expect(stripUndefinedDeep({ a: 1, b: undefined, c: { d: undefined } })).toEqual({ a: 1, c: {} });
  });

  it('normalizes playlists from arrays or numeric-keyed objects', () => {
    const fromObject = normalizePlaylist({
      0: { id: 'a', name: '#1.pdf', size: 10 },
      1: { id: 'b', name: '#2.pdf', size: 20 },
      2: null,
    });
    expect(fromObject).toEqual([
      { id: 'a', name: '#1.pdf', size: 10 },
      { id: 'b', name: '#2.pdf', size: 20 },
    ]);

    const shared = firebaseRoomToSharedState(
      'duo-9999',
      room({
        source: {
          type: 'drive-folder',
          driveFolderId: 'F',
          playlist: {
            0: { id: 'a', name: '#1.pdf', size: 10 },
            1: { id: 'b', name: '#2.pdf', size: 20 },
          } as unknown as NonNullable<FirebaseRoomRecord['source']>['playlist'],
        },
      }),
    );
    expect(shared.playlist).toHaveLength(2);
    expect(shared.playlist[1].name).toBe('#2.pdf');
  });

  it('requires unanimous votes', () => {
    const r1 = applyVoteTransaction(room(), 'h', 'next', 5)!;
    expect(r1.currentPage).toBe(1);
    const r2 = applyVoteTransaction(r1, 'g', 'next', 6)!;
    expect(r2.currentPage).toBe(2);
    expect(r2.participants!.h.vote).toBeNull();
  });

  it('excludes not-ready participants from quorum', () => {
    const base = room();
    base.participants!.g.ready = false;
    expect(applyVoteTransaction(base, 'h', 'next')!.currentPage).toBe(2);
  });

  it('resolves quorum immediately after a non-voting participant leaves', () => {
    const base = room();
    base.participants!.h.vote = 'next';
    delete base.participants!.g;
    const resolved = resolveUnanimousFirebaseTurn(base, 42);
    expect(resolved.currentPage).toBe(2);
    expect(resolved.participants!.h.vote).toBeNull();
    expect(resolved.turnEpoch).toBe(1);
  });

  it('advances edition at end of drive-folder playlist item', () => {
    const r = room({
      currentPage: 10,
      source: {
        type: 'drive-folder',
        driveFolderId: 'F',
        playlist: [
          { id: 'a', name: '#1.pdf', size: 1 },
          { id: 'b', name: '#2.pdf', size: 1 },
        ],
      } as FirebaseRoomRecord['source'],
    });
    r.participants!.g.ready = false;
    const next = applyVoteTransaction(r, 'h', 'next')!;
    expect(next.activeEditionIndex).toBe(1);
    expect(next.currentPage).toBe(1);
    expect(next.source?.driveFileId).toBe('b');
    expect(next.participants!.h.ready).toBe(false);
  });

  it('advances edition at end of local-sync playlist item and clears driveFileId and transfer metadata', () => {
    const r = room({
      currentPage: 10,
      source: {
        type: 'local-sync',
        driveFileId: 'should-clear',
        fileName: 'cap1.cbz',
        docId: 'local-ed-1-cap1.cbz',
        fileTransferId: 'f-old',
        chunkSize: 384 * 1024,
        totalChunks: 4,
        transferStatus: 'ready',
        playlist: [
          { name: 'cap1.cbz', size: 100 },
          { name: 'cap2.cbz', size: 200 },
        ],
      },
    });
    r.participants!.g.ready = false;
    const next = applyVoteTransaction(r, 'h', 'next', 99)!;
    expect(next.activeEditionIndex).toBe(1);
    expect(next.currentPage).toBe(1);
    expect(next.source?.driveFileId).toBeUndefined();
    expect(next.source?.fileTransferId).toBeUndefined();
    expect(next.source?.chunkSize).toBeUndefined();
    expect(next.source?.totalChunks).toBeUndefined();
    expect(next.source?.transferStatus).toBe('uploading');
    expect(next.source?.docId).toBe('local-ed-2-cap2.cbz');
    expect(next.source?.fileName).toBe('cap2.cbz');
    expect(next.participants!.h.ready).toBe(false);
    expect(next.participants!.g.ready).toBe(false);
  });

  it('maps record to shared state including local-sync transfer metadata', () => {
    const s = firebaseRoomToSharedState(' duo-1234 ', room({
      source: {
        type: 'local-sync',
        fileName: 'x.cbz',
        playlist: [],
        fileTransferId: 'f-abc',
        chunkSize: 1024,
        totalChunks: 3,
        transferStatus: 'ready',
      } as FirebaseRoomRecord['source'],
    }));
    expect(s.roomCode).toBe('DUO-1234');
    expect(s.participants[0].isHost).toBe(true);
    expect(s.activeDocument?.source).toBe('local');
    expect(s.activeDocument?.format).toBe('cbz');
    expect(s.activeDocument?.fileTransferId).toBe('f-abc');
    expect(s.activeDocument?.chunkSize).toBe(1024);
    expect(s.activeDocument?.totalChunks).toBe(3);
    expect(s.activeDocument?.transferStatus).toBe('ready');
  });
});

describe('FirebaseRoomSession lifecycle', () => {
  it('host creates new room with normalized code, registers onDisconnect before set, and invokes onBootstrapComplete(false)', async () => {
    const onStatusChange = vi.fn();
    const onBootstrapComplete = vi.fn();

    const session = createFirebaseRoomSession({
      roomCode: ' duo-4821 ',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange, onBootstrapComplete },
    });

    session.start();
    await flushAsync();

    const onDisconnectIdx = callOrder.indexOf(
      'onDisconnect.remove:rooms/DUO-4821/participants/u-host',
    );
    const setIdx = callOrder.indexOf('set:rooms/DUO-4821');
    expect(onDisconnectIdx).toBeGreaterThanOrEqual(0);
    expect(setIdx).toBeGreaterThan(onDisconnectIdx);
    expect(onBootstrapComplete).toHaveBeenCalledWith(false);
    expect(session.roomCode).toBe('DUO-4821');

    session.destroy();
  });

  it('host rejoins existing room with source using update and invokes onBootstrapComplete(true)', async () => {
    const existing = room({
      hostId: 'old-host',
      source: {
        type: 'drive-file',
        driveFileId: 'file-1',
        fileName: 'hq.pdf',
      },
      participants: {
        'old-host': { name: 'Old', isHost: true, ready: true, vote: null, joinedAt: 1 },
      },
    });
    mockSnapshots.set('rooms/DUO-4821', {
      exists: () => true,
      val: () => existing,
    });

    const onBootstrapComplete = vi.fn();
    const session = createFirebaseRoomSession({
      roomCode: 'duo-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn(), onBootstrapComplete },
    });

    session.start();
    await flushAsync();

    expect(mockSet).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'rooms/DUO-4821' },
      expect.objectContaining({
        hostId: 'u-host',
        'participants/old-host/isHost': false,
      }),
    );
    expect(onBootstrapComplete).toHaveBeenCalledWith(true);

    session.destroy();
  });

  it('guest joining nonexistent room triggers onRoomNotFound and error status', async () => {
    const onStatusChange = vi.fn();
    const onRoomNotFound = vi.fn();

    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4040',
      role: 'guest',
      nickname: 'Lucas',
      localUserId: 'u-guest',
      callbacks: { onStatusChange, onRoomNotFound },
    });

    session.start();
    await flushAsync();

    expect(onRoomNotFound).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('DUO-4040'),
    );

    session.destroy();
  });

  it('guest registers onDisconnect before set, connects, marks ready, and restores presence with ready:true on reconnect', async () => {
    const existing = room({
      source: {
        type: 'drive-file',
        driveFileId: 'file-1',
        fileName: 'hq.pdf',
      },
    });
    mockSnapshots.set('rooms/DUO-4821', {
      exists: () => true,
      val: () => existing,
    });

    const onStatusChange = vi.fn();
    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'guest',
      nickname: 'Lucas',
      localUserId: 'u-guest',
      callbacks: { onStatusChange },
    });

    session.start();
    await flushAsync();

    const initialDisconnectIdx = callOrder.indexOf(
      'onDisconnect.remove:rooms/DUO-4821/participants/u-guest',
    );
    const initialSetIdx = callOrder.indexOf(
      'set:rooms/DUO-4821/participants/u-guest',
    );
    expect(initialDisconnectIdx).toBeGreaterThanOrEqual(0);
    expect(initialSetIdx).toBeGreaterThan(initialDisconnectIdx);

    emitValue('.info/connected', true);
    expect(onStatusChange).toHaveBeenLastCalledWith('connected');

    emitValue('rooms/DUO-4821', {
      ...existing,
      participants: {
        ...existing.participants,
        'u-guest': { name: 'Lucas', isHost: false, ready: false, vote: null, joinedAt: 10 },
      },
    });
    await session.setLocalReady(true);

    callOrder.length = 0;
    mockUpdate.mockClear();

    emitValue('.info/connected', false);
    expect(onStatusChange).toHaveBeenLastCalledWith(
      'reconnecting',
      'Reconectando ao Firebase...',
    );

    emitValue('.info/connected', true);
    await flushAsync();

    const reconnectDisconnectIdx = callOrder.indexOf(
      'onDisconnect.remove:rooms/DUO-4821/participants/u-guest',
    );
    const reconnectUpdateIdx = callOrder.indexOf(
      'update:rooms/DUO-4821/participants/u-guest',
    );
    expect(reconnectDisconnectIdx).toBeGreaterThanOrEqual(0);
    expect(reconnectUpdateIdx).toBeGreaterThan(reconnectDisconnectIdx);
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'rooms/DUO-4821/participants/u-guest' },
      expect.objectContaining({ ready: true }),
    );

    session.destroy();
  });

  it('sendChatMessage trims and writes to rooms/{code}/messages', async () => {
    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();

    await session.sendChatMessage('  oi  ');

    expect(mockPush).toHaveBeenCalledWith({ path: 'rooms/DUO-4821/messages' });
    expect(mockSet).toHaveBeenCalledWith(
      { path: 'rooms/DUO-4821/messages/msg-1', key: 'msg-1' },
      expect.objectContaining({
        id: 'msg-1',
        senderId: 'u-host',
        senderNickname: 'Ana',
        text: 'oi',
      }),
    );

    session.destroy();
  });

  it('destroy cancels onDisconnect and removes only the participant node', async () => {
    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();
    callOrder.length = 0;

    session.destroy();
    await flushAsync();

    expect(mockOnDisconnectCancel).toHaveBeenCalledTimes(1);
    expect(mockRemove).toHaveBeenCalledWith({
      path: 'rooms/DUO-4821/participants/u-host',
    });
    expect(mockRemove).not.toHaveBeenCalledWith({ path: 'rooms/DUO-4821' });
  });

  it('updateSourceTransferStatus updates matching docId and ignores stale docId', async () => {
    mockSnapshots.set('rooms/DUO-4821', {
      exists: () => true,
      val: () =>
        room({
          source: {
            type: 'local-sync',
            docId: 'local-ed-2-hq.cbz',
            fileName: 'hq.cbz',
            transferStatus: 'uploading',
          },
        }),
    });

    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();

    await session.updateSourceTransferStatus({
      docId: 'local-ed-1-old.cbz',
      transferStatus: 'error',
    });
    expect(
      (mockSnapshots.get('rooms/DUO-4821')?.val() as FirebaseRoomRecord).source
        ?.transferStatus,
    ).toBe('uploading');

    await session.updateSourceTransferStatus({
      docId: 'local-ed-2-hq.cbz',
      transferStatus: 'ready',
      fileTransferId: 'f-new',
      chunkSize: 1024,
      totalChunks: 4,
      sizeBytes: 3500,
      totalPages: 22,
    });
    const updated = mockSnapshots.get('rooms/DUO-4821')?.val() as FirebaseRoomRecord;
    expect(updated.source?.transferStatus).toBe('ready');
    expect(updated.source?.fileTransferId).toBe('f-new');
    expect(updated.source?.chunkSize).toBe(1024);
    expect(updated.source?.totalChunks).toBe(4);
    expect(updated.totalPages).toBe(22);

    session.destroy();
  });

  it('setDocumentSource uses update() instead of runTransaction()', async () => {
    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();
    mockUpdate.mockClear();
    mockRunTransaction.mockClear();

    await session.setDocumentSource({
      source: {
        type: 'drive-file',
        driveFileId: 'drive-1',
        docId: 'drive-1-ed-1',
        fileName: 'hq.pdf',
        mimeType: 'application/pdf',
        totalPages: 18,
      },
      initialPage: 1,
      totalPages: 18,
    });

    expect(mockRunTransaction).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'rooms/DUO-4821' },
      expect.objectContaining({
        totalPages: 18,
        currentPage: 1,
        mode: 'page',
      }),
    );

    session.destroy();
  });

  it('setLocalReady updates only the participant path without runTransaction()', async () => {
    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();
    mockUpdate.mockClear();
    mockRunTransaction.mockClear();

    await session.setLocalReady(false);

    expect(mockRunTransaction).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: 'rooms/DUO-4821/participants/u-host' },
      { ready: false, vote: null },
    );

    session.destroy();
  });

  it('toggleVote automatically retries once when Firebase throws Error("set")', async () => {
    mockSnapshots.set('rooms/DUO-4821', {
      exists: () => true,
      val: () =>
        room({
          participants: {
            'u-host': { name: 'Ana', isHost: true, ready: true, vote: null, joinedAt: 1 },
            'u-guest': { name: 'Lucas', isHost: false, ready: true, vote: null, joinedAt: 2 },
          },
        }),
    });

    const session = createFirebaseRoomSession({
      roomCode: 'DUO-4821',
      role: 'host',
      nickname: 'Ana',
      localUserId: 'u-host',
      callbacks: { onStatusChange: vi.fn() },
    });

    session.start();
    await flushAsync();

    mockRunTransaction.mockRejectedValueOnce(new Error('set'));

    await session.toggleVote('next');

    expect(mockRunTransaction).toHaveBeenCalledTimes(2);
    const updated = mockSnapshots.get('rooms/DUO-4821')?.val() as FirebaseRoomRecord;
    expect(updated.participants?.['u-host']?.vote).toBe('next');

    session.destroy();
  });
});
