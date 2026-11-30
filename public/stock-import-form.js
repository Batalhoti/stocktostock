import { language, shortUnit, t } from './locale.js';
import { decodeCsv, maxCsvBytes } from './csv.js';
import { button, el, field, formPanel, input, quiet } from './ui.js';

const cabinetKinds = ['armario', 'gaveteiro'];

function templateRows(kind, grid, category) {
  if (grid) return [
    [t('Peça'), t('Categoria'), t('Quantidade'), t('Unidade'), t('Posição'), t('Largura'), t('Profundidade')],
    [t('Parafuso de exemplo'), category, 18, shortUnit('un'), 'A1', 1, 1],
  ];
  const headers = [t('Tipo'), t('Endereço'), t('Nome'), t('Categoria'), t('Quantidade'), t('Unidade')];
  if (!kind || cabinetKinds.includes(kind)) {
    const root = kind ? '' : t('Armário de exemplo');
    const prefix = root ? root + ' / ' : '';
    return [
      [...headers,
        t('Posição'), t('Largura'), t('Profundidade'), t('Colunas'), t('Linhas'), t('Grade')],
      ...(root ? [[t('Armário'), '', root]] : []),
      [t('Gaveta'), root, t('Gaveta 1'), '', '', '', '', '', '', 6, 4],
      [t('Prateleira'), root, t('Prateleira 1')],
      [t('Caixa'), prefix + t('Prateleira 1'), t('Caixa A')],
      [t('Peça'), prefix + t('Gaveta 1'), t('Parafuso de exemplo'), category, 18, shortUnit('un'), 'A1', 1, 1],
      [t('Peça'), prefix + [t('Prateleira 1'), t('Caixa A')].join(' / '), t('Peça de exemplo'), category, 2, shortUnit('un')],
    ];
  }
  return [
    headers,
    [t('Peça'), '', t('Peça de exemplo'), category, 2, shortUnit('un')],
    [t('Caixa'), '', t('Caixa A')],
    [t('Caixa'), t('Caixa A'), t('Caixa B')],
    [t('Peça'), [t('Caixa A'), t('Caixa B')].join(' / '), t('Peça da caixa interna'), category, 4, shortUnit('un')],
  ];
}

function downloadTemplate(kind, grid, category) {
  const [header, ...rows] = templateRows(kind, grid, category);
  const source = [header, ...rows.map((row) => header.map((_, index) => row[index] ?? ''))]
    .map((row) => row.join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', source, '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const link = el('a');
  link.href = url;
  const type = kind || 'armario';
  const filenameType = language === 'en' ? t(type === 'armario' ? 'armário' : type) : type;
  link.download = t`modelo-${filenameType}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function stockImportForm({ kind, grid, address, hasFixadores, submit, cancel }) {
  const file = input('', { type: 'file', accept: '.csv,text/csv,text/tab-separated-values' });
  const csv = el('textarea', 'csv-import-text');
  csv.rows = 7;
  csv.maxLength = maxCsvBytes;
  const fileError = el('p', 'error');
  fileError.setAttribute('role', 'alert');
  const format = grid
    ? t('Use posições como A1. A linha 1 é a frente da grade.')
    : t('Use Endereço para o caminho dentro do destino. Separe os nomes com “ / ”.');
  const form = formPanel([
    quiet(address), quiet(format),
    quiet(t('As categorias novas serão criadas com cores aleatórias.')),
    button(t('Baixar modelo CSV'), () => downloadTemplate(kind, grid, hasFixadores ? 'Fixadores' : t('Categoria de exemplo'))),
    field(t('Arquivo CSV'), file), field(t('Ou cole o CSV'), csv), fileError,
  ], t('Importar'), async () => {
    if (!csv.value.trim()) throw new Error(t('Escolha um arquivo CSV ou cole o conteúdo.'));
    file.disabled = true;
    csv.readOnly = true;
    try { await submit(csv.value); }
    finally {
      file.disabled = false;
      csv.readOnly = false;
    }
  }, cancel);
  const importButton = form.querySelector('[type="submit"]');
  file.addEventListener('change', async () => {
    const [selected] = file.files;
    fileError.textContent = '';
    importButton.disabled = false;
    if (!selected) return;
    csv.value = '';
    if (selected.size > maxCsvBytes) {
      fileError.textContent = t('O CSV deve ter até 512 KB.');
      return;
    }
    importButton.disabled = true;
    try {
      const bytes = await selected.arrayBuffer();
      if (file.files[0] === selected) csv.value = decodeCsv(bytes);
    } catch {
      if (file.files[0] === selected) fileError.textContent = t('Não foi possível ler o arquivo CSV.');
    } finally {
      if (file.files[0] === selected) importButton.disabled = false;
    }
  });
  return form;
}
