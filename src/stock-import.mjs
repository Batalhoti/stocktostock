import { LocalizedError, message } from '../public/messages.js';
import { maxCsvBytes, readCsv } from '../public/csv.js';
import { hasGrid } from '../public/drawer-layout.js';
import { normalized } from '../public/ui.js';
import { stockCategory } from './categories.mjs';
import { writeTransaction } from './storage.mjs';
import { HttpError, text, whole } from './validation.mjs';

export const maxStockImportPayload = maxCsvBytes * 6 + 1024;
const maxRecords = 1000;
const fields = new Map([
  ['tipo', 'kind'], ['type', 'kind'], ['endereco', 'address'], ['local', 'address'], ['location', 'address'], ['address', 'address'],
  ['nome', 'name'], ['name', 'name'], ['peca', 'name'], ['part', 'name'], ['nomedapeca', 'name'], ['item', 'name'],
  ['categoria', 'category'], ['category', 'category'], ['quantidade', 'quantity'], ['qtd', 'quantity'], ['quantity', 'quantity'], ['qty', 'quantity'],
  ['unidade', 'unit'], ['unit', 'unit'], ['posicao', 'position'], ['position', 'position'],
  ['largura', 'width'], ['width', 'width'], ['profundidade', 'depth'], ['depth', 'depth'],
  ['colunas', 'columns'], ['columns', 'columns'], ['linhas', 'rows'], ['rows', 'rows'], ['grade', 'grid'], ['grid', 'grid'],
]);
const kinds = new Map([
  ['', 'part'], ['peca', 'part'], ['item', 'part'], ['pote', 'part'],
  ['armario', 'armario'], ['gaveteiro', 'gaveteiro'], ['gaveta', 'gaveta'], ['grid', 'gaveta'],
  ['prateleira', 'prateleira'], ['caixa', 'caixa'],
  ['part', 'part'], ['bin', 'part'], ['cabinet', 'armario'], ['drawerunit', 'gaveteiro'],
  ['drawer', 'gaveta'], ['shelf', 'prateleira'], ['box', 'caixa'],
]);
const units = new Map([
  ['un', 'un'], ['unidade', 'un'], ['unidades', 'un'],
  ['cm', 'cm'], ['centimetro', 'cm'], ['centimetros', 'cm'],
  ['pcs', 'un'], ['unit', 'un'], ['units', 'un'], ['centimeter', 'cm'], ['centimeters', 'cm'],
]);
const gridChoices = new Map([['sim', true], ['yes', true], ['nao', false], ['no', false]]);
const isRoot = (kind) => kind === 'armario' || kind === 'gaveteiro';
const locationKey = (parentId, name) => JSON.stringify([parentId, name.normalize('NFC').toLocaleLowerCase('pt-BR')]);

function inRecord(number, run) {
  try { return run(); }
  catch (error) {
    if (!(error instanceof HttpError)) throw error;
    throw new HttpError(error.status, message`Registro ${number} do CSV. ${error.entry}`);
  }
}

function parseImport(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new HttpError(400, message('Escolha um arquivo CSV ou cole o conteúdo.'));
  if (Buffer.byteLength(csv) > maxCsvBytes) throw new HttpError(413, message('O CSV deve ter até 512 KB.'));
  let records;
  try { records = readCsv(csv); }
  catch (error) {
    if (!(error instanceof LocalizedError)) throw error;
    throw new HttpError(400, error.entry);
  }
  const [headers, ...data] = records;
  const columns = headers.map((header) => fields.get(normalized(header)));
  const known = columns.filter(Boolean);
  if (!known.includes('name')) throw new HttpError(400, message('Inclua a coluna Nome ou Peça no CSV.'));
  if (new Set(known).size !== known.length) throw new HttpError(400, message('Remova as colunas duplicadas do CSV.'));
  const rows = [];
  for (const [index, cells] of data.entries()) {
    if (!cells.some(Boolean)) continue;
    if (rows.length === maxRecords) throw new HttpError(400, message`Importe até ${maxRecords} registros por arquivo.`);
    const number = index + 2;
    rows.push(inRecord(number, () => {
      if (cells.slice(columns.length).some(Boolean)) throw new HttpError(400, message('Há valores além das colunas do cabeçalho.'));
      const row = Object.fromEntries(columns.flatMap((key, i) => key ? [[key, cells[i] ?? '']] : []));
      const kind = kinds.get(normalized(row.kind ?? ''));
      if (!kind) throw new HttpError(400, message('Escolha um tipo de cadastro válido.'));
      const address = text(row.address, message('o endereço'), { max: 4096, required: false });
      const path = address ? address.split(/ +\/ +/).map((name) => text(name.replaceAll('\\/', '/'), message('o nome do endereço'), { max: 80 })) : [];
      return { ...row, kind, path, number };
    }));
  }
  if (!rows.length) throw new HttpError(400, message('Inclua pelo menos um registro no CSV.'));
  return rows;
}

