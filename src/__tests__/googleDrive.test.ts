import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadDriveFile,
  DRIVE_FOLDER_MIME,
  extractDriveFileId,
  fetchDriveFileMetadata,
  listDriveFolderFiles,
  parseDriveTarget,
  resolveDriveResource,
} from '@/services/googleDrive';

describe('googleDrive service', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts file and folder targets from Google Drive URLs and raw IDs', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    expect(
      parseDriveTarget(`https://drive.google.com/drive/folders/${id}?usp=sharing`),
    ).toEqual({ id, hint: 'folder' });
    expect(
      parseDriveTarget(`https://drive.google.com/drive/u/0/folders/${id}`),
    ).toEqual({ id, hint: 'folder' });
    expect(
      parseDriveTarget(`https://drive.google.com/file/d/${id}/view?usp=sharing`),
    ).toEqual({ id, hint: 'file' });
    expect(
      parseDriveTarget(`https://drive.google.com/open?id=${id}`),
    ).toEqual({ id, hint: 'unknown' });
    expect(
      parseDriveTarget(`https://drive.google.com/uc?id=${id}&export=download`),
    ).toEqual({ id, hint: 'file' });
    expect(parseDriveTarget(id)).toEqual({ id, hint: 'unknown' });

    expect(extractDriveFileId(`https://drive.google.com/drive/folders/${id}`)).toBe(id);
    expect(extractDriveFileId('')).toBeNull();
    expect(extractDriveFileId('curto')).toBeNull();
    expect(extractDriveFileId('https://example.com/file.pdf')).toBeNull();
  });

  it('fetches and validates supported metadata (.pdf, .cbz, .cbr, .epub)', async () => {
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

  it('lists folder files with pagination, extension filtering, and natural numeric ordering', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            nextPageToken: 'tok-2',
            files: [
              { id: 'f10', name: 'Saga #10.CBR', mimeType: 'application/octet-stream', size: '500' },
              { id: 'sub', name: 'Subpasta', mimeType: DRIVE_FOLDER_MIME },
              { id: 'txt', name: 'notas.txt', mimeType: 'text/plain', size: '12' },
              { id: 'f2', name: 'Saga #2.pdf', mimeType: 'application/pdf', size: '200' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              { id: 'f1', name: 'Saga #1.cbz', mimeType: 'application/octet-stream', size: '100' },
              { id: 'f3', name: 'Saga #3.epub', mimeType: 'application/epub+zip', size: '300' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const files = await listDriveFolderFiles('1FolderId123456', 'test-api-key');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('pageToken=tok-2');
    expect(files.map((f) => [f.name, f.format])).toEqual([
      ['Saga #1.cbz', 'cbz'],
      ['Saga #2.pdf', 'pdf'],
      ['Saga #3.epub', 'epub'],
      ['Saga #10.CBR', 'cbr'],
    ]);
  });

  it('throws clear Portuguese errors for empty folders and 403/404 folders', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [{ id: 'sub1', name: 'Extras', mimeType: DRIVE_FOLDER_MIME }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(
      listDriveFolderFiles('1EmptyFolder1234', 'test-api-key'),
    ).rejects.toThrow(/subpastas/i);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 403, message: 'Forbidden' } }), {
        status: 403,
      }),
    );
    await expect(
      listDriveFolderFiles('1PrivateFolder123', 'test-api-key'),
    ).rejects.toThrow(/pasta está compartilhada como "Qualquer pessoa com o link"/);
  });

  it('resolves raw ID automatically into folder or single file', async () => {
    const folderId = '1RawFolderId123456';
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: folderId,
            name: 'Coleção Completa',
            mimeType: DRIVE_FOLDER_MIME,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [{ id: 'f1', name: 'Vol 1.pdf', mimeType: 'application/pdf', size: '100' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const resolvedFolder = await resolveDriveResource(folderId, 'test-api-key');
    expect(resolvedFolder.kind).toBe('folder');
    if (resolvedFolder.kind === 'folder') {
      expect(resolvedFolder.folderName).toBe('Coleção Completa');
      expect(resolvedFolder.files).toHaveLength(1);
    }

    const fileId = '1RawFileId12345678';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: fileId,
          name: 'Edicao Especial.cbr',
          mimeType: 'application/octet-stream',
          size: '4096',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const resolvedFile = await resolveDriveResource(fileId, 'test-api-key');
    expect(resolvedFile.kind).toBe('file');
    if (resolvedFile.kind === 'file') {
      expect(resolvedFile.file.format).toBe('cbr');
    }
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

  it('includes supportsAllDrives=true in metadata, folder listing, resolve, and download URLs', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'f1', name: 'a.pdf', mimeType: 'application/pdf', size: '5' }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [{ id: 'f1', name: 'a.pdf', mimeType: 'application/pdf', size: '5' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'f1', name: 'a.pdf', mimeType: 'application/pdf', size: '5' }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'application/pdf', 'content-length': '3' },
        }),
      );

    await fetchDriveFileMetadata('fileId123456', 'test-api-key');
    await listDriveFolderFiles('folderId123456', 'test-api-key');
    await resolveDriveResource('fileId123456', 'test-api-key');
    await downloadDriveFile('fileId123456', 'test-api-key', 3);

    expect(fetchMock.mock.calls[0][0]).toContain('supportsAllDrives=true');
    expect(fetchMock.mock.calls[1][0]).toContain('includeItemsFromAllDrives=true');
    expect(fetchMock.mock.calls[1][0]).toContain('supportsAllDrives=true');
    expect(fetchMock.mock.calls[2][0]).toContain('supportsAllDrives=true');
    expect(fetchMock.mock.calls[3][0]).toContain('supportsAllDrives=true');
  });

  it('throws clear Portuguese timeout error when Drive download stalls past stallTimeoutMs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        }),
    );

    await expect(
      downloadDriveFile(
        '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
        'test-api-key',
        1024,
        undefined,
        undefined,
        50,
      ),
    ).rejects.toThrow(/Tempo limite excedido/);
  });

  it('rejects HTML responses from Google Drive with a clear Portuguese message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html><body>Quota exceeded or confirmation page</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );

    await expect(
      downloadDriveFile('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'test-api-key', 1024),
    ).rejects.toThrow(/página HTML/);
  });
});
