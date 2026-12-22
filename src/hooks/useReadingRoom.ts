import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  downloadDriveFile,
  getGoogleDriveApiKey,
  resolveDriveResource,
  type DriveFileMetadata,
} from '@/services/googleDrive';
import { createRoomTransport, type RoomTransport } from '@/services/p2p';
import {
  detectDocumentFormat,
  getMimeTypeForFormat,
  parseDocumentBuffer,
  type ParsedDocument,
} from '@/services/parsers';
import type {
  ActiveDocumentMeta,
  ChatMessage,
  ConnectionDiagnostics,
  ConnectionStatus,
  DriveDocumentPayload,
  PlaylistItem,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  TransferProgress,
  VoteDirection,
} from '@/types/room';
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
import {
  createInitialRoomState,
  getVotingSummary,
  roomStateReducer,
  type RoomStateAction,
} from '@/utils/votingMachine';
import { useWakeLock } from './useWakeLock';

const NICKNAME_STORAGE_KEY = 'sala-de-leitura:nickname';
const MAX_CHAT_MESSAGES = 100;
const MAX_CHAT_LENGTH = 500;

export interface PendingLocalResume {
  fileName: string;
  page: number;
  totalPages: number;
}

export interface LoadDriveOptions {
  initialEdition?: number;
  initialPage?: number;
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

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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

export function useReadingRoom() {
  const [nickname, setNicknameState] = useState<string>(loadInitialNickname);
  const [role, setRole] = useState<RoomRole | null>(null);
  const [roomCode, setRoomCode] = useState<string>('');
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [isLoadingDocument, setIsLoadingDocument] = useState(false);
  const [transferProgress, setTransferProgress] = useState<TransferProgress | null>(null);
  const [roomState, setRoomState] = useState<SharedRoomState | null>(null);
  const [activeDocument, setActiveDocument] = useState<ParsedDocument | null>(null);
  const [savedHostedRooms, setSavedHostedRooms] = useState<SavedHostedRoom[]>(loadHostedRooms);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [hostUnavailable, setHostUnavailable] = useState(false);
  const [hostIdInUse, setHostIdInUse] = useState(false);
  const [pendingLocalResume, setPendingLocalResume] = useState<PendingLocalResume | null>(null);

  const localPeerIdRef = useRef<string>(generateId('p'));
  const [diagnostics, setDiagnostics] = useState<ConnectionDiagnostics>(() => ({
    localPeerId: localPeerIdRef.current,
    signalingState: 'idle',
    iceState: 'idle',
    iceTransportMode: 'STUN',
    meteredTurnStatus: 'idle',
    phaseLabel: 'Preparando conexão...',
    lastError: null,
  }));
  const roleRef = useRef<RoomRole | null>(null);
  const roomCodeRef = useRef<string>('');
  const transportRef = useRef<RoomTransport | null>(null);
  const roomStateRef = useRef<SharedRoomState | null>(null);
  const activeDocRef = useRef<ParsedDocument | null>(null);
  const hostFileBufferRef = useRef<{
    meta: ActiveDocumentMeta;
    buffer: ArrayBuffer;
  } | null>(null);
  const hostLocalPlaylistFilesRef = useRef<File[]>([]);
  const hostDriveFolderRef = useRef<{
    folderId: string;
    folderName: string;
    files: DriveFileMetadata[];
  } | null>(null);
  const hostDriveDocRef = useRef<DriveDocumentPayload | null>(null);
  const driveAbortRef = useRef<AbortController | null>(null);
  const lastRequestedDocIdRef = useRef<string | null>(null);
  const lastDriveDocIdRef = useRef<string | null>(null);
  const selectEditionRef = useRef<(index: number, initialPage?: number) => Promise<boolean>>(
    async () => false,
  );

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

  const appendChatMessage = useCallback((message: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      const next = [...prev, message];
      return next.length > MAX_CHAT_MESSAGES
        ? next.slice(next.length - MAX_CHAT_MESSAGES)
        : next;
    });
  }, []);

  const cancelPendingDriveDownload = useCallback(() => {
    if (driveAbortRef.current) {
      driveAbortRef.current.abort();
      driveAbortRef.current = null;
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

  const applyHostAction = useCallback((action: RoomStateAction) => {
    const current = roomStateRef.current;
    if (!current) return;
    let next = roomStateReducer(current, action);

    // Captura avanço automático ao fim da edição antes de transmitir o estado limpo
    const pendingNextEdition = next.pendingAdvanceEditionIndex;
    if (pendingNextEdition !== null && pendingNextEdition !== undefined) {
      next = roomStateReducer(next, { type: 'CLEAR_PENDING_EDITION_ADVANCE' });
      roomStateRef.current = next;
      setRoomState(next);
      transportRef.current?.broadcastState(next);
      void selectEditionRef.current(pendingNextEdition, 1);
      return;
    }

    roomStateRef.current = next;
    setRoomState(next);
    transportRef.current?.broadcastState(next);

    if (roleRef.current === 'host' && next.roomCode) {
      const doc = next.activeDocument;

      // Salva progresso por nome de arquivo local ao virar página ou pular no Modo Rolagem
      if (
        next.sourceType === 'local-playlist' &&
        doc &&
        next.totalPages > 0 &&
        (action.type === 'JUMP_TO_PAGE' || action.type === 'TOGGLE_VOTE')
      ) {
        saveLocalFileProgress(doc.name, next.currentPage, next.totalPages);
      }

      if (next.sourceType === 'drive-folder' && next.driveFolderId) {
        setSavedHostedRooms(
          saveHostedRoom({
            roomCode: next.roomCode,
            lastPage: next.currentPage,
            activeEditionIndex: next.activeEditionIndex,
            driveFolderId: next.driveFolderId,
            driveFolderName: next.driveFolderName ?? null,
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
            roomCode: next.roomCode,
            lastPage: next.currentPage,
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
      } else if (doc?.source === 'p2p') {
        setSavedHostedRooms(
          saveHostedRoom({
            roomCode: next.roomCode,
            lastPage: next.currentPage,
            activeEditionIndex: next.activeEditionIndex,
            driveFolderId: null,
            driveFolderName: null,
            driveDocument: null,
          }),
        );
      } else if (action.type === 'SET_DOCUMENT' && !doc) {
        setSavedHostedRooms(
          saveHostedRoom({
            roomCode: next.roomCode,
            lastPage: 1,
            activeEditionIndex: 0,
            driveFolderId: null,
            driveFolderName: null,
            driveDocument: null,
          }),
        );
      } else if (action.type === 'JUMP_TO_PAGE' || action.type === 'TOGGLE_VOTE') {
        setSavedHostedRooms(
          saveHostedRoom({
            roomCode: next.roomCode,
            lastPage: next.currentPage,
          }),
        );
      }
    }
  }, []);

  const teardownRoom = useCallback(() => {
    cancelPendingDriveDownload();
    if (transportRef.current) {
      transportRef.current.destroy();
      transportRef.current = null;
    }
    replaceActiveDocument(null);
    hostFileBufferRef.current = null;
    hostLocalPlaylistFilesRef.current = [];
    hostDriveFolderRef.current = null;
    hostDriveDocRef.current = null;
    lastRequestedDocIdRef.current = null;
    lastDriveDocIdRef.current = null;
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
    setHostUnavailable(false);
    setHostIdInUse(false);
    setPendingLocalResume(null);
    setDiagnostics({
      localPeerId: localPeerIdRef.current,
      signalingState: 'idle',
      iceState: 'idle',
      iceTransportMode: 'STUN',
      meteredTurnStatus: 'idle',
      phaseLabel: 'Preparando conexão...',
      lastError: null,
    });
  }, [cancelPendingDriveDownload, replaceActiveDocument]);

  const openHostLocalEdition = useCallback(
    async (files: File[], index: number, initialPage = 1): Promise<boolean> => {
      if (roleRef.current !== 'host' || files.length === 0) return false;
      const safeIndex = clampIndex(index, files.length);
      const file = files[safeIndex];
      const format = detectDocumentFormat(file.name, file.type);
      if (!format) {
        setDocumentError(
          'Formato não suportado. Selecione arquivos .pdf, .cbz, .cbr ou .epub.',
        );
        return false;
      }

      cancelPendingDriveDownload();
      setIsLoadingDocument(true);
      setDocumentError(null);
      setPendingLocalResume(null);

      try {
        // Lê e transfere apenas a edição ativa (nunca a pasta inteira de uma vez)
        const buffer = await file.arrayBuffer();
        const docId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const parsed = await parseDocumentBuffer(buffer, {
          id: docId,
          name: file.name,
          format,
          mimeType: file.type || getMimeTypeForFormat(format),
        });

        const meta: ActiveDocumentMeta = {
          id: parsed.id,
          name: parsed.name,
          format: parsed.format,
          mimeType: parsed.mimeType,
          sizeBytes: buffer.byteLength,
          totalPages: parsed.totalPages,
          source: 'p2p',
        };

        const playlist: PlaylistItem[] = files.map((item) => ({
          name: item.name,
          size: item.size,
          mimeType: item.type || undefined,
        }));

        hostDriveDocRef.current = null;
        hostDriveFolderRef.current = null;
        hostFileBufferRef.current = { meta, buffer };
        replaceActiveDocument(parsed);
        applyHostAction({
          type: 'SET_DOCUMENT',
          document: meta,
          initialGuestStatus: 'downloading',
          initialPage,
          sourceType: 'local-playlist',
          playlist,
          activeEditionIndex: safeIndex,
        });

        // Verifica progresso salvo localmente antes de sobrescrever
        if (initialPage <= 1) {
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

        if (transportRef.current) {
          await transportRef.current.sendDocumentBuffer(meta, buffer);
        }
        return true;
      } catch (err) {
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao processar o arquivo selecionado.',
        );
        return false;
      } finally {
        setIsLoadingDocument(false);
      }
    },
    [applyHostAction, cancelPendingDriveDownload, replaceActiveDocument],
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
      const apiKey = getGoogleDriveApiKey();
      if (!apiKey) {
        setDocumentError(
          'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
        );
        return false;
      }

      const safeIndex = clampIndex(index, folder.files.length);
      const targetFile = folder.files[safeIndex];

      let controller = externalController;
      if (!controller) {
        cancelPendingDriveDownload();
        controller = new AbortController();
        driveAbortRef.current = controller;
        setIsLoadingDocument(true);
        setDocumentError(null);
      }
      setPendingLocalResume(null);

      try {
        setTransferProgress({
          active: true,
          direction: 'receiving',
          source: 'drive',
          fileName: targetFile.name,
          transferredBytes: 0,
          totalBytes: targetFile.size,
          percent: 0,
        });

        const buffer = await downloadDriveFile(
          targetFile.id,
          apiKey,
          targetFile.size,
          (progress) => {
            if (controller.signal.aborted) return;
            setTransferProgress({
              active: true,
              direction: 'receiving',
              source: 'drive',
              fileName: targetFile.name,
              transferredBytes: progress.loadedBytes,
              totalBytes: progress.totalBytes || targetFile.size,
              percent: progress.percent,
            });
          },
          controller.signal,
        );

        if (controller.signal.aborted) return false;

        const docId = `drive-${targetFile.id}-${Date.now()}`;
        const parsed = await parseDocumentBuffer(buffer, {
          id: docId,
          name: targetFile.name,
          format: targetFile.format,
          mimeType: targetFile.mimeType,
        });

        if (controller.signal.aborted) {
          parsed.destroy();
          return false;
        }

        const clampedPage =
          parsed.totalPages > 0
            ? Math.min(Math.max(Math.round(initialPage), 1), parsed.totalPages)
            : 1;

        const meta: ActiveDocumentMeta = {
          id: parsed.id,
          name: parsed.name,
          format: parsed.format,
          mimeType: parsed.mimeType,
          sizeBytes: targetFile.size || buffer.byteLength,
          totalPages: parsed.totalPages,
          source: 'drive',
          driveFileId: targetFile.id,
        };

        const playlist: PlaylistItem[] = folder.files.map((item) => ({
          id: item.id,
          name: item.name,
          size: item.size,
          mimeType: item.mimeType,
        }));

        const drivePayload: DriveDocumentPayload = {
          docId: parsed.id,
          fileId: targetFile.id,
          fileName: targetFile.name,
          mimeType: targetFile.mimeType,
          size: targetFile.size || buffer.byteLength,
          totalPages: parsed.totalPages,
          currentPage: clampedPage,
        };

        // Não mantém buffer P2P: cada convidado baixa direto da Drive API
        hostFileBufferRef.current = null;
        hostLocalPlaylistFilesRef.current = [];
        hostDriveFolderRef.current = folder;
        hostDriveDocRef.current = drivePayload;
        replaceActiveDocument(parsed);
        applyHostAction({
          type: 'SET_DOCUMENT',
          document: meta,
          initialGuestStatus: 'downloading',
          initialPage: clampedPage,
          sourceType: 'drive-folder',
          driveFolderId: folder.folderId,
          driveFolderName: folder.folderName,
          playlist,
          activeEditionIndex: safeIndex,
        });

        transportRef.current?.sendDriveDocument(drivePayload);

        window.setTimeout(() => {
          if (!controller.signal.aborted) {
            setTransferProgress(null);
          }
        }, 400);

        return true;
      } catch (err) {
        if (isAbortError(err)) return false;
        setTransferProgress(null);
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar edição do Google Drive.',
        );
        return false;
      } finally {
        if (!externalController) {
          if (driveAbortRef.current === controller) {
            driveAbortRef.current = null;
          }
          if (!controller.signal.aborted) {
            setIsLoadingDocument(false);
          }
        }
      }
    },
    [applyHostAction, cancelPendingDriveDownload, replaceActiveDocument],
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
      const controller = new AbortController();
      driveAbortRef.current = controller;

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
          hostDriveFolderRef.current = folderState;
          hostLocalPlaylistFilesRef.current = [];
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
        setTransferProgress({
          active: true,
          direction: 'receiving',
          source: 'drive',
          fileName: driveMeta.name,
          transferredBytes: 0,
          totalBytes: driveMeta.size,
          percent: 0,
        });

        const buffer = await downloadDriveFile(
          driveMeta.id,
          apiKey,
          driveMeta.size,
          (progress) => {
            if (controller.signal.aborted) return;
            setTransferProgress({
              active: true,
              direction: 'receiving',
              source: 'drive',
              fileName: driveMeta.name,
              transferredBytes: progress.loadedBytes,
              totalBytes: progress.totalBytes || driveMeta.size,
              percent: progress.percent,
            });
          },
          controller.signal,
        );

        if (controller.signal.aborted) return false;

        const docId = `drive-${driveMeta.id}-${Date.now()}`;
        const parsed = await parseDocumentBuffer(buffer, {
          id: docId,
          name: driveMeta.name,
          format: driveMeta.format,
          mimeType: driveMeta.mimeType,
        });

        if (controller.signal.aborted) {
          parsed.destroy();
          return false;
        }

        const clampedPage =
          parsed.totalPages > 0
            ? Math.min(Math.max(Math.round(options.initialPage ?? 1), 1), parsed.totalPages)
            : 1;

        const meta: ActiveDocumentMeta = {
          id: parsed.id,
          name: parsed.name,
          format: parsed.format,
          mimeType: parsed.mimeType,
          sizeBytes: driveMeta.size || buffer.byteLength,
          totalPages: parsed.totalPages,
          source: 'drive',
          driveFileId: driveMeta.id,
        };

        const playlist: PlaylistItem[] = [
          {
            id: driveMeta.id,
            name: driveMeta.name,
            size: driveMeta.size || buffer.byteLength,
            mimeType: driveMeta.mimeType,
          },
        ];

        const drivePayload: DriveDocumentPayload = {
          docId: parsed.id,
          fileId: driveMeta.id,
          fileName: driveMeta.name,
          mimeType: driveMeta.mimeType,
          size: driveMeta.size || buffer.byteLength,
          totalPages: parsed.totalPages,
          currentPage: clampedPage,
        };

        hostFileBufferRef.current = null;
        hostLocalPlaylistFilesRef.current = [];
        hostDriveFolderRef.current = null;
        hostDriveDocRef.current = drivePayload;
        replaceActiveDocument(parsed);
        applyHostAction({
          type: 'SET_DOCUMENT',
          document: meta,
          initialGuestStatus: 'downloading',
          initialPage: clampedPage,
          sourceType: 'drive-file',
          playlist,
          activeEditionIndex: 0,
        });

        transportRef.current?.sendDriveDocument(drivePayload);

        window.setTimeout(() => {
          if (!controller.signal.aborted) {
            setTransferProgress(null);
          }
        }, 400);

        return true;
      } catch (err) {
        if (isAbortError(err)) return false;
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
        }
        if (!controller.signal.aborted) {
          setIsLoadingDocument(false);
        }
      }
    },
    [
      applyHostAction,
      cancelPendingDriveDownload,
      openHostDriveEdition,
      replaceActiveDocument,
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
      if (hostLocalPlaylistFilesRef.current.length > 0) {
        return openHostLocalEdition(
          hostLocalPlaylistFilesRef.current,
          editionIndex,
          initialPage,
        );
      }
      return false;
    },
    [openHostDriveEdition, openHostLocalEdition],
  );

  useEffect(() => {
    selectEditionRef.current = selectEdition;
  }, [selectEdition]);

  const advanceToNextEdition = useCallback(async (): Promise<boolean> => {
    const current = roomStateRef.current;
    if (!current || roleRef.current !== 'host') return false;
    if (current.activeEditionIndex + 1 >= current.playlist.length) return false;
    return selectEdition(current.activeEditionIndex + 1, 1);
  }, [selectEdition]);

  const startSession = useCallback(
    (nextRole: RoomRole, rawCode: string, options?: { skipSavedAutoRestore?: boolean }) => {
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

      const safeNickname = nickname.trim() || (nextRole === 'host' ? 'Host' : 'Convidado');
      const localPeerId = localPeerIdRef.current;

      roleRef.current = nextRole;
      roomCodeRef.current = normalized;
      setRole(nextRole);
      setRoomCode(normalized);
      setErrorMessage(null);
      setDocumentError(null);
      syncBrowserUrl({ roomCode: normalized });

      if (nextRole === 'host') {
        const initial = createInitialRoomState({
          roomCode: normalized,
          host: {
            id: localPeerId,
            nickname: safeNickname,
            isHost: true,
            documentStatus: 'ready',
            connectedAt: Date.now(),
          },
        });
        roomStateRef.current = initial;
        setRoomState(initial);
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
      } else {
        setRoomState(null);
      }

      const downloadAndOpenDriveDocument = async (
        payload: DriveDocumentPayload,
        transport: RoomTransport,
      ) => {
        if (
          activeDocRef.current?.id === payload.docId ||
          lastDriveDocIdRef.current === payload.docId
        ) {
          return;
        }
        lastDriveDocIdRef.current = payload.docId;

        const apiKey = getGoogleDriveApiKey();
        if (!apiKey) {
          setDocumentError(
            'O Host compartilhou um arquivo do Google Drive, mas VITE_GOOGLE_DRIVE_API_KEY não está configurada neste app.',
          );
          transport.sendDocumentStatus(payload.docId, 'downloading');
          return;
        }

        cancelPendingDriveDownload();
        const controller = new AbortController();
        driveAbortRef.current = controller;

        setIsLoadingDocument(true);
        setDocumentError(null);
        transport.sendDocumentStatus(payload.docId, 'downloading');
        setTransferProgress({
          active: true,
          direction: 'receiving',
          source: 'drive',
          fileName: payload.fileName,
          transferredBytes: 0,
          totalBytes: payload.size,
          percent: 0,
        });

        try {
          const buffer = await downloadDriveFile(
            payload.fileId,
            apiKey,
            payload.size,
            (progress) => {
              if (controller.signal.aborted) return;
              setTransferProgress({
                active: true,
                direction: 'receiving',
                source: 'drive',
                fileName: payload.fileName,
                transferredBytes: progress.loadedBytes,
                totalBytes: progress.totalBytes || payload.size,
                percent: progress.percent,
              });
            },
            controller.signal,
          );

          if (controller.signal.aborted) return;

          const parsed = await parseDocumentBuffer(buffer, {
            id: payload.docId,
            name: payload.fileName,
            format: detectDocumentFormat(payload.fileName, payload.mimeType) ?? undefined,
            mimeType: payload.mimeType,
          });

          if (controller.signal.aborted) {
            parsed.destroy();
            return;
          }

          replaceActiveDocument(parsed);
          transport.sendDocumentStatus(payload.docId, 'ready');
          window.setTimeout(() => {
            if (!controller.signal.aborted) {
              setTransferProgress(null);
            }
          }, 400);
        } catch (err) {
          if (isAbortError(err)) return;
          lastDriveDocIdRef.current = null;
          setTransferProgress(null);
          setDocumentError(
            err instanceof Error
              ? err.message
              : 'Não foi possível baixar o arquivo do Google Drive.',
          );
        } finally {
          if (driveAbortRef.current === controller) {
            driveAbortRef.current = null;
          }
          if (!controller.signal.aborted) {
            setIsLoadingDocument(false);
          }
        }
      };

      const transport = createRoomTransport({
        roomCode: normalized,
        role: nextRole,
        nickname: safeNickname,
        localPeerId,
        callbacks: {
          onStatusChange(status, msg) {
            setConnectionStatus(status);
            if (msg) {
              setErrorMessage(msg);
            } else if (status === 'connected') {
              setErrorMessage(null);
            }
            if (status === 'connected') {
              setHostUnavailable(false);
              setHostIdInUse(false);
            }
          },
          onDiagnosticsChange(nextDiagnostics) {
            setDiagnostics(nextDiagnostics);
          },
          onHostUnavailable() {
            setHostUnavailable(true);
          },
          onHostIdInUse() {
            setHostIdInUse(true);
          },
          onPeerJoin(peerId, peerNickname) {
            if (nextRole !== 'host') return;
            const currentDocMeta = roomStateRef.current?.activeDocument;
            const needsDownload = Boolean(currentDocMeta);

            applyHostAction({
              type: 'ADD_PARTICIPANT',
              participant: {
                id: peerId,
                nickname: peerNickname.trim() || 'Leitor',
                isHost: false,
                documentStatus: needsDownload ? 'downloading' : 'ready',
                connectedAt: Date.now(),
              },
            });

            // Garante resposta imediata de ROOM_STATE mesmo se o participante já estava na lista
            if (roomStateRef.current) {
              transport.sendStateToPeer(peerId, roomStateRef.current);
            }

            // Para documentos do Drive, envia apenas o controle DOCUMENT_FROM_DRIVE com a página atual
            if (currentDocMeta?.source === 'drive' && hostDriveDocRef.current) {
              const livePage = roomStateRef.current?.currentPage ?? 1;
              transport.sendDriveDocument(
                {
                  ...hostDriveDocRef.current,
                  currentPage: livePage,
                },
                peerId,
              );
              return;
            }

            // Para documentos locais, envia apenas a edição ativa em chunks de 64 KB
            const cached = hostFileBufferRef.current;
            if (cached && currentDocMeta) {
              void transport.sendDocumentBuffer(cached.meta, cached.buffer, peerId);
            }
          },
          onPeerLeave(peerId) {
            if (nextRole !== 'host') return;
            applyHostAction({
              type: 'REMOVE_PARTICIPANT',
              participantId: peerId,
            });
          },
          onRemoteVote(peerId, direction) {
            if (nextRole !== 'host') return;
            applyHostAction({
              type: 'TOGGLE_VOTE',
              participantId: peerId,
              direction,
            });
          },
          onRemoteClearVote(peerId) {
            if (nextRole !== 'host') return;
            applyHostAction({
              type: 'CLEAR_VOTE',
              participantId: peerId,
            });
          },
          onRemoteModeChange(_peerId, nextMode) {
            if (nextRole !== 'host') return;
            applyHostAction({
              type: 'SET_MODE',
              mode: nextMode,
            });
          },
          onRemoteJumpToPage(_peerId, page) {
            if (nextRole !== 'host') return;
            applyHostAction({
              type: 'JUMP_TO_PAGE',
              page,
            });
          },
          onRemoteDocumentStatus(peerId, docId, status) {
            if (nextRole !== 'host') return;
            if (roomStateRef.current?.activeDocument?.id !== docId) return;
            applyHostAction({
              type: 'SET_PARTICIPANT_STATUS',
              participantId: peerId,
              status,
            });
          },
          onRequestFile(peerId, docId) {
            if (nextRole !== 'host') return;
            const cached = hostFileBufferRef.current;
            if (cached && cached.meta.id === docId) {
              void transport.sendDocumentBuffer(cached.meta, cached.buffer, peerId);
            }
          },
          onDriveDocument(payload) {
            if (nextRole !== 'guest') return;
            void downloadAndOpenDriveDocument(payload, transport);
          },
          onRemoteChatSend(peerId, senderNickname, text) {
            if (nextRole !== 'host') return;
            const cleaned = text.trim().slice(0, MAX_CHAT_LENGTH);
            if (!cleaned) return;
            const knownParticipant = roomStateRef.current?.participants.find(
              (p) => p.id === peerId,
            );
            const message: ChatMessage = {
              id: generateId('msg'),
              senderId: peerId,
              senderNickname:
                knownParticipant?.nickname || senderNickname.trim() || 'Leitor',
              text: cleaned,
              timestamp: Date.now(),
            };
            appendChatMessage(message);
            transport.broadcastChatMessage(message);
          },
          onChatMessage(message) {
            if (nextRole !== 'guest') return;
            appendChatMessage(message);
          },
          onStateSync(incomingState) {
            if (nextRole !== 'guest') return;
            roomStateRef.current = incomingState;
            setRoomState(incomingState);

            const incomingDoc = incomingState.activeDocument;
            const loadedDoc = activeDocRef.current;

            if (!incomingDoc) {
              cancelPendingDriveDownload();
              if (loadedDoc) {
                replaceActiveDocument(null);
              }
              lastRequestedDocIdRef.current = null;
              lastDriveDocIdRef.current = null;
              return;
            }

            if (incomingDoc.source === 'drive' && incomingDoc.driveFileId) {
              void downloadAndOpenDriveDocument(
                {
                  docId: incomingDoc.id,
                  fileId: incomingDoc.driveFileId,
                  fileName: incomingDoc.name,
                  mimeType: incomingDoc.mimeType,
                  size: incomingDoc.sizeBytes,
                  totalPages: incomingDoc.totalPages,
                  currentPage: incomingState.currentPage,
                },
                transport,
              );
              return;
            }

            if (
              loadedDoc?.id !== incomingDoc.id &&
              lastRequestedDocIdRef.current !== incomingDoc.id
            ) {
              lastRequestedDocIdRef.current = incomingDoc.id;
              transport.sendDocumentStatus(incomingDoc.id, 'downloading');
              transport.requestFile(incomingDoc.id);
            }
          },
          onFileReceived(docMeta, buffer) {
            if (nextRole !== 'guest') return;
            if (activeDocRef.current?.id === docMeta.id) return;
            setIsLoadingDocument(true);
            setDocumentError(null);
            void parseDocumentBuffer(buffer, {
              id: docMeta.id,
              name: docMeta.name,
              format: docMeta.format,
              mimeType: docMeta.mimeType,
            })
              .then((parsed) => {
                replaceActiveDocument(parsed);
                transport.sendDocumentStatus(docMeta.id, 'ready');
                setIsLoadingDocument(false);
              })
              .catch((err) => {
                setIsLoadingDocument(false);
                setDocumentError(
                  err instanceof Error
                    ? err.message
                    : 'Não foi possível abrir o arquivo recebido.',
                );
              });
          },
          onTransferProgress(progress) {
            setTransferProgress(progress);
          },
        },
      });

      transportRef.current = transport;
      transport.start();

      if (nextRole === 'host' && getGoogleDriveApiKey()) {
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
    [
      appendChatMessage,
      applyHostAction,
      cancelPendingDriveDownload,
      loadFromGoogleDrive,
      nickname,
      replaceActiveDocument,
      teardownRoom,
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

  const switchToGuestRoom = useCallback(() => {
    if (!roomCodeRef.current) return;
    startSession('guest', roomCodeRef.current);
  }, [startSession]);

  const leaveRoom = useCallback(() => {
    teardownRoom();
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
      hostLocalPlaylistFilesRef.current = filtered;
      hostDriveFolderRef.current = null;
      await openHostLocalEdition(filtered, 0, 1);
    },
    [openHostLocalEdition],
  );

  const selectLocalFile = useCallback(
    async (file: File) => {
      await selectLocalFiles([file]);
    },
    [selectLocalFiles],
  );

  const toggleVote = useCallback(
    (direction: VoteDirection) => {
      if (roleRef.current === 'host') {
        applyHostAction({
          type: 'TOGGLE_VOTE',
          participantId: localPeerIdRef.current,
          direction,
        });
      } else if (roleRef.current === 'guest') {
        transportRef.current?.sendVote(direction);
      }
    },
    [applyHostAction],
  );

  const clearVote = useCallback(() => {
    if (roleRef.current === 'host') {
      applyHostAction({
        type: 'CLEAR_VOTE',
        participantId: localPeerIdRef.current,
      });
    } else if (roleRef.current === 'guest') {
      transportRef.current?.sendClearVote();
    }
  }, [applyHostAction]);

  const setReadingMode = useCallback(
    (mode: ReadingMode) => {
      if (roleRef.current === 'host') {
        applyHostAction({ type: 'SET_MODE', mode });
      } else if (roleRef.current === 'guest') {
        transportRef.current?.sendModeChange(mode);
      }
    },
    [applyHostAction],
  );

  const jumpToPage = useCallback(
    (page: number) => {
      setPendingLocalResume(null);
      if (roleRef.current === 'host') {
        applyHostAction({ type: 'JUMP_TO_PAGE', page });
      } else if (roleRef.current === 'guest') {
        transportRef.current?.sendJumpToPage(page);
      }
    },
    [applyHostAction],
  );

  const acceptLocalResume = useCallback(() => {
    if (!pendingLocalResume) return;
    const targetPage = pendingLocalResume.page;
    setPendingLocalResume(null);
    jumpToPage(targetPage);
  }, [jumpToPage, pendingLocalResume]);

  const dismissLocalResume = useCallback(() => {
    setPendingLocalResume(null);
  }, []);

  const sendChatMessage = useCallback(
    (rawText: string) => {
      const text = rawText.trim().slice(0, MAX_CHAT_LENGTH);
      if (!text) return;
      if (roleRef.current === 'host') {
        const message: ChatMessage = {
          id: generateId('msg'),
          senderId: localPeerIdRef.current,
          senderNickname: nickname.trim() || 'Host',
          text,
          timestamp: Date.now(),
        };
        appendChatMessage(message);
        transportRef.current?.broadcastChatMessage(message);
      } else if (roleRef.current === 'guest') {
        transportRef.current?.sendChatText(text);
      }
    },
    [appendChatMessage, nickname],
  );

  const retryConnection = useCallback(() => {
    setErrorMessage(null);
    setHostUnavailable(false);
    transportRef.current?.forceReconnect();
  }, []);

  // Reconexão automática mobile (Safari / retorno do WhatsApp / volta de rede)
  useEffect(() => {
    if (!inRoom) return;
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        transportRef.current?.reconnect();
      }
    };
    const handlePageShow = () => {
      transportRef.current?.reconnect();
    };
    const handleOnline = () => {
      transportRef.current?.reconnect();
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

  // Limpa recursos (Object URLs, PDF worker, conexões WebRTC, downloads Drive) ao desmontar
  useEffect(() => {
    return () => {
      cancelPendingDriveDownload();
      if (transportRef.current) {
        transportRef.current.destroy();
        transportRef.current = null;
      }
      if (activeDocRef.current) {
        activeDocRef.current.destroy();
        activeDocRef.current = null;
      }
    };
  }, [cancelPendingDriveDownload]);

  const votingSummary = useMemo(() => {
    if (!roomState) {
      return {
        participantCount: 0,
        downloadingCount: 0,
        nextVotes: 0,
        prevVotes: 0,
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
    return getVotingSummary(roomState, localPeerIdRef.current);
  }, [roomState]);

  return {
    inRoom,
    role,
    roomCode,
    nickname,
    setNickname,
    localPeerId: localPeerIdRef.current,
    connectionStatus,
    diagnostics,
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
    hostUnavailable,
    hostIdInUse,
    pendingLocalResume,
    createRoom,
    createRoomAndResumeDrive,
    reopenHostRoom,
    joinRoom,
    claimHostRoom,
    switchToGuestRoom,
    leaveRoom,
    forgetHostedRoom,
    retryConnection,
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
  };
}
