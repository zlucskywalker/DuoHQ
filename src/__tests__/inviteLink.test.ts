import { describe, expect, it } from 'vitest';
import {
  buildInviteUrl,
  buildProgressUrl,
  parseRoomParamsFromSearch,
  parseUrlStateFromSearch,
} from '@/utils/inviteLink';
import {
  buildDuoRoomCode,
  extractRoomDigits,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
} from '@/utils/roomCode';

describe('roomCode and inviteLink', () => {
  it('generates DUO-XXXX codes and normalizes/validates input', () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^DUO-\d{4}$/);
    expect(isValidRoomCode(code)).toBe(true);
    expect(normalizeRoomCode('  duo 4821! ')).toBe('DUO-4821');
    expect(normalizeRoomCode('Duo-4821')).toBe('DUO-4821');
    expect(isValidRoomCode('AB')).toBe(false);
  });

  it('extracts numeric room digits and builds DUO- codes from raw numbers, codes, and invite URLs', () => {
    expect(extractRoomDigits('4821')).toBe('4821');
    expect(buildDuoRoomCode('4821')).toBe('DUO-4821');
    expect(extractRoomDigits('DUO-4821')).toBe('4821');
    expect(buildDuoRoomCode('duo 4821')).toBe('DUO-4821');
    expect(
      extractRoomDigits('https://zlucskywalker.github.io/DuoHQ/?sala=DUO-9312&pagina=5'),
    ).toBe('9312');
    expect(
      buildDuoRoomCode('https://zlucskywalker.github.io/DuoHQ/?sala=DUO-9312&pagina=5'),
    ).toBe('DUO-9312');
    expect(extractRoomDigits('')).toBe('');
    expect(buildDuoRoomCode('abc')).toBe('');
  });

  it('prefers VITE_PUBLIC_URL and includes optional Drive folder/file params in invite URLs', () => {
    const folderId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const fileId = '9ZyXwVuTsRqPoNmLkJiHgFeDcBa98765';

    expect(
      buildInviteUrl('DUO-4821', {
        publicUrl: 'https://zlucskywalker.github.io/DuoHQ///',
        currentOrigin: 'https://localhost',
        currentPathname: '/',
      }),
    ).toBe('https://zlucskywalker.github.io/DuoHQ/?sala=DUO-4821');

    expect(
      buildInviteUrl('DUO-4821', {
        publicUrl: 'https://zlucskywalker.github.io/DuoHQ',
        driveFolderId: folderId,
        edition: 3,
        page: 14,
      }),
    ).toBe(
      `https://zlucskywalker.github.io/DuoHQ/?sala=DUO-4821&pasta=${folderId}&edicao=3&pagina=14`,
    );

    expect(
      buildInviteUrl('DUO-4821', {
        publicUrl: 'https://zlucskywalker.github.io/DuoHQ',
        driveFileId: fileId,
        page: 7,
      }),
    ).toBe(
      `https://zlucskywalker.github.io/DuoHQ/?sala=DUO-4821&arquivo=${fileId}&pagina=7`,
    );
  });

  it('builds clean progress URLs without sala= parameter', () => {
    const folderId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const fileId = '9ZyXwVuTsRqPoNmLkJiHgFeDcBa98765';

    expect(
      buildProgressUrl(
        { kind: 'folder', folderId, edition: 3, page: 14 },
        { publicUrl: 'https://zlucskywalker.github.io/DuoHQ/' },
      ),
    ).toBe(
      `https://zlucskywalker.github.io/DuoHQ/?pasta=${folderId}&edicao=3&pagina=14`,
    );

    expect(
      buildProgressUrl(
        { kind: 'file', fileId, page: 7 },
        { publicUrl: '', currentOrigin: 'http://localhost:5173', currentPathname: '/index.html' },
      ),
    ).toBe(`http://localhost:5173/?arquivo=${fileId}&pagina=7`);
  });

  it('parses room, Drive folder/file, edition, and page from query string with safe clamping', () => {
    const folderId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const fileId = '9ZyXwVuTsRqPoNmLkJiHgFeDcBa98765';

    expect(
      parseUrlStateFromSearch(`?pasta=${folderId}&edicao=3&pagina=14`),
    ).toEqual({
      roomCode: null,
      driveFolderId: folderId,
      driveFileId: null,
      edition: 3,
      page: 14,
    });

    expect(
      parseUrlStateFromSearch(`?sala=duo-4821&arquivo=${fileId}&pagina=-5`),
    ).toEqual({
      roomCode: 'DUO-4821',
      driveFolderId: null,
      driveFileId: fileId,
      edition: 1,
      page: 1,
    });

    expect(parseRoomParamsFromSearch('?sala=x&pasta=curto')).toEqual({
      roomCode: null,
      driveFolderId: null,
      driveFileId: null,
      edition: 1,
      page: 1,
    });
  });
});
