import { Chess } from './vendor/chess.mjs';
import { ChessClock, timedMinutes } from './clock.mjs';
import { arcadeScore, matchIdPattern } from './arcade-score.mjs';
import { createScorePrompt } from './scores-client.mjs';
import { createQuickChat } from './quick-chat.mjs';
import { playWood, soundEnabled, toggleSound, unlockSound } from './sound.mjs';
import { RoomLink, newRoomCode, newSeatToken, parseRoomCode } from './room.mjs?v=2';

const element = (id) => document.getElementById(id);
const board = element('board');
const movesList = element('moves');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const pieceAnimations = new Map();
const files = 'abcdefgh';
const ranks = '87654321';
const pieceNames = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const colors = { w: 'White', b: 'Black' };
const difficultyNames = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const opposite = (side) => side === 'w' ? 'b' : 'w';
const storageKey = 'chess-room-v1';
const promotionDialog = element('promotion-dialog');
const playerRows = [element('top-player'), element('bottom-player')];
const timeControl = element('time-control');
const botTimeControl = element('bot-time-control');

let game = new Chess();
let moves = [];
let room = null;
let link = null;
let status = 'idle';
let flipped = false;
let round = 1;
let matchId = newSeatToken();
let resigned = null;
let rematch = { w: false, b: false };
let swapped = false;
let selected = null;
let choices = [];
let focused = 'e2';
let pending = false;
let requestTimer;
let toastTimer;
let visibleMoves;
let botWorker;
let renderedPosition;
let clock = null;
let clockTimer;
const chat = createQuickChat(element('quick-chat'), (message) => link?.send(message));
const scorePrompt = createScorePrompt(element('post-score'), element('score-dialog'), showToast);

function playerColor() {
  return swapped && room?.side ? opposite(room.side) : room?.side;
}

function orientToPlayer() {
  flipped = playerColor() === 'b';
  positionBoard();
}

function pieceArt(code) {
  const icon = document.createElement('span');
  icon.className = 'piece-art';
  icon.setAttribute('aria-hidden', 'true');
  if (code) icon.dataset.piece = code;
  return icon;
}

const squares = new Map();
for (const rank of ranks) {
  for (const file of files) {
    const square = file + rank;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.square = square;
    button.tabIndex = -1;
    const piece = pieceArt();
    const rankLabel = document.createElement('span');
    const fileLabel = document.createElement('span');
    piece.classList.add('piece');
    rankLabel.className = 'coordinate rank';
    fileLabel.className = 'coordinate file';
    for (const label of [rankLabel, fileLabel]) label.setAttribute('aria-hidden', 'true');
    button.append(piece, rankLabel, fileLabel);
    squares.set(square, { button, piece, rankLabel, fileLabel });
  }
}

function positionBoard() {
  stopPieceAnimations();
  const orderedSquares = Array.from(squares.values(), ({ button }) => button);
  if (flipped) orderedSquares.reverse();
  board.replaceChildren(...orderedSquares);
}

function stopPieceAnimation(square) {
  const running = pieceAnimations.get(square);
  if (!running) return;
  running.slide.cancel();
  running.promotion?.cancel();
  pieceAnimations.delete(square);
}

function stopPieceAnimations() {
  for (const square of pieceAnimations.keys()) stopPieceAnimation(square);
}

function moveOrigins(move) {
  const legs = [{ from: move.from, to: move.to }];
  const rank = move.from[1];
  if (move.isKingsideCastle()) legs.push({ from: 'h' + rank, to: 'f' + rank });
  if (move.isQueensideCastle()) legs.push({ from: 'a' + rank, to: 'd' + rank });

  const origins = legs.map(({ from, to }) => {
    const piece = squares.get(from).piece;
    return {
      to,
      start: piece.getBoundingClientRect(),
      pawnArt: move.promotion ? getComputedStyle(piece).backgroundPosition : null,
    };
  });

  for (const { from, to } of legs) {
    stopPieceAnimation(from);
    stopPieceAnimation(to);
  }
  if (move.isEnPassant()) stopPieceAnimation(move.to[0] + rank);
  return origins;
}

