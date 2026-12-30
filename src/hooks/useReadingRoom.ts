import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getFirebaseConfigStatus,
  getOrCreateLocalUserId,
} from '@/services/firebase';
import {
  clearRoomSharedFiles,
  createFileTransferId,
  downloadRoomFile,
  FILE_CHUNK_SIZE_BYTES,
  MAX_SHARED_FILE_BYTES,
  uploadRoomFile,
} from '@/services/firebaseFileTransfer';
import {
  createFirebaseRoomSession,
  type FirebaseRoomSession,
} from '@/services/firebaseRoom';
import {
  downloadDriveFile,
  getGoogleDriveApiKey,
  resolveDriveResource,
  type DriveFileMetadata,
} from '@/services/googleDrive';
import {
  detectDocumentFormat,
  getMimeTypeForFormat,
  parseDocumentBuffer,
  type ParsedDocument,
} from '@/services/parsers';
import type {
  ChatMessage,
  ConnectionStatus,
  FirebaseConnectionState,
  PlaylistItem,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  TransferProgress,
  VoteDirection,
} from '@/types/room';
import { decideIncomingDocAction } from '@/utils/docSyncDecision';
import {
  getSavedHostedRoom,
  loadHostedRooms,
  removeHostedRoom,
  saveHostedRoom,
  type SavedHostedRoom,
} from '@/utils/hostedRooms';
import { syncBrowserUrl } from '@/utils/inviteLink';
import { getLocalFileProgress, saveLocalFileProgress } from '@/utils/localProgress';
import { filterAndSortLocalFiles } from '@/utils/playlistUtils';
import { generateRoomCode, isValidRoomCode, normalizeRoomCode } from '@/utils/roomCode';
import { getVotingSummary } from '@/utils/votingMachine';
import { useWakeLock } from './useWakeLock';

const NICKNAME_STORAGE_KEY = 'sala-de-leitura:nickname';

export interface PendingLocalResume {
  fileName: string;
  page: number;
  totalPages: number;
}

export interface LoadDriveOptions {
  initialEdition?: number;
  initialPage?: number;
}

export interface RoomNotice {
  text: string;
  tone: 'amber' | 'sage' | 'neutral';
}

