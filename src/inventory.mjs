import { message } from '../public/messages.js';
import { createHash } from 'node:crypto';
import { columnName, fitsDrawer, hasGrid, overlaps } from '../public/drawer-layout.js';
import { listCategories, stockCategory } from './categories.mjs';
import { listBoms } from './boms.mjs';
import { savePartPhoto } from './photos.mjs';
import { saveWeightReference } from './stock-weight.mjs';
import { updatePart } from './rename.mjs';
import { writeTransaction } from './storage.mjs';
import { HttpError, MAX_QUANTITY, paidCents, stockAmount, text, whole } from './validation.mjs';

const parentKinds = {
  gaveteiro: [], armario: [], gaveta: ['gaveteiro', 'armario'],
  prateleira: ['gaveteiro', 'armario'], caixa: ['gaveteiro', 'armario', 'gaveta', 'prateleira', 'caixa'],
};

const dayInBrazil = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

function dateFilter(value) {
  if (!value) return '';
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, message('Informe uma data válida.'));
  }
  return value;
}

export class Inventory {
  constructor(db) {
    this.db = db;
  }

  locations() {
    return this.db.prepare('SELECT * FROM locations WHERE deleted=0 ORDER BY id').all();
  }

  locate(id) {
    const row = this.db.prepare('SELECT * FROM locations WHERE id=? AND deleted=0').get(id);
    if (!row) throw new HttpError(404, message('Endereço não encontrado.'));
    return row;
  }

  part(id) {
    const row = this.db.prepare('SELECT * FROM parts WHERE id=?').get(id);
    if (!row) throw new HttpError(404, message('Peça não encontrada.'));
    return row;
  }

  position(id) {
    const row = this.db.prepare('SELECT * FROM positions WHERE id=? AND deleted=0').get(id);
    if (!row) throw new HttpError(404, message('Saldo não encontrado.'));
    return row;
  }

  address(position, locations) {
    const segments = [];
    let location = locations.get(position.location_id);
    while (location) {
      segments.unshift(location.name);
      location = locations.get(location.parent_id);
    }
    if (position.x !== null) segments.push(`${columnName(position.x)}${position.y + 1}`);
    return segments.join(' / ');
  }

  recentRemovalAmounts() {
    const removals = this.db.prepare(`
      SELECT m.amount FROM movements AS m
      JOIN positions AS pos ON pos.id=m.position_id
      JOIN parts AS part ON part.id=pos.part_id
      WHERE m.kind='remove' AND part.unit='un'
        AND NOT EXISTS (SELECT 1 FROM movements AS undo WHERE undo.reversed_id=m.id)
      ORDER BY m.id DESC
    `);
    const amounts = new Set();
    for (const { amount } of removals.iterate()) {
      amounts.add(amount);
      if (amounts.size === 4) break;
    }
    return [...amounts];
  }

  state() {
    const locations = this.locations();
    const locationMap = new Map(locations.map((location) => [location.id, location]));
    return {
      locations,
      categories: listCategories(this.db),
      boms: listBoms(this.db),
      recentRemovalAmounts: this.recentRemovalAmounts(),
      movementVersion: this.db.prepare('SELECT COALESCE(MAX(id),0) AS version FROM movements').get().version,
      parts: this.db.prepare(`SELECT parts.*, part_photos.revision AS photo_revision,
        weights.quantity AS reference_quantity, weights.weight_mg AS reference_weight_mg,
        price.paid_cents AS last_paid_cents, price.amount AS last_paid_quantity
        FROM parts LEFT JOIN part_photos ON part_photos.part_id=parts.id
        LEFT JOIN part_weight_references AS weights ON weights.part_id=parts.id
        LEFT JOIN movements AS price ON price.id=(SELECT MAX(m.id) FROM positions AS p
          JOIN movements AS m ON m.position_id=p.id WHERE p.part_id=parts.id AND m.paid_cents IS NOT NULL)
        ORDER BY parts.name COLLATE NOCASE, parts.id`).all(),
      positions: this.db.prepare('SELECT * FROM positions WHERE deleted=0 ORDER BY id').all().map((position) => ({
        ...position, address: this.address(position, locationMap),
      })),
    };
  }

  addLocation(input) {
    return writeTransaction(this.db, () => this.insertLocation(input));
  }

