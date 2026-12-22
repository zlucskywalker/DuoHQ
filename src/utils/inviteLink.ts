import { isValidRoomCode, normalizeRoomCode } from './roomCode';

export interface BuildInviteUrlOptions {
  publicUrl?: string;
  currentOrigin?: string;
  currentPathname?: string;
  localTabs?: boolean;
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
  if (options.localTabs) {
    params.set('modo', 'local');
  }

  return `${baseUrl}/?${params.toString()}`;
}

export function parseRoomParamsFromSearch(search: string): {
  roomCode: string | null;
  localTabs: boolean;
} {
  const params = new URLSearchParams(search);
  const rawCode = params.get('sala');
  const normalized = rawCode ? normalizeRoomCode(rawCode) : '';
  const modo = params.get('modo');

  return {
    roomCode: normalized && isValidRoomCode(normalized) ? normalized : null,
    localTabs: modo === 'local',
  };
}
