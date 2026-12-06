import { message, requestLanguage, translate } from '../public/messages.js';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Auth } from './auth.mjs';
import { createDailyBackups } from './backups.mjs';
import { deleteBom, readBom, saveBom } from './boms.mjs';
import { deleteCategory, saveCategory } from './categories.mjs';
import { buildExport } from './export.mjs';
import { Inventory } from './inventory.mjs';
import { maxEncodedPhotoSize } from './photos.mjs';
import { renamePart } from './rename.mjs';
import { openStorage, writeTransaction } from './storage.mjs';
import { importStock, maxStockImportPayload } from './stock-import.mjs';
import { HttpError, whole } from './validation.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const mediaTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
};
const maxPayload = 65536;
const maxPartPayload = maxPayload + maxEncodedPhotoSize;
const maxBomPayload = 192 * 1024;

function headers(res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

function json(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(JSON.stringify(data));
}

async function body(req, limit = maxPayload) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, message('Envie os dados no formato JSON.'));
  }
  const origin = req.headers.origin;
  if (origin && ![`http://${req.headers.host}`, `https://${req.headers.host}`].includes(origin)) {
    throw new HttpError(403, message('Origem do pedido inválida.'));
  }
  if (Number(req.headers['content-length']) > limit) throw new HttpError(413, message('O pedido é muito grande.'));
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, message('O pedido é muito grande.'));
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new SyntaxError();
    return result;
  } catch {
    throw new HttpError(400, message('Dados inválidos.'));
  }
}

