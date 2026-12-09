'use strict';
/*
 * PM Hub – self-hosted, multi-user programme management web app.
 * Zero npm dependencies: Node.js >= 22.13 (built-in http + SQLite).
 * Start:  node server.js     (PORT, HOST, DATA_DIR, TRUST_PROXY, COOKIE_SECURE via env or .env)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// ---- Load .env (optional, no dependency) ----
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const { db, tx } = require('./lib/db');
const auth = require('./lib/auth');
const { parseCSV, toCSV } = require('./lib/csv');
const pkg = require('./package.json');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');
const COOKIE_SECURE = process.env.COOKIE_SECURE; // 'true' | 'false' | undefined (auto)
const PUBLIC_DIR = path.join(__dirname, 'public');
const TEMPLATE_FILE = path.join(__dirname, 'templates', 'pm-hub-import-template.csv');
const COOKIE = 'pmhub_session';

const ITEM_TYPES = ['task', 'milestone', 'risk', 'issue', 'action', 'decision', 'dependency'];
const RAGS = ['Green', 'Amber', 'Red', ''];
const CLOSED = { task: ['Done'], milestone: ['Achieved', 'Missed'], risk: ['Closed'], issue: ['Resolved'], action: ['Done'], decision: ['Agreed', 'Rejected'], dependency: ['Met'] };
const isClosedStatus = (type, status) => (CLOSED[type] || []).includes(status);
const ITEM_FIELDS = ['workstream_id', 'type', 'title', 'description', 'owner', 'status', 'rag', 'priority', 'start_date', 'due_date', 'progress', 'impact', 'likelihood', 'notes', 'depends_on_ws_id'];

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  const payload = isBuf ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...securityHeaders(), ...headers });
  res.end(payload);
}
function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'"
  };
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isHttps(req) {
  if (COOKIE_SECURE === 'true') return true;
  if (COOKIE_SECURE === 'false') return false;
  if (req.socket.encrypted) return true;
  return TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function readBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Upload too large (max 5 MB).')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJSON(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw bad('Invalid JSON body.'); }
}
const str = (v, max = 5000) => (v == null ? '' : String(v)).slice(0, max).trim();
function normDate(v) {
  v = str(v, 40); if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/); // DD/MM/YYYY
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const n = Number(v); // Excel serial date
  if (Number.isFinite(n) && n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  throw bad(`Unrecognised date "${v}". Use YYYY-MM-DD or DD/MM/YYYY.`);
}
function normRag(v) {
  v = str(v, 10).toLowerCase();
  if (!v) return '';
  if (v.startsWith('g')) return 'Green'; if (v.startsWith('a') || v.startsWith('y')) return 'Amber'; if (v.startsWith('r')) return 'Red';
  if (v.startsWith('b') || v.startsWith('c')) return 'Complete';
  throw bad(`Unrecognised RAG "${v}". Use Green, Amber or Red.`);
}
function getSetting(k, d = '') { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : d; }
function setSetting(k, v) { db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v); }

function log(programmeId, user, action, summary) {
  db.prepare('INSERT INTO activity (programme_id,user_id,action,summary) VALUES (?,?,?,?)').run(programmeId, user ? user.id : null, action, summary.slice(0, 500));
}

// ---------- live updates (Server-Sent Events) ----------
const clients = new Set();
function broadcast(evt) {
  const data = `data: ${JSON.stringify(evt)}\n\n`;
  for (const c of clients) {
    // only tell people about programmes they can see (access is re-checked on every event)
    if (evt.programmeId && !evt.deleted && evt.kind !== 'access') { const u = auth.getSessionUser(c.token); if (!u || !progAccess(u, evt.programmeId)) continue; }
    try { c.write(data); } catch { clients.delete(c); }
  }
}
setInterval(() => { for (const c of clients) { try { c.write(': ping\n\n'); } catch { clients.delete(c); } } }, 25000).unref();

// ---------- access control ----------
const canEdit = u => u && (u.role === 'admin' || u.role === 'editor');
function requireUser(ctx) { if (!ctx.user) throw new HttpError(401, 'Please sign in.'); return ctx.user; }
function requireEditor(ctx) { requireUser(ctx); if (!canEdit(ctx.user)) throw new HttpError(403, 'Your role is read-only.'); return ctx.user; }
function requireAdmin(ctx) { requireUser(ctx); if (ctx.user.role !== 'admin') throw new HttpError(403, 'Admins only.'); return ctx.user; }

function getProgramme(id) {
  const p = db.prepare('SELECT * FROM programmes WHERE id=?').get(Number(id));
  if (!p) throw new HttpError(404, 'Programme not found.');
  return p;
}
// ---- per-programme access: admins see everything; everyone else needs membership ----
function progAccess(user, pid) {
  if (!user) return null;
  if (user.role === 'admin') return 'admin';
  const m = db.prepare('SELECT role FROM programme_members WHERE programme_id=? AND user_id=?').get(Number(pid), user.id);
  if (!m) return null;
  return user.role === 'viewer' ? 'viewer' : m.role; // a global viewer is never more than a viewer
}
/** Throws 404 (not 403, so programme names don't leak) unless the user may see the programme; 403 if they need to edit but can only view. */
function guard(ctx, pid, need = 'read') {
  const u = requireUser(ctx); const a = progAccess(u, pid);
  if (!a) throw new HttpError(404, 'Programme not found.');
  if (need === 'edit' && a === 'viewer') throw new HttpError(403, 'You have read-only access to this programme.');
  if (need === 'manage' && a === 'viewer') throw new HttpError(403, 'Only programme editors and admins can manage access.');
  return a;
}
const visibleProgIds = u => u.role === 'admin' ? null : new Set(db.prepare('SELECT programme_id FROM programme_members WHERE user_id=?').all(u.id).map(r => r.programme_id));
function checkVersion(row, body) {
  if (body.version != null && Number(body.version) !== row.version)
    throw new HttpError(409, 'Someone else changed this record while you were editing. Reload to see their changes.');
}

