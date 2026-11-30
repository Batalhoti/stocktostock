import { message } from '../public/messages.js';
import { stockCategory } from './categories.mjs';
import { savePartPhoto } from './photos.mjs';
import { saveWeightReference } from './stock-weight.mjs';
import { writeTransaction } from './storage.mjs';
import { HttpError, text, whole } from './validation.mjs';

export function renamePart(inventory, partId, input) {
  const id = whole(partId, message('a peça'));
  return writeTransaction(inventory.db, () => updatePart(inventory, id, input));
}

export function updatePart(inventory, id, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, message('Informe o novo nome da peça.'));
  }

  const name = text(input.name, message('o nome da peça'));
  const part = inventory.part(id);
  if (part.name !== name && inventory.db.prepare('SELECT id FROM parts WHERE name=? AND unit=? AND id<>?')
    .get(name, part.unit, id)) {
    throw new HttpError(409, message('Já existe uma peça com esse nome e unidade.'));
  }
  const category = input.category === undefined ? part.category : stockCategory(inventory.db, input.category, input.createCategory === true);
  const model = input.model === undefined ? part.model : text(input.model, message('o modelo'), { required: false });
  const measure = input.measure === undefined ? part.measure : text(input.measure, message('a medida'), { required: false });
  inventory.db.prepare('UPDATE parts SET name=?,category=?,model=?,measure=? WHERE id=?').run(name, category, model, measure, id);
  savePartPhoto(inventory.db, id, input.photo);
  saveWeightReference(inventory.db, id, part.unit, input.weightReference);
  return { id, name };
}
