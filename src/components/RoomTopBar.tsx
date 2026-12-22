import { useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  FileUp,
  Grid2x2,
  ListOrdered,
  Lock,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  Sun,
  Users,
} from 'lucide-react';
import type {
  ConnectionDiagnostics,
  ConnectionStatus,
  Participant,
  ReadingMode,
  RoomRole,
} from '@/types/room';

interface RoomTopBarProps {
  visible: boolean;
  roomCode: string;
  role: RoomRole;
  connectionStatus: ConnectionStatus;
  diagnostics: ConnectionDiagnostics;
  participants: Participant[];
  readingMode: ReadingMode;
  hasDocument: boolean;
  documentName?: string;
  playlistLength: number;
  activeEditionIndex: number;
  isEditionsOpen: boolean;
  canCopyProgressLink: boolean;
  wakeLockActive: boolean;
  zoomScale: number;
  isChatOpen: boolean;
  unreadChatCount: number;
  onLeave: () => void;
  onCopyInvite: () => Promise<boolean>;
  onCopyProgressLink: () => void;
  onRetryConnection: () => void;
  onModeChange: (mode: ReadingMode) => void;
  onOpenDocumentPicker: () => void;
  onToggleEditions: () => void;
  onToggleChat: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
}

const STATUS_DOT: Record<ConnectionStatus, string> = {
  idle: 'bg-[#6d7485]',
  connecting: 'bg-[#e2a856] animate-pulse',
  connected: 'bg-[#4ade80]',
  reconnecting: 'bg-[#f59e0b] animate-pulse',
  error: 'bg-[#ef4444]',
};

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  idle: 'Desconectado',
  connecting: 'Conectando...',
  connected: 'Conectado',
  reconnecting: 'Reconectando...',
  error: 'Erro',
};

