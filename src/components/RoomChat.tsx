import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { ChatMessage } from '@/types/room';

interface RoomChatProps {
  open: boolean;
  messages: ChatMessage[];
  localPeerId: string;
  disabled?: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}

function formatMessageTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function RoomChat({
  open,
  messages,
  localPeerId,
  disabled = false,
  onSend,
  onClose,
}: RoomChatProps) {
  const [draft, setDraft] = useState('');
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [open, messages.length]);

  if (!open) return null;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || disabled) return;
    onSend(cleaned);
    setDraft('');
  };

  return (
    <aside
      id="room-chat-panel"
      aria-label="Chat da sala"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed top-16 bottom-4 right-3 sm:right-4 z-40 w-[min(calc(100vw-1.5rem),340px)] flex flex-col rounded-2xl backdrop-blur-md bg-[#161920]/96 border border-white/[0.1] shadow-2xl overflow-hidden safe-bottom"
    >
      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="h-4 w-4 text-[#e2a856] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-[#f4f5f8] leading-tight truncate">
              Chat da sala
            </h2>
            <p className="text-[11px] text-[#8f96a6] leading-tight">
              Mensagens em tempo real
            </p>
          </div>
        </div>
        <button
          id="close-chat-btn"
          type="button"
          aria-label="Fechar chat"
          onClick={onClose}
          className="h-8 w-8 rounded-lg flex items-center justify-center text-[#8f96a6] hover:text-[#f4f5f8] hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 min-h-0">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-2">
            <MessageSquare className="h-6 w-6 text-[#5c6373]" strokeWidth={1.6} />
            <p className="text-xs text-[#8f96a6] leading-relaxed">
              Nenhuma mensagem ainda. Converse enquanto leem juntos.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isOwn = msg.senderId === localPeerId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-baseline gap-1.5 px-1 mb-0.5 text-[10px]">
                  <span className="font-medium text-[#a0a7b5]">
                    {isOwn ? 'Você' : msg.senderNickname}
                  </span>
                  <span className="font-mono text-[#6d7485]">
                    {formatMessageTime(msg.timestamp)}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap ${
                    isOwn
                      ? 'bg-[#e2a856]/18 border border-[#e2a856]/30 text-[#f4f5f8] rounded-br-sm'
                      : 'bg-white/[0.05] border border-white/[0.07] text-[#e8eaef] rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      <form
        id="chat-form"
        onSubmit={handleSubmit}
        className="p-2.5 border-t border-white/[0.08] flex items-center gap-2 shrink-0 bg-[#12151b]/70"
      >
        <label htmlFor="chat-input" className="sr-only">
          Mensagem do chat
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={500}
          disabled={disabled}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={disabled ? 'Conectando ao Proprietário...' : 'Escrever mensagem...'}
          autoComplete="off"
          className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#0f1115] border border-white/[0.1] text-xs text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 disabled:opacity-50 transition-all"
        />
        <button
          id="chat-send-btn"
          type="submit"
          disabled={disabled || !draft.trim()}
          aria-label="Enviar mensagem"
          className="h-10 w-10 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] disabled:opacity-35 disabled:cursor-not-allowed text-[#0f1115] flex items-center justify-center transition-colors cursor-pointer shrink-0"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </aside>
  );
}