function animatePiece({ to, start, pawnArt }) {
  const piece = squares.get(to).piece;
  const end = piece.getBoundingClientRect();
  if (!start.width || !end.width) return;
  const x = start.left - end.left;
  const y = start.top - end.top;
  const duration = Math.min(360, 160 + 35 * Math.hypot(x, y) / end.width);
  const slide = piece.animate([
    { transform: 'translate(' + x + 'px, ' + y + 'px)', zIndex: 3 },
    { transform: 'none', zIndex: 3 },
  ], { duration, easing: 'cubic-bezier(.22, .7, .26, 1)' });
  const promotion = pawnArt && piece.animate([
    { backgroundPosition: pawnArt },
    { backgroundPosition: getComputedStyle(piece).backgroundPosition },
  ], { duration, easing: 'step-end' });
  pieceAnimations.set(to, { slide, promotion });
  slide.addEventListener('finish', () => {
    if (pieceAnimations.get(to)?.slide === slide) pieceAnimations.delete(to);
  }, { once: true });
  return slide;
}

reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) stopPieceAnimations();
});

function outcome() {
  if (clock?.expired) {
    const winner = opposite(clock.expired);
    return { title: colors[winner] + ' wins', detail: colors[clock.expired] + ' ran out of time.', winner };
  }
  if (resigned) return { title: colors[opposite(resigned)] + ' wins', detail: colors[resigned] + ' resigned.', winner: opposite(resigned) };
  if (game.isCheckmate()) return { title: colors[opposite(game.turn())] + ' wins', detail: 'Checkmate.', winner: opposite(game.turn()) };
  if (game.isStalemate()) return { title: 'Draw', detail: 'Stalemate.' };
  if (game.isInsufficientMaterial()) return { title: 'Draw', detail: 'Insufficient material.' };
  if (game.isThreefoldRepetition()) return { title: 'Draw', detail: 'Threefold repetition.' };
  if (game.isDrawByFiftyMoves()) return { title: 'Draw', detail: 'Fifty-move rule.' };
  return null;
}

function canMove(result = outcome()) {
  return !result && !pending && (status === 'local' || (isPlaying() && game.turn() === playerColor()));
}

function isPlaying() {
  return status === 'local' || status === 'connected' || status === 'bot';
}

function renderBoard(result) {
  const available = canMove(result);
  const targets = new Map(choices.map((move) => [move.to, move]));
  const last = moves.at(-1);
  const checked = game.isCheck() ? game.turn() : null;
  const edgeFile = flipped ? 'h' : 'a';
  const edgeRank = flipped ? '8' : '1';

  for (const [square, { button, piece, rankLabel, fileLabel }] of squares) {
    const [file, rank] = square;
    const occupant = game.get(square);
    const target = targets.get(square);
    const isDark = (files.indexOf(file) + Number(rank)) % 2 === 1;
    button.className = 'square';
    button.classList.toggle('dark', isDark);
    button.classList.toggle('last', last?.from === square || last?.to === square);
    button.classList.toggle('selected', selected === square);
    button.classList.toggle('check', occupant?.type === 'k' && occupant.color === checked);
    button.classList.toggle('target', Boolean(target));
    button.classList.toggle('capture', Boolean(target?.captured));
    button.setAttribute('aria-disabled', String(!(available && (target || occupant?.color === game.turn()))));
    button.setAttribute('aria-label', [
      square,
      occupant ? colors[occupant.color] + ' ' + pieceNames[occupant.type] : 'empty',
      selected === square ? 'selected' : '',
      target ? (target.captured ? 'can capture' : 'legal move') : '',
    ].filter(Boolean).join(', '));
    button.tabIndex = focused === square ? 0 : -1;
    if (occupant) piece.dataset.piece = occupant.color + occupant.type;
    else delete piece.dataset.piece;
    rankLabel.textContent = file === edgeFile ? rank : '';
    fileLabel.textContent = rank === edgeRank ? file : '';
  }
}

