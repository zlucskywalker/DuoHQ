import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crown,
  FileUp,
  FolderOpen,
  HardDrive,
  Link2,
  ListOrdered,
  LogOut,
  RefreshCw,
  Sun,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  ActiveDocumentMeta,
  ConnectionStatus,
  FirebaseConnectionState,
  KickedParticipant,
  Participant,
  ReadingMode,
  RoomRole,
  RoomSourceType,
  VoteDirection,
} from '@/types/room';
import { formatFileSize } from '@/utils/playlistUtils';

interface RoomPanelProps {
  open: boolean;
  roomCode: string;
  role: RoomRole;
  localUserId: string;
  createdAt?: number;
  connectionStatus: ConnectionStatus;
  connectionInfo: FirebaseConnectionState;
  wakeLockActive: boolean;
  participants: Participant[];
  kickedParticipants: KickedParticipant[];
  votes: Record<string, VoteDirection | null>;
  readingMode: ReadingMode;
  activeDocument: Pick<ActiveDocumentMeta, 'name' | 'format' | 'totalPages' | 'sizeBytes'> | null;
  sourceType?: RoomSourceType;
  playlistLength: number;
  activeEditionIndex: number;
  currentPage: number;
  canCopyProgressLink: boolean;
  onCopyCode: () => Promise<boolean>;
  onCopyInvite: () => Promise<boolean>;
  onCopyProgressLink: () => void;
  onOpenEditions: () => void;
  onOpenDocumentPicker: () => void;
  onRetryConnection: () => void;
  onKickParticipant: (userId: string) => Promise<boolean>;
  onUnbanParticipant: (userId: string) => Promise<boolean>;
  onTransferLeadership: (userId: string) => Promise<boolean>;
  onLeave: () => void;
  onClose: () => void;
}

