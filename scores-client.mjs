import { arcadeName } from './arcade-score.mjs';

const endpoint = 'https://webgame-arcade-scores.vercel.app/api/leaderboard';

async function readResponse(response) {
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Try again shortly.');
  return result;
}

export async function getScores(game, signal) {
  const url = new URL(endpoint);
  url.searchParams.set('game', game);
  return (await readResponse(await fetch(url, { signal }))).entries;
}

export function createScorePrompt(button, dialog, notify) {
  const form = dialog.querySelector('form');
  const error = dialog.querySelector('.form-error');
  const publish = form.querySelector('[type="submit"]');
  const posted = new Set();
  let current;
  let submitting = false;

  function update(result) {
    current = result;
    const alreadyPosted = result && posted.has(result.match.id);
    button.hidden = !result;
    button.disabled = Boolean(alreadyPosted);
    button.textContent = alreadyPosted ? 'Score posted' : 'Post score';
  }

  button.addEventListener('click', () => {
    if (!current || submitting) return;
    form.reset();
    error.textContent = '';
    dialog.querySelector('.score-value').textContent = current.score.toLocaleString('en-GB') + ' points';
    dialog.showModal();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!current || submitting) return;
    const name = arcadeName(new FormData(form).get('name'));
    if (!name) {
      error.textContent = 'Use up to 16 letters, numbers or simple punctuation.';
      return;
    }
    const { match } = current;
    submitting = true;
    publish.disabled = true;
    publish.textContent = 'Publishing…';
    error.textContent = '';
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, result: match }),
        signal: AbortSignal.timeout(12000),
      });
      await readResponse(response);
      posted.add(match.id);
      update(current);
      dialog.close();
      notify('Score posted to the arcade leaderboard.');
    } catch (reason) {
      error.textContent = reason?.name === 'TypeError' || reason?.name === 'TimeoutError'
        ? 'Could not reach the leaderboard. Try again shortly.' : reason.message;
    } finally {
      submitting = false;
      publish.disabled = false;
      publish.textContent = 'Publish score';
    }
  });
  return { update };
}
