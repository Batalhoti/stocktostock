import { formatNumber, formatReais, language, languageOptions, setLanguagePreference, shortUnit, t } from './locale.js';
import { amount, button, dateTime, drawerRow, el, field, formPanel, icon, iconButton, input, normalized, quiet, select } from './ui.js';
import { suggestLocationName } from './location-names.js';
import { renameForm } from './rename.js';
import { enableDrag } from './drawer-drag.js';
import { adjacentPot, columnName, hasGrid } from './drawer-layout.js';
import { itemPhoto, photoField, photoPreview } from './photos.js';
import { categoryField } from './category-field.js';
import { randomCategoryColor } from './category-colors.js';
import { checkBom } from './bom.js';
import { bomEditor } from './bom-editor.js';
import { stockImportForm } from './stock-import-form.js';
import { grams, lotWeightField, savedWeightReference, weighingDetails, weightReferenceFields } from './weighing.js';

const byId = (id) => document.getElementById(id);
const access = byId('access');
const workspace = byId('workspace');
const content = byId('view-content');
const dialog = byId('dialog');
const search = byId('search');
const inventorySearch = byId('inventory-search');
const toast = byId('toast');
const initialStore = () => ({
  locations: [], categories: [], parts: [], positions: [], view: 'mapa', selected: null, highlighted: null,
  historyId: null, history: null, historyKind: '', report: null,
  boms: [], bomId: null, bom: null,
});
const store = initialStore();
const drawerOptions = new Map();
const storageQueries = new Map();
const closedGroups = new Set();
let partsSort = { key: 'name', direction: 'ascending' };
let toastTimer;
let stateRequest = 0;
let lastInventory = '';
let syncing = false;
let accountName;
let accessSetup;
let accessFailed = false;

async function api(path, method = 'GET', payload = {}) {
  const headers = { 'Accept-Language': language };
  const options = method === 'GET' ? { headers } : {
    method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  };
  let response;
  let result;
  try {
    response = await fetch(`/api/${path}`, options);
    result = await response.json();
  } catch {
    throw new Error(t('O inventário não respondeu.'));
  }
  if (!response.ok) throw Object.assign(new Error(result.error ?? t('O inventário não respondeu.')), { status: response.status });
  return result;
}

function notify(message, { kind, action } = {}) {
  clearTimeout(toastTimer);
  toast.hidden = false;
  toast.dataset.kind = kind ?? '';
  toast.replaceChildren(el('span', '', message));
  if (action) toast.append(button(action.label, action.perform, 'light'));
  toastTimer = setTimeout(() => { toast.hidden = true; }, action ? 18000 : 5200);
}

function show(title, ...body) {
  byId('dialog-title').textContent = title;
  byId('dialog-content').replaceChildren(...body);
  if (!dialog.open) dialog.showModal();
  const first = dialog.querySelector('[autofocus]');
  if (first) first.focus();
}

const close = () => dialog.close();
const findLocation = (id) => store.locations.find((location) => location.id === id);
const findPart = (id) => store.parts.find((part) => part.id === id);
const findPosition = (id) => store.positions.find((position) => position.id === id);

function showAccess(setup, draft = {}) {
  accessSetup = setup;
  accessFailed = false;
  workspace.hidden = true;
  access.hidden = false;
  const username = input('username', { value: draft.username ?? '', required: true, maxLength: 60, autocomplete: 'username', autofocus: true });
  const password = input('password', { type: 'password', required: true, maxLength: 128,
    value: draft.password ?? '', autocomplete: setup ? 'new-password' : 'current-password' });
  const fields = [el('h2', '', setup ? t('Crie sua conta') : t('Entrar')),
    field(t('Usuário'), username), field(t('Senha'), password)];
  const panel = formPanel(fields, setup ? t('Criar conta') : t('Entrar'), async (data) => {
    try {
      const result = await api(setup ? 'setup' : 'login', 'POST', data);
      await showWorkspace(result.username);
    } catch (error) {
      if (!setup || error.status !== 409) throw error;
      showAccess(false);
      notify(error.message);
    }
  });
  byId('access-form').replaceChildren(panel);
}

function showAccessError(detail) {
  accessFailed = true;
  byId('access-form').replaceChildren(el('h2', '', t('Inventário indisponível')),
    el('p', 'error', detail ?? t('O inventário não respondeu.')),
    button(t('Tentar novamente'), () => location.reload(), 'primary'));
}

async function showWorkspace(username) {
  await loadState();
  setAccountName(username);
  access.hidden = true;
  workspace.hidden = false;
  await activate('mapa');
}

function setAccountName(username) {
  accountName = username;
  const logout = byId('logout');
  if (username) logout.setAttribute('aria-label', t`Sair da conta ${username}`);
  else logout.removeAttribute('aria-label');
}

function returnToLogin() {
  close();
  setAccountName(null);
  stateRequest++;
  lastInventory = '';
  Object.assign(store, initialStore());
  content.replaceChildren();
  search.value = '';
  drawerOptions.clear();
  storageQueries.clear();
  closedGroups.clear();
  toast.hidden = true;
  showAccess(false);
}

const canSync = () => !workspace.hidden && !document.hidden && !dialog.open
  && !document.activeElement?.closest('.report-filter, .page-toolbar input[type="search"]')
  && !document.querySelector('[data-drag-source], .part-photo-action [aria-expanded="true"]');

async function loadState(unobtrusive = false) {
  const request = ++stateRequest;
  const inventory = await api('state');
  if (request !== stateRequest || (unobtrusive && !canSync())) return false;
  const snapshot = JSON.stringify(inventory);
  const changed = lastInventory !== snapshot;
  lastInventory = snapshot;
  Object.assign(store, inventory);
  if (!findLocation(store.selected)) store.selected = null;
  return changed;
}

function locationPath(location) {
  const names = [];
  for (let item = location; item; item = findLocation(item.parent_id)) names.unshift(item.name);
  return names.join(' / ');
}

