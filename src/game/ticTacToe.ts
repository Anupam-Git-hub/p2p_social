import type { TttCell, TttDifficulty, TttMark, TttVariant } from '../types';

export const WIN_LINES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function createEmptyBoard(): TttCell[] {
  return Array<TttCell>(9).fill(null);
}

export function oppositeMark(mark: TttMark): TttMark {
  return mark === 'X' ? 'O' : 'X';
}

export function checkWinner(board: readonly TttCell[]): {
  winner: TttMark | null;
  line: number[] | null;
} {
  for (const [a, b, c] of WIN_LINES) {
    const val = board[a];
    if (val && val === board[b] && val === board[c]) {
      return { winner: val, line: [a, b, c] };
    }
  }
  return { winner: null, line: null };
}

export interface MoveResult {
  board: TttCell[];
  queues: { X: number[]; O: number[] };
  winner: TttMark | 'draw' | null;
  winLine: number[] | null;
  nextTurn: TttMark;
  removedCell: number | null;
}

export function applyTttMove(
  board: readonly TttCell[],
  queues: { X: readonly number[]; O: readonly number[] },
  cell: number,
  mark: TttMark,
  variant: TttVariant,
): MoveResult | null {
  if (cell < 0 || cell > 8 || board[cell] !== null) return null;

  const nextBoard = [...board];
  const nextQueues = { X: [...queues.X], O: [...queues.O] };
  let removedCell: number | null = null;

  if (variant === 'infinity' && nextQueues[mark].length >= 3) {
    const oldest = nextQueues[mark].shift();
    if (oldest !== undefined) {
      nextBoard[oldest] = null;
      removedCell = oldest;
    }
  }

  nextBoard[cell] = mark;
  nextQueues[mark].push(cell);

  const { winner, line } = checkWinner(nextBoard);
  if (winner) {
    return {
      board: nextBoard,
      queues: nextQueues,
      winner,
      winLine: line,
      nextTurn: oppositeMark(mark),
      removedCell,
    };
  }

  const isDraw = variant === 'classic' && nextBoard.every((c) => c !== null);
  return {
    board: nextBoard,
    queues: nextQueues,
    winner: isDraw ? 'draw' : null,
    winLine: null,
    nextTurn: oppositeMark(mark),
    removedCell,
  };
}

function getEmptyCells(board: readonly TttCell[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 9; i++) {
    if (board[i] === null) out.push(i);
  }
  return out;
}

function evaluateHeuristic(board: readonly TttCell[], botMark: TttMark): number {
  const humanMark = oppositeMark(botMark);
  let score = 0;
  for (const [a, b, c] of WIN_LINES) {
    const vals = [board[a], board[b], board[c]];
    const botCount = vals.filter((v) => v === botMark).length;
    const humCount = vals.filter((v) => v === humanMark).length;
    if (botCount === 2 && humCount === 0) score += 12;
    else if (botCount === 1 && humCount === 0) score += 2;
    else if (humCount === 2 && botCount === 0) score -= 14;
    else if (humCount === 1 && botCount === 0) score -= 2;
  }
  if (board[4] === botMark) score += 4;
  else if (board[4] === humanMark) score -= 4;
  return score;
}

function minimax(
  board: readonly TttCell[],
  queues: { X: readonly number[]; O: readonly number[] },
  turn: TttMark,
  botMark: TttMark,
  variant: TttVariant,
  depth: number,
  maxDepth: number,
  alpha: number,
  beta: number,
): number {
  const { winner } = checkWinner(board);
  if (winner === botMark) return 100 - depth;
  if (winner !== null) return depth - 100;

  const empty = getEmptyCells(board);
  if (empty.length === 0) return 0;
  if (depth >= maxDepth) return evaluateHeuristic(board, botMark);

  const isMax = turn === botMark;
  let best = isMax ? -Infinity : Infinity;
  let a = alpha;
  let b = beta;

  for (const cell of empty) {
    const res = applyTttMove(board, queues, cell, turn, variant);
    if (!res) continue;
    const val = minimax(
      res.board,
      res.queues,
      res.nextTurn,
      botMark,
      variant,
      depth + 1,
      maxDepth,
      a,
      b,
    );
    if (isMax) {
      if (val > best) best = val;
      if (best > a) a = best;
    } else {
      if (val < best) best = val;
      if (best < b) b = best;
    }
    if (b <= a) break;
  }
  return best;
}

