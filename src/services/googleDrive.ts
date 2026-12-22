import { detectDocumentFormat, getMimeTypeForFormat } from '@/services/parsers';
import type { DocumentFormat } from '@/types/room';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

const RAW_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;
const FOLDER_PATH_ID_REGEX =
  /\/drive\/(?:(?:u\/\d+|mobile)\/)?folders\/([a-zA-Z0-9_-]{10,128})(?:\/|$|\?|#)/i;
const FILE_PATH_ID_REGEX = /\/file\/d\/([a-zA-Z0-9_-]{10,128})(?:\/|$|\?|#)/i;
const MAX_FOLDER_PAGES = 20;
export const DRIVE_STALL_TIMEOUT_MS = 30_000;

export interface ParsedDriveTarget {
  id: string;
  hint: 'folder' | 'file' | 'unknown';
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  format: DocumentFormat;
}

export type DriveResolvedResource =
  | {
      kind: 'folder';
      folderId: string;
      folderName: string;
      files: DriveFileMetadata[];
    }
  | {
      kind: 'file';
      file: DriveFileMetadata;
    };

export interface DriveDownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

interface DriveApiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
    details?: Array<{ reason?: string }>;
  };
}

interface DriveRawFileEntry {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string | number;
}

export function getGoogleDriveApiKey(): string {
  return (import.meta.env?.VITE_GOOGLE_DRIVE_API_KEY ?? '').trim();
}

