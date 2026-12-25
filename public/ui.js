import { errorMessage, formatDateTime, formatNumber, shortUnit, t } from './locale.js';
export function el(tag, className = '', ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export function button(label, onClick, style = '') {
  const node = el('button', `button ${style}`, label);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

const iconPaths = {
  back: 'M20 12H4M11 5l-7 7 7 7',
  edit: 'M4 20l4-.8L20 7.2 16.8 4 4.8 16z M14.8 6l3.2 3.2',
  delete: 'M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6M14 10v6',
  locate: 'M12 21s6-5.4 6-10a6 6 0 1 0-12 0c0 4.6 6 10 6 10z M14 11a2 2 0 1 1-4 0 2 2 0 1 1 4 0z',
  remove: 'M5 12h14',
  add: 'M5 12h14M12 5v14',
  history: 'M3 12a9 9 0 1 1 3 6.7M3 6v6h6M12 7v5l3 2',
  photo: 'M3 5h18v14H3z M7 15l3-3 3 3 3-4 2 3 M9 9h.01',
  map: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  table: 'M4 5h16v14H4z M4 10h16 M4 14h16 M10 5v14',
  drag: 'M12 3v18M3 12h18 M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  armario: 'M5 3.5h14a1 1 0 0 1 1 1v15H4v-15a1 1 0 0 1 1-1z M12 4v15 M9 10v3 M15 10v3 M6 20v1 M18 20v1',
  gaveta: 'M3 10h18v9H3z M3 10l3-5h12l3 5 M9 14h6',
  prateleira: 'M4 3v18 M20 3v18 M4 5h16 M4 12h16 M4 19h16 M7 12V8h5v4 M13 19v-4h4v4',
  caixa: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10 M8 5l9 4v4',
  part: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0z',
  import: 'M8 8V4h7l4 4v12H8v-4 M14 4v5h5 M3 12h10 M10 9l3 3-3 3',
};

export function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', iconPaths[name]);
  svg.append(path);
  return svg;
}

export function iconButton(action, title, onClick, context = '') {
  const node = el('button', 'icon-action', icon(action));
  node.type = 'button';
  node.title = title;
  node.dataset.action = action;
  node.setAttribute('aria-label', context ? `${title} · ${context}` : title);
  node.addEventListener('click', onClick);
  return node;
}

export function input(name, attrs = {}) {
  return Object.assign(el('input'), { name }, attrs);
}

export function select(name, choices, value) {
  const node = el('select');
  node.name = name;
  for (const [key, label] of choices) {
    const option = el('option', '', label);
    option.value = key;
    node.append(option);
  }
  if (value !== undefined) node.value = value;
  return node;
}

export const field = (label, control) => el('label', 'field', el('span', '', label), control);
export const quiet = (text) => el('p', 'quiet', text);
export const drawerRow = (rows, frontOffset, depth = 1) => rows - frontOffset - depth + 1;
export const normalized = (text) => text.toLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
  .normalize('NFC').replaceAll('×', 'x').replace(/[^\p{L}\p{M}\p{N}\p{S}]/gu, '');

export const amount = (quantity, unit) => `${formatNumber(quantity)} ${shortUnit(unit)}`;
export { formatDateTime as dateTime };
function formData(form) { return Object.fromEntries(new FormData(form)); }

export function formPanel(children, label, submit, cancel, { destructive = false } = {}) {
  const error = el('p', 'error');
  error.setAttribute('role', 'alert');
  const form = el('form', 'stack', children, error);
  const submitButton = button(label, null, destructive ? 'destructive' : 'primary');
  submitButton.type = 'submit';
  const cancelButton = cancel ? button(t('Cancelar'), cancel) : null;
  if (cancelButton && destructive) cancelButton.autofocus = true;
  form.append(el('div', 'actions form-actions', cancelButton, submitButton));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    error.textContent = '';
    try { await submit(formData(form)); }
    catch (failure) { error.textContent = errorMessage(failure); }
    finally { submitButton.disabled = false; }
  });
  return form;
}
