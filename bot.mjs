import { Chess } from './vendor/chess.mjs';

const values = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const mateScore = 100000;
const timeUp = Symbol('search time expired');
const levels = {
  easy: { depth: 1, time: 250, variation: 180 },
  medium: { depth: 2, time: 450, variation: 0 },
  hard: { depth: 4, time: 1200, variation: 0 },
};

function evaluate(game) {
  const turn = game.turn();
  let score = 0;
  for (const [rank, row] of game.board().entries()) {
    for (const [file, piece] of row.entries()) {
      if (!piece) continue;
      const center = 7 - Math.abs(3.5 - rank) - Math.abs(3.5 - file);
      const advance = piece.color === 'w' ? 6 - rank : rank - 1;
      let position = 0;
      if (piece.type === 'p') position = advance * 9 + center * 4;
      if (piece.type === 'n' || piece.type === 'b') position = center * 12;
      if (piece.type === 'k') position = -center * 5;
      score += (piece.color === turn ? 1 : -1) * (values[piece.type] + position);
    }
  }
  return score;
}

function movePriority(move) {
  if (move.endsWith('#')) return 100;
  return Number(move.includes('=')) * 8 + Number(move.includes('x')) * 4 + Number(move.endsWith('+')) * 2;
}

function orderedMoves(game) {
  return game.moves().sort((left, right) => movePriority(right) - movePriority(left));
}

function search(game, depth, alpha, beta, ply, deadline) {
  if (performance.now() > deadline) throw timeUp;
  const moves = orderedMoves(game);
  if (!moves.length) return game.isCheck() ? ply - mateScore : 0;
  if (game.isDrawByFiftyMoves() || game.isThreefoldRepetition() || game.isInsufficientMaterial()) return 0;
  if (!depth) return evaluate(game);

  for (const move of moves) {
    const score = scoreMove(game, move, depth - 1, alpha, beta, ply + 1, deadline);
    alpha = Math.max(alpha, score);
    if (alpha >= beta) break;
  }
  return alpha;
}

function scoreMove(game, move, depth, alpha, beta, ply, deadline) {
  game.move(move, { strict: true });
  try {
    return -search(game, depth, -beta, -alpha, ply, deadline);
  } finally {
    game.undo();
  }
}

export function chooseBotMove(game, difficulty) {
  const level = levels[difficulty] ?? levels.medium;
  const moves = orderedMoves(game);
  if (moves.length < 2 || moves[0].endsWith('#')) return moves[0] ?? null;
  const deadline = performance.now() + level.time;
  let bestMove = moves[0];

  for (let depth = 1; depth <= level.depth; depth += 1) {
    let bestScore = -Infinity;
    let candidate = bestMove;
    try {
      // Search the previous iteration's best move first to improve alpha-beta pruning.
      for (const move of [bestMove, ...moves.filter((move) => move !== bestMove)]) {
        const alpha = level.variation ? -Infinity : bestScore;
        const score = scoreMove(game, move, depth - 1, alpha, Infinity, 1, deadline)
          + Math.random() * level.variation;
        if (score > bestScore) {
          bestScore = score;
          candidate = move;
        }
      }
    } catch (error) {
      if (error !== timeUp) throw error;
      break;
    }
    bestMove = candidate;
    if (Math.abs(bestScore) > mateScore / 2) break;
  }
  return bestMove;
}

if (typeof WorkerGlobalScope !== 'undefined') {
  globalThis.addEventListener('message', ({ data: { history, difficulty } }) => {
    const game = new Chess();
    for (const move of history) game.move(move, { strict: true });
    const next = chooseBotMove(game, difficulty);
    if (!next) {
      globalThis.postMessage(null);
      return;
    }
    const { from, to, promotion } = game.move(next, { strict: true });
    globalThis.postMessage({ from, to, promotion });
  });
}