function renderPlayers(result) {
  const showTurn = room && !result && (isPlaying() || moves.length);
  for (const [id, color] of [['top-player', flipped ? 'w' : 'b'], ['bottom-player', flipped ? 'b' : 'w']]) {
    const row = element(id);
    row.dataset.color = color;
    row.dataset.turn = String(Boolean(showTurn && game.turn() === color));
    row.querySelector('.player-clock').setAttribute('aria-label', colors[color] + ' time remaining');
    row.querySelector('.player-piece .piece-art').dataset.piece = color + 'k';
    const name = playerColor() === color ? ' · You' : status === 'bot' ? ' · Bot' : '';
    row.querySelector('strong').textContent = colors[color] + name;
    const captured = moves.filter((move) => move.color === color && move.captured);
    const capturedLabel = row.querySelector('.captured');
    capturedLabel.replaceChildren(...captured.map((move) => pieceArt(opposite(color) + move.captured)));
    capturedLabel.setAttribute('aria-label', 'Captured: ' + (captured.map((move) => pieceNames[move.captured]).join(', ') || 'none'));
  }
}

function renderClocks() {
  clearTimeout(clockTimer);
  const now = performance.now();
  for (const row of playerRows) {
    const display = row.querySelector('.player-clock');
    display.hidden = !clock;
    row.querySelector('.turn-indicator').hidden = Boolean(clock);
    if (!clock) continue;
    const side = row.dataset.color;
    const seconds = Math.ceil(clock.timeLeft(side, now) / 1000);
    const formatted = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (display.textContent !== formatted) display.textContent = formatted;
    display.dataset.active = String(clock.active === side);
    display.dataset.low = String(seconds <= 10);
  }
  if (!clock?.active) return;
  const remaining = clock.timeLeft(clock.active, now);
  if (remaining > 0 || room?.side !== 'b') {
    clockTimer = setTimeout(tickClock, Math.max(1, remaining % 1000 || Math.min(remaining, 1000)));
  }
}

function expireTurn(now) {
  if (room?.side === 'b' || !clock?.expire(now)) return false;
  stopBot();
  clearSelection();
  return true;
}

function syncClock(now = performance.now()) {
  if (room?.side === 'b' || !clock || expireTurn(now)) return;
  clock.setTurn(isPlaying() && !outcome() ? game.turn() : null, now);
}

function tickClock() {
  if (expireTurn(performance.now())) {
    publishState();
    render();
  } else {
    renderClocks();
  }
}

function renderHistory() {
  if (visibleMoves === moves && movesList.dataset.count === String(moves.length)) return;
  visibleMoves = moves;
  movesList.dataset.count = String(moves.length);
  const rows = document.createDocumentFragment();
  for (let index = 0; index < moves.length; index += 2) {
    const row = document.createElement('li');
    for (const value of [String(index / 2 + 1), moves[index].san, moves[index + 1]?.san ?? '']) {
      const cell = document.createElement('span');
      cell.textContent = value;
      row.append(cell);
    }
    rows.append(row);
  }
  movesList.replaceChildren(rows);
  movesList.scrollTop = movesList.scrollHeight;
  element('empty-moves').hidden = moves.length > 0;
}

const statusCopy = {
  idle: ['Ready to play', 'Start a game', 'Share a room code to play online, or choose a bot difficulty to play solo.'],
  starting: ['Connecting', 'Opening your room', 'Connecting to the multiplayer service.'],
  listening: ['Waiting for a player', 'Your room is ready', 'Ask your friend to open this page, click Join room and enter this code.'],
  joining: ['Connecting', 'Joining the room', 'Connecting to your opponent.'],
  retrying: ['Reconnecting', 'Waiting for the host', 'Keep this tab open while we retry. Ask your friend to open their room.'],
  reconnecting: ['Reconnecting', 'Restoring the connection', 'Keep this tab open while we reconnect to the multiplayer service.'],
  'opponent-away': ['Opponent disconnected', 'Waiting for your opponent', 'They can reopen the room in the same tab to resume the game.'],
  'not-found': ['Room not found', 'Room not found', 'Check the code and ask your friend to keep their room open.'],
  taken: ['Waiting for the room', 'Room open in another tab', 'Close the other host tab if you want to continue here.'],
  full: ['Room full', 'This room is full', 'Ask your friend to create a new room.'],
  unsupported: ['Multiplayer unavailable', 'Could not start multiplayer', 'Try opening Chess Room in a current browser with WebRTC support.'],
};