export function parseDriveTarget(input: string): ParsedDriveTarget | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  // Raw ID pasted directly (will be detected via API metadata)
  if (RAW_ID_REGEX.test(trimmed)) {
    return { id: trimmed, hint: 'unknown' };
  }

  // Folder path URL (even without scheme)
  const folderPathMatch = trimmed.match(FOLDER_PATH_ID_REGEX);
  if (folderPathMatch?.[1]) {
    return { id: folderPathMatch[1], hint: 'folder' };
  }

  // File path URL (even without scheme)
  const filePathMatch = trimmed.match(FILE_PATH_ID_REGEX);
  if (filePathMatch?.[1]) {
    return { id: filePathMatch[1], hint: 'file' };
  }

  // Query-param URLs (folderview?id=, open?id=, uc?id=, download?id=)
  try {
    const urlCandidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(urlCandidate);
    const hostname = parsed.hostname.toLowerCase();

    if (
      hostname === 'drive.google.com' ||
      hostname.endsWith('.drive.google.com') ||
      hostname === 'drive.usercontent.google.com' ||
      hostname === 'docs.google.com'
    ) {
      const nestedFolder = parsed.pathname.match(FOLDER_PATH_ID_REGEX);
      if (nestedFolder?.[1]) {
        return { id: nestedFolder[1], hint: 'folder' };
      }

      const nestedFile = parsed.pathname.match(FILE_PATH_ID_REGEX);
      if (nestedFile?.[1]) {
        return { id: nestedFile[1], hint: 'file' };
      }

      const idFromQuery = parsed.searchParams.get('id')?.trim();
      if (idFromQuery && RAW_ID_REGEX.test(idFromQuery)) {
        const lowerPath = parsed.pathname.toLowerCase();
        if (lowerPath.includes('folderview')) {
          return { id: idFromQuery, hint: 'folder' };
        }
        if (lowerPath.includes('/uc') || lowerPath.includes('/download')) {
          return { id: idFromQuery, hint: 'file' };
        }
        return { id: idFromQuery, hint: 'unknown' };
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function extractDriveFileId(input: string): string | null {
  return parseDriveTarget(input)?.id ?? null;
}

async function parseDriveErrorMessage(
  response: Response,
  fallbackAction: string,
  resourceKind: 'arquivo' | 'pasta' = 'arquivo',
): Promise<string> {
  let payload: DriveApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as DriveApiErrorPayload;
  } catch {
    payload = null;
  }

  const reasons: string[] = [];
  if (Array.isArray(payload?.error?.errors)) {
    for (const item of payload.error.errors) {
      if (item?.reason) reasons.push(item.reason);
    }
  }
  if (Array.isArray(payload?.error?.details)) {
    for (const detail of payload.error.details) {
      if (detail?.reason) reasons.push(detail.reason);
    }
  }

  const rawMessage = payload?.error?.message ?? '';
  if (
    reasons.includes('keyInvalid') ||
    reasons.includes('API_KEY_INVALID') ||
    rawMessage.toLowerCase().includes('api key not valid')
  ) {
    return 'A chave VITE_GOOGLE_DRIVE_API_KEY parece inválida. Verifique a configuração da Google Drive API.';
  }

  if (response.status === 403 || response.status === 404) {
    const label = resourceKind === 'pasta' ? 'a pasta' : 'o arquivo';
    const subject = resourceKind === 'pasta' ? 'a pasta está compartilhada' : 'o arquivo está compartilhado';
    return `Não foi possível acessar ${label} no Google Drive (erro ${response.status}). Confira se ${subject} como "Qualquer pessoa com o link" (Leitor).`;
  }

  return `Falha ao ${fallbackAction} no Google Drive (HTTP ${response.status}).`;
}

function assertApiKey(apiKey: string): string {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error(
      'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
    );
  }
  return trimmedKey;
}

function toDriveFileMetadata(
  raw: DriveRawFileEntry,
  fallbackId: string,
): DriveFileMetadata | null {
  const name = raw.name?.trim() || fallbackId;
  const rawMime = raw.mimeType?.trim() || '';
  if (rawMime === DRIVE_FOLDER_MIME) return null;
  const detected = detectDocumentFormat(name, rawMime);
  if (!detected) return null;
  return {
    id: raw.id || fallbackId,
    name,
    mimeType: rawMime || getMimeTypeForFormat(detected),
    size: Number(raw.size) || 0,
    format: detected,
  };
}

export async function listDriveFolderFiles(
  folderId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<DriveFileMetadata[]> {
  const trimmedKey = assertApiKey(apiKey);
  const collected: DriveFileMetadata[] = [];
  let pageToken: string | undefined;

  for (let pageIndex = 0; pageIndex < MAX_FOLDER_PAGES; pageIndex++) {
    const query = `'${folderId}' in parents and trashed=false`;
    let url =
      `${DRIVE_API_BASE}?q=${encodeURIComponent(query)}` +
      `&fields=nextPageToken,files(id,name,mimeType,size)` +
      `&pageSize=1000&includeItemsFromAllDrives=true&supportsAllDrives=true` +
      `&key=${encodeURIComponent(trimmedKey)}`;
    if (pageToken) {
      url += `&pageToken=${encodeURIComponent(pageToken)}`;
    }

    const response = await fetch(url, { method: 'GET', signal });
    if (!response.ok) {
      throw new Error(
        await parseDriveErrorMessage(response, 'listar arquivos da pasta', 'pasta'),
      );
    }

    const data = (await response.json()) as {
      nextPageToken?: string;
      files?: DriveRawFileEntry[];
    };

    if (Array.isArray(data.files)) {
      for (const raw of data.files) {
        if (!raw.id) continue;
        const parsed = toDriveFileMetadata(raw, raw.id);
        if (parsed) {
          collected.push(parsed);
        }
      }
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  collected.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );

  if (collected.length === 0) {
    throw new Error(
      'Nenhum arquivo suportado (.pdf, .cbz, .cbr ou .epub) foi encontrado nesta pasta. Se as edições estiverem dentro de subpastas, cole o link direto da pasta onde estão os arquivos.',
    );
  }

  return collected;
}

export async function fetchDriveFileMetadata(
  fileId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<DriveFileMetadata> {
  const trimmedKey = assertApiKey(apiKey);

  const url = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true&key=${encodeURIComponent(trimmedKey)}`;
  const response = await fetch(url, { method: 'GET', signal });

  if (!response.ok) {
    throw new Error(
      await parseDriveErrorMessage(response, 'buscar metadados', 'arquivo'),
    );
  }

  const data = (await response.json()) as DriveRawFileEntry;
  const name = data.name?.trim() || `${fileId}`;
  const rawMime = data.mimeType?.trim() || '';
  const detected = detectDocumentFormat(name, rawMime);

  if (!detected) {
    throw new Error(
      `Formato não suportado (${name}${rawMime ? ` • ${rawMime}` : ''}). Escolha um arquivo .pdf, .cbz, .cbr ou .epub no Google Drive.`,
    );
  }

  return {
    id: data.id || fileId,
    name,
    mimeType: rawMime || getMimeTypeForFormat(detected),
    size: Number(data.size) || 0,
    format: detected,
  };
}

export async function resolveDriveResource(
  inputOrId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<DriveResolvedResource> {
  const trimmedKey = assertApiKey(apiKey);
  const target = parseDriveTarget(inputOrId);
  if (!target) {
    throw new Error(
      'Link ou ID do Google Drive inválido. Cole o link de um arquivo ou pasta compartilhada.',
    );
  }

  const url = `${DRIVE_API_BASE}/${encodeURIComponent(target.id)}?fields=id,name,mimeType,size&supportsAllDrives=true&key=${encodeURIComponent(trimmedKey)}`;
  const response = await fetch(url, { method: 'GET', signal });

  if (!response.ok) {
    throw new Error(
      await parseDriveErrorMessage(
        response,
        'acessar o item',
        target.hint === 'folder' ? 'pasta' : 'arquivo',
      ),
    );
  }

  const data = (await response.json()) as DriveRawFileEntry;
  const resolvedId = data.id || target.id;
  const rawMime = data.mimeType?.trim() || '';

  if (rawMime === DRIVE_FOLDER_MIME) {
    const files = await listDriveFolderFiles(resolvedId, trimmedKey, signal);
    return {
      kind: 'folder',
      folderId: resolvedId,
      folderName: data.name?.trim() || 'Pasta do Drive',
      files,
    };
  }

  const name = data.name?.trim() || resolvedId;
  const detected = detectDocumentFormat(name, rawMime);
  if (!detected) {
    throw new Error(
      `Formato não suportado (${name}${rawMime ? ` • ${rawMime}` : ''}). Escolha um arquivo .pdf, .cbz, .cbr ou .epub no Google Drive.`,
    );
  }

  return {
    kind: 'file',
    file: {
      id: resolvedId,
      name,
      mimeType: rawMime || getMimeTypeForFormat(detected),
      size: Number(data.size) || 0,
      format: detected,
    },
  };
}

function createDriveAbortError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('Download cancelado.', 'AbortError');
  }
  const err = new Error('Download cancelado.');
  err.name = 'AbortError';
  return err;
}

const DRIVE_TIMEOUT_MESSAGE =
  'Tempo limite excedido ao baixar o arquivo do Google Drive. Verifique sua conexão e tente novamente.';

export async function downloadDriveFile(
  fileId: string,
  apiKey: string,
  totalSize: number,
  onProgress?: (progress: DriveDownloadProgress) => void,
  signal?: AbortSignal,
  stallTimeoutMs = DRIVE_STALL_TIMEOUT_MS,
): Promise<ArrayBuffer> {
  const trimmedKey = assertApiKey(apiKey);
  if (signal?.aborted) {
    throw createDriveAbortError();
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const clearStallTimer = () => {
    if (stallTimer !== null) {
      globalThis.clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const resetStallTimer = () => {
    clearStallTimer();
    stallTimer = globalThis.setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, stallTimeoutMs);
  };

  const onCallerAbort = () => {
    clearStallTimer();
    timeoutController.abort();
  };

  signal?.addEventListener('abort', onCallerAbort, { once: true });

  const url = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(trimmedKey)}`;

  try {
    resetStallTimer();
    const response = await fetch(url, {
      method: 'GET',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      clearStallTimer();
      throw new Error(
        await parseDriveErrorMessage(response, 'baixar o arquivo', 'arquivo'),
      );
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      clearStallTimer();
      throw new Error(
        'O Google Drive retornou uma página HTML em vez do arquivo. Confira se o link é de um arquivo direto compartilhado como "Qualquer pessoa com o link" (Leitor).',
      );
    }

    const contentLength = Number(response.headers.get('content-length') || 0);
    const expectedTotal = totalSize > 0 ? totalSize : contentLength;

    if (!response.body || typeof response.body.getReader !== 'function') {
      resetStallTimer();
      const buffer = await response.arrayBuffer();
      clearStallTimer();
      const finalTotal = expectedTotal || buffer.byteLength;
      onProgress?.({
        loadedBytes: buffer.byteLength,
        totalBytes: finalTotal,
        percent: 100,
      });
      return buffer;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    try {
      while (true) {
        resetStallTimer();
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        chunks.push(value);
        loadedBytes += value.byteLength;

        const percent =
          expectedTotal > 0
            ? Math.min(99, Math.round((loadedBytes / expectedTotal) * 100))
            : 0;
        onProgress?.({
          loadedBytes,
          totalBytes: expectedTotal,
          percent,
        });
      }
    } finally {
      clearStallTimer();
      try {
        reader.releaseLock();
      } catch {
        // ignore if already released
      }
    }

    const combined = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    onProgress?.({
      loadedBytes,
      totalBytes: expectedTotal || loadedBytes,
      percent: 100,
    });

    return combined.buffer;
  } catch (err) {
    if (timedOut) {
      throw new Error(DRIVE_TIMEOUT_MESSAGE);
    }
    throw err;
  } finally {
    clearStallTimer();
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
