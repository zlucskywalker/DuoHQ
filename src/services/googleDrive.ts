import { detectDocumentFormat, getMimeTypeForFormat } from '@/services/parsers';
import type { DocumentFormat } from '@/types/room';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
const RAW_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;
const FILE_PATH_ID_REGEX = /\/file\/d\/([a-zA-Z0-9_-]{10,128})(?:\/|$|\?|#)/;

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  format: Exclude<DocumentFormat, 'sample'>;
}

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

export function getGoogleDriveApiKey(): string {
  return (import.meta.env?.VITE_GOOGLE_DRIVE_API_KEY ?? '').trim();
}

export function extractDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  // Match raw Google Drive file ID pasted directly
  if (RAW_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  // Match /file/d/<ID>/... even if scheme is omitted
  const pathMatch = trimmed.match(FILE_PATH_ID_REGEX);
  if (pathMatch?.[1]) {
    return pathMatch[1];
  }

  // Match query-param URLs like open?id=<ID>, uc?id=<ID>, download?id=<ID>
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
      const idFromQuery = parsed.searchParams.get('id')?.trim();
      if (idFromQuery && RAW_ID_REGEX.test(idFromQuery)) {
        return idFromQuery;
      }
      const nestedMatch = parsed.pathname.match(FILE_PATH_ID_REGEX);
      if (nestedMatch?.[1]) {
        return nestedMatch[1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

async function parseDriveErrorMessage(
  response: Response,
  fallbackAction: string,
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
    return `Não foi possível acessar o arquivo no Google Drive (erro ${response.status}). Confira se o arquivo está compartilhado como "Qualquer pessoa com o link" (Leitor).`;
  }

  return `Falha ao ${fallbackAction} no Google Drive (HTTP ${response.status}).`;
}

export async function fetchDriveFileMetadata(
  fileId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<DriveFileMetadata> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error(
      'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
    );
  }

  const url = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&key=${encodeURIComponent(trimmedKey)}`;
  const response = await fetch(url, { method: 'GET', signal });

  if (!response.ok) {
    throw new Error(await parseDriveErrorMessage(response, 'buscar metadados'));
  }

  const data = (await response.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string | number;
  };

  const name = data.name?.trim() || `${fileId}`;
  const rawMime = data.mimeType?.trim() || '';
  const detected = detectDocumentFormat(name, rawMime);

  if (!detected || detected === 'sample') {
    throw new Error(
      `Formato não suportado (${name}${rawMime ? ` • ${rawMime}` : ''}). Escolha um arquivo .pdf, .cbz ou .epub no Google Drive.`,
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

export async function downloadDriveFile(
  fileId: string,
  apiKey: string,
  totalSize: number,
  onProgress?: (progress: DriveDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error(
      'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
    );
  }

  const url = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(trimmedKey)}`;
  const response = await fetch(url, { method: 'GET', signal });

  if (!response.ok) {
    throw new Error(await parseDriveErrorMessage(response, 'baixar o arquivo'));
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  const expectedTotal = totalSize > 0 ? totalSize : contentLength;

  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = await response.arrayBuffer();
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
}
