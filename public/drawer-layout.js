export const columnName = (x) => x < 26 ? String.fromCharCode(65 + x) : `A${String.fromCharCode(39 + x)}`;
export const hasGrid = (location) => Boolean(location?.columns_count && location.rows_count);

export function fitsDrawer(pot, { columns_count, rows_count }) {
  return pot.x >= 0 && pot.y >= 0 && pot.x + pot.width <= columns_count && pot.y + pot.depth <= rows_count;
}

export function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.depth && a.y + a.depth > b.y;
}

const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
};

export function adjacentPot(pot, candidates, key) {
  const [dx, dy] = directions[key];
  let nearest;
  let nearestAligned = false;
  let nearestDistance = Infinity;
  for (const other of candidates) {
    const x = other.x + other.width / 2 - pot.x - pot.width / 2;
    const y = other.y + other.depth / 2 - pot.y - pot.depth / 2;
    if (x * dx + y * dy <= 0) continue;
    const aligned = dx ? Math.abs(y) < (pot.depth + other.depth) / 2 : Math.abs(x) < (pot.width + other.width) / 2;
    const distance = Math.hypot(x, y);
    if ((aligned && !nearestAligned) || (aligned === nearestAligned && distance < nearestDistance)) {
      nearest = other;
      nearestAligned = aligned;
      nearestDistance = distance;
    }
  }
  return nearest;
}
