import { message, resolveLanguage, translate } from './messages.js';

const preferenceKey = 'stock-to-stock.language';
export const languageOptions = [
  { key: 'pt-BR', code: 'BR', label: 'Português' },
  { key: 'en', code: 'EN', label: 'English' },
];

function savedPreference() {
  try { return localStorage.getItem(preferenceKey); }
  catch { return null; }
}

const validPreference = (value) => languageOptions.some(({ key }) => key === value);
const saved = savedPreference();
export let language;
let numbers;
let dates;
let currency;
let weights;

function updateFormatters(value) {
  language = value;
  numbers = new Intl.NumberFormat(language);
  dates = new Intl.DateTimeFormat(language, {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
  });
  currency = new Intl.NumberFormat(language, { style: 'currency', currency: 'BRL', currencyDisplay: 'narrowSymbol' });
  weights = new Intl.NumberFormat(language, { useGrouping: false, maximumFractionDigits: 3 });
}
updateFormatters(validPreference(saved) ? saved : resolveLanguage(globalThis.navigator?.languages ?? []));

export function setLanguagePreference(value) {
  if (!validPreference(value)) return;
  updateFormatters(value);
  try { localStorage.setItem(preferenceKey, value); }
  catch { /* The preference still applies for this page. */ }
}

export const t = (...args) => translate(language, message(...args));
export const errorMessage = (error) => error.entry ? translate(language, error.entry) : error.message;
export const formatNumber = (value) => numbers.format(value);
export const formatDateTime = (value) => dates.format(value);
export const formatReais = (cents) => currency.format(cents / 100);
export const formatGrams = (milligrams) => weights.format(milligrams / 1000);
export const shortUnit = (unit) => unit === 'un' ? t('un') : unit;
