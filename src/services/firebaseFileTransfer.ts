import { get, ref, remove, set } from 'firebase/database';
import { getFirebaseDatabase, getFirebaseInitError } from '@/services/firebase';
import { normalizeRoomCode } from '@/utils/roomCode';

export const FILE_CHUNK_SIZE_BYTES = 384 * 1024;
export const MAX_SHARED_FILE_BYTES = 100 * 1024 * 1024;

const UPLOAD_CONCURRENCY = 3;
const DOWNLOAD_CONCURRENCY = 4;
const MAX_CHUNK_RETRIES = 3;
const BASE64_SLICE_SIZE = 0x8000;

export function getRoomFilesRootPath(roomCode: string): string {
  return `rooms/${normalizeRoomCode(roomCode)}__FILES`;
}

export function getRoomFileMetaPath(roomCode: string): string {
  return `${getRoomFilesRootPath(roomCode)}/meta`;
}

export function getRoomFileChunkPath(
  roomCode: string,
  transferId: string,
  index: number,
): string {
  return `${getRoomFilesRootPath(roomCode)}/chunks/${transferId}/${index}`;
}

export function createFileTransferId(): string {
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  let binary = '';
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_SLICE_SIZE) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + BASE64_SLICE_SIZE, bytes.byteLength),
    );
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function createAbortError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('Transferência cancelada.', 'AbortError');
  }
  const err = new Error('Transferência cancelada.');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError';
}

function isPermissionDeniedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return /PERMISSION_DENIED/i.test(raw);
}

function formatTransferError(err: unknown, fallback: string): Error {
  if (isAbortError(err)) return err instanceof Error ? err : createAbortError();
  if (isPermissionDeniedError(err)) {
    return new Error(
      'Permissão negada no Firebase Realtime Database ao transferir o arquivo. Confira as regras de leitura/escrita em /rooms.',
    );
  }
  if (err instanceof Error && err.message) return err;
  return new Error(fallback);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withChunkRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (isAbortError(err) || isPermissionDeniedError(err)) {
        throw formatTransferError(err, 'Erro ao transferir parte do arquivo.');
      }
      if (attempt < MAX_CHUNK_RETRIES) {
        await sleep(300 * attempt, signal);
      }
    }
  }
  throw formatTransferError(lastError, 'Erro ao transferir parte do arquivo.');
}

function formatSizeMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export interface FirebaseFileTransferProgress {
  loadedBytes: number;
  totalBytes: number;
  completedChunks: number;
  totalChunks: number;
  percent: number;
}

export interface UploadRoomFileParams {
  roomCode: string;
  transferId: string;
  docId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  chunkSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: FirebaseFileTransferProgress) => void;
}

export interface UploadRoomFileResult {
  transferId: string;
  sizeBytes: number;
  chunkSize: number;
  totalChunks: number;
}

export interface DownloadRoomFileParams {
  roomCode: string;
  transferId: string;
  totalBytes: number;
  chunkSize: number;
  totalChunks: number;
  signal?: AbortSignal;
  onProgress?: (progress: FirebaseFileTransferProgress) => void;
}

export async function clearRoomSharedFiles(roomCode: string): Promise<void> {
  const db = getFirebaseDatabase();
  if (!db) return;
  await remove(ref(db, getRoomFilesRootPath(roomCode)));
}

