import { describe, expect, it } from 'vitest';
import { buildInviteUrl, parseRoomParamsFromSearch } from '@/utils/inviteLink';
import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  roomCodeToHostPeerId,
} from '@/utils/roomCode';

describe('roomCode and inviteLink', () => {
  it('generates LEITURA-XXXX codes and normalizes/validates input', () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^LEITURA-\d{4}$/);
    expect(isValidRoomCode(code)).toBe(true);
    expect(normalizeRoomCode('  leitura 4821! ')).toBe('LEITURA-4821');
    expect(isValidRoomCode('AB')).toBe(false);
    expect(roomCodeToHostPeerId('LEITURA-4821')).toBe(
      'sala-de-leitura-v1-leitura-4821',
    );
  });

  it('prefers VITE_PUBLIC_URL and handles trailing slashes cleanly', () => {
    const url = buildInviteUrl('LEITURA-4821', {
      publicUrl: 'https://zlucskywalker.github.io/DuoHQ///',
      currentOrigin: 'https://localhost',
      currentPathname: '/',
    });
    expect(url).toBe('https://zlucskywalker.github.io/DuoHQ/?sala=LEITURA-4821');
  });

  it('falls back to current origin + pathname when publicUrl is empty', () => {
    const url = buildInviteUrl('LEITURA-9001', {
      publicUrl: '',
      currentOrigin: 'http://localhost:5173',
      currentPathname: '/index.html',
      localTabs: true,
    });
    expect(url).toBe('http://localhost:5173/?sala=LEITURA-9001&modo=local');
  });

  it('parses ?sala= and ?modo=local from query string', () => {
    expect(parseRoomParamsFromSearch('?sala=leitura-4821')).toEqual({
      roomCode: 'LEITURA-4821',
      localTabs: false,
    });
    expect(parseRoomParamsFromSearch('?sala=LEITURA-4821&modo=local')).toEqual({
      roomCode: 'LEITURA-4821',
      localTabs: true,
    });
    expect(parseRoomParamsFromSearch('?sala=x')).toEqual({
      roomCode: null,
      localTabs: false,
    });
  });
});
