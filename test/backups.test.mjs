import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createDailyBackups } from '../src/backups.mjs';
import { openStorage, writeTransaction } from '../src/storage.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'stock-backups-'));
  const path = join(directory, 'backups');
  let db = openStorage(directory);
  let currentTime = Date.UTC(2026, 11, 1, 12);
  const create = () => createDailyBackups(db, directory, { timeZone: 'America/Sao_Paulo', now: () => currentTime });
  let backups = create();
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  return {
    get db() { return db; },
    get backups() { return backups; },
    path,
    addCabinet(name, changedAt) {
      writeTransaction(db, () => {
        db.prepare(`INSERT INTO locations (kind, name) VALUES ('armario', ?)`).run(name);
        db.prepare('UPDATE backup_change SET changed_at = ? WHERE id = 1').run(Date.parse(changedAt));
      });
    },
    restart(now) {
      db.close();
      db = openStorage(directory);
      currentTime = Date.parse(now);
      backups = create();
    },
  };
}

function cabinets(path, date) {
  const copy = new DatabaseSync(join(path, `inventario-${date}.sqlite`), { readOnly: true });
  try {
    assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    return copy.prepare('SELECT name FROM locations ORDER BY id').all().map(row => row.name);
  } finally {
    copy.close();
  }
}

test('atualiza a cópia do dia local e ignora sessões, dias vazios, edições iguais e transações desfeitas', async t => {
  const app = await fixture(t);
  await app.backups.run();
  await assert.rejects(readdir(app.path), { code: 'ENOENT' });
  app.addCabinet('Armário de teste', '2026-12-04T23:00:00-03:00');
  await app.backups.run();
  app.addCabinet('Armário de reserva', '2026-12-04T23:59:00-03:00');
  const first = app.backups.run();
  assert.equal(app.backups.run(), first);
  await first;
  assert.deepEqual(cabinets(app.path, '2026-12-04'), ['Armário de teste', 'Armário de reserva']);
  app.restart('2026-12-06T12:00:00-03:00');
  app.db.exec(`
    INSERT INTO sessions VALUES ('sessao-de-teste', 1);
    UPDATE locations SET name = name;
    BEGIN;
    DELETE FROM locations;
    ROLLBACK;
  `);
  await app.backups.run();
  assert.deepEqual(await readdir(app.path), ['inventario-2026-12-04.sqlite']);
  app.addCabinet('Armário após reiniciar', '2026-12-06T13:00:00-03:00');
  await app.backups.run();
  assert.deepEqual((await readdir(app.path)).sort(), ['inventario-2026-12-04.sqlite', 'inventario-2026-12-06.sqlite']);
});

test('salva o dia pendente antes da primeira alteração no novo dia', async t => {
  const app = await fixture(t);
  app.addCabinet('Armário anterior', '2026-12-04T23:59:59.900-03:00');
  app.restart('2026-12-05T00:00:01-03:00');
  await app.backups.beforeWrite();
  app.addCabinet('Armário novo', '2026-12-05T00:00:01-03:00');
  await app.backups.run();
  assert.deepEqual(cabinets(app.path, '2026-12-04'), ['Armário anterior']);
  assert.deepEqual(cabinets(app.path, '2026-12-05'), ['Armário anterior', 'Armário novo']);
});

test('apaga o backup diário mais antigo somente depois de concluir uma nova cópia', async t => {
  const app = await fixture(t);
  for (let index = 1; index <= 10; index++) {
    const date = String(index).padStart(2, '0');
    app.addCabinet(`Armário ${index}`, `2026-12-${date}T12:00:00-03:00`);
    await app.backups.run();
  }
  await writeFile(join(app.path, 'backup-manual.txt'), 'manter');
  const obstruction = join(app.path, '.inventario-pending.sqlite');
  await mkdir(obstruction);
  app.addCabinet('Armário 11', '2026-12-11T12:00:00-03:00');
  await assert.rejects(app.backups.run());
  assert.equal(cabinets(app.path, '2026-12-01').length, 1);
  await rm(obstruction, { recursive: true });
  await app.backups.run();
  const names = await readdir(app.path);
  assert.equal(names.filter(name => name.endsWith('.sqlite')).length, 10);
  assert.ok(names.includes('backup-manual.txt'));
  assert.ok(!names.includes('inventario-2026-12-01.sqlite'));
  assert.equal(cabinets(app.path, '2026-12-11').length, 11);
});
