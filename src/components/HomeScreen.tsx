import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Layers,
  Maximize2,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import { buildInviteUrl } from '@/utils/inviteLink';
import type { DriveBookmarkTarget } from '@/utils/inviteLink';
import type { SavedHostedRoom } from '@/utils/hostedRooms';
import {
  buildDuoRoomCode,
  extractRoomDigits,
  isValidRoomCode,
  ROOM_PREFIX,
} from '@/utils/roomCode';

interface HomeScreenProps {
  nickname: string;
  onNicknameChange: (value: string) => void;
  initialRoomCode: string | null;
  savedUrlBookmark: DriveBookmarkTarget | null;
  isGoogleDriveConfigured: boolean;
  firebaseConfigured: boolean;
  firebaseMissingVars: string[];
  firebaseConfigError: string | null;
  errorMessage: string | null;
  savedHostedRooms: SavedHostedRoom[];
  onCreateRoom: () => void;
  onResumeFromUrl: (target: DriveBookmarkTarget) => void;
  onReopenHostRoom: (code: string) => void;
  onJoinRoom: (code: string) => void;
  onForgetHostedRoom: (code: string) => void;
  onDismissInvite?: () => void;
  onDismissUrlBookmark?: () => void;
}

async function copyInvite(room: SavedHostedRoom): Promise<boolean> {
  const url = buildInviteUrl(room.roomCode, {
    driveFolderId: room.driveFolderId,
    driveFileId: !room.driveFolderId ? room.driveDocument?.fileId : null,
    edition: (room.activeEditionIndex ?? 0) + 1,
    page: room.lastPage,
  });
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = url;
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

function FirebaseMissingBanner({
  missingVars,
  errorMessage,
}: {
  missingVars: string[];
  errorMessage: string | null;
}) {
  return (
    <div
      id="firebase-config-warning"
      role="alert"
      className="flex items-start gap-2.5 text-xs text-[#f3c677] bg-[#e2a856]/10 border border-[#e2a856]/25 rounded-xl px-3.5 py-3 leading-relaxed"
    >
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#e2a856]" />
      <div className="space-y-1 min-w-0">
        <p className="font-medium text-[#f4d191]">
          Firebase Realtime Database não configurado
        </p>
        <p className="text-[#e7cfa0]">
          {missingVars.length > 0 ? (
            <>
              Defina as variáveis{' '}
              <code className="font-mono text-[11px] break-all">
                {missingVars.join(', ')}
              </code>{' '}
              no ambiente (ou nas Variables do GitHub Actions) para criar e entrar em salas em tempo real.
            </>
          ) : (
            errorMessage ||
            'Verifique VITE_FIREBASE_DATABASE_URL e as demais chaves do Firebase.'
          )}
        </p>
      </div>
    </div>
  );
}

export function HomeScreen({
  nickname,
  onNicknameChange,
  initialRoomCode,
  savedUrlBookmark,
  isGoogleDriveConfigured,
  firebaseConfigured,
  firebaseMissingVars,
  firebaseConfigError,
  errorMessage,
  savedHostedRooms,
  onCreateRoom,
  onResumeFromUrl,
  onReopenHostRoom,
  onJoinRoom,
  onForgetHostedRoom,
  onDismissInvite,
  onDismissUrlBookmark,
}: HomeScreenProps) {
  const [roomDigitsInput, setRoomDigitsInput] = useState(() =>
    extractRoomDigits(initialRoomCode ?? ''),
  );
  const [copiedSavedCode, setCopiedSavedCode] = useState<string | null>(null);

  const fullRoomCode = buildDuoRoomCode(roomDigitsInput);
  const canJoin =
    firebaseConfigured &&
    roomDigitsInput.length >= 4 &&
    isValidRoomCode(fullRoomCode);
  const latestSaved = savedHostedRooms[0] ?? null;

  const handleJoinSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canJoin) return;
    onJoinRoom(fullRoomCode);
  };

  const handleInviteSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!firebaseConfigured || !initialRoomCode || !nickname.trim()) return;
    onJoinRoom(initialRoomCode);
  };

  const handleReopenSavedInvite = (event: FormEvent) => {
    event.preventDefault();
    if (!firebaseConfigured || !initialRoomCode) return;
    onReopenHostRoom(initialRoomCode);
  };

  const handleResumeBookmarkSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!firebaseConfigured || !savedUrlBookmark || !isGoogleDriveConfigured) return;
    onResumeFromUrl(savedUrlBookmark);
  };

  const handleCopySavedLink = async (room: SavedHostedRoom) => {
    const ok = await copyInvite(room);
    if (ok) {
      setCopiedSavedCode(room.roomCode);
      window.setTimeout(() => {
        setCopiedSavedCode((prev) => (prev === room.roomCode ? null : prev));
      }, 1800);
    }
  };

  // Tela dedicada para links de convite (?sala=CODIGO) ou retorno do Host à própria sala salva
  if (initialRoomCode) {
    const savedRoom =
      savedHostedRooms.find((room) => room.roomCode === initialRoomCode) ?? null;

    return (
      <div className="min-h-dvh w-full bg-[#0f1115] reader-paper-grain text-[#e8eaef] flex flex-col safe-top safe-bottom safe-x">
        <header className="w-full max-w-4xl mx-auto px-6 pt-8 pb-4 flex items-center justify-center">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-[#161920] border border-white/[0.08] flex items-center justify-center text-[#e2a856]">
              <BookOpen className="h-4.5 w-4.5" strokeWidth={1.8} />
            </div>
            <span
              className="text-lg font-medium tracking-[-0.015em] text-[#f4f5f8]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Sala de Leitura
            </span>
          </div>
        </header>

        <main className="flex-1 w-full max-w-md mx-auto px-6 py-8 flex flex-col justify-center">
          {savedRoom ? (
            <form
              onSubmit={handleReopenSavedInvite}
              className="bg-[#161920] border border-white/[0.08] rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.75)] space-y-6"
            >
              <div className="text-center space-y-1.5">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#e2a856]">
                  Sua sala salva
                </p>
                <p className="font-mono text-2xl sm:text-3xl font-semibold tracking-wider text-[#f4f5f8]">
                  {savedRoom.roomCode}
                </p>
                {savedRoom.driveFolderId ? (
                  <p className="text-xs text-[#8f96a6] truncate px-2">
                    {savedRoom.driveFolderName || 'Pasta do Drive'} • Ed.{' '}
                    {(savedRoom.activeEditionIndex ?? 0) + 1} • Pág. {savedRoom.lastPage}
                  </p>
                ) : (
                  savedRoom.driveDocument && (
                    <p className="text-xs text-[#8f96a6] truncate px-2">
                      {savedRoom.driveDocument.fileName} • Pág. {savedRoom.lastPage}
                    </p>
                  )
                )}
              </div>

              {!firebaseConfigured && (
                <FirebaseMissingBanner
                  missingVars={firebaseMissingVars}
                  errorMessage={firebaseConfigError}
                />
              )}

              {errorMessage && firebaseConfigured && (
                <div className="text-xs text-[#fca5a5] bg-[#ef4444]/10 rounded-lg px-3.5 py-2.5 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              <div className="space-y-2">
                <label
                  htmlFor="nickname-input"
                  className="block text-xs font-medium tracking-wide text-[#a0a7b5]"
                >
                  Seu nome
                </label>
                <input
                  id="nickname-input"
                  type="text"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => onNicknameChange(e.target.value)}
                  placeholder="Digite seu nome ou apelido..."
                  autoComplete="nickname"
                  className="w-full h-12 px-4 rounded-xl bg-[#0f1115] border border-white/[0.12] text-sm sm:text-base text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
                />
              </div>

              <button
                id="reopen-host-room-btn"
                type="submit"
                disabled={!firebaseConfigured}
                className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(226,168,86,0.45)]"
              >
                Voltar para a Sala
                <ArrowRight className="h-4.5 w-4.5" strokeWidth={2.2} />
              </button>

              <div className="flex flex-col items-center gap-2 pt-1">
                <button
                  id="join-as-guest-btn"
                  type="button"
                  disabled={!firebaseConfigured}
                  onClick={() => onJoinRoom(savedRoom.roomCode)}
                  className="text-xs text-[#a0a7b5] hover:text-[#e2a856] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Entrar como convidado
                </button>
                {onDismissInvite && (
                  <button
                    id="dismiss-invite-btn"
                    type="button"
                    onClick={onDismissInvite}
                    className="text-xs text-[#8f96a6] hover:text-[#e8eaef] transition-colors cursor-pointer"
                  >
                    Voltar para a tela inicial
                  </button>
                )}
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleInviteSubmit}
              className="bg-[#161920] border border-white/[0.08] rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.75)] space-y-6"
            >
              <div className="text-center space-y-1.5">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#8f96a6]">
                  Convite para a sala
                </p>
                <p className="font-mono text-2xl sm:text-3xl font-semibold tracking-wider text-[#f4f5f8]">
                  {initialRoomCode}
                </p>
              </div>

              {!firebaseConfigured && (
                <FirebaseMissingBanner
                  missingVars={firebaseMissingVars}
                  errorMessage={firebaseConfigError}
                />
              )}

              {errorMessage && firebaseConfigured && (
                <div className="text-xs text-[#fca5a5] bg-[#ef4444]/10 rounded-lg px-3.5 py-2.5 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              <div className="space-y-2">
                <label
                  htmlFor="nickname-input"
                  className="block text-xs font-medium tracking-wide text-[#a0a7b5]"
                >
                  Seu nome
                </label>
                <input
                  id="nickname-input"
                  type="text"
                  maxLength={24}
                  required
                  autoFocus
                  value={nickname}
                  onChange={(e) => onNicknameChange(e.target.value)}
                  placeholder="Digite seu nome ou apelido..."
                  autoComplete="nickname"
                  className="w-full h-12 px-4 rounded-xl bg-[#0f1115] border border-white/[0.12] text-sm sm:text-base text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
                />
              </div>

              <button
                id="join-room-btn"
                type="submit"
                disabled={!firebaseConfigured || !nickname.trim()}
                className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(226,168,86,0.45)]"
              >
                Entrar na Sala
                <ArrowRight className="h-4.5 w-4.5" strokeWidth={2.2} />
              </button>

              {onDismissInvite && (
                <div className="text-center pt-1">
                  <button
                    id="dismiss-invite-btn"
                    type="button"
                    onClick={onDismissInvite}
                    className="text-xs text-[#8f96a6] hover:text-[#e8eaef] transition-colors cursor-pointer"
                  >
                    Voltar para a tela inicial
                  </button>
                </div>
              )}
            </form>
          )}
        </main>
      </div>
    );
  }

  // Tela dedicada para links salvos (?pasta=...&edicao=...&pagina=... ou ?arquivo=...&pagina=...) sem ?sala=
  if (savedUrlBookmark) {
    return (
      <div className="min-h-dvh w-full bg-[#0f1115] reader-paper-grain text-[#e8eaef] flex flex-col safe-top safe-bottom safe-x">
        <header className="w-full max-w-4xl mx-auto px-6 pt-8 pb-4 flex items-center justify-center">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-[#161920] border border-white/[0.08] flex items-center justify-center text-[#e2a856]">
              <BookOpen className="h-4.5 w-4.5" strokeWidth={1.8} />
            </div>
            <span
              className="text-lg font-medium tracking-[-0.015em] text-[#f4f5f8]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              DuoHQ
            </span>
          </div>
        </header>

        <main className="flex-1 w-full max-w-md mx-auto px-6 py-8 flex flex-col justify-center">
          <form
            id="url-bookmark-card"
            onSubmit={handleResumeBookmarkSubmit}
            className="bg-[#161920] border border-[#e2a856]/30 rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.75)] space-y-6"
          >
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#e2a856]/12 text-[#e2a856] font-mono text-[10px] uppercase tracking-[0.16em]">
                <Bookmark className="h-3 w-3" />
                {savedUrlBookmark.kind === 'folder'
                  ? 'Pasta do Google Drive'
                  : 'Arquivo do Google Drive'}
              </div>
              <h1
                className="text-2xl font-medium text-[#f4f5f8]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Leitura pronta para continuar
              </h1>
              <p className="text-sm text-[#c7cdd9]">
                {savedUrlBookmark.kind === 'folder'
                  ? `Retomar na Edição ${savedUrlBookmark.edition} • Página ${savedUrlBookmark.page}`
                  : `Retomar na Página ${savedUrlBookmark.page}`}
              </p>
            </div>

            {!firebaseConfigured && (
              <FirebaseMissingBanner
                missingVars={firebaseMissingVars}
                errorMessage={firebaseConfigError}
              />
            )}

            {!isGoogleDriveConfigured && (
              <div className="flex items-start gap-2.5 text-xs text-[#f3c677] bg-[#e2a856]/10 border border-[#e2a856]/20 rounded-xl px-3.5 py-3 leading-relaxed">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#e2a856]" />
                <span>
                  A chave <code className="font-mono text-[11px]">VITE_GOOGLE_DRIVE_API_KEY</code> não está configurada neste ambiente para carregar links do Google Drive.
                </span>
              </div>
            )}

            {errorMessage && firebaseConfigured && (
              <div className="text-xs text-[#fca5a5] bg-[#ef4444]/10 rounded-lg px-3.5 py-2.5 leading-relaxed">
                {errorMessage}
              </div>
            )}

            <div className="space-y-2">
              <label
                htmlFor="nickname-input"
                className="block text-xs font-medium tracking-wide text-[#a0a7b5]"
              >
                Seu apelido
              </label>
              <input
                id="nickname-input"
                type="text"
                maxLength={24}
                value={nickname}
                onChange={(e) => onNicknameChange(e.target.value)}
                placeholder="Ex: Ana, Lucas, Mara..."
                autoComplete="nickname"
                className="w-full h-12 px-4 rounded-xl bg-[#0f1115] border border-white/[0.12] text-sm sm:text-base text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
              />
            </div>

            <button
              id="resume-url-progress-btn"
              type="submit"
              disabled={!firebaseConfigured || !isGoogleDriveConfigured}
              className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(226,168,86,0.45)]"
            >
              Criar sala e continuar daqui
              <ArrowRight className="h-4.5 w-4.5" strokeWidth={2.2} />
            </button>

            {onDismissUrlBookmark && (
              <div className="text-center pt-1">
                <button
                  id="dismiss-bookmark-btn"
                  type="button"
                  onClick={onDismissUrlBookmark}
                  className="text-xs text-[#8f96a6] hover:text-[#e8eaef] transition-colors cursor-pointer"
                >
                  Voltar para a tela inicial
                </button>
              </div>
            )}
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-[#0f1115] reader-paper-grain text-[#e8eaef] flex flex-col safe-top safe-bottom safe-x">
      <header className="w-full max-w-4xl mx-auto px-6 pt-8 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-[#161920] border border-white/[0.08] flex items-center justify-center text-[#e2a856]">
            <BookOpen className="h-4.5 w-4.5" strokeWidth={1.8} />
          </div>
          <span
            className="text-base font-medium tracking-[-0.015em] text-[#f4f5f8]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            DuoHQ
          </span>
        </div>
        <span className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#6d7485]">
          Tempo Real
        </span>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-6 py-8 md:py-14 flex flex-col justify-center">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 md:gap-12 items-start">
          {/* Coluna editorial */}
          <section className="md:col-span-6 space-y-6">
            <div className="space-y-4">
              <h1
                className="text-4xl sm:text-5xl font-medium tracking-[-0.025em] leading-[1.08] text-[#f4f5f8]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Sala de Leitura
              </h1>
              <p className="text-base sm:text-[17px] leading-relaxed text-[#a0a7b5] max-w-md">
                Leia HQs e livros em PDF, CBZ, CBR ou EPUB ao lado de amigos em
                tempo real. A página só vira quando todos concordam — sincronizado
                instantaneamente em qualquer Wi-Fi ou 4G/5G.
              </p>
            </div>

            <div className="pt-2 space-y-4 border-t border-white/[0.07] max-w-md">
              <div className="flex items-start gap-3.5">
                <Layers className="h-4.5 w-4.5 text-[#e2a856] shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <h2 className="text-sm font-medium text-[#e8eaef]">
                    Votação unânime nas bordas (15%)
                  </h2>
                  <p className="text-xs leading-relaxed text-[#8f96a6]">
                    Toque à direita para avançar, à esquerda para voltar. Tocar
                    novamente cancela o seu voto.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <Maximize2 className="h-4.5 w-4.5 text-[#e2a856] shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <h2 className="text-sm font-medium text-[#e8eaef]">
                    Zoom e arraste 100% locais
                  </h2>
                  <p className="text-xs leading-relaxed text-[#8f96a6]">
                    Aproxime quadros e detalhes sem interferir na tela dos outros
                    nem disparar votos acidentais.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <ShieldCheck className="h-4.5 w-4.5 text-[#e2a856] shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <h2 className="text-sm font-medium text-[#e8eaef]">
                    Pastas do Drive e playlists locais
                  </h2>
                  <p className="text-xs leading-relaxed text-[#8f96a6]">
                    Abra arquivos do dispositivo ou uma pasta inteira do Google Drive — o Proprietário envia automaticamente para todos na sala.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Coluna de ação */}
          <section className="md:col-span-6 w-full">
            <div className="bg-[#161920] border border-white/[0.08] rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.75)] space-y-6">
              {!firebaseConfigured && (
                <FirebaseMissingBanner
                  missingVars={firebaseMissingVars}
                  errorMessage={firebaseConfigError}
                />
              )}

              {errorMessage && firebaseConfigured && (
                <div className="text-xs text-[#fca5a5] bg-[#ef4444]/10 rounded-lg px-3.5 py-2.5 leading-relaxed">
                  {errorMessage}
                </div>
              )}

              {latestSaved && (
                <div
                  id="saved-hosted-room-card"
                  className="rounded-xl bg-[#0f1115]/80 border border-[#e2a856]/25 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#e2a856]">
                        Sua sala salva
                      </p>
                      <p className="font-mono text-base font-semibold tracking-wider text-[#f4f5f8]">
                        {latestSaved.roomCode}
                      </p>
                      {latestSaved.driveFolderId ? (
                        <p className="text-[11px] text-[#8f96a6] truncate">
                          {latestSaved.driveFolderName || 'Pasta do Drive'} • Ed.{' '}
                          {(latestSaved.activeEditionIndex ?? 0) + 1} • Pág.{' '}
                          {latestSaved.lastPage}
                        </p>
                      ) : (
                        latestSaved.driveDocument && (
                          <p className="text-[11px] text-[#8f96a6] truncate">
                            {latestSaved.driveDocument.fileName} • Pág.{' '}
                            {latestSaved.lastPage}
                          </p>
                        )
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="Remover sala salva"
                      title="Remover sala salva"
                      onClick={() => onForgetHostedRoom(latestSaved.roomCode)}
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-[#6d7485] hover:text-[#e8eaef] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      id="resume-hosted-room-btn"
                      type="button"
                      disabled={!firebaseConfigured}
                      onClick={() => onReopenHostRoom(latestSaved.roomCode)}
                      className="flex-1 h-9 rounded-lg bg-[#e2a856]/18 hover:bg-[#e2a856]/28 disabled:opacity-40 disabled:cursor-not-allowed text-[#f3c677] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      Voltar
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Copiar link da sala salva"
                      title="Convidar para sala"
                      onClick={() => void handleCopySavedLink(latestSaved)}
                      className="h-9 w-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[#c7cdd9] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      {copiedSavedCode === latestSaved.roomCode ? (
                        <Check className="h-3.5 w-3.5 text-[#4ade80]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#e2a856]" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label
                  htmlFor="nickname-input"
                  className="block text-xs font-medium tracking-wide text-[#a0a7b5]"
                >
                  Seu apelido
                </label>
                <input
                  id="nickname-input"
                  type="text"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => onNicknameChange(e.target.value)}
                  placeholder="Ex: Ana, Lucas, Mara..."
                  autoComplete="nickname"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#0f1115] border border-white/[0.1] text-sm text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
                />
              </div>

              <button
                id="create-room-btn"
                type="button"
                disabled={!firebaseConfigured}
                onClick={onCreateRoom}
                className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(226,168,86,0.45)]"
              >
                <Plus className="h-4.5 w-4.5" strokeWidth={2.4} />
                Criar Sala de Leitura
              </button>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-white/[0.07]" />
                <span className="text-[11px] uppercase tracking-[0.14em] text-[#6d7485]">
                  ou entrar com código
                </span>
                <div className="h-px flex-1 bg-white/[0.07]" />
              </div>

              <form onSubmit={handleJoinSubmit} className="space-y-3">
                <label htmlFor="room-code-input" className="sr-only">
                  Número da sala
                </label>
                <div className="flex gap-2.5">
                  <div className="flex-1 min-w-0 h-11 rounded-xl bg-[#0f1115] border border-white/[0.1] focus-within:border-[#e2a856]/70 focus-within:ring-2 focus-within:ring-[#e2a856]/15 transition-all flex items-center overflow-hidden">
                    <span
                      id="room-code-prefix"
                      aria-hidden="true"
                      className="pl-3.5 pr-1 text-sm font-mono font-semibold tracking-wider text-[#e2a856] select-none shrink-0"
                    >
                      {ROOM_PREFIX}-
                    </span>
                    <input
                      id="room-code-input"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={roomDigitsInput}
                      onChange={(e) =>
                        setRoomDigitsInput(extractRoomDigits(e.target.value))
                      }
                      placeholder="4821"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-label="Número da sala (após DUO-)"
                      className="flex-1 min-w-0 h-full pr-3.5 bg-transparent text-sm font-mono tracking-wider text-[#f4f5f8] placeholder:text-[#5c6373] placeholder:tracking-normal focus:outline-none"
                    />
                  </div>
                  <button
                    id="join-room-btn"
                    type="submit"
                    disabled={!canJoin}
                    className="h-11 px-5 rounded-xl bg-[#232834] hover:bg-[#2d3342] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium text-[#f4f5f8] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    Entrar
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          </section>
        </div>
      </main>

      <footer className="w-full max-w-4xl mx-auto px-6 pb-6 pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6d7485]">
        <span>Suporte a PDF, CBZ, CBR e EPUB • PWA & Android</span>
        <span>Atalhos no desktop: ← → votar • Esc cancelar voto • Roda / + − zoom</span>
      </footer>
    </div>
  );
}