async function staticFile(req, res, pathname) {
  const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
  const match = /^[a-z][a-z0-9-]*\.(html|css|js|png)$/.exec(filename);
  if (!match || !['GET', 'HEAD'].includes(req.method)) throw new HttpError(404, message('Página não encontrada.'));
  try {
    const data = await readFile(join(publicDir, filename));
    res.writeHead(200, { 'Content-Type': mediaTypes[match[1]], 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(404, message('Página não encontrada.'));
    throw error;
  }
}

export function createApp({ directory, secureCookie = false, backupTimeZone }) {
  const db = openStorage(directory);
  const backups = backupTimeZone && createDailyBackups(db, directory, { timeZone: backupTimeZone });
  const auth = new Auth(db, secureCookie);
  const inventory = new Inventory(db);

  async function route(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://inventario.local');
    const request = `${req.method} ${pathname}`;
    if (request === 'GET /health') return json(res, 200, { status: 'ok' });
    if (!pathname.startsWith('/api/')) return staticFile(req, res, pathname);
    if (request === 'GET /api/session') return json(res, 200, auth.session(req));
    if (request === 'POST /api/setup' || request === 'POST /api/login') {
      const input = await body(req);
      if (request === 'POST /api/setup') await backups?.beforeWrite();
      const { username, cookie } = pathname.endsWith('/setup') ? auth.setup(req, input) : auth.login(req, input);
      return json(res, 200, { username, setup: false }, { 'Set-Cookie': cookie });
    }
    function requireAccess() {
      if (!auth.session(req).username) throw new HttpError(401, message('Entre para acessar o inventário.'));
    }

    async function readInput(limit) {
      const input = await body(req, limit);
      requireAccess();
      await backups?.beforeWrite();
      return input;
    }

    requireAccess();
    if (request === 'POST /api/logout') {
      await readInput();
      return json(res, 200, { ok: true }, { 'Set-Cookie': auth.logout(req) });
    }
    if (request === 'GET /api/state') return json(res, 200, inventory.state());
    if (request === 'POST /api/stock-imports') {
      return json(res, 201, importStock(inventory, await readInput(maxStockImportPayload)));
    }
    if (request === 'POST /api/boms') return json(res, 201, saveBom(db, await readInput(maxBomPayload)));
    const bom = /^\/api\/boms\/(\d+)$/.exec(pathname);
    if (bom && req.method === 'GET') return json(res, 200, readBom(db, whole(bom[1], message('a BOM'))));
    if (bom && req.method === 'PATCH') return json(res, 200, saveBom(db, await readInput(maxBomPayload), whole(bom[1], message('a BOM'))));
    if (bom && req.method === 'DELETE') {
      const input = await readInput();
      return json(res, 200, deleteBom(db, whole(bom[1], message('a BOM')), input.expectedRevision));
    }
    if (request === 'GET /api/deletions') {
      return json(res, 200, inventory.deletionPlan(searchParams.get('kind'), whole(searchParams.get('id'), message('o cadastro'))));
    }
    if (request === 'POST /api/deletions') {
      const input = await readInput();
      return json(res, 200, inventory.deleteConfirmed(input.kind, whole(input.id, message('o cadastro')), input.token));
    }
    if (request === 'POST /api/locations') return json(res, 201, inventory.addLocation(await readInput()));
    if (request === 'POST /api/categories') {
      const input = await readInput();
      return json(res, 201, writeTransaction(db, () => saveCategory(db, input)));
    }
    if (request === 'POST /api/positions') return json(res, 201, inventory.placePart(await readInput(maxPartPayload)));
    if (request === 'POST /api/movements') return json(res, 201, inventory.moveStock(await readInput()));
    if (request === 'GET /api/history') {
      const id = searchParams.get('positionId');
      return json(res, 200, inventory.history(id ? whole(id, message('o endereço da peça')) : null));
    }
    if (request === 'GET /api/consumption') {
      const id = searchParams.get('partId');
      return json(res, 200, inventory.consumption({ start: searchParams.get('start'), end: searchParams.get('end'),
        partId: id ? whole(id, message('a peça')) : null }));
    }
    if (request === 'GET /api/export') {
      const file = buildExport(inventory, searchParams.get('format'), searchParams.get('dataset') ?? 'all');
      res.writeHead(200, { 'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="${file.filename}"` });
      return res.end(file.body);
    }
    const part = /^\/api\/parts\/(\d+)$/.exec(pathname);
    if (req.method === 'PATCH' && part) return json(res, 200, renamePart(inventory, part[1], await readInput(maxPartPayload)));
    const prices = /^\/api\/parts\/(\d+)\/prices$/.exec(pathname);
    if (req.method === 'GET' && prices) return json(res, 200, inventory.prices(whole(prices[1], message('a peça'))));
    const photo = /^\/api\/parts\/(\d+)\/photo$/.exec(pathname);
    if (photo && ['GET', 'HEAD'].includes(req.method)) {
      const { image } = db.prepare('SELECT image FROM part_photos WHERE part_id=?').get(whole(photo[1], message('a peça'))) ?? {};
      if (!image) throw new HttpError(404, message('Foto não encontrada.'));
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': image.length });
      return res.end(req.method === 'HEAD' ? undefined : image);
    }
    const consolidation = /^\/api\/parts\/(\d+)\/consolidate$/.exec(pathname);
    if (req.method === 'POST' && consolidation) {
      return json(res, 200, inventory.consolidatePart(whole(consolidation[1], message('a peça')), await readInput()));
    }
    const category = /^\/api\/categories\/(\d+)$/.exec(pathname);
    if (category && ['PATCH', 'DELETE'].includes(req.method)) {
      const id = whole(category[1], message('a categoria'));
      const input = await readInput();
      return json(res, 200, writeTransaction(db, () => req.method === 'DELETE'
        ? deleteCategory(db, id, input) : saveCategory(db, input, id)));
    }
    const location = /^\/api\/locations\/(\d+)$/.exec(pathname);
    if (req.method === 'PATCH' && location) {
      const id = whole(location[1], message('o endereço'));
      const input = await readInput();
      return json(res, 200, input.action === 'rename' ? inventory.renameLocation(id, input) : inventory.resizeGrid(id, input));
    }
    const position = /^\/api\/positions\/(\d+)$/.exec(pathname);
    if (req.method === 'PATCH' && position) {
      return json(res, 200, inventory.changePosition(whole(position[1], message('o pote')), await readInput(maxPartPayload)));
    }
    throw new HttpError(404, message('Ação não encontrada.'));
  }

  const server = createServer({ requestTimeout: 15_000 }, (req, res) => {
    headers(res);
    route(req, res).catch((error) => {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      const language = requestLanguage(req.headers['accept-language']);
      const responseHeaders = { 'Content-Language': language, Vary: 'Accept-Language' };
      if (error instanceof HttpError) {
        return json(res, error.status, { error: translate(language, error.entry) }, responseHeaders);
      }
      console.error(error);
      json(res, 500, { error: translate(language, message('O inventário não conseguiu concluir o pedido.')) }, responseHeaders);
    });
  });
  server.once('listening', () => backups?.start());
  server.on('close', () => {
    backups?.stop();
    db.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve(process.env.INVENTARIO_DATA ?? 'data');
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.INVENTARIO_HOST ?? '127.0.0.1';
  const server = createApp({ directory, secureCookie: process.env.INVENTARIO_COOKIE_SECURE === '1',
    backupTimeZone: process.env.INVENTARIO_BACKUP_TZ || 'America/Sao_Paulo' });
  server.listen(port, host, () => console.log(`Stock to Stock em http://${host}:${server.address().port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
}
