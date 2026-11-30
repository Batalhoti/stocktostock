import { english } from './messages-en.js';

const defaultLanguage = 'pt-BR';
const numberFormats = { [defaultLanguage]: new Intl.NumberFormat(defaultLanguage), en: new Intl.NumberFormat('en') };

export function resolveLanguage(preferences) {
  for (const preference of preferences) {
    const primary = preference.trim().toLowerCase().split('-')[0];
    if (primary === 'pt') return defaultLanguage;
    if (primary === 'en') return 'en';
  }
  return defaultLanguage;
}

export function requestLanguage(header) {
  const preferences = (header ?? '').split(',').map((entry) => {
    const [tag, weight = 'q=1'] = entry.trim().split(/\s*;\s*/);
    return { tag, quality: Number(/^q=(.+)$/i.exec(weight)?.[1]) };
  }).filter(({ quality }) => quality > 0 && quality <= 1).sort((a, b) => b.quality - a.quality);
  return resolveLanguage(preferences.map(({ tag }) => tag));
}

export function message(text, ...values) {
  const key = typeof text === 'string' ? text : text.reduce((key, piece, index) =>
    index ? key + '{' + (index - 1) + '}' + piece : piece, '');
  return { key, values };
}

export function translate(language, entry) {
  if (typeof entry === 'number') return numberFormats[language].format(entry);
  if (typeof entry !== 'object' || entry === null || !Object.hasOwn(entry, 'key')) return String(entry);
  const template = language === 'en' && Object.hasOwn(english, entry.key) ? english[entry.key] : entry.key;
  return template.replace(/\{(\d+)\}/g, (_, index) => translate(language, entry.values[index]));
}

export class LocalizedError extends Error {
  constructor(entry) {
    super(translate(defaultLanguage, entry));
    this.entry = entry;
  }
}
