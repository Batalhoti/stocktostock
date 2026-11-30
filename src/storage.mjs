import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeCategories } from './categories.mjs';

const partsColumns = `(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  category TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  measure TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL CHECK (unit IN ('un','cm')),
  UNIQUE (name, unit)
) STRICT`;

const locationColumns = `(
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES locations(id),
  kind TEXT NOT NULL CHECK (kind IN ('gaveteiro','armario','gaveta','prateleira','caixa')),
  name TEXT NOT NULL,
  columns_count INTEGER,
  rows_count INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
  CHECK ((columns_count IS NULL AND rows_count IS NULL)
    OR (kind IN ('gaveta','prateleira','caixa') AND columns_count IS NOT NULL AND rows_count IS NOT NULL
      AND columns_count BETWEEN 1 AND 40 AND rows_count BETWEEN 1 AND 40))
) STRICT`;

function migrateLocationGrids(db) {
  if (db.prepare('PRAGMA user_version').get().user_version >= 2) return;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    writeTransaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version >= 2) return;
      db.exec(`
        CREATE TABLE locations_with_grids ${locationColumns};
        INSERT INTO locations_with_grids (id,parent_id,kind,name,columns_count,rows_count,deleted)
          SELECT id,parent_id,kind,name,columns_count,rows_count,deleted FROM locations;
        DROP TABLE locations;
        ALTER TABLE locations_with_grids RENAME TO locations;
        CREATE INDEX locations_parent ON locations(parent_id);
        PRAGMA user_version = 2;
      `);
      if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Referência inválida após a migração dos endereços.');
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function migrateLengthUnit(db) {
  if (db.prepare('PRAGMA user_version').get().user_version >= 1) return;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    writeTransaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version >= 1) return;
      const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='parts'").get();
      if (sql.includes("'m'")) {
        // Existing length balances and movements already store whole centimeters.
        db.exec(`
          CREATE TABLE parts_centimeters ${partsColumns};
          INSERT INTO parts_centimeters (id,name,category,model,measure,unit)
            SELECT id,name,category,model,measure,CASE unit WHEN 'm' THEN 'cm' ELSE unit END FROM parts;
          DROP TABLE parts;
          ALTER TABLE parts_centimeters RENAME TO parts;
        `);
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Referência inválida após a migração de unidade.');
      }
      db.exec('PRAGMA user_version = 1');
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function openStorage(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'inventario.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;

    CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS locations ${locationColumns};
    CREATE INDEX IF NOT EXISTS locations_parent ON locations(parent_id);
    CREATE TABLE IF NOT EXISTS parts ${partsColumns};
    CREATE TABLE IF NOT EXISTS boms (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bom_items (
      bom_id INTEGER NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
      line INTEGER NOT NULL,
      name TEXT NOT NULL,
      unit TEXT CHECK (unit IN ('un','cm')),
      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999999999),
      part_id INTEGER REFERENCES parts(id),
      PRIMARY KEY (bom_id,line)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS part_photos (
      part_id INTEGER PRIMARY KEY REFERENCES parts(id) ON DELETE CASCADE,
      image BLOB NOT NULL,
      revision TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS part_weight_references (
      part_id INTEGER PRIMARY KEY REFERENCES parts(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999999999),
      weight_mg INTEGER NOT NULL CHECK (weight_mg > 0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS positions (
      id INTEGER PRIMARY KEY,
      part_id INTEGER NOT NULL REFERENCES parts(id),
      location_id INTEGER NOT NULL REFERENCES locations(id),
      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 0 AND 999999999),
      x INTEGER,
      y INTEGER,
      width INTEGER,
      depth INTEGER,
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
      CHECK (archived = 0 OR (quantity = 0 AND x IS NOT NULL)),
      CHECK ((x IS NULL AND y IS NULL AND width IS NULL AND depth IS NULL)
          OR (x >= 0 AND y >= 0 AND width > 0 AND depth > 0))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS positions_location ON positions(location_id, archived);
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY,
      position_id INTEGER NOT NULL REFERENCES positions(id),
      destination_id INTEGER REFERENCES positions(id),
      reversed_id INTEGER UNIQUE REFERENCES movements(id),
      kind TEXT NOT NULL CHECK (kind IN ('initial','remove','add','adjust','transfer','undo')),
      amount INTEGER NOT NULL,
      before_quantity INTEGER NOT NULL,
      after_quantity INTEGER NOT NULL,
      address TEXT NOT NULL,
      destination_address TEXT,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS movements_position ON movements(position_id, created_at);
    CREATE INDEX IF NOT EXISTS movements_destination ON movements(destination_id);
  `);
  migrateLengthUnit(db);
  writeTransaction(db, () => {
    initializeCategories(db);
    for (const table of ['locations', 'positions', 'boms']) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === 'deleted')) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1))`);
      }
    }
    if (!db.prepare('PRAGMA table_info(movements)').all().some(({ name }) => name === 'paid_cents')) {
      db.exec('ALTER TABLE movements ADD COLUMN paid_cents INTEGER CHECK (paid_cents >= 0)');
    }
    db.exec(`
      DROP INDEX IF EXISTS positions_shelf_piece;
      CREATE UNIQUE INDEX IF NOT EXISTS positions_active_shelf_piece
        ON positions(location_id, part_id) WHERE x IS NULL AND deleted=0;
      CREATE INDEX IF NOT EXISTS positions_part ON positions(part_id);
      CREATE INDEX IF NOT EXISTS movements_paid_position ON movements(position_id, id) WHERE paid_cents IS NOT NULL;
    `);
  });
  migrateLocationGrids(db);
  return db;
}

export function writeTransaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