// ---------- item validation ----------
function cleanItem(body, partial, programmeId) {
  const o = {};
  for (const f of ITEM_FIELDS) {
    if (!(f in body)) continue;
    let v = body[f];
    switch (f) {
      case 'type': v = str(v, 20).toLowerCase(); if (!ITEM_TYPES.includes(v)) throw bad('Unknown item type.'); break;
      case 'title': v = str(v, 300); if (!v) throw bad('Title is required.'); break;
      case 'workstream_id': case 'depends_on_ws_id':
        if (v === '' || v == null) { v = null; break; }
        v = Number(v);
        if (!db.prepare('SELECT 1 FROM workstreams WHERE id=? AND programme_id=?').get(v, programmeId)) throw bad('Workstream not in this programme.');
        break;
      case 'start_date': case 'due_date': v = normDate(v); break;
      case 'rag': v = normRag(v); break;
      case 'progress': v = Math.max(0, Math.min(100, Math.round(Number(v) || 0))); break;
      default: v = str(v, f === 'description' || f === 'notes' ? 10000 : 200);
    }
    o[f] = v;
  }
  if (!partial) { if (!o.type) throw bad('Type is required.'); if (!o.title) throw bad('Title is required.'); }
  return o;
}

// ---------- router ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

// --- system ---
route('GET', '/api/health', () => ({ ok: true, version: pkg.version }));
route('GET', '/api/bootstrap', (ctx) => {
  const needsSetup = db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
  return { needsSetup, version: pkg.version, appName: getSetting('app_name', 'PM Hub'), accent: getSetting('accent', '#C8102E'), user: ctx.user ? publicUser(ctx.user) : null };
});
route('POST', '/api/setup', async (ctx) => {
  const b = await readJSON(ctx.req);
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) throw new HttpError(403, 'Setup already completed.');
  const email = str(b.email, 200).toLowerCase(); const name = str(b.name, 120);
  if (!/^\S+@\S+\.\S+$/.test(email) || !name) throw bad('Name and a valid email are required.');
  const err = auth.validatePassword(b.password); if (err) throw bad(err);
  const id = Number(db.prepare("INSERT INTO users (email,name,password_hash,role) VALUES (?,?,?,'admin')").run(email, name, auth.hashPassword(b.password)).lastInsertRowid);
  if (b.appName) setSetting('app_name', str(b.appName, 60));
  const s = auth.createSession(id);
  ctx.setCookie(s); return { ok: true };
});

// --- auth ---
function publicUser(u) { return { id: u.id, email: u.email, name: u.name, role: u.role, mustChangePassword: !!u.must_change_password }; }
route('POST', '/api/auth/login', async (ctx) => {
  const b = await readJSON(ctx.req);
  const email = str(b.email, 200).toLowerCase(); const key = clientIp(ctx.req) + '|' + email;
  if (auth.throttled(key)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !u.active || !auth.verifyPassword(String(b.password || ''), u.password_hash)) { auth.recordFail(key); throw new HttpError(401, 'Incorrect email or password.'); }
  auth.clearFails(key);
  db.prepare("UPDATE users SET last_login_at=datetime('now') WHERE id=?").run(u.id);
  ctx.setCookie(auth.createSession(u.id));
  return { ok: true, user: publicUser(u) };
});
route('POST', '/api/auth/logout', (ctx) => { const t = parseCookies(ctx.req)[COOKIE]; if (t) auth.destroySession(t); ctx.clearCookie(); return { ok: true }; });
route('POST', '/api/me/password', async (ctx) => {
  const u = requireUser(ctx); const b = await readJSON(ctx.req);
  const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(u.id);
  if (!auth.verifyPassword(String(b.current || ''), row.password_hash)) throw bad('Current password is incorrect.');
  const err = auth.validatePassword(b.password); if (err) throw bad(err);
  db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(auth.hashPassword(b.password), u.id);
  return { ok: true };
});

// --- users (admin) ---
route('GET', '/api/users', (ctx) => {
  requireUser(ctx);
  const cols = ctx.user.role === 'admin' ? 'id,email,name,role,active,created_at,last_login_at' : 'id,name,role';
  return db.prepare(`SELECT ${cols} FROM users ORDER BY name`).all();
});
route('POST', '/api/users', async (ctx) => {
  requireAdmin(ctx); const b = await readJSON(ctx.req);
  const email = str(b.email, 200).toLowerCase(); const name = str(b.name, 120); const role = ['admin', 'editor', 'viewer'].includes(b.role) ? b.role : 'editor';
  if (!/^\S+@\S+\.\S+$/.test(email) || !name) throw bad('Name and a valid email are required.');
  const err = auth.validatePassword(b.password); if (err) throw bad(err);
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('A user with that email already exists.');
  const newId = Number(db.prepare('INSERT INTO users (email,name,password_hash,role,must_change_password) VALUES (?,?,?,?,1)').run(email, name, auth.hashPassword(b.password), role).lastInsertRowid);
  log(null, ctx.user, 'user', `${ctx.user.name} added user ${name} (${role})`);
  return { ok: true, id: newId };
});
route('PATCH', '/api/users/:id', async (ctx) => {
  requireAdmin(ctx); const b = await readJSON(ctx.req); const id = Number(ctx.params.id);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id); if (!u) throw new HttpError(404, 'User not found.');
  const role = b.role && ['admin', 'editor', 'viewer'].includes(b.role) ? b.role : u.role;
  const active = b.active == null ? u.active : (b.active ? 1 : 0);
  if (u.role === 'admin' && (role !== 'admin' || !active)) {
    const admins = db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1").get().n;
    if (admins <= 1) throw bad('You cannot remove the last active admin.');
  }
  db.prepare('UPDATE users SET role=?, active=?, name=? WHERE id=?').run(role, active, str(b.name, 120) || u.name, id);
  if (b.password) {
    const err = auth.validatePassword(b.password); if (err) throw bad(err);
    db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(auth.hashPassword(b.password), id);
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  return { ok: true };
});

