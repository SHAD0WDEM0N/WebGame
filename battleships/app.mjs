import { RoomLink, newRoomCode, newSeatToken, parseRoomCode } from '../room.mjs?v=2';
import { createQuickChat } from '../quick-chat.mjs';
import { arcadeScore, matchIdPattern } from '../arcade-score.mjs';
import { createScorePrompt } from '../scores-client.mjs';
import { difficulties, mountMatchClock, mountMatchOptions, scheduleBot } from '../match-tools.mjs';
import {
  size, shipLengths, otherSide, sideToFire, shipCells, validFleet, randomFleet,
  shotsBy, assessShot, canFire, shotWinner, validShot, replayShots,
} from './rules.mjs';
import { chooseTarget } from './bot.mjs';

const element = (id) => document.getElementById(id);
const input = element('invite-input');
const storageKey = 'table-games-battleships-v1';
let room = null;
let link = null;
let status = 'idle';
let difficulty;
let match = newRound(1);
let fleet = [];
let botFleet = [];
let vertical = false;
let selectedShip = null;
let previewCell = null;
let placementError = '';
let requestTimer;
let awaiting = false;
let toastTimer;
let answeredShot;

const chat = createQuickChat(element('quick-chat'), (message) => link?.send(message));
const scorePrompt = createScorePrompt(element('post-score'), element('score-dialog'), toast);
const timing = mountMatchClock({
  w: element('player-w').querySelector('.player-clock'),
  b: element('player-b').querySelector('.player-clock'),
}, () => room?.hosting !== false, () => {
  publish();
  render();
});
const bot = scheduleBot(() => status === 'bot' && bothReady() && !winner() && sideToFire(match.shots) === 'b', () => {
  const cell = chooseTarget(shotsBy(match.shots, 'b'), difficulty);
  if (cell !== null) apply({ type: 'fire', at: cell }, 'b');
  render();
}, 490);
const settings = mountMatchOptions(element('match-options'), element('bot-game'), {
  easy: 'Fires at random squares.',
  medium: 'Searches around its hits.',
  hard: 'Tracks patterns and the ships left afloat.',
}, (level, minutes) => {
  status = 'bot';
  difficulty = level;
  timing.reset(minutes);
  prepareRound(1);
  render();
});

const targetCells = buildGrid('target-grid', (at) => {
  if (canAim(at)) submit({ type: 'fire', at });
});
const fleetCells = buildGrid('fleet-grid', placeShip);

function newRound(round) {
  return { round, id: newSeatToken(), ready: { w: false, b: false }, shots: [], pending: null, rematch: { w: false, b: false } };
}

function prepareRound(round) {
  match = newRound(round);
  resetPlacement();
  if (status === 'bot') {
    match.ready.b = true;
    botFleet = randomFleet();
  }
}

function resetPlacement(ships = []) {
  fleet = ships;
  vertical = false;
  selectedShip = null;
  previewCell = null;
  placementError = '';
}

function seat() { return room?.hosting === false ? 'b' : 'w'; }
function playing() { return status === 'connected' || status === 'bot'; }
function bothReady() { return match.ready.w && match.ready.b; }
function winner() { return timing.expired ? otherSide(timing.expired) : shotWinner(match.shots); }
function canPlace() { return playing() && !match.ready[seat()] && !awaiting; }

function canAim(at) {
  return playing() && bothReady() && !winner() && !awaiting && match.pending === null &&
    sideToFire(match.shots) === seat() && canFire(match.shots, at);
}

function coordinates(at) {
  return String.fromCharCode(65 + at % size) + (Math.floor(at / size) + 1);
}

function buildGrid(id, activate) {
  const grid = element(id);
  const cells = Array.from({ length: size * size }, (_, at) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.cell = String(at);
    button.tabIndex = at === 0 ? 0 : -1;
    button.className = 'naval-cell';
    const mark = document.createElement('span');
    mark.setAttribute('aria-hidden', 'true');
    mark.className = 'mark';
    button.append(mark);
    button.addEventListener('click', () => activate(at));
    button.addEventListener('keydown', (event) => {
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -size, ArrowDown: size }[event.key];
      if (!offset) return;
      event.preventDefault();
      const next = at + offset;
      if (!cells[next] || (Math.abs(offset) === 1 && Math.floor(next / size) !== Math.floor(at / size))) return;
      cells[next].focus();
    });
    button.addEventListener('focus', () => {
      const previous = grid.querySelector('[tabindex="0"]');
      if (previous) previous.tabIndex = -1;
      button.tabIndex = 0;
      if (id === 'fleet-grid') previewPlacement(at);
    });
    if (id === 'fleet-grid') button.addEventListener('pointerenter', () => previewPlacement(at));
    grid.append(button);
    return button;
  });
  if (id === 'fleet-grid') grid.addEventListener('pointerleave', () => previewPlacement(null));
  return cells;
}

