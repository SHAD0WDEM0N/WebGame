import { createQuickChat } from '../quick-chat.mjs';
import { arcadeScore, matchIdPattern } from '../arcade-score.mjs';
import { createScorePrompt } from '../scores-client.mjs';
import { difficulties, mountMatchClock, mountMatchOptions, scheduleBot } from '../match-tools.mjs';
import { RoomLink, newRoomCode, newSeatToken, parseRoomCode } from '../room.mjs?v=2';
import { columns, rows, newGame, drop } from './rules.mjs';
import { chooseColumn } from './bot.mjs';

const element = (id) => document.getElementById(id);
const board = element('four-board');
const colours = { r: 'Red', g: 'Gold' };
const storageKey = 'table-games-four-v1';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const input = element('invite-input');

let game = newGame();
let room = null;
let link = null;
let status = 'idle';
let round = 1;
let matchId = newSeatToken();
let rematch = { r: false, g: false };
let renderedRound = 0;
let renderedPly = 0;
let pending = false;
let requestTimer;
let toastTimer;
let difficulty;
const chat = createQuickChat(element('quick-chat'), (message) => link?.send(message));
const scorePrompt = createScorePrompt(element('post-score'), element('score-dialog'), showToast);
const timing = mountMatchClock({
  w: element('red-player').querySelector('.player-clock'),
  b: element('gold-player').querySelector('.player-clock'),
}, () => room?.hosting !== false, () => {
  publish();
  render();
});
const bot = scheduleBot(() => status === 'bot' && game.turn === 'g' && !gameOver(), () => {
  const column = chooseColumn(game, difficulty);
  if (column !== null) apply({ type: 'drop', column }, 'g');
  render();
});
const settings = mountMatchOptions(element('match-options'), element('bot-game'), {
  easy: 'Drops discs in a random column.',
  medium: 'Looks for wins and blocks threats.',
  hard: 'Plans several drops ahead.',
}, (level, minutes) => {
  difficulty = level;
  startSolo('bot', minutes);
});

const slots = Array.from({ length: columns }, (_, column) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'four-column';
  button.dataset.column = String(column);
  const cells = Array.from({ length: rows }, () => {
    const cell = document.createElement('span');
    cell.className = 'four-slot';
    cell.setAttribute('aria-hidden', 'true');
    button.append(cell);
    return cell;
  });
  button.addEventListener('click', () => {
    if (canDrop(column)) submit({ type: 'drop', column });
  });
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    slots[column + (event.key === 'ArrowLeft' ? -1 : 1)]?.button.focus();
  });
  board.append(button);
  return { button, cells };
});

function isPlaying() { return ['local', 'bot', 'connected'].includes(status); }

function winner() { return timing.expired ? timing.expired === 'w' ? 'g' : 'r' : game.winner; }

function gameOver() { return Boolean(winner() || game.draw); }

function yourColour() {
  if (status === 'bot') return 'r';
  if (room) return room.hosting ? 'r' : 'g';
}

function syncClock(now) { timing.sync(isPlaying() && !gameOver() ? game.turn === 'r' ? 'w' : 'b' : null, now); }

function canDrop(column) {
  return isPlaying() && !pending && !gameOver() && !game.board[0][column] &&
    (status === 'local' || yourColour() === game.turn);
}

function renderBoard() {
  const moved = isPlaying() && renderedRound === round && game.moves.length === renderedPly + 1 ? game.moves.at(-1) : null;
  renderedPly = game.moves.length;
  renderedRound = round;
  for (const [column, { button, cells }] of slots.entries()) {
    const tokens = game.board.map((row) => row[column]).filter(Boolean).reverse().map((colour) => colours[colour]);
    button.setAttribute('aria-label', 'Column ' + (column + 1) + (tokens.length ? ', from bottom: ' + tokens.join(', ') : ', empty'));
    button.setAttribute('aria-disabled', String(!canDrop(column)));
    for (const [row, cell] of cells.entries()) {
      const colour = game.board[row][column];
      if (!colour) {
        if (cell.firstElementChild) cell.firstElementChild.remove();
        continue;
      }
      let token = cell.firstElementChild;
      if (!token) {
        token = document.createElement('span');
        cell.append(token);
      }
      const winning = game.line.some(([r, c]) => r === row && c === column);
      token.className = 'four-token ' + (colour === 'r' ? 'red' : 'gold') + (winning ? ' winning' : '');
      if (moved?.column === column && moved.row === row && !reducedMotion.matches && token.animate) {
        const offset = cells[0].getBoundingClientRect().top - cell.getBoundingClientRect().top - cell.offsetHeight;
        token.animate([
          { transform: 'translateY(' + offset + 'px)', offset: 0 },
          { transform: 'translateY(0)', offset: .84 },
          { transform: 'translateY(-3px)', offset: .92 },
          { transform: 'translateY(0)', offset: 1 },
        ], { duration: 290 + row * 24, easing: 'cubic-bezier(.55, .05, .89, .55)' });
      }
    }
  }
}