// --- settings ---
route('PATCH', '/api/settings', async (ctx) => {
  requireAdmin(ctx); const b = await readJSON(ctx.req);
  if (b.appName != null) setSetting('app_name', str(b.appName, 60) || 'PM Hub');
  if (b.accent != null) { if (!/^#[0-9a-f]{6}$/i.test(b.accent)) throw bad('Accent must be a hex colour like #C8102E.'); setSetting('accent', b.accent); }
  broadcast({ kind: 'settings' });
  return { ok: true };
});

// --- programmes ---
route('GET', '/api/programmes', (ctx) => {
  const u = requireUser(ctx); const vis = visibleProgIds(u);
  return db.prepare(`SELECT p.*, 
     (SELECT COUNT(*) FROM items i WHERE i.programme_id=p.id) AS item_count,
     (SELECT COUNT(*) FROM workstreams w WHERE w.programme_id=p.id) AS ws_count,
     (SELECT COUNT(*) FROM programme_members m WHERE m.programme_id=p.id) AS member_count
     FROM programmes p ORDER BY archived, name`).all().filter(p => !vis || vis.has(p.id)).map(p => ({ ...p, access: progAccess(u, p.id) }));
});
const PROG_FIELDS = ['name', 'description', 'sponsor', 'manager', 'start_date', 'end_date', 'rag', 'archived', 'currency'];
function cleanProg(b, partial) {
  const o = {};
  for (const f of PROG_FIELDS) {
    if (!(f in b)) continue; let v = b[f];
    if (f === 'start_date' || f === 'end_date') v = normDate(v);
    else if (f === 'rag') v = normRag(v) || 'Green';
    else if (f === 'archived') v = v ? 1 : 0;
    else if (f === 'currency') { v = str(v, 10).toUpperCase() || 'GBP'; if (!/^[A-Z]{3}$/.test(v)) throw bad('Currency must be a 3-letter code such as GBP, USD, EUR or INR.'); }
    else v = str(v, f === 'description' ? 5000 : 200);
    o[f] = v;
  }
  if (!partial && !o.name) throw bad('Programme name is required.');
  if ('name' in o && !o.name) throw bad('Programme name is required.');
  return o;
}
route('POST', '/api/programmes', async (ctx) => {
  const u = requireEditor(ctx); const o = cleanProg(await readJSON(ctx.req), false);
  const keys = Object.keys(o);
  const id = Number(db.prepare(`INSERT INTO programmes (${keys.join(',')},created_by) VALUES (${keys.map(() => '?').join(',')},?)`).run(...keys.map(k => o[k]), u.id).lastInsertRowid);
  if (u.role !== 'admin') db.prepare("INSERT OR IGNORE INTO programme_members (programme_id,user_id,role,added_by) VALUES (?,?,'editor',?)").run(id, u.id, u.id); // creator can always edit
  log(id, u, 'create', `${u.name} created programme "${o.name}"`);
  broadcast({ kind: 'programmes', programmeId: id, by: u.name });
  return { id };
});
route('GET', '/api/programmes/:id', (ctx) => {
  requireUser(ctx); const p = getProgramme(ctx.params.id); const access = guard(ctx, p.id);
  const workstreams = db.prepare('SELECT * FROM workstreams WHERE programme_id=? ORDER BY sort, id').all(p.id);
  const items = db.prepare(`SELECT i.*, (SELECT COUNT(*) FROM comments c WHERE c.item_id=i.id) AS comment_count, u.name AS updated_by_name
     FROM items i LEFT JOIN users u ON u.id=i.updated_by WHERE i.programme_id=? ORDER BY COALESCE(i.due_date,'9999'), i.id`).all(p.id);
  const activity = db.prepare(`SELECT a.*, u.name AS user_name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.programme_id=? ORDER BY a.id DESC LIMIT 200`).all(p.id);
  const reports = db.prepare(`SELECT r.*, u.name AS created_by_name FROM status_reports r LEFT JOIN users u ON u.id=r.created_by WHERE r.programme_id=? ORDER BY r.period_end DESC, r.id DESC`).all(p.id);
  const budget = db.prepare(`SELECT b.*, u.name AS updated_by_name FROM budget_lines b LEFT JOIN users u ON u.id=b.updated_by WHERE b.programme_id=? ORDER BY b.workstream_id IS NULL, b.workstream_id, b.category, b.id`).all(p.id);
  const members = db.prepare(`SELECT m.user_id, m.role, u.name, u.email, u.role AS global_role, u.active FROM programme_members m JOIN users u ON u.id=m.user_id WHERE m.programme_id=? ORDER BY u.name`).all(p.id);
  return { programme: p, access, workstreams, items, activity, reports, budget, members };
});
route('PATCH', '/api/programmes/:id', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const b = await readJSON(ctx.req);
  checkVersion(p, b); const o = cleanProg(b, true); const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE programmes SET ${keys.map(k => k + '=?').join(',')}, updated_at=datetime('now'), version=version+1 WHERE id=?`).run(...keys.map(k => o[k]), p.id);
  log(p.id, u, 'update', `${u.name} updated programme details`);
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { ok: true };
});
route('DELETE', '/api/programmes/:id', (ctx) => {
  const u = requireAdmin(ctx); const p = getProgramme(ctx.params.id);
  db.prepare('DELETE FROM programmes WHERE id=?').run(p.id);
  log(null, u, 'delete', `${u.name} deleted programme "${p.name}"`);
  broadcast({ kind: 'programmes', programmeId: p.id, by: u.name, deleted: true });
  return { ok: true };
});

// --- workstreams ---
function cleanWs(b, partial) {
  const o = {};
  if ('name' in b) { o.name = str(b.name, 200); if (!o.name) throw bad('Workstream name is required.'); }
  if ('lead' in b) o.lead = str(b.lead, 200);
  if ('description' in b) o.description = str(b.description, 5000);
  if ('rag' in b) o.rag = normRag(b.rag) || 'Green';
  if ('sort' in b) o.sort = Number(b.sort) || 0;
  if (!partial && !o.name) throw bad('Workstream name is required.');
  return o;
}
route('POST', '/api/programmes/:id/workstreams', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const o = cleanWs(await readJSON(ctx.req), false);
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM workstreams WHERE programme_id=?').get(p.id).s;
  const keys = Object.keys(o);
  const id = Number(db.prepare(`INSERT INTO workstreams (programme_id,sort,${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})`).run(p.id, sort, ...keys.map(k => o[k])).lastInsertRowid);
  log(p.id, u, 'create', `${u.name} added workstream "${o.name}"`);
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { id };
});
route('PATCH', '/api/workstreams/:id', async (ctx) => {
  const u = requireEditor(ctx); const w = db.prepare('SELECT * FROM workstreams WHERE id=?').get(Number(ctx.params.id));
  if (!w) throw new HttpError(404, 'Workstream not found.'); guard(ctx, w.programme_id, 'edit');
  const b = await readJSON(ctx.req); checkVersion(w, b); const o = cleanWs(b, true); const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE workstreams SET ${keys.map(k => k + '=?').join(',')}, updated_at=datetime('now'), version=version+1 WHERE id=?`).run(...keys.map(k => o[k]), w.id);
  const changes = keys.filter(k => k !== 'sort' && o[k] !== w[k]).map(k => k === 'rag' ? `RAG ${w.rag}→${o.rag}` : k).join(', ');
  if (changes) log(w.programme_id, u, 'update', `${u.name} updated workstream "${o.name || w.name}" (${changes})`);
  broadcast({ kind: 'programme', programmeId: w.programme_id, by: u.name });
  return { ok: true };
});
route('DELETE', '/api/workstreams/:id', (ctx) => {
  const u = requireEditor(ctx); const w = db.prepare('SELECT * FROM workstreams WHERE id=?').get(Number(ctx.params.id));
  if (!w) throw new HttpError(404, 'Workstream not found.'); guard(ctx, w.programme_id, 'edit');
  db.prepare('DELETE FROM workstreams WHERE id=?').run(w.id);
  log(w.programme_id, u, 'delete', `${u.name} deleted workstream "${w.name}" (its items were kept, unassigned)`);
  broadcast({ kind: 'programme', programmeId: w.programme_id, by: u.name });
  return { ok: true };
});

