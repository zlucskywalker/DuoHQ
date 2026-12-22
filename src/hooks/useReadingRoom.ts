import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  downloadDriveFile,
  extractDriveFileId,
  fetchDriveFileMetadata,
  getGoogleDriveApiKey,
} from '@/services/googleDrive';
import { createRoomTransport, type RoomTransport } from '@/services/p2p';
import {
  createSampleComicDocument,
  detectDocumentFormat,
  getMimeTypeForFormat,
  parseDocumentBuffer,
  type ParsedDocument,
} from '@/services/parsers';
import type {
  ActiveDocumentMeta,
  ConnectionStatus,
  DriveDocumentPayload,
  ReadingMode,
  RoomRole,
  SharedRoomState,
  TransferProgress,
  TransportMode,
  VoteDirection,
} from '@/types/room';
import { generateRoomCode, isValidRoomCode, normalizeRoomCode } from '@/utils/roomCode';
import {
  createInitialRoomState,
  getVotingSummary,
  roomStateReducer,
  type RoomStateAction,
} from '@/utils/votingMachine';
import { useWakeLock } from './useWakeLock';

const NICKNAME_STORAGE_KEY = 'sala-de-leitura:nickname';
const SIMULATED_PEER_ID = 'sim-leitor-2';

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

function generatePeerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `p-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `p-${Math.random().toString(36).slice(2, 12)}`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError';
}

export function useReadingRoom() {
  const [nickname, setNicknameState] = useState<string>(loadInitialNickname);
  const [role, setRole] = useState<RoomRole | null>(null);
  const [roomCode, setRoomCode] = useState<string>('');
  const [transportMode, setTransportMode] = useState<TransportMode>('webrtc');
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [isLoadingDocument, setIsLoadingDocument] = useState(false);
  const [transferProgress, setTransferProgress] = useState<TransferProgress | null>(null);
  const [roomState, setRoomState] = useState<SharedRoomState | null>(null);
  const [activeDocument, setActiveDocument] = useState<ParsedDocument | null>(null);

  const localPeerIdRef = useRef<string>(generatePeerId());
  const transportRef = useRef<RoomTransport | null>(null);
  const roomStateRef = useRef<SharedRoomState | null>(null);
  const activeDocRef = useRef<ParsedDocument | null>(null);
  const hostFileBufferRef = useRef<{
    meta: ActiveDocumentMeta;
    buffer: ArrayBuffer;
  } | null>(null);
  const hostDriveDocRef = useRef<DriveDocumentPayload | null>(null);
  const driveAbortRef = useRef<AbortController | null>(null);
  const lastRequestedDocIdRef = useRef<string | null>(null);
  const lastDriveDocIdRef = useRef<string | null>(null);

  const isGoogleDriveConfigured = Boolean(getGoogleDriveApiKey());
  const inRoom = role !== null && roomCode.length > 0;
  const wakeLock = useWakeLock(inRoom);

  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);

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
    const next = roomStateReducer(current, action);
    roomStateRef.current = next;
    setRoomState(next);
    transportRef.current?.broadcastState(next);
  }, []);

  const teardownRoom = useCallback(() => {
    cancelPendingDriveDownload();
    if (transportRef.current) {
      transportRef.current.destroy();
      transportRef.current = null;
    }
    replaceActiveDocument(null);
    hostFileBufferRef.current = null;
    hostDriveDocRef.current = null;
    lastRequestedDocIdRef.current = null;
    lastDriveDocIdRef.current = null;
    roomStateRef.current = null;
    setRoomState(null);
    setRole(null);
    setRoomCode('');
    setConnectionStatus('idle');
    setErrorMessage(null);
    setDocumentError(null);
    setTransferProgress(null);
    setIsLoadingDocument(false);
  }, [cancelPendingDriveDownload, replaceActiveDocument]);

  const startSession = useCallback(
    (nextRole: RoomRole, rawCode: string, mode: TransportMode) => {
      const normalized = normalizeRoomCode(rawCode);
      if (!isValidRoomCode(normalized)) {
        setErrorMessage('Informe um código de sala válido (mínimo 4 caracteres).');
        return;
      }

      teardownRoom();

      const safeNickname = nickname.trim() || (nextRole === 'host' ? 'Host' : 'Convidado');
      const localPeerId = localPeerIdRef.current;

      setRole(nextRole);
      setRoomCode(normalized);
      setTransportMode(mode);
      setErrorMessage(null);
      setDocumentError(null);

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
        mode,
        callbacks: {
          onStatusChange(status, msg) {
            setConnectionStatus(status);
            if (msg) {
              setErrorMessage(msg);
            } else if (status === 'connected') {
              setErrorMessage(null);
            }
          },
          onPeerJoin(peerId, peerNickname) {
            if (nextRole !== 'host') return;
            const currentDocMeta = roomStateRef.current?.activeDocument;
            const needsDownload = Boolean(
              currentDocMeta && currentDocMeta.format !== 'sample',
            );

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

            // Para documentos locais, envia o arquivo via DataChannel P2P em chunks de 64 KB
            const cached = hostFileBufferRef.current;
            if (cached && currentDocMeta && currentDocMeta.format !== 'sample') {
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

            if (incomingDoc.format === 'sample') {
              if (loadedDoc?.id !== incomingDoc.id) {
                replaceActiveDocument(createSampleComicDocument(incomingDoc.id));
              }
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
    },
    [applyHostAction, cancelPendingDriveDownload, nickname, replaceActiveDocument, teardownRoom],
  );

  const createRoom = useCallback(
    (mode: TransportMode = 'webrtc') => {
      const code = generateRoomCode();
      startSession('host', code, mode);
    },
    [startSession],
  );

  const joinRoom = useCallback(
    (code: string, mode: TransportMode = 'webrtc') => {
      startSession('guest', code, mode);
    },
    [startSession],
  );

  const leaveRoom = useCallback(() => {
    teardownRoom();
  }, [teardownRoom]);

  const selectLocalFile = useCallback(
    async (file: File) => {
      if (role !== 'host') return;
      const format = detectDocumentFormat(file.name, file.type);
      if (!format) {
        setDocumentError(
          'Formato não suportado. Selecione um arquivo .pdf, .cbz ou .epub.',
        );
        return;
      }

      cancelPendingDriveDownload();
      setIsLoadingDocument(true);
      setDocumentError(null);

      try {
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

        hostDriveDocRef.current = null;
        hostFileBufferRef.current = { meta, buffer };
        replaceActiveDocument(parsed);
        applyHostAction({
          type: 'SET_DOCUMENT',
          document: meta,
          initialGuestStatus: 'downloading',
        });

        if (transportRef.current) {
          await transportRef.current.sendDocumentBuffer(meta, buffer);
        }
      } catch (err) {
        setDocumentError(
          err instanceof Error
            ? err.message
            : 'Erro ao processar o arquivo selecionado.',
        );
      } finally {
        setIsLoadingDocument(false);
      }
    },
    [applyHostAction, cancelPendingDriveDownload, replaceActiveDocument, role],
  );

  const loadFromGoogleDrive = useCallback(
    async (linkOrId: string): Promise<boolean> => {
      if (role !== 'host') return false;

      const apiKey = getGoogleDriveApiKey();
      if (!apiKey) {
        setDocumentError(
          'A variável VITE_GOOGLE_DRIVE_API_KEY não está configurada neste ambiente.',
        );
        return false;
      }

      const fileId = extractDriveFileId(linkOrId);
      if (!fileId) {
        setDocumentError(
          'Link ou ID do Google Drive inválido. Verifique se copiou o link completo.',
        );
        return false;
      }

      cancelPendingDriveDownload();
      const controller = new AbortController();
      driveAbortRef.current = controller;

      setIsLoadingDocument(true);
      setDocumentError(null);

      try {
        const driveMeta = await fetchDriveFileMetadata(
          fileId,
          apiKey,
          controller.signal,
        );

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

        const drivePayload: DriveDocumentPayload = {
          docId: parsed.id,
          fileId: driveMeta.id,
          fileName: driveMeta.name,
          mimeType: driveMeta.mimeType,
          size: driveMeta.size || buffer.byteLength,
          totalPages: parsed.totalPages,
          currentPage: 1,
        };

        // Não mantém buffer P2P: cada convidado baixa direto da Drive API
        hostFileBufferRef.current = null;
        hostDriveDocRef.current = drivePayload;
        replaceActiveDocument(parsed);
        applyHostAction({
          type: 'SET_DOCUMENT',
          document: meta,
          initialGuestStatus: 'downloading',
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
            : 'Erro ao carregar arquivo do Google Drive.',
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
    [applyHostAction, cancelPendingDriveDownload, replaceActiveDocument, role],
  );

  const loadSampleDocument = useCallback(() => {
    if (role !== 'host') return;
    cancelPendingDriveDownload();
    setDocumentError(null);
    const docId = `sample-${Date.now()}`;
    const sample = createSampleComicDocument(docId);
    const meta: ActiveDocumentMeta = {
      id: sample.id,
      name: sample.name,
      format: 'sample',
      mimeType: sample.mimeType,
      sizeBytes: 0,
      totalPages: sample.totalPages,
      source: 'sample',
    };
    hostFileBufferRef.current = null;
    hostDriveDocRef.current = null;
    replaceActiveDocument(sample);
    applyHostAction({
      type: 'SET_DOCUMENT',
      document: meta,
      initialGuestStatus: 'ready',
    });
  }, [applyHostAction, cancelPendingDriveDownload, replaceActiveDocument, role]);

  const toggleVote = useCallback(
    (direction: VoteDirection) => {
      if (role === 'host') {
        applyHostAction({
          type: 'TOGGLE_VOTE',
          participantId: localPeerIdRef.current,
          direction,
        });
      } else if (role === 'guest') {
        transportRef.current?.sendVote(direction);
      }
    },
    [applyHostAction, role],
  );

  const clearVote = useCallback(() => {
    if (role === 'host') {
      applyHostAction({
        type: 'CLEAR_VOTE',
        participantId: localPeerIdRef.current,
      });
    } else if (role === 'guest') {
      transportRef.current?.sendClearVote();
    }
  }, [applyHostAction, role]);

  const setReadingMode = useCallback(
    (mode: ReadingMode) => {
      if (role === 'host') {
        applyHostAction({ type: 'SET_MODE', mode });
      } else if (role === 'guest') {
        transportRef.current?.sendModeChange(mode);
      }
    },
    [applyHostAction, role],
  );

  const jumpToPage = useCallback(
    (page: number) => {
      if (role === 'host') {
        applyHostAction({ type: 'JUMP_TO_PAGE', page });
      } else if (role === 'guest') {
        transportRef.current?.sendJumpToPage(page);
      }
    },
    [applyHostAction, role],
  );

  const toggleSimulatedReader = useCallback(() => {
    if (role !== 'host' || !roomStateRef.current) return;
    const exists = roomStateRef.current.participants.some(
      (p) => p.id === SIMULATED_PEER_ID,
    );
    if (exists) {
      applyHostAction({
        type: 'REMOVE_PARTICIPANT',
        participantId: SIMULATED_PEER_ID,
      });
    } else {
      applyHostAction({
        type: 'ADD_PARTICIPANT',
        participant: {
          id: SIMULATED_PEER_ID,
          nickname: 'Leitor 2 (Sim)',
          isHost: false,
          isSimulated: true,
          documentStatus: 'ready',
          connectedAt: Date.now(),
        },
      });
    }
  }, [applyHostAction, role]);

  const castSimulatedVote = useCallback(
    (direction: VoteDirection) => {
      if (role !== 'host') return;
      applyHostAction({
        type: 'TOGGLE_VOTE',
        participantId: SIMULATED_PEER_ID,
        direction,
      });
    },
    [applyHostAction, role],
  );

  const clearSimulatedVote = useCallback(() => {
    if (role !== 'host') return;
    applyHostAction({
      type: 'CLEAR_VOTE',
      participantId: SIMULATED_PEER_ID,
    });
  }, [applyHostAction, role]);

  // Reconexão automática mobile quando o usuário retorna à aba/app
  useEffect(() => {
    if (!inRoom) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        transportRef.current?.reconnect();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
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
        leadingDirection: null,
        leadingCount: 0,
      };
    }
    return getVotingSummary(roomState, localPeerIdRef.current);
  }, [roomState]);

  const simulatedParticipant = roomState?.participants.find(
    (p) => p.id === SIMULATED_PEER_ID,
  );
  const simulatedVote = simulatedParticipant
    ? roomState?.votes[SIMULATED_PEER_ID] ?? null
    : null;

  return {
    inRoom,
    role,
    roomCode,
    nickname,
    setNickname,
    localPeerId: localPeerIdRef.current,
    transportMode,
    connectionStatus,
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
    createRoom,
    joinRoom,
    leaveRoom,
    selectLocalFile,
    loadFromGoogleDrive,
    loadSampleDocument,
    toggleVote,
    clearVote,
    setReadingMode,
    jumpToPage,
    isSimulatedReaderActive: Boolean(simulatedParticipant),
    simulatedVote,
    toggleSimulatedReader,
    castSimulatedVote,
    clearSimulatedVote,
  };
}
