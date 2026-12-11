export const columns = 7;
export const rows = 6;

export function newGame() {
  return {
    board: Array.from({ length: rows }, () => Array(columns).fill(null)),
    moves: [],
    turn: 'r',
    winner: null,
    line: [],
    draw: false,
  };
}

function winningLine(board, row, column, colour) {
  for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const line = [[row, column]];
    for (const direction of [-1, 1]) {
      let r = row + dr * direction;
      let c = column + dc * direction;
      while (board[r]?.[c] === colour) {
        line.push([r, c]);
        r += dr * direction;
        c += dc * direction;
      }
    }
    if (line.length >= 4) return line;
  }
  return [];
}

export function drop(game, column) {
  if (!Number.isInteger(column) || column < 0 || column >= columns || game.winner || game.draw) return null;
  const row = game.board.findLastIndex((line) => line[column] === null);
  if (row === -1) return null;
  const colour = game.turn;
  const move = { column, row, colour };
  game.board[row][column] = colour;
  game.moves.push(move);
  game.line = winningLine(game.board, row, column, colour);
  if (game.line.length) game.winner = colour;
  else game.draw = game.moves.length === rows * columns;
  game.turn = colour === 'r' ? 'g' : 'r';
  return move;
}