const statusCopy = {
  idle: ['Ready to play', 'Start a game', 'Make a line of four across, down or diagonally.'],
  starting: ['Connecting', 'Opening the room', 'Connecting to the multiplayer service.'],
  listening: ['Waiting for a player', 'Your room is ready', 'Share the code or invite link with your friend.'],
  joining: ['Connecting', 'Joining the room', 'Connecting to your opponent.'],
  retrying: ['Reconnecting', 'Waiting for the host', 'Keep this tab open while we retry.'],
  reconnecting: ['Reconnecting', 'Restoring the connection', 'Keep this tab open while we reconnect.'],
  'opponent-away': ['Opponent disconnected', 'Waiting for your opponent', 'They can reopen the room in the same tab to resume.'],
  'not-found': ['Room not found', 'Room not found', 'Check the code and make sure your friend opened a Four in a Row room.'],
  full: ['Room full', 'This room is full', 'Ask your friend for a new room code.'],
  taken: ['Room open', 'Room open in another tab', 'Close the other host tab to continue here.'],
  unsupported: ['Multiplayer unavailable', 'Could not start multiplayer', 'Try opening the game in a current browser.'],
};

function render() {
  const playing = isPlaying();
  const over = gameOver();
  const colour = yourColour();
  let [network, title, detail] = statusCopy[status] ?? [];
  if (playing) {
    network = status === 'local' ? 'On this device' : status === 'bot' ? 'Bot · ' + difficulties[difficulty] : 'Both players connected';
    title = status === 'local' ? colours[game.turn] + ' to move' : pending ? 'Sending your move' :
      colour === game.turn ? 'Your move' : status === 'bot' ? 'Bot is thinking…' : 'Opponent’s move';
    detail = 'Choose a column to drop a disc.';
    if (winner()) {
      title = colours[winner()] + ' wins';
      detail = timing.expired ? (timing.expired === 'w' ? 'Red' : 'Gold') + ' ran out of time.' : 'Four connected!';
    } else if (game.draw) {
      title = 'Draw';
      detail = 'The board is full.';
    }
    if (over && rematch[colour]) detail = 'Waiting for your opponent to accept the rematch.';
  }
  renderBoard();
  for (const [side, id] of [['r', 'red-player'], ['g', 'gold-player']]) {
    const player = element(id);
    player.dataset.turn = String(playing && !over && game.turn === side);
    player.querySelector('strong').textContent = colours[side] + (colour === side ? ' · You' : status === 'bot' ? ' · Bot' : '');
  }
  element('network').dataset.state = ({ connected: 'connected', idle: 'idle', local: 'idle', bot: 'idle', 'not-found': 'error', full: 'error', unsupported: 'error' })[status] ?? 'waiting';
  element('network-label').textContent = network;
  if (element('room-title').textContent !== title) element('room-title').textContent = title;
  element('room-detail').textContent = detail;
  element('intro-text').textContent = colour ? 'You play ' + colours[colour] + '.' : 'Drop a disc. Connect four to win.';
  document.querySelector('.workspace').dataset.lobby = String(!playing && !game.moves.length);
  element('lobby-controls').hidden = status !== 'idle';
  element('game-controls').hidden = status === 'idle';
  const share = room?.hosting && ['listening', 'connected', 'opponent-away'].includes(status);
  element('room-share').hidden = !share;
  element('room-code').textContent = share ? room.code : '';
  element('copy-invite').hidden = !share;
  element('edit-code').hidden = status !== 'not-found';
  element('leave').textContent = room ? 'Leave room' : 'Back to lobby';
  const button = element('rematch');
  button.hidden = !over || !playing;
  button.disabled = Boolean(rematch[colour] || pending);
  const other = colour === 'r' ? 'g' : 'r';
  button.textContent = rematch[colour] ? 'Rematch requested' : colour && rematch[other] ? 'Accept rematch' : 'Play again';
  chat.update(room?.code, round, status === 'connected');
  scorePrompt.update(winningScore());
  timing.paint();
  bot.sync();
}

