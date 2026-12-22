import { describe, expect, it } from 'vitest';
import { buildInviteUrl, parseRoomParamsFromSearch } from '@/utils/inviteLink';
import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  roomCodeToHostPeerId,
} from '@/utils/roomCode';

describe('roomCode and inviteLink', () => {
  it('generates DUO-XXXX codes and normalizes/validates input', () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^DUO-\d{4}$/);
    expect(isValidRoomCode(code)).toBe(true);
    expect(normalizeRoomCode('  duo 4821! ')).toBe('DUO-4821');
    expect(normalizeRoomCode('Duo-4821')).toBe('DUO-4821');
    expect(isValidRoomCode('AB')).toBe(false);
    expect(roomCodeToHostPeerId('DUO-4821')).toBe(
      'sala-de-leitura-v1-duo-4821',
    );
  });

  it('prefers VITE_PUBLIC_URL and handles trailing slashes cleanly', () => {
    const url = buildInviteUrl('DUO-4821', {
      publicUrl: 'https://zlucskywalker.github.io/DuoHQ///',
      currentOrigin: 'https://localhost',
      currentPathname: '/',
    });
    expect(url).toBe('https://zlucskywalker.github.io/DuoHQ/?sala=DUO-4821');
  });

  it('falls back to current origin + pathname when publicUrl is empty', () => {
    const url = buildInviteUrl('DUO-9001', {
      publicUrl: '',
      currentOrigin: 'http://localhost:5173',
      currentPathname: '/index.html',
    });
    expect(url).toBe('http://localhost:5173/?sala=DUO-9001');
  });

  it('parses ?sala= from query string and rejects short codes', () => {
    expect(parseRoomParamsFromSearch('?sala=duo-4821')).toEqual({
      roomCode: 'DUO-4821',
    });
    expect(parseRoomParamsFromSearch('?sala=Duo-7742')).toEqual({
      roomCode: 'DUO-7742',
    });
    expect(parseRoomParamsFromSearch('?sala=x')).toEqual({
      roomCode: null,
    });
  });
});
