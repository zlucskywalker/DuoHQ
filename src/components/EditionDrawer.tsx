import { useMemo, useState } from 'react';
import { Bookmark, FolderOpen, ListOrdered, Search, X } from 'lucide-react';
import type { PlaylistItem, RoomRole, RoomSourceType } from '@/types/room';
import { formatFileSize } from '@/utils/playlistUtils';

interface EditionDrawerProps {
  open: boolean;
  role: RoomRole;
  sourceType?: RoomSourceType;
  folderName?: string;
  playlist: PlaylistItem[];
  activeEditionIndex: number;
  currentPage: number;
  isLoading: boolean;
  canCopyProgressLink: boolean;
  onSelectEdition: (index: number) => void;
  onCopyProgressLink: () => void;
  onClose: () => void;
}

export function EditionDrawer({
  open,
  role,
  sourceType,
  folderName,
  playlist,
  activeEditionIndex,
  currentPage,
  isLoading,
  canCopyProgressLink,
  onSelectEdition,
  onCopyProgressLink,
  onClose,
}: EditionDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return playlist
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => !q || item.name.toLowerCase().includes(q));
  }, [playlist, searchQuery]);

  if (!open) return null;

  const isHost = role === 'host';
  const showSearch = playlist.length > 10;
  const headerTitle =
    folderName?.trim() ||
    (sourceType === 'drive-folder'
      ? 'Pasta do Google Drive'
      : sourceType === 'drive-file'
        ? 'Arquivo do Google Drive'
        : 'Edições da sala');

  return (
    <aside
      id="edition-drawer-panel"
      aria-label="Lista de edições"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed top-16 bottom-4 left-3 sm:left-4 z-40 w-[min(calc(100vw-1.5rem),360px)] flex flex-col rounded-2xl backdrop-blur-md bg-[#161920]/96 border border-white/[0.1] shadow-2xl overflow-hidden safe-bottom"
    >
      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {sourceType === 'drive-folder' ? (
            <FolderOpen className="h-4 w-4 text-[#e2a856] shrink-0" />
          ) : (
            <ListOrdered className="h-4 w-4 text-[#e2a856] shrink-0" />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-[#f4f5f8] leading-tight truncate">
              {headerTitle}
            </h2>
            <p className="text-[11px] font-mono text-[#8f96a6] leading-tight">
              Ed. {activeEditionIndex + 1} de {playlist.length} • Pág. {currentPage}
            </p>
          </div>
        </div>
        <button
          id="close-editions-btn"
          type="button"
          aria-label="Fechar lista de edições"
          onClick={onClose}
          className="h-8 w-8 rounded-lg flex items-center justify-center text-[#8f96a6] hover:text-[#f4f5f8] hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {showSearch && (
        <div className="px-3 pt-2.5 pb-1 shrink-0">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-[#6d7485] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="edition-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar edições..."
              className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[#0f1115] border border-white/[0.09] text-xs text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70"
            />
          </div>
        </div>
      )}

      {!isHost && (
        <p className="px-4 pt-2.5 text-[11px] text-[#8f96a6] shrink-0">
          Somente o Proprietário pode trocar a edição ativa da sala.
        </p>
      )}

      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1.5 min-h-0">
        {filteredItems.length === 0 ? (
          <p className="text-xs text-[#8f96a6] text-center py-8 px-4">
            Nenhuma edição corresponde à busca.
          </p>
        ) : (
          filteredItems.map(({ item, originalIndex }) => {
            const isActive = originalIndex === activeEditionIndex;
            const sizeLabel = formatFileSize(item.size);
            const commonClasses = `w-full text-left px-3 py-2.5 rounded-xl border transition-colors flex items-center gap-2.5 ${
              isActive
                ? 'bg-[#e2a856]/14 border-[#e2a856]/40 text-[#f4f5f8]'
                : isHost
                  ? 'bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.06] hover:border-white/[0.14] text-[#d5dae5] cursor-pointer'
                  : 'bg-white/[0.02] border-white/[0.05] text-[#c7cdd9]'
            }`;

            const content = (
              <>
                <span
                  className={`font-mono text-[11px] w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-[#e2a856] text-[#0f1115] font-semibold'
                      : 'bg-white/[0.06] text-[#a0a7b5]'
                  }`}
                >
                  {originalIndex + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium truncate">{item.name}</p>
                  {sizeLabel && (
                    <p className="text-[10px] font-mono text-[#6d7485]">
                      {sizeLabel}
                    </p>
                  )}
                </div>
                {isActive && (
                  <span className="px-1.5 py-0.5 rounded bg-[#e2a856]/20 text-[#e2a856] text-[10px] font-mono font-medium shrink-0">
                    Lendo
                  </span>
                )}
              </>
            );

            if (isHost) {
              return (
                <button
                  key={`${item.id ?? item.name}-${originalIndex}`}
                  id={`edition-item-${originalIndex + 1}`}
                  type="button"
                  disabled={isLoading && !isActive}
                  onClick={() => {
                    if (!isActive) {
                      onSelectEdition(originalIndex);
                    }
                  }}
                  className={`${commonClasses} disabled:opacity-50`}
                >
                  {content}
                </button>
              );
            }

            return (
              <div
                key={`${item.id ?? item.name}-${originalIndex}`}
                className={commonClasses}
              >
                {content}
              </div>
            );
          })
        )}
      </div>

      {canCopyProgressLink && (
        <div className="p-2.5 border-t border-white/[0.08] bg-[#12151b]/70 shrink-0">
          <button
            id="drawer-copy-progress-btn"
            type="button"
            onClick={onCopyProgressLink}
            className="w-full h-10 rounded-xl bg-[#e2a856]/18 hover:bg-[#e2a856]/28 text-[#f3c677] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Bookmark className="h-3.5 w-3.5" />
            Copiar link de onde paramos
          </button>
        </div>
      )}
    </aside>
  );
}
