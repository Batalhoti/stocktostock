import { LocalizedError, message } from './messages.js';
export const maxCsvBytes = 512 * 1024;

export function decodeCsv(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export function readCsv(text) {
  const source = text.trim();
  const header = source.split(/\r\n|\r|\n/, 1)[0].replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = header.includes(';') ? ';' : header.includes('\t') ? '\t' : ',';
  const records = [];
  let row = [];
  let value = '';
  let quoted = false;
  let closedQuote = false;
  function endField() { row.push(value.trim()); value = ''; closedQuote = false; }
  function endRow() { endField(); records.push(row); row = []; }
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { value += char; index++; }
      else if (char === '"') { quoted = false; closedQuote = true; }
      else value += char;
    } else if (char === delimiter) endField();
    else if (char === '\r' || char === '\n') {
      endRow();
      if (char === '\r' && source[index + 1] === '\n') index++;
    } else if (char === '"' && !value.trim() && !closedQuote) {
      value = '';
      quoted = true;
    } else if (char === '"' || (closedQuote && char.trim())) {
      throw new LocalizedError(message`Aspas inválidas no registro ${records.length + 1} do CSV.`);
    } else if (!closedQuote) value += char;
  }
  if (quoted) throw new LocalizedError(message`Aspas não fechadas no registro ${records.length + 1} do CSV.`);
  endRow();
  return records;
}
