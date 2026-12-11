import { getScores } from '../scores-client.mjs';

const picker = document.getElementById('score-game');
const status = document.getElementById('scores-status');
const table = document.getElementById('scores-table');
const body = table.querySelector('tbody');
let request;

async function loadScores() {
  request?.abort();
  const next = new AbortController();
  request = next;
  table.hidden = true;
  status.hidden = false;
  status.textContent = 'Loading scores…';
  try {
    const scores = await getScores(picker.value, AbortSignal.any([next.signal, AbortSignal.timeout(12000)]));
    if (request !== next) return;
    body.replaceChildren(...scores.map(({ name, score }, index) => {
      const row = document.createElement('tr');
      for (const text of [index + 1, name, score.toLocaleString('en-GB')]) {
        const cell = document.createElement('td');
        cell.textContent = String(text);
        row.append(cell);
      }
      return row;
    }));
    table.hidden = !scores.length;
    status.hidden = Boolean(scores.length);
    status.textContent = scores.length ? '' : 'No scores yet. Win a game to post the first.';
  } catch {
    if (request === next) status.textContent = 'The leaderboard is unavailable. Refresh to try again.';
  }
}

const requested = new URLSearchParams(location.search).get('game');
if ([...picker.options].some((option) => option.value === requested)) picker.value = requested;
picker.addEventListener('change', loadScores);
window.addEventListener('pageshow', (event) => { if (event.persisted) loadScores(); });
loadScores();
