import { describe, expect, it } from 'vitest';
import type { ActiveDocumentMeta, Participant } from '@/types/room';
import {
  createInitialRoomState,
  formatVoterNames,
  getVotingSummary,
  roomStateReducer,
} from '@/utils/votingMachine';

const HOST: Participant = {
  id: 'host-1',
  nickname: 'Mara',
  isHost: true,
  connectedAt: 1000,
};

const GUEST: Participant = {
  id: 'guest-2',
  nickname: 'Tomás',
  isHost: false,
  connectedAt: 2000,
};

const DOC: ActiveDocumentMeta = {
  id: 'doc-1',
  name: 'exemplo.cbz',
  format: 'cbz',
  mimeType: 'application/vnd.comicbook+zip',
  sizeBytes: 1024,
  totalPages: 5,
};

describe('votingMachine', () => {
  it('advances and rewinds immediately with a single reader', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-1234', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    expect(state.currentPage).toBe(1);

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(2);
    expect(state.votes[HOST.id]).toBeNull();
    expect(state.lastTurnDirection).toBe('next');

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'prev',
    });
    expect(state.currentPage).toBe(1);
    expect(state.lastTurnDirection).toBe('prev');
  });

  it('requires unanimity between two readers and resets votes on turn', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });

    // 1/2 vote does not turn page
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(1);
    let summary = getVotingSummary(state, HOST.id);
    expect(summary.nextVotes).toBe(1);
    expect(summary.participantCount).toBe(2);
    expect(summary.leadingDirection).toBe('next');

    const prevEpoch = state.turnEpoch;

    // 2/2 unanimous turns page and clears votes
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: GUEST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(2);
    expect(state.turnEpoch).toBe(prevEpoch + 1);
    expect(state.votes[HOST.id]).toBeNull();
    expect(state.votes[GUEST.id]).toBeNull();

    summary = getVotingSummary(state, HOST.id);
    expect(summary.nextVotes).toBe(0);
    expect(summary.prevVotes).toBe(0);
  });

  it('cancels own vote when tapping the same edge again and switches on opposite edge', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, { type: 'JUMP_TO_PAGE', page: 3 });

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.votes[HOST.id]).toBe('next');

    // Re-tap cancels vote
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.votes[HOST.id]).toBeNull();

    // Opposite edge switches direction cleanly
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'prev',
    });
    expect(state.votes[HOST.id]).toBe('prev');
  });

  it('reports split vote when participants disagree', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, { type: 'JUMP_TO_PAGE', page: 2 });

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: GUEST.id,
      direction: 'prev',
    });

    const summary = getVotingSummary(state, HOST.id);
    expect(state.currentPage).toBe(2);
    expect(summary.isSplit).toBe(true);
    expect(summary.nextVotes).toBe(1);
    expect(summary.prevVotes).toBe(1);
  });

  it('blocks prev on page 1 and next on the last page', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'prev',
    });
    expect(state.currentPage).toBe(1);
    expect(state.votes[HOST.id]).toBeNull();

    state = roomStateReducer(state, { type: 'JUMP_TO_PAGE', page: 5 });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(5);
    expect(state.votes[HOST.id]).toBeNull();
  });

  it('re-evaluates unanimity dynamically when a participant disconnects', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });

    // Host votes next (1/2)
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(1);

    // Guest disconnects -> Host is now 1/1 unanimous -> page turns immediately!
    state = roomStateReducer(state, {
      type: 'REMOVE_PARTICIPANT',
      participantId: GUEST.id,
    });
    expect(state.participants).toHaveLength(1);
    expect(state.currentPage).toBe(2);
    expect(state.votes[HOST.id]).toBeNull();
  });

  it('raises quorum immediately when a new participant joins mid-vote', () => {
    const guest3: Participant = {
      id: 'guest-3',
      nickname: 'Leo',
      isHost: false,
      connectedAt: 3000,
    };
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: guest3 });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: GUEST.id,
      direction: 'next',
    });

    // 2/3 agreed, must NOT turn yet
    expect(state.currentPage).toBe(1);
    expect(getVotingSummary(state, HOST.id).nextVotes).toBe(2);
    expect(getVotingSummary(state, HOST.id).participantCount).toBe(3);
  });

  it('clears votes in scroll mode, ignores votes while scrolling, and clamps jumpToPage', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });

    state = roomStateReducer(state, { type: 'SET_MODE', mode: 'scroll' });
    expect(state.readingMode).toBe('scroll');
    expect(state.votes[HOST.id]).toBeNull();

    // Ignored during scroll mode
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.votes[HOST.id]).toBeNull();

    // Jump clamps & locks back into page mode
    state = roomStateReducer(state, { type: 'JUMP_TO_PAGE', page: 99 });
    expect(state.currentPage).toBe(5);
    expect(state.readingMode).toBe('page');
  });

  it('clears an active vote cleanly via CLEAR_VOTE (Escape shortcut)', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });

    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.votes[HOST.id]).toBe('next');

    state = roomStateReducer(state, {
      type: 'CLEAR_VOTE',
      participantId: HOST.id,
    });
    expect(state.votes[HOST.id]).toBeNull();
    expect(getVotingSummary(state, HOST.id).nextVotes).toBe(0);
    expect(state.currentPage).toBe(1);
  });

  it('excludes downloading participants from quorum and blocks their votes until ready', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-4821', host: HOST });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: { ...DOC, source: 'drive', driveFileId: 'drive-id-123' },
      initialGuestStatus: 'downloading',
    });

    expect(state.participants.find((p) => p.id === HOST.id)?.documentStatus).toBe('ready');
    expect(state.participants.find((p) => p.id === GUEST.id)?.documentStatus).toBe(
      'downloading',
    );

    const summaryDuringDownload = getVotingSummary(state, HOST.id);
    expect(summaryDuringDownload.participantCount).toBe(1);
    expect(summaryDuringDownload.downloadingCount).toBe(1);
    expect(getVotingSummary(state, GUEST.id).canVoteNext).toBe(false);

    // Guest vote ignored while downloading
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: GUEST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(1);

    // Host alone is 1/1 eligible -> page advances immediately
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(2);

    // Once guest finishes downloading, quorum expands to 2
    state = roomStateReducer(state, {
      type: 'SET_PARTICIPANT_STATUS',
      participantId: GUEST.id,
      status: 'ready',
    });
    expect(getVotingSummary(state, HOST.id).participantCount).toBe(2);
    expect(getVotingSummary(state, HOST.id).downloadingCount).toBe(0);

    // Now Host voting alone stays at 1/2
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.currentPage).toBe(2);
    expect(getVotingSummary(state, HOST.id).nextVotes).toBe(1);
  });

  it('respects and clamps initialPage when setting a document', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-2222', host: HOST });
    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: DOC,
      initialPage: 3,
    });
    expect(state.currentPage).toBe(3);

    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: DOC,
      initialPage: 99,
    });
    expect(state.currentPage).toBe(5);

    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: DOC,
      initialPage: 0,
    });
    expect(state.currentPage).toBe(1);
  });

  it('requests next edition on unanimous next vote at last page when playlist has more editions', () => {
    let state = createInitialRoomState({ roomCode: 'DUO-3333', host: HOST });
    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: DOC,
      sourceType: 'local-sync',
      playlist: [{ name: 'Ed 1.pdf' }, { name: 'Ed 2.pdf' }],
      activeEditionIndex: 0,
      initialPage: 5,
    });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });

    let summary = getVotingSummary(state, HOST.id);
    expect(summary.hasNextEdition).toBe(true);
    expect(summary.isNextEditionVote).toBe(true);
    expect(summary.canVoteNext).toBe(true);

    // 1/2 vote holds on page 5
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: HOST.id,
      direction: 'next',
    });
    expect(state.pendingAdvanceEditionIndex).toBeNull();

    // 2/2 unanimous vote schedules edition 1
    state = roomStateReducer(state, {
      type: 'TOGGLE_VOTE',
      participantId: GUEST.id,
      direction: 'next',
    });
    expect(state.pendingAdvanceEditionIndex).toBe(1);
    expect(state.votes[HOST.id]).toBeNull();
    expect(state.votes[GUEST.id]).toBeNull();

    state = roomStateReducer(state, { type: 'CLEAR_PENDING_EDITION_ADVANCE' });
    expect(state.pendingAdvanceEditionIndex).toBeNull();

    // On final edition last page, voting next is blocked
    state = roomStateReducer(state, {
      type: 'SET_DOCUMENT',
      document: DOC,
      activeEditionIndex: 1,
      initialPage: 5,
    });
    summary = getVotingSummary(state, HOST.id);
    expect(summary.hasNextEdition).toBe(false);
    expect(summary.canVoteNext).toBe(false);
  });

  it('populates nextVoters and prevVoters with isLocal, separates split votes, excludes downloading, and clears after turn', () => {
    const guest3: Participant = {
      id: 'guest-3',
      nickname: 'Ana',
      isHost: false,
      connectedAt: 3000,
    };
    let state = createInitialRoomState({ roomCode: 'DUO-4444', host: HOST });
    state = roomStateReducer(state, { type: 'SET_DOCUMENT', document: DOC, initialPage: 2 });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: GUEST });
    state = roomStateReducer(state, { type: 'ADD_PARTICIPANT', participant: guest3 });

    // Host votes next, Guest votes prev
    state = roomStateReducer(state, { type: 'TOGGLE_VOTE', participantId: HOST.id, direction: 'next' });
    state = roomStateReducer(state, { type: 'TOGGLE_VOTE', participantId: GUEST.id, direction: 'prev' });

    const splitSummary = getVotingSummary(state, HOST.id);
    expect(splitSummary.nextVoters).toEqual([
      { id: HOST.id, nickname: 'Mara', isLocal: true },
    ]);
    expect(splitSummary.prevVoters).toEqual([
      { id: GUEST.id, nickname: 'Tomás', isLocal: false },
    ]);

    // Downloading participant is excluded from voter list
    state = roomStateReducer(state, {
      type: 'SET_PARTICIPANT_STATUS',
      participantId: GUEST.id,
      status: 'downloading',
    });
    const downloadingSummary = getVotingSummary(state, HOST.id);
    expect(downloadingSummary.prevVoters).toEqual([]);
    expect(downloadingSummary.nextVoters).toEqual([
      { id: HOST.id, nickname: 'Mara', isLocal: true },
    ]);

    // Unanimous turn clears voter lists
    state = roomStateReducer(state, { type: 'TOGGLE_VOTE', participantId: guest3.id, direction: 'next' });
    expect(state.currentPage).toBe(3);
    const afterTurn = getVotingSummary(state, HOST.id);
    expect(afterTurn.nextVoters).toEqual([]);
    expect(afterTurn.prevVoters).toEqual([]);
  });

  it('formats voter names cleanly for 0, 1, 2, and 3+ voters with local user first', () => {
    expect(formatVoterNames([])).toBe('');
    expect(formatVoterNames([{ id: '1', nickname: 'Ana', isLocal: false }])).toBe('Ana');
    expect(formatVoterNames([{ id: '1', nickname: 'Mara', isLocal: true }])).toBe('Você');
    expect(
      formatVoterNames([
        { id: '2', nickname: 'Tomás', isLocal: false },
        { id: '1', nickname: 'Mara', isLocal: true },
      ]),
    ).toBe('Você e Tomás');
    expect(
      formatVoterNames(
        [
          { id: '2', nickname: 'Ana', isLocal: false },
          { id: '3', nickname: 'Bia', isLocal: false },
          { id: '1', nickname: 'Mara', isLocal: true },
        ],
        2,
      ),
    ).toBe('Você, Ana +1');
    expect(
      formatVoterNames(
        [
          { id: '2', nickname: 'Ana', isLocal: false },
          { id: '3', nickname: 'Bia', isLocal: false },
          { id: '4', nickname: 'Leo', isLocal: false },
        ],
        1,
      ),
    ).toBe('Ana +2');
  });
});
