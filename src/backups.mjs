import { chmod, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { writeTransaction } from './storage.mjs';

const trackedTables = ['account', 'locations', 'categories', 'parts', 'part_photos', 'part_weight_references',
  'positions', 'movements', 'boms', 'bom_items'];
const copyLimit = 10;
const copyName = /^inventario-\d{4}-\d{2}-\d{2}\.sqlite$/;
const changeQuery = 'SELECT revision, changed_at FROM backup_change WHERE id = 1';

function trackChanges(db) {
  writeTransaction(db, () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS backup_change (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        changed_at INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO backup_change VALUES (1, 0, 0);
    `);
    for (const table of trackedTables) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all();
      const changed = columns.map(({ name }) => `OLD."${name}" COLLATE BINARY IS NOT NEW."${name}"`).join(' OR ');
      for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
        db.exec(`
          CREATE TRIGGER IF NOT EXISTS backup_${table}_${operation.toLowerCase()}
          AFTER ${operation} ON ${table} ${operation === 'UPDATE' ? `WHEN ${changed}` : ''}
          BEGIN
            UPDATE backup_change SET revision = revision + 1,
              changed_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE id = 1;
          END;
        `);
      }
    }
  });
}

function sameChange(left, right) {
  return left?.revision === right.revision && left.changed_at === right.changed_at;
}

async function copyDatabase(source, temporary, destination) {
  const removeTemporary = () => Promise.all(['', '-wal', '-shm', '-journal'].map(suffix => rm(temporary + suffix, { force: true })));
  await removeTemporary();
  try {
    await backup(source, temporary);
    // Make the snapshot a standalone file, including committed pages that were in the live WAL.
    const copy = new DatabaseSync(temporary);
    try {
      if (copy.prepare('PRAGMA journal_mode = DELETE').get().journal_mode !== 'delete' ||
          copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
        throw new Error('O SQLite não confirmou a integridade do backup.');
      }
    } finally {
      copy.close();
    }
    await chmod(temporary, 0o600);
    const file = await open(temporary, 'r+');
    try { await file.sync(); } finally { await file.close(); }
    await rename(temporary, destination);
  } finally {
    await removeTemporary();
  }
}

export function createDailyBackups(db, directory, { timeZone, now = Date.now }) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format;
  const sourcePath = join(directory, 'inventario.sqlite');
  const backupPath = join(directory, 'backups');
  trackChanges(db);
  const currentChange = db.prepare(changeQuery);
  let lastSaved;
  let active;
  let timer;

  async function save() {
    const pending = currentChange.get();
    if (!pending.revision || sameChange(lastSaved, pending)) return;

    const source = new DatabaseSync(sourcePath, { readOnly: true });
    try {
      source.exec('BEGIN');
      // Pin the metadata and the data to the same SQLite read snapshot while writes continue.
      const change = source.prepare(changeQuery).get();
      const name = `inventario-${day(change.changed_at)}.sqlite`;
      const destination = join(backupPath, name);
      await mkdir(backupPath, { recursive: true, mode: 0o700 });
      const files = await readdir(backupPath, { withFileTypes: true });
      const copies = files.filter(file => file.isFile() && copyName.test(file.name)).map(file => file.name);
      let saved;
      if (copies.includes(name)) {
        const existing = new DatabaseSync(destination, { readOnly: true });
        try { saved = existing.prepare(changeQuery).get(); } finally { existing.close(); }
      }
      if (!sameChange(saved, change)) {
        await copyDatabase(source, join(backupPath, '.inventario-pending.sqlite'), destination);
      }
      const dates = [...new Set([...copies, name])].sort().reverse();
      for (const expired of dates.slice(copyLimit)) await rm(join(backupPath, expired), { force: true });
      lastSaved = change;
    } finally {
      source.close();
    }
  }

  function run() {
    active ??= save().finally(() => { active = undefined; });
    return active;
  }

  function check() {
    return run().catch(error => console.error('Falha no backup diário do Stock to Stock:', error));
  }

  return {
    run,
    start() {
      void check();
      timer = setInterval(check, 60_000).unref();
    },
    stop() { clearInterval(timer); },
    async beforeWrite() {
      const pending = currentChange.get();
      if (!pending.revision || sameChange(lastSaved, pending) || day(pending.changed_at) >= day(now())) return;
      // Finish any earlier copy before the first new-day mutation can supersede its pending date.
      if (active) await active.catch(() => {});
      await check();
    },
  };
}
