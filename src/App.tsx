import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { DocumentSourcePicker } from '@/components/DocumentSourcePicker';
import { HomeScreen } from '@/components/HomeScreen';
import { PageNavigator } from '@/components/PageNavigator';
import { Reader, type ReaderHandle } from '@/components/Reader';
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
      return { roomCode: null, localTabs: false };
    }
    return parseRoomParamsFromSearch(window.location.search);
  }, []);

  const room = useReadingRoom();
  const [invitedRoomCode, setInvitedRoomCode] = useState<string | null>(
    initialParams.roomCode,
  );
  const [hudVisible, setHudVisible] = useState(true);
  const [showSimulatorPanel, setShowSimulatorPanel] = useState(false);
  const [showPickerModal, setShowPickerModal] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const readerRef = useRef<ReaderHandle | null>(null);

  const inviteUrl = useMemo(() => {
    if (!room.roomCode) return '';
    return buildInviteUrl(room.roomCode, {
      localTabs: room.transportMode === 'local-tabs',
    });
  }, [room.roomCode, room.transportMode]);

  // Sempre mostra a barra superior quando estiver no Modo Rolagem ou sem documento
  const effectiveHudVisible =
    !room.activeDocument || room.roomState?.readingMode === 'scroll' || hudVisible;

  useEffect(() => {
    if (!room.inRoom) {
      setHudVisible(true);
      setShowSimulatorPanel(false);
      setShowPickerModal(false);
      setZoomScale(1);
    }
  }, [room.inRoom]);

  const handleCopyInvite = async (): Promise<boolean> => {
    if (!inviteUrl) return false;
    const ok = await copyText(inviteUrl);
    if (ok) {
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2000);
    }
    return ok;
  };

  if (!room.inRoom || !room.role) {
    return (
      <HomeScreen
        nickname={room.nickname}
        onNicknameChange={room.setNickname}
        initialRoomCode={invitedRoomCode}
        initialLocalTabs={initialParams.localTabs}
        errorMessage={room.errorMessage}
        onCreateRoom={room.createRoom}
        onJoinRoom={room.joinRoom}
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

  return (
    <div className="relative h-dvh w-screen bg-[#0f1115] overflow-hidden">
      <RoomTopBar
        visible={effectiveHudVisible}
        roomCode={room.roomCode}
        role={room.role}
        transportMode={room.transportMode}
        connectionStatus={room.connectionStatus}
        participants={participants}
        readingMode={readingMode}
        hasDocument={Boolean(room.activeDocument)}
        documentName={room.activeDocument?.name}
        wakeLockActive={room.wakeLock.locked}
        showSimulatorPanel={showSimulatorPanel}
        zoomScale={zoomScale}
        onLeave={room.leaveRoom}
        onCopyInvite={handleCopyInvite}
        onModeChange={room.setReadingMode}
        onOpenDocumentPicker={() => setShowPickerModal(true)}
        onToggleSimulator={() => setShowSimulatorPanel((prev) => !prev)}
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
        <div className="fixed top-16 right-4 z-40 rounded-lg bg-[#1c1a14]/95 border border-[#e2a856]/30 px-3 py-2 text-[11px] text-[#e2a856] shadow-lg max-w-xs">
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
                onLoadSample={room.loadSampleDocument}
              />
            ) : (
              <div className="py-5 text-center space-y-2">
                <Loader2 className="h-5 w-5 text-[#e2a856] animate-spin mx-auto" />
                <p className="text-sm text-[#e8eaef]">
                  Aguardando o Host escolher o arquivo
                </p>
                <p className="text-xs text-[#8f96a6]">
                  Arquivos locais chegam via P2P (blocos de 64 KB); links do
                  Google Drive são baixados direto em paralelo.
                </p>
              </div>
            )}

            <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between text-[11px] text-[#8f96a6]">
              <span>
                {participants.length || 1}{' '}
                {(participants.length || 1) === 1 ? 'participante' : 'participantes'}
              </span>
              <span>
                {room.transportMode === 'local-tabs'
                  ? 'Modo: Abas locais'
                  : 'Modo: WebRTC P2P'}
              </span>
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
              onLoadSample={() => {
                setShowPickerModal(false);
                room.loadSampleDocument();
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

      {/* Painel flutuante compacto de teste local (Simular 2º leitor) */}
      {room.role === 'host' && room.activeDocument && showSimulatorPanel && (
        <aside
          id="simulator-panel"
          className="fixed bottom-16 left-4 z-40 w-[min(92vw,290px)] rounded-xl backdrop-blur-md bg-[#161920]/95 border border-white/[0.12] p-3.5 shadow-2xl space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#f4f5f8]">
              Simular 2º leitor
            </span>
            <button
              type="button"
              onClick={() => setShowSimulatorPanel(false)}
              className="text-[#8f96a6] hover:text-[#f4f5f8] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            id="sim-toggle-reader-btn"
            type="button"
            onClick={room.toggleSimulatedReader}
            className={`w-full h-9 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              room.isSimulatedReaderActive
                ? 'bg-[#ef4444]/15 text-[#fca5a5] hover:bg-[#ef4444]/25'
                : 'bg-[#e2a856]/18 text-[#e2a856] hover:bg-[#e2a856]/28'
            }`}
          >
            {room.isSimulatedReaderActive ? (
              <>
                <UserMinus className="h-3.5 w-3.5" />
                Remover Leitor 2
              </>
            ) : (
              <>
                <UserPlus className="h-3.5 w-3.5" />
                Adicionar Leitor 2
              </>
            )}
          </button>

          {room.isSimulatedReaderActive && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  id="sim-vote-prev-btn"
                  type="button"
                  disabled={!room.votingSummary.canVotePrev || readingMode !== 'page'}
                  onClick={() => room.castSimulatedVote('prev')}
                  className={`h-8 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-35 ${
                    room.simulatedVote === 'prev'
                      ? 'bg-[#e2a856] text-[#0f1115]'
                      : 'bg-white/[0.07] text-[#e8eaef] hover:bg-white/[0.12]'
                  }`}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Voltar
                </button>
                <button
                  id="sim-vote-next-btn"
                  type="button"
                  disabled={!room.votingSummary.canVoteNext || readingMode !== 'page'}
                  onClick={() => room.castSimulatedVote('next')}
                  className={`h-8 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-35 ${
                    room.simulatedVote === 'next'
                      ? 'bg-[#e2a856] text-[#0f1115]'
                      : 'bg-white/[0.07] text-[#e8eaef] hover:bg-white/[0.12]'
                  }`}
                >
                  Avançar
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              {room.simulatedVote && (
                <button
                  type="button"
                  onClick={room.clearSimulatedVote}
                  className="w-full h-7 rounded-md text-[11px] text-[#8f96a6] hover:text-[#e8eaef] hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  Cancelar voto do Leitor 2
                </button>
              )}
            </div>
          )}

          <p className="text-[10px] font-mono text-[#6d7485]">
            Quórum: {room.votingSummary.participantCount} • Votos: ←{' '}
            {room.votingSummary.prevVotes} / {room.votingSummary.nextVotes} →
            {room.votingSummary.downloadingCount > 0 && (
              <> • {room.votingSummary.downloadingCount} baixando</>
            )}
          </p>
        </aside>
      )}

      <TransferOverlay progress={room.transferProgress} />
    </div>
  );
}

export default App;
