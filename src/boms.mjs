import { message } from '../public/messages.js';
import { bomCatalog, matchBomPart, maxBomItems } from '../public/bom.js';
import { writeTransaction } from './storage.mjs';
import { HttpError, MAX_QUANTITY, text, whole } from './validation.mjs';

export function listBoms(db) {
  return db.prepare(`SELECT boms.id, boms.name, boms.revision, COUNT(items.line) AS itemCount FROM boms
    LEFT JOIN bom_items AS items ON items.bom_id=boms.id WHERE boms.deleted=0
    GROUP BY boms.id ORDER BY boms.name COLLATE NOCASE,boms.id`).all();
}

export function readBom(db, id) {
  const bom = db.prepare('SELECT id,name,revision FROM boms WHERE id=? AND deleted=0').get(id);
  if (!bom) throw new HttpError(404, message('BOM não encontrada.'));
  bom.items = db.prepare('SELECT name,unit,quantity,part_id AS partId FROM bom_items WHERE bom_id=? ORDER BY line').all(id);
  return bom;
}

export function saveBom(db, input, id = null) {
  const name = text(input.name, message('o nome do projeto'), { max: 120 });
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > maxBomItems) {
    throw new HttpError(400, message`A BOM precisa ter de 1 a ${maxBomItems} linhas.`);
  }
  return writeTransaction(db, () => {
    const catalog = bomCatalog(db.prepare('SELECT id,name,unit FROM parts').all());
    const items = input.items.map((item, index) => {
      const line = index + 1;
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new HttpError(400, message`Revise a linha ${line}.`);
      const itemName = text(item.name, message`o nome da peça na linha ${line}`);
      const quantity = whole(item.quantity, message`a quantidade na linha ${line}`, { max: MAX_QUANTITY });
      const unit = item.unit == null || item.unit === '' ? null : item.unit;
      if (unit !== null && !['un', 'cm'].includes(unit)) throw new HttpError(400, message`Escolha unidades ou centímetros na linha ${line}.`);
      const linked = item.partId == null ? null : catalog.byId.get(whole(item.partId, message`a peça na linha ${line}`));
      if (item.partId != null && (!linked || (unit && unit !== linked.unit))) {
        throw new HttpError(409, message`O cadastro da peça na linha ${line} mudou. Reabra a BOM.`);
      }
      const { part } = matchBomPart({ name: itemName, unit, partId: linked?.id }, catalog);
      return { name: part?.name ?? itemName, unit: part?.unit ?? unit, partId: part?.id ?? null, quantity };
    });
    if (id === null) {
      id = db.prepare('INSERT INTO boms (name) VALUES (?)').run(name).lastInsertRowid;
    } else {
      const revision = whole(input.expectedRevision, message('a revisão da BOM'));
      assertBomRevision(db, id, revision);
      db.prepare('UPDATE boms SET name=?, revision=revision+1 WHERE id=?').run(name, id);
      db.prepare('DELETE FROM bom_items WHERE bom_id=?').run(id);
    }
    const insert = db.prepare('INSERT INTO bom_items (bom_id,line,name,unit,quantity,part_id) VALUES (?,?,?,?,?,?)');
    for (const [index, item] of items.entries()) insert.run(id, index, item.name, item.unit, item.quantity, item.partId);
    return readBom(db, id);
  });
}

function assertBomRevision(db, id, revision) {
  const current = db.prepare('SELECT revision FROM boms WHERE id=? AND deleted=0').get(id);
  if (!current) throw new HttpError(404, message('BOM não encontrada.'));
  if (current.revision !== revision) throw new HttpError(409, message('A BOM mudou em outra sessão. Feche esta janela e tente novamente.'));
}

export function deleteBom(db, id, expectedRevision) {
  const revision = whole(expectedRevision, message('a revisão da BOM'));
  return writeTransaction(db, () => {
    assertBomRevision(db, id, revision);
    db.prepare('UPDATE boms SET deleted=1 WHERE id=?').run(id);
    return { ok: true };
  });
}
