import { t } from './locale.js';
import { el, field, input, normalized, quiet } from './ui.js';

export function categoryField(categories, current = '') {
  const control = input('category', { value: current, maxLength: 65, required: true, autocomplete: 'off',
    placeholder: t('Escolha ou digite uma categoria') });
  const options = el('div', 'category-options');
  options.id = 'item-category-options';
  options.setAttribute('role', 'listbox');
  options.setAttribute('aria-label', t('Categorias'));
  control.setAttribute('role', 'combobox');
  control.setAttribute('aria-controls', options.id);
  control.setAttribute('aria-autocomplete', 'list');
  const dot = el('span', 'category-dot category-current');
  dot.setAttribute('aria-hidden', 'true');
  const picker = el('div', 'category-picker', field(t('Categoria'), control), dot, options);
  const pending = quiet(t('A categoria será criada ao salvar a peça.'));
  pending.id = 'item-category-pending';
  const element = el('div', 'category-entry', picker, pending);
  const key = (name) => name.trim().normalize('NFC').toLocaleLowerCase('pt-BR');
  const exact = () => categories.find(({ name }) => key(name) === key(control.value));
  let active = -1;

  function updateSelection() {
    const match = exact();
    dot.hidden = !match;
    dot.style.setProperty('--category-base', match?.color ?? '');
    pending.hidden = Boolean(match) || !control.value.trim();
    if (pending.hidden) control.removeAttribute('aria-describedby');
    else control.setAttribute('aria-describedby', pending.id);
  }

  function hide() {
    active = -1;
    options.hidden = true;
    control.setAttribute('aria-expanded', 'false');
    control.removeAttribute('aria-activedescendant');
  }

  function showOptions(filter) {
    hide();
    const query = normalized(control.value);
    const matches = filter ? categories.filter(({ name }) => normalized(name).includes(query)) : categories;
    const typed = control.value.trim();
    const choices = typed && !exact() ? [...matches, { name: typed }] : matches;
    options.replaceChildren(...choices.map(({ name, color }, index) => {
      const marker = el('span', 'category-dot');
      marker.setAttribute('aria-hidden', 'true');
      if (color) marker.style.setProperty('--category-base', color);
      const option = el('div', 'category-option', color ? marker : null, color ? name : t`Criar categoria “${name}”`);
      option.id = `${options.id}-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.addEventListener('click', () => {
        control.value = name;
        updateSelection();
        hide();
      });
      return option;
    }));
    if (choices.length) {
      options.hidden = false;
      options.scrollTop = 0;
      control.setAttribute('aria-expanded', 'true');
    }
  }

  options.addEventListener('mousedown', (event) => { if (event.target.closest('[role="option"]')) event.preventDefault(); });
  control.addEventListener('focus', () => showOptions(false));
  control.addEventListener('click', () => { if (options.hidden) showOptions(false); });
  control.addEventListener('blur', hide);
  control.addEventListener('input', () => { updateSelection(); showOptions(true); });
  control.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.hidden) showOptions(false);
      if (options.hidden) return;
      event.preventDefault();
      options.children[active]?.setAttribute('aria-selected', 'false');
      const last = options.children.length - 1;
      active = event.key === 'ArrowDown' ? Math.min(active + 1, last) : active < 0 ? last : Math.max(active - 1, 0);
      const option = options.children[active];
      option.setAttribute('aria-selected', 'true');
      control.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else if (!options.hidden && ['Enter', 'Escape'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Enter') options.children[active]?.click();
      hide();
    }
  });
  updateSelection();
  hide();
  return element;
}