// --- items (tasks, milestones, RAID) ---
route('POST', '/api/programmes/:id/items', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const o = cleanItem(await readJSON(ctx.req), false, p.id);
  if (isClosedStatus(o.type, o.status)) o.closed_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const keys = Object.keys(o);
  const id = Number(db.prepare(`INSERT INTO items (programme_id,created_by,updated_by,${keys.join(',')}) VALUES (?,?,?,${keys.map(() => '?').join(',')})`).run(p.id, u.id, u.id, ...keys.map(k => o[k])).lastInsertRowid);
  log(p.id, u, 'create', `${u.name} added ${o.type} "${o.title}"`);
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { id };
});
route('PATCH', '/api/items/:id', async (ctx) => {
  const u = requireEditor(ctx); const it = db.prepare('SELECT * FROM items WHERE id=?').get(Number(ctx.params.id));
  if (!it) throw new HttpError(404, 'Item not found.'); guard(ctx, it.programme_id, 'edit');
  const b = await readJSON(ctx.req); checkVersion(it, b); const o = cleanItem(b, true, it.programme_id);
  const nowClosed = isClosedStatus(o.type || it.type, o.status ?? it.status);
  const changedKeys = Object.keys(o);
  if (nowClosed && !it.closed_at) o.closed_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  else if (!nowClosed && it.closed_at) o.closed_at = null;
  const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE items SET ${keys.map(k => k + '=?').join(',')}, updated_by=?, updated_at=datetime('now'), version=version+1 WHERE id=?`).run(...keys.map(k => o[k]), u.id, it.id);
  const changed = changedKeys.filter(k => String(o[k] ?? '') !== String(it[k] ?? ''));
  if (changed.length) {
    const desc = changed.map(k => (k === 'status' || k === 'rag' || k === 'progress') ? `${k} ${it[k] || '—'}→${o[k] || '—'}` : k.replace('_', ' ')).join(', ');
    log(it.programme_id, u, 'update', `${u.name} updated ${it.type} "${o.title || it.title}": ${desc}`);
  }
  broadcast({ kind: 'programme', programmeId: it.programme_id, by: u.name });
  return { ok: true };
});
route('DELETE', '/api/items/:id', (ctx) => {
  const u = requireEditor(ctx); const it = db.prepare('SELECT * FROM items WHERE id=?').get(Number(ctx.params.id));
  if (!it) throw new HttpError(404, 'Item not found.'); guard(ctx, it.programme_id, 'edit');
  db.prepare('DELETE FROM items WHERE id=?').run(it.id);
  log(it.programme_id, u, 'delete', `${u.name} deleted ${it.type} "${it.title}"`);
  broadcast({ kind: 'programme', programmeId: it.programme_id, by: u.name });
  return { ok: true };
});

// --- comments ---
route('GET', '/api/items/:id/comments', (ctx) => {
  requireUser(ctx); const it = db.prepare('SELECT programme_id FROM items WHERE id=?').get(Number(ctx.params.id)); if (!it) throw new HttpError(404, 'Item not found.'); guard(ctx, it.programme_id);
  return db.prepare('SELECT c.*, u.name AS user_name FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.item_id=? ORDER BY c.id').all(Number(ctx.params.id));
});
route('POST', '/api/items/:id/comments', async (ctx) => {
  const u = requireUser(ctx); // viewers may comment
  const it = db.prepare('SELECT * FROM items WHERE id=?').get(Number(ctx.params.id)); if (!it) throw new HttpError(404, 'Item not found.'); guard(ctx, it.programme_id);
  const body = str((await readJSON(ctx.req)).body, 5000); if (!body) throw bad('Comment is empty.');
  db.prepare('INSERT INTO comments (item_id,user_id,body) VALUES (?,?,?)').run(it.id, u.id, body);
  log(it.programme_id, u, 'comment', `${u.name} commented on ${it.type} "${it.title}"`);
  broadcast({ kind: 'programme', programmeId: it.programme_id, by: u.name, itemId: it.id });
  return { ok: true };
});

// --- programme team & access ---
const MEMBER_ROLES = ['editor', 'viewer'];
route('GET', '/api/programmes/:id/members', (ctx) => {
  const p = getProgramme(ctx.params.id); const a = guard(ctx, p.id);
  const members = db.prepare(`SELECT m.user_id, m.role, m.added_at, u.name, u.email, u.role AS global_role, u.active FROM programme_members m JOIN users u ON u.id=m.user_id WHERE m.programme_id=? ORDER BY u.name`).all(p.id);
  const candidates = a === 'viewer' ? [] : db.prepare(`SELECT id, name, email, role FROM users WHERE active=1 AND role<>'admin' AND id NOT IN (SELECT user_id FROM programme_members WHERE programme_id=?) ORDER BY name`).all(p.id);
  return { members, candidates, admins: db.prepare("SELECT id, name FROM users WHERE role='admin' AND active=1 ORDER BY name").all() };
});
route('PUT', '/api/programmes/:id/members/:userId', async (ctx) => {
  const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'manage'); const me = ctx.user;
  const b = await readJSON(ctx.req); const role = MEMBER_ROLES.includes(b.role) ? b.role : 'viewer';
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(ctx.params.userId)); if (!u) throw new HttpError(404, 'User not found.');
  const prev = db.prepare('SELECT role FROM programme_members WHERE programme_id=? AND user_id=?').get(p.id, u.id);
  db.prepare(`INSERT INTO programme_members (programme_id,user_id,role,added_by) VALUES (?,?,?,?) ON CONFLICT(programme_id,user_id) DO UPDATE SET role=excluded.role`).run(p.id, u.id, role, me.id);
  log(p.id, me, 'access', prev ? `${me.name} changed ${u.name}'s access to ${role}` : `${me.name} gave ${u.name} ${role} access`);
  broadcast({ kind: 'access', programmeId: p.id, by: me.name });
  return { ok: true, note: u.role === 'viewer' && role === 'editor' ? `${u.name} has a Viewer account, so they can only view until an admin changes their account role.` : '' };
});
route('DELETE', '/api/programmes/:id/members/:userId', (ctx) => {
  const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'manage'); const me = ctx.user;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(ctx.params.userId)); if (!u) throw new HttpError(404, 'User not found.');
  if (u.id === me.id && me.role !== 'admin') throw bad('You cannot remove your own access. Ask another editor or an admin.');
  db.prepare('DELETE FROM programme_members WHERE programme_id=? AND user_id=?').run(p.id, u.id);
  log(p.id, me, 'access', `${me.name} removed ${u.name}'s access`);
  broadcast({ kind: 'access', programmeId: p.id, by: me.name });
  return { ok: true };
});
// admin: see and set one user's access to every programme in one go
route('GET', '/api/users/:id/access', (ctx) => {
  requireAdmin(ctx);
  return db.prepare(`SELECT p.id, p.name, p.archived, m.role FROM programmes p LEFT JOIN programme_members m ON m.programme_id=p.id AND m.user_id=? ORDER BY p.archived, p.name`).all(Number(ctx.params.id));
});
route('PUT', '/api/users/:id/access', async (ctx) => {
  const me = requireAdmin(ctx); const b = await readJSON(ctx.req);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(ctx.params.id)); if (!u) throw new HttpError(404, 'User not found.');
  const access = b.access && typeof b.access === 'object' ? b.access : {};
  tx(() => {
    for (const [pid, role] of Object.entries(access)) {
      if (!db.prepare('SELECT 1 FROM programmes WHERE id=?').get(Number(pid))) continue;
      if (!role) db.prepare('DELETE FROM programme_members WHERE programme_id=? AND user_id=?').run(Number(pid), u.id);
      else if (MEMBER_ROLES.includes(role)) db.prepare(`INSERT INTO programme_members (programme_id,user_id,role,added_by) VALUES (?,?,?,?) ON CONFLICT(programme_id,user_id) DO UPDATE SET role=excluded.role`).run(Number(pid), u.id, role, me.id);
    }
  });
  log(null, me, 'access', `${me.name} updated programme access for ${u.name}`);
  broadcast({ kind: 'access', by: me.name });
  return { ok: true };
});