export function RoomTopBar({
  visible,
  roomCode,
  role,
  connectionStatus,
  diagnostics,
  participants,
  readingMode,
  hasDocument,
  documentName,
  playlistLength,
  activeEditionIndex,
  isEditionsOpen,
  canCopyProgressLink,
  wakeLockActive,
  zoomScale,
  isChatOpen,
  unreadChatCount,
  onLeave,
  onCopyInvite,
  onCopyProgressLink,
  onRetryConnection,
  onModeChange,
  onOpenDocumentPicker,
  onToggleEditions,
  onToggleChat,
  onZoomIn,
  onZoomOut,
  onZoomReset,
}: RoomTopBarProps) {
  const [copied, setCopied] = useState(false);
  const [showPeers, setShowPeers] = useState(false);

  const handleCopyClick = async () => {
    const ok = await onCopyInvite();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 transition-all duration-200 safe-top ${
        visible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 -translate-y-full pointer-events-none'
      }`}
    >
      <div className="backdrop-blur-md bg-[#0f1115]/88 border-b border-white/[0.08] px-2.5 sm:px-4 h-14 flex items-center justify-between gap-1.5 sm:gap-2 safe-x">
        {/* Esquerda: Voltar + Convidar + Edições */}
        <div className="flex items-center gap-1 sm:gap-2 min-w-0">
          <button
            id="leave-room-btn"
            type="button"
            onClick={onLeave}
            aria-label="Sair da sala"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>

          <button
            id="copy-invite-topbar-btn"
            type="button"
            onClick={() => void handleCopyClick()}
            title="Convidar para sala"
            aria-label="Convidar para sala"
            className="h-9 px-2 sm:px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-mono text-[#e8eaef] flex items-center gap-1.5 sm:gap-2 transition-colors cursor-pointer shrink-0"
          >
            <span className="hidden sm:inline truncate max-w-[116px]">{roomCode}</span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#4ade80] shrink-0" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
            )}
          </button>

          {playlistLength > 0 && (
            <button
              id="toggle-editions-btn"
              type="button"
              onClick={onToggleEditions}
              title={documentName ? `Edições • ${documentName}` : 'Edições da sala'}
              aria-label="Abrir lista de edições"
              className={`h-9 px-2 sm:px-2.5 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer min-w-0 ${
                isEditionsOpen
                  ? 'bg-[#e2a856]/20 text-[#e2a856]'
                  : 'bg-white/[0.05] hover:bg-white/[0.1] text-[#e8eaef]'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
              <span className="font-mono whitespace-nowrap shrink-0">
                <span className="hidden sm:inline">Ed. </span>
                {activeEditionIndex + 1}/{playlistLength}
              </span>
              {documentName && (
                <span className="hidden xl:inline-block text-[#a0a7b5] truncate max-w-[150px]">
                  • {documentName}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Centro: Alternador Modo Página / Modo Rolagem */}
        {hasDocument && (
          <div
            role="group"
            aria-label="Modo de leitura"
            className="flex items-center bg-[#161920] rounded-lg p-0.5 border border-white/[0.07] shrink-0"
          >
            <button
              id="mode-page-btn"
              type="button"
              onClick={() => onModeChange('page')}
              className={`h-8 px-2 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                readingMode === 'page'
                  ? 'bg-[#e2a856] text-[#0f1115]'
                  : 'text-[#a0a7b5] hover:text-[#f4f5f8]'
              }`}
            >
              <Lock className="h-3 w-3" />
              <span className="hidden sm:inline">Página</span>
            </button>
            <button
              id="mode-scroll-btn"
              type="button"
              onClick={() => onModeChange('scroll')}
              className={`h-8 px-2 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                readingMode === 'scroll'
                  ? 'bg-[#e2a856] text-[#0f1115]'
                  : 'text-[#a0a7b5] hover:text-[#f4f5f8]'
              }`}
            >
              <Grid2x2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Rolagem</span>
            </button>
          </div>
        )}

        {/* Direita: Zoom (lg+), Onde paramos (sm+), Arquivo (Host), Chat, Participantes */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative">
          {hasDocument && readingMode === 'page' && (
            <div
              role="group"
              aria-label="Zoom local"
              className="hidden lg:flex items-center bg-[#161920] rounded-lg p-0.5 border border-white/[0.07] shrink-0"
            >
              <button
                id="zoom-out-btn"
                type="button"
                disabled={zoomScale <= 1.01}
                onClick={onZoomOut}
                title="Diminuir zoom (-)"
                aria-label="Diminuir zoom"
                className="h-8 w-8 rounded-md flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                id="zoom-reset-btn"
                type="button"
                onClick={onZoomReset}
                title="Resetar zoom para 100% (0)"
                aria-label="Resetar zoom"
                className="h-8 px-2 rounded-md text-[11px] font-mono text-[#c7cdd9] hover:text-[#e2a856] hover:bg-white/[0.06] transition-colors cursor-pointer min-w-[46px]"
              >
                {Math.round(zoomScale * 100)}%
              </button>
              <button
                id="zoom-in-btn"
                type="button"
                disabled={zoomScale >= 3.98}
                onClick={onZoomIn}
                title="Aumentar zoom (+)"
                aria-label="Aumentar zoom"
                className="h-8 w-8 rounded-md flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {canCopyProgressLink && (
            <button
              id="copy-progress-link-btn"
              type="button"
              onClick={onCopyProgressLink}
              title="Copiar link de onde paramos"
              aria-label="Copiar link de onde paramos"
              className="hidden sm:flex h-9 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-[#e8eaef] items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Bookmark className="h-3.5 w-3.5 text-[#e2a856]" />
              <span className="hidden xl:inline">Onde paramos</span>
            </button>
          )}

          {role === 'host' && (
            <button
              id="open-file-topbar-btn"
              type="button"
              onClick={onOpenDocumentPicker}
              title="Abrir arquivo(s), pasta ou link do Google Drive"
              className="h-9 px-2 sm:px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-[#e8eaef] flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileUp className="h-4 w-4 text-[#e2a856]" />
              <span className="hidden md:inline">Arquivo</span>
            </button>
          )}

          <button
            id="toggle-chat-btn"
            type="button"
            onClick={onToggleChat}
            title="Chat da sala"
            aria-label="Abrir chat da sala"
            className={`relative h-9 px-2 sm:px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              isChatOpen
                ? 'bg-[#e2a856]/20 text-[#e2a856]'
                : 'bg-white/[0.05] hover:bg-white/[0.1] text-[#e8eaef]'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Chat</span>
            {!isChatOpen && unreadChatCount > 0 && (
              <span
                id="chat-unread-badge"
                className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#e2a856] text-[#0f1115] font-mono text-[10px] font-bold flex items-center justify-center leading-none"
              >
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            )}
          </button>

          <button
            id="participants-toggle-btn"
            type="button"
            onClick={() => setShowPeers((prev) => !prev)}
            title={`Status: ${STATUS_LABEL[connectionStatus]}`}
            className="h-9 px-2 sm:px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-[#e8eaef] flex items-center gap-1.5 sm:gap-2 transition-colors cursor-pointer"
          >
            <span className={`h-2 w-2 rounded-full ${STATUS_DOT[connectionStatus]}`} />
            <Users className="h-3.5 w-3.5 text-[#a0a7b5]" />
            <span className="font-mono">{participants.length || 1}</span>
          </button>

          {showPeers && (
            <div className="absolute right-0 top-12 w-[min(calc(100vw-1.5rem),304px)] rounded-xl bg-[#161920] border border-white/[0.1] shadow-2xl p-3 space-y-3 z-50">
              <div className="flex items-center justify-between text-[11px] text-[#8f96a6]">
                <span>{STATUS_LABEL[connectionStatus]}</span>
                <span className="inline-flex items-center gap-1">
                  {wakeLockActive ? (
                    <>
                      <Sun className="h-3 w-3 text-[#e2a856]" />
                      Tela ativa
                    </>
                  ) : (
                    <span>WebRTC P2P</span>
                  )}
                </span>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {participants.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 text-xs px-2 py-1.5 rounded-lg bg-white/[0.03]"
                  >
                    <span className="truncate text-[#e8eaef]">
                      {p.nickname}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {p.documentStatus === 'downloading' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#e2a856]/15 text-[#e2a856] text-[10px] font-medium">
                          Baixando...
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-[#8f96a6]">
                        {p.isHost ? 'HOST' : 'LEITOR'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div
                id="p2p-diagnostics-panel"
                className="pt-2.5 border-t border-white/[0.08] space-y-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8f96a6]">
                    Diagnóstico P2P
                  </span>
                  <button
                    id="popover-reconnect-btn"
                    type="button"
                    onClick={onRetryConnection}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#e8eaef] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    Reconectar
                  </button>
                </div>

                <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 font-mono text-[10px]">
                  <span className="text-[#6d7485]">Peer local</span>
                  <span
                    className="text-[#c7cdd9] truncate text-right"
                    title={diagnostics.localPeerId}
                  >
                    {diagnostics.localPeerId || '—'}
                  </span>

                  <span className="text-[#6d7485]">Signaling</span>
                  <span className="text-[#c7cdd9] text-right">
                    {diagnostics.signalingState}
                  </span>

                  <span className="text-[#6d7485]">ICE</span>
                  <span className="text-right">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded ${
                        diagnostics.iceState === 'connected' ||
                        diagnostics.iceState === 'completed'
                          ? 'bg-[#4ade80]/15 text-[#4ade80]'
                          : diagnostics.iceState === 'failed' ||
                              diagnostics.iceState === 'disconnected'
                            ? 'bg-[#ef4444]/15 text-[#fca5a5]'
                            : diagnostics.iceState === 'checking' ||
                                diagnostics.iceState === 'new'
                              ? 'bg-[#e2a856]/15 text-[#e2a856]'
                              : 'bg-white/[0.06] text-[#a0a7b5]'
                      }`}
                    >
                      {diagnostics.iceState}
                    </span>
                  </span>

                  <span className="text-[#6d7485]">TURN Metered</span>
                  <span
                    className={`text-right ${
                      diagnostics.meteredTurnStatus === 'loaded'
                        ? 'text-[#4ade80]'
                        : diagnostics.meteredTurnStatus === 'loading'
                          ? 'text-[#e2a856]'
                          : diagnostics.meteredTurnStatus === 'fallback'
                            ? 'text-[#fca5a5]'
                            : 'text-[#8f96a6]'
                    }`}
                  >
                    {diagnostics.meteredTurnStatus === 'loaded'
                      ? 'Carregado (STUN + TURN)'
                      : diagnostics.meteredTurnStatus === 'loading'
                        ? 'Obtendo...'
                        : diagnostics.meteredTurnStatus === 'fallback'
                          ? 'Falhou (fallback STUN)'
                          : diagnostics.meteredTurnStatus === 'not-configured'
                            ? diagnostics.iceTransportMode === 'STUN + TURN'
                              ? 'JSON estático'
                              : 'Não configurado (STUN)'
                            : '—'}
                  </span>

                  <span className="text-[#6d7485]">Último erro</span>
                  <span
                    className={`text-right break-words ${
                      diagnostics.lastError ? 'text-[#fca5a5]' : 'text-[#8f96a6]'
                    }`}
                  >
                    {diagnostics.lastError ?? 'Nenhum'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
