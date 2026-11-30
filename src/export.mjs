import { message } from '../public/messages.js';
import { HttpError } from './validation.mjs';
import { columnName } from '../public/drawer-layout.js';

const dayInBrazil = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

function csvCell(value, textValue = false) {
  if (value === null || value === undefined) return '';
  let output = String(value);
  // Prevent spreadsheet applications from interpreting untrusted text as a formula.
  if (textValue && /^[\s\uFEFF]*[=+\-@]/u.test(output)) output = `'${output}`;
  return `"${output.replaceAll('"', '""')}"`;
}

function csv(rows) {
  return `\uFEFF${rows.map((row) => row.map(([value, isText]) => csvCell(value, isText)).join(';')).join('\r\n')}\r\n`;
}

function isoDate(timestamp) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function exportedDate() {
  return dayInBrazil.format(new Date());
}

function stockRows(inventory) {
  const { locations, parts, positions } = inventory.state();
  const locationById = new Map(locations.map((location) => [location.id, location]));
  const partById = new Map(parts.map((part) => [part.id, part]));
  const headers = [
    ['ID do saldo'], ['ID da peça'], ['Peça'], ['Categoria'], ['Modelo'], ['Medida'], ['Unidade'],
    ['ID do endereço'], ['Endereço'], ['Quantidade'], ['Status'], ['Coluna'], ['Linha'], ['Largura'], ['Profundidade'],
  ];
  const rows = positions.map((position) => {
    const part = partById.get(position.part_id);
    const location = locationById.get(position.location_id);
    if (!part || !location) throw new HttpError(500, message('Não foi possível exportar um saldo sem peça ou endereço.'));
    const atGrid = position.x !== null;
    return [
      [position.id], [part.id], [part.name, true], [part.category, true], [part.model, true], [part.measure, true],
      [part.unit, true], [location.id], [position.address ?? '', true],
      [position.quantity], [position.archived ? 'Arquivado' : 'Ativo', true],
      [atGrid ? columnName(position.x) : ''], [atGrid ? position.y + 1 : ''],
      [atGrid ? position.width : ''], [atGrid ? position.depth : ''],
    ];
  });
  return csv([headers, ...rows]);
}

function historyRows(inventory) {
  const movements = inventory.history();
  const headers = [
    ['ID da movimentação'], ['Tipo'], ['ID da movimentação desfeita'], ['ID do saldo de origem'], ['ID da peça'], ['Peça'], ['Unidade'],
    ['Endereço de origem'], ['ID do saldo de destino'], ['Endereço de destino'], ['Quantidade'],
    ['Saldo anterior'], ['Saldo posterior'], ['Data e hora'], ['Desfeita'], ['Valor pago (R$)'],
  ];
  const rows = movements.map((movement) => {
    return [
      [movement.id], [movement.kind, true], [movement.reversed_id], [movement.position_id], [movement.part_id],
      [movement.part_name, true], [movement.unit, true], [movement.address, true],
      [movement.destination_id], [movement.destination_address, true], [movement.amount],
      [movement.before_quantity], [movement.after_quantity],
      [isoDate(movement.created_at)], [movement.undone ? 'Sim' : 'Não', true],
      [movement.paid_cents == null ? '' : (movement.paid_cents / 100).toFixed(2).replace('.', ',')],
    ];
  });
  return csv([headers, ...rows]);
}

function jsonExport(inventory) {
  const { locations, parts, positions } = inventory.state();
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const locationsById = new Map(locations.map((location) => [location.id, location]));
  const estoque = positions.map((position) => {
    const part = partsById.get(position.part_id);
    const location = locationsById.get(position.location_id);
    if (!part || !location) throw new HttpError(500, message('Não foi possível exportar um saldo sem peça ou endereço.'));
    return {
      id_saldo: position.id,
      peca: { id: part.id, nome: part.name, categoria: part.category, modelo: part.model, medida: part.measure, unidade: part.unit },
      endereco: { id: location.id, tipo: location.kind, nome: location.name, caminho: position.address },
      quantidade: position.quantity,
      arquivado: Boolean(position.archived),
      grade: position.x === null ? null : {
        coluna: columnName(position.x), linha: position.y + 1,
        largura: position.width, profundidade: position.depth,
      },
    };
  });
  const movimentacoes = inventory.history().map((movement) => ({
    id: movement.id,
    id_saldo: movement.position_id,
    id_peca: movement.part_id,
    peca: movement.part_name,
    unidade: movement.unit,
    tipo: movement.kind,
    quantidade: movement.amount,
    saldo_anterior: movement.before_quantity,
    saldo_posterior: movement.after_quantity,
    endereco: movement.address,
    id_destino: movement.destination_id,
    endereco_destino: movement.destination_address,
    id_movimentacao_desfeita: movement.reversed_id,
    desfeita: Boolean(movement.undone),
    valor_pago_centavos: movement.paid_cents,
    data_hora: isoDate(movement.created_at),
  }));
  return JSON.stringify({ versao: 1, exportado_em: new Date().toISOString(), estoque, movimentacoes }, null, 2);
}

export function buildExport(inventory, format, dataset = 'all') {
  if (!inventory || typeof inventory.state !== 'function' || typeof inventory.history !== 'function') {
    throw new HttpError(400, message('Informe um inventário válido para exportação.'));
  }
  const date = exportedDate();
  if (format === 'json') {
    if (dataset !== 'all') throw new HttpError(400, message('A exportação JSON inclui estoque e histórico no mesmo arquivo.'));
    return {
      body: jsonExport(inventory),
      filename: `inventario-completo-${date}.json`,
      contentType: 'application/json; charset=utf-8',
    };
  }
  if (format !== 'csv') throw new HttpError(400, message('Escolha o formato CSV ou JSON.'));
  if (dataset === 'stock') {
    return {
      body: stockRows(inventory), filename: `inventario-estoque-${date}.csv`,
      contentType: 'text/csv; charset=utf-8',
    };
  }
  if (dataset === 'history') {
    return {
      body: historyRows(inventory), filename: `inventario-historico-${date}.csv`,
      contentType: 'text/csv; charset=utf-8',
    };
  }
  throw new HttpError(400, message('Escolha se deseja exportar o estoque ou o histórico em CSV.'));
}