function renderRoom(result) {
  let [label, title, detail] = statusCopy[status] ?? [];
  const playing = isPlaying();
  const vsBot = status === 'bot';
  const color = playerColor();
  const request = rematch[color];
  const offer = color && rematch[opposite(color)];
  if (playing) {
    label = status === 'local' ? 'On this device' : 'Both players connected';
    title = colors[game.turn()] + ' to move';
    detail = game.isCheck() ? colors[game.turn()] + ' is in check.' : 'Select a piece to see where it can move.';
    if (status === 'connected') {
      title = pending ? 'Sending your move' : (game.turn() === color ? 'Your move' : 'Opponent’s move');
      if (game.isCheck()) detail = game.turn() === color ? 'You’re in check.' : 'Your opponent is in check.';
      else if (game.turn() !== color) detail = 'Waiting for ' + colors[game.turn()].toLowerCase() + ' to play.';
    }
    if (vsBot) {
      label = 'Bot · ' + difficultyNames[room.difficulty];
      if (game.turn() === color) {
        title = 'Your move';
        if (game.isCheck()) detail = 'You’re in check.';
      } else {
        title = 'Bot is thinking…';
        detail = 'The board will update when the bot moves.';
      }
    }
    if (result) ({ title, detail } = result);
    if (result && status === 'connected') {
      if (request) detail = request === 'swap' ? 'You asked to swap colours.' : 'Waiting for your opponent to accept the rematch.';
      else if (offer === 'swap') detail = 'Your opponent wants to swap colours.';
    }
  }

  element('network').dataset.state = status === 'local' || status === 'idle' || vsBot ? 'idle'
    : status === 'connected' ? 'connected' : ['full', 'unsupported', 'not-found'].includes(status) ? 'error' : 'waiting';
  element('network-label').textContent = label;
  if (element('room-title').textContent !== title) element('room-title').textContent = title;
  element('room-detail').textContent = detail;
  let intro = 'Play online with a friend or challenge the bot.';
  if (vsBot) intro = 'You play ' + colors[color] + ' against the bot.';
  else if (color) intro = 'Online room · You play ' + colors[color].toLowerCase() + '.';
  else if (status === 'local') intro = 'Two players on this device.';
  element('intro-text').textContent = intro;
  document.querySelector('.workspace').dataset.lobby = String(!playing && !moves.length);
  element('lobby-controls').hidden = status !== 'idle';
  element('game-controls').hidden = status === 'idle';
  const canShare = room?.code && room.side === 'w' && ['listening', 'opponent-away', 'connected'].includes(status);
  element('room-share').hidden = !canShare;
  element('room-code').textContent = canShare ? room.code : '';
  element('copy-invite').hidden = !canShare;
  element('edit-code').hidden = status !== 'not-found';
  element('leave').textContent = status === 'local' || vsBot ? 'Back to lobby' : 'Leave room';
  element('resign').hidden = !playing || !!result;
  element('resign').disabled = pending;
  const rematchButton = element('rematch');
  rematchButton.hidden = !playing || !result;
  rematchButton.disabled = Boolean(pending || request);
  rematchButton.textContent = request ? 'Rematch requested' : offer === 'swap' ? 'Accept colour swap' : offer ? 'Accept rematch' : 'Play again';
  element('swap-rematch').hidden = !result || !color || !playing || Boolean(request || offer);
  element('swap-rematch').disabled = pending;
  element('copy-pgn').disabled = !moves.length && !result;
}

