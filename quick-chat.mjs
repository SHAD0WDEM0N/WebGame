const phrases = {
  hello: 'Hey!',
  great: 'Great move!',
  close: 'That was close!',
  gg: 'Good game!',
  again: 'Rematch?',
};

export function createQuickChat(panel, send) {
  const messages = panel.querySelector('ol');
  const choices = panel.querySelector('.chat-choices');
  const empty = panel.querySelector('.empty-chat');
  let scope = null;
  let roundNumber;

  function append(from, id) {
    empty.hidden = true;
    if (messages.childElementCount >= 8) messages.firstElementChild.remove();
    const entry = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = from;
    entry.append(name, ' ' + phrases[id]);
    messages.append(entry);
    messages.scrollTop = messages.scrollHeight;
  }

  for (const [id, text] of Object.entries(phrases)) {
    const button = document.createElement('button');
    button.className = 'button button-outline';
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      if (!panel.hidden && send({ type: 'quick-chat', round: roundNumber, phrase: id })) append('You', id);
    });
    choices.append(button);
  }

  return {
    update(code, round, connected) {
      const key = code ? code + ':' + round : null;
      panel.hidden = !connected;
      if (key === scope) return;
      scope = key;
      roundNumber = round;
      messages.replaceChildren();
      empty.hidden = false;
    },
    receive(message) {
      if (!panel.hidden && message.round === roundNumber && typeof message.phrase === 'string' && Object.hasOwn(phrases, message.phrase)) {
        append('Opponent', message.phrase);
      }
    },
  };
}
