import { shipCells, shipLengths, size } from './rules.mjs';

function pick(items, random) {
  return items[Math.floor(random() * items.length)] ?? null;
}

function neighbours(cell) {
  const col = cell % size;
  return [
    cell >= size ? cell - size : -1,
    cell < size * (size - 1) ? cell + size : -1,
    col > 0 ? cell - 1 : -1,
    col < size - 1 ? cell + 1 : -1,
  ];
}

export function chooseTarget(shots, level, random = Math.random) {
  const tried = new Set(shots.map(({ at }) => at));
  const open = Array.from({ length: size * size }, (_, cell) => cell).filter((cell) => !tried.has(cell));
  if (level === 'easy' || !open.length) return pick(open, random);

  const sunk = new Set(shots.flatMap((shot) => shot.sunk));
  const hits = new Set(shots.filter((shot) => shot.hit && !sunk.has(shot.at)).map(({ at }) => at));
  const around = [...new Set([...hits].flatMap(neighbours))].filter((cell) => cell >= 0 && !tried.has(cell));
  if (level === 'medium') return pick(around.length ? around : open, random);

  const misses = new Set(shots.filter((shot) => !shot.hit).map(({ at }) => at));
  const lengths = [...shipLengths];
  for (const shot of shots) {
    const index = lengths.indexOf(shot.sunk.length);
    if (index !== -1) lengths.splice(index, 1);
  }
  const scores = Array(size * size).fill(0);
  for (const length of lengths) {
    for (let start = 0; start < scores.length; start += 1) {
      for (const vertical of [false, true]) {
        const cells = shipCells(start, length, vertical);
        if (!cells.length || cells.some((cell) => misses.has(cell) || sunk.has(cell))) continue;
        const knownHits = cells.filter((cell) => hits.has(cell)).length;
        for (const cell of cells) if (!tried.has(cell)) scores[cell] += knownHits ? 6 ** knownHits : 1;
      }
    }
  }
  const best = Math.max(...open.map((cell) => scores[cell]));
  return pick(open.filter((cell) => scores[cell] === best), random);
}
