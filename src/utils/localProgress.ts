const LOCAL_PROGRESS_STORAGE_KEY = 'duo-hq:local-progress';
const MAX_PROGRESS_ENTRIES = 100;

export interface LocalReadingProgress {
  page: number;
  totalPages: number;
  updatedAt: number;
}

type ProgressMap = Record<string, LocalReadingProgress>;

function normalizeFileKey(fileName: string): string {
  return fileName.trim().toLowerCase();
}

function readProgressMap(): ProgressMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(LOCAL_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: ProgressMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const v = value as Partial<LocalReadingProgress>;
      if (
        typeof v.page === 'number' &&
        Number.isFinite(v.page) &&
        v.page >= 1 &&
        typeof v.totalPages === 'number' &&
        Number.isFinite(v.totalPages) &&
        v.totalPages >= 1
      ) {
        result[key] = {
          page: Math.round(v.page),
          totalPages: Math.round(v.totalPages),
          updatedAt:
            typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt)
              ? v.updatedAt
              : 0,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeProgressMap(map: ProgressMap): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LOCAL_PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota or privacy restrictions
  }
}

export function saveLocalFileProgress(
  fileName: string,
  page: number,
  totalPages: number,
): void {
  const key = normalizeFileKey(fileName);
  if (!key || !Number.isFinite(page) || !Number.isFinite(totalPages) || totalPages < 1) {
    return;
  }

  const clampedTotal = Math.max(1, Math.round(totalPages));
  const clampedPage = Math.min(Math.max(1, Math.round(page)), clampedTotal);
  const map = readProgressMap();
  map[key] = {
    page: clampedPage,
    totalPages: clampedTotal,
    updatedAt: Date.now(),
  };

  const entries = Object.entries(map)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PROGRESS_ENTRIES);

  writeProgressMap(Object.fromEntries(entries));
}

export function getLocalFileProgress(fileName: string): LocalReadingProgress | null {
  const key = normalizeFileKey(fileName);
  if (!key) return null;
  const map = readProgressMap();
  return map[key] ?? null;
}

export function clearLocalFileProgress(fileName: string): void {
  const key = normalizeFileKey(fileName);
  if (!key) return;
  const map = readProgressMap();
  if (!(key in map)) return;
  delete map[key];
  writeProgressMap(map);
}
