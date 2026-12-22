import type { DocumentFormat } from '@/types/room';
import { parseCbrBuffer } from './cbrParser';
import { parseCbzBuffer } from './cbzParser';
import { parseEpubBuffer } from './epubParser';
import { parsePdfBuffer } from './pdfParser';
import type { ParsedDocument } from './types';

export type { EpubChapter, EpubDocumentHandle, ParsedDocument } from './types';
export { isSupportedCbzImage, sortCbzEntryNames } from './cbzParser';
export { parseCbrBuffer } from './cbrParser';

export function detectDocumentFormat(
  fileName: string,
  mimeType?: string,
): DocumentFormat | null {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();

  // Prioriza extensão para aceitar arquivos mesmo quando mimeType vier como application/octet-stream
  if (lowerName.endsWith('.pdf')) return 'pdf';
  if (lowerName.endsWith('.cbz')) return 'cbz';
  if (lowerName.endsWith('.cbr')) return 'cbr';
  if (lowerName.endsWith('.epub')) return 'epub';

  if (lowerMime === 'application/pdf') return 'pdf';
  if (
    lowerMime === 'application/vnd.comicbook+zip' ||
    lowerMime === 'application/x-cbz'
  ) {
    return 'cbz';
  }
  if (
    lowerMime === 'application/vnd.comicbook-rar' ||
    lowerMime === 'application/x-cbr' ||
    lowerMime === 'application/x-rar-compressed' ||
    lowerMime === 'application/vnd.rar'
  ) {
    return 'cbr';
  }
  if (lowerMime === 'application/epub+zip') return 'epub';

  return null;
}

export function getMimeTypeForFormat(format: DocumentFormat): string {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'cbr':
      return 'application/vnd.comicbook-rar';
    case 'epub':
      return 'application/epub+zip';
  }
}

export async function parseDocumentBuffer(
  buffer: ArrayBuffer,
  meta: {
    id: string;
    name: string;
    format?: DocumentFormat;
    mimeType?: string;
  },
): Promise<ParsedDocument> {
  const format = meta.format ?? detectDocumentFormat(meta.name, meta.mimeType);

  if (!format) {
    throw new Error(
      'Formato não suportado. Escolha um arquivo .pdf, .cbz, .cbr ou .epub.',
    );
  }

  const sizeBytes = buffer.byteLength;

  if (format === 'pdf') {
    return parsePdfBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
  }
  if (format === 'cbz') {
    return parseCbzBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
  }
  if (format === 'cbr') {
    return parseCbrBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
  }
  return parseEpubBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
}
