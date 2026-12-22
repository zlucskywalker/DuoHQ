import { isValidRoomCode, normalizeRoomCode } from './roomCode';

export const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;

export type DriveBookmarkTarget =
  | { kind: 'folder'; folderId: string; edition: number; page: number }
  | { kind: 'file'; fileId: string; page: number };

export interface ParsedUrlState {
  roomCode: string | null;
  driveFolderId: string | null;
  driveFileId: string | null;
  edition: number;
  page: number;
}

export interface BaseUrlOptions {
  publicUrl?: string;
  currentOrigin?: string;
  currentPathname?: string;
}

export interface BuildInviteUrlOptions extends BaseUrlOptions {
  driveFolderId?: string | null;
  driveFileId?: string | null;
  edition?: number;
  page?: number;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

function parsePositiveInt(raw: string | null, fallback = 1): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return parsed;
}

function isValidDriveId(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  return DRIVE_ID_PATTERN.test(raw.trim());
}

export function resolveBaseUrl(options: BaseUrlOptions = {}): string {
  const envPublicUrl =
    typeof options.publicUrl === 'string'
      ? options.publicUrl.trim()
      : (import.meta.env?.VITE_PUBLIC_URL ?? '').trim();

  if (envPublicUrl) {
    return stripTrailingSlashes(envPublicUrl);
  }

  const origin =
    options.currentOrigin ??
    (typeof window !== 'undefined' ? window.location.origin : '');
  const pathname =
    options.currentPathname ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  const cleanPath = pathname.endsWith('index.html')
    ? pathname.slice(0, -'index.html'.length)
    : pathname;
  return stripTrailingSlashes(`${origin}${cleanPath}`);
}

export function buildInviteUrl(
  roomCode: string,
  options: BuildInviteUrlOptions = {},
): string {
  const normalizedCode = normalizeRoomCode(roomCode);
  const baseUrl = resolveBaseUrl(options);
  const params = new URLSearchParams();
  params.set('sala', normalizedCode);

  if (isValidDriveId(options.driveFolderId)) {
    params.set('pasta', options.driveFolderId.trim());
    params.set('edicao', String(Math.max(1, Math.round(options.edition ?? 1))));
    params.set('pagina', String(Math.max(1, Math.round(options.page ?? 1))));
  } else if (isValidDriveId(options.driveFileId)) {
    params.set('arquivo', options.driveFileId.trim());
    params.set('pagina', String(Math.max(1, Math.round(options.page ?? 1))));
  }

  return `${baseUrl}/?${params.toString()}`;
}

export function buildProgressUrl(
  target: DriveBookmarkTarget,
  options: BaseUrlOptions = {},
): string {
  const baseUrl = resolveBaseUrl(options);
  const params = new URLSearchParams();

  if (target.kind === 'folder') {
    params.set('pasta', target.folderId.trim());
    params.set('edicao', String(Math.max(1, Math.round(target.edition))));
    params.set('pagina', String(Math.max(1, Math.round(target.page))));
  } else {
    params.set('arquivo', target.fileId.trim());
    params.set('pagina', String(Math.max(1, Math.round(target.page))));
  }

  return `${baseUrl}/?${params.toString()}`;
}

export function parseUrlStateFromSearch(search: string): ParsedUrlState {
  const params = new URLSearchParams(search);
  const rawCode = params.get('sala');
  const normalizedCode = rawCode ? normalizeRoomCode(rawCode) : '';
  const rawFolder = params.get('pasta')?.trim() ?? null;
  const rawFile = params.get('arquivo')?.trim() ?? null;
  const driveFolderId = isValidDriveId(rawFolder) ? rawFolder : null;
  const driveFileId = !driveFolderId && isValidDriveId(rawFile) ? rawFile : null;

  return {
    roomCode:
      normalizedCode && isValidRoomCode(normalizedCode) ? normalizedCode : null,
    driveFolderId,
    driveFileId,
    edition: parsePositiveInt(params.get('edicao'), 1),
    page: parsePositiveInt(params.get('pagina'), 1),
  };
}

export function parseRoomParamsFromSearch(search: string): ParsedUrlState {
  return parseUrlStateFromSearch(search);
}

export function syncBrowserUrl(params: {
  roomCode?: string | null;
  driveFolderId?: string | null;
  driveFileId?: string | null;
  edition?: number;
  page?: number;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const basePath = window.location.pathname || '/';
    const query = new URLSearchParams();

    if (params.roomCode) {
      const normalized = normalizeRoomCode(params.roomCode);
      if (normalized) {
        query.set('sala', normalized);
      }
    }

    if (isValidDriveId(params.driveFolderId)) {
      query.set('pasta', params.driveFolderId.trim());
      query.set('edicao', String(Math.max(1, Math.round(params.edition ?? 1))));
      query.set('pagina', String(Math.max(1, Math.round(params.page ?? 1))));
    } else if (isValidDriveId(params.driveFileId)) {
      query.set('arquivo', params.driveFileId.trim());
      query.set('pagina', String(Math.max(1, Math.round(params.page ?? 1))));
    }

    const search = query.toString();
    const targetUrl = search ? `${basePath}?${search}` : basePath;
    if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
      window.history.replaceState({}, '', targetUrl);
    }
  } catch {
    // ignore history errors inside restricted webviews
  }
}

export function syncBrowserRoomUrl(roomCode: string | null): void {
  syncBrowserUrl({ roomCode });
}
