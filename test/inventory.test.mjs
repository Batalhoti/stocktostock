import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, copyFile, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server.mjs';
import { drawerRow, normalized } from '../public/ui.js';
import { adjacentPot } from '../public/drawer-layout.js';
import { checkBom, parseBomCsv } from '../public/bom.js';
import { resolveLanguage } from '../public/messages.js';
import { estimateCount, weightInMilligrams } from '../public/stock-weight.js';

const owner = { username: 'oficina-teste', password: 'senha-ficticia-para-o-teste' };

test('cria a categoria digitada no cadastro mesmo quando o nome tem um apelido antigo', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const { id: cabinet } = await app.post('/api/locations', { kind: 'armario', name: 'Armário' });
  const register = (name, category) => app.post('/api/positions', { locationId: cabinet, quantity: '1',
    part: { name, category, unit: 'un', createCategory: true } });
  await register('Parafuso de cabeça quadrada', 'Parafusos');
  await register('Parafuso de cabeça redonda', 'PARAFUSOS');
  const { parts, categories } = await app.get('/api/state');
  assert.deepEqual(parts.map(({ category }) => category), ['Parafusos', 'Parafusos']);
  const created = categories.filter(({ name }) => name === 'Parafusos');
  assert.equal(created.length, 1);
  assert.match(created[0].color, /^#[0-9a-f]{6}$/);
  assert.ok(categories.some(({ name }) => name === 'Fixadores'));
});

test('estima unidades por peso em gramas e arredonda para a unidade mais próxima', () => {
  assert.equal(weightInMilligrams('32,005'), 32005);
  assert.equal(weightInMilligrams('0.001'), 1);
  assert.equal(weightInMilligrams('32,0001'), null);
  assert.equal(estimateCount(weightInMilligrams('160'), 10, weightInMilligrams('32')), 50);
  assert.equal(estimateCount(16, 1, 32), 1);
  assert.equal(estimateCount(15, 1, 32), 0);
  assert.equal(estimateCount(100, 10, 0), null);
  assert.equal(estimateCount(1_000_000_000, 10, 1), null);
});

test('persiste a referência da peça e preserva o saldo em alterações inválidas', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const { id: cabinet } = await app.post('/api/locations', { kind: 'armario', name: 'Armário de pesagem' });
  const part = { name: 'Parafuso de pesagem', category: 'Fixadores', unit: 'un', weightReference: { quantity: '10', grams: '32,005' } };
  const payload = { locationId: cabinet, quantity: '50', part };
  await app.post('/api/positions', { ...payload, part: { ...part, unit: 'cm' } }, 400);
  const { id: position } = await app.post('/api/positions', payload);
  const initial = await app.get('/api/state');
  const [{ id: partId, reference_quantity, reference_weight_mg }] = initial.parts;
  assert.deepEqual([reference_quantity, reference_weight_mg], [10, 32005]);
  await app.patch(`/api/positions/${position}`, { action: 'edit', quantity: '30',
    part: { ...part, weightReference: { quantity: '5', grams: '0' } } }, 400);
  assert.deepEqual(await app.get('/api/state'), initial);
  await app.patch(`/api/parts/${partId}`, { name: part.name, weightReference: { quantity: '5', grams: '16,25' } });
  await app.stop();
  await app.start();
  const resumed = await app.get('/api/state');
  assert.deepEqual([resumed.parts[0].reference_quantity, resumed.parts[0].reference_weight_mg], [5, 16250]);
  assert.equal(resumed.positions[0].quantity, 50);
  await app.patch(`/api/parts/${partId}`, { name: part.name, weightReference: null });
  assert.equal((await app.get('/api/state')).parts[0].reference_quantity, null);
});

test('importa armário completo com caixas internas e mantém o estoque intacto em caso de conflito', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const csv = [
    '\uFEFFTipo;Endereço;Nome;Categoria;Quantidade;Unidade;Posição;Largura;Profundidade;Colunas;Linhas',
    'Caixa;Bancada / Prateleira 1 / Conexões \\/ JST;Caixa 2',
    'Peça;Bancada / Gaveta 1;"Parafuso; inox";Fixadores;18;un;AA1;2;2',
    'Armário;;Bancada',
    'Gaveta;Bancada;Gaveta 1;;;;;;;28;4',
    'Prateleira;Bancada;Prateleira 1',
    'Caixa;Bancada / Prateleira 1;Conexões / JST',
    'Peça;Bancada / Prateleira 1 / Conexões \\/ JST / Caixa 2;Fio;Cabos e conectores;235;cm',
  ].join('\r\n');
  await app.request('/api/stock-imports', { method: 'POST', data: { csv }, status: 401, session: null });
  assert.deepEqual(await app.post('/api/stock-imports', { csv }), { createdLocations: 5, createdItems: 2 });
  const state = await app.get('/api/state');
  assert.deepEqual(state.positions.map(({ address, quantity, x, y, width, depth }) => [address, quantity, x, y, width, depth]), [
    ['Bancada / Gaveta 1 / AA1', 18, 26, 0, 2, 2],
    ['Bancada / Prateleira 1 / Conexões / JST / Caixa 2', 235, null, null, null, null],
  ]);
  assert.ok(state.parts.some(({ name, unit }) => name === 'Fio' && unit === 'cm'));
  assert.equal((await app.get('/api/history')).filter(({ kind }) => kind === 'initial').length, 2);
  const cabinet = state.locations.find(({ kind }) => kind === 'armario');
  const lastBox = state.locations.find(({ name }) => name === 'Caixa 2');
  const repeat = await app.request('/api/stock-imports', { method: 'POST', data: { csv }, status: 409 });
  assert.match(repeat.payload.error, /Registro 3.*já está em Bancada/);
  const bad = [
    'Tipo;Endereço;Nome;Categoria;Quantidade;Unidade;Posição',
    'Prateleira;;Reserva',
    'Peça;Reserva;Arruela;Ferragens novas;5;un',
    'Peça;Gaveta 1;Batente;Fixadores;1;un;AB2',
  ].join('\n');
  const conflict = await app.request('/api/stock-imports', {
    method: 'POST', data: { locationId: cabinet.id, csv: bad }, status: 409,
  });
  assert.match(conflict.payload.error, /Registro 4.*já existe um pote/i);
  assert.deepEqual(await app.get('/api/state'), state);
  const plan = await app.get('/api/deletions?kind=location&id=' + cabinet.id);
  assert.ok(plan.locations.some(({ id }) => id === lastBox.id));
});

