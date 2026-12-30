import type {
  ActiveDocumentMeta,
  Participant,
  ParticipantDocumentStatus,
  PlaylistItem,
  ReadingMode,
  RoomSourceType,
  SharedRoomState,
  VoteDirection,
  VoterInfo,
  VotingSummary,
} from '@/types/room';

export type RoomStateAction =
  | {
      type: 'SET_DOCUMENT';
      document: ActiveDocumentMeta | null;
      initialGuestStatus?: ParticipantDocumentStatus;
      initialPage?: number;
      sourceType?: RoomSourceType;
      driveFolderId?: string;
      driveFolderName?: string;
      playlist?: PlaylistItem[];
      activeEditionIndex?: number;
    }
  | {
      type: 'CLEAR_PENDING_EDITION_ADVANCE';
    }
  | {
      type: 'SET_PARTICIPANT_STATUS';
      participantId: string;
      status: ParticipantDocumentStatus;
    }
  | {
      type: 'TOGGLE_VOTE';
      participantId: string;
      direction: VoteDirection;
    }
  | {
      type: 'CLEAR_VOTE';
      participantId: string;
    }
  | {
      type: 'SET_MODE';
      mode: ReadingMode;
    }
  | {
      type: 'JUMP_TO_PAGE';
      page: number;
    }
  | {
      type: 'ADD_PARTICIPANT';
      participant: Participant;
    }
  | {
      type: 'REMOVE_PARTICIPANT';
      participantId: string;
    };

export function createInitialRoomState(params: {
  roomCode: string;
  host: Participant;
}): SharedRoomState {
  return {
    roomCode: params.roomCode,
    hostId: params.host.id,
    participants: [{ ...params.host, documentStatus: 'ready' }],
    activeDocument: null,
    playlist: [],
    activeEditionIndex: 0,
    pendingAdvanceEditionIndex: null,
    readingMode: 'page',
    currentPage: 1,
    totalPages: 0,
    votes: { [params.host.id]: null },
    turnEpoch: 0,
    lastTurnDirection: null,
  };
}

function getEligibleVoters(participants: Participant[]): Participant[] {
  return participants.filter((p) => p.documentStatus !== 'downloading');
}

function createClearedVotes(
  participants: Participant[],
): Record<string, VoteDirection | null> {
  const nextVotes: Record<string, VoteDirection | null> = {};
  for (const participant of participants) {
    nextVotes[participant.id] = null;
  }
  return nextVotes;
}

export function hasNextEdition(state: SharedRoomState): boolean {
  return (
    state.playlist.length > 1 &&
    state.activeEditionIndex >= 0 &&
    state.activeEditionIndex < state.playlist.length - 1
  );
}

function canMoveInDirection(
  state: SharedRoomState,
  direction: VoteDirection,
): boolean {
  if (state.totalPages <= 0) return false;
  if (direction === 'prev') return state.currentPage > 1;
  return state.currentPage < state.totalPages || hasNextEdition(state);
}

function resolveUnanimousTurn(state: SharedRoomState): SharedRoomState {
  if (state.readingMode !== 'page' || state.totalPages <= 0) {
    return state;
  }
  const eligible = getEligibleVoters(state.participants);
  if (eligible.length === 0) {
    return state;
  }

  for (const direction of ['next', 'prev'] as const) {
    if (!canMoveInDirection(state, direction)) continue;

    const everyoneAgreed = eligible.every(
      (participant) => state.votes[participant.id] === direction,
    );

    if (everyoneAgreed) {
      if (direction === 'next' && state.currentPage >= state.totalPages && hasNextEdition(state)) {
        return {
          ...state,
          votes: createClearedVotes(state.participants),
          turnEpoch: state.turnEpoch + 1,
          lastTurnDirection: 'next',
          pendingAdvanceEditionIndex: state.activeEditionIndex + 1,
        };
      }

      const nextPage =
        direction === 'next' ? state.currentPage + 1 : state.currentPage - 1;
      return {
        ...state,
        currentPage: Math.min(Math.max(nextPage, 1), state.totalPages),
        votes: createClearedVotes(state.participants),
        turnEpoch: state.turnEpoch + 1,
        lastTurnDirection: direction,
        pendingAdvanceEditionIndex: null,
      };
    }
  }

  return state;
}