function placementAt(at) {
  const index = selectedShip ?? fleet.length;
  const length = shipLengths[index];
  if (!length) return null;
  const cells = shipCells(at, length, vertical);
  const next = [...fleet];
  next[index] = cells;
  return { cells, next, valid: validFleet(next, false) };
}

function previewPlacement(at) {
  previewCell = at;
  const occupied = selectedShip === null && fleet.some((ship) => ship.includes(at));
  const choice = at !== null && canPlace() && !occupied ? placementAt(at) : null;
  const marks = choice ? choice.cells.length ? choice.cells : [at] : [];
  for (const [cell, button] of fleetCells.entries()) {
    button.classList.toggle('preview', Boolean(choice?.valid && marks.includes(cell)));
    button.classList.toggle('invalid-preview', Boolean(choice && !choice.valid && marks.includes(cell)));
  }
}

function placeShip(at) {
  if (!canPlace()) return;
  const existing = fleet.findIndex((ship) => ship.includes(at));
  if (selectedShip === null && existing !== -1) {
    selectedShip = existing;
    vertical = fleet[existing][1] - fleet[existing][0] === size;
    placementError = '';
    render();
    return;
  }
  const choice = placementAt(at);
  if (!choice) return;
  if (!choice.valid) {
    placementError = 'Choose open squares inside the grid for this ship.';
  } else {
    fleet = choice.next;
    selectedShip = null;
    placementError = '';
    save();
  }
  render();
}

function paintGrid(cells, fired, own) {
  const marks = new Map(fired.map((shot) => [shot.at, shot]));
  const sunk = new Set(fired.flatMap((shot) => shot.sunk));
  for (const [at, button] of cells.entries()) {
    const shot = marks.get(at);
    const ship = own ? fleet.find((item) => item.includes(at)) : null;
    button.className = 'naval-cell';
    button.classList.toggle('alt', (Math.floor(at / size) + at % size) % 2 === 1);
    button.classList.toggle('miss', Boolean(shot && !shot.hit));
    button.classList.toggle('hit', Boolean(shot?.hit));
    button.classList.toggle('sunk', sunk.has(at));
    button.classList.toggle('pending', !own && match.pending === at && seat() === 'w');
    button.classList.toggle('selected-ship', own && canPlace() && selectedShip !== null && fleet[selectedShip].includes(at));
    if (ship) {
      button.dataset.ship = ship[1] - ship[0] === 1 ? 'h' : 'v';
      button.dataset.edge = at === ship[0] ? 'first' : at === ship.at(-1) ? 'last' : '';
    } else {
      delete button.dataset.ship;
      delete button.dataset.edge;
    }
    const state = sunk.has(at) ? 'sunk' : shot ? shot.hit ? 'hit' : 'miss' : ship ? 'ship' : 'unmarked';
    button.setAttribute('aria-label', coordinates(at) + ', ' + state);
    const canEdit = canPlace() && (selectedShip !== null || fleet.length < shipLengths.length || ship);
    button.setAttribute('aria-disabled', String(!(own ? canEdit : canAim(at))));
    button.firstElementChild.textContent = sunk.has(at) ? '×' : shot ? shot.hit ? '●' : '·' : '';
  }
}