test('importa no endereço aberto e permite criar caixas dentro de caixas', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const cabinet = await app.post('/api/locations', { kind: 'armario', name: 'Mesa' });
  const drawer = await app.post('/api/locations', { kind: 'gaveta', name: 'G1', parentId: cabinet.id, columns: 6, rows: 4 });
  const shelf = await app.post('/api/locations', { kind: 'prateleira', name: 'P1', parentId: cabinet.id });
  const box = await app.post('/api/locations', { kind: 'caixa', name: 'C1', parentId: shelf.id });
  const inner = await app.post('/api/locations', { kind: 'caixa', name: 'C2', parentId: box.id });
  await app.post('/api/locations', { kind: 'prateleira', name: 'Inválida', parentId: inner.id }, 400);
  const blockedBox = await app.post('/api/locations', { kind: 'caixa', name: 'Caixa bloqueada', parentId: drawer.id }, 400);
  assert.match(blockedBox.error, /Locais com grade/);
  const upload = (locationId, csv, status = 201) => app.post('/api/stock-imports', { locationId, csv }, status);
  assert.deepEqual(await upload(drawer.id, 'Peça,Categoria,Quantidade,Posição\nPino,Fixadores,0,A1'),
    { createdLocations: 0, createdItems: 1 });
  await upload(shelf.id, 'Peça;Categoria;Quantidade;Unidade\nCabo;Cabos e conectores;125;cm');
  const namedBoxCsv = 'Tipo\tEndereço\tNome\tCategoria\tQuantidade\nCaixa\t\tC3\nPeça\tC3\tMola\tMecânica\t2';
  assert.deepEqual(await upload(inner.id, namedBoxCsv), { createdLocations: 1, createdItems: 1 });
  await upload(cabinet.id, 'Tipo;Nome\nGaveta;G1\nPrateleira;P1');
  const state = await app.get('/api/state');
  assert.deepEqual(state.positions.map(({ address, quantity }) => [address, quantity]), [
    ['Mesa / G1 / A1', 0], ['Mesa / P1', 125], ['Mesa / P1 / C1 / C2 / C3', 2],
  ]);
  await upload(inner.id, 'Peça;Categoria;Quantidade\nPino;Fixadores;2', 409);
  await upload(inner.id, 'Peça;Categoria;Quantidade\nChave;;5', 400);
  await upload(inner.id, 'Peça;Categoria;Quantidade;Unidade\nRetalho;Outros;2,5;cm', 400);
  await upload(inner.id, 'Tipo;Endereço;Nome\nCaixa;Mesa / P1;Caixa externa', 400);
  assert.deepEqual(await app.get('/api/state'), state);
});

test('permite peças soltas no armário e grades opcionais nos locais, inclusive pelo CSV', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const { id: cabinet } = await app.post('/api/locations', { kind: 'armario', name: 'Armário misto' });
  const { id: box } = await app.post('/api/locations', { kind: 'caixa', name: 'Caixa direta', parentId: cabinet, grid: true,
    columns: 3, rows: 2 });
  const { id: drawer } = await app.post('/api/locations', { kind: 'gaveta', name: 'Gaveta sem grade', parentId: cabinet, grid: false });
  const place = (locationId, name, extra = {}) => app.post('/api/positions', { locationId, quantity: '2',
    part: { name, category: 'Fixadores', unit: 'un' }, ...extra });
  await place(cabinet, 'Parafuso solto');
  await place(drawer, 'Anilha solta');
  const drawerBox = await app.post('/api/locations', { kind: 'caixa', name: 'Organizador', parentId: drawer });
  const drawerCsv = 'Tipo;Endereço;Nome;Categoria;Quantidade\nCaixa;;Reserva\nPeça;Reserva;Grampo;Fixadores;6';
  assert.deepEqual(await app.post('/api/stock-imports', { locationId: drawer, csv: drawerCsv }), { createdLocations: 1, createdItems: 1 });
  const { id: pot } = await place(box, 'Pino na grade', { x: 0, y: 0, width: 2, depth: 1 });
  await app.patch(`/api/locations/${drawer}`, { columns: 4, rows: 3 }, 400);
  const blocked = await app.post('/api/locations', { kind: 'caixa', name: 'Caixa bloqueada', parentId: box }, 400);
  assert.match(blocked.error, /Locais com grade não aceitam novas caixas internas/);
  const beforeImport = await app.get('/api/state');
  const blockedImport = await app.post('/api/stock-imports', { locationId: cabinet,
    csv: 'Tipo;Endereço;Nome\nPrateleira;;Prateleira temporária\nCaixa;Caixa direta;Caixa bloqueada' }, 400);
  assert.match(blockedImport.error, /Registro 3.*Locais com grade/);
  assert.deepEqual(await app.get('/api/state'), beforeImport);
  const csv = [
    'Tipo;Endereço;Nome;Categoria;Quantidade;Posição;Colunas;Linhas;Grade',
    'Prateleira;;Prateleira com grade;;;;4;3;Sim',
    'Prateleira;;Prateleira sem grade',
    'Caixa;Prateleira sem grade;Caixa interna;;;;;;Não',
    'Peça;Prateleira com grade;Chave nova;Ferramentas de precisão;3;A1',
    'Peça;Prateleira sem grade / Caixa interna;Escareador;FERRAMENTAS DE PRECISÃO;2',
  ].join('\n');
  assert.deepEqual(await app.post('/api/stock-imports', { locationId: cabinet, csv }), { createdLocations: 3, createdItems: 2 });
  const state = await app.get('/api/state');
  const shelf = state.locations.find(({ name }) => name === 'Prateleira com grade');
  assert.deepEqual([shelf.columns_count, shelf.rows_count], [4, 3]);
  assert.equal(state.locations.find(({ id }) => id === drawer).columns_count, null);
  assert.equal(state.locations.find(({ id }) => id === drawerBox.id).parent_id, drawer);
  assert.ok(state.positions.some(({ address, quantity, x }) => address === 'Armário misto / Gaveta sem grade / Reserva' && quantity === 6 && x === null));
  assert.equal(state.positions.find(({ location_id, x }) => location_id === cabinet && x === null).address, 'Armário misto');
  assert.equal(state.categories.filter(({ name }) => name === 'Ferramentas de precisão').length, 1);
  assert.match(state.categories.find(({ name }) => name === 'Ferramentas de precisão').color, /^#[a-f\d]{6}$/);
  assert.equal(state.parts.find(({ name }) => name === 'Escareador').category, 'Ferramentas de precisão');
  const blockedShelf = await app.post('/api/locations', { kind: 'caixa', name: 'Caixa bloqueada', parentId: shelf.id }, 400);
  assert.match(blockedShelf.error, /Locais com grade/);
  const blockedShelfImport = await app.post('/api/stock-imports', { locationId: shelf.id, csv: 'Tipo;Nome\nCaixa;Caixa bloqueada' }, 400);
  assert.match(blockedShelfImport.error, /Registro 2.*Locais com grade/);
  const loosePart = await app.post('/api/positions', { locationId: shelf.id, quantity: '2',
    part: { name: 'Peça sem posição', category: 'Fixadores', unit: 'un' } }, 400);
  assert.match(loosePart.error, /Escolha uma posição na grade/);
  const looseImport = await app.post('/api/stock-imports', { locationId: shelf.id,
    csv: 'Peça;Categoria;Quantidade\nPeça sem posição;Fixadores;2' }, 400);
  assert.match(looseImport.error, /Registro 2.*Informe a posição/);
  assert.deepEqual(await app.get('/api/state'), state);
  await app.patch(`/api/positions/${pot}`, { action: 'move', locationId: drawer, x: 1, y: 1 }, 400);
  await app.patch(`/api/positions/${pot}`, { action: 'move', locationId: shelf.id, x: 1, y: 1 });
  assert.equal((await app.get('/api/state')).positions.find(({ id }) => id === pot).address, 'Armário misto / Prateleira com grade / B2');
});