export function roomStateReducer(
  state: SharedRoomState,
  action: RoomStateAction,
): SharedRoomState {
  switch (action.type) {
    case 'SET_DOCUMENT': {
      const totalPages = action.document ? Math.max(0, action.document.totalPages) : 0;
      const guestStatus: ParticipantDocumentStatus = action.document
        ? action.initialGuestStatus ?? 'ready'
        : 'ready';
      const nextParticipants = state.participants.map((p) => ({
        ...p,
        documentStatus: p.isHost ? 'ready' : guestStatus,
      }));
      const initialPage =
        totalPages > 0
          ? Math.min(Math.max(Math.round(action.initialPage ?? 1), 1), totalPages)
          : 1;
      const nextPlaylist =
        action.playlist !== undefined
          ? action.playlist
          : action.document
            ? state.playlist
            : [];
      const nextEditionIndex =
        action.activeEditionIndex !== undefined
          ? action.activeEditionIndex
          : action.document
            ? state.activeEditionIndex
            : 0;
      const clampedEditionIndex =
        nextPlaylist.length > 0
          ? Math.min(Math.max(Math.round(nextEditionIndex), 0), nextPlaylist.length - 1)
          : 0;
      const nextSourceType =
        action.sourceType !== undefined
          ? action.sourceType
          : action.document
            ? state.sourceType
            : undefined;
      const nextFolderId =
        action.driveFolderId !== undefined
          ? action.driveFolderId
          : action.sourceType && action.sourceType !== 'drive-folder'
            ? undefined
            : action.document
              ? state.driveFolderId
              : undefined;
      const nextFolderName =
        action.driveFolderName !== undefined
          ? action.driveFolderName
          : action.sourceType && action.sourceType !== 'drive-folder'
            ? undefined
            : action.document
              ? state.driveFolderName
              : undefined;

      return {
        ...state,
        participants: nextParticipants,
        activeDocument: action.document,
        sourceType: nextSourceType,
        driveFolderId: nextFolderId,
        driveFolderName: nextFolderName,
        playlist: nextPlaylist,
        activeEditionIndex: clampedEditionIndex,
        pendingAdvanceEditionIndex: null,
        totalPages,
        currentPage: initialPage,
        readingMode: 'page',
        votes: createClearedVotes(nextParticipants),
        turnEpoch: state.turnEpoch + 1,
        lastTurnDirection: null,
      };
    }

    case 'CLEAR_PENDING_EDITION_ADVANCE': {
      if (!state.pendingAdvanceEditionIndex && state.pendingAdvanceEditionIndex !== 0) {
        return state;
      }
      return {
        ...state,
        pendingAdvanceEditionIndex: null,
      };
    }

    case 'SET_PARTICIPANT_STATUS': {
      const index = state.participants.findIndex(
        (p) => p.id === action.participantId,
      );
      if (index < 0) {
        return state;
      }
      const target = state.participants[index];
      if ((target.documentStatus ?? 'ready') === action.status) {
        return state;
      }
      const nextParticipants = state.participants.slice();
      nextParticipants[index] = {
        ...target,
        documentStatus: action.status,
      };
      const nextVotes =
        action.status === 'downloading'
          ? {
              ...state.votes,
              [action.participantId]: null,
            }
          : state.votes;

      const updated: SharedRoomState = {
        ...state,
        participants: nextParticipants,
        votes: nextVotes,
      };
      return action.status === 'downloading'
        ? resolveUnanimousTurn(updated)
        : updated;
    }

    case 'TOGGLE_VOTE': {
      if (state.readingMode !== 'page' || state.totalPages <= 0) {
        return state;
      }
      const voter = state.participants.find(
        (p) => p.id === action.participantId,
      );
      if (!voter || voter.documentStatus === 'downloading') {
        return state;
      }
      if (!canMoveInDirection(state, action.direction)) {
        return state;
      }

      const previousVote = state.votes[action.participantId] ?? null;
      const nextVote: VoteDirection | null =
        previousVote === action.direction ? null : action.direction;

      const updated: SharedRoomState = {
        ...state,
        votes: {
          ...state.votes,
          [action.participantId]: nextVote,
        },
      };

      return resolveUnanimousTurn(updated);
    }

    case 'CLEAR_VOTE': {
      if (!(action.participantId in state.votes)) {
        return state;
      }
      if (state.votes[action.participantId] === null) {
        return state;
      }
      return {
        ...state,
        votes: {
          ...state.votes,
          [action.participantId]: null,
        },
      };
    }

    case 'SET_MODE': {
      if (state.readingMode === action.mode) {
        return state;
      }
      return {
        ...state,
        readingMode: action.mode,
        votes: createClearedVotes(state.participants),
      };
    }

    case 'JUMP_TO_PAGE': {
      if (state.totalPages <= 0) {
        return {
          ...state,
          readingMode: 'page',
          votes: createClearedVotes(state.participants),
        };
      }
      const clampedPage = Math.min(
        Math.max(Math.round(action.page), 1),
        state.totalPages,
      );
      const changed = clampedPage !== state.currentPage;
      return {
        ...state,
        currentPage: clampedPage,
        readingMode: 'page',
        votes: createClearedVotes(state.participants),
        turnEpoch: changed ? state.turnEpoch + 1 : state.turnEpoch,
        lastTurnDirection: null,
        pendingAdvanceEditionIndex: null,
      };
    }

    case 'ADD_PARTICIPANT': {
      const existingIndex = state.participants.findIndex(
        (p) => p.id === action.participant.id,
      );
      if (existingIndex >= 0) {
        const nextParticipants = state.participants.slice();
        nextParticipants[existingIndex] = {
          ...nextParticipants[existingIndex],
          nickname: action.participant.nickname,
          ...(action.participant.documentStatus
            ? { documentStatus: action.participant.documentStatus }
            : {}),
        };
        return {
          ...state,
          participants: nextParticipants,
        };
      }

      const normalizedParticipant: Participant = {
        ...action.participant,
        documentStatus: action.participant.documentStatus ?? 'ready',
      };

      return {
        ...state,
        participants: [...state.participants, normalizedParticipant],
        votes: {
          ...state.votes,
          [normalizedParticipant.id]: null,
        },
      };
    }

    case 'REMOVE_PARTICIPANT': {
      const remaining = state.participants.filter(
        (p) => p.id !== action.participantId,
      );
      if (remaining.length === state.participants.length) {
        return state;
      }
      const nextVotes: Record<string, VoteDirection | null> = {};
      for (const participant of remaining) {
        nextVotes[participant.id] = state.votes[participant.id] ?? null;
      }
      const updated: SharedRoomState = {
        ...state,
        participants: remaining,
        votes: nextVotes,
      };
      return resolveUnanimousTurn(updated);
    }
  }
}

