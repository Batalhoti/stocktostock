import { message } from '../public/messages.js';
import { HttpError, text } from './validation.mjs';
import { randomCategoryColor } from '../public/category-colors.js';

const defaults = [
  ['Fixadores', '#f38818'],
  ['Eletrônica', '#267bcd'],
  ['Cabos e conectores', '#179bb0'],
  ['Mecânica', '#af8739'],
  ['Armazenamento', '#9250c8'],
  ['Ferramentas', '#4b9d53'],
  ['Outros', '#737f90'],
];
const aliases = new Map([
  ['parafusos', 'Fixadores'], ['fixação', 'Fixadores'], ['cabos', 'Cabos e conectores'],
]);
const nameKey = (name) => name.normalize('NFC').toLocaleLowerCase('pt-BR');
const categoryColumns = `(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL
) STRICT`;

export function initializeCategories(db) {
  const existing = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='categories'").get();
  if (existing) {
    if (!existing.sql.includes('AUTOINCREMENT')) {
      db.exec(`
        CREATE TABLE categories_numbered ${categoryColumns};
        INSERT INTO categories_numbered (id,name,name_key,color) SELECT id,name,name_key,color FROM categories;
        DROP TABLE categories;
        ALTER TABLE categories_numbered RENAME TO categories;
      `);
    }
    return;
  }
  db.exec(`CREATE TABLE categories ${categoryColumns}`);
  const insert = db.prepare('INSERT INTO categories (name,name_key,color) VALUES (?,?,?)');
  const find = db.prepare('SELECT name FROM categories WHERE name_key=?');
  const updateParts = db.prepare('UPDATE parts SET category=? WHERE category=?');
  for (const [name, color] of defaults) insert.run(name, nameKey(name), color);
  for (const { category } of db.prepare('SELECT DISTINCT category FROM parts ORDER BY category').all()) {
    const label = aliases.get(nameKey(category)) ?? category;
    const previous = find.get(nameKey(label));
    if (!previous) insert.run(label, nameKey(label), '#737f90');
    const canonical = previous?.name ?? label;
    if (category !== canonical) updateParts.run(canonical, category);
  }
}

export function stockCategory(db, value, create = false) {
  const name = text(value, message('a categoria'), { max: 65 });
  const key = nameKey(name);
  const find = db.prepare('SELECT name FROM categories WHERE name_key=?');
  const existing = find.get(key);
  if (existing) return existing.name;
  if (create) return saveCategory(db, { name, color: randomCategoryColor(listCategories(db)) }).name;
  const alias = aliases.get(key);
  const canonical = alias ? find.get(nameKey(alias)) : null;
  if (canonical) return canonical.name;
  throw new HttpError(400, message('Escolha uma categoria cadastrada.'));
}

export function listCategories(db) {
  return db.prepare('SELECT id,name,color FROM categories ORDER BY id').all();
}

export function saveCategory(db, input, id = null) {
  const name = text(input.name, message('o nome da categoria'), { max: 65 });
  const key = nameKey(name);
  if (typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) {
    throw new HttpError(400, message('Escolha uma cor válida para a categoria.'));
  }
  const color = input.color.toLowerCase();
  const current = id === null ? null : db.prepare('SELECT name FROM categories WHERE id=?').get(id);
  if (id !== null && !current) throw new HttpError(404, message('Categoria não encontrada.'));
  const duplicate = db.prepare('SELECT id FROM categories WHERE name_key=?').get(key);
  if (duplicate && duplicate.id !== id) throw new HttpError(409, message('Já existe uma categoria com esse nome.'));
  if (!current) {
    const result = db.prepare('INSERT INTO categories (name,name_key,color) VALUES (?,?,?)').run(name, key, color);
    return { id: result.lastInsertRowid, name, color };
  }
  db.prepare('UPDATE categories SET name=?,name_key=?,color=? WHERE id=?').run(name, key, color, id);
  if (current.name !== name) db.prepare('UPDATE parts SET category=? WHERE category=?').run(name, current.name);
  return { id, name, color };
}

export function deleteCategory(db, id, expected) {
  const current = db.prepare('SELECT name,color FROM categories WHERE id=?').get(id);
  if (!current) throw new HttpError(404, message('Categoria não encontrada.'));
  if (current.name !== expected.name || current.color !== expected.color) {
    throw new HttpError(409, message('A categoria foi alterada. Feche e reabra a confirmação.'));
  }
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM parts WHERE category=?').get(current.name);
  if (count) {
    throw new HttpError(409, message`Esta categoria está em uso por ${count === 1 ? message('1 peça') : message`${count} peças`}.`);
  }
  db.prepare('DELETE FROM categories WHERE id=?').run(id);
  return { ok: true };
}