  insertLocation(input) {
    const { kind } = input;
    if (typeof kind !== 'string' || !Object.hasOwn(parentKinds, kind)) {
      throw new HttpError(400, message('Escolha um tipo de endereço.'));
    }
    const expectedParent = parentKinds[kind];
    const parentId = expectedParent.length ? whole(input.parentId, message('o endereço superior')) : null;
    const parent = parentId === null ? null : this.locate(parentId);
    if (kind === 'caixa' && hasGrid(parent)) {
      throw new HttpError(400, message('Locais com grade não aceitam novas caixas internas.'));
    }
    if (parent && !expectedParent.includes(parent.kind)) {
      throw new HttpError(400, message('Este endereço não cabe nesse local.'));
    }
    const name = text(input.name, message('o nome do endereço'), { max: 80 });
    const gridded = input.grid ?? (kind === 'gaveta' || input.columns != null || input.rows != null);
    if (typeof gridded !== 'boolean' || (gridded && parentId === null)) {
      throw new HttpError(400, message('Escolha uma gaveta, prateleira ou caixa para usar uma grade.'));
    }
    const columns = gridded ? whole(input.columns, message('colunas'), { max: 40 }) : null;
    const rows = gridded ? whole(input.rows, message('linhas'), { max: 40 }) : null;
    const result = this.db.prepare(`
      INSERT INTO locations (parent_id,kind,name,columns_count,rows_count) VALUES (?,?,?,?,?)
    `).run(parentId, kind, name, columns, rows);
    return { id: result.lastInsertRowid };
  }

  renameLocation(id, input) {
    const name = text(input.name, message('o nome do endereço'), { max: 80 });
    return writeTransaction(this.db, () => {
      this.locate(id);
      this.db.prepare('UPDATE locations SET name=? WHERE id=?').run(name, id);
      return { id };
    });
  }

  resizeGrid(id, input) {
    return writeTransaction(this.db, () => {
      const drawer = this.locate(id);
      if (!hasGrid(drawer)) throw new HttpError(400, message('Escolha um endereço com grade para ajustar as dimensões.'));
      const columns = whole(input.columns, message('colunas'), { max: 40 });
      const rows = whole(input.rows, message('linhas'), { max: 40 });
      const outside = this.db.prepare(`SELECT 1 FROM positions WHERE location_id=? AND archived=0 AND deleted=0
        AND (x + width > ? OR y + depth > ?) LIMIT 1`).get(id, columns, rows);
      if (outside) throw new HttpError(409, message('Mova os potes que ficariam fora do grid antes de reduzir as dimensões.'));
      this.db.prepare('UPDATE locations SET columns_count=?, rows_count=? WHERE id=?').run(columns, rows, id);
      return { id };
    });
  }