function winningScore() {
  const winning = winner();
  if (!winning || !matchId || (status !== 'local' && winning !== yourColour())) return null;
  const ending = timing.expired ? 'timeout' : 'line';
  return {
    score: arcadeScore('four', Math.ceil(game.moves.length / 2), ending),
    match: {
      game: 'four', id: matchId, winner: winning, ending,
      loser: timing.expired === 'w' ? 'r' : timing.expired === 'b' ? 'g' : undefined,
      moves: game.moves.map(({ column }) => column),
    },
  };
}

function snapshot() {
  return { type: 'state', round, matchId, moves: game.moves.map(({ column }) => column), rematch, clock: timing.snapshot() };
}

function restore(state) {
  if (!Array.isArray(state?.moves) || state.moves.length > columns * rows || !Number.isSafeInteger(state.round) || state.round < 1) return false;
  const restored = newGame();
  for (const column of state.moves) if (!drop(restored, column)) return false;
  if (!timing.load(state.clock)) return false;
  game = restored;
  round = state.round;
  matchId = matchIdPattern.test(state.matchId ?? '') ? state.matchId : room?.hosting ? matchId ?? newSeatToken() : null;
  rematch = { r: state.rematch?.r === true, g: state.rematch?.g === true };
  return true;
}

function save(state) {
  if (!room) return;
  try { sessionStorage.setItem(storageKey, JSON.stringify({ room, state: state ?? snapshot() })); } catch { /* Storage is optional. */ }
}

function readSave() {
  try { return JSON.parse(sessionStorage.getItem(storageKey)); } catch { return null; }
}

function publish() {
  if (!room) return;
  const state = snapshot();
  save(state);
  link?.send(state);
}

function apply(action, colour) {
  const now = performance.now();
  if (timing.check(now)) return;
  if (action.type === 'drop' && !gameOver() && colour === game.turn) drop(game, action.column);
  else if (action.type === 'rematch' && gameOver()) {
    rematch[colour] = true;
    if ((rematch.r && rematch.g) || status !== 'connected') {
      round += 1;
      game = newGame();
      matchId = newSeatToken();
      rematch = { r: false, g: false };
      timing.reset();
    }
  }
  syncClock(now);
}

function clearPending() {
  clearTimeout(requestTimer);
  pending = false;
}

function submit(action) {
  if (!isPlaying() || pending) return;
  if (status !== 'connected' || room.hosting) {
    apply(action, yourColour() ?? game.turn);
    publish();
  } else {
    if (!link.send({ ...action, round, ply: game.moves.length })) return;
    pending = true;
    requestTimer = setTimeout(() => connectRoom(room, snapshot()), 6000);
  }
  render();
}

function receive(message) {
  if (message.type === 'quick-chat') {
    chat.receive(message);
    return;
  }
  if (room.hosting) {
    if (message.round === round && message.ply === game.moves.length) apply(message, 'g');
    publish();
  } else {
    if (message.type !== 'state' || !restore(message)) return;
    clearPending();
    save();
  }
  render();
}