function render() {
  const lastMove = moves.at(-1);
  const sameRound = renderedPosition?.round === round;
  const nextMove = sameRound && moves.length === renderedPosition.ply + 1
    && (!renderedPosition.fen || lastMove.before === renderedPosition.fen);
  const samePosition = sameRound && moves.length === renderedPosition.ply && lastMove?.after === renderedPosition.fen;
  if (!nextMove && !samePosition) stopPieceAnimations();
  const origins = nextMove && isPlaying() && !reducedMotion.matches && typeof board.animate === 'function'
    ? moveOrigins(lastMove) : [];
  renderedPosition = { round, ply: moves.length, fen: lastMove?.after };

  const result = outcome();
  renderBoard(result);
  renderPlayers(result);
  renderClocks();
  renderHistory();
  renderRoom(result);
  scorePrompt.update(winningScore(result));
  chat.update(room?.code, round, status === 'connected');
  const slides = origins.map(animatePiece);
  if (nextMove && isPlaying()) {
    const play = () => playWood(Boolean(lastMove.captured));
    if (slides[0]) slides[0].addEventListener('finish', play, { once: true });
    else play();
  }
}

function winningScore(result) {
  const winner = result?.winner;
  if (!winner || !matchId || (status !== 'local' && winner !== playerColor())) return null;
  const ending = clock?.expired ? 'timeout' : resigned ? 'resignation' : 'checkmate';
  const turns = moves.filter((move) => move.color === winner).length;
  return {
    score: arcadeScore('chess', turns, ending),
    match: { game: 'chess', id: matchId, winner, loser: opposite(winner), ending, moves: moves.map((move) => move.san) },
  };
}

function clearSelection() {
  selected = null;
  choices = [];
  if (promotionDialog.open) promotionDialog.close();
}

function chooseSquare(square) {
  if (!canMove()) return;
  const destinations = choices.filter((move) => move.to === square);
  if (destinations.length > 1) {
    const options = element('promotion-options');
    options.replaceChildren(...destinations.map((move) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button button-outline';
      button.setAttribute('aria-label', 'Promote to ' + pieceNames[move.promotion]);
      button.append(pieceArt(move.color + move.promotion));
      button.addEventListener('click', () => submit({ type: 'move', from: move.from, to: move.to, promotion: move.promotion }));
      return button;
    }));
    promotionDialog.showModal();
  } else if (destinations.length === 1) {
    submit({ type: 'move', from: selected, to: square });
  } else {
    selected = selected !== square && game.get(square)?.color === game.turn() ? square : null;
    choices = selected ? game.moves({ square: selected, verbose: true }) : [];
    renderBoard(null);
  }
}

board.addEventListener('click', (event) => {
  const square = event.target.closest('button')?.dataset.square;
  if (square) chooseSquare(square);
});
board.addEventListener('focusin', (event) => {
  const square = event.target.dataset.square;
  if (!square || square === focused) return;
  squares.get(focused).button.tabIndex = -1;
  focused = square;
  squares.get(focused).button.tabIndex = 0;
});
board.addEventListener('keydown', (event) => {
  const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] };
  const step = steps[event.key];
  if (!step) return;
  event.preventDefault();
  const direction = flipped ? -1 : 1;
  const file = files.indexOf(focused[0]) + step[0] * direction;
  const rank = Number(focused[1]) + step[1] * direction;
  if (files[file] && rank >= 1 && rank <= 8) squares.get(files[file] + rank).button.focus();
});

function snapshot() {
  return { type: 'state', round, matchId, moves: moves.map((move) => move.san), resigned, rematch, swapped, clock: clock?.snapshot(performance.now()) ?? null };
}

