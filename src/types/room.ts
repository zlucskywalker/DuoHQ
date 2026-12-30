export type RoomRole = 'host' | 'guest';

export type ReadingMode = 'page' | 'scroll';

export type VoteDirection = 'next' | 'prev';

export type DocumentFormat = 'pdf' | 'cbz' | 'cbr' | 'epub';

export type DocumentSource = 'local' | 'drive';

export type RoomSourceType = 'drive-folder' | 'drive-file' | 'local-sync';

export type ParticipantDocumentStatus = 'ready' | 'downloading';

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface FirebaseConnectionState {
  localUserId: string;
  connected: boolean;
  databaseConfigured: boolean;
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

export type FileTransferStatus = 'uploading' | 'ready' | 'error';

export interface ActiveDocumentMeta {
  id: string;
  name: string;
  format: DocumentFormat;
  mimeType: string;
  sizeBytes: number;
  totalPages: number;
  source?: DocumentSource;
  driveFileId?: string;
  fileTransferId?: string;
  chunkSize?: number;
  totalChunks?: number;
  transferStatus?: FileTransferStatus;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderNickname: string;
  text: string;
  timestamp: number;
}

export interface FirebaseRoomSource {
  type: RoomSourceType;
  driveFolderId?: string;
  driveFolderName?: string;
  driveFileId?: string;
  docId?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  totalPages?: number;
  playlist?: PlaylistItem[];
  fileTransferId?: string;
  chunkSize?: number;
  totalChunks?: number;
  transferStatus?: FileTransferStatus;
}

export interface FirebaseParticipantRecord {
  name: string;
  isHost: boolean;
  ready: boolean;
  vote?: VoteDirection | null;
  joinedAt: number;
}

export interface FirebaseKickedRecord {
  name: string;
  kickedAt: number;
  kickedBy: string;
}

export interface KickedParticipant {
  id: string;
  nickname: string;
  kickedAt: number;
  kickedBy: string;
}

export interface HostChangeInfo {
  previousHostId: string | null;
  newHostId: string;
  newHostName?: string;
}

export interface FirebaseRoomRecord {
  hostId: string;
  createdAt: number;
  updatedAt: number;
  mode: ReadingMode;
  currentPage: number;
  totalPages?: number;
  activeEditionIndex: number;
  turnEpoch?: number;
  lastTurnDirection?: VoteDirection | null;
  source?: FirebaseRoomSource | null;
  participants?: Record<string, FirebaseParticipantRecord>;
  kicked?: Record<string, FirebaseKickedRecord>;
  messages?: Record<string, ChatMessage>;
}

export interface SharedRoomState {
  roomCode: string;
  hostId: string;
  createdAt?: number;
  participants: Participant[];
  kickedParticipants?: KickedParticipant[];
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

export interface VoterInfo {
  id: string;
  nickname: string;
  isLocal: boolean;
}

export interface VotingSummary {
  participantCount: number;
  downloadingCount: number;
  nextVotes: number;
  prevVotes: number;
  nextVoters: VoterInfo[];
  prevVoters: VoterInfo[];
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
  source?: 'drive' | 'firebase' | 'local';
  fileName: string;
  transferredBytes: number;
  totalBytes: number;
  percent: number;
}
