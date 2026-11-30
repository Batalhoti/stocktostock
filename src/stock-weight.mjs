import { message } from '../public/messages.js';
import { weightInMilligrams } from '../public/stock-weight.js';
import { HttpError, MAX_QUANTITY, whole } from './validation.mjs';

export function saveWeightReference(db, partId, unit, reference) {
  if (reference === undefined) return;
  if (reference === null) {
    db.prepare('DELETE FROM part_weight_references WHERE part_id=?').run(partId);
    return;
  }
  if (unit !== 'un' || typeof reference !== 'object' || Array.isArray(reference)) {
    throw new HttpError(400, message('A referência de pesagem vale para peças contadas em unidades.'));
  }
  const quantity = whole(reference.quantity, message('a quantidade de referência'), { max: MAX_QUANTITY });
  const weight = weightInMilligrams(reference.grams);
  if (!weight) throw new HttpError(400, message('Informe um peso de referência maior que zero, em gramas e com até três casas decimais.'));
  db.prepare(`INSERT INTO part_weight_references (part_id,quantity,weight_mg) VALUES (?,?,?)
    ON CONFLICT(part_id) DO UPDATE SET quantity=excluded.quantity,weight_mg=excluded.weight_mg`).run(partId, quantity, weight);
}