// --- baselines (snapshot of planned dates, used for schedule variance) ---
route('POST', '/api/programmes/:id/baseline', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const b = await readJSON(ctx.req);
  const mode = ['set', 'missing', 'clear'].includes(b.mode) ? b.mode : 'set';
  let n;
  if (mode === 'clear') {
    n = db.prepare("UPDATE items SET baseline_start=NULL, baseline_due=NULL WHERE programme_id=?").run(p.id).changes;
    db.prepare('UPDATE programmes SET baseline_at=NULL WHERE id=?').run(p.id);
    log(p.id, u, 'baseline', `${u.name} cleared the schedule baseline`);
  } else {
    n = db.prepare(`UPDATE items SET baseline_start=start_date, baseline_due=due_date WHERE programme_id=? AND type IN ('task','milestone')
      ${mode === 'missing' ? 'AND baseline_due IS NULL AND baseline_start IS NULL' : ''} AND (start_date IS NOT NULL OR due_date IS NOT NULL)`).run(p.id).changes;
    db.prepare("UPDATE programmes SET baseline_at=datetime('now') WHERE id=?").run(p.id);
    log(p.id, u, 'baseline', `${u.name} ${mode === 'missing' ? 'added new items to' : 'set'} the schedule baseline (${n} items)`);
  }
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { ok: true, items: n };
});

