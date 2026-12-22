import { isValidRoomCode, normalizeRoomCode } from './roomCode';

export interface BuildInviteUrlOptions {
  publicUrl?: string;
  currentOrigin?: string;
  currentPathname?: string;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildInviteUrl(
  roomCode: string,
  options: BuildInviteUrlOptions = {},
): string {
  const normalizedCode = normalizeRoomCode(roomCode);
  const envPublicUrl =
    typeof options.publicUrl === 'string'
      ? options.publicUrl.trim()
      : (import.meta.env?.VITE_PUBLIC_URL ?? '').trim();

  let baseUrl = '';

  if (envPublicUrl) {
    baseUrl = stripTrailingSlashes(envPublicUrl);
  } else {
    const origin =
      options.currentOrigin ??
      (typeof window !== 'undefined' ? window.location.origin : '');
    const pathname =
      options.currentPathname ??
      (typeof window !== 'undefined' ? window.location.pathname : '/');
    const cleanPath = pathname.endsWith('index.html')
      ? pathname.slice(0, -'index.html'.length)
      : pathname;
    baseUrl = stripTrailingSlashes(`${origin}${cleanPath}`);
  }

  const params = new URLSearchParams();
  params.set('sala', normalizedCode);

  return `${baseUrl}/?${params.toString()}`;
}

export function parseRoomParamsFromSearch(search: string): {
  roomCode: string | null;
} {
  const params = new URLSearchParams(search);
  const rawCode = params.get('sala');
  const normalized = rawCode ? normalizeRoomCode(rawCode) : '';

  return {
    roomCode: normalized && isValidRoomCode(normalized) ? normalized : null,
  };
}

export function syncBrowserRoomUrl(roomCode: string | null): void {
  if (typeof window === 'undefined') return;
  const basePath = window.location.pathname || '/';
  if (roomCode) {
    const normalized = normalizeRoomCode(roomCode);
    if (normalized) {
      window.history.replaceState(
        {},
        '',
        `${basePath}?sala=${encodeURIComponent(normalized)}`,
      );
      return;
    }
  }
  window.history.replaceState({}, '', basePath);
}
