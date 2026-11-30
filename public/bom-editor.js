import { errorMessage, language, shortUnit, t } from './locale.js';
import { maxBomItems, parseBomCsv } from './bom.js';
import { decodeCsv, maxCsvBytes } from './csv.js';
import { button, el, field, formPanel, iconButton, input, normalized, quiet, select } from './ui.js';

export function bomEditor(bom, parts, save, cancel) {
  const projectName = input('name', { value: bom?.name ?? '', maxLength: 120, required: true, autofocus: true });
  const searchableParts = [...parts].sort((a, b) => a.name.localeCompare(b.name, language, { numeric: true }))
    .map((part) => ({ part, key: normalized(part.name) }));
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const list = el('div', 'bom-lines');
  const rows = new Map();
  let nextPickerId = 0;
  const add = button(t('Adicionar peça'), () => addLine()?.focus());

  function addLine(item = {}) {
    if (rows.size >= maxBomItems) return null;
    const linked = partsById.get(item.partId);
    const name = input('', { value: linked?.name ?? item.name ?? '', maxLength: 120, autocomplete: 'off',
      placeholder: t('Buscar no catálogo'), spellcheck: false });
    const quantity = input('', { type: 'number', value: item.quantity ?? '', min: 1, max: 999999999, step: 1, inputMode: 'numeric' });
    const unit = select('', [['', t('Automática')], ['un', t('Unidades')], ['cm', t('Centímetros')]], item.unit ?? '');
    let partId = linked?.id;
    const suggestions = el('div', 'bom-suggestions');
    suggestions.id = `bom-suggestions-${++nextPickerId}`;
    suggestions.hidden = true;
    suggestions.setAttribute('role', 'listbox');
    suggestions.setAttribute('aria-label', t('Peças do catálogo'));
    name.setAttribute('role', 'combobox');
    name.setAttribute('aria-autocomplete', 'list');
    name.setAttribute('aria-controls', suggestions.id);
    name.setAttribute('aria-expanded', 'false');
    let activeOption = -1;
    let placementListeners;

    function hideSuggestions() {
      placementListeners?.abort();
      placementListeners = undefined;
      suggestions.hidden = true;
      name.setAttribute('aria-expanded', 'false');
      name.removeAttribute('aria-activedescendant');
      activeOption = -1;
    }

    function placeSuggestions(modal, viewport) {
      const anchor = name.getBoundingClientRect();
      const bounds = modal.getBoundingClientRect();
      const visibleTop = Math.max(bounds.top, viewport?.offsetTop ?? 0);
      const visibleBottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight);
      if (anchor.bottom <= visibleTop || anchor.top >= visibleBottom) return hideSuggestions();

      const gap = 6;
      const below = visibleBottom - anchor.bottom - gap;
      const above = anchor.top - visibleTop - gap;
      suggestions.style.left = `${anchor.left}px`;
      suggestions.style.width = `${anchor.width}px`;
      suggestions.style.removeProperty('--suggestion-room');
      const opensAbove = below < suggestions.offsetHeight && above > below;
      suggestions.toggleAttribute('data-above', opensAbove);
      suggestions.style.top = `${opensAbove ? anchor.top - gap : anchor.bottom + gap}px`;
      suggestions.style.setProperty('--suggestion-room', `${Math.max(0, opensAbove ? above : below)}px`);
    }

    function refreshSuggestions() {
      hideSuggestions();
      const query = normalized(name.value);
      if (!query || partId !== undefined) return;
      const matches = searchableParts.filter(({ key }) => key.includes(query)).slice(0, 10);
      if (!matches.length) return;
      suggestions.replaceChildren(...matches.map(({ part }, index) => {
        const option = el('div', 'bom-suggestion', el('strong', '', part.name),
          el('span', '', [part.category, shortUnit(part.unit)].filter(Boolean).join(' · ')));
        option.id = `${suggestions.id}-${index}`;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.addEventListener('click', () => {
          partId = part.id;
          name.value = part.name;
          unit.value = part.unit;
          hideSuggestions();
          quantity.focus();
        });
        return option;
      }));
      suggestions.hidden = false;
      suggestions.scrollTop = 0;
      name.setAttribute('aria-expanded', 'true');
      const modal = name.closest('dialog');
      const viewport = window.visualViewport;
      placementListeners = new AbortController();
      const { signal } = placementListeners;
      const reposition = () => placeSuggestions(modal, viewport);
      modal.addEventListener('scroll', reposition, { signal });
      modal.addEventListener('close', hideSuggestions, { signal });
      window.addEventListener('resize', reposition, { signal });
      viewport?.addEventListener('resize', reposition, { signal });
      viewport?.addEventListener('scroll', reposition, { signal });
      reposition();
    }

    suggestions.addEventListener('mousedown', (event) => {
      if (event.target.closest('[role="option"]')) event.preventDefault();
    });
    name.addEventListener('blur', hideSuggestions);
    name.addEventListener('input', () => {
      if (partId !== undefined) unit.value = '';
      partId = undefined;
      refreshSuggestions();
    });
    name.addEventListener('click', () => { if (suggestions.hidden) refreshSuggestions(); });
    name.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (suggestions.hidden) refreshSuggestions();
        if (suggestions.hidden) return;
        event.preventDefault();
        const options = suggestions.children;
        const next = event.key === 'ArrowDown' ? Math.min(activeOption + 1, options.length - 1)
          : activeOption < 0 ? options.length - 1 : Math.max(activeOption - 1, 0);
        options[activeOption]?.setAttribute('aria-selected', 'false');
        activeOption = next;
        const option = options[activeOption];
        option.setAttribute('aria-selected', 'true');
        name.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      } else if (!suggestions.hidden && event.key === 'Enter') {
        event.preventDefault();
        suggestions.children[activeOption]?.click();
      } else if (!suggestions.hidden && event.key === 'Escape') {
        event.preventDefault();
        hideSuggestions();
      }
    });
    unit.addEventListener('change', () => { partId = undefined; });
    const remove = iconButton('delete', t('Remover linha'), () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      hideSuggestions();
      rows.delete(row);
      row.remove();
      add.disabled = false;
      (next?.querySelector('input') ?? add).focus();
    });
    const row = el('div', 'bom-line', field(t('Peça'), name), suggestions, field(t('Quantidade'), quantity), field(t('Unidade'), unit), remove);
    rows.set(row, () => ({ name: name.value.trim(), quantity: quantity.value, unit: unit.value || null, partId }));
    list.append(row);
    add.disabled = rows.size === maxBomItems;
    return name;
  }

  const csvFile = input('', { type: 'file', accept: '.csv,text/csv' });
  const csvText = el('textarea', 'bom-csv');
  csvText.rows = 5;
  csvText.maxLength = maxCsvBytes;
  csvText.placeholder = t('Peça;Quantidade;Unidade\nParafuso M3 x 6;12;un');
  const error = el('p', 'error');
  error.setAttribute('role', 'alert');
  const status = quiet('');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const importButton = button(t('Adicionar linhas do CSV'), () => {
    try {
      const items = parseBomCsv(csvText.value);
      const blanks = [...rows].filter(([, read]) => { const row = read(); return !row.name && !row.quantity; });
      if (items.length + rows.size - blanks.length > maxBomItems) throw new Error(t`Use até ${maxBomItems} linhas por BOM.`);
      for (const [row] of blanks) { rows.delete(row); row.remove(); }
      for (const item of items) addLine(item);
      error.textContent = '';
      csvText.value = '';
      csvFile.value = '';
      status.textContent = items.length === 1 ? t('1 linha importada.') : t`${items.length} linhas importadas.`;
      status.hidden = false;
      importer.open = false;
      importSummary.focus();
    } catch (failure) { error.textContent = errorMessage(failure); }
  });
  csvFile.addEventListener('change', async () => {
    const [file] = csvFile.files;
    if (!file) return;
    error.textContent = '';
    importButton.disabled = false;
    if (file.size > maxCsvBytes) {
      error.textContent = t('O arquivo CSV deve ter até 512 KB.');
      return;
    }
    importButton.disabled = true;
    try {
      const bytes = await file.arrayBuffer();
      if (csvFile.files[0] !== file) return;
      csvText.value = decodeCsv(bytes);
    } catch { error.textContent = t('Não foi possível ler o arquivo CSV.'); }
    finally { if (csvFile.files[0] === file) importButton.disabled = false; }
  });
  const importSummary = el('summary', '', t('Importar CSV'));
  const importer = el('details', 'bom-import stack', importSummary,
    quiet(t('Use as colunas Peça e Quantidade. Unidade é opcional e aceita un ou cm.')),
    field(t('Arquivo CSV'), csvFile), field(t('Ou cole o CSV'), csvText), error, el('div', 'actions', importButton));

  for (const item of bom?.items ?? [{}]) addLine(item);
  const form = formPanel([field(t('Nome do projeto'), projectName), importer, status, list, el('div', 'actions', add)],
    t('Salvar BOM'), async ({ name }) => {
      const items = [...rows.values()].map((read) => read()).filter((row) => row.name || row.quantity);
      if (!items.length) throw new Error(t('Adicione pelo menos uma peça à BOM.'));
      await save({ name, items, expectedRevision: bom?.revision });
    }, cancel);
  form.classList.add('bom-editor');
  return form;
}
