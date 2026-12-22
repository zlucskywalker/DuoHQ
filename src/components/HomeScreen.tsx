import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Layers,
  Maximize2,
  Plus,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { TransportMode } from '@/types/room';
import { isValidRoomCode, normalizeRoomCode } from '@/utils/roomCode';

interface HomeScreenProps {
  nickname: string;
  onNicknameChange: (value: string) => void;
  initialRoomCode: string | null;
  initialLocalTabs: boolean;
  errorMessage: string | null;
  onCreateRoom: (mode: TransportMode) => void;
  onJoinRoom: (code: string, mode: TransportMode) => void;
  onDismissInvite?: () => void;
}

export function HomeScreen({
  nickname,
  onNicknameChange,
  initialRoomCode,
  initialLocalTabs,
  errorMessage,
  onCreateRoom,
  onJoinRoom,
  onDismissInvite,
}: HomeScreenProps) {
  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode ?? '');
  const [localTabsMode, setLocalTabsMode] = useState(initialLocalTabs);
  const [showTestOptions, setShowTestOptions] = useState(initialLocalTabs);

  const selectedMode: TransportMode = localTabsMode ? 'local-tabs' : 'webrtc';
  const normalizedCode = normalizeRoomCode(roomCodeInput);
  const canJoin = isValidRoomCode(normalizedCode);

  const handleJoinSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canJoin) return;
    onJoinRoom(normalizedCode, selectedMode);
  };

  const handleInviteSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!initialRoomCode || !nickname.trim()) return;
    onJoinRoom(initialRoomCode, selectedMode);
  };

  // Tela dedicada e direta para links de convite (?sala=CODIGO): pede apenas o nome
  if (initialRoomCode) {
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

            {errorMessage && (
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
              disabled={!nickname.trim()}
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
          <span className="font-mono text-xs tracking-[0.14em] uppercase text-[#8f96a6]">
            P2P • WebRTC
          </span>
        </div>
        <button
          id="toggle-test-options-btn"
          type="button"
          onClick={() => setShowTestOptions((prev) => !prev)}
          className="text-xs text-[#8f96a6] hover:text-[#e8eaef] transition-colors cursor-pointer px-2.5 py-1.5 rounded-md hover:bg-white/[0.04]"
        >
          {showTestOptions ? 'Ocultar teste' : 'Opções de teste'}
        </button>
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
                Leia HQs e livros em PDF, CBZ ou EPUB ao lado de amigos em tempo
                real. A página só vira quando todos concordam — sem servidor,
                direto entre dispositivos.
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
                    Envio direto em blocos de 64 KB
                  </h2>
                  <p className="text-xs leading-relaxed text-[#8f96a6]">
                    O arquivo fica apenas nos aparelhos da sala, transferido via
                    WebRTC com progresso em tempo real.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Coluna de ação */}
          <section className="md:col-span-6 w-full">
            <div className="bg-[#161920] border border-white/[0.08] rounded-2xl p-6 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.75)] space-y-6">
              {errorMessage && (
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
                  className="w-full h-11 px-3.5 rounded-xl bg-[#0f1115] border border-white/[0.1] text-sm text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
                />
              </div>

              <button
                id="create-room-btn"
                type="button"
                onClick={() => onCreateRoom(selectedMode)}
                className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] active:scale-[0.99] text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(226,168,86,0.45)]"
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
                  Código da sala
                </label>
                <div className="flex gap-2.5">
                  <input
                    id="room-code-input"
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) =>
                      setRoomCodeInput(normalizeRoomCode(e.target.value))
                    }
                    placeholder="LEITURA-4821"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#0f1115] border border-white/[0.1] text-sm font-mono tracking-wider text-[#f4f5f8] placeholder:text-[#5c6373] placeholder:tracking-normal focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 transition-all"
                  />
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

              {showTestOptions && (
                <div className="pt-3 border-t border-white/[0.07]">
                  <label
                    htmlFor="local-tabs-checkbox"
                    className="flex items-start gap-3 cursor-pointer select-none"
                  >
                    <input
                      id="local-tabs-checkbox"
                      type="checkbox"
                      checked={localTabsMode}
                      onChange={(e) => setLocalTabsMode(e.target.checked)}
                      className="mt-1 h-4 w-4 accent-[#e2a856] cursor-pointer"
                    />
                    <span className="text-xs leading-relaxed text-[#a0a7b5]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#e8eaef]">
                        <Radio className="h-3.5 w-3.5 text-[#e2a856]" />
                        Abas locais neste navegador (BroadcastChannel)
                      </span>
                      <br />
                      Ideal para testar duas abas offline sem depender de
                      sinalização PeerJS. Para dispositivos diferentes, deixe
                      desmarcado.
                    </span>
                  </label>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      <footer className="w-full max-w-4xl mx-auto px-6 pb-6 pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6d7485]">
        <span>Suporte a PDF, CBZ e EPUB • PWA & Android</span>
        <span>Atalhos no desktop: ← → votar • Esc cancelar voto • Roda / + − zoom</span>
      </footer>
    </div>
  );
}