test('registra valores por lote sem substituir o último valor em adições sem preço', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const { id: cabinet } = await app.post('/api/locations', { kind: 'armario', name: 'Armário' });
  const register = { locationId: cabinet, quantity: '20', part: { name: 'Rolamento', category: 'Rolamentos', unit: 'un', createCategory: true } };
  await app.post('/api/positions', { ...register, paid: '1,234' }, 400);
  assert.equal((await app.get('/api/state')).categories.some(({ name }) => name === 'Rolamentos'), false);
  const { id: position } = await app.post('/api/positions', { ...register, paid: '13,05' });
  const state = await app.get('/api/state');
  const part = state.parts.find(({ name }) => name === 'Rolamento');
  assert.deepEqual([part.last_paid_cents, part.last_paid_quantity], [1305, 20]);
  const add = { positionId: position, kind: 'add', amount: '3' };
  await app.post('/api/movements', { ...add, paid: '-2' }, 400);
  await app.post('/api/movements', { ...add, paid: '2.50' });
  await app.post('/api/movements', { ...add, paid: '0' });
  await app.post('/api/movements', add);
  const after = await app.get('/api/state');
  assert.equal(after.positions.find(({ id }) => id === position).quantity, 29);
  assert.deepEqual(after.parts.filter(({ id }) => id === part.id).map(({ last_paid_cents, last_paid_quantity }) => [last_paid_cents, last_paid_quantity]), [[0, 3]]);
  const prices = await app.get(`/api/parts/${part.id}/prices`);
  assert.deepEqual(prices.map(({ kind, paid_cents, amount }) => [kind, paid_cents, amount]), [
    ['add', 0, 3], ['add', 250, 3], ['initial', 1305, 20],
  ]);
  const exportResponse = await app.request('/api/export?format=json');
  assert.equal(exportResponse.payload.movimentacoes.find(({ id }) => id === prices[2].id).valor_pago_centavos, 1305);
});

test('a importação de BOM aceita CSV de planilha e rejeita linhas inválidas', () => {
  assert.deepEqual(parseBomCsv('\uFEFFPeça;Quantidade;Unidade\r\n"Parafuso; inox";12;un\r\nFio;120;cm\r\n'), [
    { name: 'Parafuso; inox', quantity: 12, unit: 'un' }, { name: 'Fio', quantity: 120, unit: 'cm' },
  ]);
  assert.deepEqual(parseBomCsv('Quantity,"Name"\n4,"Servo, modelo ""MG90S"""'), [
    { name: 'Servo, modelo "MG90S"', quantity: 4, unit: null },
  ]);
  assert.throws(() => parseBomCsv('Peça;Quantidade;Unidade\nFio;1,5;cm'), /registro 2/);
  assert.throws(() => parseBomCsv('Peça,Quantidade\n"Servo,4'), /Aspas não fechadas/);
});

test('a BOM soma requisitos repetidos, consulta o estoque atual e persiste sem movimentar saldos', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const group = await app.post('/api/locations', { kind: 'armario', name: 'Mesa' });
  const shelf = await app.post('/api/locations', { kind: 'prateleira', name: 'Prateleira', parentId: group.id });
  const stock = await app.post('/api/positions', { locationId: shelf.id, quantity: '10',
    part: { name: 'Parafuso M3 x 6', category: 'Fixadores', unit: 'un' } });
  await app.post('/api/positions', { locationId: shelf.id, quantity: '150',
    part: { name: 'Fio', category: 'Cabos e conectores', unit: 'cm' } });
  const original = await app.get('/api/state');
  const items = parseBomCsv('Peça;Quantidade;Unidade\nParafuso M3 x 6;6;un\nparafuso m3 x 6;7;\nFio;25;un\nFio;120;cm\nServo;2;');
  const saved = await app.post('/api/boms', { name: 'Projeto de teste', items });
  const state = await app.get('/api/state');
  const rows = checkBom(saved.items, state.parts, state.positions);
  assert.deepEqual(rows.map(({ quantity, available, shortfall, status }) => [quantity, available, shortfall, status]),
    [[13, 10, 3, 'shortage'], [25, 0, 25, 'unit'], [120, 150, 0, 'ready'], [2, 0, 2, 'missing']]);
  assert.deepEqual(state.positions, original.positions);
  assert.equal(state.movementVersion, original.movementVersion);
  assert.equal(state.boms[0].itemCount, 5);
  assert.equal(rows[0].position.id, stock.id);

  await app.post('/api/movements', { kind: 'add', positionId: stock.id, amount: '3' });
  await app.patch(`/api/parts/${saved.items[0].partId}`, { name: 'Parafuso renomeado' });
  await app.post('/api/positions', { locationId: shelf.id, quantity: '2', part: { name: 'Servo', category: 'Eletrônica', unit: 'un' } });
  await app.stop();
  await app.start();
  const restored = await app.get(`/api/boms/${saved.id}`);
  assert.deepEqual(restored, saved);
  const updated = await app.get('/api/state');
  const refreshedRows = checkBom(restored.items, updated.parts, updated.positions);
  assert.deepEqual(refreshedRows.map(({ name, status }) => [name, status]),
    [['Parafuso renomeado', 'ready'], ['Fio', 'unit'], ['Fio', 'ready'], ['Servo', 'ready']]);
  const edit = { name: 'Projeto revisado', items: restored.items.slice(0, 2), expectedRevision: restored.revision };
  const revised = await app.patch(`/api/boms/${saved.id}`, edit);
  await app.patch(`/api/boms/${saved.id}`, edit, 409);
  await app.request(`/api/boms/${saved.id}`, { method: 'DELETE', data: { expectedRevision: restored.revision }, status: 409 });
  assert.deepEqual(await app.get(`/api/boms/${saved.id}`), revised);
  await app.request(`/api/boms/${saved.id}`, { method: 'DELETE', data: { expectedRevision: revised.revision } });
  await app.request(`/api/boms/${saved.id}`, { status: 404 });
  const afterDeletion = await app.get('/api/state');
  assert.deepEqual(afterDeletion.boms, []);
  assert.deepEqual(afterDeletion.positions, updated.positions);
  assert.equal(afterDeletion.movementVersion, updated.movementVersion);
  const next = await app.post('/api/boms', { name: 'Outro projeto', items });
  assert.notEqual(next.id, saved.id);
  await app.post('/api/boms', { name: 'Inválida', items: [{ name: 'Fio', quantity: 0, unit: 'cm' }] }, 400);
});