function restore(state) {
  if (!Array.isArray(state?.moves) || state.moves.length > 20000 || !Number.isSafeInteger(state.round) || state.round < 1) return false;
  if (![null, 'w', 'b'].includes(state.resigned)) return false;
  const restoredClock = ChessClock.restore(state.clock, performance.now());
  if (state.clock != null && !restoredClock) return false;
  const restoredGame = new Chess();
  const restoredMoves = [];
  try {
    for (const san of state.moves) {
      if (typeof san !== 'string' || san.length > 8) return false;
      restoredMoves.push(restoredGame.move(san, { strict: true }));
    }
  } catch {
    return false;
  }
  game = restoredGame;
  moves = restoredMoves;
  round = state.round;
  matchId = matchIdPattern.test(state.matchId ?? '') ? state.matchId : room?.side === 'w' ? matchId ?? newSeatToken() : null;
  resigned = state.resigned;
  rematch = {
    w: state.rematch?.w === 'swap' ? 'swap' : state.rematch?.w === true,
    b: state.rematch?.b === 'swap' ? 'swap' : state.rematch?.b === true,
  };
  swapped = state.swapped === true;
  clock = restoredClock;
  return true;
}

function resetGame(minutes = clock?.minutes) {
  game = new Chess();
  matchId = newSeatToken();
  moves = [];
  resigned = null;
  rematch = { w: false, b: false };
  clock = timedMinutes.includes(minutes) ? new ChessClock(minutes) : null;
}

function save(state) {
  if (!room?.code) return;
  try { sessionStorage.setItem(storageKey, JSON.stringify({ room, state: state ?? snapshot() })); } catch { /* Storage may be disabled. */ }
}

function publishState() {
  if (!room?.code) return;
  const state = snapshot();
  save(state);
  link?.send(state);
}

function readSave() {
  try { return JSON.parse(sessionStorage.getItem(storageKey)); } catch { return null; }
}

function applyAction(action, side) {
  const now = performance.now();
  if (expireTurn(now)) return;
  const result = outcome();
  if (action.type === 'rematch' && result) {
    rematch[side] = action.swap === true ? 'swap' : true;
    if ((rematch.w && rematch.b) || status === 'local' || status === 'bot') {
      const switchColours = rematch[side] === 'swap' && (status === 'bot' || rematch[opposite(side)] === 'swap');
      round += 1;
      resetGame();
      if (switchColours) {
        swapped = !swapped;
        orientToPlayer();
      }
    }
  } else if (action.type === 'resign' && !result) {
    resigned = side;
  } else if (action.type === 'move' && !result && side === game.turn()) {
    if (!squares.has(action.from) || !squares.has(action.to)) return;
    if (action.promotion !== undefined && !['q', 'r', 'b', 'n'].includes(action.promotion)) return;
    try {
      moves.push(game.move({ from: action.from, to: action.to, promotion: action.promotion }));
    } catch {
      return;
    }
  }
  syncClock(now);
  clearSelection();
}

function clearPending() {
  clearTimeout(requestTimer);
  pending = false;
}

function stopBot() {
  botWorker?.terminate();
  botWorker = undefined;
}

function playBotTurn() {
  if (status !== 'bot' || game.turn() === playerColor() || outcome() || botWorker) return;

  function finish(move) {
    stopBot();
    if (status !== 'bot' || game.turn() === playerColor() || outcome()) return;
    if (!move) {
      [move] = game.moves({ verbose: true });
      showToast('The bot couldn’t search and played a legal move.');
    }
    if (move) applyAction({ type: 'move', from: move.from, to: move.to, promotion: move.promotion }, game.turn());
    render();
  }

  try {
    const worker = new Worker(new URL('./bot.mjs?v=3', import.meta.url), { type: 'module' });
    botWorker = worker;
    worker.addEventListener('message', ({ data }) => { if (worker === botWorker) finish(data); });
    worker.addEventListener('error', (event) => {
      event.preventDefault();
      if (worker === botWorker) finish(null);
    });
    worker.postMessage({ history: moves.map((move) => move.san), difficulty: room.difficulty });
  } catch {
    finish(null);
  }
}

function submit(action) {
  if (pending || !isPlaying()) return;
  if (status !== 'connected' || room.side === 'w') {
    applyAction(action, playerColor() ?? game.turn());
    publishState();
  } else {
    if (!link.send({ ...action, round, ply: moves.length })) return;
    pending = true;
    clearSelection();
    requestTimer = setTimeout(() => {
      if (!pending) return;
      connectRoom(room, snapshot());
    }, 6000);
  }
  render();
  if (status === 'bot') {
    if (outcome()) stopBot();
    else playBotTurn();
  }
}

