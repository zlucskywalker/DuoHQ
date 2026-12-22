import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CloudDownload,
  FileUp,
  FolderOpen,
  HardDrive,
  Loader2,
} from 'lucide-react';
import { parseDriveTarget } from '@/services/googleDrive';
import { supportsDirectoryPicker } from '@/utils/playlistUtils';

const ACCEPTED_FILES =
  '.pdf,.cbz,.cbr,.epub,application/pdf,application/epub+zip,application/vnd.comicbook+zip,application/vnd.comicbook-rar,application/x-rar-compressed,application/octet-stream';

interface DocumentSourcePickerProps {
  isGoogleDriveConfigured: boolean;
  isLoading: boolean;
  onPickLocalFiles: (files: FileList | File[]) => void;
  onLoadDriveLink: (link: string) => Promise<boolean> | boolean | void;
  onActionStart?: () => void;
}

export function DocumentSourcePicker({
  isGoogleDriveConfigured,
  isLoading,
  onPickLocalFiles,
  onLoadDriveLink,
  onActionStart,
}: DocumentSourcePickerProps) {
  const [sourceTab, setSourceTab] = useState<'device' | 'drive'>('device');
  const [driveInput, setDriveInput] = useState('');
  const [driveValidationError, setDriveValidationError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const canPickFolder = useMemo(() => supportsDirectoryPicker(), []);

  const handleDriveSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isGoogleDriveConfigured || isLoading) return;

    const target = parseDriveTarget(driveInput);
    if (!target) {
      setDriveValidationError(
        'Link ou ID inválido. Cole o link de um arquivo ou pasta compartilhada do Google Drive.',
      );
      return;
    }

    setDriveValidationError(null);
    onActionStart?.();
    const ok = await onLoadDriveLink(driveInput);
    if (ok) {
      setDriveInput('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Abas lado a lado */}
      <div
        role="tablist"
        aria-label="Origem do documento"
        className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0f1115] border border-white/[0.08]"
      >
        <button
          id="source-tab-device"
          type="button"
          role="tab"
          aria-selected={sourceTab === 'device'}
          onClick={() => {
            setSourceTab('device');
            setDriveValidationError(null);
          }}
          className={`h-9 px-2.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            sourceTab === 'device'
              ? 'bg-[#202530] text-[#f4f5f8]'
              : 'text-[#8f96a6] hover:text-[#e8eaef]'
          }`}
        >
          <HardDrive className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
          <span className="truncate">Arquivo do dispositivo</span>
        </button>

        <button
          id="source-tab-drive"
          type="button"
          role="tab"
          aria-selected={sourceTab === 'drive'}
          onClick={() => {
            setSourceTab('drive');
            setDriveValidationError(null);
          }}
          className={`h-9 px-2.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            sourceTab === 'drive'
              ? 'bg-[#202530] text-[#f4f5f8]'
              : 'text-[#8f96a6] hover:text-[#e8eaef]'
          }`}
        >
          <CloudDownload className="h-3.5 w-3.5 text-[#e2a856] shrink-0" />
          <span className="truncate">Link do Google Drive</span>
        </button>
      </div>

      {/* Aba: Arquivo(s) ou pasta local sincronizada por metadados */}
      {sourceTab === 'device' && (
        <div className="space-y-2.5">
          <input
            ref={fileInputRef}
            id="local-files-input"
            type="file"
            multiple
            accept={ACCEPTED_FILES}
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                onActionStart?.();
                onPickLocalFiles(Array.from(files));
              }
              e.target.value = '';
            }}
          />
          <button
            id="lobby-pick-file-btn"
            type="button"
            disabled={isLoading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-12 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] disabled:opacity-45 text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <FileUp className="h-4.5 w-4.5" />
            Escolher arquivo(s)
          </button>

          {canPickFolder && (
            <>
              <input
                ref={folderInputRef}
                id="local-folder-input"
                type="file"
                multiple
                className="hidden"
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={(e) => {
                  const files = e.target.files;
                  if (files && files.length > 0) {
                    onActionStart?.();
                    onPickLocalFiles(Array.from(files));
                  }
                  e.target.value = '';
                }}
              />
              <button
                id="lobby-pick-folder-btn"
                type="button"
                disabled={isLoading}
                onClick={() => folderInputRef.current?.click()}
                className="w-full h-10 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-45 text-xs font-medium text-[#e8eaef] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <FolderOpen className="h-4 w-4 text-[#e2a856]" />
                Escolher pasta
              </button>
            </>
          )}

          <p className="text-[11px] text-[#8f96a6] leading-relaxed text-center pt-0.5">
            Aceita .pdf, .cbz, .cbr e .epub. Os arquivos ficam no seu aparelho; o convidado abre a mesma edição para sincronizar.
          </p>
        </div>
      )}

      {/* Aba: Link público de arquivo ou pasta do Google Drive */}
      {sourceTab === 'drive' && (
        <form onSubmit={(e) => void handleDriveSubmit(e)} className="space-y-3">
          {!isGoogleDriveConfigured && (
            <div
              id="drive-missing-key-warning"
              className="flex items-start gap-2.5 text-xs text-[#f3c677] bg-[#e2a856]/10 border border-[#e2a856]/20 rounded-xl px-3.5 py-3 leading-relaxed"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#e2a856]" />
              <span>
                A chave da Google Drive API (<code className="font-mono text-[11px]">VITE_GOOGLE_DRIVE_API_KEY</code>) não está configurada neste ambiente. Você ainda pode usar normalmente a aba <strong>Arquivo do dispositivo</strong>.
              </span>
            </div>
          )}

          <div className="space-y-2">
            <label htmlFor="drive-link-input" className="sr-only">
              Link compartilhado de arquivo ou pasta do Google Drive
            </label>
            <input
              id="drive-link-input"
              type="text"
              value={driveInput}
              disabled={!isGoogleDriveConfigured || isLoading}
              onChange={(e) => {
                setDriveInput(e.target.value);
                if (driveValidationError) setDriveValidationError(null);
              }}
              placeholder="Cole o link de um arquivo ou pasta do Google Drive"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full h-11 px-3.5 rounded-xl bg-[#0f1115] border border-white/[0.1] text-xs sm:text-sm text-[#f4f5f8] placeholder:text-[#5c6373] focus:outline-none focus:border-[#e2a856]/70 focus:ring-2 focus:ring-[#e2a856]/15 disabled:opacity-45 transition-all"
            />

            {driveValidationError && (
              <p className="text-[11px] text-[#fca5a5] leading-relaxed">
                {driveValidationError}
              </p>
            )}
          </div>

          <button
            id="drive-load-btn"
            type="submit"
            disabled={!isGoogleDriveConfigured || isLoading || !driveInput.trim()}
            className="w-full h-11 rounded-xl bg-[#e2a856] hover:bg-[#eab66b] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Carregando...
              </>
            ) : (
              <>
                <CloudDownload className="h-4 w-4" />
                Carregar na Sala
              </>
            )}
          </button>

          <p className="text-[11px] text-[#8f96a6] leading-relaxed text-center">
            O arquivo ou pasta no Drive precisa estar compartilhado como{' '}
            <strong className="text-[#c7cdd9] font-medium">
              &apos;Qualquer pessoa com o link&apos;
            </strong>{' '}
            (Leitor).
          </p>
        </form>
      )}
    </div>
  );
}
