import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockDb,
  store,
  callOrder,
  mockRef,
  mockGet,
  mockSet,
  mockRemove,
  setGetHook,
  setSetHook,
} = vi.hoisted(() => {
  const mockDb = { __mockDb: true };
  const store = new Map<string, unknown>();
  const callOrder: string[] = [];
  let getHook: ((path: string) => Promise<void> | void) | null = null;
  let setHook: ((path: string, value: unknown) => Promise<void> | void) | null = null;

  const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
  const mockRemove = vi.fn(async (target: { path: string }) => {
    callOrder.push(`remove:${target.path}`);
    const prefix = `${target.path}/`;
    for (const key of Array.from(store.keys())) {
      if (key === target.path || key.startsWith(prefix)) {
        store.delete(key);
      }
    }
  });
  const mockSet = vi.fn(async (target: { path: string }, value: unknown) => {
    callOrder.push(`set:${target.path}`);
    if (setHook) {
      await setHook(target.path, value);
    }
    store.set(target.path, value);
  });
  const mockGet = vi.fn(async (target: { path: string }) => {
    callOrder.push(`get:${target.path}`);
    if (getHook) {
      await getHook(target.path);
    }
    const exists = store.has(target.path);
    return {
      exists: () => exists,
      val: () => (exists ? store.get(target.path) : null),
    };
  });

  return {
    mockDb,
    store,
    callOrder,
    mockRef,
    mockGet,
    mockSet,
    mockRemove,
    setGetHook: (fn: typeof getHook) => {
      getHook = fn;
    },
    setSetHook: (fn: typeof setHook) => {
      setHook = fn;
    },
  };
});

vi.mock('firebase/database', () => ({
  getDatabase: vi.fn(() => mockDb),
  ref: mockRef,
  get: mockGet,
  set: mockSet,
  remove: mockRemove,
}));

vi.mock('@/services/firebase', () => ({
  getFirebaseDatabase: () => mockDb,
  getFirebaseInitError: () => null,
}));

import {
  base64ToUint8Array,
  clearRoomSharedFiles,
  downloadRoomFile,
  getRoomFileChunkPath,
  getRoomFileMetaPath,
  getRoomFilesRootPath,
  MAX_SHARED_FILE_BYTES,
  uint8ArrayToBase64,
  uploadRoomFile,
} from '@/services/firebaseFileTransfer';

beforeEach(() => {
  store.clear();
  callOrder.length = 0;
  setGetHook(null);
  setSetHook(null);
  vi.clearAllMocks();
});

describe('firebaseFileTransfer helpers', () => {
  it('normalizes room codes in file paths', () => {
    expect(getRoomFilesRootPath(' duo-4821 ')).toBe('rooms/DUO-4821__FILES');
    expect(getRoomFileMetaPath('duo-4821')).toBe('rooms/DUO-4821__FILES/meta');
    expect(getRoomFileChunkPath('duo-4821', 'f-1', 2)).toBe(
      'rooms/DUO-4821__FILES/chunks/f-1/2',
    );
  });

  it('roundtrips empty, byte range 0..255, and >100KB buffers via base64', () => {
    expect(base64ToUint8Array(uint8ArrayToBase64(new Uint8Array(0)))).toEqual(
      new Uint8Array(0),
    );

    const allBytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) allBytes[i] = i;
    expect(base64ToUint8Array(uint8ArrayToBase64(allBytes))).toEqual(allBytes);

    const large = new Uint8Array(110 * 1024);
    for (let i = 0; i < large.length; i += 1) {
      large[i] = (i * 31 + 17) & 0xff;
    }
    expect(base64ToUint8Array(uint8ArrayToBase64(large))).toEqual(large);
  });
});

