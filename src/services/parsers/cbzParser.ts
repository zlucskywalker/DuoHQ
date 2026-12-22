import JSZip from 'jszip';
import type { ParsedDocument } from './types';

const ALLOWED_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export function getImageExtension(entryPath: string): string {
  const normalized = entryPath.toLowerCase();
  const lastDot = normalized.lastIndexOf('.');
  return lastDot >= 0 ? normalized.slice(lastDot) : '';
}

export function isSupportedCbzImage(entryPath: string): boolean {
  if (!entryPath || entryPath.endsWith('/')) {
    return false;
  }
  const normalized = entryPath.replace(/\\/g, '/');
  if (
    normalized.startsWith('__MACOSX/') ||
    normalized.includes('/__MACOSX/')
  ) {
    return false;
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg.startsWith('.') && seg.length > 1)) {
    return false;
  }
  const ext = getImageExtension(normalized);
  return (ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

export function sortCbzEntryNames(names: string[]): string[] {
  return [...names].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

export async function parseCbzBuffer(
  buffer: ArrayBuffer,
  meta: { id: string; name: string; sizeBytes: number },
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const candidateNames: string[] = [];

  zip.forEach((relativePath, entry) => {
    if (!entry.dir && isSupportedCbzImage(relativePath)) {
      candidateNames.push(relativePath);
    }
  });

  const sortedNames = sortCbzEntryNames(candidateNames);

  if (sortedNames.length === 0) {
    throw new Error(
      'Nenhuma imagem suportada (.jpg, .jpeg, .png, .webp) foi encontrada neste arquivo CBZ.',
    );
  }

  const imageUrls: string[] = [];

  try {
    for (const entryName of sortedNames) {
      const zipEntry = zip.file(entryName);
      if (!zipEntry) continue;
      const bytes = await zipEntry.async('uint8array');
      const ext = getImageExtension(entryName);
      const mimeType = MIME_BY_EXT[ext] ?? 'image/jpeg';
      const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
        type: mimeType,
      });
      imageUrls.push(URL.createObjectURL(blob));
    }
  } catch (error) {
    for (const url of imageUrls) {
      URL.revokeObjectURL(url);
    }
    throw error;
  }

  if (imageUrls.length === 0) {
    throw new Error('Não foi possível extrair as páginas do arquivo CBZ.');
  }

  let destroyed = false;

  return {
    id: meta.id,
    name: meta.name,
    format: 'cbz',
    mimeType: 'application/vnd.comicbook+zip',
    totalPages: imageUrls.length,
    sizeBytes: meta.sizeBytes,
    imageUrls,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const url of imageUrls) {
        URL.revokeObjectURL(url);
      }
      imageUrls.length = 0;
    },
  };
}
