import type { ActiveDocumentMeta, RoomRole } from '@/types/room';

export type IncomingDocAction =
  | { type: 'noop' }
  | { type: 'clear' }
  | { type: 'download-drive'; doc: ActiveDocumentMeta }
  | { type: 'host-auto-upload'; doc: ActiveDocumentMeta }
  | { type: 'guest-await-upload' }
  | { type: 'transfer-error' }
  | { type: 'download-room-file'; doc: ActiveDocumentMeta };

export interface IncomingDocDecisionInput {
  role: RoomRole | null;
  isHostManualLoadInFlight: boolean;
  prevSyncedDocId: string | null;
  incomingDoc: ActiveDocumentMeta | null;
  loadedDocId: string | null;
  lastLoadedDriveDocId: string | null;
  lastDownloadingTransferId: string | null;
  lastAutoUploadingDocId: string | null;
}

export function decideIncomingDocAction(
  input: IncomingDocDecisionInput,
): IncomingDocAction {
  if (input.isHostManualLoadInFlight) {
    return { type: 'noop' };
  }

  if (!input.incomingDoc) {
    return input.prevSyncedDocId !== null ? { type: 'clear' } : { type: 'noop' };
  }

  const doc = input.incomingDoc;

  if (doc.source === 'drive' && doc.driveFileId) {
    if (
      input.loadedDocId !== doc.id &&
      input.lastLoadedDriveDocId !== doc.id
    ) {
      return { type: 'download-drive', doc };
    }
    return { type: 'noop' };
  }

  if (doc.source === 'local') {
    if (input.loadedDocId === doc.id) {
      return { type: 'noop' };
    }

    if (doc.transferStatus === 'uploading') {
      if (input.role === 'host' && !doc.fileTransferId) {
        if (input.lastAutoUploadingDocId === doc.id) {
          return { type: 'noop' };
        }
        return { type: 'host-auto-upload', doc };
      }
      if (input.role === 'guest') {
        return { type: 'guest-await-upload' };
      }
      return { type: 'noop' };
    }

    if (doc.transferStatus === 'error') {
      return { type: 'transfer-error' };
    }

    if (
      doc.transferStatus === 'ready' &&
      doc.fileTransferId &&
      doc.chunkSize &&
      doc.totalChunks
    ) {
      if (input.lastDownloadingTransferId !== doc.fileTransferId) {
        return { type: 'download-room-file', doc };
      }
    }

    return { type: 'noop' };
  }

  return { type: 'noop' };
}