function receive(message) {
  if (message.type === 'quick-chat') {
    chat.receive(message);
    return;
  }
  if (room.side === 'w') {
    if (message.round === round && message.ply === moves.length) applyAction(message, opposite(playerColor()));
    publishState();
  } else {
    const previousSwap = swapped;
    if (message.type !== 'state' || !restore(message)) return;
    if (swapped !== previousSwap) orientToPlayer();
    clearPending();
    clearSelection();
    save();
  }
  render();
}

function connectRoom(nextRoom, state, { minutes = 0, onCodeTaken } = {}) {
  stopBot();
  link?.stop();
  clearPending();
  clearSelection();
  room = nextRoom;
  round = 1;
  matchId = newSeatToken();
  swapped = false;
  if (!restore(state)) resetGame(minutes);
  clock?.setTurn(null, performance.now());
  orientToPlayer();
  save();

  link = new RoomLink({
    gameId: 'chess',
    code: room.code,
    hosting: room.side === 'w',
    token: room.token,
    waitForHost: Boolean(room.joined || moves.length),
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
      if (next === 'connected') {
        room.joined = true;
      } else {
        clearPending();
        clearSelection();
        if (room.side === 'b') clock?.setTurn(null, performance.now());
      }
      syncClock();
      if (next === 'connected' && room.side === 'w') publishState();
      else save();
      render();
    },
  });
  link.start();
}

function join(code) {
  const stored = readSave();
  const previous = stored?.room?.side === 'b' && stored.room.code === code ? stored : null;
  const url = new URL(location.href);
  url.hash = 'room=' + code;
  history.replaceState(null, '', url);
  connectRoom(previous?.room ?? { side: 'b', code, token: newSeatToken() }, previous?.state);
}

function leave() {
  stopBot();
  link?.stop();
  link = null;
  room = null;
  status = 'idle';
  round = 1;
  swapped = false;
  flipped = false;
  clearPending();
  clearSelection();
  resetGame(0);
  try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
  const url = new URL(location.href);
  url.hash = '';
  history.replaceState(null, '', url);
  positionBoard();
  render();
  element('create-room').focus();
}

function confirmAction(title, detail, actionLabel, action) {
  const dialog = element('confirm-dialog');
  element('confirm-title').textContent = title;
  element('confirm-detail').textContent = detail;
  element('confirm-action').textContent = actionLabel;
  dialog.returnValue = '';
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'confirm') action();
  }, { once: true });
  dialog.showModal();
}

function showToast(message) {
  clearTimeout(toastTimer);
  element('toast').textContent = message;
  toastTimer = setTimeout(() => { element('toast').textContent = ''; }, 2700);
}

async function copy(value, title, confirmation) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(confirmation);
  } catch {
    const field = element('copy-text');
    element('copy-title').textContent = title;
    field.value = value;
    element('copy-dialog').showModal();
    field.select();
  }
}

function createRoom(minutes, retries = 3) {
  const onCodeTaken = retries ? () => createRoom(minutes, retries - 1) : undefined;
  connectRoom({ side: 'w', code: newRoomCode() }, undefined, { minutes, onCodeTaken });
}

const joinInput = element('invite-input');

function clearJoinError() {
  element('join-error').textContent = '';
  joinInput.removeAttribute('aria-invalid');
}

function showJoinDialog(code = '') {
  clearJoinError();
  joinInput.value = code;
  element('join-dialog').showModal();
  joinInput.select();
}

element('create-room').addEventListener('click', () => createRoom(Number(timeControl.value)));
element('join-room').addEventListener('click', () => showJoinDialog());
element('edit-code').addEventListener('click', () => showJoinDialog(room.code));
joinInput.addEventListener('input', clearJoinError);
element('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = parseRoomCode(joinInput.value);
  if (!code) {
    element('join-error').textContent = 'Enter a six-character room code or paste an invite link.';
    joinInput.setAttribute('aria-invalid', 'true');
    joinInput.focus();
    return;
  }
  element('join-dialog').close();
  join(code);
});
function startSolo(minutes, difficulty) {
  resetGame(minutes);
  swapped = false;
  room = difficulty ? { side: 'w', difficulty } : { side: null };
  status = difficulty ? 'bot' : 'local';
  syncClock();
  render();
  squares.get(focused).button.focus({ preventScroll: true });
}

