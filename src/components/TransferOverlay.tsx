import { CloudDownload, CloudUpload, FileText } from 'lucide-react';
import type { TransferProgress } from '@/types/room';

interface TransferOverlayProps {
  progress: TransferProgress | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TransferOverlay({ progress }: TransferOverlayProps) {
  if (!progress || !progress.active) return null;

  const isDrive = progress.source === 'drive';
  const isFirebase = progress.source === 'firebase';
  const isSending = isFirebase && progress.direction === 'sending';
  const hasKnownTotal = progress.totalBytes > 0;

  const label = isDrive
    ? 'Baixando do Google Drive...'
    : isFirebase
      ? isSending
        ? 'Enviando arquivo para a sala...'
        : 'Baixando arquivo do Proprietário...'
      : 'Abrindo arquivo local...';

  const sourceLabel = isDrive
    ? 'Google Drive API'
    : isFirebase
      ? 'Firebase Realtime DB'
      : 'Processamento local';

  const barColor = isDrive || isSending ? 'bg-[#e2a856]' : 'bg-[#4ade80]';

  return (
    <div className="fixed bottom-16 right-4 left-4 sm:left-auto sm:w-80 z-50 rounded-xl backdrop-blur-md bg-[#161920]/95 border border-white/[0.12] p-4 shadow-2xl space-y-2.5 safe-bottom">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[#f4f5f8]">
          {isDrive ? (
            <CloudDownload className="h-4 w-4 text-[#e2a856] shrink-0" />
          ) : isFirebase ? (
            isSending ? (
              <CloudUpload className="h-4 w-4 text-[#e2a856] shrink-0" />
            ) : (
              <CloudDownload className="h-4 w-4 text-[#4ade80] shrink-0" />
            )
          ) : (
            <FileText className="h-4 w-4 text-[#4ade80] shrink-0" />
          )}
          <span>{label}</span>
        </div>
        <span className="font-mono text-xs text-[#e2a856]">
          {hasKnownTotal ? `${progress.percent}%` : '...'}
        </span>
      </div>

      <p className="text-[11px] text-[#a0a7b5] truncate">{progress.fileName}</p>

      <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-150 ${barColor}`}
          style={{
            width: hasKnownTotal
              ? `${Math.max(2, Math.min(100, progress.percent))}%`
              : '45%',
          }}
        />
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono text-[#6d7485]">
        <span>
          {hasKnownTotal
            ? `${formatBytes(progress.transferredBytes)} / ${formatBytes(progress.totalBytes)}`
            : formatBytes(progress.transferredBytes)}
        </span>
        <span>{sourceLabel}</span>
      </div>
    </div>
  );
}