describe('uploadRoomFile & downloadRoomFile', () => {
  it('rejects empty files and files exceeding MAX_SHARED_FILE_BYTES', async () => {
    await expect(
      uploadRoomFile({
        roomCode: 'DUO-4821',
        transferId: 'f-empty',
        docId: 'd-1',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        bytes: new Uint8Array(0),
      }),
    ).rejects.toThrow(/vazio/i);

    const oversized = { byteLength: MAX_SHARED_FILE_BYTES + 1 } as Uint8Array;
    await expect(
      uploadRoomFile({
        roomCode: 'DUO-4821',
        transferId: 'f-big',
        docId: 'd-1',
        fileName: 'big.pdf',
        mimeType: 'application/pdf',
        bytes: oversized,
      }),
    ).rejects.toThrow(/Google Drive/);
  });

  it('uploads and downloads chunks roundtrip identically and clears old files first', async () => {
    store.set('rooms/DUO-4821__FILES/chunks/old/0', 'old-data');

    const payload = new Uint8Array(4500);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 13 + 7) & 0xff;
    }

    const uploadPercents: number[] = [];
    const result = await uploadRoomFile({
      roomCode: ' duo-4821 ',
      transferId: 'f-test',
      docId: 'local-ed-1-hq.cbz',
      fileName: 'hq.cbz',
      mimeType: 'application/vnd.comicbook+zip',
      bytes: payload,
      chunkSize: 1024,
      onProgress: (p) => uploadPercents.push(p.percent),
    });

    expect(result).toEqual({
      transferId: 'f-test',
      sizeBytes: 4500,
      chunkSize: 1024,
      totalChunks: 5,
    });
    expect(callOrder[0]).toBe('remove:rooms/DUO-4821__FILES');
    expect(store.has('rooms/DUO-4821__FILES/chunks/old/0')).toBe(false);
    for (let i = 0; i < 5; i += 1) {
      expect(store.has(`rooms/DUO-4821__FILES/chunks/f-test/${i}`)).toBe(true);
    }
    expect(store.get('rooms/DUO-4821__FILES/meta')).toEqual(
      expect.objectContaining({
        status: 'ready',
        uploadedChunks: 5,
        totalChunks: 5,
        sizeBytes: 4500,
      }),
    );
    expect(uploadPercents[uploadPercents.length - 1]).toBe(100);

    const downloadPercents: number[] = [];
    const downloaded = await downloadRoomFile({
      roomCode: 'duo-4821',
      transferId: 'f-test',
      totalBytes: 4500,
      chunkSize: 1024,
      totalChunks: 5,
      onProgress: (p) => downloadPercents.push(p.percent),
    });

    expect(new Uint8Array(downloaded)).toEqual(payload);
    expect(downloadPercents[downloadPercents.length - 1]).toBe(100);
  });

  it('retries transient chunk write and read errors', async () => {
    let writeFailures = 1;
    setSetHook((path) => {
      if (path.endsWith('/chunks/f-retry/0') && writeFailures > 0) {
        writeFailures -= 1;
        throw new Error('network blip');
      }
    });

    const data = new Uint8Array([1, 2, 3, 4, 5]);
    await uploadRoomFile({
      roomCode: 'DUO-1111',
      transferId: 'f-retry',
      docId: 'd-1',
      fileName: 't.pdf',
      mimeType: 'application/pdf',
      bytes: data,
      chunkSize: 1024,
    });
    expect(writeFailures).toBe(0);

    let readFailures = 1;
    setGetHook((path) => {
      if (path.endsWith('/chunks/f-retry/0') && readFailures > 0) {
        readFailures -= 1;
        throw new Error('temporary read error');
      }
    });

    const downloaded = await downloadRoomFile({
      roomCode: 'DUO-1111',
      transferId: 'f-retry',
      totalBytes: 5,
      chunkSize: 1024,
      totalChunks: 1,
    });
    expect(readFailures).toBe(0);
    expect(new Uint8Array(downloaded)).toEqual(data);
  });

  it('fails immediately on PERMISSION_DENIED without retrying', async () => {
    let attempts = 0;
    setSetHook((path) => {
      if (path.includes('/chunks/')) {
        attempts += 1;
        throw new Error('PERMISSION_DENIED: Permission denied');
      }
    });

    await expect(
      uploadRoomFile({
        roomCode: 'DUO-2222',
        transferId: 'f-denied',
        docId: 'd-1',
        fileName: 't.pdf',
        mimeType: 'application/pdf',
        bytes: new Uint8Array([10, 20]),
        chunkSize: 1024,
      }),
    ).rejects.toThrow(/Permissão negada/);
    expect(attempts).toBe(1);
  });

  it('aborts cleanly when AbortSignal is triggered', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      uploadRoomFile({
        roomCode: 'DUO-3333',
        transferId: 'f-abort',
        docId: 'd-1',
        fileName: 't.pdf',
        mimeType: 'application/pdf',
        bytes: new Uint8Array([1, 2, 3]),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    await expect(
      downloadRoomFile({
        roomCode: 'DUO-3333',
        transferId: 'f-abort',
        totalBytes: 3,
        chunkSize: 1024,
        totalChunks: 1,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('clearRoomSharedFiles removes the sibling __FILES root', async () => {
    store.set('rooms/DUO-4821__FILES/meta', { status: 'ready' });
    store.set('rooms/DUO-4821__FILES/chunks/f-1/0', 'abc');
    store.set('rooms/DUO-4821/hostId', 'u-host');

    await clearRoomSharedFiles('duo-4821');

    expect(store.has('rooms/DUO-4821__FILES/meta')).toBe(false);
    expect(store.has('rooms/DUO-4821__FILES/chunks/f-1/0')).toBe(false);
    expect(store.get('rooms/DUO-4821/hostId')).toBe('u-host');
  });
});