  createPart(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, message('Informe a peça.'));
    const name = text(input.name, message('o nome da peça'));
    const category = stockCategory(this.db, input.category, input.createCategory === true);
    const model = text(input.model, message('o modelo'), { required: false });
    const measure = text(input.measure, message('a medida'), { required: false });
    const unit = input.unit;
    if (!['un', 'cm'].includes(unit)) throw new HttpError(400, message('Escolha a unidade do estoque.'));
    const existing = this.db.prepare('SELECT id FROM parts WHERE name=? AND unit=?').get(name, unit);
    if (existing) {
      this.assertNoActiveAddress(existing.id);
      updatePart(this, existing.id, { ...input, name, category });
      return this.part(existing.id);
    }
    const result = this.db.prepare('INSERT INTO parts (name,category,model,measure,unit) VALUES (?,?,?,?,?)')
      .run(name, category, model, measure, unit);
    savePartPhoto(this.db, result.lastInsertRowid, input.photo);
    saveWeightReference(this.db, result.lastInsertRowid, unit, input.weightReference);
    return { id: result.lastInsertRowid, name, unit };
  }

  activeAddresses(partId) {
    return this.db.prepare('SELECT * FROM positions WHERE part_id=? AND archived=0 AND deleted=0 ORDER BY id').all(partId);
  }

  assertNoActiveAddress(partId) {
    const [existing] = this.activeAddresses(partId);
    if (!existing) return;
    const address = this.address(existing, new Map(this.locations().map((entry) => [entry.id, entry])));
    throw new HttpError(409, message`A peça já está em ${address}. Use Adicionar nesse endereço.`);
  }

  assertFootprint(drawer, x, y, width, depth, exceptId = 0, secondId = 0) {
    if (!fitsDrawer({ x, y, width, depth }, drawer)) {
      throw new HttpError(409, message('O pote ultrapassa o limite da grade.'));
    }
    const collision = this.db.prepare(`
      SELECT id FROM positions WHERE location_id=? AND archived=0 AND deleted=0 AND id NOT IN (?,?)
      AND x < ? AND x + width > ? AND y < ? AND y + depth > ? LIMIT 1
    `).get(drawer.id, exceptId, secondId, x + width, x, y + depth, y);
    if (collision) throw new HttpError(409, message('Já existe um pote nessa área da grade.'));
  }

  placePart(input) {
    return writeTransaction(this.db, () => this.insertPosition(input));
  }

  insertPosition(input) {
    const location = this.locate(whole(input.locationId, message('o endereço')));
    const part = input.partId ? this.part(whole(input.partId, message('a peça'))) : this.createPart(input.part);
    if (input.partId) {
      this.assertNoActiveAddress(part.id);
      savePartPhoto(this.db, part.id, input.part?.photo);
    }
    const quantity = stockAmount(input.quantity, part.unit, { zero: true });
    let x = null;
    let y = null;
    let width = null;
    let depth = null;
    if (hasGrid(location)) {
      if (input.x == null || input.y == null) throw new HttpError(400, message('Escolha uma posição na grade para cadastrar a peça.'));
      x = whole(input.x, message('a coluna'), { min: 0, max: 39 });
      y = whole(input.y, message('a linha'), { min: 0, max: 39 });
      width = whole(input.width, message('a largura'), { max: 40 });
      depth = whole(input.depth, message('a profundidade'), { max: 40 });
      this.assertFootprint(location, x, y, width, depth);
    }
    const result = this.db.prepare(`
      INSERT INTO positions (part_id,location_id,quantity,x,y,width,depth) VALUES (?,?,?,?,?,?,?)
    `).run(part.id, location.id, quantity, x, y, width, depth);
    const position = this.position(result.lastInsertRowid);
    this.record(position, 'initial', quantity, quantity, { before: 0, price: paidCents(input.paid) });
    return { id: position.id };
  }

  consolidatePart(id, { destinationId, expected }) {
    return writeTransaction(this.db, () => {
      const positions = this.activeAddresses(id);
      if (positions.length < 2) throw new HttpError(409, message('A peça já tem um único endereço ativo.'));
      const locations = new Map(this.locations().map((entry) => [entry.id, entry]));
      const current = positions.map((position) => [position.id, position.quantity, this.address(position, locations)]);
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        throw new HttpError(409, message('Os saldos ou endereços mudaram. Feche a janela e tente novamente.'));
      }
      const target = whole(destinationId, message('o endereço que vai ficar'));
      const destination = positions.find((position) => position.id === target);
      if (!destination) throw new HttpError(400, message('Escolha um endereço ativo desta peça.'));
      const quantity = positions.reduce((sum, position) => sum + position.quantity, 0);
      this.setQuantity(destination, quantity);
      const retire = this.db.prepare('UPDATE positions SET quantity=0, archived=?, deleted=? WHERE id=?');
      for (const source of positions) {
        if (source.id === destination.id) continue;
        if (source.quantity) this.record(source, 'transfer', source.quantity, 0, { destination });
        const pot = source.x !== null;
        retire.run(pot ? 1 : 0, pot ? 0 : 1, source.id);
      }
      return { id: destination.id, quantity };
    });
  }

  changePosition(id, input) {
    return writeTransaction(this.db, () => {
      const position = this.position(id);
      if (input.action === 'edit') return this.editPosition(position, input);
      if (position.x === null || position.archived) throw new HttpError(409, message('Escolha um pote ativo.'));
      if (input.action === 'archive') {
        if (position.quantity !== 0) throw new HttpError(409, message('O pote precisa estar zerado para ser arquivado.'));
        this.db.prepare('UPDATE positions SET archived=1 WHERE id=?').run(id);
        return { id };
      }
      if (!['move', 'swap'].includes(input.action)) throw new HttpError(400, message('Escolha uma ação para o pote.'));
      const drawer = this.locate(whole(input.locationId, message('o endereço com grade')));
      if (!hasGrid(drawer)) throw new HttpError(400, message('Escolha um endereço com grade.'));
      const x = whole(input.x, message('a coluna'), { min: 0, max: 39 });
      const y = whole(input.y, message('a linha'), { min: 0, max: 39 });
      if (input.action === 'swap') return this.swapPots(drawer, position, x, y, input);
      this.assertFootprint(drawer, x, y, position.width, position.depth, id);
      this.db.prepare('UPDATE positions SET location_id=?,x=?,y=? WHERE id=?').run(drawer.id, x, y, id);
      return { id };
    });
  }

  swapPots(drawer, position, x, y, input) {
    const other = this.position(whole(input.swapWithId, message('o outro pote')));
    const fromX = whole(input.fromX, message('a coluna de origem'), { min: 0, max: 39 });
    const fromY = whole(input.fromY, message('a linha de origem'), { min: 0, max: 39 });
    if (position.location_id !== drawer.id || other.location_id !== drawer.id || other.archived || other.id === position.id ||
        position.x !== fromX || position.y !== fromY || other.x !== x || other.y !== y) {
      throw new HttpError(409, message('As posições dos potes mudaram. Confira o mapa e tente novamente.'));
    }
    const nextPosition = { ...position, x, y };
    const nextOther = { ...other, x: fromX, y: fromY };
    if (overlaps(nextPosition, nextOther)) throw new HttpError(409, message('Os potes se sobrepõem após a troca.'));
    this.assertFootprint(drawer, x, y, position.width, position.depth, position.id, other.id);
    this.assertFootprint(drawer, fromX, fromY, other.width, other.depth, position.id, other.id);
    const move = this.db.prepare('UPDATE positions SET x=?,y=? WHERE id=?');
    move.run(x, y, position.id);
    move.run(fromX, fromY, other.id);
    return { id: position.id };
  }

  editPosition(position, input) {
    if (position.archived) throw new HttpError(409, message('Escolha um item ativo.'));
    const { unit } = this.part(position.part_id);
    if (input.expectedQuantity !== undefined && whole(input.expectedQuantity, message('o saldo original'), { min: 0 }) !== position.quantity) {
      throw new HttpError(409, message('O saldo mudou em outra sessão. Feche e reabra a edição.'));
    }
    const quantity = stockAmount(input.quantity, unit, { zero: true });
    let { width, depth } = position;
    if (position.x !== null) {
      width = whole(input.width, message('a largura'), { max: 40 });
      depth = whole(input.depth, message('a profundidade'), { max: 40 });
      this.assertFootprint(this.locate(position.location_id), position.x, position.y, width, depth, position.id);
    }
    updatePart(this, position.part_id, input.part);
    this.db.prepare('UPDATE positions SET quantity=?, width=?, depth=? WHERE id=?')
      .run(quantity, width, depth, position.id);
    if (quantity !== position.quantity) this.record(position, 'adjust', quantity - position.quantity, quantity);
    return { id: position.id, quantity };
  }

  deletionPlan(kind, id) {
    const state = this.state();
    const removedLocations = [];
    let positions;
    let title;
    if (kind === 'location') {
      const root = this.locate(id);
      title = root.name;
      removedLocations.push(root);
      for (const parent of removedLocations) {
        removedLocations.push(...state.locations.filter((location) => location.parent_id === parent.id));
      }
      const ids = new Set(removedLocations.map((location) => location.id));
      positions = state.positions.filter((position) => ids.has(position.location_id));
    } else if (kind === 'position') {
      const target = this.position(id);
      title = this.part(target.part_id).name;
      positions = state.positions.filter((position) => position.id === id);
    } else if (kind === 'part') {
      title = this.part(id).name;
      positions = state.positions.filter((position) => position.part_id === id);
    } else {
      throw new HttpError(400, message('Escolha o que deseja excluir.'));
    }
    const parts = new Map(state.parts.map((part) => [part.id, part]));
    const items = positions.map((position) => ({ ...position, name: parts.get(position.part_id).name,
      unit: parts.get(position.part_id).unit }));
    const token = createHash('sha256').update(JSON.stringify([kind, id, removedLocations, items])).digest('hex');
    return { title, locations: removedLocations, items, token };
  }

  deleteConfirmed(kind, id, token) {
    return writeTransaction(this.db, () => {
      const plan = this.deletionPlan(kind, id);
      if (plan.token !== token) throw new HttpError(409, message('Os dados mudaram. Feche e reabra a confirmação.'));
      const removePosition = this.db.prepare('UPDATE positions SET deleted=1 WHERE id=?');
      const removeLocation = this.db.prepare('UPDATE locations SET deleted=1 WHERE id=?');
      for (const item of plan.items) removePosition.run(item.id);
      for (const location of plan.locations) removeLocation.run(location.id);
      return { ok: true };
    });
  }

  record(position, kind, amount, after, { before = position.quantity, destination = null, reversed = null, price = null } = {}) {
    const locations = new Map(this.locations().map((row) => [row.id, row]));
    const row = this.db.prepare(`
      INSERT INTO movements (position_id,destination_id,reversed_id,kind,amount,before_quantity,
        after_quantity,address,destination_address,created_at,paid_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `).run(position.id, destination?.id ?? null, reversed, kind, amount, before, after,
      this.address(position, locations), destination ? this.address(destination, locations) : null, Date.now(), price);
    return { id: row.lastInsertRowid, quantity: after, amount };
  }

  setQuantity(position, quantity) {
    if (quantity > MAX_QUANTITY) throw new HttpError(409, message('O saldo ultrapassaria o limite do endereço.'));
    this.db.prepare('UPDATE positions SET quantity=? WHERE id=?').run(quantity, position.id);
  }

  moveStock(input) {
    return writeTransaction(this.db, () => {
      const { kind } = input;
      const position = this.position(whole(input.positionId, message('o endereço da peça')));
      if (position.archived) throw new HttpError(409, message('Escolha um endereço ativo para movimentar estoque.'));
      const { unit } = this.part(position.part_id);
      if (kind === 'undo') return this.undoRemoval(position, whole(input.movementId, message('a retirada')));
      if (!['remove', 'add', 'adjust', 'transfer'].includes(kind)) throw new HttpError(400, message('Escolha a movimentação.'));
      const amount = stockAmount(input.amount, unit, { zero: kind === 'adjust' });
      if (kind === 'adjust') {
        if (amount === position.quantity) return { id: null, quantity: amount };
        this.setQuantity(position, amount);
        return this.record(position, kind, amount - position.quantity, amount);
      }
      const after = kind === 'add' ? position.quantity + amount : position.quantity - amount;
      if (after < 0) throw new HttpError(409, message`Saldo disponível no endereço: ${message`${position.quantity} ${message(unit)}`}.`);
      let destination = null;
      if (kind === 'transfer') {
        destination = this.position(whole(input.destinationId, message('o destino')));
        if (destination.id === position.id || destination.archived || destination.part_id !== position.part_id) {
          throw new HttpError(409, message('Escolha outro endereço ativo da mesma peça.'));
        }
        this.setQuantity(destination, destination.quantity + amount);
      }
      this.setQuantity(position, after);
      return this.record(position, kind, amount, after, { destination, price: kind === 'add' ? paidCents(input.paid) : null });
    });
  }

  undoRemoval(position, movementId) {
    const removal = this.db.prepare('SELECT * FROM movements WHERE id=? AND position_id=? AND kind=?')
      .get(movementId, position.id, 'remove');
    if (!removal) throw new HttpError(404, message('Retirada não encontrada.'));
    if (this.db.prepare('SELECT id FROM movements WHERE reversed_id=?').get(movementId)) {
      throw new HttpError(409, message('Essa retirada já foi desfeita.'));
    }
    const after = position.quantity + removal.amount;
    this.setQuantity(position, after);
    return this.record(position, 'undo', removal.amount, after, { reversed: movementId });
  }

  prices(partId) {
    this.part(partId);
    return this.db.prepare(`SELECT m.id, m.kind, m.amount, m.paid_cents, m.created_at, m.address
      FROM positions AS p JOIN movements AS m ON m.position_id=p.id
      WHERE p.part_id=? AND m.paid_cents IS NOT NULL ORDER BY m.id DESC`).all(partId);
  }

  history(positionId = null) {
    return this.db.prepare(`
      SELECT m.*, part.id AS part_id, part.name AS part_name, part.unit,
        EXISTS(SELECT 1 FROM movements AS undo WHERE undo.reversed_id=m.id) AS undone
      FROM movements AS m JOIN positions AS pos ON pos.id=m.position_id
      JOIN parts AS part ON part.id=pos.part_id
      WHERE (? IS NULL OR m.position_id=? OR m.destination_id=?) ORDER BY m.created_at DESC,m.id DESC
    `).all(positionId, positionId, positionId);
  }

  consumption({ start, end, partId }) {
    const first = dateFilter(start);
    const last = dateFilter(end);
    if (first && last && first > last) throw new HttpError(400, message('A data final deve ser posterior à inicial.'));
    const groups = new Map();
    for (const item of this.history()) {
      if (item.kind !== 'remove' || item.undone || (partId && item.part_id !== partId)) continue;
      const day = dayInBrazil.format(item.created_at);
      if ((first && day < first) || (last && day > last)) continue;
      const current = groups.get(item.part_id) ?? { part_id: item.part_id, name: item.part_name, unit: item.unit, amount: 0 };
      current.amount += item.amount;
      groups.set(item.part_id, current);
    }
    return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
}
