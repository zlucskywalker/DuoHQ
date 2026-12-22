import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSavedHostedRoom,
  isSavedHostedRoom,
  loadHostedRooms,
  removeHostedRoom,
  saveHostedRoom,
} from '@/utils/hostedRooms';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('hostedRooms storage helper', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const localStorage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      vi.stubGlobal('window', undefined);
    } else {
      vi.stubGlobal('window', originalWindow);
    }
  });

  it('saves, normalizes, retrieves, and checks hosted rooms', () => {
    saveHostedRoom({
      roomCode: 'duo-4821',
      lastPage: 4,
      updatedAt: 1000,
      driveDocument: {
        fileId: 'drive-id-12345',
        fileName: 'HQ Teste.pdf',
        mimeType: 'application/pdf',
        size: 123456,
        totalPages: 24,
      },
    });

    expect(isSavedHostedRoom('DUO-4821')).toBe(true);
    expect(isSavedHostedRoom('DUO-9999')).toBe(false);

    const saved = getSavedHostedRoom('Duo 4821');
    expect(saved).toEqual({
      roomCode: 'DUO-4821',
      lastPage: 4,
      updatedAt: 1000,
      activeEditionIndex: 0,
      driveFolderId: null,
      driveFolderName: null,
      driveDocument: {
        fileId: 'drive-id-12345',
        fileName: 'HQ Teste.pdf',
        mimeType: 'application/pdf',
        size: 123456,
        totalPages: 24,
      },
    });
  });

  it('preserves driveDocument when updating only lastPage and clears when passed null', () => {
    saveHostedRoom({
      roomCode: 'DUO-1001',
      lastPage: 1,
      updatedAt: 100,
      driveDocument: {
        fileId: 'abcde12345',
        fileName: 'Vol1.cbz',
        mimeType: 'application/vnd.comicbook+zip',
        size: 5000,
        totalPages: 30,
      },
    });

    saveHostedRoom({
      roomCode: 'DUO-1001',
      lastPage: 12,
      updatedAt: 200,
    });

    expect(getSavedHostedRoom('DUO-1001')?.lastPage).toBe(12);
    expect(getSavedHostedRoom('DUO-1001')?.driveDocument?.fileName).toBe('Vol1.cbz');

    saveHostedRoom({
      roomCode: 'DUO-1001',
      lastPage: 3,
      updatedAt: 300,
      driveDocument: null,
    });

    expect(getSavedHostedRoom('DUO-1001')?.lastPage).toBe(3);
    expect(getSavedHostedRoom('DUO-1001')?.driveDocument).toBeNull();
  });

  it('sorts by recency, caps at 8 rooms, and supports removal', () => {
    for (let i = 1; i <= 10; i++) {
      saveHostedRoom({
        roomCode: `DUO-${1000 + i}`,
        lastPage: i,
        updatedAt: i * 100,
      });
    }

    const rooms = loadHostedRooms();
    expect(rooms).toHaveLength(8);
    expect(rooms[0].roomCode).toBe('DUO-1010');
    expect(rooms[7].roomCode).toBe('DUO-1003');

    const afterRemove = removeHostedRoom('duo-1010');
    expect(afterRemove).toHaveLength(7);
    expect(isSavedHostedRoom('DUO-1010')).toBe(false);
  });
});
