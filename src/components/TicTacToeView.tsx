import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Eye,
  Link2,
  LogOut,
  QrCode,
  RotateCcw,
  Users,
  UsersRound,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  applyTttMove,
  createEmptyBoard,
  getWinLineCoords,
  oppositeMark,
  pickBotMove,
  playTttSound,
} from '../game/ticTacToe';
import type {
  PeerInfo,
  TttCell,
  TttDifficulty,
  TttIncomingInvite,
  TttLiveGame,
  TttMark,
  TttMode,
  TttOutgoingInvite,
  TttP2PGame,
  TttVariant,
} from '../types';
import { getAvatarTone, getInitials } from '../utils';

const MUTE_KEY = 'p2pmesh_ttt_mute';

interface LocalMatchState {
  board: TttCell[];
  queues: { X: number[]; O: number[] };
  turn: TttMark;
  winner: TttMark | 'draw' | null;
  winLine: number[] | null;
  round: number;
  scores: { X: number; O: number; draws: number };
}

function createLocalMatch(): LocalMatchState {
  return {
    board: createEmptyBoard(),
    queues: { X: [], O: [] },
    turn: 'X',
    winner: null,
    winLine: null,
    round: 1,
    scores: { X: 0, O: 0, draws: 0 },
  };
}

function resetLocalRound(prev: LocalMatchState, incrementRound: boolean): LocalMatchState {
  return {
    ...prev,
    board: createEmptyBoard(),
    queues: { X: [], O: [] },
    turn: 'X',
    winner: null,
    winLine: null,
    round: incrementRound ? prev.round + 1 : prev.round,
  };
}

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage restriction
  }
}

function MarkGlyph({ mark, className = '' }: { mark: TttMark; className?: string }) {
  if (mark === 'X') {
    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className={`text-[var(--m3-on-surface)] ${className}`}
      >
        <line x1="15" y1="15" x2="49" y2="49" stroke="currentColor" strokeWidth="8.5" strokeLinecap="round" />
        <line x1="49" y1="15" x2="15" y2="49" stroke="currentColor" strokeWidth="8.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`text-[var(--m3-primary)] ${className}`}
    >
      <circle cx="32" cy="32" r="18" stroke="currentColor" strokeWidth="8.5" />
    </svg>
  );
}

interface TicTacToeViewProps {
  visible: boolean;
  peers: PeerInfo[];
  copiedInvite: boolean;
  isManualMode?: boolean;
  hasActiveCall: boolean;
  tttGame: TttP2PGame | null;
  tttIncoming: TttIncomingInvite | null;
  tttOutgoing: TttOutgoingInvite | null;
  tttLiveGames: TttLiveGame[];
  onSendInvite: (peerId: string, variant: TttVariant) => void;
  onAcceptInvite: () => void;
  onDeclineInvite: () => void;
  onCancelInvite: () => void;
  onSendMove: (cell: number) => boolean;
  onRequestRematch: () => void;
  onLeaveGame: () => void;
  onCopyInvite: () => void;
}

