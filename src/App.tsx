import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Crown,
  Loader2,
  MessageSquare,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import { DocumentSourcePicker } from '@/components/DocumentSourcePicker';
import { EditionDrawer } from '@/components/EditionDrawer';
import { HomeScreen } from '@/components/HomeScreen';
import { PageNavigator } from '@/components/PageNavigator';
import { Reader, type ReaderHandle } from '@/components/Reader';
import { RoomChat } from '@/components/RoomChat';
import { RoomPanel } from '@/components/RoomPanel';
import { RoomTopBar } from '@/components/RoomTopBar';
import { TransferOverlay } from '@/components/TransferOverlay';
import { useReadingRoom } from '@/hooks/useReadingRoom';
import {
  buildInviteUrl,
  buildProgressUrl,
  parseUrlStateFromSearch,
  syncBrowserUrl,
  type DriveBookmarkTarget,
} from '@/utils/inviteLink';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function App() {
  const initialUrlState = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        roomCode: null,
        driveFolderId: null,
        driveFileId: null,
        edition: 1,
        page: 1,
      };
    }
    return parseUrlStateFromSearch(window.location.search);
  }, []);

  const initialBookmark: DriveBookmarkTarget | null = useMemo(() => {
    if (initialUrlState.roomCode) return null;
    if (initialUrlState.driveFolderId) {
      return {
        kind: 'folder',
        folderId: initialUrlState.driveFolderId,
        edition: initialUrlState.edition,
        page: initialUrlState.page,
      };
    }
    if (initialUrlState.driveFileId) {
      return {
        kind: 'file',
        fileId: initialUrlState.driveFileId,
        page: initialUrlState.page,
      };
    }
    return null;
  }, [initialUrlState]);

  const room = useReadingRoom();
  const [invitedRoomCode, setInvitedRoomCode] = useState<string | null>(
    initialUrlState.roomCode,
  );
  const [savedUrlBookmark, setSavedUrlBookmark] = useState<DriveBookmarkTarget | null>(
    initialBookmark,
  );
  const [hudVisible, setHudVisible] = useState(true);
  const [showPickerModal, setShowPickerModal] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isEditionsOpen, setIsEditionsOpen] = useState(false);
  const [isRoomPanelOpen, setIsRoomPanelOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatToast, setChatToast] = useState<{ sender: string; text: string } | null>(null);
  const [progressToast, setProgressToast] = useState<string | null>(null);
  const lastSeenMessageIdRef = useRef<string | null>(null);
  const chatToastTimerRef = useRef<number | null>(null);
  const progressToastTimerRef = useRef<number | null>(null);
  const readerRef = useRef<ReaderHandle | null>(null);

  const sourceType = room.roomState?.sourceType;
  const driveFolderId = room.roomState?.driveFolderId ?? null;
  const driveFileId = room.roomState?.activeDocument?.driveFileId ?? null;
  const playlist = room.roomState?.playlist ?? [];
  const activeEditionIndex = room.roomState?.activeEditionIndex ?? 0;
  const currentPage = room.roomState?.currentPage ?? 1;

  const progressBookmark: DriveBookmarkTarget | null = useMemo(() => {
    if (sourceType === 'drive-folder' && driveFolderId) {
      return {
        kind: 'folder',
        folderId: driveFolderId,
        edition: activeEditionIndex + 1,
        page: currentPage,
      };
    }
    if (sourceType === 'drive-file' && driveFileId) {
      return {
        kind: 'file',
        fileId: driveFileId,
        page: currentPage,
      };
    }
    return null;
  }, [sourceType, driveFolderId, driveFileId, activeEditionIndex, currentPage]);

  const inviteUrl = useMemo(() => {
    if (!room.roomCode) return '';
    return buildInviteUrl(room.roomCode, {
      driveFolderId: progressBookmark?.kind === 'folder' ? progressBookmark.folderId : null,
      driveFileId: progressBookmark?.kind === 'file' ? progressBookmark.fileId : null,
      edition: progressBookmark?.kind === 'folder' ? progressBookmark.edition : undefined,
      page: progressBookmark ? progressBookmark.page : undefined,
    });
  }, [room.roomCode, progressBookmark]);

  // Sempre mostra a barra superior quando estiver no Modo Rolagem, sem documento ou com painéis abertos
  const effectiveHudVisible =
    !room.activeDocument ||
    room.roomState?.readingMode === 'scroll' ||
    isChatOpen ||
    isEditionsOpen ||
    isRoomPanelOpen ||
    hudVisible;

  useEffect(() => {
    if (!room.inRoom) {
      setHudVisible(true);
      setShowPickerModal(false);
      setZoomScale(1);
      setIsChatOpen(false);
      setIsEditionsOpen(false);
      setIsRoomPanelOpen(false);
      setUnreadChatCount(0);
      setChatToast(null);
      setProgressToast(null);
      lastSeenMessageIdRef.current = null;
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = null;
      }
      if (progressToastTimerRef.current !== null) {
        window.clearTimeout(progressToastTimerRef.current);
        progressToastTimerRef.current = null;
      }
    }
  }, [room.inRoom]);

  useEffect(() => {
    if (room.role !== 'host') {
      setShowPickerModal(false);
    }
  }, [room.role]);

  useEffect(() => {
    if (!room.inRoom && room.wasKicked) {
      setInvitedRoomCode(null);
      setSavedUrlBookmark(null);
    }
  }, [room.inRoom, room.wasKicked]);

  useEffect(() => {
    if (isChatOpen) {
      setUnreadChatCount(0);
      setChatToast(null);
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = null;
      }
    }
  }, [isChatOpen]);

  useEffect(() => {
    const messages = room.chatMessages;
    if (messages.length === 0) {
      lastSeenMessageIdRef.current = null;
      return;
    }
    const latest = messages[messages.length - 1];
    if (latest.id === lastSeenMessageIdRef.current) return;

    const prevId = lastSeenMessageIdRef.current;
    lastSeenMessageIdRef.current = latest.id;

    if (isChatOpen) return;

    const prevIndex = prevId ? messages.findIndex((m) => m.id === prevId) : -1;
    const newIncoming = messages
      .slice(prevIndex + 1)
      .filter((m) => m.senderId !== room.localUserId);

    if (newIncoming.length === 0) return;

    setUnreadChatCount((prev) => prev + newIncoming.length);
    const lastIncoming = newIncoming[newIncoming.length - 1];
    setChatToast({
      sender: lastIncoming.senderNickname,
      text: lastIncoming.text,
    });

    if (chatToastTimerRef.current !== null) {
      window.clearTimeout(chatToastTimerRef.current);
    }
    chatToastTimerRef.current = window.setTimeout(() => {
      chatToastTimerRef.current = null;
      setChatToast(null);
    }, 4000);
  }, [room.chatMessages, room.localUserId, isChatOpen]);

  useEffect(() => {
    return () => {
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
      }
      if (progressToastTimerRef.current !== null) {
        window.clearTimeout(progressToastTimerRef.current);
      }
    };
  }, []);

  const handleCopyInvite = async (): Promise<boolean> => {
    if (!inviteUrl) return false;
    const ok = await copyText(inviteUrl);
    if (ok) {
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2000);
    }
    return ok;
  };

  const handleCopyRoomCode = async (): Promise<boolean> => {
    if (!room.roomCode) return false;
    const ok = await copyText(room.roomCode);
    if (ok) {
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    }
    return ok;
  };

  const handleCopyProgressLink = () => {
    if (!progressBookmark) return;
    const url = buildProgressUrl(progressBookmark);
    void copyText(url).then((ok) => {
      if (!ok) return;
      const msg =
        progressBookmark.kind === 'folder'
          ? `Link salvo! Abra depois para continuar da edição ${progressBookmark.edition}, página ${progressBookmark.page}.`
          : `Link salvo! Abra depois para continuar da página ${progressBookmark.page}.`;
      setProgressToast(msg);
      if (progressToastTimerRef.current !== null) {
        window.clearTimeout(progressToastTimerRef.current);
      }
      progressToastTimerRef.current = window.setTimeout(() => {
        progressToastTimerRef.current = null;
        setProgressToast(null);
      }, 4200);
    });
  };

  const handleToggleChat = () => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsRoomPanelOpen(false);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setIsEditionsOpen(false);
        }
      }
      return next;
    });
  };

  const handleToggleRoomPanel = () => {
    setIsRoomPanelOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsChatOpen(false);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setIsEditionsOpen(false);
        }
      }
      return next;
    });
  };

  const handleToggleEditions = () => {
    setIsEditionsOpen((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setIsChatOpen(false);
        setIsRoomPanelOpen(false);
      }
      return next;
    });
  };

  const handleLeaveRoom = () => {
    room.leaveRoom();
    setInvitedRoomCode(null);
    setSavedUrlBookmark(null);
  };

  const handleResumeFromUrl = (target: DriveBookmarkTarget) => {
    setSavedUrlBookmark(null);
    room.createRoomAndResumeDrive({
      driveFolderId: target.kind === 'folder' ? target.folderId : null,
      driveFileId: target.kind === 'file' ? target.fileId : null,
      edition: target.kind === 'folder' ? target.edition : 1,
      page: target.page,
    });
  };

  if (!room.inRoom || !room.role) {
    return (
      <HomeScreen
        nickname={room.nickname}
        onNicknameChange={room.setNickname}
        initialRoomCode={invitedRoomCode}
        savedUrlBookmark={savedUrlBookmark}
        isGoogleDriveConfigured={room.isGoogleDriveConfigured}
        firebaseConfigured={room.firebaseConfigStatus.configured}
        firebaseMissingVars={room.firebaseConfigStatus.missingVars}
        firebaseConfigError={room.firebaseConfigStatus.errorMessage}
        errorMessage={room.errorMessage}
        savedHostedRooms={room.savedHostedRooms}
        onCreateRoom={room.createRoom}
        onResumeFromUrl={handleResumeFromUrl}
        onReopenHostRoom={room.reopenHostRoom}
        onJoinRoom={room.joinRoom}
        onForgetHostedRoom={room.forgetHostedRoom}
        onDismissInvite={() => {
          setInvitedRoomCode(null);
          syncBrowserUrl({});
        }}
        onDismissUrlBookmark={() => {
          setSavedUrlBookmark(null);
          syncBrowserUrl({});
        }}
      />
    );
  }

  const participants = room.roomState?.participants ?? [];
  const readingMode = room.roomState?.readingMode ?? 'page';
  const chatDisabled = room.connectionStatus === 'error';
  const guestActiveDoc =
    room.role === 'guest' &&
    room.connectionStatus === 'connected' &&
    !room.activeDocument
      ? (room.roomState?.activeDocument ?? null)
      : null;

  return (
    <div className="relative h-dvh w-screen bg-[#0f1115] overflow-hidden">
      <RoomTopBar
        visible={effectiveHudVisible}
        roomCode={room.roomCode}
        role={room.role}
        connectionStatus={room.connectionStatus}
        participants={participants}
        readingMode={readingMode}
        hasDocument={Boolean(room.activeDocument)}
        documentName={room.activeDocument?.name ?? room.roomState?.activeDocument?.name}
        playlistLength={playlist.length}
        activeEditionIndex={activeEditionIndex}
        isEditionsOpen={isEditionsOpen}
        isRoomPanelOpen={isRoomPanelOpen}
        canCopyProgressLink={Boolean(progressBookmark)}
        zoomScale={zoomScale}
        isChatOpen={isChatOpen}
        unreadChatCount={unreadChatCount}
        onLeave={handleLeaveRoom}
        onCopyInvite={handleCopyInvite}
        onCopyProgressLink={handleCopyProgressLink}
        onModeChange={room.setReadingMode}
        onOpenDocumentPicker={() => setShowPickerModal(true)}
        onToggleEditions={handleToggleEditions}
        onToggleChat={handleToggleChat}
        onToggleRoomPanel={handleToggleRoomPanel}
        onZoomIn={() => readerRef.current?.zoomIn()}
        onZoomOut={() => readerRef.current?.zoomOut()}
        onZoomReset={() => readerRef.current?.resetZoom()}
      />

      {/* Aviso de erro de documento */}
      {room.documentError && (
        <div className="fixed top-16 inset-x-4 max-w-md mx-auto z-50 rounded-xl bg-[#2a1517]/95 border border-[#ef4444]/30 px-4 py-3 flex items-start justify-between gap-3 text-xs text-[#fca5a5] shadow-xl">
          <span className="leading-relaxed">{room.documentError}</span>
          <button
            type="button"
            onClick={() => room.setDocumentError(null)}
            className="text-[#fca5a5]/70 hover:text-[#fca5a5] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Aviso de retomada de leitura local */}
      {room.pendingLocalResume && room.activeDocument && !room.documentError && (
        <div
          id="local-resume-banner"
          className="fixed top-16 inset-x-4 max-w-md mx-auto z-40 rounded-xl backdrop-blur-md bg-[#161920]/96 border border-[#e2a856]/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs shadow-xl"
        >
          <span className="text-[#e8eaef]">
            Você parou na página{' '}
            <strong className="text-[#e2a856]">{room.pendingLocalResume.page}</strong> de{' '}
            {room.pendingLocalResume.totalPages}.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              id="accept-local-resume-btn"
              type="button"
              onClick={room.acceptLocalResume}
              className="h-8 px-3 rounded-lg bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] font-semibold cursor-pointer"
            >
              Retomar
            </button>
            <button
              type="button"
              onClick={room.dismissLocalResume}
              className="h-8 px-2.5 rounded-lg text-[#a0a7b5] hover:text-[#e8eaef] hover:bg-white/[0.06] cursor-pointer"
            >
              Ignorar
            </button>
          </div>
        </div>
      )}

      {/* Confirmação de link "Onde paramos" copiado */}
      {progressToast && (
        <div
          id="progress-copied-toast"
          role="status"
          className="fixed top-16 inset-x-4 max-w-md mx-auto z-50 rounded-xl backdrop-blur-md bg-[#122019]/96 border border-[#4ade80]/30 px-4 py-3 flex items-center gap-2.5 text-xs text-[#bbf7d0] shadow-xl"
        >
          <Bookmark className="h-4 w-4 text-[#4ade80] shrink-0" />
          <span className="leading-relaxed">{progressToast}</span>
        </div>
      )}

      {/* Aviso de moderação / mudança de liderança */}
      {room.roomNotice && !progressToast && (
        <button
          id="room-notice-toast"
          type="button"
          onClick={room.dismissRoomNotice}
          role="status"
          className={`fixed top-16 inset-x-4 max-w-md mx-auto z-50 rounded-xl backdrop-blur-md border px-4 py-3 flex items-center justify-center gap-2 text-xs shadow-xl cursor-pointer transition-opacity ${
            room.roomNotice.tone === 'amber'
              ? 'bg-[#241c12]/96 border-[#e2a856]/40 text-[#fde68a]'
              : room.roomNotice.tone === 'sage'
                ? 'bg-[#122019]/96 border-[#4ade80]/35 text-[#bbf7d0]'
                : 'bg-[#161920]/96 border-white/[0.14] text-[#e8eaef]'
          }`}
        >
          {room.roomNotice.tone === 'amber' && (
            <Crown className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
          )}
          <span className="leading-relaxed">{room.roomNotice.text}</span>
        </button>
      )}

      {/* Aviso discreto de reconexão / erro de rede */}
      {room.errorMessage && room.activeDocument && (
        <div className="fixed top-16 left-4 z-40 rounded-lg bg-[#1c1a14]/95 border border-[#e2a856]/30 px-3 py-2 text-[11px] text-[#e2a856] shadow-lg max-w-xs">
          {room.errorMessage}
        </div>
      )}

      {/* Estado sem documento: Lobby da Sala */}
      {!room.activeDocument && (
        <main className="h-full w-full flex flex-col items-center justify-center px-6 pt-16 pb-10 reader-paper-grain overflow-y-auto">
          <div className="w-full max-w-md bg-[#161920] border border-white/[0.08] rounded-2xl p-6 sm:p-7 space-y-6 shadow-2xl">
            <div className="text-center space-y-2">
              <p
                id="lobby-status-eyebrow"
                className={`font-mono text-[11px] uppercase tracking-[0.18em] ${
                  room.connectionStatus === 'error'
                    ? 'text-[#fca5a5]'
                    : room.connectionStatus === 'connected'
                      ? 'text-[#4ade80]'
                      : 'text-[#e2a856]'
                }`}
              >
                {room.role === 'host'
                  ? room.connectionStatus === 'connected'
                    ? 'Sua sala está aberta'
                    : room.connectionStatus === 'error'
                      ? 'Falha na conexão'
                      : room.connectionInfo.phaseLabel
                  : room.connectionStatus === 'connected'
                    ? 'Sala conectada'
                    : room.connectionStatus === 'error'
                      ? 'Conexão não estabelecida'
                      : 'Conectando à sala'}
              </p>
              <p className="font-mono text-3xl font-semibold tracking-wider text-[#f4f5f8]">
                {room.roomCode}
              </p>
              <div className="flex items-center justify-center pt-0.5">
                {room.role === 'host' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#e2a856]/14 border border-[#e2a856]/30 text-[11px] font-medium text-[#f3c677]">
                    <Crown className="h-3 w-3 text-[#e2a856]" />
                    Proprietário
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] font-medium text-[#c7cdd9]">
                    Leitor
                  </span>
                )}
              </div>
              <p className="text-xs text-[#8f96a6] break-all">{inviteUrl}</p>
            </div>

            {room.role === 'host' && room.connectionStatus === 'error' && (
              <div className="rounded-xl bg-[#2a1517] border border-[#ef4444]/30 px-4 py-3 space-y-2.5 text-xs text-[#fca5a5]">
                <p className="leading-relaxed">
                  {room.errorMessage ||
                    room.connectionInfo.lastError ||
                    'Não foi possível conectar ao Firebase Realtime Database.'}
                </p>
                <button
                  id="retry-connection-btn"
                  type="button"
                  onClick={room.retryConnection}
                  className="w-full h-9 rounded-lg bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar reconectar
                </button>
              </div>
            )}

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button
                id="lobby-copy-invite-btn"
                type="button"
                onClick={() => void handleCopyInvite()}
                className="h-11 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-sm font-medium text-[#f4f5f8] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {inviteCopied ? (
                  <>
                    <Check className="h-4 w-4 text-[#4ade80]" />
                    Link copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4 text-[#e2a856]" />
                    Convidar para sala
                  </>
                )}
              </button>
              <button
                id="lobby-copy-code-btn"
                type="button"
                onClick={() => void handleCopyRoomCode()}
                title="Copiar código da sala"
                aria-label="Copiar código da sala"
                className="h-11 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#c7cdd9] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                {codeCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#4ade80]" />
                    Copiado
                  </>
                ) : (
                  'Copiar código'
                )}
              </button>
            </div>

            <div className="h-px w-full bg-white/[0.07]" />

            {room.isLoadingDocument ? (
              <div className="py-6 flex flex-col items-center gap-3 text-center">
                <Loader2 className="h-7 w-7 text-[#e2a856] animate-spin" />
                <div className="space-y-1 max-w-full">
                  <p className="text-xs text-[#e8eaef]">
                    {room.transferProgress?.source === 'firebase' &&
                    room.transferProgress.direction === 'receiving'
                      ? 'Baixando arquivo do Proprietário...'
                      : room.transferProgress?.source === 'drive'
                        ? 'Baixando do Google Drive...'
                        : 'Processando páginas localmente...'}
                  </p>
                  {room.transferProgress?.fileName && (
                    <p className="text-[11px] text-[#8f96a6] truncate px-2">
                      {room.transferProgress.fileName}
                      {room.transferProgress.totalBytes > 0
                        ? ` • ${room.transferProgress.percent}%`
                        : ''}
                    </p>
                  )}
                </div>
                <button
                  id="cancel-doc-load-btn"
                  type="button"
                  onClick={room.cancelDocumentLoad}
                  className="h-8 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-[#c7cdd9] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ) : room.role === 'host' ? (
              <DocumentSourcePicker
                isGoogleDriveConfigured={room.isGoogleDriveConfigured}
                isLoading={room.isLoadingDocument}
                onPickLocalFiles={(files) => void room.selectLocalFiles(files)}
                onLoadDriveLink={room.loadFromGoogleDrive}
              />
            ) : room.connectionStatus === 'error' ? (
              <div id="guest-connection-error" className="py-3 text-center space-y-3.5">
                <div className="h-10 w-10 rounded-full bg-[#ef4444]/12 border border-[#ef4444]/25 flex items-center justify-center mx-auto text-[#fca5a5]">
                  <WifiOff className="h-5 w-5" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-[#fca5a5]">
                    {room.roomNotFound
                      ? 'Sala não encontrada'
                      : 'Não foi possível conectar'}
                  </p>
                  <p className="text-xs text-[#a0a7b5] leading-relaxed">
                    {room.errorMessage ||
                      room.connectionInfo.lastError ||
                      'Verifique sua conexão ou tente novamente.'}
                  </p>
                </div>
                <button
                  id="retry-connection-btn"
                  type="button"
                  onClick={room.retryConnection}
                  className="w-full h-10 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar reconectar
                </button>
                <button
                  id="claim-host-btn"
                  type="button"
                  onClick={room.claimHostRoom}
                  className="w-full h-10 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-[#e8eaef] text-xs font-medium transition-colors cursor-pointer"
                >
                  Criar esta sala como Proprietário
                </button>
              </div>
            ) : guestActiveDoc ? (
              room.documentError ? (
                <div id="guest-download-error-card" className="py-3 text-center space-y-3.5">
                  <p className="text-sm font-medium text-[#fca5a5]">
                    Não foi possível abrir o arquivo
                  </p>
                  <p className="text-xs text-[#a0a7b5] leading-relaxed">
                    {room.documentError}
                  </p>
                  <button
                    id="retry-download-btn"
                    type="button"
                    onClick={room.retryDocumentDownload}
                    className="w-full h-10 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Tentar baixar novamente
                  </button>
                </div>
              ) : guestActiveDoc.source === 'local' &&
                guestActiveDoc.transferStatus === 'uploading' ? (
                <div id="guest-awaiting-upload-card" className="py-4 text-center space-y-3">
                  <Loader2 className="h-6 w-6 text-[#e2a856] animate-spin mx-auto" />
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium text-[#f4f5f8]">
                      Proprietário enviando arquivo para a sala...
                    </p>
                    <p className="text-xs text-[#e2a856] break-words px-2">
                      {guestActiveDoc.name}
                      {playlist.length > 1
                        ? ` (Ed. ${activeEditionIndex + 1}/${playlist.length})`
                        : ''}
                    </p>
                    <p className="text-[11px] text-[#8f96a6] leading-relaxed">
                      O arquivo abrirá automaticamente assim que o envio terminar.
                    </p>
                  </div>
                </div>
              ) : guestActiveDoc.source === 'local' &&
                guestActiveDoc.transferStatus === 'error' ? (
                <div className="py-4 text-center space-y-2.5">
                  <p className="text-sm font-medium text-[#fca5a5]">
                    Envio do arquivo interrompido
                  </p>
                  <p className="text-xs text-[#a0a7b5] leading-relaxed">
                    Peça ao Proprietário para selecionar ou reenviar o arquivo{' '}
                    <strong className="text-[#e8eaef] font-medium">
                      {guestActiveDoc.name}
                    </strong>
                    .
                  </p>
                </div>
              ) : (
                <div className="py-4 text-center space-y-3">
                  <Loader2 className="h-6 w-6 text-[#e2a856] animate-spin mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm text-[#e8eaef]">
                      Preparando arquivo da sala...
                    </p>
                    <p className="text-xs text-[#8f96a6] truncate px-2">
                      {guestActiveDoc.name}
                    </p>
                  </div>
                </div>
              )
            ) : room.connectionStatus === 'connected' ? (
              <div className="py-4 text-center space-y-2.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4ade80]">
                  <CheckCircle2 className="h-4 w-4" />
                  Conectado em tempo real
                </div>
                <p className="text-sm text-[#e8eaef]">
                  Aguardando o Proprietário escolher o arquivo
                </p>
                <p className="text-xs text-[#8f96a6]">
                  Assim que o Proprietário selecionar um arquivo do dispositivo ou link do Google Drive, ele abrirá automaticamente aqui.
                </p>
              </div>
            ) : (
              <div id="guest-connecting-status" className="py-4 text-center space-y-3">
                <Loader2 className="h-5 w-5 text-[#e2a856] animate-spin mx-auto" />
                <div className="space-y-1.5">
                  <p id="guest-phase-label" className="text-sm text-[#e8eaef]">
                    {room.connectionInfo.phaseLabel}
                  </p>
                  <p className="text-xs text-[#8f96a6]">
                    Sincronizando via Firebase Realtime Database.
                  </p>
                </div>
              </div>
            )}

            <button
              id="lobby-open-room-panel-btn"
              type="button"
              onClick={handleToggleRoomPanel}
              className="w-full pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 text-left group cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex -space-x-1.5 shrink-0">
                  {(participants.length > 0
                    ? participants.slice(0, 3)
                    : [
                        {
                          id: room.localUserId,
                          nickname:
                            room.nickname.trim() ||
                            (room.role === 'host' ? 'Proprietário' : 'Leitor'),
                          isHost: room.role === 'host',
                        },
                      ]
                  ).map((p) => (
                    <span
                      key={p.id}
                      className={`h-6 w-6 rounded-full border-2 border-[#161920] flex items-center justify-center font-mono text-[9px] font-semibold ${
                        p.isHost
                          ? 'bg-[#e2a856]/25 text-[#f3c677]'
                          : 'bg-white/[0.12] text-[#e8eaef]'
                      }`}
                    >
                      {p.nickname.trim().slice(0, 1).toUpperCase() || '?'}
                    </span>
                  ))}
                  {participants.length > 3 && (
                    <span className="h-6 w-6 rounded-full border-2 border-[#161920] bg-white/[0.08] flex items-center justify-center font-mono text-[9px] text-[#c7cdd9]">
                      +{participants.length - 3}
                    </span>
                  )}
                </div>
                <span className="text-xs text-[#c7cdd9] truncate">
                  {participants.length || 1}{' '}
                  {(participants.length || 1) === 1 ? 'participante' : 'participantes'}
                  {participants.length > 1
                    ? ` • ${participants.map((p) => p.nickname).slice(0, 2).join(', ')}`
                    : ''}
                </span>
              </div>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#e2a856] group-hover:text-[#f3c677] shrink-0">
                Ver sala
                <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>
          </div>
        </main>
      )}

      {/* Modal para Host trocar documento/pasta (dispositivo ou Google Drive) */}
      {room.role === 'host' && showPickerModal && (
        <div
          id="document-picker-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
          onClick={() => setShowPickerModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#161920] border border-white/[0.1] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2
                className="text-lg font-medium text-[#f4f5f8]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Abrir documento ou pasta
              </h2>
              <button
                id="close-picker-modal-btn"
                type="button"
                aria-label="Fechar"
                onClick={() => setShowPickerModal(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[#8f96a6] hover:text-[#f4f5f8] hover:bg-white/[0.07] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <DocumentSourcePicker
              isGoogleDriveConfigured={room.isGoogleDriveConfigured}
              isLoading={room.isLoadingDocument}
              onPickLocalFiles={(files) => {
                setShowPickerModal(false);
                void room.selectLocalFiles(files);
              }}
              onLoadDriveLink={async (link) => {
                const ok = await room.loadFromGoogleDrive(link);
                if (ok) {
                  setShowPickerModal(false);
                }
                return ok;
              }}
            />
          </div>
        </div>
      )}

      {/* Leitor em Modo Página */}
      {room.activeDocument && readingMode === 'page' && (
        <Reader
          ref={readerRef}
          document={room.activeDocument}
          currentPage={currentPage}
          turnEpoch={room.roomState?.turnEpoch ?? 0}
          lastTurnDirection={room.roomState?.lastTurnDirection ?? null}
          votingSummary={room.votingSummary}
          role={room.role}
          playlistLength={playlist.length}
          activeEditionIndex={activeEditionIndex}
          hasNextEdition={room.votingSummary.hasNextEdition}
          canCopyProgressLink={Boolean(progressBookmark)}
          onVote={room.toggleVote}
          onClearVote={room.clearVote}
          onNextEdition={() => void room.advanceToNextEdition()}
          onToggleEditions={handleToggleEditions}
          onCopyProgressLink={handleCopyProgressLink}
          hudVisible={effectiveHudVisible}
          onToggleHud={() => setHudVisible((prev) => !prev)}
          onZoomScaleChange={setZoomScale}
        />
      )}

      {/* Navegador em Modo Rolagem */}
      {room.activeDocument && readingMode === 'scroll' && (
        <PageNavigator
          document={room.activeDocument}
          currentPage={currentPage}
          onSelectPage={room.jumpToPage}
          onBackToPageMode={() => room.setReadingMode('page')}
        />
      )}

      {/* Lista de edições (pastas do Drive e playlists locais) */}
      <EditionDrawer
        open={isEditionsOpen && playlist.length > 0}
        role={room.role}
        sourceType={sourceType}
        folderName={room.roomState?.driveFolderName}
        playlist={playlist}
        activeEditionIndex={activeEditionIndex}
        currentPage={currentPage}
        isLoading={room.isLoadingDocument}
        canCopyProgressLink={Boolean(progressBookmark)}
        onSelectEdition={(idx) => {
          void room.selectEdition(idx, 1);
          if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            setIsEditionsOpen(false);
          }
        }}
        onCopyProgressLink={handleCopyProgressLink}
        onClose={() => setIsEditionsOpen(false)}
      />

      {/* Chat em tempo real (sincronizado via Firebase) */}
      <RoomChat
        open={isChatOpen}
        messages={room.chatMessages}
        localPeerId={room.localUserId}
        disabled={chatDisabled}
        onSend={room.sendChatMessage}
        onClose={() => setIsChatOpen(false)}
      />

      {/* Painel profissional de informações, participantes e moderação da sala */}
      <RoomPanel
        open={isRoomPanelOpen}
        roomCode={room.roomCode}
        role={room.role}
        localUserId={room.localUserId}
        createdAt={room.roomState?.createdAt}
        connectionStatus={room.connectionStatus}
        connectionInfo={room.connectionInfo}
        wakeLockActive={room.wakeLock.locked}
        participants={participants}
        kickedParticipants={room.roomState?.kickedParticipants ?? []}
        votes={room.roomState?.votes ?? {}}
        readingMode={readingMode}
        activeDocument={room.activeDocument ?? room.roomState?.activeDocument ?? null}
        sourceType={sourceType}
        playlistLength={playlist.length}
        activeEditionIndex={activeEditionIndex}
        currentPage={currentPage}
        canCopyProgressLink={Boolean(progressBookmark)}
        onCopyCode={handleCopyRoomCode}
        onCopyInvite={handleCopyInvite}
        onCopyProgressLink={handleCopyProgressLink}
        onOpenEditions={() => {
          setIsRoomPanelOpen(false);
          setIsEditionsOpen(true);
        }}
        onOpenDocumentPicker={() => {
          setIsRoomPanelOpen(false);
          setShowPickerModal(true);
        }}
        onRetryConnection={room.retryConnection}
        onKickParticipant={room.kickParticipant}
        onUnbanParticipant={room.unbanParticipant}
        onTransferLeadership={room.transferLeadership}
        onLeave={handleLeaveRoom}
        onClose={() => setIsRoomPanelOpen(false)}
      />

      {/* Prévia discreta de nova mensagem quando o chat está fechado */}
      {!isChatOpen && chatToast && (
        <button
          id="chat-toast-btn"
          type="button"
          onClick={() => setIsChatOpen(true)}
          className="fixed bottom-16 right-4 z-40 max-w-[min(86vw,290px)] rounded-xl backdrop-blur-md bg-[#161920]/95 border border-[#e2a856]/30 px-3.5 py-2.5 shadow-2xl text-left flex items-start gap-2.5 hover:border-[#e2a856]/55 transition-colors cursor-pointer safe-bottom"
        >
          <MessageSquare className="h-4 w-4 text-[#e2a856] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[#e2a856] truncate">
              {chatToast.sender}
            </p>
            <p className="text-xs text-[#e8eaef] truncate">{chatToast.text}</p>
          </div>
        </button>
      )}

      <TransferOverlay progress={room.transferProgress} />
    </div>
  );
}

export default App;
