import { useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  Crown,
  FileUp,
  Grid2x2,
  ListOrdered,
  Lock,
  MessageSquare,
  Minus,
  Plus,
  Users,
} from 'lucide-react';
import type {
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
  participants: Participant[];
  readingMode: ReadingMode;
  hasDocument: boolean;
  documentName?: string;
  playlistLength: number;
  activeEditionIndex: number;
  isEditionsOpen: boolean;
  isRoomPanelOpen: boolean;
  canCopyProgressLink: boolean;
  zoomScale: number;
  isChatOpen: boolean;
  unreadChatCount: number;
  onLeave: () => void;
  onCopyInvite: () => Promise<boolean>;
  onCopyProgressLink: () => void;
  onModeChange: (mode: ReadingMode) => void;
  onOpenDocumentPicker: () => void;
  onToggleEditions: () => void;
  onToggleChat: () => void;
  onToggleRoomPanel: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
}

const STATUS_DOT: Record<ConnectionStatus, string> = {
  idle: 'bg-[#6d7485]',
  connecting: 'bg-[#e2a856] animate-pulse',
  connected: 'bg-[#4ade80]',
  reconnecting: 'bg-[#e2a856] animate-pulse',
  error: 'bg-[#ef4444]',
};

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  idle: 'Offline',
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
  participants,
  readingMode,
  hasDocument,
  documentName,
  playlistLength,
  activeEditionIndex,
  isEditionsOpen,
  isRoomPanelOpen,
  canCopyProgressLink,
  zoomScale,
  isChatOpen,
  unreadChatCount,
  onLeave,
  onCopyInvite,
  onCopyProgressLink,
  onModeChange,
  onOpenDocumentPicker,
  onToggleEditions,
  onToggleChat,
  onToggleRoomPanel,
  onZoomIn,
  onZoomOut,
  onZoomReset,
}: RoomTopBarProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await onCopyInvite();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 transition-all duration-200 safe-top safe-x ${
        visible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 -translate-y-full pointer-events-none'
      }`}
    >
      <div className="backdrop-blur-md bg-[#0f1115]/90 border-b border-white/[0.08] px-2 sm:px-4 h-13 sm:h-14 flex items-center justify-between gap-1 sm:gap-2">
        {/* Esquerda: Sair + Código da sala (sempre visível) + Edições (sm+) */}
        <div className="flex items-center gap-1 sm:gap-2 min-w-0">
          <button
            id="leave-room-btn"
            type="button"
            onClick={onLeave}
            aria-label="Sair da sala"
            className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-4 w-4 sm:h-4.5 sm:w-4.5" />
          </button>

          <button
            id="copy-invite-topbar-btn"
            type="button"
            onClick={() => void handleCopy()}
            title="Copiar link de convite da sala"
            aria-label={`Código da sala ${roomCode}. Toque para copiar link de convite`}
            className="h-8 sm:h-9 px-2 sm:px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] sm:text-xs font-mono font-medium text-[#f4f5f8] flex items-center gap-1 sm:gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>{roomCode}</span>
            {copied ? (
              <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#4ade80] shrink-0" />
            ) : (
              <Copy className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#e2a856] shrink-0" />
            )}
          </button>

          {playlistLength > 0 && (
            <button
              id="toggle-editions-btn"
              type="button"
              onClick={onToggleEditions}
              title={documentName ? `Edições • ${documentName}` : 'Edições da sala'}
              aria-label="Abrir lista de edições"
              className={`hidden sm:flex h-9 px-2.5 rounded-lg text-xs items-center gap-1.5 transition-colors cursor-pointer min-w-0 ${
                isEditionsOpen
                  ? 'bg-[#e2a856]/20 text-[#e2a856]'
                  : 'bg-white/[0.05] hover:bg-white/[0.1] text-[#e8eaef]'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
              <span className="font-mono whitespace-nowrap shrink-0">
                <span className="hidden md:inline">Ed. </span>
                {activeEditionIndex + 1}/{playlistLength}
              </span>
              {documentName && (
                <span className="hidden lg:inline-block text-[#a0a7b5] truncate max-w-[115px] xl:max-w-[180px]">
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
              aria-label="Modo Página"
              title="Modo Página"
              className={`h-7 px-2 sm:h-8 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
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
              aria-label="Modo Rolagem"
              title="Modo Rolagem"
              className={`h-7 px-2 sm:h-8 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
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

        {/* Direita: Zoom (lg+), Onde paramos (sm+), Arquivo (Proprietário com doc aberto), Chat, Painel da sala */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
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
                className="h-8 w-7 xl:w-8 rounded-md flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                id="zoom-reset-btn"
                type="button"
                onClick={onZoomReset}
                title="Resetar zoom para 100% (0)"
                aria-label="Resetar zoom"
                className="h-8 px-1.5 xl:px-2 rounded-md text-[11px] font-mono text-[#c7cdd9] hover:text-[#e2a856] hover:bg-white/[0.06] transition-colors cursor-pointer min-w-[42px] xl:min-w-[46px]"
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
                className="h-8 w-7 xl:w-8 rounded-md flex items-center justify-center text-[#a0a7b5] hover:text-[#f4f5f8] hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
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

          {role === 'host' && hasDocument && (
            <button
              id="open-file-topbar-btn"
              type="button"
              onClick={onOpenDocumentPicker}
              title="Abrir arquivo(s), pasta ou link do Google Drive"
              aria-label="Trocar arquivo"
              className="h-8 w-8 sm:h-9 sm:w-auto sm:px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-[#e8eaef] flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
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
            className={`relative h-8 w-8 sm:h-9 sm:w-auto sm:px-2.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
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
                className="absolute -top-1 -right-1 md:static md:ml-0.5 min-w-[16px] h-[16px] md:min-w-[18px] md:h-[18px] px-1 rounded-full bg-[#e2a856] text-[#0f1115] font-mono text-[9px] md:text-[10px] font-bold flex items-center justify-center leading-none"
              >
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            )}
          </button>

          <button
            id="participants-toggle-btn"
            type="button"
            onClick={onToggleRoomPanel}
            title={`Painel da sala • ${STATUS_LABEL[connectionStatus]}`}
            aria-label="Abrir painel da sala e participantes"
            aria-expanded={isRoomPanelOpen}
            className={`h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border text-xs flex items-center gap-1 sm:gap-1.5 transition-colors cursor-pointer shrink-0 ${
              isRoomPanelOpen
                ? 'bg-[#e2a856]/20 border-[#e2a856]/35 text-[#e2a856]'
                : role === 'host'
                  ? 'bg-white/[0.05] border-[#e2a856]/25 hover:bg-white/[0.1] text-[#e8eaef]'
                  : 'bg-white/[0.05] border-transparent hover:bg-white/[0.1] text-[#e8eaef]'
            }`}
          >
            <span className={`h-2 w-2 rounded-full shrink-0 ${STATUS_DOT[connectionStatus]}`} />
            {role === 'host' && (
              <Crown className="hidden sm:inline-block h-3.5 w-3.5 text-[#e2a856] shrink-0" />
            )}
            <Users className="h-3.5 w-3.5 text-[#a0a7b5] shrink-0" />
            <span className="font-mono">{participants.length || 1}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