function gridPlacement(row, location) {
  if (!hasGrid(location)) {
    if (row.position || row.width || row.depth) throw new HttpError(400, message('Preencha posição, largura e profundidade apenas em endereços com grade.'));
    return {};
  }
  const cell = /^([A-Z]{1,2})([1-9]\d?)$/.exec((row.position ?? '').toUpperCase());
  if (!cell) throw new HttpError(400, message('Informe a posição do pote, como A1.'));
  const x = [...cell[1]].reduce((column, letter) => 26 * column + letter.charCodeAt(0) - 64, 0) - 1;
  return { x, y: Number(cell[2]) - 1, width: row.width || 1, depth: row.depth || 1 };
}

export function importStock(inventory, { locationId, csv }) {
  const rows = parseImport(csv);
  return writeTransaction(inventory.db, () => {
    const rootId = locationId == null ? null : inventory.locate(whole(locationId, message('o endereço da importação'))).id;
    const index = new Map();
    function remember(location) {
      const key = locationKey(location.parent_id, location.name);
      const entries = index.get(key) ?? [];
      entries.push(location);
      index.set(key, entries);
    }
    for (const location of inventory.locations()) remember(location);
    function child(parentId, name) {
      const entries = index.get(locationKey(parentId, name)) ?? [];
      if (entries.length > 1) throw new HttpError(409, message`Mais de um endereço tem o nome “${name}”. Abra o endereço desejado e importe por lá.`);
      return entries[0];
    }
    function resolve(path) {
      let current = rootId;
      for (const name of path) {
        const location = child(current, name);
        if (!location) throw new HttpError(400, message`O endereço “${name}” não foi encontrado neste caminho.`);
        current = location.id;
      }
      return current;
    }

    const locations = rows.filter(({ kind }) => kind !== 'part').sort((a, b) => a.path.length - b.path.length);
    let createdLocations = 0;
    for (const row of locations) inRecord(row.number, () => {
      const parentId = resolve(row.path);
      if (isRoot(row.kind) && parentId !== null) throw new HttpError(400, message('Declare um armário ou gaveteiro no nível principal.'));
      const name = text(row.name, message('o nome do endereço'), { max: 80 });
      if (row.category || row.quantity || row.unit || row.position || row.width || row.depth) {
        throw new HttpError(400, message('Preencha os dados de estoque em um registro do tipo Peça.'));
      }
      const existing = child(parentId, name);
      const choice = normalized(row.grid ?? '');
      if (choice && !gridChoices.has(choice)) throw new HttpError(400, message('Informe Sim ou Não na coluna Grade.'));
      const explicitSize = Boolean(row.columns || row.rows);
      const grid = choice ? gridChoices.get(choice) : explicitSize || (existing ? hasGrid(existing) : row.kind === 'gaveta');
      if (!grid && explicitSize) throw new HttpError(400, message('Preencha colunas e linhas apenas para endereços com grade.'));
      const columns = grid ? (row.columns ? whole(row.columns, message('colunas'), { max: 40 }) : existing?.columns_count ?? 6) : null;
      const rowsCount = grid ? (row.rows ? whole(row.rows, message('linhas'), { max: 40 }) : existing?.rows_count ?? 4) : null;
      if (existing) {
        if (existing.kind !== row.kind || columns !== existing.columns_count || rowsCount !== existing.rows_count) {
          throw new HttpError(409, message`O endereço “${name}” já existe com outro tipo ou dimensões.`);
        }
        return;
      }
      const { id } = inventory.insertLocation({ kind: row.kind, parentId, name, grid, columns, rows: rowsCount });
      remember(inventory.locate(id));
      createdLocations++;
    });

    let createdItems = 0;
    const findPart = inventory.db.prepare('SELECT id,category FROM parts WHERE name=? AND unit=?');
    for (const row of rows) {
      if (row.kind !== 'part') continue;
      inRecord(row.number, () => {
        const id = resolve(row.path);
        if (id === null) throw new HttpError(400, message('Informe o endereço da peça.'));
        if (row.columns || row.rows || row.grid) throw new HttpError(400, message('Use largura e profundidade para o tamanho do pote.'));
        const location = inventory.locate(id);
        const name = text(row.name, message('o nome da peça'));
        const unit = units.get(normalized(row.unit || 'un'));
        if (!unit) throw new HttpError(400, message('Use un para unidades inteiras ou cm para centímetros.'));
        const existing = findPart.get(name, unit);
        if (existing && row.category && stockCategory(inventory.db, row.category) !== existing.category) {
          throw new HttpError(409, message`A peça “${name}” já tem outra categoria cadastrada.`);
        }
        inventory.insertPosition({
          locationId: id, quantity: row.quantity, ...gridPlacement(row, location),
          ...(existing ? { partId: existing.id } : { part: { name, unit, category: row.category, createCategory: true } }),
        });
        createdItems++;
      });
    }
    return { createdLocations, createdItems };
  });
}
