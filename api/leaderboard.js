import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { Chess } from 'chess.js';
import { arcadeName, arcadeScore, matchIdPattern, scoreGames } from '../arcade-score.mjs';
import { drop, newGame } from '../four/rules.mjs';
import { replayShots, otherSide, shotWinner, shotsBy, sideToFire } from '../battleships/rules.mjs';

const access = 'private';
const publicOrigin = 'https://shad0wdem0n.github.io';
const leaderboardSize = 10;
const storedLimit = 200;

function verifyWin(result) {
  if (typeof result?.id !== 'string' || !matchIdPattern.test(result.id)) return null;
  const { game, winner, moves, ending } = result;
  if (game === 'battleships') {
    if (!['w', 'b'].includes(winner)) return null;
    const shots = replayShots(result.shots);
    if (!shots) return null;
    const valid = ending === 'timeout'
      ? !shotWinner(shots) && result.loser === otherSide(winner) && result.loser === sideToFire(shots)
      : ending === 'sunk' && shotWinner(shots) === winner;
    return valid ? arcadeScore(game, shotsBy(shots, winner).length, ending) : null;
  }
  if (!Array.isArray(moves)) return null;
  if (game === 'four') {
    if (!['r', 'g'].includes(winner) || moves.length > 42) return null;
    const board = newGame();
    for (const column of moves) if (!drop(board, column)) return null;
    const valid = ending === 'timeout'
      ? !board.winner && !board.draw && board.turn === result.loser && board.turn !== winner
      : (ending === 'line' || ending == null) && board.winner === winner;
    return valid ? arcadeScore(game, Math.ceil(moves.length / 2), ending) : null;
  }
  if (game !== 'chess' || !['w', 'b'].includes(winner) || moves.length > 20000) return null;
  const board = new Chess();
  try {
    for (const move of moves) {
      if (typeof move !== 'string' || move.length > 8) return null;
      board.move(move, { strict: true });
    }
  } catch {
    return null;
  }
  if (ending === 'checkmate') {
    if (!board.isCheckmate() || board.turn() === winner) return null;
  } else if (ending === 'timeout' || ending === 'resignation') {
    if (result.loser !== (winner === 'w' ? 'b' : 'w') || board.isGameOver()) return null;
    if (ending === 'timeout' && board.turn() !== result.loser) return null;
  } else {
    return null;
  }
  const turns = winner === 'w' ? Math.ceil(moves.length / 2) : Math.floor(moves.length / 2);
  return arcadeScore(game, turns, ending);
}

function pathname(game) {
  const folder = process.env.VERCEL_ENV === 'preview' ? 'preview' : 'arcade';
  return folder + '/' + game + '.json';
}

async function readScores(path) {
  const file = await get(path, { access, useCache: false });
  if (!file) return { entries: [], etag: null };
  const entries = await new Response(file.stream).json();
  return { entries, etag: file.blob.etag };
}

async function recordScore(path, entry) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { entries, etag } = await readScores(path);
    const existing = entries.find(({ id }) => id === entry.id);
    if (existing) return existing;

    const ranked = [...entries, entry].sort((a, b) => b.score - a.score || a.postedAt - b.postedAt);
    try {
      await put(path, JSON.stringify(ranked.slice(0, storedLimit)), {
        access,
        contentType: 'application/json',
        addRandomSuffix: false,
        ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
      });
      return entry;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      // The first writer may have created the file since this request read it.
      if (etag || !(await readScores(path)).etag) throw error;
    }
  }
  throw new Error('Leaderboard updates exceeded the retry limit.');
}

export default async function leaderboard(request, response) {
  response.setHeader('Access-Control-Allow-Origin', publicOrigin);
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'OPTIONS') return response.status(204).end();

  try {
    if (request.method === 'GET') {
      const game = new URL(request.url, publicOrigin).searchParams.get('game');
      if (!scoreGames.includes(game)) return response.status(400).json({ error: 'Choose a game.' });
      const { entries } = await readScores(pathname(game));
      return response.status(200).json({ entries: entries.slice(0, leaderboardSize).map(({ name, score }) => ({ name, score })) });
    }

    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST, OPTIONS');
      return response.status(405).json({ error: 'Method not allowed.' });
    }
    if (!request.headers['content-type']?.startsWith('application/json')) return response.status(415).json({ error: 'Use JSON.' });
    if (Number(request.headers['content-length']) > 250000) return response.status(413).json({ error: 'This match is too large to post.' });
    const name = arcadeName(request.body?.name);
    if (!name) return response.status(400).json({ error: 'Enter a name of up to 16 letters, numbers or simple punctuation.' });
    const result = request.body?.result;
    const score = verifyWin(result);
    if (score === null) return response.status(422).json({ error: 'Only completed wins can be posted.' });
    const saved = await recordScore(pathname(result.game), { id: result.id, name, score, postedAt: Date.now() });
    return response.status(200).json({ name: saved.name, score: saved.score });
  } catch (error) {
    console.error('Leaderboard request failed', error?.name);
    return response.status(503).json({ error: 'The leaderboard is busy. Try again shortly.' });
  }
}
