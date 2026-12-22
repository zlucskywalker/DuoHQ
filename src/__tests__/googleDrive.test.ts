import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadDriveFile,
  extractDriveFileId,
  fetchDriveFileMetadata,
} from '@/services/googleDrive';

describe('googleDrive service', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts file IDs from supported Google Drive URLs and raw IDs', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    expect(
      extractDriveFileId(`https://drive.google.com/file/d/${id}/view?usp=sharing`),
    ).toBe(id);
    expect(
      extractDriveFileId(`https://drive.google.com/file/d/${id}/preview`),
    ).toBe(id);
    expect(
      extractDriveFileId(`https://drive.google.com/open?id=${id}`),
    ).toBe(id);
    expect(
      extractDriveFileId(`https://drive.google.com/uc?id=${id}&export=download`),
    ).toBe(id);
    expect(
      extractDriveFileId(`https://drive.usercontent.google.com/download?id=${id}&export=download`),
    ).toBe(id);
    expect(extractDriveFileId(id)).toBe(id);

    expect(extractDriveFileId('')).toBeNull();
    expect(extractDriveFileId('curto')).toBeNull();
    expect(extractDriveFileId('https://example.com/file.pdf')).toBeNull();
  });

  it('fetches and validates supported metadata (.pdf, .cbz, .epub)', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
          name: 'batman-ano-um.cbz',
          mimeType: 'application/octet-stream',
          size: '2048000',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const meta = await fetchDriveFileMetadata(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      'test-api-key',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(meta).toEqual({
      id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      name: 'batman-ano-um.cbz',
      mimeType: 'application/octet-stream',
      size: 2048000,
      format: 'cbz',
    });
  });

  it('rejects unsupported file formats from Google Drive', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
          name: 'planilha.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: '4096',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(
      fetchDriveFileMetadata('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'test-api-key'),
    ).rejects.toThrow(/Formato não suportado/);
  });

  it('returns clear Portuguese error messages for 403 and 404 responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 403, message: 'Forbidden' } }), {
        status: 403,
      }),
    );

    await expect(
      fetchDriveFileMetadata('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'test-api-key'),
    ).rejects.toThrow(/Qualquer pessoa com o link/);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
      }),
    );

    await expect(
      downloadDriveFile('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'test-api-key', 100),
    ).rejects.toThrow(/Qualquer pessoa com o link/);
  });

  it('streams chunks via ReadableStream and reports real download progress', async () => {
    const chunkA = new Uint8Array([1, 2, 3, 4]);
    const chunkB = new Uint8Array([5, 6, 7, 8, 9, 10]);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'content-length': '10' },
      }),
    );

    const progressUpdates: Array<{ loadedBytes: number; totalBytes: number; percent: number }> = [];
    const buffer = await downloadDriveFile(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      'test-api-key',
      10,
      (p) => progressUpdates.push(p),
    );

    expect(new Uint8Array(buffer)).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(progressUpdates).toEqual([
      { loadedBytes: 4, totalBytes: 10, percent: 40 },
      { loadedBytes: 10, totalBytes: 10, percent: 99 },
      { loadedBytes: 10, totalBytes: 10, percent: 100 },
    ]);
  });
});