function loadInitialNickname(): string {
  try {
    const saved = window.localStorage.getItem(NICKNAME_STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim().slice(0, 24);
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError';
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(Math.max(Math.round(index), 0), length - 1);
}

function findMatchingLocalFile(
  files: File[],
  targetName: string,
  targetIndex: number,
): File | null {
  if (files.length === 0) return null;
  const normalizedTarget = targetName.trim().toLowerCase();
  if (normalizedTarget) {
    const exactMatch = files.find(
      (file) => file.name.trim().toLowerCase() === normalizedTarget,
    );
    if (exactMatch) return exactMatch;
  }
  if (files.length > 1 && targetIndex >= 0 && targetIndex < files.length) {
    return files[targetIndex];
  }
  return null;
}

export function useReadingRoom() {
  const firebaseConfigStatus = useMemo(() => getFirebaseConfigStatus(), []);
  const localUserIdRef = useRef<string>(getOrCreateLocalUserId());

  const [nickname, setNicknameState] = useState<string>(loadInitialNickname);
  const [role, setRole] = useState<RoomRole | null>(null);
  const [roomCode, setRoomCode] = useState<string>('');
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle');
  const [connectionInfo, setConnectionInfo] = useState<FirebaseConnectionState>(() => ({
    localUserId: localUserIdRef.current,
    connected: false,
    databaseConfigured: firebaseConfigStatus.configured,
    phaseLabel: firebaseConfigStatus.configured
      ? 'Preparando conexão...'
      : 'Firebase não configurado',
    lastError: firebaseConfigStatus.errorMessage,
  }));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [isLoadingDocument, setIsLoadingDocument] = useState(false);
  const [transferProgress, setTransferProgress] = useState<TransferProgress | null>(null);
  const [roomState, setRoomState] = useState<SharedRoomState | null>(null);
  const [activeDocument, setActiveDocument] = useState<ParsedDocument | null>(null);
  const [savedHostedRooms, setSavedHostedRooms] = useState<SavedHostedRoom[]>(loadHostedRooms);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [roomNotFound, setRoomNotFound] = useState(false);
  const [pendingLocalResume, setPendingLocalResume] = useState<PendingLocalResume | null>(null);
  const [roomNotice, setRoomNotice] = useState<RoomNotice | null>(null);
  const [wasKicked, setWasKicked] = useState(false);

  const roleRef = useRef<RoomRole | null>(null);
  const roomCodeRef = useRef<string>('');
  const sessionRef = useRef<FirebaseRoomSession | null>(null);
  const roomStateRef = useRef<SharedRoomState | null>(null);
  const activeDocRef = useRef<ParsedDocument | null>(null);
  const roomNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localPlaylistFilesRef = useRef<File[]>([]);
  const hostDriveFolderRef = useRef<{
    folderId: string;
    folderName: string;
    files: DriveFileMetadata[];
  } | null>(null);
  const driveAbortRef = useRef<AbortController | null>(null);
  const fileTransferAbortRef = useRef<AbortController | null>(null);
  const lastLoadedDriveDocIdRef = useRef<string | null>(null);
  const lastLoadedLocalDocIdRef = useRef<string | null>(null);
  const lastDownloadingTransferIdRef = useRef<string | null>(null);
  const lastAutoUploadingDocIdRef = useRef<string | null>(null);
  const prevSyncedDocIdRef = useRef<string | null>(null);
  const isHostManualLoadInFlightRef = useRef(false);

  const isGoogleDriveConfigured = Boolean(getGoogleDriveApiKey());
  const inRoom = role !== null && roomCode.length > 0;
  const wakeLock = useWakeLock(inRoom);

  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);

  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  useEffect(() => {
    roomCodeRef.current = roomCode;
  }, [roomCode]);

  // Atualiza silenciosamente a URL enquanto estiver dentro da sala / lendo pasta ou arquivo do Drive
  useEffect(() => {
    if (!inRoom || !roomCode) return;
    const sourceType = roomState?.sourceType;
    if (sourceType === 'drive-folder' && roomState?.driveFolderId) {
      syncBrowserUrl({
        roomCode,
        driveFolderId: roomState.driveFolderId,
        edition: (roomState.activeEditionIndex ?? 0) + 1,
        page: roomState.currentPage ?? 1,
      });
      return;
    }
    if (sourceType === 'drive-file' && roomState?.activeDocument?.driveFileId) {
      syncBrowserUrl({
        roomCode,
        driveFileId: roomState.activeDocument.driveFileId,
        page: roomState.currentPage ?? 1,
      });
      return;
    }
    syncBrowserUrl({ roomCode });
  }, [
    inRoom,
    roomCode,
    roomState?.sourceType,
    roomState?.driveFolderId,
    roomState?.activeDocument?.driveFileId,
    roomState?.activeEditionIndex,
    roomState?.currentPage,
  ]);

  // Persiste o progresso local (Host rooms e última página de arquivos locais)
  useEffect(() => {
    if (!roomState || !roomState.roomCode) return;
    const doc = roomState.activeDocument;

    if (
      roomState.sourceType === 'local-sync' &&
      doc &&
      roomState.totalPages > 0 &&
      activeDocument?.id === doc.id
    ) {
      saveLocalFileProgress(doc.name, roomState.currentPage, roomState.totalPages);
    }

    if (roleRef.current !== 'host') return;
    if (roomState.sourceType === 'drive-folder' && roomState.driveFolderId) {
      setSavedHostedRooms(
        saveHostedRoom({
          roomCode: roomState.roomCode,
          lastPage: roomState.currentPage,
          activeEditionIndex: roomState.activeEditionIndex,
          driveFolderId: roomState.driveFolderId,
          driveFolderName: roomState.driveFolderName ?? null,
          driveDocument:
            doc?.source === 'drive' && doc.driveFileId
              ? {
                  fileId: doc.driveFileId,
                  fileName: doc.name,
                  mimeType: doc.mimeType,
                  size: doc.sizeBytes,
                  totalPages: doc.totalPages,
                }
              : undefined,
        }),
      );
    } else if (doc?.source === 'drive' && doc.driveFileId) {
      setSavedHostedRooms(
        saveHostedRoom({
          roomCode: roomState.roomCode,
          lastPage: roomState.currentPage,
          activeEditionIndex: 0,
          driveFolderId: null,
          driveFolderName: null,
          driveDocument: {
            fileId: doc.driveFileId,
            fileName: doc.name,
            mimeType: doc.mimeType,
            size: doc.sizeBytes,
            totalPages: doc.totalPages,
          },
        }),
      );
    } else if (doc?.source === 'local') {
      setSavedHostedRooms(
        saveHostedRoom({
          roomCode: roomState.roomCode,
          lastPage: roomState.currentPage,
          activeEditionIndex: roomState.activeEditionIndex,
          driveFolderId: null,
          driveFolderName: null,
          driveDocument: null,
        }),
      );
    }
  }, [activeDocument?.id, roomState, role]);

  const cancelPendingDriveDownload = useCallback(() => {
    if (driveAbortRef.current) {
      driveAbortRef.current.abort();
      driveAbortRef.current = null;
    }
  }, []);

  const cancelPendingFileTransfer = useCallback(() => {
    if (fileTransferAbortRef.current) {
      fileTransferAbortRef.current.abort();
      fileTransferAbortRef.current = null;
    }
  }, []);

  const setNickname = useCallback((value: string) => {
    const cleaned = value.slice(0, 24);
    setNicknameState(cleaned);
    try {
      const trimmed = cleaned.trim();
      if (trimmed) {
        window.localStorage.setItem(NICKNAME_STORAGE_KEY, trimmed);
      } else {
        window.localStorage.removeItem(NICKNAME_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const replaceActiveDocument = useCallback((nextDoc: ParsedDocument | null) => {
    const previous = activeDocRef.current;
    if (previous && previous !== nextDoc) {
      previous.destroy();
    }
    activeDocRef.current = nextDoc;
    setActiveDocument(nextDoc);
  }, []);

  const dismissRoomNotice = useCallback(() => {
    if (roomNoticeTimerRef.current !== null) {
      globalThis.clearTimeout(roomNoticeTimerRef.current);
      roomNoticeTimerRef.current = null;
    }
    setRoomNotice(null);
  }, []);

  const showRoomNotice = useCallback(
    (text: string, tone: RoomNotice['tone'] = 'neutral') => {
      if (roomNoticeTimerRef.current !== null) {
        globalThis.clearTimeout(roomNoticeTimerRef.current);
      }
      setRoomNotice({ text, tone });
      roomNoticeTimerRef.current = globalThis.setTimeout(() => {
        roomNoticeTimerRef.current = null;
        setRoomNotice(null);
      }, 4200);
    },
    [],
  );

  const teardownRoom = useCallback(() => {
    cancelPendingDriveDownload();
    cancelPendingFileTransfer();
    if (roomNoticeTimerRef.current !== null) {
      globalThis.clearTimeout(roomNoticeTimerRef.current);
      roomNoticeTimerRef.current = null;
    }
    if (sessionRef.current) {
      sessionRef.current.destroy();
      sessionRef.current = null;
    }
    replaceActiveDocument(null);
    localPlaylistFilesRef.current = [];
    hostDriveFolderRef.current = null;
    lastLoadedDriveDocIdRef.current = null;
    lastLoadedLocalDocIdRef.current = null;
    lastDownloadingTransferIdRef.current = null;
    lastAutoUploadingDocIdRef.current = null;
    prevSyncedDocIdRef.current = null;
    isHostManualLoadInFlightRef.current = false;
    roomStateRef.current = null;
    roleRef.current = null;
    roomCodeRef.current = '';
    setRoomState(null);
    setRole(null);
    setRoomCode('');
    setConnectionStatus('idle');
    setErrorMessage(null);
    setDocumentError(null);
    setTransferProgress(null);
    setIsLoadingDocument(false);
    setChatMessages([]);
    setRoomNotFound(false);
    setPendingLocalResume(null);
    setRoomNotice(null);
    setConnectionInfo({
      localUserId: localUserIdRef.current,
      connected: false,
      databaseConfigured: firebaseConfigStatus.configured,
      phaseLabel: firebaseConfigStatus.configured
        ? 'Preparando conexão...'
        : 'Firebase não configurado',
      lastError: firebaseConfigStatus.errorMessage,
    });
  }, [
    cancelPendingDriveDownload,
    cancelPendingFileTransfer,
    firebaseConfigStatus,
    replaceActiveDocument,
  ]);

  const uploadAndOpenHostLocalFile = useCallback(
    async (
      file: File,
      docId: string,
      options: {
        playlist: PlaylistItem[];
        activeEditionIndex: number;
        initialPage: number;
      },
    ): Promise<boolean> => {
      const format = detectDocumentFormat(file.name, file.type);
      if (!format) {
        setDocumentError(
          'Formato não suportado. Selecione arquivos .pdf, .cbz, .cbr ou .epub.',
        );
        return false;
      }
      if (file.size > MAX_SHARED_FILE_BYTES) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        setDocumentError(
          `Este arquivo tem ${sizeMb} MB (limite de 100 MB para envio direto pelo dispositivo). Para arquivos maiores, use a aba "Link do Google Drive".`,
        );
        return false;
      }

      cancelPendingDriveDownload();
      cancelPendingFileTransfer();
      const controller = new AbortController();
      fileTransferAbortRef.current = controller;
      isHostManualLoadInFlightRef.current = true;
      lastAutoUploadingDocIdRef.current = docId;

      setIsLoadingDocument(true);
      setDocumentError(null);
      setPendingLocalResume(null);
      setTransferProgress({
        active: true,
        direction: 'receiving',
        source: 'local',
        fileName: file.name,
        transferredBytes: file.size,
        totalBytes: file.size,
        percent: 25,
      });

      try {
        const buffer = await file.arrayBuffer();
        const uploadBytes = new Uint8Array(buffer.slice(0));
        if (controller.signal.aborted) return false;

        const parsed = await parseDocumentBuffer(buffer, {
          id: docId,
          name: file.name,
          format,
          mimeType: file.type || getMimeTypeForFormat(format),
        });

        if (controller.signal.aborted) {
          parsed.destroy();
          return false;
        }

        replaceActiveDocument(parsed);
        lastLoadedLocalDocIdRef.current = docId;
        setIsLoadingDocument(false);

        const transferId = createFileTransferId();
        const chunkSize = FILE_CHUNK_SIZE_BYTES;
        const totalChunks = Math.ceil(uploadBytes.byteLength / chunkSize);

        hostDriveFolderRef.current = null;
        await sessionRef.current?.setDocumentSource({
          source: {
            type: 'local-sync',
            docId,
            fileName: parsed.name,
            mimeType: parsed.mimeType,
            sizeBytes: uploadBytes.byteLength,
            totalPages: parsed.totalPages,
            playlist: options.playlist,
            fileTransferId: transferId,
            chunkSize,
            totalChunks,
            transferStatus: 'uploading',
          },
          activeEditionIndex: options.activeEditionIndex,
          initialPage: options.initialPage,
          totalPages: parsed.totalPages,
          guestInitialReady: false,
        });

        if (options.initialPage <= 1) {
          const savedProgress = getLocalFileProgress(parsed.name);
          if (
            savedProgress &&
            savedProgress.page > 1 &&
            savedProgress.page <= parsed.totalPages
          ) {
            setPendingLocalResume({
              fileName: parsed.name,
              page: savedProgress.page,
              totalPages: parsed.totalPages,
            });
          }
        }

        if (controller.signal.aborted) return false;

        setTransferProgress({
          active: true,
          direction: 'sending',
          source: 'firebase',
          fileName: parsed.name,
          transferredBytes: 0,
          totalBytes: uploadBytes.byteLength,
          percent: 0,
        });

        await uploadRoomFile({
          roomCode: roomCodeRef.current,
          transferId,
          docId,
          fileName: parsed.name,
          mimeType: parsed.mimeType,
          bytes: uploadBytes,
          chunkSize,
          signal: controller.signal,
          onProgress: (progress) => {
            if (controller.signal.aborted) return;
            setTransferProgress({
              active: true,
              direction: 'sending',
              source: 'firebase',
              fileName: parsed.name,
              transferredBytes: progress.loadedBytes,
              totalBytes: progress.totalBytes,
              percent: progress.percent,
            });
          },
        });

        if (controller.signal.aborted) return false;

        await sessionRef.current?.updateSourceTransferStatus({
          docId,
          transferStatus: 'ready',
          fileTransferId: transferId,
          chunkSize,
          totalChunks,
          sizeBytes: uploadBytes.byteLength,
          totalPages: parsed.totalPages,
        });

        globalThis.setTimeout(() => {
          if (!controller.signal.aborted) {
            setTransferProgress(null);
          }
        }, 350);

        return true;
      } catch (err) {
        if (isAbortError(err)) {
          if (
            fileTransferAbortRef.current === controller ||
            fileTransferAbortRef.current === null
          ) {
            setTransferProgress(null);
          }
          return false;
        }
        void sessionRef.current
          ?.updateSourceTransferStatus({
            docId,
            transferStatus: 'error',
          })
          .catch(() => {
            // ignore
          });
        setTransferProgress(null);
        setIsLoadingDocument(false);
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao enviar o arquivo selecionado para a sala.',
        );
        return false;
      } finally {
        if (fileTransferAbortRef.current === controller) {
          fileTransferAbortRef.current = null;
          isHostManualLoadInFlightRef.current = false;
          setIsLoadingDocument(false);
        }
      }
    },
    [cancelPendingDriveDownload, cancelPendingFileTransfer, replaceActiveDocument],
  );

  const downloadAndOpenRoomFile = useCallback(
    async (params: {
      docId: string;
      transferId: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      chunkSize: number;
      totalChunks: number;
    }): Promise<ParsedDocument | null> => {
      cancelPendingDriveDownload();
      cancelPendingFileTransfer();
      const controller = new AbortController();
      fileTransferAbortRef.current = controller;
      lastDownloadingTransferIdRef.current = params.transferId;

      setIsLoadingDocument(true);
      setDocumentError(null);
      setPendingLocalResume(null);

      try {
        void sessionRef.current?.setLocalReady(false).catch(() => {
          // ignore non-blocking ready update error
        });
        setTransferProgress({
          active: true,
          direction: 'receiving',
          source: 'firebase',
          fileName: params.fileName,
          transferredBytes: 0,
          totalBytes: params.sizeBytes,
          percent: 0,
        });

        const buffer = await downloadRoomFile({
          roomCode: roomCodeRef.current,
          transferId: params.transferId,
          totalBytes: params.sizeBytes,
          chunkSize: params.chunkSize,
          totalChunks: params.totalChunks,
          signal: controller.signal,
          onProgress: (progress) => {
            if (controller.signal.aborted) return;
            setTransferProgress({
              active: true,
              direction: 'receiving',
              source: 'firebase',
              fileName: params.fileName,
              transferredBytes: progress.loadedBytes,
              totalBytes: progress.totalBytes,
              percent: progress.percent,
            });
          },
        });

        if (controller.signal.aborted) return null;

        const parsed = await parseDocumentBuffer(buffer, {
          id: params.docId,
          name: params.fileName,
          format: detectDocumentFormat(params.fileName, params.mimeType) ?? undefined,
          mimeType: params.mimeType,
        });

        if (controller.signal.aborted) {
          parsed.destroy();
          return null;
        }

        replaceActiveDocument(parsed);
        lastLoadedLocalDocIdRef.current = params.docId;
        void sessionRef.current
          ?.reportDocumentTotalPages(params.docId, parsed.totalPages)
          .catch(() => {
            // ignore transient sync error
          });
        void sessionRef.current?.setLocalReady(true).catch(() => {
          // ignore transient sync error
        });

        globalThis.setTimeout(() => {
          if (!controller.signal.aborted) {
            setTransferProgress(null);
          }
        }, 350);

        return parsed;
      } catch (err) {
        if (isAbortError(err)) {
          if (
            fileTransferAbortRef.current === controller ||
            fileTransferAbortRef.current === null
          ) {
            setTransferProgress(null);
          }
          return null;
        }
        lastDownloadingTransferIdRef.current = null;
        setTransferProgress(null);
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao baixar o arquivo da sala.',
        );
        return null;
      } finally {
        if (fileTransferAbortRef.current === controller) {
          fileTransferAbortRef.current = null;
          setIsLoadingDocument(false);
        }
      }
    },
    [cancelPendingDriveDownload, cancelPendingFileTransfer, replaceActiveDocument],
  );

  const downloadAndOpenDriveDoc = useCallback(
    async (
      params: {
        docId: string;
        fileId: string;
        fileName: string;
        mimeType: string;
        size: number;
      },
      externalController?: AbortController,
    ): Promise<ParsedDocument | null> => {
      const apiKey = getGoogleDriveApiKey();
      if (!apiKey) {
        setDocumentError(
          'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
        );
        void sessionRef.current?.setLocalReady(false).catch(() => {
          // ignore
        });
        return null;
      }

      let controller = externalController;
      if (!controller) {
        cancelPendingDriveDownload();
        cancelPendingFileTransfer();
        controller = new AbortController();
        driveAbortRef.current = controller;
        setIsLoadingDocument(true);
        setDocumentError(null);
      }
      setPendingLocalResume(null);
      lastLoadedDriveDocIdRef.current = params.docId;

      try {
        void sessionRef.current?.setLocalReady(false).catch(() => {
          // ignore non-blocking ready update error
        });
        setTransferProgress({
          active: true,
          direction: 'receiving',
          source: 'drive',
          fileName: params.fileName,
          transferredBytes: 0,
          totalBytes: params.size,
          percent: 0,
        });

        const buffer = await downloadDriveFile(
          params.fileId,
          apiKey,
          params.size,
          (progress) => {
            if (controller.signal.aborted) return;
            setTransferProgress({
              active: true,
              direction: 'receiving',
              source: 'drive',
              fileName: params.fileName,
              transferredBytes: progress.loadedBytes,
              totalBytes: progress.totalBytes || params.size,
              percent: progress.percent,
            });
          },
          controller.signal,
        );

        if (controller.signal.aborted) return null;

        const parsed = await parseDocumentBuffer(buffer, {
          id: params.docId,
          name: params.fileName,
          format: detectDocumentFormat(params.fileName, params.mimeType) ?? undefined,
          mimeType: params.mimeType,
        });

        if (controller.signal.aborted) {
          parsed.destroy();
          return null;
        }

        replaceActiveDocument(parsed);
        void sessionRef.current
          ?.reportDocumentTotalPages(params.docId, parsed.totalPages)
          .catch(() => {
            // ignore transient sync error
          });
        void sessionRef.current?.setLocalReady(true).catch(() => {
          // ignore transient sync error
        });

        globalThis.setTimeout(() => {
          if (!controller.signal.aborted) {
            setTransferProgress(null);
          }
        }, 350);

        return parsed;
      } catch (err) {
        if (isAbortError(err)) {
          if (
            driveAbortRef.current === controller ||
            driveAbortRef.current === null
          ) {
            setTransferProgress(null);
          }
          return null;
        }
        lastLoadedDriveDocIdRef.current = null;
        setTransferProgress(null);
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar arquivo do Google Drive.',
        );
        return null;
      } finally {
        if (!externalController && driveAbortRef.current === controller) {
          driveAbortRef.current = null;
          setIsLoadingDocument(false);
        }
      }
    },
    [cancelPendingDriveDownload, cancelPendingFileTransfer, replaceActiveDocument],
  );

  const openHostDriveEdition = useCallback(
    async (
      folder: {
        folderId: string;
        folderName: string;
        files: DriveFileMetadata[];
      },
      index: number,
      initialPage = 1,
      externalController?: AbortController,
    ): Promise<boolean> => {
      if (roleRef.current !== 'host' || folder.files.length === 0) return false;
      const safeIndex = clampIndex(index, folder.files.length);
      const targetFile = folder.files[safeIndex];
      const docId = `drive-${targetFile.id}-ed-${safeIndex + 1}`;
      const playlist: PlaylistItem[] = folder.files.map((item) => ({
        id: item.id,
        name: item.name,
        size: item.size,
        mimeType: item.mimeType,
      }));

      hostDriveFolderRef.current = folder;
      localPlaylistFilesRef.current = [];
      let controller = externalController;
      if (!controller) {
        cancelPendingDriveDownload();
        cancelPendingFileTransfer();
        controller = new AbortController();
        driveAbortRef.current = controller;
        isHostManualLoadInFlightRef.current = true;
        setIsLoadingDocument(true);
        setDocumentError(null);
      } else {
        cancelPendingFileTransfer();
      }

      try {
        const parsed = await downloadAndOpenDriveDoc(
          {
            docId,
            fileId: targetFile.id,
            fileName: targetFile.name,
            mimeType: targetFile.mimeType,
            size: targetFile.size,
          },
          controller,
        );
        if (!parsed || controller.signal.aborted) return false;

        const clampedPage =
          parsed.totalPages > 0
            ? Math.min(Math.max(Math.round(initialPage), 1), parsed.totalPages)
            : 1;

        await sessionRef.current?.setDocumentSource({
          source: {
            type: 'drive-folder',
            driveFolderId: folder.folderId,
            driveFolderName: folder.folderName,
            driveFileId: targetFile.id,
            docId,
            fileName: targetFile.name,
            mimeType: targetFile.mimeType,
            sizeBytes: targetFile.size || parsed.sizeBytes,
            totalPages: parsed.totalPages,
            playlist,
          },
          activeEditionIndex: safeIndex,
          initialPage: clampedPage,
          totalPages: parsed.totalPages,
          guestInitialReady: false,
        });

        if (roomCodeRef.current) {
          void clearRoomSharedFiles(roomCodeRef.current).catch(() => {
            // ignore cleanup failure
          });
        }

        return true;
      } finally {
        if (!externalController && driveAbortRef.current === controller) {
          driveAbortRef.current = null;
          isHostManualLoadInFlightRef.current = false;
          setIsLoadingDocument(false);
        }
      }
    },
    [cancelPendingDriveDownload, cancelPendingFileTransfer, downloadAndOpenDriveDoc],
  );

  const loadFromGoogleDrive = useCallback(
    async (linkOrId: string, options: LoadDriveOptions = {}): Promise<boolean> => {
      if (roleRef.current !== 'host') return false;

      const apiKey = getGoogleDriveApiKey();
      if (!apiKey) {
        setDocumentError(
          'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
        );
        return false;
      }

      cancelPendingDriveDownload();
      cancelPendingFileTransfer();
      const controller = new AbortController();
      driveAbortRef.current = controller;
      isHostManualLoadInFlightRef.current = true;

      setIsLoadingDocument(true);
      setDocumentError(null);
      setPendingLocalResume(null);

      try {
        const resolved = await resolveDriveResource(
          linkOrId,
          apiKey,
          controller.signal,
        );
        if (controller.signal.aborted) return false;

        if (resolved.kind === 'folder') {
          const folderState = {
            folderId: resolved.folderId,
            folderName: resolved.folderName,
            files: resolved.files,
          };
          const targetIndex = clampIndex(
            (options.initialEdition ?? 1) - 1,
            resolved.files.length,
          );
          return await openHostDriveEdition(
            folderState,
            targetIndex,
            options.initialPage ?? 1,
            controller,
          );
        }

        const driveMeta = resolved.file;
        const docId = `drive-${driveMeta.id}-ed-1`;
        hostDriveFolderRef.current = null;
        localPlaylistFilesRef.current = [];

        const parsed = await downloadAndOpenDriveDoc(
          {
            docId,
            fileId: driveMeta.id,
            fileName: driveMeta.name,
            mimeType: driveMeta.mimeType,
            size: driveMeta.size,
          },
          controller,
        );
        if (!parsed || controller.signal.aborted) return false;

        const clampedPage =
          parsed.totalPages > 0
            ? Math.min(Math.max(Math.round(options.initialPage ?? 1), 1), parsed.totalPages)
            : 1;

        await sessionRef.current?.setDocumentSource({
          source: {
            type: 'drive-file',
            driveFileId: driveMeta.id,
            docId,
            fileName: driveMeta.name,
            mimeType: driveMeta.mimeType,
            sizeBytes: driveMeta.size || parsed.sizeBytes,
            totalPages: parsed.totalPages,
            playlist: [
              {
                id: driveMeta.id,
                name: driveMeta.name,
                size: driveMeta.size || parsed.sizeBytes,
                mimeType: driveMeta.mimeType,
              },
            ],
          },
          activeEditionIndex: 0,
          initialPage: clampedPage,
          totalPages: parsed.totalPages,
          guestInitialReady: false,
        });

        if (roomCodeRef.current) {
          void clearRoomSharedFiles(roomCodeRef.current).catch(() => {
            // ignore cleanup failure
          });
        }

        return true;
      } catch (err) {
        if (isAbortError(err)) {
          if (
            driveAbortRef.current === controller ||
            driveAbortRef.current === null
          ) {
            setTransferProgress(null);
          }
          return false;
        }
        setTransferProgress(null);
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar arquivo ou pasta do Google Drive.',
        );
        return false;
      } finally {
        if (driveAbortRef.current === controller) {
          driveAbortRef.current = null;
          isHostManualLoadInFlightRef.current = false;
          setIsLoadingDocument(false);
        } else if (controller.signal.aborted && driveAbortRef.current === null) {
          isHostManualLoadInFlightRef.current = false;
          setTransferProgress(null);
          setIsLoadingDocument(false);
        }
      }
    },
    [
      cancelPendingDriveDownload,
      cancelPendingFileTransfer,
      downloadAndOpenDriveDoc,
      openHostDriveEdition,
    ],
  );

  const selectEdition = useCallback(
    async (editionIndex: number, initialPage = 1): Promise<boolean> => {
      if (roleRef.current !== 'host') return false;
      if (hostDriveFolderRef.current) {
        return openHostDriveEdition(
          hostDriveFolderRef.current,
          editionIndex,
          initialPage,
        );
      }

      const currentState = roomStateRef.current;
      if (
        currentState?.sourceType === 'drive-folder' &&
        currentState.playlist.length > 0
      ) {
        const safeIndex = clampIndex(editionIndex, currentState.playlist.length);
        const item = currentState.playlist[safeIndex];
        if (!item?.id) return false;
        const docId = `drive-${item.id}-ed-${safeIndex + 1}`;
        cancelPendingDriveDownload();
        cancelPendingFileTransfer();
        const controller = new AbortController();
        driveAbortRef.current = controller;
        isHostManualLoadInFlightRef.current = true;
        setIsLoadingDocument(true);
        setDocumentError(null);
        try {
          const parsed = await downloadAndOpenDriveDoc(
            {
              docId,
              fileId: item.id,
              fileName: item.name,
              mimeType: item.mimeType || 'application/pdf',
              size: item.size ?? 0,
            },
            controller,
          );
          if (!parsed || controller.signal.aborted) return false;
          await sessionRef.current?.setDocumentSource({
            source: {
              type: 'drive-folder',
              driveFolderId: currentState.driveFolderId,
              driveFolderName: currentState.driveFolderName,
              driveFileId: item.id,
              docId,
              fileName: item.name,
              mimeType: item.mimeType,
              sizeBytes: item.size ?? parsed.sizeBytes,
              totalPages: parsed.totalPages,
              playlist: currentState.playlist,
            },
            activeEditionIndex: safeIndex,
            initialPage,
            totalPages: parsed.totalPages,
            guestInitialReady: false,
          });
          return true;
        } finally {
          if (driveAbortRef.current === controller) {
            driveAbortRef.current = null;
            isHostManualLoadInFlightRef.current = false;
            setIsLoadingDocument(false);
          }
        }
      }

      const files = localPlaylistFilesRef.current;
      if (files.length > 0) {
        const safeIndex = clampIndex(editionIndex, files.length);
        const file = files[safeIndex];
        const playlist: PlaylistItem[] = files.map((item) => ({
          name: item.name,
          size: item.size,
          mimeType: item.type || undefined,
        }));
        const docId = `local-ed-${safeIndex + 1}-${file.name}`;
        return uploadAndOpenHostLocalFile(file, docId, {
          playlist,
          activeEditionIndex: safeIndex,
          initialPage,
        });
      }

      if (currentState?.sourceType === 'local-sync') {
        setDocumentError(
          'Estes arquivos locais estão no dispositivo do Proprietário anterior. Clique em "Arquivo" para abrir novos arquivos do seu dispositivo ou do Google Drive.',
        );
        return false;
      }

      return false;
    },
    [
      cancelPendingDriveDownload,
      cancelPendingFileTransfer,
      downloadAndOpenDriveDoc,
      openHostDriveEdition,
      uploadAndOpenHostLocalFile,
    ],
  );

  const advanceToNextEdition = useCallback(async (): Promise<boolean> => {
    const current = roomStateRef.current;
    if (!current || roleRef.current !== 'host') return false;
    if (current.activeEditionIndex + 1 >= current.playlist.length) return false;
    return selectEdition(current.activeEditionIndex + 1, 1);
  }, [selectEdition]);

  const startSession = useCallback(
    (
      nextRole: RoomRole,
      rawCode: string,
      options?: { skipSavedAutoRestore?: boolean },
    ) => {
      if (!firebaseConfigStatus.configured) {
        setErrorMessage(
          firebaseConfigStatus.errorMessage ??
            'Firebase Realtime Database não configurado.',
        );
        return;
      }

      const normalized = normalizeRoomCode(rawCode);
      if (!isValidRoomCode(normalized)) {
        setErrorMessage('Informe um código de sala válido (mínimo 4 caracteres).');
        return;
      }

      const previousSaved =
        nextRole === 'host' && !options?.skipSavedAutoRestore
          ? getSavedHostedRoom(normalized)
          : null;

      teardownRoom();

      const safeNickname =
        nickname.trim() || (nextRole === 'host' ? 'Proprietário' : 'Convidado');
      const localUserId = localUserIdRef.current;

      roleRef.current = nextRole;
      roomCodeRef.current = normalized;
      setRole(nextRole);
      setRoomCode(normalized);
      setWasKicked(false);
      setErrorMessage(null);
      setDocumentError(null);
      setRoomNotFound(false);
      syncBrowserUrl({ roomCode: normalized });

      if (nextRole === 'host') {
        setSavedHostedRooms(
          saveHostedRoom({
            roomCode: normalized,
            lastPage: previousSaved?.lastPage ?? 1,
            activeEditionIndex: previousSaved?.activeEditionIndex ?? 0,
            driveFolderId: previousSaved?.driveFolderId ?? null,
            driveFolderName: previousSaved?.driveFolderName ?? null,
            driveDocument: previousSaved?.driveDocument ?? null,
          }),
        );
      }

      const session = createFirebaseRoomSession({
        roomCode: normalized,
        role: nextRole,
        nickname: safeNickname,
        localUserId,
        callbacks: {
          onStatusChange(status, msg) {
            setConnectionStatus(status);
            if (msg) {
              setErrorMessage(msg);
            } else if (status === 'connected') {
              setErrorMessage(null);
            }
            if (status === 'connected') {
              setRoomNotFound(false);
            }
          },
          onConnectionInfoChange(info) {
            setConnectionInfo(info);
          },
          onRoomNotFound() {
            setRoomNotFound(true);
          },
          onRoleChange(newRole, info) {
            roleRef.current = newRole;
            setRole(newRole);
            const activeCode = roomCodeRef.current;
            const current = roomStateRef.current;
            if (newRole === 'host') {
              if (activeCode) {
                const doc = current?.activeDocument;
                setSavedHostedRooms(
                  saveHostedRoom({
                    roomCode: activeCode,
                    lastPage: current?.currentPage ?? 1,
                    activeEditionIndex: current?.activeEditionIndex ?? 0,
                    driveFolderId: current?.driveFolderId ?? null,
                    driveFolderName: current?.driveFolderName ?? null,
                    driveDocument:
                      doc?.source === 'drive' && doc.driveFileId
                        ? {
                            fileId: doc.driveFileId,
                            fileName: doc.name,
                            mimeType: doc.mimeType,
                            size: doc.sizeBytes,
                            totalPages: doc.totalPages,
                          }
                        : undefined,
                  }),
                );
              }
              showRoomNotice('Você agora é o Proprietário da sala!', 'amber');
            } else {
              if (activeCode) {
                setSavedHostedRooms(removeHostedRoom(activeCode));
              }
              const targetName = info.newHostName?.trim() || 'outro participante';
              showRoomNotice(`Liderança transferida para ${targetName}.`, 'neutral');
            }
          },
          onHostChanged(info) {
            const targetName = info.newHostName?.trim() || 'outro participante';
            showRoomNotice(`${targetName} agora é o Proprietário da sala.`, 'neutral');
          },
          onKicked(reason) {
            teardownRoom();
            syncBrowserUrl({});
            setWasKicked(true);
            setErrorMessage(reason);
          },
          onBootstrapComplete(existingHasSource) {
            if (
              nextRole === 'host' &&
              !options?.skipSavedAutoRestore &&
              !existingHasSource &&
              getGoogleDriveApiKey()
            ) {
              if (previousSaved?.driveFolderId) {
                void loadFromGoogleDrive(previousSaved.driveFolderId, {
                  initialEdition: (previousSaved.activeEditionIndex ?? 0) + 1,
                  initialPage: previousSaved.lastPage,
                });
              } else if (previousSaved?.driveDocument) {
                void loadFromGoogleDrive(previousSaved.driveDocument.fileId, {
                  initialPage: previousSaved.lastPage,
                });
              }
            }
          },
          onChatMessages(messages) {
            setChatMessages(messages);
          },
          onStateSync(incomingState) {
            roomStateRef.current = incomingState;
            setRoomState(incomingState);

            const incomingDoc = incomingState.activeDocument;
            const loadedDoc = activeDocRef.current;
            const prevSyncedDocId = prevSyncedDocIdRef.current;
            prevSyncedDocIdRef.current = incomingDoc?.id ?? null;

            const action = decideIncomingDocAction({
              role: roleRef.current,
              isHostManualLoadInFlight: isHostManualLoadInFlightRef.current,
              prevSyncedDocId,
              incomingDoc,
              loadedDocId: loadedDoc?.id ?? null,
              lastLoadedDriveDocId: lastLoadedDriveDocIdRef.current,
              lastDownloadingTransferId: lastDownloadingTransferIdRef.current,
              lastAutoUploadingDocId: lastAutoUploadingDocIdRef.current,
            });

            switch (action.type) {
              case 'noop':
                return;

              case 'clear':
                cancelPendingDriveDownload();
                cancelPendingFileTransfer();
                if (loadedDoc) {
                  replaceActiveDocument(null);
                }
                lastLoadedDriveDocIdRef.current = null;
                lastLoadedLocalDocIdRef.current = null;
                lastDownloadingTransferIdRef.current = null;
                lastAutoUploadingDocIdRef.current = null;
                setTransferProgress(null);
                setIsLoadingDocument(false);
                return;

              case 'download-drive':
                if (action.doc.driveFileId) {
                  void downloadAndOpenDriveDoc({
                    docId: action.doc.id,
                    fileId: action.doc.driveFileId,
                    fileName: action.doc.name,
                    mimeType: action.doc.mimeType,
                    size: action.doc.sizeBytes,
                  });
                }
                return;

              case 'host-auto-upload': {
                const matched = findMatchingLocalFile(
                  localPlaylistFilesRef.current,
                  action.doc.name,
                  incomingState.activeEditionIndex,
                );
                if (matched) {
                  lastAutoUploadingDocIdRef.current = action.doc.id;
                  void uploadAndOpenHostLocalFile(matched, action.doc.id, {
                    playlist: incomingState.playlist,
                    activeEditionIndex: incomingState.activeEditionIndex,
                    initialPage: 1,
                  });
                } else {
                  if (loadedDoc) {
                    replaceActiveDocument(null);
                  }
                  void sessionRef.current
                    ?.updateSourceTransferStatus({
                      docId: action.doc.id,
                      transferStatus: 'error',
                    })
                    .catch(() => {
                      // ignore
                    });
                  setDocumentError(
                    'Selecione a pasta/arquivos novamente para enviar a próxima edição.',
                  );
                }
                return;
              }

              case 'guest-await-upload':
                if (loadedDoc) {
                  replaceActiveDocument(null);
                }
                return;

              case 'transfer-error':
                if (loadedDoc) {
                  replaceActiveDocument(null);
                }
                if (roleRef.current === 'guest') {
                  setDocumentError(
                    'O Proprietário não conseguiu concluir o envio do arquivo. Peça para enviar novamente.',
                  );
                }
                return;

              case 'download-room-file':
                if (
                  action.doc.fileTransferId &&
                  action.doc.chunkSize &&
                  action.doc.totalChunks
                ) {
                  void downloadAndOpenRoomFile({
                    docId: action.doc.id,
                    transferId: action.doc.fileTransferId,
                    fileName: action.doc.name,
                    mimeType: action.doc.mimeType,
                    sizeBytes: action.doc.sizeBytes,
                    chunkSize: action.doc.chunkSize,
                    totalChunks: action.doc.totalChunks,
                  });
                }
                return;
            }
          },
        },
      });

      sessionRef.current = session;
      session.start();
    },
    [
      cancelPendingDriveDownload,
      cancelPendingFileTransfer,
      downloadAndOpenDriveDoc,
      downloadAndOpenRoomFile,
      firebaseConfigStatus,
      loadFromGoogleDrive,
      nickname,
      replaceActiveDocument,
      showRoomNotice,
      teardownRoom,
      uploadAndOpenHostLocalFile,
    ],
  );

  const createRoom = useCallback(() => {
    const code = generateRoomCode();
    startSession('host', code);
  }, [startSession]);

  const createRoomAndResumeDrive = useCallback(
    (target: {
      driveFolderId?: string | null;
      driveFileId?: string | null;
      edition: number;
      page: number;
    }) => {
      const resourceId = target.driveFolderId || target.driveFileId;
      if (!resourceId) return;
      const code = generateRoomCode();
      startSession('host', code, { skipSavedAutoRestore: true });
      void loadFromGoogleDrive(resourceId, {
        initialEdition: target.edition,
        initialPage: target.page,
      });
    },
    [loadFromGoogleDrive, startSession],
  );

  const reopenHostRoom = useCallback(
    (code: string) => {
      startSession('host', code);
    },
    [startSession],
  );

  const joinRoom = useCallback(
    (code: string) => {
      startSession('guest', code);
    },
    [startSession],
  );

  const claimHostRoom = useCallback(() => {
    if (!roomCodeRef.current) return;
    startSession('host', roomCodeRef.current);
  }, [startSession]);

  const leaveRoom = useCallback(() => {
    const wasHost = roleRef.current === 'host';
    const leavingCode = roomCodeRef.current;
    teardownRoom();
    setWasKicked(false);
    if (wasHost && leavingCode) {
      void clearRoomSharedFiles(leavingCode).catch(() => {
        // ignore cleanup failure
      });
    }
    syncBrowserUrl({});
  }, [teardownRoom]);

  const forgetHostedRoom = useCallback((code: string) => {
    setSavedHostedRooms(removeHostedRoom(code));
  }, []);

  const selectLocalFiles = useCallback(
    async (files: FileList | File[]) => {
      if (roleRef.current !== 'host') return;
      const filtered = filterAndSortLocalFiles(files);
      if (filtered.length === 0) {
        setDocumentError(
          'Nenhum arquivo suportado (.pdf, .cbz, .cbr ou .epub) foi encontrado na seleção.',
        );
        return;
      }

      localPlaylistFilesRef.current = filtered;
      hostDriveFolderRef.current = null;

      const file = filtered[0];
      const playlist: PlaylistItem[] = filtered.map((item) => ({
        name: item.name,
        size: item.size,
        mimeType: item.type || undefined,
      }));
      const docId = `local-ed-1-${file.name}`;
      await uploadAndOpenHostLocalFile(file, docId, {
        playlist,
        activeEditionIndex: 0,
        initialPage: 1,
      });
    },
    [uploadAndOpenHostLocalFile],
  );

  const selectLocalFile = useCallback(
    async (file: File) => {
      await selectLocalFiles([file]);
    },
    [selectLocalFiles],
  );

  const retryDocumentDownload = useCallback(() => {
    const doc = roomStateRef.current?.activeDocument;
    if (!doc) return;
    setDocumentError(null);

    if (doc.source === 'drive' && doc.driveFileId) {
      lastLoadedDriveDocIdRef.current = null;
      void downloadAndOpenDriveDoc({
        docId: doc.id,
        fileId: doc.driveFileId,
        fileName: doc.name,
        mimeType: doc.mimeType,
        size: doc.sizeBytes,
      });
      return;
    }

    if (
      doc.source === 'local' &&
      doc.transferStatus === 'ready' &&
      doc.fileTransferId &&
      doc.chunkSize &&
      doc.totalChunks
    ) {
      lastDownloadingTransferIdRef.current = null;
      void downloadAndOpenRoomFile({
        docId: doc.id,
        transferId: doc.fileTransferId,
        fileName: doc.name,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        chunkSize: doc.chunkSize,
        totalChunks: doc.totalChunks,
      });
    }
  }, [downloadAndOpenDriveDoc, downloadAndOpenRoomFile]);

  const cancelDocumentLoad = useCallback(() => {
    cancelPendingDriveDownload();
    cancelPendingFileTransfer();
    isHostManualLoadInFlightRef.current = false;
    lastLoadedDriveDocIdRef.current = activeDocRef.current?.id ?? null;
    lastDownloadingTransferIdRef.current = null;
    setIsLoadingDocument(false);
    setTransferProgress(null);
    void sessionRef.current?.setLocalReady(true).catch(() => {
      // ignore transient sync error
    });
  }, [cancelPendingDriveDownload, cancelPendingFileTransfer]);

  const toggleVote = useCallback((direction: VoteDirection) => {
    void sessionRef.current?.toggleVote(direction);
  }, []);

  const clearVote = useCallback(() => {
    void sessionRef.current?.clearVote();
  }, []);

  const setReadingMode = useCallback((mode: ReadingMode) => {
    void sessionRef.current?.setReadingMode(mode);
  }, []);

  const jumpToPage = useCallback((page: number) => {
    setPendingLocalResume(null);
    void sessionRef.current?.jumpToPage(page);
  }, []);

  const acceptLocalResume = useCallback(() => {
    if (!pendingLocalResume) return;
    const targetPage = pendingLocalResume.page;
    setPendingLocalResume(null);
    jumpToPage(targetPage);
  }, [jumpToPage, pendingLocalResume]);

  const dismissLocalResume = useCallback(() => {
    setPendingLocalResume(null);
  }, []);

  const sendChatMessage = useCallback((rawText: string) => {
    void sessionRef.current?.sendChatMessage(rawText);
  }, []);

  const kickParticipant = useCallback(
    async (targetUserId: string): Promise<boolean> => {
      const session = sessionRef.current;
      if (!session) return false;
      try {
        const res = await session.kickParticipant(targetUserId);
        if (res.ok) {
          showRoomNotice(
            `${res.nickname || 'Participante'} foi removido da sala.`,
            'neutral',
          );
          return true;
        }
        if (res.error) setErrorMessage(res.error);
        return false;
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Não foi possível expulsar o participante.',
        );
        return false;
      }
    },
    [showRoomNotice],
  );

  const unbanParticipant = useCallback(
    async (targetUserId: string): Promise<boolean> => {
      const session = sessionRef.current;
      if (!session) return false;
      try {
        const res = await session.unbanParticipant(targetUserId);
        if (res.ok) {
          showRoomNotice(
            `${res.nickname || 'Participante'} pode entrar na sala novamente.`,
            'sage',
          );
          return true;
        }
        if (res.error) setErrorMessage(res.error);
        return false;
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Não foi possível liberar o participante.',
        );
        return false;
      }
    },
    [showRoomNotice],
  );

  const transferLeadership = useCallback(async (targetUserId: string): Promise<boolean> => {
    const session = sessionRef.current;
    if (!session) return false;
    try {
      const res = await session.transferLeadership(targetUserId);
      if (res.ok) {
        return true;
      }
      if (res.error) setErrorMessage(res.error);
      return false;
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível transferir a liderança.',
      );
      return false;
    }
  }, []);

  const retryConnection = useCallback(() => {
    setErrorMessage(null);
    setRoomNotFound(false);
    sessionRef.current?.forceReconnect();
  }, []);

  // Reconexão automática mobile (Safari / retorno do WhatsApp / volta de rede)
  useEffect(() => {
    if (!inRoom) return;
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        sessionRef.current?.reconnect();
      }
    };
    const handlePageShow = () => {
      sessionRef.current?.reconnect();
    };
    const handleOnline = () => {
      sessionRef.current?.reconnect();
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
    };
  }, [inRoom]);

  // Limpa recursos (Object URLs, PDF worker, listeners Firebase, downloads Drive/arquivos) ao desmontar
  useEffect(() => {
    return () => {
      cancelPendingDriveDownload();
      cancelPendingFileTransfer();
      if (roomNoticeTimerRef.current !== null) {
        globalThis.clearTimeout(roomNoticeTimerRef.current);
        roomNoticeTimerRef.current = null;
      }
      if (sessionRef.current) {
        sessionRef.current.destroy();
        sessionRef.current = null;
      }
      if (activeDocRef.current) {
        activeDocRef.current.destroy();
        activeDocRef.current = null;
      }
    };
  }, [cancelPendingDriveDownload, cancelPendingFileTransfer]);

  const votingSummary = useMemo(() => {
    if (!roomState) {
      return {
        participantCount: 0,
        downloadingCount: 0,
        nextVotes: 0,
        prevVotes: 0,
        nextVoters: [],
        prevVoters: [],
        localVote: null,
        isSplit: false,
        canVotePrev: false,
        canVoteNext: false,
        hasNextEdition: false,
        isNextEditionVote: false,
        leadingDirection: null,
        leadingCount: 0,
      };
    }
    return getVotingSummary(roomState, localUserIdRef.current);
  }, [roomState]);

  return {
    inRoom,
    role,
    roomCode,
    nickname,
    setNickname,
    localUserId: localUserIdRef.current,
    connectionStatus,
    connectionInfo,
    firebaseConfigStatus,
    errorMessage,
    documentError,
    setDocumentError,
    isLoadingDocument,
    transferProgress,
    roomState,
    activeDocument,
    votingSummary,
    wakeLock,
    isGoogleDriveConfigured,
    savedHostedRooms,
    chatMessages,
    roomNotFound,
    pendingLocalResume,
    roomNotice,
    dismissRoomNotice,
    wasKicked,
    createRoom,
    createRoomAndResumeDrive,
    reopenHostRoom,
    joinRoom,
    claimHostRoom,
    leaveRoom,
    forgetHostedRoom,
    retryConnection,
    retryDocumentDownload,
    cancelDocumentLoad,
    selectLocalFile,
    selectLocalFiles,
    loadFromGoogleDrive,
    selectEdition,
    advanceToNextEdition,
    acceptLocalResume,
    dismissLocalResume,
    toggleVote,
    clearVote,
    setReadingMode,
    jumpToPage,
    sendChatMessage,
    kickParticipant,
    unbanParticipant,
    transferLeadership,
  };
}