const statusCopy = {
  idle: ['Ready to play', 'Start a game', 'Set up five ships. Take one shot per turn until a fleet is sunk.'],
  starting: ['Connecting', 'Opening the room', 'Connecting to the multiplayer service.'],
  listening: ['Waiting for a player', 'Your room is ready', 'Share the code or invite link with your friend.'],
  joining: ['Connecting', 'Joining the room', 'Connecting to your opponent.'],
  retrying: ['Reconnecting', 'Waiting for the host', 'Keep this tab open while we retry.'],
  reconnecting: ['Reconnecting', 'Restoring the connection', 'Keep this tab open while we reconnect.'],
  'opponent-away': ['Opponent disconnected', 'Waiting for your opponent', 'They can reopen the room in the same tab to resume.'],
  'not-found': ['Room not found', 'Room not found', 'Check that your friend opened a Battleships room.'],
  full: ['Room full', 'This room is full', 'Ask your friend for a new room code.'],
  taken: ['Room open', 'Room open in another tab', 'Close the other host tab to continue here.'],
  unsupported: ['Multiplayer unavailable', 'Could not start multiplayer', 'Try a current browser.'],
};

function render() {
  const active = playing();
  const home = seat();
  const opponent = otherSide(home);
  const result = winner();
  const doneSetup = bothReady();
  const editing = canPlace();
  let [network, title, detail] = statusCopy[status] ?? [];
  if (active) {
    network = status === 'bot' ? 'Bot · ' + difficulties[difficulty] : 'Both players connected';
    if (result) {
      title = result === home ? 'You win' : status === 'bot' ? 'Bot wins' : 'Opponent wins';
      const end = sideName(otherSide(result));
      detail = timing.expired ? (end === 'You' ? 'You ran out of time.' : end + ' ran out of time.') : 'All five ships sunk.';
      if (match.rematch[home]) detail = 'Waiting for your opponent to accept.';
    } else if (!doneSetup) {
      title = match.ready[home] ? 'Waiting for fleet' : 'Set up your fleet';
      detail = match.ready[home] ? 'Your opponent is placing ships.' : 'Choose where to place your ships, or randomise the fleet.';
    } else {
      title = match.pending !== null || awaiting ? 'Shot in progress' :
        sideToFire(match.shots) === home ? 'Your shot' : status === 'bot' ? 'Bot is aiming…' : 'Opponent’s shot';
      const last = match.shots.at(-1);
      detail = last ? coordinates(last.at) + (last.sunk.length ? ' sunk a ship.' : last.hit ? ' was a hit.' : ' was a miss.') :
        'Choose a square on the target grid.';
    }
  }
  element('network').dataset.state = status === 'connected' ? 'connected' : ['idle', 'bot'].includes(status) ? 'idle' :
    ['not-found', 'unsupported', 'full'].includes(status) ? 'error' : 'waiting';
  element('network-label').textContent = network;
  if (element('room-title').textContent !== title) element('room-title').textContent = title;
  element('room-detail').textContent = detail;
  document.querySelector('.workspace').dataset.lobby = String(!active && !match.shots.length);
  element('lobby-controls').hidden = status !== 'idle';
  element('game-controls').hidden = status === 'idle';
  const share = room?.hosting && ['listening', 'connected', 'opponent-away'].includes(status);
  element('room-share').hidden = !share;
  element('room-code').textContent = share ? room.code : '';
  element('copy-invite').hidden = !share;
  element('edit-code').hidden = status !== 'not-found';
  element('leave').textContent = room ? 'Leave room' : 'Back to lobby';
  const rematch = element('rematch');
  rematch.hidden = !active || !result;
  rematch.disabled = awaiting || match.rematch[home];
  rematch.textContent = match.rematch[home] ? 'Rematch requested' : match.rematch[opponent] ? 'Accept rematch' : 'Play again';

  element('fleet-panel').hidden = !active && !match.shots.length;
  element('target-panel').hidden = active && !doneSetup;
  element('fleet-setup').hidden = !editing;
  element('rotate').hidden = selectedShip === null && fleet.length >= shipLengths.length;
  element('rotate').setAttribute('aria-pressed', String(vertical));
  element('rotate').textContent = vertical ? 'Vertical · Rotate' : 'Horizontal · Rotate';
  element('cancel-move').hidden = selectedShip === null;
  element('clear-fleet').disabled = !fleet.length;
  element('ready-fleet').disabled = selectedShip !== null || !validFleet(fleet);
  element('placement-help').hidden = !editing;
  let placementHint = 'Tap a square to place your ' + shipLengths[fleet.length] + '-square ship.';
  if (selectedShip !== null) placementHint = 'Choose a starting square for your ' + shipLengths[selectedShip] + '-square ship.';
  else if (fleet.length === shipLengths.length) placementHint = 'Select a ship to move it, or choose Fleet ready.';
  element('placement-help').textContent = editing ? placementError || placementHint : '';

  const fired = shotsBy(match.shots, home);
  const incoming = shotsBy(match.shots, opponent);
  element('target-count').textContent = doneSetup ? fired.filter((shot) => shot.sunk.length).length + ' of 5 sunk' : '';
  element('fleet-count').textContent = active ? match.ready[home] ?
    shipLengths.length - incoming.filter((shot) => shot.sunk.length).length + ' afloat' : fleet.length + ' of 5 placed' : '';
  paintGrid(targetCells, fired, false);
  paintGrid(fleetCells, incoming, true);
  previewPlacement(previewCell);
  for (const side of ['w', 'b']) {
    const row = element('player-' + side);
    const name = status === 'idle' ? side === 'w' ? 'First fleet' : 'Second fleet' : sideName(side);
    row.querySelector('strong').textContent = name;
    row.querySelector('.player-clock').setAttribute('aria-label', name + ' time remaining');
    row.dataset.turn = String(active && doneSetup && !result && sideToFire(match.shots) === side);
  }
  chat.update(room?.code, match.round, status === 'connected');
  const ending = timing.expired ? 'timeout' : 'sunk';
  scorePrompt.update(result === home ? {
    score: arcadeScore('battleships', fired.length, ending),
    match: { game: 'battleships', id: match.id, winner: result, loser: opponent, ending, shots: match.shots },
  } : null);
  timing.paint();
  bot.sync();
}