export async function uploadRoomFile(
  params: UploadRoomFileParams,
): Promise<UploadRoomFileResult> {
  const { bytes, signal } = params;
  if (bytes.byteLength <= 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }
  if (bytes.byteLength > MAX_SHARED_FILE_BYTES) {
    throw new Error(
      `Este arquivo tem ${formatSizeMb(bytes.byteLength)} MB (limite de 100 MB para envio direto pelo dispositivo). Para arquivos maiores, use a aba "Link do Google Drive".`,
    );
  }
  if (signal?.aborted) {
    throw createAbortError();
  }

  const db = getFirebaseDatabase();
  if (!db) {
    throw new Error(
      getFirebaseInitError() ??
        'Firebase Realtime Database não está configurado para enviar o arquivo.',
    );
  }

  const chunkSize = params.chunkSize ?? FILE_CHUNK_SIZE_BYTES;
  const totalChunks = Math.ceil(bytes.byteLength / chunkSize);
  const metaPath = getRoomFileMetaPath(params.roomCode);

  await remove(ref(db, getRoomFilesRootPath(params.roomCode)));
  if (signal?.aborted) {
    throw createAbortError();
  }

  await set(ref(db, metaPath), {
    transferId: params.transferId,
    docId: params.docId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    sizeBytes: bytes.byteLength,
    chunkSize,
    totalChunks,
    status: 'uploading',
    uploadedChunks: 0,
    updatedAt: Date.now(),
  });

  params.onProgress?.({
    loadedBytes: 0,
    totalBytes: bytes.byteLength,
    completedChunks: 0,
    totalChunks,
    percent: 0,
  });

  let nextIndex = 0;
  let completedChunks = 0;
  let loadedBytes = 0;
  let firstError: unknown = null;

  const workerCount = Math.min(UPLOAD_CONCURRENCY, totalChunks);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      if (firstError !== null) return;
      if (signal?.aborted) {
        firstError = createAbortError();
        return;
      }
      const index = nextIndex;
      if (index >= totalChunks) return;
      nextIndex += 1;

      const start = index * chunkSize;
      const end = Math.min(start + chunkSize, bytes.byteLength);
      const slice = bytes.subarray(start, end);
      const encoded = uint8ArrayToBase64(slice);
      const chunkRef = ref(
        db,
        getRoomFileChunkPath(params.roomCode, params.transferId, index),
      );

      try {
        await withChunkRetry(() => set(chunkRef, encoded), signal);
      } catch (err) {
        if (firstError === null) firstError = err;
        return;
      }

      completedChunks += 1;
      loadedBytes += slice.byteLength;
      const percent = Math.min(
        100,
        Math.round((loadedBytes / bytes.byteLength) * 100),
      );
      params.onProgress?.({
        loadedBytes,
        totalBytes: bytes.byteLength,
        completedChunks,
        totalChunks,
        percent,
      });

      if (completedChunks % 2 === 0 || completedChunks === totalChunks) {
        void set(ref(db, `${metaPath}/uploadedChunks`), completedChunks).catch(
          () => {
            // ignore non-fatal progress counter update failures
          },
        );
      }
    }
  });

  await Promise.all(workers);

  if (firstError !== null) {
    throw formatTransferError(
      firstError,
      'Não foi possível concluir o envio do arquivo para a sala.',
    );
  }
  if (signal?.aborted) {
    throw createAbortError();
  }

  await set(ref(db, metaPath), {
    transferId: params.transferId,
    docId: params.docId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    sizeBytes: bytes.byteLength,
    chunkSize,
    totalChunks,
    status: 'ready',
    uploadedChunks: totalChunks,
    updatedAt: Date.now(),
  });

  return {
    transferId: params.transferId,
    sizeBytes: bytes.byteLength,
    chunkSize,
    totalChunks,
  };
}

export async function downloadRoomFile(
  params: DownloadRoomFileParams,
): Promise<ArrayBuffer> {
  const { totalBytes, chunkSize, totalChunks, signal } = params;
  if (totalBytes <= 0 || chunkSize <= 0 || totalChunks <= 0) {
    throw new Error('Metadados do arquivo da sala são inválidos.');
  }
  if (signal?.aborted) {
    throw createAbortError();
  }

  const db = getFirebaseDatabase();
  if (!db) {
    throw new Error(
      getFirebaseInitError() ??
        'Firebase Realtime Database não está configurado para baixar o arquivo.',
    );
  }

  const assembled = new Uint8Array(totalBytes);
  params.onProgress?.({
    loadedBytes: 0,
    totalBytes,
    completedChunks: 0,
    totalChunks,
    percent: 0,
  });

  let nextIndex = 0;
  let completedChunks = 0;
  let loadedBytes = 0;
  let firstError: unknown = null;

  const workerCount = Math.min(DOWNLOAD_CONCURRENCY, totalChunks);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      if (firstError !== null) return;
      if (signal?.aborted) {
        firstError = createAbortError();
        return;
      }
      const index = nextIndex;
      if (index >= totalChunks) return;
      nextIndex += 1;

      const chunkRef = ref(
        db,
        getRoomFileChunkPath(params.roomCode, params.transferId, index),
      );

      let decoded: Uint8Array;
      try {
        const snap = await withChunkRetry(() => get(chunkRef), signal);
        if (!snap.exists() || typeof snap.val() !== 'string') {
          throw new Error(
            'O arquivo da sala não está mais disponível para download. Peça ao Proprietário para reenviar o arquivo.',
          );
        }
        decoded = base64ToUint8Array(snap.val() as string);
      } catch (err) {
        if (firstError === null) firstError = err;
        return;
      }

      const offset = index * chunkSize;
      if (offset + decoded.byteLength > assembled.byteLength) {
        if (firstError === null) {
          firstError = new Error(
            'Falha ao reconstruir o arquivo da sala (tamanho inesperado).',
          );
        }
        return;
      }

      assembled.set(decoded, offset);
      completedChunks += 1;
      loadedBytes += decoded.byteLength;
      const percent = Math.min(100, Math.round((loadedBytes / totalBytes) * 100));
      params.onProgress?.({
        loadedBytes,
        totalBytes,
        completedChunks,
        totalChunks,
        percent,
      });
    }
  });

  await Promise.all(workers);

  if (firstError !== null) {
    throw formatTransferError(
      firstError,
      'Não foi possível baixar o arquivo da sala.',
    );
  }
  if (signal?.aborted) {
    throw createAbortError();
  }

  return assembled.buffer;
}
