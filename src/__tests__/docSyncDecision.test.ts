import { describe, expect, it } from 'vitest';
import type { ActiveDocumentMeta } from '@/types/room';
import { decideIncomingDocAction } from '@/utils/docSyncDecision';

function driveDoc(id = 'drive-1-ed-1'): ActiveDocumentMeta {
  return {
    id,
    name: 'Guerras Secretas #00.pdf',
    format: 'pdf',
    mimeType: 'application/pdf',
    sizeBytes: 14_100_000,
    totalPages: 32,
    source: 'drive',
    driveFileId: 'drive-file-1',
  };
}

function localDoc(overrides: Partial<ActiveDocumentMeta> = {}): ActiveDocumentMeta {
  return {
    id: 'local-ed-1-hq.cbz',
    name: 'hq.cbz',
    format: 'cbz',
    mimeType: 'application/vnd.comicbook+zip',
    sizeBytes: 2_000_000,
    totalPages: 24,
    source: 'local',
    ...overrides,
  };
}

describe('decideIncomingDocAction', () => {
  it('returns noop when Host loads a Drive doc in an empty room (regression for 0% freeze)', () => {
    expect(
      decideIncomingDocAction({
        role: 'host',
        isHostManualLoadInFlight: true,
        prevSyncedDocId: null,
        incomingDoc: null,
        loadedDocId: null,
        lastLoadedDriveDocId: 'drive-1-ed-1',
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'noop' });
  });

  it('returns noop on empty-room snapshot when no document was previously synced', () => {
    expect(
      decideIncomingDocAction({
        role: 'host',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: null,
        incomingDoc: null,
        loadedDocId: null,
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'noop' });
  });

  it('returns noop when Host is manually loading Doc B while Firebase still has Doc A', () => {
    expect(
      decideIncomingDocAction({
        role: 'host',
        isHostManualLoadInFlight: true,
        prevSyncedDocId: 'drive-A-ed-1',
        incomingDoc: driveDoc('drive-A-ed-1'),
        loadedDocId: null,
        lastLoadedDriveDocId: 'drive-B-ed-1',
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'noop' });
  });

  it('returns clear when a previously synced room document is explicitly cleared', () => {
    expect(
      decideIncomingDocAction({
        role: 'guest',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: 'drive-1-ed-1',
        incomingDoc: null,
        loadedDocId: 'drive-1-ed-1',
        lastLoadedDriveDocId: 'drive-1-ed-1',
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'clear' });
  });

  it('returns download-drive for guest receiving a new Drive document', () => {
    const doc = driveDoc();
    expect(
      decideIncomingDocAction({
        role: 'guest',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: null,
        incomingDoc: doc,
        loadedDocId: null,
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'download-drive', doc });
  });

  it('routes guest local document states: uploading, ready, and error', () => {
    const uploading = localDoc({ transferStatus: 'uploading' });
    expect(
      decideIncomingDocAction({
        role: 'guest',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: null,
        incomingDoc: uploading,
        loadedDocId: null,
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'guest-await-upload' });

    const ready = localDoc({
      transferStatus: 'ready',
      fileTransferId: 'f-123',
      chunkSize: 384 * 1024,
      totalChunks: 6,
    });
    expect(
      decideIncomingDocAction({
        role: 'guest',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: uploading.id,
        incomingDoc: ready,
        loadedDocId: null,
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'download-room-file', doc: ready });

    const errored = localDoc({ transferStatus: 'error' });
    expect(
      decideIncomingDocAction({
        role: 'guest',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: uploading.id,
        incomingDoc: errored,
        loadedDocId: null,
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: null,
      }),
    ).toEqual({ type: 'transfer-error' });
  });

  it('returns host-auto-upload when unanimous vote advances to next local edition without fileTransferId', () => {
    const nextEd = localDoc({
      id: 'local-ed-2-hq2.cbz',
      name: 'hq2.cbz',
      transferStatus: 'uploading',
      fileTransferId: undefined,
    });
    expect(
      decideIncomingDocAction({
        role: 'host',
        isHostManualLoadInFlight: false,
        prevSyncedDocId: 'local-ed-1-hq.cbz',
        incomingDoc: nextEd,
        loadedDocId: 'local-ed-1-hq.cbz',
        lastLoadedDriveDocId: null,
        lastDownloadingTransferId: null,
        lastAutoUploadingDocId: 'local-ed-1-hq.cbz',
      }),
    ).toEqual({ type: 'host-auto-upload', doc: nextEd });
  });
});
