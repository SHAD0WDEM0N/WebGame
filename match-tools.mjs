import { ChessClock, timedMinutes } from './clock.mjs';

export const difficulties = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

function timeField(id) {
  return '<div class="time-control"><label for="' + id + '">Time per player</label>' +
    '<select id="' + id + '"><option value="0">Untimed</option>' +
    timedMinutes.map((minutes) => '<option value="' + minutes + '">' + minutes + ' minutes</option>').join('') +
    '</select></div>';
}

export function mountMatchOptions(mount, botButton, descriptions, startBot) {
  mount.innerHTML = timeField('time-control');
  const time = mount.querySelector('select');
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.id = 'bot-dialog';
  dialog.setAttribute('aria-labelledby', 'bot-title');
  dialog.innerHTML = '<form><h2 id="bot-title">Play vs bot</h2><fieldset class="difficulty-options">' +
    '<legend>Difficulty</legend>' + Object.entries(difficulties).map(([id, label]) =>
      '<label class="difficulty-choice"><input type="radio" name="difficulty" value="' + id + '"' +
      (id === 'medium' ? ' checked' : '') + '><span><strong>' + label + '</strong><small></small></span></label>').join('') +
    '</fieldset>' + timeField('bot-time-control') +
    '<div class="dialog-actions"><button class="button button-outline" type="button">Cancel</button>' +
    '<button class="button button-primary" type="submit">Start game</button></div></form>';
  for (const label of dialog.querySelectorAll('.difficulty-choice')) {
    label.querySelector('small').textContent = descriptions[label.querySelector('input').value];
  }
  document.body.append(dialog);
  const botTime = dialog.querySelector('select');
  botButton.addEventListener('click', () => {
    botTime.value = time.value;
    dialog.showModal();
  });
  dialog.querySelector('[type=button]').addEventListener('click', () => dialog.close());
  dialog.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const difficulty = new FormData(event.currentTarget).get('difficulty');
    if (!Object.hasOwn(difficulties, difficulty)) return;
    dialog.close();
    startBot(difficulty, Number(botTime.value));
  });
  return { get minutes() { return Number(time.value); } };
}

export function mountMatchClock(views, authority, onTimeout) {
  let clock = null;
  let timer;
  function stop() { clearTimeout(timer); }
  function check(now = performance.now()) { return authority() && Boolean(clock?.expire(now)); }
  function tick() {
    if (check()) onTimeout();
    else paint();
  }
  function paint() {
    stop();
    const now = performance.now();
    for (const [side, label] of Object.entries(views)) {
      label.hidden = !clock;
      if (!clock) continue;
      const seconds = Math.ceil(clock.timeLeft(side, now) / 1000);
      label.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      label.dataset.active = String(clock.active === side);
      label.dataset.low = String(seconds <= 10);
    }
    if (!clock?.active) return;
    const remaining = clock.timeLeft(clock.active, now);
    if (remaining || authority()) timer = setTimeout(tick, Math.max(1, remaining % 1000 || Math.min(remaining, 1000)));
  }
  return {
    reset(minutes = clock?.minutes) { clock = timedMinutes.includes(minutes) ? new ChessClock(minutes) : null; },
    load(state) {
      const restored = ChessClock.restore(state, performance.now());
      if (state != null && !restored) return false;
      clock = restored;
      return true;
    },
    sync(turn, now = performance.now()) {
      if (authority() && !check(now)) clock?.setTurn(turn, now);
    },
    pause(now = performance.now()) { clock?.setTurn(null, now); },
    snapshot() { return clock?.snapshot(performance.now()) ?? null; },
    get expired() { return clock?.expired; },
    check, paint, tick, stop,
  };
}

export function scheduleBot(canMove, move, delay = 360) {
  let timer;
  function stop() {
    clearTimeout(timer);
    timer = undefined;
  }
  return {
    stop,
    sync() {
      if (!canMove()) return stop();
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (canMove()) move();
      }, delay);
    },
  };
}