test('a frente é a linha inferior e o pote cresce para o fundo', () => {
  assert.deepEqual([0, 1, 2, 3].map((offset) => drawerRow(4, offset)), [4, 3, 2, 1]);
  assert.equal(drawerRow(4, 0, 2), 3);
  assert.equal(drawerRow(4, 2, 2), 1);
  assert.equal(normalized('Parafúso M3 × 6'), 'parafusom3x6');
  assert.equal(normalized('光電センサー'), '光電センサー');
});

test('as setas priorizam potes alinhados e respeitam a frente da gaveta', () => {
  const pot = { x: 1, y: 1, width: 1, depth: 1 };
  const diagonal = { ...pot, x: 2, y: 2 };
  const right = { ...pot, x: 4, width: 2 };
  const behind = { ...pot, y: 3 };
  assert.equal(adjacentPot(pot, [diagonal, right, behind], 'ArrowRight'), right);
  assert.equal(adjacentPot(pot, [diagonal, right, behind], 'ArrowUp'), behind);
  assert.equal(adjacentPot(pot, [diagonal, right, behind], 'ArrowDown'), undefined);
});

test('a troca de potes é atômica e preserva seus saldos', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const group = await app.post('/api/locations', { name: 'Mesa', kind: 'armario' });
  const drawer = await app.post('/api/locations', { name: 'Gaveta 1', kind: 'gaveta', parentId: group.id, columns: 5, rows: 4 });
  const add = (name, x, width, quantity) => app.post('/api/positions', { locationId: drawer.id, x, y: 0, width, depth: 1,
    quantity, part: { name, category: 'Fixadores', unit: 'un' } });
  const first = await add('Pote pequeno', 0, 1, 10);
  const second = await add('Pote largo', 3, 2, 20);
  const third = await add('Pote no caminho', 1, 1, 30);
  const swap = { action: 'swap', locationId: drawer.id, swapWithId: second.id, fromX: 0, fromY: 0, x: 3, y: 0 };
  const initial = await app.get('/api/state');
  await app.patch(`/api/positions/${first.id}`, swap, 409);
  assert.deepEqual(await app.get('/api/state'), initial);
  await app.patch(`/api/positions/${third.id}`, { action: 'move', locationId: drawer.id, x: 1, y: 1 });
  await app.patch(`/api/positions/${first.id}`, swap);
  const exchanged = await app.get('/api/state');
  assert.deepEqual(exchanged.positions.map(({ id, x, y, width, quantity }) => [id, x, y, width, quantity]),
    [[first.id, 3, 0, 1, 10], [second.id, 0, 0, 2, 20], [third.id, 1, 1, 1, 30]]);
  assert.equal(exchanged.movementVersion, initial.movementVersion);
  await app.patch(`/api/positions/${first.id}`, swap, 409);
  assert.deepEqual(await app.get('/api/state'), exchanged);
});

test('a foto opcional acompanha a peça e só é servida com sessão', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const photo = [
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL',
    '/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB',
    '/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA',
    '/9oADAMBAAIRAxEAPwCKApwT/9k=',
  ].join('');
  const group = await app.post('/api/locations', { kind: 'armario', name: 'Mesa' });
  const shelf = await app.post('/api/locations', { kind: 'prateleira', name: 'Prateleira', parentId: group.id });
  const part = { name: 'Servo', category: 'Eletrônica', unit: 'un', photo };
  const item = await app.post('/api/positions', { locationId: shelf.id, part, quantity: '4' });
  const initial = await app.get('/api/state');
  const [registered] = initial.parts;
  assert.match(registered.photo_revision, /^[0-9a-f]{64}$/);
  assert.ok(!Object.values(registered).includes(photo));
  const imageRoute = `/api/parts/${registered.id}/photo`;
  await app.request(imageRoute, { session: null, status: 401 });
  const login = await app.request('/api/login', { method: 'POST', data: owner });
  await app.stop();
  await app.start();
  const image = await fetch(app.origin() + imageRoute, { headers: { Cookie: login.cookie } });
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(photo, 'base64'));

  const edit = { action: 'edit', expectedQuantity: 4, quantity: 3, part: { name: 'Servo atualizado', photo: 'PGh0bWw+' } };
  await app.patch(`/api/positions/${item.id}`, edit, 400);
  assert.deepEqual(await app.get('/api/state'), initial);
  await app.patch(`/api/positions/${item.id}`, { ...edit, part: { name: 'Servo atualizado' } });
  assert.equal((await app.get('/api/state')).parts[0].photo_revision, registered.photo_revision);
  await app.patch(`/api/parts/${registered.id}`, { name: 'Servo atualizado', photo: null });
  await app.request(imageRoute, { status: 404 });
  const final = await app.get('/api/state');
  assert.equal(final.parts[0].photo_revision, null);
  assert.equal(final.positions[0].quantity, 3);
});

