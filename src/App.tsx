import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Loader2, MessageSquare, X } from 'lucide-react';
import { DocumentSourcePicker } from '@/components/DocumentSourcePicker';
import { HomeScreen } from '@/components/HomeScreen';
import { PageNavigator } from '@/components/PageNavigator';
import { Reader, type ReaderHandle } from '@/components/Reader';
import { RoomChat } from '@/components/RoomChat';
import { RoomTopBar } from '@/components/RoomTopBar';
import { TransferOverlay } from '@/components/TransferOverlay';
import { useReadingRoom } from '@/hooks/useReadingRoom';
import { buildInviteUrl, parseRoomParamsFromSearch } from '@/utils/inviteLink';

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
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') {
      return { roomCode: null };
    }
    return parseRoomParamsFromSearch(window.location.search);
  }, []);

  const room = useReadingRoom();
  const [invitedRoomCode, setInvitedRoomCode] = useState<string | null>(
    initialParams.roomCode,
  );
  const [hudVisible, setHudVisible] = useState(true);
  const [showPickerModal, setShowPickerModal] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatToast, setChatToast] = useState<{ sender: string; text: string } | null>(null);
  const lastSeenMessageIdRef = useRef<string | null>(null);
  const chatToastTimerRef = useRef<number | null>(null);
  const readerRef = useRef<ReaderHandle | null>(null);

  const inviteUrl = useMemo(() => {
    if (!room.roomCode) return '';
    return buildInviteUrl(room.roomCode);
  }, [room.roomCode]);

  // Sempre mostra a barra superior quando estiver no Modo Rolagem, sem documento ou com o chat aberto
  const effectiveHudVisible =
    !room.activeDocument ||
    room.roomState?.readingMode === 'scroll' ||
    isChatOpen ||
    hudVisible;

  useEffect(() => {
    if (!room.inRoom) {
      setHudVisible(true);
      setShowPickerModal(false);
      setZoomScale(1);
      setIsChatOpen(false);
      setUnreadChatCount(0);
      setChatToast(null);
      lastSeenMessageIdRef.current = null;
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = null;
      }
    }
  }, [room.inRoom]);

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
      .filter((m) => m.senderId !== room.localPeerId);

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
  }, [room.chatMessages, room.localPeerId, isChatOpen]);

  useEffect(() => {
    return () => {
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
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

  const handleLeaveRoom = () => {
    room.leaveRoom();
    setInvitedRoomCode(null);
  };

  if (!room.inRoom || !room.role) {
    return (
      <HomeScreen
        nickname={room.nickname}
        onNicknameChange={room.setNickname}
        initialRoomCode={invitedRoomCode}
        errorMessage={room.errorMessage}
        savedHostedRooms={room.savedHostedRooms}
        onCreateRoom={room.createRoom}
        onReopenHostRoom={room.reopenHostRoom}
        onJoinRoom={room.joinRoom}
        onForgetHostedRoom={room.forgetHostedRoom}
        onDismissInvite={() => {
          setInvitedRoomCode(null);
          if (typeof window !== 'undefined' && window.location.search) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }}
      />
    );
  }

  const participants = room.roomState?.participants ?? [];
  const readingMode = room.roomState?.readingMode ?? 'page';
  const currentPage = room.roomState?.currentPage ?? 1;
  const chatDisabled = room.role === 'guest' && room.connectionStatus !== 'connected';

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
        documentName={room.activeDocument?.name}
        wakeLockActive={room.wakeLock.locked}
        zoomScale={zoomScale}
        isChatOpen={isChatOpen}
        unreadChatCount={unreadChatCount}
        onLeave={handleLeaveRoom}
        onCopyInvite={handleCopyInvite}
        onModeChange={room.setReadingMode}
        onOpenDocumentPicker={() => setShowPickerModal(true)}
        onToggleChat={() => setIsChatOpen((prev) => !prev)}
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
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#8f96a6]">
                {room.role === 'host' ? 'Sua sala está aberta' : 'Sala conectada'}
              </p>
              <p className="font-mono text-3xl font-semibold tracking-wider text-[#f4f5f8]">
                {room.roomCode}
              </p>
              <p className="text-xs text-[#8f96a6] break-all">{inviteUrl}</p>
            </div>

            {room.role === 'host' && room.hostIdInUse && (
              <div className="rounded-xl bg-[#2a1f14] border border-[#e2a856]/35 px-4 py-3 space-y-2.5 text-xs text-[#f3c677]">
                <p className="leading-relaxed">
                  Esta sala já está ativa em outra aba ou dispositivo.
                </p>
                <button
                  id="switch-to-guest-btn"
                  type="button"
                  onClick={room.switchToGuestRoom}
                  className="w-full h-9 rounded-lg bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] font-semibold text-xs transition-colors cursor-pointer"
                >
                  Entrar como convidado nesta sala
                </button>
              </div>
            )}

            <button
              id="lobby-copy-invite-btn"
              type="button"
              onClick={() => void handleCopyInvite()}
              className="w-full h-11 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-sm font-medium text-[#f4f5f8] flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {inviteCopied ? (
                <>
                  <Check className="h-4 w-4 text-[#4ade80]" />
                  Link de convite copiado
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-[#e2a856]" />
                  Copiar Link de Convite
                </>
              )}
            </button>

            <div className="h-px w-full bg-white/[0.07]" />

            {room.isLoadingDocument ? (
              <div className="py-6 flex flex-col items-center gap-3 text-center">
                <Loader2 className="h-7 w-7 text-[#e2a856] animate-spin" />
                <p className="text-xs text-[#a0a7b5]">
                  Processando páginas localmente...
                </p>
              </div>
            ) : room.role === 'host' ? (
              <DocumentSourcePicker
                isGoogleDriveConfigured={room.isGoogleDriveConfigured}
                isLoading={room.isLoadingDocument}
                onPickLocalFile={(file) => void room.selectLocalFile(file)}
                onLoadDriveLink={room.loadFromGoogleDrive}
              />
            ) : (
              <div className="py-4 text-center space-y-3">
                <Loader2 className="h-5 w-5 text-[#e2a856] animate-spin mx-auto" />
                <div className="space-y-1.5">
                  <p className="text-sm text-[#e8eaef]">
                    {room.hostUnavailable
                      ? 'Aguardando o Host da sala'
                      : 'Aguardando o Host escolher o arquivo'}
                  </p>
                  <p className="text-xs text-[#8f96a6]">
                    Arquivos locais chegam via P2P (blocos de 64 KB); links do
                    Google Drive são baixados direto em paralelo.
                  </p>
                </div>
                {room.hostUnavailable && (
                  <button
                    id="claim-host-btn"
                    type="button"
                    onClick={room.claimHostRoom}
                    className="w-full h-10 rounded-xl bg-[#e2a856]/18 hover:bg-[#e2a856]/28 text-[#f3c677] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Assumir como Host desta sala
                  </button>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between text-[11px] text-[#8f96a6]">
              <span>
                {participants.length || 1}{' '}
                {(participants.length || 1) === 1 ? 'participante' : 'participantes'}
              </span>
              <span>Sincronização P2P</span>
            </div>
          </div>
        </main>
      )}

      {/* Modal para Host trocar documento (dispositivo ou Google Drive) */}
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
                Abrir documento na sala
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
              onPickLocalFile={(file) => {
                setShowPickerModal(false);
                void room.selectLocalFile(file);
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
          onVote={room.toggleVote}
          onClearVote={room.clearVote}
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

      {/* Chat em tempo real (efêmero, apenas em memória) */}
      <RoomChat
        open={isChatOpen}
        messages={room.chatMessages}
        localPeerId={room.localPeerId}
        disabled={chatDisabled}
        onSend={room.sendChatMessage}
        onClose={() => setIsChatOpen(false)}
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