function selectLocation(id, positionId = null) {
  store.selected = id;
  store.highlighted = positionId;
  if (id && positionId) closedGroups.delete(id);
  activate('mapa');
  if (positionId) requestAnimationFrame(() => document.querySelector(`[data-pot="${positionId}"], [data-stock-position="${positionId}"]`)
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
}

function pageTitle(title, subtitle, action, locationType, toolbar) {
  const heading = el('div', 'page-heading',
    locationType ? el('span', 'location-heading-icon', icon(locationType)) : null,
    el('div', '', el('h1', '', title), subtitle ? quiet(subtitle) : null));
  return el('div', 'page-head', el('div', toolbar ? 'row page-head-with-toolbar' : 'row', heading, toolbar, action));
}

function empty(title, description) {
  return el('section', 'card empty', el('h2', '', title), quiet(description));
}

function stockActions(position, locate = false) {
  const label = t`${findPart(position.part_id).name} em ${position.address}`;
  const { id } = position;
  if (position.archived) return [iconButton('history', t('Ver histórico'), () => openHistory(id), label)];
  const removal = iconButton('remove', t('Retirar'), () => openMovement(id, 'remove'), label);
  removal.disabled = position.quantity === 0;
  return [locate ? iconButton('locate', t('Localizar'), () => selectLocation(position.location_id, id), label) : null,
    removal, iconButton('add', t('Adicionar'), () => openMovement(id, 'add'), label)];
}

function positionRow(position) {
  const part = findPart(position.part_id);
  const name = el('button', 'item-name', part.name);
  name.type = 'button';
  name.addEventListener('click', () => openPosition(position.id));
  const quantity = el('strong', 'sum', amount(position.quantity, part.unit));
  const category = el('span', 'item-category quiet', categoryElement('category-dot', part.category), part.category);
  const row = el('div', 'item-row', el('div', '', name, category,
    position.archived ? el('span', 'badge', t('Arquivado')) : null),
    el('div', 'actions', stockActions(position), itemActions(position)), quantity);
  row.dataset.stockPosition = position.id;
  row.classList.toggle('located-item', position.id === store.highlighted);
  return row;
}

function iconActions(label, edit, remove, editTitle = t('Editar nome')) {
  return el('div', 'icon-actions', iconButton('edit', editTitle, edit, label), iconButton('delete', t('Excluir'), remove, label));
}

function itemActions(position) {
  const part = findPart(position.part_id);
  return iconActions(t`${part.name} em ${position.address}`,
    () => position.archived ? openRename(part) : openPlacement(findLocation(position.location_id), position.x === null ? null : position, position),
    () => openDeletion('position', position.id), t('Editar item'));
}

const locationKind = (location) => t(({ gaveta: 'gaveta', prateleira: 'prateleira', caixa: 'caixa' })[location.kind] ?? 'armário');

function locationActions(location) {
  return iconActions(`${locationKind(location)} ${location.name}`, () => {
    const title = location.parent_id === null ? t('Editar nome do armário') : t`Editar nome da ${locationKind(location)}`;
    show(title, formPanel([
      field(t('Novo nome'), input('name', { value: location.name, required: true, maxLength: 80, autofocus: true })),
    ], t('Salvar'), async (data) => {
      await api(`locations/${location.id}`, 'PATCH', { action: 'rename', name: data.name });
      close();
      await refresh();
      notify(t('Nome atualizado.'));
    }, close));
  }, () => openDeletion('location', location.id));
}

async function openDeletion(kind, id) {
  try {
    const plan = await api(`deletions?${new URLSearchParams({ kind, id })}`);
    const target = kind === 'location' ? plan.locations[0] : null;
    const type = target ? locationKind(target) : t(kind === 'part' ? 'peça' : 'item');
    const impacts = [];
    if (target) {
      for (const [locationType, one, many] of [['gaveta', 'gaveta', 'gavetas'], ['prateleira', 'prateleira', 'prateleiras'], ['caixa', 'caixa', 'caixas']]) {
        const count = plan.locations.slice(1).filter((location) => location.kind === locationType).length;
        if (count) impacts.push(`${count} ${t(count === 1 ? one : many)}`);
      }
      const count = plan.items.length;
      if (count) impacts.push(`${count} ${count === 1 ? t('item com seu saldo') : t('itens com seus saldos')}`);
    } else if (kind !== 'part' || plan.items.length) {
      impacts.push(...plan.items.map((item) => `${item.address} · ${amount(item.quantity, item.unit)}`));
    }
    show(t`Excluir ${type}?`, formPanel([
      el('strong', '', plan.title),
      kind === 'position' ? quiet(t('O item e seu saldo serão removidos deste endereço.'))
        : kind === 'part' ? quiet(t('A peça e seus saldos serão removidos de todos os endereços.'))
          : impacts.length ? quiet(t('A exclusão também remove')) : null,
      impacts.length ? el('ul', 'deletion-impact', impacts.map((value) => el('li', '', value))) : null,
    ], t('Excluir'), async () => {
      await api('deletions', 'POST', { kind, id, token: plan.token });
      if (target?.id === store.selected && target.kind === 'caixa') store.selected = target.parent_id;
      close();
      await refresh();
      notify(kind === 'location' ? t('Endereço excluído.') : t('Item excluído.'));
    }, close, { destructive: true }));
  } catch (error) { notify(error.message, { kind: 'error' }); }
}

function occupied(positions, x, y) {
  return positions.some((pot) => x >= pot.x && x < pot.x + pot.width && y >= pot.y && y < pot.y + pot.depth);
}

function gridPlace(node, row, column, width = 1, depth = 1) {
  node.style.gridRow = `${row} / span ${depth}`;
  node.style.gridColumn = `${column} / span ${width}`;
  return node;
}

function applyCategoryColor(node, color) {
  node.style.setProperty('--category-base', color ?? '#737f90');
  return node;
}

function categoryElement(className, name) {
  const color = store.categories.find((category) => category.name === name)?.color;
  return applyCategoryColor(el('span', className, className === 'category-tag' ? name : null), color);
}

const graphemes = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

function potName(name) {
  if (/\s/u.test(name) || name.length <= 10) return el('span', 'pot-name', name);
  const characters = [...graphemes.segment(name)].map(({ segment }) => segment);
  return el('span', 'pot-code', el('span', '', characters.slice(0, -6).join('')), el('span', '', characters.slice(-6).join('')));
}

function drawerMap(location, active, visible, moving, onSelect) {
  const columns = location.columns_count;
  const rows = location.rows_count;
  const grid = el('div', 'drawer-grid');
  grid.style.setProperty('--columns', columns);
  grid.style.setProperty('--rows', rows);
  const taken = new Set();
  for (const pot of active) {
    for (let y = pot.y; y < pot.y + pot.depth; y++) {
      for (let x = pot.x; x < pot.x + pot.width; x++) taken.add(y * columns + x);
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    grid.append(gridPlace(el('span', 'axis', String(y + 1)), drawerRow(rows, y), 1));
    for (let x = 0; x < columns; x++) {
      if (taken.has(y * columns + x)) continue;
      const cell = el('button', 'cell', '+');
      cell.type = 'button';
      cell.setAttribute('aria-label', t`Adicionar peça em ${columnName(x)}${y + 1}`);
      cell.addEventListener('click', () => { if (!moving) openPlacement(location, { x, y }); });
      grid.append(gridPlace(cell, drawerRow(rows, y), x + 2));
    }
  }
  for (const position of active) {
    const part = findPart(position.part_id);
    const shown = visible(position);
    const label = el('button', `pot${store.highlighted === position.id ? ' highlight' : ''}${shown ? '' : ' filtered'}`,
      potName(part.name), el('span', 'pot-quantity', amount(position.quantity, part.unit)));
    label.type = 'button';
    label.dataset.pot = position.id;
    applyCategoryColor(label, store.categories.find((category) => category.name === part.category)?.color);
    label.classList.toggle('empty-pot', position.quantity === 0);
    label.title = `${part.name} · ${position.address} · ${amount(position.quantity, part.unit)}`;
    label.setAttribute('aria-label', label.title);
    label.setAttribute('aria-pressed', String(store.highlighted === position.id));
    label.addEventListener('click', (event) => onSelect(position.id, { mapFocus: event.pointerType !== 'touch' }));
    label.disabled = !shown;
    if (moving && shown) label.dataset.draggable = '';
    grid.append(gridPlace(label, drawerRow(rows, position.y, position.depth), position.x + 2, position.width, position.depth));
  }
  for (let x = 0; x < columns; x++) grid.append(gridPlace(el('span', 'axis', columnName(x)), rows + 1, x + 2));
  const scroller = el('div', 'map-scroll', grid);
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', t('Grade de potes'));
  return scroller;
}

function mapScrollbar(scroller) {
  const bar = el('input', 'map-scrollbar');
  bar.type = 'range';
  bar.setAttribute('aria-label', t('Grade de potes'));
  bar.addEventListener('input', () => { scroller.scrollLeft = bar.valueAsNumber; });
  const sync = () => { bar.valueAsNumber = Math.round(scroller.scrollLeft); };
  scroller.addEventListener('scroll', sync);
  const observer = new ResizeObserver(() => {
    if (!scroller.isConnected) return observer.disconnect();
    const overflow = scroller.scrollWidth - scroller.clientWidth;
    bar.hidden = overflow <= 0;
    bar.max = String(overflow);
    bar.style.setProperty('--thumb-width', `${100 * scroller.clientWidth / scroller.scrollWidth}%`);
    sync();
  });
  observer.observe(scroller);
  return bar;
}

function drawerControls(location, active, filters, draw) {
  const columns = location.columns_count;
  const rows = location.rows_count;
  let resizing = false;
  function step(label, key, value) {
    function change(amount) {
      const target = value + amount;
      const control = button(amount < 0 ? '−' : '+', async () => {
        if (resizing) return;
        resizing = true;
        try {
          await api(`locations/${location.id}`, 'PATCH', { columns, rows, [key]: target });
          await refresh();
        } catch (error) { notify(error.message, { kind: 'error' }); }
        finally { resizing = false; }
      });
      control.setAttribute('aria-label', `${amount < 0 ? t('Diminuir') : t('Aumentar')} ${label.toLowerCase()}`);
      control.disabled = target < 1 || target > 40;
      return control;
    }
    return el('div', 'row dimension-row', el('span', 'quiet', label), el('div', 'actions stepper', change(-1), el('strong', '', String(value)), change(1)));
  }
  const used = active.reduce((total, pot) => total + pot.width * pot.depth, 0);
  const capacity = columns * rows;
  const progress = Object.assign(el('progress'), { max: capacity, value: used });
  progress.setAttribute('aria-label', t`Ocupação da grade de ${location.name}`);
  const counts = new Map(store.categories.map(({ name }) => [name, 0]));
  for (const position of active) {
    const name = findPart(position.part_id).category;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const categoryFields = [...counts].filter(([, count]) => count > 0).map(([name, count]) => {
    const toggle = input('', { type: 'checkbox', checked: !filters.hidden.has(name) });
    toggle.addEventListener('change', () => {
      if (toggle.checked) filters.hidden.delete(name);
      else filters.hidden.add(name);
      draw();
    });
    const dot = categoryElement('category-dot', name);
    return el('label', 'category-filter', toggle, dot, el('span', '', name), el('span', 'quiet', String(count)));
  });
  return el('aside', 'grid-controls stack',
    el('section', 'card stack', el('h2', '', t('Dimensões')), step(t('Colunas'), 'columns', columns), step(t('Linhas'), 'rows', rows)),
    el('section', 'card stack', el('div', 'row', el('h2', '', t('Ocupação')), el('strong', '', `${Math.round(used / capacity * 100)}%`)),
      progress, quiet(t`${used} de ${capacity} células`)),
    categoryFields.length ? el('section', 'card stack', el('h2', '', t('Categorias')), categoryFields) : null);
}

function renderDrawer(location) {
  const active = store.positions.filter((position) => position.location_id === location.id && !position.archived);
  const filters = drawerOptions.get(location.id) ?? { query: '', view: 'mapa', hidden: new Set(), moving: false, left: 0 };
  drawerOptions.set(location.id, filters);
  const mapPanel = el('div', 'card map-card');
  const itemPanel = el('div');
  const mapButton = iconButton('map', t('Mapa'), () => { filters.view = 'mapa'; draw(); });
  const tableButton = iconButton('table', t('Tabela'), () => { filters.view = 'tabela'; draw(); });
  const type = locationKind(location);
  const mapQuery = input('query', { type: 'search', value: filters.query, placeholder: t`Buscar na ${type}` });
  mapQuery.setAttribute('aria-label', t`Buscar na ${type}`);
  const moving = iconButton('drag', t('Arrastar potes'), () => {
    filters.moving = !filters.moving;
    draw();
  });
  const detailPanel = el('div');
  const hasInnerBoxes = store.locations.some((child) => child.parent_id === location.id && child.kind === 'caixa');
  const boxPanel = hasInnerBoxes ? el('div') : null;
  const counter = el('span', 'quiet');
  const matches = (position, query) => {
    const part = findPart(position.part_id);
    return normalized(`${part.name} ${part.model} ${part.measure} ${position.address}`).includes(normalized(query));
  };
  function selectPot(id, { reveal = false, mapFocus = false } = {}) {
    store.highlighted = id;
    draw();
    const pot = mapPanel.querySelector(`[data-pot="${id}"]`);
    if (pot && mapFocus) {
      pot.focus({ preventScroll: true });
      pot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if (pot && reveal) {
      const outer = pot.closest('.map-scroll').getBoundingClientRect();
      const inner = pot.getBoundingClientRect();
      if (inner.left < outer.left || inner.right > outer.right) {
        pot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    detailPanel.querySelector('.selected-part')?.scrollIntoView({ block: 'nearest' });
    detailPanel.querySelector('.primary:not(:disabled)')?.focus({ preventScroll: true });
  }
  function draw() {
    mapButton.setAttribute('aria-pressed', String(filters.view === 'mapa'));
    tableButton.setAttribute('aria-pressed', String(filters.view === 'tabela'));
    moving.setAttribute('aria-pressed', String(filters.moving));
    moving.disabled = filters.view !== 'mapa';
    const matched = active.filter((position) => !filters.hidden.has(findPart(position.part_id).category) && matches(position, filters.query));
    const matchedIds = new Set(matched.map((position) => position.id));
    const selected = active.find((position) => position.id === store.highlighted && matchedIds.has(position.id));
    const previousList = itemPanel.querySelector('.item-list')?.scrollTop ?? filters.listTop ?? 0;
    const previousMap = mapPanel.querySelector('.map-scroll');
    if (previousMap) filters.left = previousMap.scrollLeft;
    if (filters.view === 'mapa') {
      const scroller = drawerMap(location, active, (position) => matchedIds.has(position.id), filters.moving, selectPot);
      mapPanel.replaceChildren(el('h2', '', t`Mapa da ${type}`), mapScrollbar(scroller), scroller,
        el('div', 'grid-hint', el('strong', '', t('Frente da grade · linha 1')),
          quiet(filters.moving ? t('Solte sobre outro pote para trocar de lugar.') : t('Use as setas entre potes. Toque numa célula livre para cadastrar.'))));
      scroller.scrollLeft = filters.left;
      scroller.addEventListener('scroll', () => {
        if (scroller.isConnected) filters.left = scroller.scrollLeft;
      });
      scroller.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
        const id = Number(event.target.closest('[data-pot]')?.dataset.pot);
        const current = matched.find((position) => position.id === id);
        if (!current) return;
        event.preventDefault();
        const next = adjacentPot(current, matched, event.key);
        if (next) selectPot(next.id, { mapFocus: true });
      });
      if (filters.moving) enableDrag(scroller.firstElementChild, scroller, location, active, async (source, target) => {
        try {
          const { x, y, swapWith } = target;
          const placement = { locationId: location.id, x, y };
          const payload = swapWith ? { ...placement, action: 'swap', swapWithId: swapWith.id, fromX: source.x, fromY: source.y }
            : { ...placement, action: 'move' };
          const focused = scroller.contains(document.activeElement);
          await api(`positions/${source.id}`, 'PATCH', payload);
          const stillInDrawer = () => store.view === 'mapa' && store.selected === location.id;
          if (stillInDrawer() && store.highlighted !== swapWith?.id) store.highlighted = source.id;
          await refresh();
          if (stillInDrawer() && focused) content.querySelector(`[data-pot="${store.highlighted}"]`)?.focus({ preventScroll: true });
          notify(swapWith ? t('Potes trocados de lugar.') : t('Pote movido.'));
        } catch (error) { notify(error.message, { kind: 'error' }); }
      }, () => notify(t('Os dois potes precisam caber nas novas posições.'), { kind: 'error' }));
      for (const sum of scroller.querySelectorAll('.pot-quantity')) {
        if (sum.scrollWidth > sum.clientWidth) {
          const position = active.find((pot) => pot.id === Number(sum.parentElement.dataset.pot));
          sum.textContent = `${columnName(position.x)}${position.y + 1}`;
        }
      }
    } else {
      mapPanel.replaceChildren(matched.length ? table([t('Peça'), t('Categoria'), t('Posição'), t('Tamanho'), t('Saldo')], matched.map((position) => {
        const part = findPart(position.part_id);
        return [button(part.name, () => selectPot(position.id)), categoryElement('category-tag', part.category), `${columnName(position.x)}${position.y + 1}`,
          `${position.width} × ${position.depth}`, amount(position.quantity, part.unit)];
      })) : quiet(t('Nenhuma peça corresponde ao filtro.')));
    }
    detailPanel.replaceChildren(...(selected ? [positionDetails(selected, true)] : []));
    detailPanel.hidden = !selected;
    counter.textContent = active.length ? t`${matched.length} de ${active.length} ${t(active.length === 1 ? 'pote' : 'potes')}` : t('0 potes');
    itemPanel.replaceChildren(matched.length ? el('ul', 'item-list', matched.map((position) => {
      const part = findPart(position.part_id);
      const marker = categoryElement('category-marker', part.category);
      marker.title = part.category;
      const label = el('button', 'drawer-item', marker, el('strong', 'drawer-item-name', part.name),
        el('strong', 'sum', amount(position.quantity, part.unit)));
      label.type = 'button';
      label.setAttribute('aria-pressed', String(store.highlighted === position.id));
      label.addEventListener('click', () => selectPot(position.id, { reveal: true }));
      return el('li', '', label);
    })) : quiet(active.length ? t('Nenhuma peça corresponde ao filtro.') : t('Nenhum pote cadastrado.')));
    if (boxPanel) boxPanel.replaceChildren(boxesSection(location, matchingChildBoxes(location, filters.query), filters.query));
    const list = itemPanel.querySelector('.item-list');
    if (list) {
      list.scrollTop = previousList;
      list.addEventListener('scroll', () => { filters.listTop = list.scrollTop; });
    }
  }
  mapQuery.addEventListener('input', () => { filters.query = mapQuery.value; draw(); });
  const viewButtons = el('div', 'grid-view-buttons', mapButton, tableButton);
  viewButtons.setAttribute('role', 'group');
  viewButtons.setAttribute('aria-label', t`Visualização da ${type}`);
  const toolbar = el('div', 'page-toolbar grid-toolbar', mapQuery, el('div', 'grid-toolbar-actions', viewButtons, moving));
  const board = el('section', 'grid-center', mapPanel);
  const items = el('div', 'drawer-rail stack', detailPanel,
    el('section', 'card stack grid-items', el('div', 'row', el('h2', '', t`Itens da ${type}`), counter), itemPanel));
  content.append(pageTitle(location.name, t`${locationPath(location)} · Grade ${location.columns_count} × ${location.rows_count}`,
    el('div', 'actions', backToParent(location), stockImportButton(location)), location.kind, toolbar),
    el('div', 'stack', el('div', 'map-layout', drawerControls(location, active, filters, draw), board, items), boxPanel));
  draw();
}

const groups = () => store.locations.filter((location) => location.parent_id === null);

function backToParent(location) {
  const parent = findLocation(location.parent_id);
  const label = parent?.parent_id != null ? t`Voltar à ${locationKind(parent)}` : t('Voltar ao armário');
  const back = button([icon('back'), el('span', '', label)], () => selectLocation(location.parent_id), 'back-to-parent');
  back.setAttribute('aria-label', label);
  back.title = label;
  return back;
}

function locationTile(location) {
  const count = store.positions.filter((position) => position.location_id === location.id && !position.archived).length;
  const grid = hasGrid(location);
  const boxes = store.locations.filter((entry) => entry.parent_id === location.id && entry.kind === 'caixa').length;
  const summary = [grid ? `${location.columns_count} × ${location.rows_count} · ${count} ${count === 1 ? t('pote') : t('potes')}`
    : `${count} ${t(count === 1 ? 'item' : 'itens')}`, boxes ? `${boxes} ${t(boxes === 1 ? 'caixa' : 'caixas')}` : ''].filter(Boolean).join(' · ');
  const type = { gaveta: t('Gaveta'), prateleira: t('Prateleira'), caixa: t('Caixa') }[location.kind];
  const tile = el('button', 'location-tile location-tile-with-icon',
    el('span', 'location-tile-icon', icon(location.kind)),
    el('span', 'location-tile-copy', el('strong', '', location.name), el('span', 'quiet', summary)));
  tile.type = 'button';
  tile.setAttribute('aria-label', `${location.name} · ${type} · ${summary}`);
  tile.addEventListener('click', () => selectLocation(location.id));
  return el('div', 'location-card', tile, locationActions(location));
}

function locationActionButton(icons, label, action, style = '') {
  const control = button(icons.map(icon), action, `location-action-button ${style}`);
  control.title = label;
  control.setAttribute('aria-label', label);
  return control;
}

function addLocationButton(kind, label, action, style) {
  return locationActionButton(['add', kind], label, action, style);
}

function registerPartButton(location, style) {
  return locationActionButton(['add', 'part'], t('Cadastrar peça'), () => openPlacement(location), style);
}

function stockImportButton(location) {
  const label = location ? t`Importar CSV em ${location.name}` : t('Importar CSV');
  return locationActionButton(['import'], label, () => openStockImport(location), 'stock-import-button');
}

function openStockImport(location) {
  show(t('Importar CSV'), stockImportForm({
    kind: location?.kind,
    grid: hasGrid(location),
    address: location ? locationPath(location) : t('Importação de armário'),
    hasFixadores: store.categories.some(({ name }) => name === 'Fixadores'),
    submit: async (csv) => {
      const { createdLocations, createdItems } = await api('stock-imports', 'POST', { locationId: location?.id ?? null, csv });
      await loadState();
      close();
      if (location?.parent_id === null) closedGroups.delete(location.id);
      selectLocation(location?.id ?? null);
      const addressCount = createdLocations === 1 ? t('1 endereço') : t`${createdLocations} endereços`;
      const itemCount = createdItems === 1 ? t('1 peça') : t`${createdItems} peças`;
      notify(t`Importação concluída. ${addressCount} e ${itemCount}.`);
    },
    cancel: close,
  }));
}

function renderGroups() {
  const roots = groups();
  content.append(pageTitle(t('Armários'), t('Armários, gavetas e prateleiras da oficina.'),
    el('div', 'actions', addLocationButton('armario', t('Novo armário'), openGroup, 'primary'), stockImportButton()), 'armario'));
  if (!roots.length) {
    content.append(empty(t('Crie seu primeiro armário'), t('Depois, adicione locais ou cadastre peças direto nele.')));
    return;
  }
  const sections = roots.map((group) => {
    const children = store.locations.filter((location) => location.parent_id === group.id);
    const positions = store.positions.filter((position) => position.location_id === group.id && !position.archived);
    const caption = [['gaveta', 'gavetas'], ['prateleira', 'prateleiras'], ['caixa', 'caixas']].flatMap(([one, many]) => {
      const count = children.filter((location) => location.kind === one).length;
      return count ? [`${count} ${t(count === 1 ? one : many)}`] : [];
    }).join(' · ');
    const section = el('details', '', el('summary', 'group-title',
      el('div', '', el('h2', '', group.name), caption ? quiet(caption) : null)),
      el('div', 'stack group-body', children.length ? el('div', 'location-tiles', children.map(locationTile)) : null,
        positions.length ? el('section', 'stack', el('h3', '', t('Itens do armário')), storageItemList(positions)) : null,
        !children.length && !positions.length ? quiet(t('Este armário está vazio.')) : null, el('div', 'actions',
        addLocationButton('gaveta', t('Adicionar gaveta'), () => openStorageLocation('gaveta', group)),
        addLocationButton('prateleira', t('Adicionar prateleira'), () => openStorageLocation('prateleira', group)),
        addLocationButton('caixa', t('Adicionar caixa'), () => openStorageLocation('caixa', group)),
        registerPartButton(group), stockImportButton(group))));
    section.open = !closedGroups.has(group.id);
    section.addEventListener('toggle', () => {
      if (!section.isConnected) return;
      if (section.open) closedGroups.delete(group.id);
      else closedGroups.add(group.id);
    });
    return el('article', 'card group-card', section, locationActions(group));
  });
  content.append(el('div', 'stack', sections));
}

function boxesSection(location, boxes, phrase) {
  const createBox = hasGrid(location) ? null
    : el('footer', 'actions', addLocationButton('caixa', t('Nova caixa'), () => openStorageLocation('caixa', location)));
  return el('section', 'card stack', el('h2', '', t('Caixas')),
    boxes.length ? el('div', 'location-tiles', boxes.map(locationTile)) : phrase ? quiet(t('Nenhuma caixa corresponde à busca.')) : null,
    createBox);
}

function matchingChildBoxes(location, query) {
  const children = store.locations.filter((item) => item.parent_id === location.id && item.kind === 'caixa');
  if (!query.trim()) return children;
  const matches = inventoryMatcher(query.trim());
  const matchingBoxIds = new Set();
  const descendants = new Map(children.map(({ id }) => [id, id]));
  for (const [id, root] of descendants) {
    for (const box of store.locations.filter((item) => item.parent_id === id && item.kind === 'caixa')) {
      descendants.set(box.id, root);
    }
    if (matches(findLocation(id).name)) matchingBoxIds.add(root);
  }
  for (const position of store.positions) {
    const root = descendants.get(position.location_id);
    if (root && !position.archived && matches(partSearchText(findPart(position.part_id), position))) matchingBoxIds.add(root);
  }
  return children.filter(({ id }) => matchingBoxIds.has(id));
}

function storageItemList(positions) {
  return el('ul', 'item-list', positions.map((position) => el('li', '', positionRow(position))));
}

function renderMap() {
  const location = findLocation(store.selected);
  if (!location || location.parent_id === null) return renderGroups();
  if (hasGrid(location)) return renderDrawer(location);
  const itemsTitle = location.kind === 'caixa' ? t('Itens neste endereço') : t`Itens da ${location.name}`;
  const positions = store.positions.filter((item) => item.location_id === location.id);
  const sections = el('div', 'stack');
  const label = t`Buscar na ${locationKind(location)}`;
  const localSearch = input('query', { type: 'search', value: storageQueries.get(location.id) ?? '',
    placeholder: label, autocomplete: 'off', spellcheck: false });
  localSearch.setAttribute('aria-label', label);
  const lens = el('span', 'search-icon');
  lens.setAttribute('aria-hidden', 'true');
  const toolbar = el('div', 'page-toolbar searchbox', lens, localSearch);
  toolbar.setAttribute('role', 'search');
  localSearch.addEventListener('input', () => {
    storageQueries.set(location.id, localSearch.value);
    drawStorage();
  });
  content.append(pageTitle(location.name, locationPath(location), el('div', 'actions', backToParent(location),
    registerPartButton(location, 'primary'), stockImportButton(location)), location.kind, toolbar), sections);
  drawStorage();

  function drawStorage() {
    const phrase = localSearch.value.trim();
    const matches = inventoryMatcher(phrase);
    const matchesPart = (position) => matches(partSearchText(findPart(position.part_id), position));
    const matchingPositions = phrase ? positions.filter(matchesPart) : positions;
    const listing = matchingPositions.length ? storageItemList(matchingPositions)
      : quiet(phrase ? t('Nenhuma peça deste endereço corresponde à busca.') : t('Cadastre uma peça neste endereço.'));
    sections.replaceChildren(boxesSection(location, matchingChildBoxes(location, phrase), phrase),
      el('section', 'card stack', el('h2', 'location-items-title', itemsTitle), listing));
  }
}

function inventoryMatcher(phrase) {
  const query = normalized(phrase);
  const words = phrase.split(/\s+/).map(normalized).filter(Boolean);
  return (text) => {
    const key = normalized(text);
    return key.includes(query) || words.every((word) => key.includes(word));
  };
}

const partSearchText = (part, position) => `${part.name} ${part.model} ${part.measure} ${part.category} ${position.address}`;

function renderSearch() {
  const phrase = search.value.trim();
  const matches = inventoryMatcher(phrase);
  const grouped = new Map();
  for (const position of store.positions) {
    if (!grouped.has(position.part_id)) grouped.set(position.part_id, []);
    grouped.get(position.part_id).push(position);
  }
  const parts = [...grouped].flatMap(([partId, positions]) => {
    const part = findPart(partId);
    const active = positions.filter((position) => !position.archived);
    const relevant = active.length ? active : [positions.at(-1)];
    return relevant.some((position) => matches(partSearchText(part, position)))
      ? [{ part, positions: relevant, name: part.name, category: part.category,
      address: relevant.length === 1 ? relevant[0].address : t('Pendente de regularização'),
      quantity: relevant.reduce((sum, position) => sum + position.quantity, 0) }] : [];
  });
  const compareText = (a, b) => a.localeCompare(b, language, { numeric: true, sensitivity: 'base' });
  parts.sort((a, b) => {
    const order = partsSort.key === 'quantity'
      ? compareText(b.part.unit, a.part.unit) || a.quantity - b.quantity
      : compareText(a[partsSort.key], b[partsSort.key]);
    return (partsSort.direction === 'ascending' ? order : -order) || compareText(a.name, b.name);
  });
  content.append(pageTitle(t('Peças'), t('Endereço e saldo de cada peça.')), parts.length ? partsTable(parts)
      : empty(t('Nenhuma peça encontrada'), phrase ? t('Experimente outro nome ou endereço.') : t('Cadastre peças pelo mapa ou pela prateleira.')));
}

function partsTable(parts) {
  const columns = [[t('Peça'), 'name'], [t('Categoria'), 'category'], [t('Saldo'), 'quantity'], [t('Tamanho')], [t('Endereço'), 'address'], [t('Ações')]];
  const occupiedCells = new Map();
  for (const position of store.positions) {
    if (position.archived || position.x === null) continue;
    occupiedCells.set(position.location_id, (occupiedCells.get(position.location_id) ?? 0) + position.width * position.depth);
  }
  const head = columns.map(([label, key]) => {
    const cell = el('th', '', label);
    cell.scope = 'col';
    if (!key) return cell;
    const current = partsSort.key === key;
    if (current) cell.setAttribute('aria-sort', partsSort.direction);
    const arrow = el('span', 'sort-arrow', current ? (partsSort.direction === 'ascending' ? '↑' : '↓') : '↕');
    arrow.setAttribute('aria-hidden', 'true');
    const control = button(label, () => {
      partsSort = { key, direction: current && partsSort.direction === 'ascending' ? 'descending' : 'ascending' };
      const left = content.querySelector('.parts-scroll').scrollLeft;
      renderSearchInPlace();
      content.querySelector('.parts-scroll').scrollLeft = left;
      content.querySelector(`[data-sort="${key}"]`).focus({ preventScroll: true });
    }, 'table-sort');
    control.dataset.sort = key;
    control.append(arrow);
    cell.replaceChildren(control);
    return cell;
  });
  const rows = parts.map(({ part, positions, name, category, quantity, address }) => {
    const [position] = positions;
    const split = positions.length > 1;
    const open = () => split ? openConsolidation(part, positions) : openPosition(position.id);
    const title = el('button', 'item-name', name);
    title.type = 'button';
    title.addEventListener('click', open);
    const nameCell = el('th', 'part-name-cell', el('div', 'part-name-with-photo', title, photoPreview(part)));
    nameCell.scope = 'row';
    const location = findLocation(position.location_id);
    const gridOccupancy = !split && hasGrid(location) ? Math.round((occupiedCells.get(location.id) ?? 0) /
      (location.columns_count * location.rows_count) * 100) : null;
    const size = split || position.x === null ? '—' : `${position.width} × ${position.depth}`;
    const actions = split ? button(t('Regularizar'), open) : el('div', 'part-actions', stockActions(position, true), itemActions(position));
    return el('tr', '', nameCell, el('td', 'part-category-cell', categoryElement('category-tag', category)),
      el('td', 'part-quantity', amount(quantity, part.unit)), el('td', 'part-size', size),
      el('td', 'part-address', `${address}${position.archived ? t(' · Arquivado') : ''}`,
        gridOccupancy === null ? null : el('small', 'quiet grid-occupancy-note', t`${gridOccupancy}% da grade ocupada`)), el('td', '', actions));
  });
  const scroller = el('div', 'table-scroll parts-scroll', el('table', 'parts-table', el('thead', '', el('tr', '', head)), el('tbody', '', rows)));
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', t('Tabela de peças'));
  return scroller;
}

function openConsolidation(part, positions) {
  const destination = select('destinationId', [['', t('Selecione o endereço que vai ficar')], ...positions.map((position) =>
    [position.id, `${position.address} · ${amount(position.quantity, part.unit)}`])]);
  destination.required = true;
  destination.autofocus = true;
  const expected = positions.map((position) => [position.id, position.quantity, position.address]);
  show(t`Regularizar ${part.name}`, formPanel([
    quiet(t('Reúna fisicamente as peças no endereço escolhido. Ao confirmar, o saldo fica nesse endereço e as movimentações anteriores permanecem no Histórico.')),
    field(t('Endereço que vai ficar'), destination),
  ], t('Confirmar endereço'), async ({ destinationId }) => {
    await api(`parts/${part.id}/consolidate`, 'POST', { destinationId, expected });
    close();
    await refresh();
    notify(t('A peça agora tem um único endereço.'));
  }, close));
}

function renderCategories() {
  const entries = [...store.categories].sort((a, b) => a.name.localeCompare(b.name, language));
  content.append(pageTitle(t('Categorias'), null, button(t('Nova categoria'), () => openCategory(), 'primary')),
    entries.length ? el('ul', 'card category-list', entries.map((category) => el('li', 'category-row',
      el('div', 'category-label', applyCategoryColor(el('span', 'category-swatch'), category.color), el('strong', '', category.name)),
      iconActions(category.name, () => openCategory(category), () => confirmCategoryDeletion(category), t('Editar categoria')))))
      : empty(t('Nenhuma categoria cadastrada'), t('Crie uma categoria para classificar suas peças.')));
}

function confirmCategoryDeletion(category) {
  const { id, name, color } = category;
  show(t('Excluir categoria?'), formPanel([el('strong', '', name)], t('Excluir'), async () => {
    await api(`categories/${id}`, 'DELETE', { name, color });
    close();
    await refresh();
    notify(t('Categoria excluída.'));
  }, close, { destructive: true }));
}

function openCategory(category) {
  const name = input('name', { value: category?.name ?? '', maxLength: 65, required: true, autofocus: true });
  const picker = input('', { type: 'color', value: category?.color ?? randomCategoryColor(store.categories) });
  const code = input('color', { value: picker.value.toUpperCase(), required: true, maxLength: 7,
    pattern: '#?[0-9A-Fa-f]{6}', title: t('Digite seis dígitos hexadecimais, como #9250C8.'), autocomplete: 'off', spellcheck: false });
  const withHash = (value) => value.startsWith('#') ? value : `#${value}`;
  picker.addEventListener('input', () => { code.value = picker.value.toUpperCase(); });
  code.addEventListener('input', () => {
    if (code.validity.valid) picker.value = withHash(code.value);
  });
  show(category ? t('Editar categoria') : t('Nova categoria'), formPanel([
    field(t('Nome da categoria'), name), el('div', 'category-color-field', field(t('Cor'), picker), field(t('Código hexadecimal'), code)),
  ], t('Salvar'), async (data) => {
    await api(category ? `categories/${category.id}` : 'categories', category ? 'PATCH' : 'POST',
      { name: data.name, color: withHash(data.color) });
    close();
    await refresh();
    notify(category ? t('Categoria atualizada.') : t('Categoria criada.'));
  }, close));
}

function table(labels, rows) {
  return el('div', 'table-scroll', el('table', '', el('thead', '', el('tr', '', labels.map((label) => el('th', '', label)))),
    el('tbody', '', rows.map((row) => el('tr', '', row.map((cell) => el('td', '', cell)))))));
}

function renderHistory() {
  const historyTypes = { adjust: t('Edição de saldo'), remove: t('Retirada') };
  const selected = store.historyId ? findPosition(store.historyId) : null;
  const action = selected ? button(t('Ver todo o histórico'), () => openHistory(null)) : button(t('Exportar'), openExport);
  content.append(pageTitle(t('Histórico'), selected ? findPart(selected.part_id).name : null, action));
  if (store.history === null) return content.append(el('section', 'card', quiet(t('Carregando histórico…'))));
  const movements = store.history.filter((movement) => Object.hasOwn(historyTypes, movement.kind));
  if (!movements.length) return content.append(empty(t('Histórico vazio'), t('Edições de saldo e retiradas aparecem aqui.')));
  const filter = select('kind', [['', t('Todas')], ...Object.entries(historyTypes)], store.historyKind);
  filter.addEventListener('change', () => {
    store.historyKind = filter.value;
    renderContent();
    content.querySelector('select[name="kind"]')?.focus({ preventScroll: true });
  });
  content.append(el('section', 'card history-filter', field(t('Movimentação'), filter)));
  const rows = movements.filter((movement) => !store.historyKind || movement.kind === store.historyKind).map((movement) => {
    const position = findPosition(movement.position_id);
    const undo = movement.kind === 'remove' && !movement.undone && position && !position.archived;
    return [dateTime(movement.created_at), movement.part_name, el('span', 'table-position', movement.address),
      `${historyTypes[movement.kind]}${movement.undone ? t(' · desfeita') : ''}`, amount(movement.amount, movement.unit),
      undo ? button(t('Desfazer'), async () => {
        try { await undoRemoval(position.id, movement.id); } catch (error) { notify(error.message, { kind: 'error' }); }
      }) : ''];
  });
  content.append(rows.length ? el('section', 'card', table([t('Data'), t('Peça'), t('Endereço'), t('Movimentação'), t('Quantidade'), t('Ação')], rows))
    : empty(t('Sem movimentações neste filtro'), t('Selecione outro tipo de movimentação.')));
}

function openExport() {
  const links = [
    [t('Estoque em CSV'), '/api/export?format=csv&dataset=stock'],
    [t('Histórico em CSV'), '/api/export?format=csv&dataset=history'],
    [t('Estoque e histórico em JSON'), '/api/export?format=json'],
  ].map(([label, href]) => Object.assign(el('a', 'button', label), { href, download: '' }));
  show(t('Exportar'), el('div', 'stack', links));
}

function renderReport() {
  const filters = store.report?.filters ?? {};
  const first = input('start', { type: 'date', value: filters.start ?? '' });
  const last = input('end', { type: 'date', value: filters.end ?? '' });
  const piece = select('partId', [['', t('Todas as peças')], ...store.parts.map((part) => [part.id, `${part.name} · ${shortUnit(part.unit)}`])], filters.partId ?? '');
  const form = formPanel([field(t('Data inicial'), first), field(t('Data final'), last), field(t('Peça'), piece)], t('Filtrar'), async (data) => {
    const records = await api(`consumption?${new URLSearchParams(data)}`);
    store.report = { filters: data, records };
    renderContent();
  });
  form.className = 'report-filter';
  content.append(pageTitle(t('Consumo'), t('Quantidade retirada para uso por peça e período.')), el('section', 'card', form));
  const rows = store.report?.records;
  if (!rows) return;
  const total = (unit) => rows.filter((row) => row.unit === unit).reduce((sum, row) => sum + row.amount, 0);
  content.append(el('div', 'report-rows', el('div', 'stat-totals',
    el('div', 'card stack', quiet(t('Retirado em unidades')), el('strong', 'sum', amount(total('un'), 'un'))),
    el('div', 'card stack', quiet(t('Retirado em centímetros')), el('strong', 'sum', amount(total('cm'), 'cm')))), rows.length
    ? el('section', 'card', table([t('Peça'), t('Quantidade retirada')], rows.map((row) => [row.name, amount(row.amount, row.unit)])))
    : empty(t('Nenhuma retirada no período'), t('Ajuste as datas ou a peça para consultar outro período.'))));
}

function renderBom() {
  const summary = store.boms.find((entry) => entry.id === store.bomId);
  if (!summary) {
    content.append(pageTitle('BOM', t('Listas de materiais dos seus projetos.'), button(t('Nova BOM'), () => openBomEditor(), 'primary')));
    if (!store.boms.length) {
      content.append(empty(t('Nenhuma BOM cadastrada'), t('Adicione as peças de um projeto ou importe a lista de um CSV.')));
      return;
    }
    content.append(el('div', 'bom-list', store.boms.map((entry) => {
      const tile = el('button', 'location-tile', el('strong', '', entry.name),
        quiet(`${entry.itemCount} ${entry.itemCount === 1 ? t('linha') : t('linhas')}`));
      tile.type = 'button';
      tile.addEventListener('click', () => openBom(entry.id));
      return el('div', 'location-card', tile,
        iconActions(entry.name, () => openBomEditor(entry), () => confirmBomDeletion(entry), t('Editar BOM')));
    })));
    return;
  }

  const back = button(t('Voltar às BOMs'), () => openBom(null));
  const bom = store.bom?.id === summary.id && store.bom.revision === summary.revision ? store.bom : null;
  content.append(pageTitle(summary.name, null, el('div', 'actions', back,
    bom ? button(t('Editar BOM'), () => openBomEditor(bom)) : null)));
  if (!bom) return content.append(el('section', 'card', quiet(t('Carregando a BOM…'))));
  const lines = checkBom(bom.items, store.parts, store.positions);
  const ready = lines.filter((line) => line.status === 'ready').length;
  const count = (value, unit) => unit ? amount(value, unit) : formatNumber(value);
  const bomStatusLabels = {
    ready: t('Disponível'), shortage: t('Estoque insuficiente'), missing: t('Não encontrada'),
    unit: t('Unidade diferente'), ambiguous: t('Informe a unidade'),
  };
  const rows = lines.map((line) => {
    const tag = el('span', 'bom-status', bomStatusLabels[line.status]);
    tag.dataset.status = line.status;
    const unclear = line.status === 'unit' || line.status === 'ambiguous';
    const address = line.position ? button(line.position.address,
      () => selectLocation(line.position.location_id, line.position.id), 'bom-address') : '—';
    if (line.position) address.title = t('Localizar peça');
    return [el('strong', '', line.name), count(line.quantity, line.unit),
      line.partId === null ? '—' : count(line.available, line.unit),
      unclear ? '—' : count(line.shortfall, line.unit), tag, address];
  });
  content.append(el('section', 'card stack bom-overview',
    el('h2', '', t`${ready} de ${lines.length} ${t(lines.length === 1 ? 'peça disponível' : 'peças disponíveis')}`),
    table([t('Peça'), t('Necessário'), t('Em estoque'), t('Falta'), t('Situação'), t('Endereço')], rows)));
}

function openBom(id) {
  store.bomId = id;
  store.bom = null;
  return activate('bom');
}

async function openBomEditor(bom) {
  if (bom && !bom.items) {
    try {
      bom = await api(`boms/${bom.id}`);
      if (store.view !== 'bom' || store.bomId !== null || dialog.open) return;
    } catch (error) { notify(error.message, { kind: 'error' }); return; }
  }
  show(bom ? t('Editar BOM') : t('Nova BOM'), bomEditor(bom, store.parts, async (data) => {
    const saved = await api(bom ? `boms/${bom.id}` : 'boms', bom ? 'PATCH' : 'POST', data);
    await loadState();
    store.bomId = saved.id;
    store.bom = saved;
    close();
    await activate('bom');
    notify(t('BOM salva.'));
  }, close));
}

function confirmBomDeletion(bom) {
  show(t('Excluir BOM?'), formPanel([
    el('strong', '', bom.name), quiet(t('A lista de materiais deste projeto será excluída.')),
  ], t('Excluir'), async () => {
    await api(`boms/${bom.id}`, 'DELETE', { expectedRevision: bom.revision });
    await loadState();
    close();
    await openBom(null);
    notify(t('BOM excluída.'));
  }, close, { destructive: true }));
}

function renderContent() {
  content.replaceChildren();
  const location = findLocation(store.selected);
  const inCabinets = store.view === 'mapa' && (!location || location.parent_id === null);
  inventorySearch.hidden = store.view !== 'busca' && !inCabinets;
  workspace.classList.toggle('wide-layout', store.view === 'mapa' && hasGrid(location));
  const views = { mapa: renderMap, busca: renderSearch, bom: renderBom, categorias: renderCategories, historico: renderHistory, consumo: renderReport };
  views[store.view]();
  for (const control of document.querySelectorAll('.navigation [data-view]')) {
    if (control.dataset.view === store.view) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
}

async function activate(view) {
  store.view = view;
  renderContent();
  try {
    if (view === 'bom') {
      const summary = store.boms.find((entry) => entry.id === store.bomId);
      if (summary && (store.bom?.id !== summary.id || store.bom.revision !== summary.revision)) {
        const bom = await api(`boms/${summary.id}`);
        if (store.view === view && store.bomId === summary.id) {
          store.bom = bom;
          renderContent();
        }
      }
    }
    if (view === 'historico') {
      const id = store.historyId;
      const records = await api(id ? `history?positionId=${id}` : 'history');
      if (store.view === view && store.historyId === id) { store.history = records; renderContent(); }
    }
    if (view === 'consumo' && store.report === null) {
      const records = await api('consumption');
      if (store.view === view && store.report === null) { store.report = { filters: {}, records }; renderContent(); }
    }
  } catch (error) { notify(error.message, { kind: 'error' }); }
}

function openHistory(id) {
  store.historyKind = '';
  close();
  store.historyId = id;
  store.history = null;
  activate('historico');
}

async function refresh() {
  await loadState();
  store.report = null;
  await activate(store.view);
}

async function syncVisible() {
  if (syncing || !canSync()) return;
  syncing = true;
  try {
    if (!(await loadState(true))) return;
    const report = store.view === 'consumo' ? store.report : null;
    if (report) {
      const records = await api(`consumption?${new URLSearchParams(report.filters)}`);
      if (store.report === report) store.report = { filters: report.filters, records };
    }
    if (canSync()) await activate(store.view);
  } catch (error) {
    if (error.status === 401) returnToLogin();
  } finally { syncing = false; }
}

async function undoRemoval(positionId, movementId) {
  await api('movements', 'POST', { kind: 'undo', positionId, movementId });
  await refresh();
  notify(t('Retirada desfeita.'));
}

async function createLocation(data, message) {
  const result = await api('locations', 'POST', data);
  await loadState();
  close();
  selectLocation(result.id);
  notify(message);
}

function openGroup() {
  const name = input('name', { required: true, maxLength: 80, autofocus: true,
    value: suggestLocationName(store.locations, 'armario') });
  show(t('Novo armário'), formPanel([field(t('Nome do armário'), name)], t('Criar armário'),
    ({ name }) => createLocation({ kind: 'armario', name }, t('Armário criado.')), close));
}

function openStorageLocation(kind, parent) {
  const isDrawer = kind === 'gaveta';
  const type = t(kind);
  const name = input('name', { required: true, maxLength: 80, autofocus: true,
    value: suggestLocationName(store.locations, kind, parent.id) });
  const root = isDrawer ? select('parentId', groups().map((location) => [location.id, location.name]), parent.id) : null;
  if (root) {
    let nameEdited = false;
    name.addEventListener('input', () => { nameEdited = true; });
    root.addEventListener('change', () => {
      if (!nameEdited) name.value = suggestLocationName(store.locations, kind, root.value);
    });
  }
  const columns = input('columns', { type: 'number', min: 1, max: 40, value: 6, required: true });
  const rows = input('rows', { type: 'number', min: 1, max: 40, value: 4, required: true });
  const size = el('div', 'form-grid', field(t('Colunas'), columns), field(t('Linhas'), rows));
  const mode = select('grid', [['yes', t('Com grade de potes')], ['no', t('Sem grade')]], isDrawer ? 'yes' : 'no');
  function updateSize() {
    size.hidden = mode.value === 'no';
    columns.disabled = rows.disabled = size.hidden;
  }
  mode.addEventListener('change', updateSize);
  updateSize();
  show(t`Nova ${type}`, formPanel([root ? field(t('Armário'), root) : quiet(locationPath(parent)),
    field(t`Nome da ${type}`, name), field(t('Organização'), mode), size], t`Criar ${type}`,
  (data) => createLocation({ ...data, kind, grid: data.grid === 'yes', parentId: root ? data.parentId : parent.id }, t('Local cadastrado.')), close));
}


function previewGrid(location, rect, exceptId) {
  const limit = rect.x + rect.width > location.columns_count || rect.y + rect.depth > location.rows_count;
  const active = store.positions.filter((pos) => pos.location_id === location.id && pos.id !== exceptId && !pos.archived);
  const grid = el('div', 'mini-grid');
  grid.setAttribute('aria-hidden', 'true');
  grid.style.setProperty('--columns', location.columns_count);
  let collision = false;
  for (let y = location.rows_count - 1; y >= 0; y--) {
    for (let x = 0; x < location.columns_count; x++) {
      const taken = occupied(active, x, y);
      const candidate = occupied([rect], x, y);
      if (taken && candidate) collision = true;
      grid.append(el('i', candidate ? (taken ? 'conflict' : 'candidate') : taken ? 'taken' : ''));
    }
  }
  const label = `${columnName(rect.x)}${rect.y + 1} · ${rect.width} × ${rect.depth}`;
  const detail = limit ? t('Pote fora do limite da grade.') : collision ? t('O pote sobrepõe uma célula ocupada.') : t('Área disponível.');
  return [grid, quiet(t('Frente · linha 1')), el('p', limit || collision ? 'error' : 'quiet', `${label} · ${detail}`)];
}

function placementNameField(part) {
  const name = input('name', { value: part?.name ?? '', maxLength: 120, required: true, autofocus: true, autocomplete: 'off' });
  const nameField = field(t('Nome da peça'), name);
  if (part) return nameField;

  const byPart = new Map();
  for (const position of store.positions) {
    if (position.archived) continue;
    if (!byPart.has(position.part_id)) byPart.set(position.part_id, []);
    byPart.get(position.part_id).push(position);
  }
  const catalog = store.parts.map((entry) => ({ ...entry, key: normalized(entry.name), positions: byPart.get(entry.id) ?? [] }));
  const list = el('ul');
  list.setAttribute('aria-label', t('Peças já cadastradas'));
  const matches = el('div', 'placement-name-matches', quiet(t('Peças já cadastradas')), list);
  matches.hidden = true;
  function drawMatches() {
    const value = name.value.trim();
    const query = normalized(value);
    const matchName = inventoryMatcher(value);
    const rank = (key) => key === query ? 0 : key.startsWith(query) ? 1 : 2;
    const found = query ? catalog.filter((entry) => matchName(entry.name))
      .sort((a, b) => rank(a.key) - rank(b.key)).slice(0, 8) : [];
    list.replaceChildren(...found.map((entry) => {
      const details = entry.positions.length ? entry.positions.map(({ quantity, address }) => `${amount(quantity, entry.unit)} · ${address}`)
        : [t`${shortUnit(entry.unit)} · Sem endereço ativo`];
      return el('li', '', el('strong', '', entry.name), details.map(quiet));
    }));
    matches.hidden = !found.length;
    matches.scrollTop = 0;
  }
  name.addEventListener('focus', drawMatches);
  name.addEventListener('input', drawMatches);
  name.addEventListener('blur', () => { matches.hidden = true; });
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || matches.hidden || event.isComposing) return;
    event.preventDefault();
    matches.hidden = true;
  });
  matches.addEventListener('mousedown', (event) => { if (event.target.closest('li, p')) event.preventDefault(); });
  return el('div', 'placement-name-field', nameField, matches);
}

function openPlacement(location, anchor, position = null) {
  const part = position ? findPart(position.part_id) : null;
  const photo = photoField(part);
  let draftUnit = part?.unit ?? 'un';
  const radios = [['un', t('Unidades inteiras')], ['cm', t('Centímetros')]].map(([value, label]) => ({
    control: input('unit', { type: 'radio', value }), label,
  }));
  const unitField = el('fieldset', 'field unit-field', el('legend', '', t('Unidade')),
    el('div', 'form-grid', radios.map(({ control, label }) => el('label', 'unit-option', control, el('span', '', label)))));
  const qty = input('quantity', { value: position ? String(position.quantity) : '', required: true, inputMode: 'numeric' });
  const qtyField = field(t('Quantidade contada'), qty);
  const qtyLabel = qtyField.firstElementChild;
  const reference = weightReferenceFields(part);
  const lotWeight = lotWeightField(qty, reference.read, { allowZero: true });
  const weighing = weighingDetails(t('Contagem por peso (opcional)'), [reference.element, lotWeight.element]);
  reference.onChange(lotWeight.recalculate);
  function updateUnit() {
    qtyLabel.textContent = t`Quantidade contada em ${draftUnit === 'cm' ? t('centímetros') : t('unidades')}`;
    weighing.hidden = draftUnit !== 'un';
    if (weighing.hidden) lotWeight.reset();
    else lotWeight.recalculate();
  }
  unitField.disabled = Boolean(part);
  for (const { control } of radios) control.checked = control.value === draftUnit;
  unitField.addEventListener('change', (event) => {
    draftUnit = event.target.value;
    updateUnit();
  });
  updateUnit();
  const width = input('width', { type: 'number', min: 1, max: 40, value: position?.width ?? 1, required: true });
  const depth = input('depth', { type: 'number', min: 1, max: 40, value: position?.depth ?? 1, required: true });
  const size = el('div', 'form-grid', field(t('Largura em células'), width), field(t('Profundidade em células'), depth));
  const preview = el('div', 'preview-wrap');
  function paint() {
    if (width.validity.valid && depth.validity.valid) {
      preview.replaceChildren(...previewGrid(location, { ...anchor, width: Number(width.value), depth: Number(depth.value) }, position?.id));
    }
  }
  if (anchor) {
    width.addEventListener('input', paint);
    depth.addEventListener('input', paint);
    paint();
  }
  show(position ? t('Editar item') : anchor ? t('Cadastrar pote') : t('Cadastrar peça'), formPanel(
    [quiet(position?.address ?? locationPath(location)),
      placementNameField(part), categoryField(store.categories, part?.category), unitField, qtyField, weighing,
      position ? null : field(t('Valor pago pelo lote (R$, opcional)'), paymentInput()),
      anchor ? size : null, anchor ? preview : null, photo.element,
      position && store.positions.some((item) => item.id !== position.id && item.part_id === part.id && !item.archived)
        ? quiet(t('A ficha vale para todos os endereços da peça. O saldo é deste endereço.')) : null],
    t('Salvar'), async (data) => {
      const item = { name: data.name, category: data.category, createCategory: true, unit: data.unit, photo: photo.value,
        weightReference: draftUnit === 'un' ? reference.value : undefined };
      const dimensions = anchor ? { x: anchor.x, y: anchor.y, width: data.width, depth: data.depth } : {};
      if (position) {
        await api(`positions/${position.id}`, 'PATCH', { action: 'edit', part: item, quantity: data.quantity,
          expectedQuantity: position.quantity, ...dimensions });
        if (store.view === 'busca' && normalized(search.value) === normalized(part.name)) search.value = data.name;
        close();
        await refresh();
        notify(t('Item atualizado.'));
        return;
      }
      const result = await api('positions', 'POST', { locationId: location.id, quantity: data.quantity, paid: data.paid,
        part: item, ...dimensions });
      await loadState();
      close();
      selectLocation(location.id, result.id);
      notify(t('Peça cadastrada no endereço.'));
    }, close));
}

const paymentInput = () => input('paid', { inputMode: 'decimal', placeholder: t('0,00'), maxLength: 12 });

async function openPriceHistory(position, inline) {
  const part = findPart(position.part_id);
  const heading = t`Histórico de valores · ${part.name}`;
  const history = el('div', 'price-history', quiet(t('Carregando…')));
  show(heading, el('div', 'stack', history, inline ? null : button(t('Voltar ao item'), () => openPosition(position.id))));
  try {
    const records = await api(`parts/${part.id}/prices`);
    if (!history.isConnected) return;
    const labels = [t('Data'), t('Entrada'), t('Quantidade'), t('Valor pago'), t('Endereço')];
    const rows = records.map((record) => [
      dateTime(record.created_at), record.kind === 'initial' ? t('Cadastro') : t('Adição'),
      record.amount ? amount(record.amount, part.unit) : '—', formatReais(record.paid_cents), record.address,
    ]);
    const head = el('thead', '', el('tr', '', labels.map((label) => Object.assign(el('th', '', label), { scope: 'col' }))));
    const body = el('tbody', '', rows.map((row) => el('tr', '', row.map((value, index) => {
      const label = el('span', 'price-history-label', labels[index]);
      label.setAttribute('aria-hidden', 'true');
      return el('td', '', label, value);
    }))));
    history.replaceChildren(el('table', 'price-history-table', head, body));
  } catch (error) {
    if (history.isConnected) history.replaceChildren(el('p', 'error', error.message));
  }
}

function positionDetails(position, inline = false) {
  const id = position.id;
  const part = findPart(position.part_id);
  const remove = button(t('Retirar'), () => openMovement(id, 'remove'), 'primary');
  remove.disabled = position.quantity === 0;
  const actions = position.archived ? [] : [
    remove, button(t('Adicionar'), () => openMovement(id, 'add')),
    store.positions.some((other) => other.id !== id && other.part_id === part.id && !other.archived)
      ? button(t('Transferir'), () => openMovement(id, 'transfer')) : null,
    position.x !== null ? button(t('Mover pote'), () => openMove(position)) : null,
    position.x !== null && position.quantity === 0 ? button(t('Arquivar pote'), () => openArchive(position), 'danger') : null,
  ];
  const payment = part.last_paid_cents == null ? null : el('div', 'last-paid', quiet(t('Último valor pago')),
    el('strong', '', formatReais(part.last_paid_cents)),
    part.last_paid_quantity ? quiet(t`por ${amount(part.last_paid_quantity, part.unit)}`) : null,
    button(t('Histórico de valores'), () => openPriceHistory(position, inline), 'light'));
  const detail = el('section', inline ? 'card stack selected-part' : 'stack',
    el('div', 'part-heading', el('div', '', inline ? el('h3', '', part.name) : null, quiet(position.address),
      part.model || part.measure ? quiet([part.category, part.model, part.measure].filter(Boolean).join(' · ')) : null),
      el('strong', 'sum', amount(position.quantity, part.unit)),
      position.archived ? el('span', 'badge', t('Arquivado')) : null, itemActions(position)),
    payment, itemPhoto(part),
    el('div', 'actions', actions, button(t('Ver histórico'), () => openHistory(id))));
  if (inline) detail.setAttribute('aria-label', t('Pote selecionado'));
  return detail;
}

function openPosition(id) {
  const position = findPosition(id);
  if (!position) return;
  show(findPart(position.part_id).name, positionDetails(position));
}

function openRename(part) {
  show(t('Editar peça'), renameForm({ part, categories: store.categories, cancel: close, save: async (data) => {
    await api(`parts/${part.id}`, 'PATCH', data);
    close();
    await refresh();
    notify(t('Ficha da peça atualizada.'));
  } }));
}

function openMovement(id, kind) {
  const position = findPosition(id);
  const part = findPart(position.part_id);
  const titles = { remove: t('Retirar'), add: t('Adicionar'), transfer: t('Transferir') };
  const destination = kind === 'transfer' ? select('destinationId', [['', t('Selecione o destino')],
    ...store.positions.filter((other) => other.id !== id && other.part_id === part.id && !other.archived)
      .map((other) => [other.id, other.address])]) : null;
  if (destination) destination.required = true;
  const quantity = input('amount', { required: true, autofocus: true, inputMode: 'numeric' });
  const paid = kind === 'add' ? paymentInput() : null;
  const reference = kind === 'add' ? savedWeightReference(part) : null;
  const weighing = reference ? weighingDetails(t('Calcular pelo peso'), [
    quiet(t`Referência: ${amount(reference.quantity, 'un')} pesam ${grams(reference.weight)} g.`),
    lotWeightField(quantity, () => reference).element,
  ]) : null;
  let pending = false;
  async function submit(value, destinationId) {
    if (pending) return;
    pending = true;
    try {
      const result = await api('movements', 'POST', { kind, positionId: id, amount: value, destinationId, paid: paid?.value });
      close();
      await refresh();
      const summary = result.id === null ? t('A contagem já corresponde ao saldo.')
        : kind === 'remove' ? t`Retirada de ${amount(result.amount, part.unit)}. Saldo de ${amount(result.quantity, part.unit)}.`
          : t`Movimentação registrada. Saldo de ${amount(result.quantity, part.unit)}.`;
      notify(summary, { action: kind === 'remove' ? { label: t('Desfazer'), perform: async () => {
        try { await undoRemoval(id, result.id); } catch (error) { notify(error.message, { kind: 'error' }); }
      } } : null });
    } finally { pending = false; }
  }
  const presetError = el('p', 'error');
  presetError.setAttribute('role', 'alert');
  const showPresets = part.unit === 'un' && ['remove', 'add'].includes(kind);
  const defaults = [1, 2, 5];
  const amounts = kind === 'remove'
    ? [...new Set([...(store.recentRemovalAmounts ?? []), ...defaults])].slice(0, 4)
    : defaults;
  const presets = showPresets ? el('div', 'actions', amounts.map((value) => {
    const choice = button(String(value), async () => {
      presetError.textContent = '';
      try { await submit(value); } catch (error) { presetError.textContent = error.message; }
    }, 'preset light');
    if (kind === 'remove') choice.disabled = value > position.quantity;
    return choice;
  })) : null;
  const label = showPresets ? t('Outra quantidade') : part.unit === 'cm' ? t('Quantidade em centímetros') : t('Quantidade');
  show(titles[kind], formPanel([el('h3', '', part.name), quiet(t`${position.address} · Saldo de ${amount(position.quantity, part.unit)}`),
    paid ? field(t('Valor pago pelo lote (R$, opcional)'), paid) : null,
    presets, presetError, destination ? field(t('Destino'), destination) : null, field(label, quantity), weighing], titles[kind],
  (data) => submit(data.amount, data.destinationId), close));
}

function openMove(position) {
  const drawer = select('locationId', store.locations.filter(hasGrid)
    .map((item) => [item.id, locationPath(item)]), position.location_id);
  const x = select('x', []);
  const y = select('y', []);
  const preview = el('div', 'preview-wrap');
  function paint() {
    const location = findLocation(Number(drawer.value));
    preview.replaceChildren(...previewGrid(location, { x: Number(x.value), y: Number(y.value),
      width: position.width, depth: position.depth }, position.id));
  }
  function setAxes(oldX = 0, oldY = 0) {
    const location = findLocation(Number(drawer.value));
    x.replaceChildren(...select('x', Array.from({ length: location.columns_count }, (_, n) => [n, columnName(n)])).children);
    y.replaceChildren(...select('y', Array.from({ length: location.rows_count }, (_, n) => [n, String(n + 1)])).children);
    x.value = oldX;
    y.value = oldY;
    paint();
  }
  drawer.addEventListener('change', () => setAxes());
  x.addEventListener('change', paint);
  y.addEventListener('change', paint);
  setAxes(position.x, position.y);
  show(t('Mover pote'), formPanel([quiet(findPart(position.part_id).name), field(t('Endereço com grade'), drawer),
    el('div', 'form-grid', field(t('Coluna'), x), field(t('Linha'), y)), preview], t('Mover'), async (data) => {
    await api(`positions/${position.id}`, 'PATCH', { ...data, action: 'move' });
    await loadState();
    close();
    selectLocation(Number(data.locationId), position.id);
    notify(t('Pote movido.'));
  }, close));
}

function openArchive(position) {
  show(t('Arquivar pote'), formPanel([quiet(t('O espaço fica livre. O pote continua na busca como arquivado, com seu histórico.'))],
    t('Arquivar'), async () => {
      await api(`positions/${position.id}`, 'PATCH', { action: 'archive' });
      close();
      await refresh();
      notify(t('Pote arquivado.'));
    }, close));
}

for (const control of document.querySelectorAll('[data-view]')) {
  control.addEventListener('click', (event) => {
    event.preventDefault();
    if (control.dataset.view === 'mapa') return selectLocation(null);
    if (control.dataset.view === 'historico') return openHistory(null);
    activate(control.dataset.view);
  });
}
search.addEventListener('input', () => {
  if (store.view === 'busca') renderSearchInPlace();
  else activate('busca');
});
function renderSearchInPlace() { content.replaceChildren(); renderSearch(); }

const navMore = byId('nav-more');
const navToggle = byId('nav-more-toggle');
const navPanel = byId('nav-more-panel');
function setMoreOpen(open) {
  navPanel.hidden = !open;
  navToggle.setAttribute('aria-expanded', String(open));
}

function renderLanguage() {
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  for (const [id, label] of [['navigation', 'Seções do inventário'], ['nav-more-toggle', 'Mais opções'],
    ['dialog-close', 'Fechar'], ['search', 'Buscar no stock']]) {
    byId(id).setAttribute('aria-label', t(label));
  }
  navToggle.title = t('Mais opções');
  search.placeholder = t('Buscar no stock');
  setAccountName(accountName);
  const current = languageOptions.find(({ key }) => key === language);
  for (const { toggle, choices } of languageMenus) {
    toggle.textContent = current.code;
    toggle.title = `${t('Idioma')} · ${current.label}`;
    toggle.setAttribute('aria-label', toggle.title);
    for (const [key, option] of choices) option.setAttribute('aria-pressed', String(key === language));
  }
}

function changeLanguage(key) {
  const changed = key !== language;
  setLanguagePreference(key);
  if (!changed) return;
  renderLanguage();
  if (!workspace.hidden) {
    renderContent();
  } else if (accessFailed) {
    showAccessError();
  } else {
    const form = byId('access-form').querySelector('form');
    if (form) showAccess(accessSetup, Object.fromEntries(new FormData(form)));
  }
}

function mountLanguageMenu(id) {
  const toggle = el('summary', 'language-toggle');
  const choices = languageOptions.map(({ key, code, label }) => {
    const badge = el('span', 'language-code', code);
    badge.setAttribute('aria-hidden', 'true');
    const name = el('span', '', label);
    name.lang = key;
    const option = el('button', 'language-option', badge, name);
    option.type = 'button';
    option.addEventListener('click', () => {
      menu.open = false;
      changeLanguage(key);
      toggle.focus({ preventScroll: true });
    });
    return [key, option];
  });
  const menu = el('details', 'language-menu', toggle,
    el('div', 'language-options', choices.map(([, option]) => option)));
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    toggle.focus({ preventScroll: true });
  });
  byId(id).append(menu);
  return { menu, toggle, choices };
}

