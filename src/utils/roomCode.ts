const ROOM_PREFIX = 'DUO';

export function generateRoomCode(): string {
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  return `${ROOM_PREFIX}-${randomDigits}`;
}

export function normalizeRoomCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .slice(0, 24);
}

export function isValidRoomCode(code: string): boolean {
  const normalized = normalizeRoomCode(code);
  const compact = normalized.replace(/-/g, '');
  return compact.length >= 4 && /^[A-Z0-9-]+$/.test(normalized);
}
