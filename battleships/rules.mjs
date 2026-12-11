export const size = 10;
export const shipLengths = [5, 4, 3, 3, 2];
export const fleetSize = shipLengths.reduce((total, length) => total + length, 0);
export const sides = ['w', 'b'];
export const otherSide = (side) => side === 'w' ? 'b' : 'w';
export const sideToFire = (shots) => shots.length % 2 ? 'b' : 'w';
export const isCell = (cell) => Number.isInteger(cell) && cell >= 0 && cell < size * size;

export function shipCells(start, length, vertical) {
  if (!isCell(start)) return [];
  const offset = vertical ? Math.floor(start / size) : start % size;
  if (offset + length > size) return [];
  return Array.from({ length }, (_, index) => start + index * (vertical ? size : 1));
}

function straightShip(cells, length) {
  if (!Array.isArray(cells) || cells.length !== length || !cells.every(isCell)) return false;
  const vertical = cells[1] === cells[0] + size;
  const expected = shipCells(cells[0], length, vertical);
  return expected.length === length && expected.every((cell, index) => cell === cells[index]);
}

export function validFleet(fleet, complete = true) {
  if (!Array.isArray(fleet) || fleet.length > shipLengths.length || (complete && fleet.length !== shipLengths.length)) return false;
  const occupied = new Set();
  for (const [index, cells] of fleet.entries()) {
    if (!straightShip(cells, shipLengths[index]) || cells.some((cell) => occupied.has(cell))) return false;
    cells.forEach((cell) => occupied.add(cell));
  }
  return true;
}

export function randomFleet(random = Math.random) {
  const occupied = new Set();
  const fleet = [];
  for (const length of shipLengths) {
    const legal = [];
    for (let cell = 0; cell < size * size; cell += 1) {
      for (const vertical of [false, true]) {
        const placement = shipCells(cell, length, vertical);
        if (placement.length && placement.every((part) => !occupied.has(part))) legal.push(placement);
      }
    }
    const placement = legal[Math.floor(random() * legal.length)];
    placement.forEach((cell) => occupied.add(cell));
    fleet.push(placement);
  }
  return fleet;
}

export function shotsBy(shots, side) {
  return shots.filter((_, index) => index % 2 === (side === 'w' ? 0 : 1));
}

export function assessShot(at, fleet, previousShots) {
  const ship = fleet.find((cells) => cells.includes(at));
  if (!ship) return { at, hit: false, sunk: [] };
  const hits = new Set(previousShots.filter((shot) => shot.hit).map((shot) => shot.at));
  hits.add(at);
  return { at, hit: true, sunk: ship.every((cell) => hits.has(cell)) ? [...ship] : [] };
}

export function canFire(shots, at) {
  return isCell(at) && !shotWinner(shots) && !shotsBy(shots, sideToFire(shots)).some((shot) => shot.at === at);
}

export function shotWinner(shots) {
  for (const side of sides) {
    if (shotsBy(shots, side).filter((shot) => shot.hit).length === fleetSize) return side;
  }
  return null;
}

export function validShot(shots, shot) {
  if (!shot || typeof shot.hit !== 'boolean' || !canFire(shots, shot.at) || !Array.isArray(shot.sunk)) return false;
  const previous = shotsBy(shots, sideToFire(shots));
  const hits = previous.filter((item) => item.hit).map((item) => item.at);
  if (shot.hit) hits.push(shot.at);
  const remaining = size * size - previous.length - 1;
  if (hits.length + remaining < fleetSize) return false;

  const sunk = previous.flatMap((item) => item.sunk);
  if (!shot.sunk.length) return hits.length < fleetSize;
  const length = shot.sunk.length;
  if (!shot.hit || !shot.sunk.includes(shot.at) || !straightShip(shot.sunk, length)) return false;
  const count = previous.filter((item) => item.sunk.length === length).length;
  return count < shipLengths.filter((item) => item === length).length &&
    shot.sunk.every((cell) => hits.includes(cell) && !sunk.includes(cell)) &&
    (hits.length < fleetSize || sunk.length + length === fleetSize);
}

export function replayShots(history) {
  if (!Array.isArray(history) || history.length > size * size * 2) return null;
  const shots = [];
  for (const shot of history) {
    if (!validShot(shots, shot)) return null;
    shots.push({ at: shot.at, hit: shot.hit, sunk: [...shot.sunk] });
  }
  return shots;
}
