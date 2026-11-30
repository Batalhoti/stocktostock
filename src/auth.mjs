import { message } from '../public/messages.js';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { writeTransaction } from './storage.mjs';
import { HttpError, text } from './validation.mjs';

const cookieName = 'inventario_session';
const sessionSeconds = 14 * 24 * 60 * 60;
const attemptWindow = 5 * 60 * 1000;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const passwordHash = (password, salt) => scryptSync(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
const validPassword = (password) => typeof password === 'string' && password.length > 0 && password.length <= 128;
const matchesPassword = (account, password) => validPassword(password)
  && timingSafeEqual(passwordHash(password, account.salt), Buffer.from(account.password_hash, 'hex'));

function requestToken(req) {
  for (const cookie of String(req.headers.cookie ?? '').split(';')) {
    const [key, value] = cookie.trim().split('=');
    if (key === cookieName && /^[A-Za-z0-9_-]{43}$/.test(value ?? '')) return value;
  }
  return null;
}

export class Auth {
  constructor(db, secureCookie) {
    this.db = db;
    this.secureCookie = secureCookie;
    this.attempts = new Map();
  }

  account() {
    return this.db.prepare('SELECT * FROM account WHERE id=1').get();
  }

  session(req) {
    const account = this.account();
    if (!account) return { setup: true, username: null };
    const token = requestToken(req);
    const active = token && this.db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?')
      .get(hash(token), Date.now());
    return { setup: false, username: active ? account.username : null };
  }

  checkAttempt(req) {
    const now = Date.now();
    const address = req.socket.remoteAddress ?? 'local';
    for (const [key, item] of this.attempts) {
      if (item.until <= now) this.attempts.delete(key);
    }
    const attempt = this.attempts.get(address) ?? { count: 0, until: now + attemptWindow };
    if (attempt.count >= 8) throw new HttpError(429, message('Muitas tentativas. Aguarde alguns minutos e tente de novo.'));
    attempt.count += 1;
    this.attempts.set(address, attempt);
    return address;
  }

  cookie(value, age) {
    return `${cookieName}=${value}; Max-Age=${age}; Path=/; HttpOnly; SameSite=Strict${this.secureCookie ? '; Secure' : ''}`;
  }

  startSession(address) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now);
    this.db.prepare('INSERT INTO sessions (token_hash,expires_at) VALUES (?,?)')
      .run(hash(token), now + sessionSeconds * 1000);
    this.attempts.delete(address);
    return this.cookie(token, sessionSeconds);
  }

  setup(req, input) {
    if (this.account()) throw new HttpError(409, message('O inventário já tem uma conta. Entre com seu usuário.'));
    const address = this.checkAttempt(req);
    const username = text(input.username, message('o usuário'), { max: 60 });
    const password = input.password;
    if (!validPassword(password)) {
      throw new HttpError(400, message('Informe uma senha de até 128 caracteres.'));
    }
    const salt = randomBytes(16).toString('hex');
    return writeTransaction(this.db, () => {
      const result = this.db.prepare('INSERT OR IGNORE INTO account VALUES (1,?,?,?)')
        .run(username, salt, passwordHash(password, salt).toString('hex'));
      if (result.changes !== 1) throw new HttpError(409, message('O inventário já tem uma conta.'));
      return { username, cookie: this.startSession(address) };
    });
  }

  login(req, input) {
    const address = this.checkAttempt(req);
    const account = this.account();
    const username = text(input.username, message('o usuário'), { max: 60 });
    const matched = account && matchesPassword(account, input.password);
    if (!matched || username !== account.username) throw new HttpError(401, message('Usuário ou senha incorretos.'));
    return { username, cookie: this.startSession(address) };
  }

  logout(req) {
    const token = requestToken(req);
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));
    return this.cookie('', 0);
  }
}