element('local-game').addEventListener('click', () => startSolo(Number(timeControl.value)));
element('bot-game').addEventListener('click', () => {
  botTimeControl.value = timeControl.value;
  element('bot-dialog').showModal();
});
element('bot-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const difficulty = new FormData(event.currentTarget).get('difficulty');
  element('bot-dialog').close();
  startSolo(Number(botTimeControl.value), difficulty);
});
element('flip').addEventListener('click', () => {
  flipped = !flipped;
  positionBoard();
  const result = outcome();
  renderBoard(result);
  renderPlayers(result);
  renderClocks();
});
element('copy-invite').addEventListener('click', () => {
  const url = new URL(location.href);
  url.hash = 'room=' + room.code;
  copy(url.href, 'Invite link', 'Invite link copied.');
});
element('copy-code').addEventListener('click', () => copy(room.code, 'Room code', 'Room code copied.'));
element('copy-pgn').addEventListener('click', () => {
  const result = outcome();
  const value = !result ? '*' : result.winner === 'w' ? '1-0' : result.winner === 'b' ? '0-1' : '1/2-1/2';
  game.setHeader('Result', value);
  copy(game.pgn(), 'Game notation (PGN)', 'Game notation copied.');
});
element('resign').addEventListener('click', () => {
  const color = colors[playerColor() ?? game.turn()];
  confirmAction('Resign from this game?', color + ' will concede the game.', 'Resign', () => submit({ type: 'resign' }));
});
element('rematch').addEventListener('click', () => submit({ type: 'rematch', swap: rematch[opposite(playerColor())] === 'swap' }));
element('swap-rematch').addEventListener('click', () => submit({ type: 'rematch', swap: true }));

function renderSound() {
  const button = element('sound');
  button.textContent = soundEnabled() ? 'Sound on' : 'Sound off';
  button.setAttribute('aria-pressed', String(soundEnabled()));
}

element('sound').addEventListener('click', () => {
  toggleSound();
  renderSound();
});
document.addEventListener('pointerdown', unlockSound);
document.addEventListener('keydown', unlockSound);
renderSound();
function returnToLobby() {
  if (moves.length && !outcome()) {
    confirmAction('Leave this game?', 'The current game will end for you.', 'Leave game', leave);
  } else {
    leave();
  }
}
element('leave').addEventListener('click', returnToLobby);
document.querySelector('.wordmark').addEventListener('click', (event) => {
  if (!room || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  returnToLobby();
});
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

function codeFromAddress() {
  return /^#room=/i.test(location.hash) ? parseRoomCode(location.hash) : null;
}

function openFromAddress() {
  const code = codeFromAddress();
  const previous = readSave();
  if (code) join(code);
  else if (previous?.room?.side === 'w' && parseRoomCode(previous.room.code)) connectRoom(previous.room, previous.state);
  else {
    positionBoard();
    render();
  }
}

window.addEventListener('pagehide', () => {
  if (room?.code && room.side === 'w') {
    const now = performance.now();
    expireTurn(now);
    clock?.setTurn(null, now);
    save();
  }
  clearTimeout(clockTimer);
  link?.stop();
  stopBot();
  stopPieceAnimations();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  if (room?.code) {
    openFromAddress();
  } else {
    tickClock();
    if (status === 'bot') playBotTurn();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tickClock();
});
window.addEventListener('hashchange', () => {
  const code = codeFromAddress();
  if (code && code !== room?.code) join(code);
});
openFromAddress();
for (const id of ['create-room', 'join-room', 'bot-game', 'local-game', 'flip', 'sound']) element(id).disabled = false;