const languageMenus = ['access-language', 'workspace-language'].map(mountLanguageMenu);
renderLanguage();

function closeMoreAndFocusToggle() {
  navToggle.focus({ preventScroll: true });
  setMoreOpen(false);
}

navToggle.addEventListener('click', () => setMoreOpen(navPanel.hidden));
navPanel.addEventListener('click', (event) => {
  if (event.target.closest('button')) closeMoreAndFocusToggle();
});
navMore.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || navPanel.hidden) return;
  event.preventDefault();
  closeMoreAndFocusToggle();
});
function closeMenusOutside(event) {
  if (!navPanel.hidden && !navMore.contains(event.target)) setMoreOpen(false);
  for (const { menu } of languageMenus) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
}
document.addEventListener('focusin', closeMenusOutside);
document.addEventListener('pointerdown', closeMenusOutside);

byId('dialog-close').addEventListener('click', close);
document.addEventListener('visibilitychange', syncVisible);
setInterval(syncVisible, 15000);
byId('logout').addEventListener('click', async () => {
  try {
    await api('logout', 'POST');
    returnToLogin();
  } catch (error) { notify(error.message, { kind: 'error' }); }
});

try {
  const session = await api('session');
  if (session.username) await showWorkspace(session.username);
  else showAccess(session.setup);
} catch (error) {
  if (error.status === 401) showAccess(false);
  else showAccessError(error.message);
}
