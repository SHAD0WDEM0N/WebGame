const preference = 'chess-room-sound';
let enabled = false;
let audio;
let wood;

try { enabled = localStorage.getItem(preference) === 'on'; } catch { /* Storage is optional. */ }

export function soundEnabled() {
  return enabled;
}

export function unlockSound() {
  if (!enabled || !globalThis.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch { /* Sound is optional. */ }
}

export function toggleSound() {
  enabled = !enabled;
  try { localStorage.setItem(preference, enabled ? 'on' : 'off'); } catch { /* Storage is optional. */ }
  unlockSound();
}

export function playWood(capture = false) {
  if (!enabled || audio?.state !== 'running') return;
  if (!wood) {
    wood = audio.createBuffer(1, Math.ceil(audio.sampleRate * .12), audio.sampleRate);
    const samples = wood.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      const time = index / audio.sampleRate;
      const knock = Math.sin(2 * Math.PI * 430 * time) + .35 * Math.sin(2 * Math.PI * 810 * time);
      samples[index] = .15 * knock * Math.exp(-75 * time) + .11 * (Math.random() * 2 - 1) * Math.exp(-225 * time);
    }
  }
  const source = audio.createBufferSource();
  source.buffer = wood;
  source.playbackRate.value = capture ? .78 : 1;
  source.connect(audio.destination);
  source.start();
}
