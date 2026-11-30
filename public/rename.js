import { t } from './locale.js';
import { field, formPanel, input, quiet } from './ui.js';
import { categoryField } from './category-field.js';
import { photoField } from './photos.js';
import { weighingDetails, weightReferenceFields } from './weighing.js';

export function renameForm({ part, categories, save, cancel }) {
  const name = input('name', { value: part.name, required: true, maxLength: 120, autofocus: true });
  const photo = photoField(part);
  const reference = part.unit === 'un' ? weightReferenceFields(part) : null;
  return formPanel([
    quiet(t('O nome atualizado aparecerá em todos os potes e resultados da busca.')),
    field(t('Nome da peça'), name),
    categoryField(categories, part.category),
    reference ? weighingDetails(t('Referência de pesagem (opcional)'), reference.element) : null,
    photo.element,
  ], t('Salvar ficha'), (data) => save({ ...data, createCategory: true, photo: photo.value, weightReference: reference?.value }), cancel);
}