function sideName(side) { return side === seat() ? 'You' : status === 'bot' ? 'Bot' : 'Opponent'; }

function syncClock(now) {
  timing.sync(playing() && bothReady() && !winner() && match.pending === null ? sideToFire(match.shots) : null, now);
}

function apply(action, side) {
  const now = performance.now();
  if (timing.check(now)) return;
  if (action.type === 'ready' && !winner()) {
    match.ready[side] = true;
  } else if (action.type === 'fire' && !winner() && bothReady() && match.pending === null &&
    sideToFire(match.shots) === side && canFire(match.shots, action.at)) {
    const defender = otherSide(side);
    if (status === 'bot' || defender === 'w') {
      const target = defender === 'w' ? fleet : botFleet;
      match.shots.push(assessShot(action.at, target, shotsBy(match.shots, side)));
    } else {
      match.pending = action.at;
    }
  } else if (action.type === 'shot-result' && side === 'b' && match.pending !== null &&
    action.shot?.at === match.pending && validShot(match.shots, action.shot)) {
    match.shots.push({ at: action.shot.at, hit: action.shot.hit, sunk: action.shot.sunk });
    match.pending = null;
  } else if (action.type === 'rematch' && winner()) {
    match.rematch[side] = true;
    if (status === 'bot' || (match.rematch.w && match.rematch.b)) {
      prepareRound(match.round + 1);
      timing.reset();
    }
  }
  syncClock(now);
}

function snapshot() {
  // Fleet positions stay in this tab. Only known shots and readiness travel over the room link.
  return { type: 'state', ...match, clock: timing.snapshot() };
}

function restore(state) {
  if (!Number.isSafeInteger(state?.round) || state.round < 1 || typeof state.id !== 'string' || !matchIdPattern.test(state.id)) return false;
  const shots = replayShots(state.shots);
  if (!shots) return false;
  if (state.pending !== null && (sideToFire(shots) !== 'w' || !canFire(shots, state.pending))) return false;
  if (!timing.load(state.clock)) return false;
  match = {
    round: state.round, id: state.id, shots, pending: state.pending,
    ready: { w: state.ready?.w === true, b: state.ready?.b === true },
    rematch: { w: state.rematch?.w === true, b: state.rematch?.b === true },
  };
  return true;
}