test('edição e exclusão preservam a consistência dos saldos e do histórico', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const group = await app.post('/api/locations', { name: 'Mesa', kind: 'armario' });
  const drawer = await app.post('/api/locations', { name: 'Grid', kind: 'gaveta', parentId: group.id, columns: 6, rows: 4 });
  const shelf = await app.post('/api/locations', { name: 'Prateleira', kind: 'prateleira', parentId: group.id });
  const box = await app.post('/api/locations', { name: 'Caixa', kind: 'caixa', parentId: shelf.id });
  const part = { name: 'Cabo', category: 'Cabos', unit: 'cm' };
  const target = await app.post('/api/positions', { locationId: drawer.id, x: 0, y: 0, width: 1, depth: 1, part, quantity: '325' });
  const partId = (await app.get('/api/state')).positions[0].part_id;
  const oldPot = await app.post('/api/positions', { locationId: drawer.id, x: 1, y: 0, width: 1, depth: 1,
    part: { ...part, name: 'Peça usada para simular pote legado' }, quantity: '100' });
  const other = await app.post('/api/positions', { locationId: box.id, part: { ...part, name: 'Reserva legada' }, quantity: '200' });
  const reservePartId = (await app.get('/api/state')).positions.find(({ id }) => id === other.id).part_id;

  await app.stop();
  const legacyDb = new DatabaseSync(join(app.directory, 'inventario.sqlite'));
  legacyDb.prepare('UPDATE positions SET part_id=? WHERE id IN (?,?)').run(partId, oldPot.id, other.id);
  legacyDb.prepare('UPDATE parts SET category=? WHERE id<>?').run('Linha legada', partId);
  const schema = legacyDb.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='parts'").get().sql;
  const legacyColumns = schema.slice(schema.indexOf('(')).replace("'cm'", "'m'");
  legacyDb.exec(`
    PRAGMA user_version = 0;
    PRAGMA foreign_keys = OFF;
    CREATE TABLE legacy_parts ${legacyColumns};
    INSERT INTO legacy_parts SELECT id, name, category, model, measure, 'm' FROM parts;
    DROP TABLE parts;
    ALTER TABLE legacy_parts RENAME TO parts;
    DROP TABLE categories;
    DROP INDEX positions_active_shelf_piece;
    ALTER TABLE positions DROP COLUMN deleted;
    ALTER TABLE locations DROP COLUMN deleted;
    CREATE UNIQUE INDEX positions_shelf_piece ON positions(location_id, part_id) WHERE x IS NULL
  `);
  legacyDb.close();
  await app.start();
  const migrated = await app.get('/api/state');
  assert.ok(migrated.categories.some(({ name, color }) => name === 'Linha legada' && color === '#737f90'));
  assert.equal(migrated.parts.find(({ id }) => id === partId).unit, 'cm');
  assert.equal(migrated.positions.find(({ id }) => id === target.id).quantity, 325);
  await app.patch(`/api/locations/${group.id}`, { action: 'rename', name: 'Bancada' });
  const edit = { action: 'edit', expectedQuantity: 325, quantity: '250', part: { ...part, name: 'Cabo AWG22' }, depth: 1 };
  await app.patch(`/api/positions/${target.id}`, { ...edit, width: 2 }, 409);
  assert.equal((await app.get('/api/state')).parts[0].name, 'Cabo');
  await app.patch(`/api/positions/${target.id}`, { ...edit, width: 1 });
  await app.patch(`/api/positions/${target.id}`, { ...edit, width: 1 }, 409);
  const history = await app.get(`/api/history?positionId=${target.id}`);
  assert.equal(history[0].amount, -75);
  assert.equal(history[0].kind, 'adjust');
  assert.equal(history[0].address, 'Bancada / Grid / A1');
  assert.equal(history[1].address, 'Mesa / Grid / A1');
  assert.equal(history[1].amount, 325);
  assert.equal(history[1].unit, 'cm');
  assert.deepEqual(await app.get('/api/consumption'), []);

  const confirm = (kind, id, token, status = 200) => app.post('/api/deletions', { kind, id, token }, status);
  const preview = (kind, id) => app.get(`/api/deletions?kind=${kind}&id=${id}`);
  const stale = await preview('location', shelf.id);
  assert.deepEqual(stale.locations.map(({ id }) => id), [shelf.id, box.id]);
  assert.deepEqual(stale.items.map(({ id }) => id), [other.id]);
  await app.post('/api/movements', { kind: 'add', positionId: other.id, amount: '15' });
  await confirm('location', shelf.id, stale.token, 409);
  await confirm('position', other.id, (await preview('position', other.id)).token);
  const replacement = await app.post('/api/positions', { locationId: box.id, part: { name: 'Reserva legada', category: 'Linha legada', unit: 'cm' },
    quantity: '200' });
  assert.notEqual(replacement.id, other.id);
  assert.equal((await app.get('/api/state')).positions.find(({ id }) => id === replacement.id).part_id, reservePartId);
  await confirm('location', shelf.id, (await preview('location', shelf.id)).token);
  const partial = await app.get('/api/state');
  assert.deepEqual(partial.locations.map(({ id }) => id), [group.id, drawer.id]);
  assert.equal(partial.positions.length, 2);
  assert.equal((await app.get(`/api/history?positionId=${other.id}`))[0].amount, 15);
  const snapshot = (positions) => positions.filter((item) => !item.archived).map((item) => [item.id, item.quantity, item.address]);
  const consolidate = (expected, status) => app.post(`/api/parts/${partId}/consolidate`, { destinationId: target.id, expected }, status);
  await app.post('/api/movements', { kind: 'add', positionId: oldPot.id, amount: '10' });
  await consolidate(snapshot(partial.positions), 409);
  const before = await app.get('/api/state');
  assert.equal((await consolidate(snapshot(before.positions), 200)).quantity, 360);
  const consolidated = await app.get('/api/state');
  assert.deepEqual(consolidated.positions.filter((item) => !item.archived).map(({ id }) => id), [target.id]);
  assert.equal(consolidated.positions.find(({ id }) => id === oldPot.id).archived, 1);
  assert.equal((await app.get(`/api/history?positionId=${target.id}`))[0].kind, 'transfer');
  assert.deepEqual(await app.get('/api/consumption'), []);
  await confirm('part', partId, (await preview('part', partId)).token);
  assert.deepEqual((await app.get('/api/state')).positions, []);
  assert.ok((await app.get(`/api/history?positionId=${target.id}`)).some(({ kind }) => kind === 'adjust'));
});

