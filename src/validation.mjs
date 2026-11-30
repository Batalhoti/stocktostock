import { LocalizedError, message } from '../public/messages.js';

export const MAX_QUANTITY = 999_999_999;

export class HttpError extends LocalizedError {
  constructor(status, entry) {
    super(entry);
    this.status = status;
  }
}

export function text(value, label, { max = 120, required = true } = {}) {
  const cleaned = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if ((required && !cleaned) || cleaned.length > max || /[\x00-\x1f\x7f]/.test(cleaned)) {
    throw new HttpError(400, message`Informe ${label} com até ${max} caracteres.`);
  }
  return cleaned;
}

export function whole(value, label, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = typeof value === 'string' ? value.trim() : String(value);
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new HttpError(400, message`Informe um valor válido para ${label}.`);
  }
  return number;
}

export function stockAmount(value, unit, { zero = false } = {}) {
  const raw = typeof value === 'string' ? value.trim() : String(value);
  if (!/^\d+$/.test(raw)) {
    throw new HttpError(400, unit === 'cm'
      ? message('Informe a quantidade em centímetros inteiros.')
      : message('Informe uma quantidade em unidades inteiras.'));
  }
  const base = Number(raw);
  if (!Number.isSafeInteger(base) || base < (zero ? 0 : 1) || base > MAX_QUANTITY) {
    throw new HttpError(400, message('Informe uma quantidade dentro do intervalo permitido.'));
  }
  return base;
}

export function paidCents(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const match = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) throw new HttpError(400, message('Informe o valor pago em reais, com até duas casas decimais.'));
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}
