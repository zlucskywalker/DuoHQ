export type RoomRole = 'host' | 'guest';

export type ReadingMode = 'page' | 'scroll';

export type VoteDirection = 'next' | 'prev';

export type DocumentFormat = 'pdf' | 'cbz' | 'cbr' | 'epub';

export type DocumentSource = 'p2p' | 'drive';

export type RoomSourceType = 'drive-folder' | 'drive-file' | 'local-playlist';

export type ParticipantDocumentStatus = 'ready' | 'downloading';

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type SignalingState =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'disconnected'
  | 'error';

export type IceState =
  | 'idle'
  | 'new'
  | 'checking'
  | 'connected'
  | 'completed'
  | 'disconnected'
  | 'failed'
  | 'closed';

export type MeteredTurnStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'fallback'
  | 'not-configured';

export interface ConnectionDiagnostics {
  localPeerId: string;
  signalingState: SignalingState;
  iceState: IceState;
  iceTransportMode: 'STUN' | 'STUN + TURN';
  meteredTurnStatus: MeteredTurnStatus;
  phaseLabel: string;
  lastError: string | null;
}

export interface Participant {
  id: string;
  nickname: string;
  isHost: boolean;
  documentStatus?: ParticipantDocumentStatus;
  connectedAt: number;
}

export interface PlaylistItem {
  id?: string;
  name: string;
  size?: number;
  mimeType?: string;
}

export interface ActiveDocumentMeta {
  id: string;
  name: string;
  format: DocumentFormat;
  mimeType: string;
  sizeBytes: number;
  totalPages: number;
  source?: DocumentSource;
  driveFileId?: string;
}

export interface DriveDocumentPayload {
  docId: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  totalPages: number;
  currentPage: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderNickname: string;
  text: string;
  timestamp: number;
}

export interface SharedRoomState {
  roomCode: string;
  hostId: string;
  participants: Participant[];
  activeDocument: ActiveDocumentMeta | null;
  sourceType?: RoomSourceType;
  driveFolderId?: string;
  driveFolderName?: string;
  playlist: PlaylistItem[];
  activeEditionIndex: number;
  pendingAdvanceEditionIndex?: number | null;
  readingMode: ReadingMode;
  currentPage: number;
  totalPages: number;
  votes: Record<string, VoteDirection | null>;
  turnEpoch: number;
  lastTurnDirection: VoteDirection | null;
}

export interface VotingSummary {
  participantCount: number;
  downloadingCount: number;
  nextVotes: number;
  prevVotes: number;
  localVote: VoteDirection | null;
  isSplit: boolean;
  canVotePrev: boolean;
  canVoteNext: boolean;
  hasNextEdition: boolean;
  isNextEditionVote: boolean;
  leadingDirection: VoteDirection | null;
  leadingCount: number;
}

export interface TransferProgress {
  active: boolean;
  direction: 'sending' | 'receiving';
  source?: 'p2p' | 'drive';
  fileName: string;
  transferredBytes: number;
  totalBytes: number;
  percent: number;
  peerLabel?: string;
}

export type P2PMessage =
  | {
      type: 'JOIN_REQUEST';
      peerId: string;
      nickname: string;
    }
  | {
      type: 'ROOM_STATE';
      state: SharedRoomState;
    }
  | {
      type: 'hello';
      peerId: string;
      nickname: string;
    }
  | {
      type: 'state-sync';
      state: SharedRoomState;
    }
  | {
      type: 'toggle-vote';
      peerId: string;
      direction: VoteDirection;
    }
  | {
      type: 'clear-vote';
      peerId: string;
    }
  | {
      type: 'set-mode';
      peerId: string;
      mode: ReadingMode;
    }
  | {
      type: 'jump-to-page';
      peerId: string;
      page: number;
    }
  | {
      type: 'request-file';
      peerId: string;
      docId: string;
    }
  | {
      type: 'file-meta';
      doc: ActiveDocumentMeta;
      totalChunks: number;
      chunkSize: number;
    }
  | {
      type: 'file-chunk';
      docId: string;
      index: number;
      data: ArrayBuffer | Uint8Array;
    }
  | {
      type: 'file-complete';
      docId: string;
    }
  | ({
      type: 'DOCUMENT_FROM_DRIVE';
    } & DriveDocumentPayload)
  | {
      type: 'document-status';
      peerId: string;
      docId: string;
      status: ParticipantDocumentStatus;
    }
  | {
      type: 'chat-send';
      peerId: string;
      nickname: string;
      text: string;
    }
  | {
      type: 'chat-message';
      message: ChatMessage;
    }
  | {
      type: 'ping';
      timestamp: number;
    }
  | {
      type: 'pong';
      timestamp: number;
    };
