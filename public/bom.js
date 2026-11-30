import { LocalizedError, message } from './messages.js';
import { readCsv } from './csv.js';

export const maxBomItems = 200;
const bomNameKey = (name) => name.trim().normalize('NFC').toLocaleLowerCase('pt-BR');

export function bomCatalog(parts) {
  const byName = new Map();
  const byId = new Map();
  for (const part of parts) {
    const key = bomNameKey(part.name);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(part);
    byId.set(part.id, part);
  }
  return { byName, byId };
}

export function matchBomPart(item, catalog) {
  const linked = catalog.byId.get(item.partId);
  if (linked) return { part: linked };
  const named = catalog.byName.get(bomNameKey(item.name)) ?? [];
  const matches = item.unit ? named.filter((part) => part.unit === item.unit) : named;
  if (matches.length === 1) return { part: matches[0] };
  if (matches.length > 1) return { issue: 'ambiguous' };
  return { issue: named.length ? 'unit' : 'missing' };
}

export function checkBom(items, parts, positions) {
  const catalog = bomCatalog(parts);
  const stock = new Map();
  for (const position of positions) {
    if (position.archived || position.deleted) continue;
    const entry = stock.get(position.part_id) ?? { available: 0, count: 0, position };
    entry.available += position.quantity;
    entry.count++;
    stock.set(position.part_id, entry);
  }
  const requirements = new Map();
  for (const item of items) {
    const { part, issue } = matchBomPart(item, catalog);
    const key = part?.id ?? JSON.stringify([bomNameKey(item.name), item.unit ?? '']);
    if (!requirements.has(key)) requirements.set(key, { name: part?.name ?? item.name, unit: part?.unit ?? item.unit,
      partId: part?.id ?? null, quantity: 0, issue });
    requirements.get(key).quantity += item.quantity;
  }
  return [...requirements.values()].map((line) => {
    const entry = stock.get(line.partId);
    const available = entry?.available ?? 0;
    const shortfall = Math.max(0, line.quantity - available);
    return { ...line, available, shortfall, status: line.issue ?? (shortfall ? 'shortage' : 'ready'),
      position: entry?.count === 1 ? entry.position : null };
  });
}

const csvUnits = new Map([
  ['', null], ['un', 'un'], ['unidade', 'un'], ['unidades', 'un'], ['pcs', 'un'],
  ['cm', 'cm'], ['centímetro', 'cm'], ['centímetros', 'cm'], ['centimetros', 'cm'],
  ['unit', 'un'], ['units', 'un'], ['centimeter', 'cm'], ['centimeters', 'cm'],
]);

export function parseBomCsv(text) {
  const [labels, ...records] = readCsv(text);
  const keys = labels.map(bomNameKey);
  const nameIndex = keys.findIndex((key) => ['peça', 'peca', 'item', 'nome', 'part', 'name'].includes(key));
  const qtyIndex = keys.findIndex((key) => ['quantidade', 'qtd', 'qty', 'quantity'].includes(key));
  const unitIndex = keys.findIndex((key) => ['unidade', 'unit'].includes(key));
  if (nameIndex < 0 || qtyIndex < 0) throw new LocalizedError(message('O CSV precisa ter as colunas Peça e Quantidade. Unidade é opcional.'));
  const items = [];
  for (const [index, row] of records.entries()) {
    if (!row.some(Boolean)) continue;
    const name = row[nameIndex];
    const value = row[qtyIndex];
    const quantity = Number(value);
    const unit = bomNameKey(row[unitIndex] ?? '');
    if (row.length !== labels.length || !name || name.length > 120 || /[\x00-\x1f\x7f]/.test(name) ||
        !/^\d+$/.test(value ?? '') || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999_999_999 || !csvUnits.has(unit)) {
      throw new LocalizedError(message`Revise o registro ${index + 2} do CSV. Use nome, quantidade inteira positiva e unidade un ou cm.`);
    }
    items.push({ name, quantity, unit: csvUnits.get(unit) });
  }
  if (!items.length) throw new LocalizedError(message('Inclua pelo menos uma peça no CSV.'));
  if (items.length > maxBomItems) throw new LocalizedError(message`Importe até ${maxBomItems} linhas por BOM.`);
  return items;
}
