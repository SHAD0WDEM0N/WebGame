import { columns, rows, drop } from './rules.mjs';

const order = [3, 2, 4, 1, 5, 0, 6];
const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];
const value = [0, 1, 7, 34, 1000];

function score(game, colour) {
  let rating = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) {
      if (c === 3 && game.board[r][c]) rating += game.board[r][c] === colour ? 4 : -4;
      for (const [dr, dc] of directions) {
        if (game.board[r + dr * 3]?.[c + dc * 3] === undefined) continue;
        let own = 0;
        let other = 0;
        for (let step = 0; step < 4; step += 1) {
          const cell = game.board[r + dr * step][c + dc * step];
          if (cell === colour) own += 1;
          else if (cell) other += 1;
        }
        if (!other) rating += value[own];
        else if (!own) rating -= value[other];
      }
    }
  }
  return rating;
}

function nextGame(game, column) {
  const copy = { ...game, board: game.board.map((row) => [...row]), moves: [...game.moves] };
  return drop(copy, column) ? copy : null;
}

function search(game, depth, alpha, beta) {
  if (game.winner) return -10000 - depth;
  if (game.draw) return 0;
  if (!depth) return score(game, game.turn);
  let best = -Infinity;
  for (const column of order) {
    const next = nextGame(game, column);
    if (!next) continue;
    best = Math.max(best, -search(next, depth - 1, -beta, -alpha));
    alpha = Math.max(alpha, best);
    if (alpha >= beta) break;
  }
  return best;
}

export function chooseColumn(game, difficulty, random = Math.random) {
  if (game.winner || game.draw) return null;
  const legal = order.filter((column) => !game.board[0][column]);
  if (difficulty === 'easy') return legal[Math.floor(random() * legal.length)] ?? null;
  const depth = difficulty === 'hard' ? 4 : 2;
  let choice = null;
  let best = -Infinity;
  for (const column of legal) {
    const next = nextGame(game, column);
    const estimate = -search(next, depth - 1, -Infinity, -best);
    if (estimate > best) {
      best = estimate;
      choice = column;
    }
  }
  return choice;
}
