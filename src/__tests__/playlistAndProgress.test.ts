import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCbrBuffer } from '@/services/parsers/cbrParser';
import {
  clearLocalFileProgress,
  getLocalFileProgress,
  saveLocalFileProgress,
} from '@/utils/localProgress';
import { filterAndSortLocalFiles, formatFileSize } from '@/utils/playlistUtils';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('playlistUtils, localProgress, and cbrParser ZIP fallback', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      vi.stubGlobal('window', undefined);
    } else {
      vi.stubGlobal('window', originalWindow);
    }
    vi.restoreAllMocks();
  });

  it('filters supported formats (.pdf, .cbz, .cbr, .epub) and applies natural numeric ordering', () => {
    const mockFiles = [
      { name: 'Saga #10.CBR', type: 'application/octet-stream', size: 10 },
      { name: 'capa.jpg', type: 'image/jpeg', size: 10 },
      { name: 'Saga #2.pdf', type: 'application/pdf', size: 10 },
      { name: 'Saga #1.cbz', type: '', size: 10 },
      { name: 'Saga #3.epub', type: 'application/epub+zip', size: 10 },
    ] as File[];

    const sorted = filterAndSortLocalFiles(mockFiles);
    expect(sorted.map((f) => f.name)).toEqual([
      'Saga #1.cbz',
      'Saga #2.pdf',
      'Saga #3.epub',
      'Saga #10.CBR',
    ]);
    expect(formatFileSize(1024 * 1024 * 12.4)).toBe('12,4 MB');
    expect(formatFileSize(840 * 1024)).toBe('840 KB');
  });

  it('saves, retrieves (case-insensitive), clamps, and clears local file progress', () => {
    saveLocalFileProgress('Batman #01.cbz', 14, 30);
    expect(getLocalFileProgress('batman #01.cbz')).toMatchObject({
      page: 14,
      totalPages: 30,
    });

    saveLocalFileProgress('Batman #01.cbz', 99, 30);
    expect(getLocalFileProgress('Batman #01.cbz')?.page).toBe(30);

    clearLocalFileProgress('BATMAN #01.CBZ');
    expect(getLocalFileProgress('Batman #01.cbz')).toBeNull();
  });

  it('falls back to CBZ parser for ZIP-backed .cbr archives and revokes ObjectURLs on destroy', async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:mock/${created.length + 1}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url);
    });

    const zip = new JSZip();
    zip.file('page-10.jpg', new Uint8Array([1, 2, 3]));
    zip.file('page-2.png', new Uint8Array([4, 5, 6]));
    const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });

    const doc = await parseCbrBuffer(zipBuffer, {
      id: 'cbr-test',
      name: 'issue-01.cbr',
      sizeBytes: zipBuffer.byteLength,
    });

    expect(doc.format).toBe('cbr');
    expect(doc.totalPages).toBe(2);
    expect(created).toHaveLength(2);

    doc.destroy();
    expect(revoked).toEqual(created);
  });
});