export function formatVoterNames(voters: VoterInfo[], maxNames = 2): string {
  if (voters.length === 0) return '';
  // Coloca o usuário local primeiro quando houver múltiplos votantes ("Você e Ana")
  const ordered =
    voters.length > 1
      ? [...voters].sort((a, b) => Number(b.isLocal) - Number(a.isLocal))
      : voters;
  const labels = ordered.map((v) =>
    v.isLocal ? 'Você' : v.nickname.trim() || 'Leitor',
  );
  if (labels.length === 1) return labels[0];
  if (labels.length <= maxNames) {
    return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`;
  }
  const shown = labels.slice(0, Math.max(1, maxNames));
  const extra = labels.length - shown.length;
  return `${shown.join(', ')} +${extra}`;
}

export function getVotingSummary(
  state: SharedRoomState,
  localPeerId: string,
): VotingSummary {
  const eligible = getEligibleVoters(state.participants);
  let nextVotes = 0;
  let prevVotes = 0;
  const nextVoters: VoterInfo[] = [];
  const prevVoters: VoterInfo[] = [];

  for (const participant of eligible) {
    const vote = state.votes[participant.id];
    const info: VoterInfo = {
      id: participant.id,
      nickname: participant.nickname,
      isLocal: participant.id === localPeerId,
    };
    if (vote === 'next') {
      nextVotes += 1;
      nextVoters.push(info);
    }
    if (vote === 'prev') {
      prevVotes += 1;
      prevVoters.push(info);
    }
  }

  const isSplit = nextVotes > 0 && prevVotes > 0;
  let leadingDirection: VoteDirection | null = null;
  let leadingCount = 0;

  if (!isSplit) {
    if (nextVotes > 0) {
      leadingDirection = 'next';
      leadingCount = nextVotes;
    } else if (prevVotes > 0) {
      leadingDirection = 'prev';
      leadingCount = prevVotes;
    }
  }

  const localParticipant = state.participants.find((p) => p.id === localPeerId);
  const localEligible = localParticipant?.documentStatus !== 'downloading';
  const nextEditionAvailable = hasNextEdition(state);
  const onLastPage = state.totalPages > 0 && state.currentPage >= state.totalPages;

  return {
    participantCount: eligible.length,
    downloadingCount: state.participants.length - eligible.length,
    nextVotes,
    prevVotes,
    nextVoters,
    prevVoters,
    localVote: localEligible ? state.votes[localPeerId] ?? null : null,
    isSplit,
    canVotePrev: localEligible && state.totalPages > 0 && state.currentPage > 1,
    canVoteNext:
      localEligible &&
      state.totalPages > 0 &&
      (state.currentPage < state.totalPages || nextEditionAvailable),
    hasNextEdition: nextEditionAvailable,
    isNextEditionVote: onLastPage && nextEditionAvailable,
    leadingDirection,
    leadingCount,
  };
}
