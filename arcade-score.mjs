export const scoreGames = ['chess', 'four', 'battleships'];
export const matchIdPattern = /^[0-9a-f]{32}$/;

export function arcadeScore(game, turns, ending) {
  if (ending === 'timeout' || ending === 'resignation') return 300;
  if (game === 'four') return 1500 - (turns - 4) * 50;
  if (game === 'battleships') return 1600 - (turns - 17) * 10;
  if (ending === 'checkmate') return Math.max(500, 1600 - turns * 20);
  return 300;
}

export function arcadeName(input) {
  if (typeof input !== 'string') return null;
  const name = input.normalize('NFKC').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,15}$/u.test(name) ? name : null;
}
