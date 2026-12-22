import { isValidRoomCode, normalizeRoomCode } from './roomCode';

const HOSTED_ROOMS_STORAGE_KEY = 'duo-hq:hosted-rooms';
const MAX_HOSTED_ROOMS = 8;

export interface SavedHostedDriveDoc {
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  totalPages: number;
}

export interface SavedHostedRoom {
  roomCode: string;
  updatedAt: number;
  lastPage: number;
  activeEditionIndex?: number;
  driveFolderId?: string | null;
  driveFolderName?: string | null;
  driveDocument?: SavedHostedDriveDoc | null;
}

function isValidDriveDoc(value: unknown): value is SavedHostedDriveDoc {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SavedHostedDriveDoc>;
  return (
    typeof v.fileId === 'string' &&
    v.fileId.length > 0 &&
    typeof v.fileName === 'string' &&
    v.fileName.length > 0 &&
    typeof v.mimeType === 'string' &&
    typeof v.size === 'number' &&
    Number.isFinite(v.size) &&
    typeof v.totalPages === 'number' &&
    Number.isFinite(v.totalPages)
  );
}

function sanitizeRoomEntry(value: unknown): SavedHostedRoom | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<SavedHostedRoom>;
  if (typeof v.roomCode !== 'string') return null;
  const roomCode = normalizeRoomCode(v.roomCode);
  if (!isValidRoomCode(roomCode)) return null;
  const updatedAt =
    typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt)
      ? v.updatedAt
      : 0;
  const lastPage =
    typeof v.lastPage === 'number' && Number.isFinite(v.lastPage) && v.lastPage >= 1
      ? Math.round(v.lastPage)
      : 1;
  const activeEditionIndex =
    typeof v.activeEditionIndex === 'number' &&
    Number.isFinite(v.activeEditionIndex) &&
    v.activeEditionIndex >= 0
      ? Math.round(v.activeEditionIndex)
      : 0;
  const driveFolderId =
    typeof v.driveFolderId === 'string' && v.driveFolderId.trim().length > 0
      ? v.driveFolderId.trim()
      : null;
  const driveFolderName =
    typeof v.driveFolderName === 'string' && v.driveFolderName.trim().length > 0
      ? v.driveFolderName.trim()
      : null;
  const driveDocument =
    v.driveDocument === null
      ? null
      : isValidDriveDoc(v.driveDocument)
        ? { ...v.driveDocument }
        : null;

  return {
    roomCode,
    updatedAt,
    lastPage,
    activeEditionIndex,
    driveFolderId,
    driveFolderName,
    driveDocument,
  };
}

function writeHostedRooms(rooms: SavedHostedRoom[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(HOSTED_ROOMS_STORAGE_KEY, JSON.stringify(rooms));
  } catch {
    // Ignora falhas de armazenamento (ex.: modo privado restrito)
  }
}

export function loadHostedRooms(): SavedHostedRoom[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(HOSTED_ROOMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped = new Map<string, SavedHostedRoom>();
    for (const item of parsed) {
      const entry = sanitizeRoomEntry(item);
      if (!entry) continue;
      const existing = deduped.get(entry.roomCode);
      if (!existing || entry.updatedAt >= existing.updatedAt) {
        deduped.set(entry.roomCode, entry);
      }
    }
    return Array.from(deduped.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_HOSTED_ROOMS);
  } catch {
    return [];
  }
}

export function getSavedHostedRoom(roomCode: string): SavedHostedRoom | null {
  const normalized = normalizeRoomCode(roomCode);
  if (!normalized) return null;
  return loadHostedRooms().find((room) => room.roomCode === normalized) ?? null;
}

export function isSavedHostedRoom(roomCode: string): boolean {
  return getSavedHostedRoom(roomCode) !== null;
}

export function saveHostedRoom(
  entry: Omit<SavedHostedRoom, 'updatedAt' | 'lastPage'> & {
    lastPage?: number;
    updatedAt?: number;
  },
): SavedHostedRoom[] {
  const normalized = normalizeRoomCode(entry.roomCode);
  if (!isValidRoomCode(normalized)) {
    return loadHostedRooms();
  }

  const current = loadHostedRooms();
  const existing = current.find((room) => room.roomCode === normalized);
  const nextPageRaw = entry.lastPage ?? existing?.lastPage ?? 1;
  const nextPage =
    Number.isFinite(nextPageRaw) && nextPageRaw >= 1 ? Math.round(nextPageRaw) : 1;

  const nextEditionRaw = entry.activeEditionIndex ?? existing?.activeEditionIndex ?? 0;
  const nextEdition =
    Number.isFinite(nextEditionRaw) && nextEditionRaw >= 0
      ? Math.round(nextEditionRaw)
      : 0;

  const nextFolderId =
    entry.driveFolderId !== undefined
      ? entry.driveFolderId
      : existing?.driveFolderId ?? null;

  const nextFolderName =
    entry.driveFolderName !== undefined
      ? entry.driveFolderName
      : existing?.driveFolderName ?? null;

  const nextDriveDoc =
    entry.driveDocument !== undefined
      ? entry.driveDocument
      : existing?.driveDocument ?? null;

  const nextEntry: SavedHostedRoom = {
    roomCode: normalized,
    updatedAt: entry.updatedAt ?? Date.now(),
    lastPage: nextPage,
    activeEditionIndex: nextEdition,
    driveFolderId: nextFolderId,
    driveFolderName: nextFolderName,
    driveDocument: nextDriveDoc,
  };

  const nextRooms = [
    nextEntry,
    ...current.filter((room) => room.roomCode !== normalized),
  ]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_HOSTED_ROOMS);

  writeHostedRooms(nextRooms);
  return nextRooms;
}

export function removeHostedRoom(roomCode: string): SavedHostedRoom[] {
  const normalized = normalizeRoomCode(roomCode);
  const nextRooms = loadHostedRooms().filter((room) => room.roomCode !== normalized);
  writeHostedRooms(nextRooms);
  return nextRooms;
}
