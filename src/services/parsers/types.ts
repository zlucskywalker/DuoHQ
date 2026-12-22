import type { DocumentFormat } from '@/types/room';

export interface EpubChapter {
  label: string;
  href: string;
  pageNumber: number;
}

export interface EpubDocumentHandle {
  mount: (container: HTMLElement) => Promise<void>;
  goToPage: (pageNumber: number) => Promise<void>;
  getChapters: () => EpubChapter[];
  resize: () => void;
  destroy: () => void;
}

export interface ParsedDocument {
  id: string;
  name: string;
  format: DocumentFormat;
  mimeType: string;
  totalPages: number;
  sizeBytes: number;
  imageUrls?: string[];
  renderPdfPage?: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    containerWidth: number,
    containerHeight: number,
    zoom?: number,
  ) => Promise<void>;
  renderPdfThumbnail?: (
    pageNumber: number,
    targetWidth?: number,
  ) => Promise<string>;
  epubController?: EpubDocumentHandle;
  destroy: () => void;
}