// --- status reports (weekly / monthly snapshots) ---
const REPORT_FIELDS = ['period_end', 'rag', 'summary', 'achievements', 'next_steps', 'escalations', 'metrics'];
function cleanReport(b, partial) {
  const o = {};
  for (const f of REPORT_FIELDS) {
    if (!(f in b)) continue; let v = b[f];
    if (f === 'period_end') { v = normDate(v); if (!v) throw bad('Reporting date is required.'); }
    else if (f === 'rag') v = normRag(v) || 'Green';
    else if (f === 'metrics') { v = typeof v === 'string' ? v : JSON.stringify(v || {}); if (v.length > 20000) throw bad('Metrics too large.'); try { JSON.parse(v); } catch { throw bad('Metrics must be JSON.'); } }
    else v = str(v, 10000);
    o[f] = v;
  }
  if (!partial && !o.period_end) throw bad('Reporting date is required.');
  return o;
}
route('POST', '/api/programmes/:id/reports', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const o = cleanReport(await readJSON(ctx.req), false);
  const keys = Object.keys(o);
  const id = Number(db.prepare(`INSERT INTO status_reports (programme_id,created_by,${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})`).run(p.id, u.id, ...keys.map(k => o[k])).lastInsertRowid);
  log(p.id, u, 'report', `${u.name} published the status report for ${o.period_end} (${o.rag || 'Green'})`);
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { id };
});
route('PATCH', '/api/reports/:id', async (ctx) => {
  const u = requireEditor(ctx); const r = db.prepare('SELECT * FROM status_reports WHERE id=?').get(Number(ctx.params.id));
  if (!r) throw new HttpError(404, 'Report not found.'); guard(ctx, r.programme_id, 'edit');
  const b = await readJSON(ctx.req); checkVersion(r, b); const o = cleanReport(b, true); const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE status_reports SET ${keys.map(k => k + '=?').join(',')}, updated_at=datetime('now'), version=version+1 WHERE id=?`).run(...keys.map(k => o[k]), r.id);
  log(r.programme_id, u, 'report', `${u.name} edited the status report for ${o.period_end || r.period_end}`);
  broadcast({ kind: 'programme', programmeId: r.programme_id, by: u.name });
  return { ok: true };
});
route('DELETE', '/api/reports/:id', (ctx) => {
  const u = requireEditor(ctx); const r = db.prepare('SELECT * FROM status_reports WHERE id=?').get(Number(ctx.params.id));
  if (!r) throw new HttpError(404, 'Report not found.'); guard(ctx, r.programme_id, 'edit');
  db.prepare('DELETE FROM status_reports WHERE id=?').run(r.id);
  log(r.programme_id, u, 'delete', `${u.name} deleted the status report for ${r.period_end}`);
  broadcast({ kind: 'programme', programmeId: r.programme_id, by: u.name });
  return { ok: true };
});

// --- financials (budget lines) ---
const BUDGET_FIELDS = ['workstream_id', 'category', 'description', 'owner', 'budget', 'forecast', 'actual', 'notes'];
function money(v) { if (v === '' || v == null) return 0; const c = String(v).replace(/[^0-9.\-]/g, ''); const n = c === '' ? NaN : Number(c); if (!Number.isFinite(n)) throw bad(`"${v}" is not a number.`); return Math.round(n * 100) / 100; }
function cleanBudget(b, partial, programmeId) {
  const o = {};
  for (const f of BUDGET_FIELDS) {
    if (!(f in b)) continue; let v = b[f];
    if (f === 'workstream_id') { if (v === '' || v == null) v = null; else { v = Number(v); if (!db.prepare('SELECT 1 FROM workstreams WHERE id=? AND programme_id=?').get(v, programmeId)) throw bad('Workstream not in this programme.'); } }
    else if (f === 'budget' || f === 'forecast' || f === 'actual') v = money(v);
    else v = str(v, f === 'notes' ? 5000 : 200);
    o[f] = v;
  }
  if ('description' in o && !o.description) throw bad('Description is required.');
  if (!partial && !o.description) throw bad('Description is required.');
  return o;
}
route('POST', '/api/programmes/:id/budget', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit'); const o = cleanBudget(await readJSON(ctx.req), false, p.id);
  const keys = Object.keys(o);
  const id = Number(db.prepare(`INSERT INTO budget_lines (programme_id,updated_by,${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})`).run(p.id, u.id, ...keys.map(k => o[k])).lastInsertRowid);
  log(p.id, u, 'create', `${u.name} added budget line "${o.description}"`);
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { id };
});
route('PATCH', '/api/budget/:id', async (ctx) => {
  const u = requireEditor(ctx); const r = db.prepare('SELECT * FROM budget_lines WHERE id=?').get(Number(ctx.params.id));
  if (!r) throw new HttpError(404, 'Budget line not found.'); guard(ctx, r.programme_id, 'edit');
  const b = await readJSON(ctx.req); checkVersion(r, b); const o = cleanBudget(b, true, r.programme_id); const keys = Object.keys(o);
  if (keys.length) db.prepare(`UPDATE budget_lines SET ${keys.map(k => k + '=?').join(',')}, updated_by=?, updated_at=datetime('now'), version=version+1 WHERE id=?`).run(...keys.map(k => o[k]), u.id, r.id);
  const ch = ['budget', 'forecast', 'actual'].filter(k => k in o && o[k] !== r[k]).map(k => `${k} ${r[k]}→${o[k]}`).join(', ');
  log(r.programme_id, u, 'update', `${u.name} updated budget line "${o.description || r.description}"${ch ? ': ' + ch : ''}`);
  broadcast({ kind: 'programme', programmeId: r.programme_id, by: u.name });
  return { ok: true };
});
route('DELETE', '/api/budget/:id', (ctx) => {
  const u = requireEditor(ctx); const r = db.prepare('SELECT * FROM budget_lines WHERE id=?').get(Number(ctx.params.id));
  if (!r) throw new HttpError(404, 'Budget line not found.'); guard(ctx, r.programme_id, 'edit');
  db.prepare('DELETE FROM budget_lines WHERE id=?').run(r.id);
  log(r.programme_id, u, 'delete', `${u.name} deleted budget line "${r.description}"`);
  broadcast({ kind: 'programme', programmeId: r.programme_id, by: u.name });
  return { ok: true };
});
route('GET', '/api/programmes/:id/budget.csv', (ctx) => {
  requireUser(ctx); const p = getProgramme(ctx.params.id); const access = guard(ctx, p.id);
  const wsName = Object.fromEntries(db.prepare('SELECT id,name FROM workstreams WHERE programme_id=?').all(p.id).map(w => [w.id, w.name]));
  const rows = [['Workstream', 'Category', 'Description', 'Owner', `Budget (${p.currency || 'GBP'})`, 'Forecast', 'Actual', 'Variance (Budget - Forecast)', 'Notes']];
  for (const b of db.prepare('SELECT * FROM budget_lines WHERE programme_id=? ORDER BY workstream_id, category, id').all(p.id))
    rows.push([wsName[b.workstream_id] || '', b.category, b.description, b.owner, b.budget, b.forecast, b.actual, Math.round((b.budget - b.forecast) * 100) / 100, b.notes]);
  const safe = p.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'programme';
  return { __raw: toCSV(rows), type: 'text/csv; charset=utf-8', filename: `${safe}-financials-${new Date().toISOString().slice(0, 10)}.csv` };
});

// --- portfolio (cross-programme dashboard) & my work ---
route('GET', '/api/portfolio', (ctx) => {
  const u = requireUser(ctx); const vis = visibleProgIds(u);
  const progs = db.prepare('SELECT * FROM programmes WHERE archived=0 ORDER BY name').all().filter(p => !vis || vis.has(p.id));
  const wsQ = db.prepare('SELECT id,programme_id,name,lead,rag FROM workstreams WHERE programme_id=? ORDER BY sort,id');
  const itQ = db.prepare(`SELECT id,programme_id,workstream_id,type,title,owner,status,rag,priority,start_date,due_date,progress,impact,likelihood,updated_at,created_at,closed_at,baseline_due
     FROM items WHERE programme_id=?`);
  const bQ = db.prepare('SELECT COALESCE(SUM(budget),0) budget, COALESCE(SUM(forecast),0) forecast, COALESCE(SUM(actual),0) actual FROM budget_lines WHERE programme_id=?');
  const rQ = db.prepare('SELECT period_end, rag, summary FROM status_reports WHERE programme_id=? ORDER BY period_end DESC, id DESC LIMIT 6');
  return progs.map(p => ({ programme: p, workstreams: wsQ.all(p.id), items: itQ.all(p.id), budget: bQ.get(p.id), reports: rQ.all(p.id) }));
});
route('GET', '/api/my-work', (ctx) => {
  const u = requireUser(ctx);
  return db.prepare(`SELECT i.*, p.name AS programme_name, w.name AS workstream_name FROM items i
     JOIN programmes p ON p.id=i.programme_id LEFT JOIN workstreams w ON w.id=i.workstream_id
     WHERE p.archived=0 AND (? = 'admin' OR EXISTS (SELECT 1 FROM programme_members m WHERE m.programme_id=p.id AND m.user_id=?)) AND (lower(trim(i.owner))=lower(?) OR lower(trim(i.owner))=lower(?))
       AND (i.closed_at IS NULL OR i.closed_at >= datetime('now','-14 days'))
     ORDER BY COALESCE(i.due_date,'9999'), i.id`).all(u.role, u.id, u.name.trim(), u.email.trim());
});

// --- import / export ---
const CSV_HEADERS = ['Type', 'Workstream', 'Title', 'Description', 'Owner', 'Status', 'RAG', 'Priority', 'Start Date', 'Due Date', 'Progress %', 'Impact', 'Likelihood', 'Notes / Mitigation', 'Depends On Workstream'];
const HEADER_MAP = { 'depends on workstream': 'depends_on', 'depends on': 'depends_on', 'type': 'type', 'workstream': 'workstream', 'title': 'title', 'name': 'title', 'description': 'description', 'owner': 'owner', 'lead': 'owner', 'status': 'status', 'rag': 'rag', 'priority': 'priority', 'start date': 'start_date', 'start': 'start_date', 'due date': 'due_date', 'due': 'due_date', 'end date': 'due_date', 'progress %': 'progress', 'progress': 'progress', 'impact': 'impact', 'likelihood': 'likelihood', 'notes / mitigation': 'notes', 'notes': 'notes', 'mitigation': 'notes' };

route('GET', '/api/template.csv', () => {
  const body = fs.readFileSync(TEMPLATE_FILE);
  return { __raw: body, type: 'text/csv; charset=utf-8', filename: 'pm-hub-import-template.csv' };
});
route('GET', '/api/programmes/:id/export.csv', (ctx) => {
  requireUser(ctx); const p = getProgramme(ctx.params.id); const access = guard(ctx, p.id);
  const ws = db.prepare('SELECT * FROM workstreams WHERE programme_id=? ORDER BY sort,id').all(p.id);
  const wsName = Object.fromEntries(ws.map(w => [w.id, w.name]));
  const rows = [CSV_HEADERS];
  for (const w of ws) rows.push(['Workstream', '', w.name, w.description, w.lead, '', w.rag, '', '', '', '', '', '', '', '']);
  for (const i of db.prepare(`SELECT * FROM items WHERE programme_id=? ORDER BY type, COALESCE(due_date,'9999'), id`).all(p.id))
    rows.push([i.type[0].toUpperCase() + i.type.slice(1), wsName[i.workstream_id] || '', i.title, i.description, i.owner, i.status, i.rag, i.priority, i.start_date || '', i.due_date || '', i.progress, i.impact, i.likelihood, i.notes, wsName[i.depends_on_ws_id] || '']);
  const safe = p.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'programme';
  return { __raw: toCSV(rows), type: 'text/csv; charset=utf-8', filename: `${safe}-export-${new Date().toISOString().slice(0, 10)}.csv` };
});
route('POST', '/api/programmes/:id/import', async (ctx) => {
  const u = requireEditor(ctx); const p = getProgramme(ctx.params.id); guard(ctx, p.id, 'edit');
  const rows = parseCSV(await readBody(ctx.req));
  if (rows.length < 2) throw bad('The file has no data rows. Use the template and keep the header row.');
  const header = rows[0].map(h => HEADER_MAP[String(h).trim().toLowerCase()] || null);
  if (!header.includes('type') || !header.includes('title')) throw bad('Header row must include at least "Type" and "Title" columns (download the template).');
  const errors = []; const counts = {};
  tx(() => {
    const wsByName = new Map(db.prepare('SELECT id,name FROM workstreams WHERE programme_id=?').all(p.id).map(w => [w.name.toLowerCase(), w.id]));
    const ensureWs = (name, extra = {}) => {
      const key = name.toLowerCase();
      if (wsByName.has(key)) {
        const id = wsByName.get(key);
        if (Object.keys(extra).length) db.prepare('UPDATE workstreams SET lead=COALESCE(NULLIF(?,\'\'),lead), rag=COALESCE(NULLIF(?,\'\'),rag), description=COALESCE(NULLIF(?,\'\'),description), version=version+1 WHERE id=?').run(extra.lead || '', extra.rag || '', extra.description || '', id);
        return id;
      }
      const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM workstreams WHERE programme_id=?').get(p.id).s;
      const id = Number(db.prepare('INSERT INTO workstreams (programme_id,name,lead,rag,description,sort) VALUES (?,?,?,?,?,?)').run(p.id, name, extra.lead || '', extra.rag || 'Green', extra.description || '', sort).lastInsertRowid);
      wsByName.set(key, id); counts.workstream = (counts.workstream || 0) + 1; return id;
    };
    rows.slice(1).forEach((r, idx) => {
      const line = idx + 2; const rec = {};
      header.forEach((k, i) => { if (k) rec[k] = r[i] ?? ''; });
      const type = str(rec.type, 30).toLowerCase();
      if (type.startsWith('#') || type === '') return; // comment / blank
      try {
        if (type === 'workstream') {
          if (!str(rec.title)) throw bad('Workstream title is empty.');
          ensureWs(str(rec.title, 200), { lead: str(rec.owner, 200), rag: normRag(rec.rag), description: str(rec.description, 5000) });
          return;
        }
        const t = ITEM_TYPES.find(x => x === type || x + 's' === type);
        if (!t) throw bad(`Unknown Type "${rec.type}".`);
        const wsId = str(rec.workstream) ? ensureWs(str(rec.workstream, 200)) : null;
        const depId = str(rec.depends_on) ? ensureWs(str(rec.depends_on, 200)) : '';
        const o = cleanItem({ ...rec, type: t, workstream_id: wsId ?? '', depends_on_ws_id: depId, progress: String(rec.progress || '').replace('%', '') }, false, p.id);
        if (isClosedStatus(o.type, o.status)) o.closed_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const keys = Object.keys(o);
        db.prepare(`INSERT INTO items (programme_id,created_by,updated_by,${keys.join(',')}) VALUES (?,?,?,${keys.map(() => '?').join(',')})`).run(p.id, u.id, u.id, ...keys.map(k => o[k]));
        counts[t] = (counts[t] || 0) + 1;
      } catch (e) { errors.push(`Row ${line}: ${e.message}`); }
    });
  });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  log(p.id, u, 'import', `${u.name} imported ${total} records from a file` + (errors.length ? ` (${errors.length} rows skipped)` : ''));
  broadcast({ kind: 'programme', programmeId: p.id, by: u.name });
  return { imported: counts, total, errors };
});

// --- live events ---
route('GET', '/api/events', (ctx) => {
  requireUser(ctx);
  ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  ctx.res.write('retry: 4000\n\n');
  ctx.res.token = parseCookies(ctx.req)[COOKIE];
  clients.add(ctx.res);
  ctx.req.on('close', () => clients.delete(ctx.res));
  return { __stream: true };
});

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA fallback
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300', ...securityHeaders() });
    res.end(data);
  });
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  // CSRF defence: state-changing API calls must come from our own front-end.
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'pmhub') return send(res, 403, { error: 'Missing request header.' });

  const token = parseCookies(req)[COOKIE];
  const ctx = {
    req, res, url, params: {}, user: auth.getSessionUser(token),
    cookies: [],
    setCookie(s) { this.cookies.push(`${COOKIE}=${s.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.SESSION_DAYS * 86400}${isHttps(req) ? '; Secure' : ''}`); },
    clearCookie() { this.cookies.push(`${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`); }
  };
  try {
    const r = routes.find(r => r.method === req.method && r.re.test(pathname));
    if (!r) throw new HttpError(404, 'Not found.');
    const m = pathname.match(r.re); r.keys.forEach((k, i) => ctx.params[k] = decodeURIComponent(m[i + 1]));
    const out = await r.handler(ctx);
    if (out && out.__stream) return;
    const headers = ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {};
    if (out && out.__raw) return send(res, 200, out.__raw, { ...headers, 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    send(res, 200, out ?? { ok: true }, { ...headers, 'Cache-Control': 'no-store' });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    send(res, status, { error: status === 500 ? 'Unexpected server error.' : e.message }, ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {});
  }
});

server.listen(PORT, HOST, () => {
  console.log(`PM Hub v${pkg.version} running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { console.log('Shutting down…'); for (const c of clients) c.end(); server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); });

module.exports = server;