test('cada peça pode ter apenas um endereço ativo, mesmo com saldo zero', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const group = await app.post('/api/locations', { name: 'Bancada', kind: 'armario' });
  const drawer = (name) => app.post('/api/locations', { name, kind: 'gaveta', parentId: group.id, columns: 4, rows: 4 });
  const [first, second] = await Promise.all([drawer('Principal'), drawer('Reserva')]);
  const shelf = await app.post('/api/locations', { name: 'Prateleira', kind: 'prateleira', parentId: group.id });
  const box = await app.post('/api/locations', { name: 'Caixa', kind: 'caixa', parentId: shelf.id });
  const part = { name: 'Parafuso M3 × 6', category: 'Parafusos', unit: 'un' };
  const options = { locationId: first.id, x: 0, y: 0, width: 1, depth: 1, quantity: '0' };
  await app.post('/api/positions', { ...options, part: { ...part, category: 'Categoria inventada' } }, 400);
  const initial = await app.post('/api/positions', { ...options, part });
  const [registered] = (await app.get('/api/state')).parts;
  assert.equal(registered.category, 'Fixadores');
  const partId = registered.id;
  await app.post('/api/positions', { ...options, x: 1, partId }, 409);
  const rejected = await app.post('/api/positions', { ...options, locationId: second.id, partId }, 409);
  assert.match(rejected.error, /Principal \/ A1/);
  const duplicateName = await app.post('/api/positions', { ...options, locationId: second.id, part }, 409);
  assert.match(duplicateName.error, /Principal \/ A1/);
  await app.post('/api/positions', { locationId: shelf.id, partId, quantity: '8' }, 409);
  await app.post('/api/positions', { locationId: box.id, part, quantity: '8' }, 409);
  await app.patch(`/api/positions/${initial.id}`, { action: 'move', locationId: second.id, x: 0, y: 0 });
  await app.patch(`/api/positions/${initial.id}`, { action: 'archive' });
  await app.post('/api/positions', { locationId: shelf.id, partId, quantity: '8' });
  await app.post('/api/positions', { ...options, partId }, 409);
  await app.post('/api/positions', { locationId: box.id, partId, quantity: '8' }, 409);
  const { positions } = await app.get('/api/state');
  assert.equal(positions.filter((item) => !item.archived).length, 1);
  assert.equal(positions.find((item) => !item.archived).location_id, shelf.id);
  assert.equal(positions.find((item) => item.id === initial.id).archived, 1);
});