const AVATAR_PALETTES = [
  'bg-sky-500/20 text-sky-300 border-sky-400/30',
  'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
  'bg-violet-500/20 text-violet-300 border-violet-400/30',
  'bg-rose-500/20 text-rose-300 border-rose-400/30',
  'bg-cyan-500/20 text-cyan-300 border-cyan-400/30',
  'bg-indigo-500/20 text-indigo-300 border-indigo-400/30',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getAvatarTone(id: string, isHost: boolean): string {
  if (isHost) {
    return 'bg-[#e2a856]/20 text-[#f3c677] border-[#e2a856]/40';
  }
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

function formatClock(timestamp?: number): string | null {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return null;
  try {
    return new Date(timestamp).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
}

function getSourceMeta(sourceType?: RoomSourceType): {
  label: string;
  isDrive: boolean;
} {
  if (sourceType === 'drive-folder') {
    return { label: 'Pasta do Drive', isDrive: true };
  }
  if (sourceType === 'drive-file') {
    return { label: 'Google Drive', isDrive: true };
  }
  return { label: 'Arquivo local', isDrive: false };
}

export function RoomPanel({
  open,
  roomCode,
  role,
  localUserId,
  createdAt,
  connectionStatus,
  connectionInfo,
  wakeLockActive,
  participants,
  kickedParticipants,
  votes,
  readingMode,
  activeDocument,
  sourceType,
  playlistLength,
  activeEditionIndex,
  currentPage,
  canCopyProgressLink,
  onCopyCode,
  onCopyInvite,
  onCopyProgressLink,
  onOpenEditions,
  onOpenDocumentPicker,
  onRetryConnection,
  onKickParticipant,
  onUnbanParticipant,
  onTransferLeadership,
  onLeave,
  onClose,
}: RoomPanelProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    userId: string;
    type: 'kick' | 'transfer';
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setPendingAction(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pendingAction) {
          setPendingAction(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, pendingAction, onClose]);

  useEffect(() => {
    if (!pendingAction) return;
    if (role !== 'host' || !participants.some((p) => p.id === pendingAction.userId)) {
      setPendingAction(null);
    }
  }, [role, participants, pendingAction]);

  if (!open) return null;

  const isHost = role === 'host';
  const createdClock = formatClock(createdAt);
  const sourceMeta = getSourceMeta(sourceType);
  const docSizeLabel = activeDocument ? formatFileSize(activeDocument.sizeBytes) : null;

  const statusPill =
    connectionStatus === 'connected'
      ? {
          dot: 'bg-[#4ade80]',
          badge: 'bg-[#4ade80]/12 border-[#4ade80]/25 text-[#86efac]',
          label: 'Online',
          syncLabel: 'Sincronização ativa',
        }
      : connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
        ? {
            dot: 'bg-[#e2a856] animate-pulse',
            badge: 'bg-[#e2a856]/14 border-[#e2a856]/30 text-[#f3c677]',
            label: 'Reconectando',
            syncLabel: 'Reconectando...',
          }
        : {
            dot: 'bg-[#ef4444]',
            badge: 'bg-[#ef4444]/14 border-[#ef4444]/30 text-[#fca5a5]',
            label: 'Offline',
            syncLabel: 'Sem conexão',
          };

  const handleCopyCode = async () => {
    const ok = await onCopyCode();
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleCopyInvite = async () => {
    const ok = await onCopyInvite();
    if (ok) {
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    }
  };

  const handleConfirmPending = async () => {
    if (!pendingAction) return;
    const { userId, type } = pendingAction;
    const key = `${type}:${userId}`;
    setBusyActionKey(key);
    try {
      const ok =
        type === 'kick'
          ? await onKickParticipant(userId)
          : await onTransferLeadership(userId);
      if (ok) {
        setPendingAction(null);
      }
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleUnban = async (userId: string) => {
    const key = `unban:${userId}`;
    setBusyActionKey(key);
    try {
      await onUnbanParticipant(userId);
    } finally {
      setBusyActionKey(null);
    }
  };

  return (
    <>
      {/* Backdrop discreto no mobile/tablet */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="lg:hidden fixed inset-0 top-13 sm:top-14 z-30 bg-black/45 backdrop-blur-[1px]"
      />

      <aside
        id="room-panel"
        aria-label="Informações e participantes da sala"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="fixed top-15 sm:top-16 bottom-4 right-3 sm:right-4 z-40 w-[min(calc(100vw-1.5rem),384px)] flex flex-col rounded-2xl backdrop-blur-md bg-[#161920]/96 border border-white/[0.1] shadow-[0_24px_70px_-12px_rgba(0,0,0,0.85)] overflow-hidden safe-bottom"
      >
        {/* Cabeçalho */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2.5 shrink-0 bg-[#12151b]/55">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`h-9 w-9 rounded-xl border flex items-center justify-center shrink-0 ${
                isHost
                  ? 'bg-[#e2a856]/15 border-[#e2a856]/35 text-[#e2a856]'
                  : 'bg-white/[0.05] border-white/[0.1] text-[#c7cdd9]'
              }`}
            >
              {isHost ? (
                <Crown className="h-4 w-4" strokeWidth={2} />
              ) : (
                <Users className="h-4 w-4" strokeWidth={1.9} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-mono text-sm font-semibold tracking-wider text-[#f4f5f8] truncate">
                  {roomCode}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-medium leading-none shrink-0 ${statusPill.badge}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusPill.dot}`} />
                  {statusPill.label}
                </span>
              </div>
              <p className="text-[11px] text-[#8f96a6] truncate mt-0.5">
                {participants.length || 1}{' '}
                {(participants.length || 1) === 1 ? 'participante' : 'participantes'} •{' '}
                {isHost ? 'Você é Proprietário' : 'Você é Leitor'}
                {createdClock ? ` • Criada às ${createdClock}` : ''}
              </p>
            </div>
          </div>

          <button
            id="close-room-panel-btn"
            type="button"
            aria-label="Fechar painel da sala"
            onClick={onClose}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[#8f96a6] hover:text-[#f4f5f8] hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5 min-h-0">
          {/* Card: Código e Convite */}
          <section className="rounded-xl bg-[#0f1115]/75 border border-white/[0.07] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#6d7485]">
                  Código da sala
                </p>
                <p className="font-mono text-base font-semibold tracking-wider text-[#f4f5f8]">
                  {roomCode}
                </p>
              </div>
              {wakeLockActive && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#e2a856]/12 border border-[#e2a856]/25 text-[10px] font-medium text-[#f3c677] shrink-0">
                  <Sun className="h-3 w-3 text-[#e2a856]" />
                  Tela ativa
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                id="room-panel-copy-code-btn"
                type="button"
                onClick={() => void handleCopyCode()}
                className="h-9 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#e8eaef] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#4ade80] shrink-0" />
                    Copiado!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#c7cdd9] shrink-0" />
                    Copiar código
                  </>
                )}
              </button>

              <button
                id="room-panel-copy-invite-btn"
                type="button"
                onClick={() => void handleCopyInvite()}
                className="h-9 px-2.5 rounded-lg bg-[#e2a856]/18 hover:bg-[#e2a856]/28 border border-[#e2a856]/25 text-xs font-semibold text-[#f3c677] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedInvite ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#4ade80] shrink-0" />
                    Link copiado!
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
                    Convidar (link)
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Card: Leitura Atual */}
          <section className="rounded-xl bg-[#0f1115]/75 border border-white/[0.07] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#6d7485] inline-flex items-center gap-1.5">
                <BookOpen className="h-3 w-3 text-[#e2a856]" />
                Leitura atual
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-medium text-[#a0a7b5]">
                {readingMode === 'scroll' ? 'Modo Rolagem' : 'Modo Página'}
              </span>
            </div>

            {activeDocument ? (
              <>
                <p className="text-xs font-medium text-[#f4f5f8] leading-snug break-words line-clamp-2">
                  {activeDocument.name}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="px-1.5 py-0.5 rounded bg-[#e2a856]/14 text-[#f3c677] uppercase font-semibold">
                    {activeDocument.format}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#c7cdd9] inline-flex items-center gap-1 font-sans">
                    {sourceMeta.isDrive ? (
                      <FolderOpen className="h-2.5 w-2.5 text-[#e2a856]" />
                    ) : (
                      <HardDrive className="h-2.5 w-2.5 text-[#a0a7b5]" />
                    )}
                    {sourceMeta.label}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#c7cdd9]">
                    Pág. {currentPage}
                    {activeDocument.totalPages > 0 ? `/${activeDocument.totalPages}` : ''}
                  </span>
                  {playlistLength > 1 && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#c7cdd9]">
                      Ed. {activeEditionIndex + 1}/{playlistLength}
                    </span>
                  )}
                  {docSizeLabel && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[#8f96a6]">
                      {docSizeLabel}
                    </span>
                  )}
                </div>

                {(playlistLength > 0 || canCopyProgressLink || isHost) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {playlistLength > 0 && (
                      <button
                        type="button"
                        onClick={onOpenEditions}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-[#e8eaef] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ListOrdered className="h-3.5 w-3.5 text-[#e2a856]" />
                        Edições
                      </button>
                    )}
                    {canCopyProgressLink && (
                      <button
                        type="button"
                        onClick={onCopyProgressLink}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-[#e8eaef] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Bookmark className="h-3.5 w-3.5 text-[#e2a856]" />
                        Onde paramos
                      </button>
                    )}
                    {isHost && (
                      <button
                        type="button"
                        onClick={onOpenDocumentPicker}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-[#e8eaef] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <FileUp className="h-3.5 w-3.5 text-[#e2a856]" />
                        Trocar arquivo
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-[#8f96a6]">Nenhum arquivo aberto ainda.</p>
                {isHost && (
                  <button
                    type="button"
                    onClick={onOpenDocumentPicker}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] font-medium text-[#e8eaef] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <FileUp className="h-3.5 w-3.5 text-[#e2a856]" />
                    Abrir arquivo ou Drive
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Seção: Participantes */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8f96a6]">
                  Participantes
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06] font-mono text-[10px] text-[#c7cdd9]">
                  {participants.length}
                </span>
              </div>
              {isHost && participants.length > 1 && (
                <span className="text-[10px] text-[#6d7485]">Gerenciar</span>
              )}
            </div>

            <div className="space-y-2">
              {participants.map((p) => {
                const isSelf = p.id === localUserId;
                const isDownloading = p.documentStatus === 'downloading';
                const participantVote = readingMode === 'page' ? votes[p.id] ?? null : null;
                const joinedClock = formatClock(p.connectedAt);
                const isPendingTarget = pendingAction?.userId === p.id;
                const isBusy =
                  busyActionKey === `kick:${p.id}` || busyActionKey === `transfer:${p.id}`;

                return (
                  <div
                    key={p.id}
                    id={`participant-card-${p.id}`}
                    className={`rounded-xl border transition-colors p-2.5 ${
                      p.isHost
                        ? 'bg-[#e2a856]/[0.06] border-[#e2a856]/22'
                        : 'bg-[#0f1115]/75 border-white/[0.07]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        <div
                          className={`h-9 w-9 rounded-full border flex items-center justify-center font-mono text-xs font-semibold ${getAvatarTone(
                            p.id,
                            p.isHost,
                          )}`}
                        >
                          {getInitials(p.nickname)}
                        </div>
                        <span
                          title={isDownloading ? 'Baixando arquivo' : 'Pronto'}
                          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#161920] ${
                            isDownloading
                              ? 'bg-[#e2a856] animate-pulse'
                              : 'bg-[#4ade80]'
                          }`}
                        />
                      </div>

                      {/* Dados do participante */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-[#f4f5f8] truncate">
                            {p.nickname}
                          </span>
                          {isSelf && (
                            <span className="text-[10px] text-[#8f96a6] shrink-0">
                              (você)
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          {p.isHost ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#e2a856]/18 text-[#f3c677] font-medium">
                              <Crown className="h-2.5 w-2.5" />
                              Proprietário
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[#a0a7b5] font-medium">
                              Leitor
                            </span>
                          )}

                          {activeDocument && (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded-md font-medium ${
                                isDownloading
                                  ? 'bg-[#e2a856]/14 text-[#e2a856]'
                                  : 'bg-[#4ade80]/10 text-[#86efac]'
                              }`}
                            >
                              {isDownloading ? 'Baixando...' : 'Pronto'}
                            </span>
                          )}

                          {participantVote && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#e2a856]/16 text-[#f3c677] font-mono font-medium">
                              {participantVote === 'next' ? (
                                <>
                                  Votou
                                  <ArrowRight className="h-2.5 w-2.5" />
                                </>
                              ) : (
                                <>
                                  <ArrowLeft className="h-2.5 w-2.5" />
                                  Votou
                                </>
                              )}
                            </span>
                          )}

                          {joinedClock && (
                            <span className="font-mono text-[#6d7485] ml-0.5">
                              {joinedClock}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Ações de moderação (somente Proprietário sobre outros) */}
                      {isHost && !isSelf && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            id={`transfer-host-btn-${p.id}`}
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setPendingAction((prev) =>
                                prev?.userId === p.id && prev.type === 'transfer'
                                  ? null
                                  : { userId: p.id, type: 'transfer' },
                              )
                            }
                            title="Passar liderança"
                            aria-label={`Passar liderança para ${p.nickname}`}
                            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                              isPendingTarget && pendingAction?.type === 'transfer'
                                ? 'bg-[#e2a856]/25 border-[#e2a856]/45 text-[#f3c677]'
                                : 'bg-white/[0.04] border-white/[0.07] text-[#a0a7b5] hover:text-[#f3c677] hover:bg-[#e2a856]/14 hover:border-[#e2a856]/30'
                            }`}
                          >
                            <Crown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            id={`kick-participant-btn-${p.id}`}
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setPendingAction((prev) =>
                                prev?.userId === p.id && prev.type === 'kick'
                                  ? null
                                  : { userId: p.id, type: 'kick' },
                              )
                            }
                            title="Expulsar da sala"
                            aria-label={`Expulsar ${p.nickname} da sala`}
                            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                              isPendingTarget && pendingAction?.type === 'kick'
                                ? 'bg-[#ef4444]/25 border-[#ef4444]/45 text-[#fca5a5]'
                                : 'bg-white/[0.04] border-white/[0.07] text-[#a0a7b5] hover:text-[#fca5a5] hover:bg-[#ef4444]/14 hover:border-[#ef4444]/30'
                            }`}
                          >
                            <UserX className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Confirmação inline em 2 passos */}
                    {isPendingTarget && pendingAction && (
                      <div
                        className={`mt-2.5 pt-2.5 border-t space-y-2 ${
                          pendingAction.type === 'kick'
                            ? 'border-[#ef4444]/25'
                            : 'border-[#e2a856]/25'
                        }`}
                      >
                        <p
                          className={`text-[11px] leading-relaxed ${
                            pendingAction.type === 'kick'
                              ? 'text-[#fecaca]'
                              : 'text-[#fde68a]'
                          }`}
                        >
                          {pendingAction.type === 'kick'
                            ? `Expulsar ${p.nickname} da sala? A pessoa perderá acesso até ser desbloqueada.`
                            : `Tornar ${p.nickname} o novo Proprietário? Você passará a ser Leitor.`}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            id={
                              pendingAction.type === 'kick'
                                ? 'confirm-kick-btn'
                                : 'confirm-transfer-host-btn'
                            }
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleConfirmPending()}
                            className={`flex-1 h-8 px-3 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              pendingAction.type === 'kick'
                                ? 'bg-[#ef4444] hover:bg-[#f87171] text-white'
                                : 'bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115]'
                            }`}
                          >
                            {isBusy
                              ? 'Aguarde...'
                              : pendingAction.type === 'kick'
                                ? 'Expulsar'
                                : 'Confirmar'}
                          </button>
                          <button
                            id="cancel-room-action-btn"
                            type="button"
                            disabled={isBusy}
                            onClick={() => setPendingAction(null)}
                            className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-[#c7cdd9] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Seção: Removidos (somente Proprietário quando houver bloqueios) */}
          {isHost && kickedParticipants.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-0.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8f96a6]">
                  Removidos
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-[#ef4444]/14 font-mono text-[10px] text-[#fca5a5]">
                  {kickedParticipants.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {kickedParticipants.map((k) => {
                  const kickedClock = formatClock(k.kickedAt);
                  const unbanning = busyActionKey === `unban:${k.id}`;
                  return (
                    <div
                      key={k.id}
                      className="rounded-xl bg-[#201618]/75 border border-[#ef4444]/18 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#fecaca] truncate">
                          {k.nickname}
                        </p>
                        {kickedClock && (
                          <p className="text-[10px] font-mono text-[#a0a7b5]">
                            Removido às {kickedClock}
                          </p>
                        )}
                      </div>
                      <button
                        id={`unban-participant-btn-${k.id}`}
                        type="button"
                        disabled={unbanning}
                        onClick={() => void handleUnban(k.id)}
                        className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-[#4ade80]/15 hover:text-[#86efac] text-[10px] font-medium text-[#e8eaef] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <UserCheck className="h-3 w-3" />
                        Permitir retorno
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Seção: Conexão & Detalhes técnicos (recolhível) */}
          <section className="rounded-xl bg-[#0f1115]/60 border border-white/[0.07] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`h-2 w-2 rounded-full shrink-0 ${statusPill.dot}`} />
                <span className="text-xs text-[#d5dae5] truncate">
                  {statusPill.syncLabel}
                </span>
              </div>
              <button
                id="popover-reconnect-btn"
                type="button"
                onClick={onRetryConnection}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                  connectionStatus === 'connected'
                    ? 'bg-white/[0.05] hover:bg-white/[0.1] text-[#c7cdd9]'
                    : 'bg-[#e2a856]/20 hover:bg-[#e2a856]/30 text-[#f3c677]'
                }`}
              >
                <RefreshCw className="h-3 w-3" />
                Reconectar
              </button>
            </div>

            <button
              id="toggle-tech-details-btn"
              type="button"
              onClick={() => setShowTechDetails((prev) => !prev)}
              className="w-full pt-1.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#6d7485] hover:text-[#a0a7b5] transition-colors cursor-pointer"
            >
              <span>Detalhes técnicos</span>
              {showTechDetails ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {showTechDetails && (
              <div
                id="firebase-status-panel"
                className="pt-1.5 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 font-mono text-[10px]"
              >
                <span className="text-[#6d7485]">Status</span>
                <span
                  className={`text-right ${
                    connectionInfo.connected
                      ? 'text-[#4ade80]'
                      : connectionStatus === 'error'
                        ? 'text-[#fca5a5]'
                        : 'text-[#e2a856]'
                  }`}
                >
                  {connectionInfo.phaseLabel}
                </span>

                <span className="text-[#6d7485]">ID local</span>
                <span
                  className="text-[#c7cdd9] truncate text-right"
                  title={connectionInfo.localUserId}
                >
                  {connectionInfo.localUserId || '—'}
                </span>

                <span className="text-[#6d7485]">Último erro</span>
                <span
                  className={`text-right break-words ${
                    connectionInfo.lastError ? 'text-[#fca5a5]' : 'text-[#8f96a6]'
                  }`}
                >
                  {connectionInfo.lastError ?? 'Nenhum'}
                </span>
              </div>
            )}
          </section>
        </div>

        {/* Rodapé */}
        <div className="p-2.5 border-t border-white/[0.08] bg-[#12151b]/70 shrink-0">
          <button
            id="room-panel-leave-btn"
            type="button"
            onClick={onLeave}
            className="w-full h-9 rounded-xl bg-white/[0.04] hover:bg-[#ef4444]/15 hover:text-[#fca5a5] text-xs font-medium text-[#a0a7b5] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair da sala
          </button>
        </div>
      </aside>
    </>
  );
}