function save(state) {
  if (!room) return;
  try { sessionStorage.setItem(storageKey, JSON.stringify({ room, fleet, state: state ?? snapshot() })); } catch { /* Storage is optional. */ }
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

function clearPending() {
  clearTimeout(requestTimer);
  awaiting = false;
}

function submit(action) {
  if (!playing() || awaiting) return;
  if (room?.hosting === false) {
    if (!link.send({ ...action, round: match.round, ply: match.shots.length })) return;
    awaiting = true;
    requestTimer = setTimeout(() => connectRoom(room, { fleet, state: snapshot() }), 6000);
  } else {
    apply(action, seat());
    publish();
  }
  render();
}

function replyToShot() {
  if (room?.hosting !== false || match.pending === null || !validFleet(fleet)) return;
  const key = match.id + ':' + match.shots.length + ':' + match.pending;
  if (answeredShot === key) return;
  const sent = link.send({
    type: 'shot-result', round: match.round, ply: match.shots.length,
    shot: assessShot(match.pending, fleet, shotsBy(match.shots, 'w')),
  });
  if (sent) answeredShot = key;
}

function receive(message) {
  if (message.type === 'quick-chat') {
    chat.receive(message);
    return;
  }
  if (room.hosting) {
    if (message.round === match.round && message.ply === match.shots.length) apply(message, 'b');
    publish();
  } else {
    const previousRound = match.round;
    if (message.type !== 'state' || !restore(message)) return;
    if (previousRound !== match.round) resetPlacement();
    clearPending();
    save();
    if (status === 'connected') replyToShot();
  }
  render();
}

function connectRoom(nextRoom, stored, { minutes = 0, onCodeTaken } = {}) {
  bot.stop();
  link?.stop();
  clearPending();
  room = nextRoom;
  answeredShot = undefined;
  status = 'starting';
  prepareRound(1);
  if (!stored || !validFleet(stored.fleet, false) || !restore(stored.state)) {
    timing.reset(minutes);
  } else {
    fleet = stored.fleet;
  }
  timing.pause();
  save();
  link = new RoomLink({
    gameId: 'battleships',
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
        else { save(); replyToShot(); }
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
  const saved = readSave();
  const sameRoom = saved?.room?.hosting === false && saved.room.code === code;
  const url = new URL(location.href);
  url.hash = 'room=' + code;
  history.replaceState(null, '', url);
  connectRoom(sameRoom ? saved.room : { hosting: false, code, token: newSeatToken() }, sameRoom ? saved : null);
}

function leave() {
  link?.stop();
  link = null;
  room = null;
  status = 'idle';
  match = newRound(1);
  resetPlacement();
  bot.stop();
  timing.reset(0);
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

function toast(message) {
  clearTimeout(toastTimer);
  element('toast').textContent = message;
  toastTimer = setTimeout(() => { element('toast').textContent = ''; }, 2700);
}

async function copy(value, title) {
  try {
    await navigator.clipboard.writeText(value);
    toast(title + ' copied.');
  } catch {
    element('copy-title').textContent = title;
    element('copy-text').value = value;
    element('copy-dialog').showModal();
    element('copy-text').select();
  }
}

element('create-room').addEventListener('click', () => createRoom(settings.minutes));
element('join-room').addEventListener('click', () => showJoin());
element('edit-code').addEventListener('click', () => showJoin(room.code));
element('leave').addEventListener('click', leave);
element('rematch').addEventListener('click', () => submit({ type: 'rematch' }));
element('copy-code').addEventListener('click', () => copy(room.code, 'Room code'));
element('copy-invite').addEventListener('click', () => {
  const url = new URL(location.href);
  url.hash = 'room=' + room.code;
  copy(url.href, 'Invite link');
});
element('ready-fleet').addEventListener('click', () => {
  if (canPlace() && selectedShip === null && validFleet(fleet)) submit({ type: 'ready' });
});
element('cancel-move').addEventListener('click', () => {
  selectedShip = null;
  placementError = '';
  render();
});
element('rotate').addEventListener('click', () => {
  vertical = !vertical;
  placementError = '';
  render();
});
for (const [id, nextFleet] of [['clear-fleet', () => []], ['shuffle', randomFleet]]) {
  element(id).addEventListener('click', () => {
    if (!canPlace()) return;
    resetPlacement(nextFleet());
    save();
    render();
  });
}
element('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = parseRoomCode(input.value);
  if (code?.length !== 6) {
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
  const saved = readSave();
  if (code) join(code);
  else if (saved?.room?.hosting && parseRoomCode(saved.room.code)) connectRoom(saved.room, saved);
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
document.addEventListener('visibilitychange', () => { if (!document.hidden) timing.tick(); });
window.addEventListener('hashchange', () => {
  const code = codeFromAddress();
  if (code && code !== room?.code) join(code);
});
openFromAddress();
for (const id of ['create-room', 'join-room', 'bot-game']) element(id).disabled = false;