test('categorias persistem, acompanham as peças e só podem ser excluídas sem vínculo', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const category = await app.post('/api/categories', { name: 'Impressão', color: '#Db367B' });
  assert.equal(category.color, '#db367b');
  await app.post('/api/categories', { name: 'IMPRESSÃO', color: '#112233' }, 409);
  await app.post('/api/categories', { name: 'Tintas', color: 'red' }, 400);

  const group = await app.post('/api/locations', { kind: 'armario', name: 'Mesa' });
  const shelf = await app.post('/api/locations', { kind: 'prateleira', name: 'Prateleira', parentId: group.id });
  const item = await app.post('/api/positions', { locationId: shelf.id, quantity: '2',
    part: { name: 'Filamento', category: category.name, unit: 'un' } });
  await app.patch(`/api/categories/${category.id}`, { name: 'Fixadores', color: '#000000' }, 409);
  await app.patch(`/api/categories/${category.id}`, { name: 'Filamentos', color: '#9052c1' });
  await app.stop();
  const db = new DatabaseSync(join(app.directory, 'inventario.sqlite'));
  db.exec(`
    CREATE TABLE old_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, color TEXT NOT NULL) STRICT;
    INSERT INTO old_categories SELECT * FROM categories;
    DROP TABLE categories;
    ALTER TABLE old_categories RENAME TO categories;
  `);
  db.close();
  await app.start();

  const state = await app.get('/api/state');
  const edited = { id: category.id, name: 'Filamentos', color: '#9052c1' };
  assert.deepEqual(state.categories.find(({ id }) => id === category.id), edited);
  assert.equal(state.parts[0].category, 'Filamentos');
  assert.equal(state.positions[0].quantity, 2);
  assert.equal((await app.get(`/api/history?positionId=${item.id}`))[0].amount, 2);

  const path = `/api/categories/${category.id}`;
  await app.request(path, { method: 'DELETE', data: edited, status: 401, session: null });
  await app.request(path, { method: 'DELETE', data: category, status: 409 });
  const blocked = await app.request(path, { method: 'DELETE', data: edited, status: 409 });
  assert.match(blocked.payload.error, /em uso por 1 peça/);
  assert.deepEqual(await app.get('/api/state'), state);

  await app.patch(`/api/parts/${state.parts[0].id}`, { name: 'Filamento', category: 'Outros' });
  await app.request(path, { method: 'DELETE', data: edited });
  await app.stop();
  await app.start();
  const afterDeletion = await app.get('/api/state');
  assert.equal(afterDeletion.categories.some(({ id }) => id === category.id), false);
  assert.deepEqual(afterDeletion.positions, state.positions);
  assert.equal(afterDeletion.movementVersion, state.movementVersion);
  const recreated = await app.post('/api/categories', { name: edited.name, color: edited.color });
  assert.ok(recreated.id > edited.id);
  await app.request(path, { method: 'DELETE', data: edited, status: 404 });
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'inventario-test-'));
  let server;
  let origin;
  async function start(path = directory) {
    server = createApp({ directory: path });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  t.after(async () => {
    await stop();
    for (const filename of ['inventario.sqlite', 'inventario.sqlite-wal', 'inventario.sqlite-shm']) {
      await rm(join(directory, filename), { force: true });
    }
    await rmdir(directory);
  });
  await start();
  let cookie;
  async function request(path, options = {}) {
    const { method = 'GET', data, status = 200, session = cookie, language } = options;
    const headers = session ? { Cookie: session } : {};
    if (language) headers['Accept-Language'] = language;
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${origin}${path}`, { method, headers, body: data ? JSON.stringify(data) : undefined });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0],
      language: response.headers.get('content-language') };
  }
  const post = async (path, data, status = 201) => (await request(path, { method: 'POST', data, status })).payload;
  const get = async (path) => (await request(path)).payload;
  const patch = async (path, data, status = 200) => (await request(path, { method: 'PATCH', data, status })).payload;
  async function setup() {
    cookie = (await request('/api/setup', { method: 'POST', data: owner })).cookie;
  }
  return { request, post, get, patch, setup, stop, start, directory, origin: () => origin };
}

test('atalhos usam as quatro últimas retiradas distintas em unidades, ignorando erros e retiradas desfeitas', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const cabinet = await app.post('/api/locations', { kind: 'armario', name: 'Mesa' });
  const register = (name, unit) => app.post('/api/positions', {
    locationId: cabinet.id, quantity: '100', part: { name, category: 'Outros', unit },
  });
  const screw = await register('Parafuso M3', 'un');
  const nut = await register('Porca M3', 'un');
  const wire = await register('Fio', 'cm');
  const recent = async () => (await app.get('/api/state')).recentRemovalAmounts;
  const remove = (position, amount) => app.post('/api/movements', { kind: 'remove', positionId: position.id, amount });
  assert.deepEqual(await recent(), []);
  for (const value of [1, 2, 5, 4, 2]) await remove(screw, value);
  assert.deepEqual(await recent(), [2, 4, 5, 1]);
  const last = await remove(nut, 7);
  await remove(wire, 10);
  await app.post('/api/movements', { kind: 'add', positionId: screw.id, amount: 9 });
  await app.post('/api/movements', { kind: 'remove', positionId: screw.id, amount: 500 }, 409);
  assert.deepEqual(await recent(), [7, 2, 4, 5]);
  await app.post('/api/movements', { kind: 'undo', positionId: nut.id, movementId: last.id });
  assert.deepEqual(await recent(), [2, 4, 5, 1]);
});

test('login, duas sessões e armazenamento após reiniciar', async (t) => {
  const app = await fixture(t);
  assert.equal((await fetch(app.origin())).status, 200);
  assert.equal((await app.get('/api/session')).setup, true);
  await app.request('/api/state', { status: 401 });
  await app.setup();
  await app.request('/api/state', { session: null, status: 401 });
  const second = await app.request('/api/login', { method: 'POST', data: owner });
  const { id } = await app.post('/api/locations', { name: 'Bancada', kind: 'gaveteiro' });
  await app.stop();
  await app.start();
  const state = await app.request('/api/state', { session: second.cookie });
  assert.equal(state.payload.locations[0].id, id);
  await app.request('/api/logout', { method: 'POST', data: {}, session: second.cookie });
  await app.request('/api/state', { session: second.cookie, status: 401 });
  assert.equal((await app.get('/api/session')).username, owner.username);
});

test('a primeira conta é criada sem código e o estoque continua exigindo login', async (t) => {
  const app = await fixture(t);
  await assert.rejects(access(join(app.directory, 'setup.key')), { code: 'ENOENT' });
  const credentials = { username: owner.username, password: 'x' };
  await app.request('/api/setup', { method: 'POST', data: { ...credentials, password: '' }, status: 400 });
  const created = await app.request('/api/setup', { method: 'POST', data: credentials });
  assert.equal(created.payload.username, owner.username);
  await app.request('/api/setup', { method: 'POST', data: { ...credentials, username: 'outra-conta' }, status: 409 });
  await app.request('/api/logout', { method: 'POST', data: {}, session: created.cookie });
  await app.stop();
  await app.start();
  await app.request('/api/state', { session: created.cookie, status: 401 });
  await app.request('/api/login', { method: 'POST', data: { ...credentials, password: 'y' }, status: 401 });
  const loggedIn = await app.request('/api/login', { method: 'POST', data: credentials });
  assert.deepEqual((await app.request('/api/state', { session: loggedIn.cookie })).payload.locations, []);
});

test('respeita idiomas do navegador, traduz erros da API e aceita CSV em inglês', async (t) => {
  assert.equal(resolveLanguage(['de-DE', 'en-GB', 'pt-BR']), 'en');
  assert.equal(resolveLanguage(['pt-PT', 'en-US']), 'pt-BR');
  assert.equal(resolveLanguage(['de-DE']), 'pt-BR');

  const app = await fixture(t);
  await app.setup();
  const denied = await app.request('/api/state', { session: null, status: 401, language: 'pt-BR;q=0.5, en-GB;q=0.9' });
  assert.equal(denied.language, 'en');
  assert.equal(denied.payload.error, 'Sign in to access the inventory.');
  const csv = [
    'Type;Location;Name;Category;Quantity;Unit;Position;Width;Depth;Columns;Rows;Grid',
    'Cabinet;;Armário de testes',
    'Shelf;Armário de testes;Gaveta de parafusos;;;;;;;4;3;Yes',
    'Part;Armário de testes / Gaveta de parafusos;Parafuso;Fixadores;5;pcs;A1;1;1',
  ].join('\n');
  assert.deepEqual(await app.post('/api/stock-imports', { csv }), { createdLocations: 2, createdItems: 1 });
  const state = await app.get('/api/state');
  assert.equal(state.parts[0].unit, 'un');
  assert.equal(state.parts[0].category, 'Fixadores');
  const badRows = [
    'Part;;"Unclosed',
    'Part;Armário de testes / Inexistente;Arruela',
  ];
  const expected = ['Unclosed quotes in CSV record 2.', 'CSV record 2. Location “Inexistente” was not found in this path.'];
  for (const [index, row] of badRows.entries()) {
    const result = await app.request('/api/stock-imports', { method: 'POST', status: 400,
      data: { csv: 'Type;Location;Name\n' + row }, language: 'en-US' });
    assert.equal(result.payload.error, expected[index]);
  }
  const invalid = await app.request('/api/locations', { method: 'POST', status: 400,
    data: { kind: 'armario', name: '' }, language: 'en' });
  assert.equal(invalid.payload.error, 'Enter the location name using up to 80 characters.');
});

test('mapa, saldos por endereço, contagem, consumo, fios e arquivamento', async (t) => {
  const app = await fixture(t);
  await app.setup();
  const cabinet = await app.post('/api/locations', { name: 'Bancada', kind: 'gaveteiro' });
  const drawer = await app.post('/api/locations', { parentId: cabinet.id, name: 'G03', kind: 'gaveta', rows: 4, columns: 6 });
  const wardrobe = await app.post('/api/locations', { name: 'A01', kind: 'armario' });
  const shelf = await app.post('/api/locations', { parentId: wardrobe.id, name: 'P02', kind: 'prateleira' });
  const box = await app.post('/api/locations', { parentId: shelf.id, name: 'Reserva', kind: 'caixa' });
  const fastener = { name: 'M3x6BHCS', category: 'Fixadores', unit: 'un' };
  const open = { locationId: drawer.id, x: 1, y: 1, width: 2, depth: 1, part: fastener, quantity: '18' };
  const pot = await app.post('/api/positions', open);
  const state = await app.get('/api/state');
  const fastenerId = state.parts[0].id;
  assert.equal(state.positions[0].address, 'Bancada / G03 / B2');
  await app.patch(`/api/locations/${drawer.id}`, { columns: 7, rows: 1 }, 409);
  await app.patch(`/api/locations/${drawer.id}`, { columns: 7, rows: 5 });
  const resized = await app.get('/api/state');
  assert.equal(resized.locations.find((entry) => entry.id === drawer.id).rows_count, 5);
  assert.deepEqual(resized.positions[0], state.positions[0]);
  await app.post('/api/positions', { ...open, x: 2, partId: fastenerId }, 409);
  const reserve = await app.post('/api/positions', { locationId: box.id, part: { ...fastener, name: 'Reserva de teste' }, quantity: '40' });
  await app.post('/api/positions', { locationId: box.id, part: { name: 'TMC2209', category: 'Eletrônica', unit: 'un' }, quantity: '2' });
  await app.stop();
  const legacyDb = new DatabaseSync(join(app.directory, 'inventario.sqlite'));
  legacyDb.prepare('UPDATE positions SET part_id=? WHERE id=?').run(fastenerId, reserve.id);
  legacyDb.close();
  await app.start();
  const movement = (kind, positionId, amount, fields = {}, status = 201) => app.post('/api/movements', { kind, positionId, amount, ...fields }, status);
  const removal = await movement('remove', pot.id, '2');
  assert.equal(removal.quantity, 16);
  assert.equal((await movement('undo', pot.id, undefined, { movementId: removal.id })).quantity, 18);
  await movement('remove', pot.id, '4');
  await movement('add', pot.id, '1');
  await movement('adjust', pot.id, '14');
  const report = await app.get(`/api/consumption?partId=${fastenerId}`);
  assert.equal(report[0].amount, 4);
  assert.equal((await movement('transfer', reserve.id, '3', { destinationId: pot.id })).quantity, 37);
  assert.equal((await app.get('/api/state')).positions.find((entry) => entry.id === pot.id).quantity, 17);
  await movement('adjust', pot.id, '3');
  const session = (await app.request('/api/login', { method: 'POST', data: owner })).cookie;
  const competing = await Promise.all([1, 2].map(() => fetch(`${app.origin()}/api/movements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: session },
    body: JSON.stringify({ kind: 'remove', positionId: pot.id, amount: 2 }),
  })));
  assert.deepEqual(competing.map((response) => response.status).sort(), [201, 409]);
  assert.equal((await app.get('/api/state')).positions.find((entry) => entry.id === pot.id).quantity, 1);
  await app.patch(`/api/positions/${pot.id}`, { action: 'archive' }, 409);
  await movement('remove', pot.id, '1');
  await app.patch(`/api/positions/${pot.id}`, { action: 'move', locationId: drawer.id, x: 0, y: 2 });
  await app.patch(`/api/positions/${pot.id}`, { action: 'archive' });
  const fio = await app.post('/api/positions', { locationId: drawer.id, x: 0, y: 2, width: 1, depth: 1,
    part: { name: 'Fio 24 AWG', category: 'Cabos e conectores', unit: 'cm' }, quantity: '250' });
  assert.equal((await movement('remove', fio.id, '53')).quantity, 197);
  await movement('remove', fio.id, '0,5', {}, 400);
  const finalState = await app.get('/api/state');
  assert.equal(finalState.positions.find((entry) => entry.id === pot.id).archived, 1);
  const recorded = await app.get(`/api/history?positionId=${pot.id}`);
  assert.ok(recorded.some((entry) => entry.kind === 'initial' && entry.address === 'Bancada / G03 / B2'));
  assert.ok(recorded.some((entry) => entry.kind === 'adjust'));

  await app.patch(`/api/parts/${fastenerId}`, { name: 'Parafuso M3x6BHCS', category: 'Fixação', model: 'BHCS', measure: 'M3 × 6' });
  const renamed = await app.get('/api/state');
  assert.equal(renamed.parts.find((entry) => entry.id === fastenerId).name, 'Parafuso M3x6BHCS');
  assert.equal(renamed.parts.find((entry) => entry.id === fastenerId).category, 'Fixadores');
  assert.equal(renamed.positions.find((entry) => entry.id === reserve.id).quantity, 37);
  assert.equal((await app.get(`/api/history?positionId=${pot.id}`))[0].part_name, 'Parafuso M3x6BHCS');
  await movement('adjust', fio.id, '144');
  const lengthConsumption = (await app.get('/api/consumption')).find((row) => row.name === 'Fio 24 AWG');
  assert.equal(lengthConsumption.unit, 'cm');
  assert.equal(lengthConsumption.amount, 53);

  async function download(query) {
    const response = await fetch(`${app.origin()}/api/export?${query}`, { headers: { Cookie: session } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /^attachment; filename="inventario-/);
    return response;
  }
  const jsonExport = await (await download('format=json')).json();
  const exportedLength = jsonExport.estoque.find((entry) => entry.id_saldo === fio.id);
  assert.equal(exportedLength.peca.unidade, 'cm');
  assert.equal(exportedLength.quantidade, 144);
  assert.equal(jsonExport.estoque.find((entry) => entry.id_saldo === pot.id).arquivado, true);
  const exportedAdjustment = jsonExport.movimentacoes.find((entry) => entry.id_saldo === fio.id && entry.tipo === 'adjust');
  assert.equal(exportedAdjustment.unidade, 'cm');
  assert.equal(exportedAdjustment.quantidade, -53);
  const stock = await (await download('format=csv&dataset=stock')).text();
  assert.match(stock, /"cm";[^\r\n]*;"144"/);
  assert.match(stock, /Eletrônica/);
  const history = await (await download('format=csv&dataset=history')).text();
  assert.match(history, /"cm";[^\r\n]*;"-53"/);

  const expectedFromBackup = await app.get('/api/state');
  await app.stop();
  const restore = await mkdtemp(join(tmpdir(), 'inventario-restore-'));
  try {
    await copyFile(join(app.directory, 'inventario.sqlite'), join(restore, 'inventario.sqlite'));
    await app.start(restore);
    const restored = await app.get('/api/state');
    assert.deepEqual(restored, expectedFromBackup);
    assert.equal(restored.positions.find((entry) => entry.id === fio.id).quantity, 144);
    assert.deepEqual((await app.get(`/api/history?positionId=${pot.id}`)).map((entry) => entry.id), recorded.map((entry) => entry.id));
  } finally {
    await app.stop();
    for (const filename of ['inventario.sqlite', 'inventario.sqlite-wal', 'inventario.sqlite-shm']) {
      await rm(join(restore, filename), { force: true });
    }
    await rmdir(restore);
  }
});
