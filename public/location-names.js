const codePrefixes = {
  armario: 'A',
  gaveta: 'G',
};

/**
 * Suggest the first unused automatic name for a location.
 * Drawer names are scoped to their selected parent; cabinet names are root-level.
 *
 * @param {Array<{id: number|string, parent_id: number|string|null, kind: string, name: string}>} locations
 * @param {string} kind
 * @param {number|string|null} parentId
 * @returns {string}
 */
export function suggestLocationName(locations, kind, parentId = null) {
  const prefix = codePrefixes[kind];
  if (!prefix || !Array.isArray(locations)) return '';

  if (kind === 'gaveta') {
    if (parentId === null || parentId === undefined || parentId === '') return '';
    if (!locations.some((location) => String(location.id) === String(parentId))) return '';
  }

  const sameScope = locations.filter((location) => {
    if (kind === 'armario') return location.parent_id === null || location.parent_id === undefined;
    return location.parent_id !== null && location.parent_id !== undefined
      && String(location.parent_id) === String(parentId);
  });
  const occupied = new Set();
  const codePattern = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const location of sameScope) {
    const match = String(location.name ?? '').trim().match(codePattern);
    if (match) occupied.add(Number(match[1]));
  }

  for (let number = 1; ; number += 1) {
    const code = `${prefix}${String(number).padStart(2, '0')}`;
    if (!occupied.has(number)) return code;
  }
}