function connectRoom(nextRoom, state, { minutes = 0, onCodeTaken } = {}) {
  bot.stop();
  link?.stop();
  clearPending();
  room = nextRoom;
  matchId = newSeatToken();
  if (!restore(state)) {
    game = newGame();
    round = 1;
    rematch = { r: false, g: false };
    timing.reset(minutes);
  }
  timing.pause();
  save();
  link = new RoomLink({
    gameId: 'four',
    ...room,
    waitForHost: Boolean(room.joined),
    onCodeTaken,
    acceptGuest(token) {
      if (room.guestToken && room.guestToken !== token) return false;
      room.guestToken = token;
      save();
      return true;
    },
    onMessage: receive,
    onStatus(next) {
      status = next;
      if (next !== 'connected' && !room.hosting) timing.pause();
      syncClock();
      if (next === 'connected') {
        room.joined = true;
        if (room.hosting) publish();
        else save();
      } else {
        clearPending();
        save();
      }
      render();
    },
  });
  link.start();
}

function createRoom(minutes, retries = 3) {
  const onCodeTaken = retries ? () => createRoom(minutes, retries - 1) : undefined;
  connectRoom({ hosting: true, code: newRoomCode() }, null, { minutes, onCodeTaken });
}

function join(code) {
  const stored = readSave();
  const previous = stored?.room?.hosting === false && stored.room.code === code ? stored : null;
  const url = new URL(location.href);
  url.hash = 'room=' + code;
  history.replaceState(null, '', url);
  connectRoom(previous?.room ?? { hosting: false, code, token: newSeatToken() }, previous?.state);
}

function leave() {
  bot.stop();
  timing.reset(0);
  link?.stop();
  link = null;
  room = null;
  status = 'idle';
  game = newGame();
  matchId = newSeatToken();
  round = 1;
  rematch = { r: false, g: false };
  clearPending();
  try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
  const url = new URL(location.href);
  url.hash = '';
  history.replaceState(null, '', url);
  render();
  element('create-room').focus();
}

function showJoin(code = '') {
  input.value = code;
  element('join-error').textContent = '';
  element('join-dialog').showModal();
  input.select();
}

async function copy(value, title) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(title + ' copied.');
  } catch {
    element('copy-title').textContent = title;
    element('copy-text').value = value;
    element('copy-dialog').showModal();
    element('copy-text').select();
  }
}

function showToast(message) {
  clearTimeout(toastTimer);
  element('toast').textContent = message;
  toastTimer = setTimeout(() => { element('toast').textContent = ''; }, 2700);
}

element('create-room').addEventListener('click', () => createRoom(settings.minutes));
element('join-room').addEventListener('click', () => showJoin());
element('edit-code').addEventListener('click', () => showJoin(room.code));
element('leave').addEventListener('click', leave);
element('rematch').addEventListener('click', () => submit({ type: 'rematch' }));
function startSolo(mode, minutes) {
  status = mode;
  timing.reset(minutes);
  syncClock();
  render();
  slots[3].button.focus({ preventScroll: true });
}
element('local-game').addEventListener('click', () => startSolo('local', settings.minutes));
element('copy-code').addEventListener('click', () => copy(room.code, 'Room code'));
element('copy-invite').addEventListener('click', () => {
  const url = new URL(location.href);
  url.hash = 'room=' + room.code;
  copy(url.href, 'Invite link');
});
element('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = parseRoomCode(input.value);
  if (!code || code.length !== 6) {
    element('join-error').textContent = 'Enter a six-character room code or an invite link.';
    input.focus();
    return;
  }
  element('join-dialog').close();
  join(code);
});
input.addEventListener('input', () => { element('join-error').textContent = ''; });
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

function codeFromAddress() {
  const code = /^#room=/i.test(location.hash) ? parseRoomCode(location.hash) : null;
  return code?.length === 6 ? code : null;
}

function openFromAddress() {
  const code = codeFromAddress();
  const stored = readSave();
  if (code) join(code);
  else if (stored?.room?.hosting && parseRoomCode(stored.room.code)) connectRoom(stored.room, stored.state);
  else render();
}

window.addEventListener('pagehide', () => {
  if (room?.hosting) {
    timing.check();
    timing.pause();
    save();
  }
  timing.stop();
  bot.stop();
  link?.stop();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  if (room) openFromAddress();
  else { timing.tick(); bot.sync(); }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) timing.tick();
});
window.addEventListener('hashchange', () => {
  const code = codeFromAddress();
  if (code && code !== room?.code) join(code);
});
openFromAddress();
for (const id of ['create-room', 'join-room', 'local-game', 'bot-game']) element(id).disabled = false;
