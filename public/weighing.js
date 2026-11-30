import { formatGrams, t } from './locale.js';
import { amount, el, field, input, quiet } from './ui.js';
import { estimateCount, weightInMilligrams } from './stock-weight.js';

export function savedWeightReference(part) {
  return part?.reference_quantity ? { quantity: part.reference_quantity, weight: part.reference_weight_mg } : null;
}

export { formatGrams as grams };

export function weighingDetails(label, children) {
  return el('details', 'weighing-details', el('summary', '', label), el('div', 'stack weighing-fields', children));
}

export function weightReferenceFields(part) {
  const saved = savedWeightReference(part);
  const quantity = input('', { inputMode: 'numeric', maxLength: 9, value: saved ? String(saved.quantity) : '', placeholder: t('Ex.: 10') });
  const weight = input('', { inputMode: 'decimal', maxLength: 13, value: saved ? formatGrams(saved.weight) : '', placeholder: t('Ex.: 32,5') });
  const fields = el('div', 'form-grid', field(t('Quantidade de referência'), quantity), field(t('Peso de referência (g)'), weight));
  return {
    element: fields,
    read() {
      const count = quantity.value.trim();
      return /^\d{1,9}$/.test(count) ? { quantity: Number(count), weight: weightInMilligrams(weight.value) } : null;
    },
    onChange(update) { fields.addEventListener('input', update); },
    get value() {
      if (!quantity.value.trim() && !weight.value.trim()) return saved ? null : undefined;
      return { quantity: quantity.value, grams: weight.value };
    },
  };
}

export function lotWeightField(quantity, readReference, { allowZero = false } = {}) {
  const weight = input('', { inputMode: 'decimal', maxLength: 13, placeholder: t('Ex.: 160') });
  const feedback = quiet('');
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  let applied = null;
  let manual = '';

  function reset() {
    if (applied !== null && quantity.value === applied) quantity.value = manual;
    applied = null;
    feedback.hidden = true;
  }

  function recalculate() {
    if (!weight.value.trim()) return reset();
    const reference = readReference();
    const netWeight = weightInMilligrams(weight.value);
    const estimate = reference ? estimateCount(netWeight, reference.quantity, reference.weight) : null;
    let message;
    if (!reference?.quantity || !reference?.weight) message = t('Informe a quantidade e o peso da amostra primeiro.');
    else if (netWeight === null) message = t('Informe o peso em gramas, com até três casas decimais.');
    else if (estimate === null) message = t('O peso informado excede o limite de unidades do estoque.');
    else if (estimate === 0 && !allowZero) message = t('O peso informado resulta em zero unidades.');

    if (message) reset();
    else {
      if (applied === null || quantity.value !== applied) manual = quantity.value;
      applied = String(estimate);
      quantity.value = applied;
    }
    feedback.textContent = message ?? t`Quantidade estimada de ${amount(estimate, 'un')}. Confira antes de salvar.`;
    feedback.hidden = false;
  }

  weight.addEventListener('input', recalculate);
  quantity.addEventListener('input', () => {
    applied = null;
    feedback.hidden = true;
  });
  return { element: el('div', 'stack', field(t('Peso líquido do lote (g)'), weight), feedback), recalculate, reset };
}
