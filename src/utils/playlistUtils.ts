import { detectDocumentFormat } from '@/services/parsers';

export function compareNaturalFileNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function filterAndSortLocalFiles(files: FileList | File[]): File[] {
  const list = Array.from(files);
  return list
    .filter((file) => detectDocumentFormat(file.name, file.type) !== null)
    .sort((a, b) => compareNaturalFileNames(a.name, b.name));
}

export function supportsDirectoryPicker(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  const nav = window.navigator;
  const ua = nav?.userAgent ?? '';
  if (/iP(hone|ad|od)/i.test(ua)) {
    return false;
  }
  const input = document.createElement('input');
  return 'webkitdirectory' in input;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}
