import { createExtractorFromData, UnrarError } from 'node-unrar-js';
import { getImageExtension, isSupportedCbzImage, parseCbzBuffer, sortCbzEntryNames } from './cbzParser';
import type { ParsedDocument } from './types';

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

let cachedWasmBinaryPromise: Promise<ArrayBuffer> | null = null;

function isZipMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const view = new Uint8Array(buffer, 0, 4);
  return (
    view[0] === 0x50 &&
    view[1] === 0x4b &&
    ((view[2] === 0x03 && view[3] === 0x04) || (view[2] === 0x05 && view[3] === 0x06))
  );
}

function getUnrarWasmBinary(): Promise<ArrayBuffer> {
  if (!cachedWasmBinaryPromise) {
    const wasmUrl = new URL('node-unrar-js/esm/js/unrar.wasm', import.meta.url).toString();
    cachedWasmBinaryPromise = fetch(wasmUrl).then((res) => {
      if (!res.ok) {
        throw new Error('Não foi possível carregar o módulo de leitura CBR (unrar.wasm).');
      }
      return res.arrayBuffer();
    });
    cachedWasmBinaryPromise.catch(() => {
      cachedWasmBinaryPromise = null;
    });
  }
  return cachedWasmBinaryPromise;
}

export async function parseCbrBuffer(
  buffer: ArrayBuffer,
  meta: { id: string; name: string; sizeBytes: number },
): Promise<ParsedDocument> {
  // Alguns arquivos .cbr na prática são arquivos ZIP renomeados
  if (isZipMagic(buffer)) {
    const zipDoc = await parseCbzBuffer(buffer, meta);
    return {
      ...zipDoc,
      format: 'cbr',
    };
  }

  let wasmBinary: ArrayBuffer;
  try {
    wasmBinary = await getUnrarWasmBinary();
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? err.message
        : 'Não foi possível inicializar o leitor de arquivos CBR.',
    );
  }

  const imageUrls: string[] = [];

  try {
    const extractor = await createExtractorFromData({
      wasmBinary: wasmBinary.slice(0),
      data: buffer.slice(0),
    });

    const list = extractor.getFileList();
    const candidateNames: string[] = [];
    for (const header of list.fileHeaders) {
      if (!header.flags.directory && isSupportedCbzImage(header.name)) {
        candidateNames.push(header.name);
      }
    }

    const sortedNames = sortCbzEntryNames(candidateNames);
    if (sortedNames.length === 0) {
      throw new Error(
        'Nenhuma imagem suportada (.jpg, .jpeg, .png, .webp) foi encontrada neste arquivo CBR.',
      );
    }

    const extracted = extractor.extract({ files: sortedNames });
    const extractedMap = new Map<string, Uint8Array>();
    for (const file of extracted.files) {
      if (!file.fileHeader.flags.directory && file.extraction) {
        extractedMap.set(file.fileHeader.name, file.extraction);
      }
    }

    for (const entryName of sortedNames) {
      const bytes = extractedMap.get(entryName);
      if (!bytes || bytes.byteLength === 0) continue;
      const ext = getImageExtension(entryName);
      const mimeType = MIME_BY_EXT[ext] ?? 'image/jpeg';
      const blob = new Blob(
        [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
        { type: mimeType },
      );
      imageUrls.push(URL.createObjectURL(blob));
    }
  } catch (err) {
    for (const url of imageUrls) {
      URL.revokeObjectURL(url);
    }
    if (
      err instanceof UnrarError &&
      (err.reason === 'ERAR_MISSING_PASSWORD' || err.reason === 'ERAR_BAD_PASSWORD')
    ) {
      throw new Error('Este arquivo CBR está protegido por senha e não pode ser aberto.');
    }
    if (err instanceof Error && err.message.includes('Nenhuma imagem suportada')) {
      throw err;
    }
    throw new Error(
      err instanceof UnrarError
        ? 'Arquivo CBR inválido ou corrompido. Tente outra cópia ou converta para CBZ/PDF.'
        : err instanceof Error
          ? err.message
          : 'Não foi possível extrair as páginas do arquivo CBR.',
    );
  }

  if (imageUrls.length === 0) {
    throw new Error('Não foi possível extrair as páginas do arquivo CBR.');
  }

  let destroyed = false;

  return {
    id: meta.id,
    name: meta.name,
    format: 'cbr',
    mimeType: 'application/vnd.comicbook-rar',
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