export function pickBotMove(
  board: readonly TttCell[],
  queues: { X: readonly number[]; O: readonly number[] },
  botMark: TttMark,
  variant: TttVariant,
  difficulty: TttDifficulty,
): number | null {
  const empty = getEmptyCells(board);
  if (empty.length === 0) return null;

  // Easy: mostly random, occasionally blocks an immediate win
  if (difficulty === 'easy') {
    if (Math.random() < 0.72) {
      return empty[Math.floor(Math.random() * empty.length)];
    }
  }

  // Medium: takes immediate wins, sometimes skips optimal search
  if (difficulty === 'medium') {
    for (const cell of empty) {
      const res = applyTttMove(board, queues, cell, botMark, variant);
      if (res?.winner === botMark) return cell;
    }
    if (Math.random() < 0.35) {
      return empty[Math.floor(Math.random() * empty.length)];
    }
  }

  // Opening speed optimization on empty board
  if (empty.length === 9 && difficulty === 'hard') {
    const preferred = [4, 0, 2, 6, 8];
    return preferred[Math.floor(Math.random() * preferred.length)];
  }

  const maxDepth =
    variant === 'classic'
      ? 9
      : difficulty === 'hard'
        ? 6
        : difficulty === 'medium'
          ? 3
          : 2;

  let bestScore = -Infinity;
  let bestMoves: number[] = [];

  for (const cell of empty) {
    const res = applyTttMove(board, queues, cell, botMark, variant);
    if (!res) continue;
    const score = minimax(
      res.board,
      res.queues,
      res.nextTurn,
      botMark,
      variant,
      1,
      maxDepth,
      -Infinity,
      Infinity,
    );
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [cell];
    } else if (score === bestScore) {
      bestMoves.push(cell);
    }
  }

  return bestMoves.length > 0
    ? bestMoves[Math.floor(Math.random() * bestMoves.length)]
    : empty[0];
}

// Gentle synthesized Web Audio feedback (zero external assets)
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  sharedAudioCtx = new Ctor();
  return sharedAudioCtx;
}

export function playTttSound(kind: 'X' | 'O' | 'win' | 'draw', muted: boolean): void {
  if (muted) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (freq: number, start: number, dur: number, peak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.01);
    };

    if (kind === 'X') {
      tone(520, now, 0.075, 0.045);
    } else if (kind === 'O') {
      tone(420, now, 0.08, 0.045);
    } else if (kind === 'win') {
      tone(523.25, now, 0.11, 0.05);
      tone(659.25, now + 0.08, 0.11, 0.05);
      tone(783.99, now + 0.16, 0.2, 0.055);
    } else {
      tone(440, now, 0.1, 0.04);
      tone(392, now + 0.09, 0.14, 0.035);
    }
  } catch {
    // Ignore autoplay restrictions
  }
}

export function getWinLineCoords(
  line: readonly number[],
  gapRatio = 0.032,
  overshoot = 22,
): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} {
  const size = 300;
  const gap = size * gapRatio;
  const cell = (size - gap * 2) / 3;
  const center = (idx: number) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    return { x: col * (cell + gap) + cell / 2, y: row * (cell + gap) + cell / 2 };
  };
  const a = center(line[0]);
  const b = center(line[2]);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ox = (dx / len) * overshoot;
  const oy = (dy / len) * overshoot;
  return { x1: a.x - ox, y1: a.y - oy, x2: b.x + ox, y2: b.y + oy };
}