export function TicTacToeView({
  visible,
  peers,
  copiedInvite,
  isManualMode = false,
  hasActiveCall,
  tttGame,
  tttIncoming,
  tttOutgoing,
  tttLiveGames,
  onSendInvite,
  onAcceptInvite,
  onDeclineInvite,
  onCancelInvite,
  onSendMove,
  onRequestRematch,
  onLeaveGame,
  onCopyInvite,
}: TicTacToeViewProps) {
  const connectedPeers = useMemo(() => peers.filter((p) => p.connected), [peers]);

  const [mode, setMode] = useState<TttMode>(() =>
    tttGame ||
    tttIncoming ||
    tttOutgoing ||
    tttLiveGames.length > 0 ||
    peers.some((p) => p.connected)
      ? 'p2p'
      : 'bot',
  );
  const [variant, setVariant] = useState<TttVariant>('classic');
  const [difficulty, setDifficulty] = useState<TttDifficulty>('medium');
  const [humanMark, setHumanMark] = useState<TttMark>('X');
  const [muted, setMuted] = useState<boolean>(() => loadMuted());
  const [watchedGameId, setWatchedGameId] = useState<string | null>(null);

  const [botState, setBotState] = useState<LocalMatchState>(() => createLocalMatch());
  const [passState, setPassState] = useState<LocalMatchState>(() => createLocalMatch());

  const watchedGame = useMemo<TttLiveGame | null>(() => {
    if (tttGame || tttLiveGames.length === 0) return null;
    if (watchedGameId) {
      const match = tttLiveGames.find((g) => g.gameId === watchedGameId);
      if (match) return match;
    }
    return tttLiveGames[0];
  }, [tttGame, tttLiveGames, watchedGameId]);

  const playingPeerIds = useMemo(() => {
    const ids = new Set<string>();
    tttLiveGames.forEach((g) => {
      ids.add(g.playerXId);
      ids.add(g.playerOId);
    });
    return ids;
  }, [tttLiveGames]);

  const botMark = oppositeMark(humanMark);
  // Selector reflects active own match rules; when spectating it stays free for new invites
  const selectorVariant: TttVariant = mode === 'p2p' && tttGame ? tttGame.variant : variant;
  // Board reflects whichever match is currently displayed (own match, watched live match, or local)
  const boardVariant: TttVariant =
    mode === 'p2p' ? (tttGame?.variant ?? watchedGame?.variant ?? variant) : variant;

  // Auto-switch to Peer mode when a new P2P invite or match starts,
  // or if a peer connects before the user has opened the Game view
  const hasOpenedRef = useRef(visible);
  useEffect(() => {
    if (visible) hasOpenedRef.current = true;
  }, [visible]);

  useEffect(() => {
    if (!hasOpenedRef.current && connectedPeers.length > 0) {
      setMode('p2p');
    }
  }, [connectedPeers.length]);

  const hasP2PActivity = Boolean(tttGame || tttIncoming || tttOutgoing);
  const prevP2PActivityRef = useRef(hasP2PActivity);
  const prevGameIdRef = useRef<string | null>(tttGame?.gameId ?? null);
  useEffect(() => {
    const newActivity = hasP2PActivity && !prevP2PActivityRef.current;
    const newGame = Boolean(tttGame && tttGame.gameId !== prevGameIdRef.current);
    prevP2PActivityRef.current = hasP2PActivity;
    prevGameIdRef.current = tttGame?.gameId ?? null;
    if (newActivity || newGame) {
      setMode('p2p');
    }
  }, [hasP2PActivity, tttGame]);

  // Play sound feedback on P2P moves (including incoming opponent moves)
  const prevP2PSoundRef = useRef<{ gameId: string; round: number; seq: number } | null>(
    tttGame ? { gameId: tttGame.gameId, round: tttGame.round, seq: tttGame.seq } : null,
  );
  useEffect(() => {
    if (!tttGame) {
      prevP2PSoundRef.current = null;
      return;
    }
    const prev = prevP2PSoundRef.current;
    prevP2PSoundRef.current = { gameId: tttGame.gameId, round: tttGame.round, seq: tttGame.seq };
    if (prev && prev.gameId === tttGame.gameId && prev.round === tttGame.round && tttGame.seq > prev.seq) {
      if (tttGame.winner === 'draw') playTttSound('draw', muted);
      else if (tttGame.winner !== null) playTttSound('win', muted);
      else playTttSound(oppositeMark(tttGame.turn), muted);
    }
  }, [tttGame, muted]);

  // Play sound feedback for watched live room games only while viewing them
  const isWatching = mode === 'p2p' && !tttGame && watchedGame !== null;
  const prevWatchSoundRef = useRef<{ gameId: string; round: number; seq: number } | null>(null);
  useEffect(() => {
    if (!isWatching || !watchedGame || !visible) {
      prevWatchSoundRef.current = null;
      return;
    }
    const prev = prevWatchSoundRef.current;
    prevWatchSoundRef.current = {
      gameId: watchedGame.gameId,
      round: watchedGame.round,
      seq: watchedGame.seq,
    };
    if (
      prev &&
      prev.gameId === watchedGame.gameId &&
      prev.round === watchedGame.round &&
      watchedGame.seq > prev.seq
    ) {
      if (watchedGame.winner === 'draw') playTttSound('draw', muted);
      else if (watchedGame.winner !== null) playTttSound('win', muted);
      else playTttSound(oppositeMark(watchedGame.turn), muted);
    }
  }, [isWatching, watchedGame, visible, muted]);

  // Bot turn timer with clean cancellation
  const isBotThinking = mode === 'bot' && botState.winner === null && botState.turn === botMark;
  useEffect(() => {
    if (!isBotThinking) return;
    const timer = setTimeout(() => {
      const move = pickBotMove(botState.board, botState.queues, botMark, variant, difficulty);
      if (move === null) return;
      const res = applyTttMove(botState.board, botState.queues, move, botMark, variant);
      if (!res) return;
      setBotState((prev) => {
        if (prev.winner !== null || prev.turn !== botMark || prev.board[move] !== null) return prev;
        const scores = { ...prev.scores };
        if (res.winner === 'draw') scores.draws += 1;
        else if (res.winner === 'X') scores.X += 1;
        else if (res.winner === 'O') scores.O += 1;
        return {
          ...prev,
          board: res.board,
          queues: res.queues,
          turn: res.nextTurn,
          winner: res.winner,
          winLine: res.winLine,
          scores,
        };
      });
      if (visible) {
        if (res.winner === 'draw') playTttSound('draw', muted);
        else if (res.winner !== null) playTttSound('win', muted);
        else playTttSound(botMark, muted);
      }
    }, 380);
    return () => clearTimeout(timer);
  }, [isBotThinking, botState.board, botState.queues, botMark, variant, difficulty, muted, visible]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      saveMuted(next);
      return next;
    });
  }, []);

  const handleChangeVariant = useCallback((next: TttVariant) => {
    setVariant(next);
    setBotState((prev) => resetLocalRound(prev, false));
    setPassState((prev) => resetLocalRound(prev, false));
  }, []);

  const handleChangeHumanMark = useCallback((next: TttMark) => {
    setHumanMark(next);
    setBotState(createLocalMatch());
  }, []);

  // Derive active board snapshot for rendering
  const activeP2PBoard = tttGame ?? watchedGame;
  const isP2PIdle = mode === 'p2p' && !activeP2PBoard;
  const board: TttCell[] =
    mode === 'p2p'
      ? activeP2PBoard?.board ?? createEmptyBoard()
      : mode === 'bot'
        ? botState.board
        : passState.board;
  const queues =
    mode === 'p2p'
      ? activeP2PBoard?.queues ?? { X: [], O: [] }
      : mode === 'bot'
        ? botState.queues
        : passState.queues;
  const turn: TttMark =
    mode === 'p2p'
      ? activeP2PBoard?.turn ?? 'X'
      : mode === 'bot'
        ? botState.turn
        : passState.turn;
  const winner =
    mode === 'p2p'
      ? activeP2PBoard?.winner ?? null
      : mode === 'bot'
        ? botState.winner
        : passState.winner;
  const winLine =
    mode === 'p2p'
      ? activeP2PBoard?.winLine ?? null
      : mode === 'bot'
        ? botState.winLine
        : passState.winLine;
  const round =
    mode === 'p2p'
      ? activeP2PBoard?.round ?? 1
      : mode === 'bot'
        ? botState.round
        : passState.round;
  const roundKey =
    mode === 'p2p' ? `${activeP2PBoard?.gameId ?? 'idle'}-${round}` : `${mode}-${round}`;

  const canInteract =
    mode === 'p2p'
      ? Boolean(tttGame && tttGame.winner === null && tttGame.turn === tttGame.myMark)
      : mode === 'bot'
        ? botState.winner === null && botState.turn === humanMark
        : passState.winner === null;

  const fadingCell =
    boardVariant === 'infinity' && !isP2PIdle && winner === null && queues[turn].length === 3
      ? queues[turn][0]
      : null;

  const handleCellClick = useCallback(
    (idx: number) => {
      if (!canInteract || board[idx] !== null) return;

      if (mode === 'p2p') {
        onSendMove(idx);
        return;
      }

      if (mode === 'bot') {
        const res = applyTttMove(botState.board, botState.queues, idx, humanMark, variant);
        if (!res) return;
        setBotState((prev) => {
          const scores = { ...prev.scores };
          if (res.winner === 'draw') scores.draws += 1;
          else if (res.winner === 'X') scores.X += 1;
          else if (res.winner === 'O') scores.O += 1;
          return {
            ...prev,
            board: res.board,
            queues: res.queues,
            turn: res.nextTurn,
            winner: res.winner,
            winLine: res.winLine,
            scores,
          };
        });
        if (res.winner === 'draw') playTttSound('draw', muted);
        else if (res.winner !== null) playTttSound('win', muted);
        else playTttSound(humanMark, muted);
        return;
      }

      const activeMark = passState.turn;
      const res = applyTttMove(passState.board, passState.queues, idx, activeMark, variant);
      if (!res) return;
      setPassState((prev) => {
        const scores = { ...prev.scores };
        if (res.winner === 'draw') scores.draws += 1;
        else if (res.winner === 'X') scores.X += 1;
        else if (res.winner === 'O') scores.O += 1;
        return {
          ...prev,
          board: res.board,
          queues: res.queues,
          turn: res.nextTurn,
          winner: res.winner,
          winLine: res.winLine,
          scores,
        };
      });
      if (res.winner === 'draw') playTttSound('draw', muted);
      else if (res.winner !== null) playTttSound('win', muted);
      else playTttSound(activeMark, muted);
    },
    [
      board,
      botState.board,
      botState.queues,
      canInteract,
      humanMark,
      mode,
      muted,
      onSendMove,
      passState.board,
      passState.queues,
      passState.turn,
      variant,
    ],
  );

  // Keyboard shortcuts 1-9 to place marks when board is active and visible
  useEffect(() => {
    if (!visible || !canInteract) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key >= '1' && e.key <= '9') {
        handleCellClick(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, canInteract, handleCellClick]);

  // HUD labels & scores
  let labelX = 'Player X';
  let labelO = 'Player O';
  let scoreX = passState.scores.X;
  let scoreO = passState.scores.O;
  let scoreDraws = passState.scores.draws;

  if (mode === 'p2p') {
    if (tttGame) {
      labelX = tttGame.myMark === 'X' ? 'You' : tttGame.peerName;
      labelO = tttGame.myMark === 'O' ? 'You' : tttGame.peerName;
      scoreX = tttGame.myMark === 'X' ? tttGame.scores.me : tttGame.scores.peer;
      scoreO = tttGame.myMark === 'O' ? tttGame.scores.me : tttGame.scores.peer;
      scoreDraws = tttGame.scores.draws;
    } else if (watchedGame) {
      labelX = watchedGame.playerXName;
      labelO = watchedGame.playerOName;
      scoreX = watchedGame.scores.X;
      scoreO = watchedGame.scores.O;
      scoreDraws = watchedGame.scores.draws;
    } else {
      labelX = 'You';
      labelO = 'Peer';
      scoreX = 0;
      scoreO = 0;
      scoreDraws = 0;
    }
  } else if (mode === 'bot') {
    labelX = humanMark === 'X' ? 'You' : 'Bot';
    labelO = humanMark === 'O' ? 'You' : 'Bot';
    scoreX = botState.scores.X;
    scoreO = botState.scores.O;
    scoreDraws = botState.scores.draws;
  }

  // Explicit status text (never hue-only)
  let statusText = '';
  let statusTone = 'text-[var(--m3-on-surface)]';
  if (mode === 'p2p') {
    if (!tttGame && watchedGame) {
      if (watchedGame.winner === 'draw') {
        statusText = `Watching · Draw · Round ${watchedGame.round}`;
        statusTone = 'text-[var(--m3-on-surface)] font-medium';
      } else if (watchedGame.winner === 'X') {
        statusText = `Watching · ${watchedGame.playerXName} won Round ${watchedGame.round}`;
        statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
      } else if (watchedGame.winner === 'O') {
        statusText = `Watching · ${watchedGame.playerOName} won Round ${watchedGame.round}`;
        statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
      } else {
        const mover =
          watchedGame.turn === 'X' ? watchedGame.playerXName : watchedGame.playerOName;
        statusText = `Watching · ${mover}'s turn (${watchedGame.turn})`;
        statusTone = 'text-[var(--m3-on-surface)] font-medium';
      }
    } else if (!tttGame) {
      if (tttOutgoing) {
        statusText = `Waiting for ${tttOutgoing.peerName} to accept…`;
      } else if (tttIncoming) {
        statusText = `${tttIncoming.peerName} invited you to play`;
      } else {
        statusText = 'Choose a peer to start a match';
      }
      statusTone = 'text-[var(--m3-on-surface-variant)]';
    } else if (tttGame.winner === 'draw') {
      statusText = `Draw · Round ${tttGame.round}`;
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else if (tttGame.winner === tttGame.myMark) {
      statusText = `You won Round ${tttGame.round}`;
      statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
    } else if (tttGame.winner !== null) {
      statusText = `${tttGame.peerName} won Round ${tttGame.round}`;
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else if (tttGame.turn === tttGame.myMark) {
      statusText = `Your turn (${tttGame.myMark})`;
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else {
      statusText = `${tttGame.peerName}'s turn (${tttGame.turn})`;
      statusTone = 'text-[var(--m3-on-surface-variant)]';
    }
  } else if (mode === 'bot') {
    if (botState.winner === 'draw') {
      statusText = 'Draw';
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else if (botState.winner === humanMark) {
      statusText = 'You win';
      statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
    } else if (botState.winner !== null) {
      statusText = 'Bot wins';
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else if (isBotThinking) {
      statusText = 'Bot is thinking…';
      statusTone = 'text-[var(--m3-on-surface-variant)]';
    } else {
      statusText = `Your turn (${humanMark})`;
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    }
  } else {
    if (passState.winner === 'draw') {
      statusText = 'Draw';
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    } else if (passState.winner === 'X') {
      statusText = 'Player X wins';
      statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
    } else if (passState.winner === 'O') {
      statusText = 'Player O wins';
      statusTone = 'text-emerald-700 dark:text-emerald-400 font-medium';
    } else {
      statusText = `Player ${passState.turn}'s turn`;
      statusTone = 'text-[var(--m3-on-surface)] font-medium';
    }
  }

  const activeLocalState = mode === 'bot' ? botState : passState;
  const setActiveLocalState = mode === 'bot' ? setBotState : setPassState;
  const localHasMoves = activeLocalState.board.some((c) => c !== null);
  const localHasScores =
    activeLocalState.scores.X > 0 ||
    activeLocalState.scores.O > 0 ||
    activeLocalState.scores.draws > 0;

  const variantLocked = mode === 'p2p' && Boolean(tttGame || tttOutgoing);
  const opponentPeer = tttGame ? peers.find((p) => p.id === tttGame.peerId) : undefined;
  const ghostMark: TttMark =
    mode === 'p2p' && tttGame ? tttGame.myMark : mode === 'bot' ? humanMark : passState.turn;

  return (
    <section
      aria-label="Tic-Tac-Toe"
      className={
        visible
          ? 'flex-1 min-h-0 overflow-y-auto thin-scroll bg-[var(--m3-surface)]'
          : 'hidden'
      }
    >
      <div
        className={`mx-auto w-full max-w-5xl px-4 pt-5 sm:px-6 sm:pt-8 lg:py-10 min-h-full flex items-start lg:items-center ${
          hasActiveCall ? 'pb-28 sm:pb-24 lg:pb-10' : 'pb-8 sm:pb-10'
        }`}
      >
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Board stage */}
          <div className="lg:col-span-7 w-full max-w-[404px] mx-auto flex flex-col gap-3.5">
            {/* Compact 3-column scoreboard */}
            <div className="m3-elevated rounded-3xl bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] p-1.5 grid grid-cols-3 gap-1">
              <div
                className={`min-w-0 rounded-2xl px-2.5 sm:px-3 py-2 text-center transition-colors ${
                  winner === 'X'
                    ? 'bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/35'
                    : !isP2PIdle && !winner && turn === 'X'
                      ? 'bg-[var(--m3-secondary-container)] ring-1 ring-inset ring-[var(--m3-outline-variant)]'
                      : ''
                }`}
              >
                <div className="min-w-0 flex items-center justify-center gap-1.5 text-xs text-[var(--m3-on-surface-variant)]">
                  <MarkGlyph mark="X" className="h-3 w-3 shrink-0" />
                  <span className="truncate font-medium">{labelX}</span>
                </div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--m3-on-surface)] leading-tight">
                  {scoreX}
                </div>
              </div>

              <div className="min-w-0 rounded-2xl px-2.5 sm:px-3 py-2 text-center">
                <div className="truncate text-xs font-medium text-[var(--m3-on-surface-variant)]">
                  {boardVariant === 'infinity' ? 'Round' : 'Draws'}
                </div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--m3-on-surface)] leading-tight">
                  {boardVariant === 'infinity' ? round : scoreDraws}
                </div>
              </div>

              <div
                className={`min-w-0 rounded-2xl px-2.5 sm:px-3 py-2 text-center transition-colors ${
                  winner === 'O'
                    ? 'bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/35'
                    : !isP2PIdle && !winner && turn === 'O'
                      ? 'bg-[var(--m3-primary-container)] ring-1 ring-inset ring-[var(--m3-primary)]/35'
                      : ''
                }`}
              >
                <div className="min-w-0 flex items-center justify-center gap-1.5 text-xs text-[var(--m3-on-surface-variant)]">
                  <MarkGlyph mark="O" className="h-3 w-3 shrink-0" />
                  <span className="truncate font-medium">{labelO}</span>
                </div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--m3-on-surface)] leading-tight">
                  {scoreO}
                </div>
              </div>
            </div>

            {/* Turn / outcome line */}
            <div className="min-h-[24px] flex items-center justify-center gap-2 text-sm text-center" aria-live="polite">
              {!isP2PIdle && !winner && (
                <MarkGlyph mark={turn} className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className={statusTone}>{statusText}</span>
              {fadingCell !== null && (
                <span className="text-xs text-[var(--m3-on-surface-variant)]">· oldest fades</span>
              )}
            </div>

            {/* 3x3 tactile board */}
            <div
              className={`m3-elevated w-full aspect-square rounded-3xl bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] p-3 sm:p-3.5 transition-opacity ${
                isP2PIdle ? 'opacity-65' : 'opacity-100'
              }`}
            >
              <div
                role="group"
                aria-label="Tic-Tac-Toe board"
                className="relative w-full h-full"
              >
                <div className="grid grid-cols-3 grid-rows-3 gap-2.5 sm:gap-3 w-full h-full">
                  {board.map((cell, idx) => {
                    const row = Math.floor(idx / 3) + 1;
                    const col = (idx % 3) + 1;
                    const isWinCell = Boolean(winLine?.includes(idx));
                    const isFading = fadingCell === idx;
                    const isDimmed = Boolean(winner && winner !== 'draw' && cell && !isWinCell);
                    const isPlayable = canInteract && cell === null;

                    const cellLabel = `Row ${row}, column ${col}, ${
                      cell ? cell : 'empty'
                    }${isFading ? ', fades on next move' : ''}`;

                    return (
                      <button
                        key={idx}
                        type="button"
                        aria-label={cellLabel}
                        disabled={!isPlayable}
                        onClick={() => handleCellClick(idx)}
                        className={`group relative grid place-items-center rounded-2xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--m3-primary)] ${
                          isWinCell
                            ? 'bg-emerald-500/[0.1] border-emerald-500/45 cursor-default'
                            : isFading
                              ? 'border-dashed border-[var(--m3-outline)] bg-[var(--m3-surface-container)] cursor-default'
                              : cell
                                ? 'bg-[var(--m3-surface-card)] border-[var(--m3-outline-variant)] cursor-default'
                                : isPlayable
                                  ? 'm3-state bg-[var(--m3-surface-low)] border-[var(--m3-outline-variant)] hover:border-[var(--m3-primary)]/45 cursor-pointer'
                                  : 'bg-[var(--m3-surface-low)]/75 border-[var(--m3-outline-variant)]/60 cursor-default'
                        }`}
                      >
                        {cell ? (
                          <span
                            key={`${roundKey}-${idx}-${cell}`}
                            className="grid place-items-center w-full h-full animate-mark-pop"
                          >
                            <MarkGlyph
                              mark={cell}
                              className={`w-[50%] h-[50%] transition-[transform,opacity] duration-200 ${
                                isFading
                                  ? 'opacity-40 scale-90'
                                  : isDimmed
                                    ? 'opacity-35'
                                    : 'opacity-100'
                              }`}
                            />
                          </span>
                        ) : isPlayable ? (
                          <MarkGlyph
                            mark={ghostMark}
                            className="w-[46%] h-[46%] opacity-0 group-hover:opacity-20 group-focus-visible:opacity-20 transition-opacity"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {winLine && (
                  <svg
                    viewBox="0 0 300 300"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 w-full h-full animate-fade-in"
                  >
                    <line
                      {...getWinLineCoords(winLine)}
                      stroke="currentColor"
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      className="text-emerald-600/85 dark:text-emerald-400/90"
                    />
                  </svg>
                )}
              </div>
            </div>

            {/* Action row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {mode === 'p2p' ? (
                  tttGame ? (
                    <>
                      {tttGame.winner !== null && (
                        <button
                          type="button"
                          disabled={tttGame.rematchMe}
                          onClick={onRequestRematch}
                          className={`h-9 px-3.5 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default whitespace-nowrap ${
                            tttGame.rematchPeer && !tttGame.rematchMe
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                              : 'm3-fab'
                          }`}
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>
                            {tttGame.rematchMe
                              ? 'Waiting for rematch…'
                              : tttGame.rematchPeer
                                ? 'Accept rematch'
                                : 'Rematch'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onLeaveGame}
                        className="m3-state h-9 px-3 rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <LogOut className="h-3.5 w-3.5" strokeWidth={1.85} />
                        <span>Leave match</span>
                      </button>
                    </>
                  ) : watchedGame ? (
                    <span className="inline-flex items-center gap-2 text-xs font-medium text-[var(--m3-on-surface)]">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                      <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--m3-on-surface-variant)]" strokeWidth={1.85} />
                      <span>
                        Watching live · {watchedGame.variant === 'infinity' ? 'Infinity' : 'Classic'}
                      </span>
                    </span>
                  ) : (
                    <span className="text-xs text-[var(--m3-on-surface-variant)]">
                      Peer matches are visible to everyone in the room
                    </span>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={activeLocalState.winner === null && !localHasMoves}
                      onClick={() =>
                        setActiveLocalState((prev) =>
                          resetLocalRound(prev, prev.winner !== null),
                        )
                      }
                      className={`h-9 px-3.5 rounded-2xl text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap ${
                        activeLocalState.winner !== null
                          ? 'm3-fab font-semibold'
                          : 'm3-state border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] font-medium'
                      }`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>{activeLocalState.winner !== null ? 'Play again' : 'Restart'}</span>
                    </button>
                    {localHasScores && (
                      <button
                        type="button"
                        onClick={() => setActiveLocalState(createLocalMatch())}
                        className="m3-state h-9 px-3 rounded-2xl text-xs font-medium text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer whitespace-nowrap"
                      >
                        Reset scores
                      </button>
                    )}
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute game sounds' : 'Mute game sounds'}
                title={muted ? 'Unmute sounds' : 'Mute sounds'}
                className="m3-state grid h-9 w-9 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4" strokeWidth={1.8} />
                ) : (
                  <Volume2 className="h-4 w-4" strokeWidth={1.8} />
                )}
              </button>
            </div>

            {canInteract && (
              <p className="hidden sm:block text-center text-[11px] text-[var(--m3-on-surface-variant)]">
                Press keys 1–9 to place a mark
              </p>
            )}
          </div>

          {/* Match setup & peers panel */}
          <aside className="m3-elevated lg:col-span-5 w-full max-w-[404px] lg:max-w-none mx-auto rounded-3xl bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] divide-y divide-[var(--m3-outline-variant)]">
            {/* Mode & rules */}
            <div className="p-4 sm:p-5 space-y-4">
              <div>
                <div className="mb-1.5 text-xs font-medium text-[var(--m3-on-surface-variant)]">
                  Mode
                </div>
                <div
                  role="tablist"
                  aria-label="Game mode"
                  className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-1"
                >
                  {(
                    [
                      { id: 'p2p', label: 'Peer', Icon: Users },
                      { id: 'bot', label: 'Bot', Icon: Cpu },
                      { id: 'local', label: 'Local', Icon: UsersRound },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = mode === id;
                    const showDot =
                      id === 'p2p' && !active && (hasP2PActivity || tttLiveGames.length > 0);
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setMode(id)}
                        className={`relative h-9 rounded-xl px-2 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-2xs'
                            : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                        <span>{label}</span>
                        {showDot && (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              tttIncoming ? 'bg-[var(--m3-primary)]' : 'bg-emerald-500'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Rules</span>
                  {variantLocked && (
                    <span className="text-[11px] text-[var(--m3-on-surface-variant)]">
                      Locked during match
                    </span>
                  )}
                </div>
                <div
                  role="tablist"
                  aria-label="Game rules"
                  className={`grid grid-cols-2 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-1 ${
                    variantLocked ? 'opacity-65' : ''
                  }`}
                >
                  {(
                    [
                      { id: 'classic', label: 'Classic' },
                      { id: 'infinity', label: 'Infinity' },
                    ] as const
                  ).map(({ id, label }) => {
                    const active = selectorVariant === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        disabled={variantLocked}
                        onClick={() => handleChangeVariant(id)}
                        className={`h-9 rounded-xl px-2.5 text-xs transition-colors cursor-pointer disabled:cursor-default ${
                          active
                            ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-2xs'
                            : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                  {selectorVariant === 'infinity'
                    ? 'Each player keeps up to three marks. Placing a fourth clears your oldest mark — no draws.'
                    : 'First player to line up three marks across a row, column, or diagonal wins.'}
                </p>
              </div>
            </div>

            {/* Contextual setup */}
            <div className="p-4 sm:p-5 space-y-3.5">
              {mode === 'p2p' && (
                <>
                  {tttIncoming && (
                    <div className="rounded-2xl border border-[var(--m3-primary)]/40 bg-[var(--m3-primary-container)]/50 p-3 flex flex-wrap min-[380px]:flex-nowrap items-center gap-3">
                      <div
                        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(tttIncoming.peerId)}`}
                      >
                        {getInitials(tttIncoming.peerName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-[var(--m3-on-surface)]">
                          {tttIncoming.peerName}
                        </div>
                        <div className="text-xs text-[var(--m3-on-surface-variant)]">
                          Invited you · {tttIncoming.variant === 'infinity' ? 'Infinity' : 'Classic'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 ml-auto shrink-0">
                        <button
                          type="button"
                          onClick={onDeclineInvite}
                          aria-label="Decline invite"
                          className="m3-state grid h-8 w-8 place-items-center rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                        <button
                          type="button"
                          onClick={onAcceptInvite}
                          className="m3-fab h-8 px-3 rounded-xl text-xs font-semibold cursor-pointer"
                        >
                          Accept
                        </button>
                      </div>
                    </div>
                  )}

                  {tttGame ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[var(--m3-on-surface-variant)]">
                          Active match
                        </span>
                        <span className="font-mono text-xs tabular-nums text-[var(--m3-on-surface-variant)]">
                          Round {tttGame.round}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-3">
                        <div
                          className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(tttGame.peerId)}`}
                        >
                          {getInitials(tttGame.peerName)}
                          <span
                            className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--m3-surface-low)] ${
                              opponentPeer?.connected ? 'bg-emerald-500' : 'bg-zinc-400'
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-[var(--m3-on-surface)]">
                            {tttGame.peerName}
                          </div>
                          <div className="text-xs text-[var(--m3-on-surface-variant)]">
                            You are {tttGame.myMark} · {tttGame.peerName} is{' '}
                            {oppositeMark(tttGame.myMark)}
                          </div>
                        </div>
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                        Everyone in this room can watch this match live. Moves sync directly over WebRTC and X and O swap on rematch.
                      </p>
                    </div>
                  ) : (
                    <>
                      {tttOutgoing && (
                        <div className="rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-3 flex flex-wrap min-[380px]:flex-nowrap items-center gap-3">
                          <div
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(tttOutgoing.peerId)}`}
                          >
                            {getInitials(tttOutgoing.peerName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-[var(--m3-on-surface)]">
                              {tttOutgoing.peerName}
                            </div>
                            <div className="text-xs text-[var(--m3-on-surface-variant)]">
                              Waiting · {tttOutgoing.variant === 'infinity' ? 'Infinity' : 'Classic'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={onCancelInvite}
                            className="m3-state h-8 px-2.5 ml-auto rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-xs font-medium cursor-pointer shrink-0"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {tttLiveGames.length > 0 && (
                        <div>
                          <div className="mb-2 flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface-variant)]">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                              <span>Live in room</span>
                            </span>
                            <span className="font-mono text-xs tabular-nums text-[var(--m3-on-surface-variant)]">
                              {tttLiveGames.length}
                            </span>
                          </div>
                          <div className="max-h-40 overflow-y-auto thin-scroll space-y-1.5">
                            {tttLiveGames.map((live) => {
                              const isSelected = watchedGame?.gameId === live.gameId;
                              return (
                                <button
                                  key={live.gameId}
                                  type="button"
                                  onClick={() => setWatchedGameId(live.gameId)}
                                  className={`m3-state w-full flex items-center justify-between gap-2.5 rounded-2xl px-3 py-2 text-left border cursor-pointer ${
                                    isSelected
                                      ? 'bg-emerald-500/[0.09] border-emerald-500/35'
                                      : 'bg-[var(--m3-surface-low)] border-[var(--m3-outline-variant)]'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[13px] font-medium text-[var(--m3-on-surface)] leading-tight">
                                      {live.playerXName} vs {live.playerOName}
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-[var(--m3-on-surface-variant)] tabular-nums">
                                      {live.variant === 'infinity' ? 'Infinity' : 'Classic'} · R{live.round} · {live.scores.X}–{live.scores.O}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-xs font-medium shrink-0 inline-flex items-center gap-1 ${
                                      isSelected
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-[var(--m3-on-surface-variant)]'
                                    }`}
                                  >
                                    <Eye className="h-3.5 w-3.5" strokeWidth={1.85} />
                                    <span>{isSelected ? 'Watching' : 'Watch'}</span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-medium text-[var(--m3-on-surface-variant)]">
                            Connected peers
                          </span>
                          <span className="font-mono text-xs tabular-nums text-[var(--m3-on-surface-variant)]">
                            {connectedPeers.length}
                          </span>
                        </div>

                        {connectedPeers.length === 0 ? (
                          <div className="rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-3.5 space-y-3">
                            <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                              {isManualMode
                                ? 'No connected peers yet. Pair directly via QR or code to play live, or practice against the local bot.'
                                : 'No connected peers in this room yet. Share the invite link to play live, or practice against the local bot.'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={onCopyInvite}
                                className="m3-fab h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {isManualMode ? (
                                  <QrCode className="h-3.5 w-3.5" strokeWidth={1.85} />
                                ) : copiedInvite ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                                ) : (
                                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                                )}
                                <span>
                                  {isManualMode
                                    ? 'Pair peer'
                                    : copiedInvite
                                      ? 'Copied'
                                      : 'Copy invite link'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setMode('bot')}
                                className="m3-state h-8 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-xs font-medium cursor-pointer"
                              >
                                Play vs Bot
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="max-h-56 overflow-y-auto thin-scroll space-y-1.5">
                            {connectedPeers.map((peer) => {
                              const isInvited = tttOutgoing?.peerId === peer.id;
                              const isPlaying = playingPeerIds.has(peer.id);
                              return (
                                <div
                                  key={peer.id}
                                  className="flex items-center gap-2.5 rounded-2xl px-2.5 py-2 bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)]"
                                >
                                  <div
                                    className={`relative grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(peer.id)}`}
                                  >
                                    {getInitials(peer.name)}
                                    <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-[var(--m3-surface-low)]" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[13px] font-medium text-[var(--m3-on-surface)] leading-tight">
                                      {peer.name}
                                    </div>
                                    <div className="text-[11px] text-[var(--m3-on-surface-variant)] tabular-nums">
                                      {isPlaying
                                        ? peer.rtt !== null
                                          ? `Playing · ${peer.rtt} ms`
                                          : 'Playing'
                                        : peer.rtt !== null
                                          ? `Direct · ${peer.rtt} ms`
                                          : 'Direct'}
                                    </div>
                                  </div>
                                  {isInvited ? (
                                    <button
                                      type="button"
                                      onClick={onCancelInvite}
                                      className="m3-state h-8 px-2.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-xs font-medium cursor-pointer shrink-0"
                                    >
                                      Cancel
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => onSendInvite(peer.id, variant)}
                                      className="m3-fab h-8 px-3 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
                                    >
                                      Challenge
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {mode === 'bot' && (
                <div className="space-y-4">
                  <div>
                    <div className="mb-1.5 text-xs font-medium text-[var(--m3-on-surface-variant)]">
                      Difficulty
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-1">
                      {(
                        [
                          { id: 'easy', label: 'Easy' },
                          { id: 'medium', label: 'Medium' },
                          { id: 'hard', label: 'Hard' },
                        ] as const
                      ).map(({ id, label }) => {
                        const active = difficulty === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setDifficulty(id)}
                            className={`h-8 rounded-xl px-2 text-xs transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-2xs'
                                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-xs font-medium text-[var(--m3-on-surface-variant)]">
                      Play as
                    </div>
                    <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] p-1">
                      {(
                        [
                          { id: 'X', label: 'X · First' },
                          { id: 'O', label: 'O · Second' },
                        ] as const
                      ).map(({ id, label }) => {
                        const active = humanMark === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => handleChangeHumanMark(id)}
                            className={`h-8 rounded-xl px-2 text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-2xs'
                                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                            }`}
                          >
                            <MarkGlyph mark={id} className="h-3 w-3 shrink-0" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                    Runs locally in your browser. Hard plays optimally in Classic mode.
                  </p>
                </div>
              )}

              {mode === 'local' && (
                <div className="space-y-3">
                  <div>
                    <div className="text-sm font-medium text-[var(--m3-on-surface)]">
                      Pass and play
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                      Take turns placing X and O on this same screen. Player X starts each round.
                    </p>
                  </div>
                  {(passState.scores.X > 0 ||
                    passState.scores.O > 0 ||
                    passState.scores.draws > 0 ||
                    passState.board.some((c) => c !== null)) && (
                    <button
                      type="button"
                      onClick={() => setPassState(createLocalMatch())}
                      className="m3-state h-8 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-xs font-medium cursor-pointer"
                    >
                      New match
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
