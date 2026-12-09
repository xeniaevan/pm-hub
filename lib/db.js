'use strict';
// Database layer – uses Node's built-in SQLite (no npm install required).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'pmhub.sqlite');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// ---- Schema migrations (append new steps to the end, never edit old ones) ----
const MIGRATIONS = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('admin','editor','viewer')),
     active INTEGER NOT NULL DEFAULT 1,
     must_change_password INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     last_login_at TEXT
   );
   CREATE TABLE sessions (
     token TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
   CREATE TABLE programmes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     description TEXT DEFAULT '',
     sponsor TEXT DEFAULT '',
     manager TEXT DEFAULT '',
     start_date TEXT, end_date TEXT,
     rag TEXT DEFAULT 'Green',
     archived INTEGER NOT NULL DEFAULT 0,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     version INTEGER NOT NULL DEFAULT 1
   );
   CREATE TABLE workstreams (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     programme_id INTEGER NOT NULL REFERENCES programmes(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     lead TEXT DEFAULT '',
     rag TEXT DEFAULT 'Green',
     description TEXT DEFAULT '',
     sort INTEGER NOT NULL DEFAULT 0,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     version INTEGER NOT NULL DEFAULT 1
   );
   CREATE TABLE items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     programme_id INTEGER NOT NULL REFERENCES programmes(id) ON DELETE CASCADE,
     workstream_id INTEGER REFERENCES workstreams(id) ON DELETE SET NULL,
     type TEXT NOT NULL CHECK (type IN ('task','milestone','risk','issue','action','decision','dependency')),
     title TEXT NOT NULL,
     description TEXT DEFAULT '',
     owner TEXT DEFAULT '',
     status TEXT DEFAULT 'Not started',
     rag TEXT DEFAULT '',
     priority TEXT DEFAULT 'Medium',
     start_date TEXT, due_date TEXT,
     progress INTEGER DEFAULT 0,
     impact TEXT DEFAULT '', likelihood TEXT DEFAULT '',
     notes TEXT DEFAULT '',
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     version INTEGER NOT NULL DEFAULT 1
   );
   CREATE INDEX idx_items_prog ON items(programme_id, type);
   CREATE TABLE comments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     programme_id INTEGER REFERENCES programmes(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     action TEXT NOT NULL,
     summary TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX idx_activity_prog ON activity(programme_id, id);`,
  // v1.1.0 – dependencies can point at the workstream they rely on (drives the "Who depends on whom" chart)
  `ALTER TABLE items ADD COLUMN depends_on_ws_id INTEGER REFERENCES workstreams(id) ON DELETE SET NULL;`,
  // v1.2.0 – baselines, completion dates (burn-up), status reports, financials
  `ALTER TABLE items ADD COLUMN baseline_start TEXT;
   ALTER TABLE items ADD COLUMN baseline_due TEXT;
   ALTER TABLE items ADD COLUMN closed_at TEXT;
   ALTER TABLE programmes ADD COLUMN baseline_at TEXT;
   ALTER TABLE programmes ADD COLUMN currency TEXT DEFAULT 'GBP';
   UPDATE items SET closed_at = updated_at WHERE
     (type IN ('task','action') AND status='Done') OR (type='milestone' AND status IN ('Achieved','Missed')) OR
     (type='risk' AND status='Closed') OR (type='issue' AND status='Resolved') OR
     (type='decision' AND status IN ('Agreed','Rejected')) OR (type='dependency' AND status='Met');
   CREATE TABLE status_reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     programme_id INTEGER NOT NULL REFERENCES programmes(id) ON DELETE CASCADE,
     period_end TEXT NOT NULL,
     rag TEXT NOT NULL DEFAULT 'Green',
     summary TEXT DEFAULT '', achievements TEXT DEFAULT '', next_steps TEXT DEFAULT '', escalations TEXT DEFAULT '',
     metrics TEXT DEFAULT '{}',
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     version INTEGER NOT NULL DEFAULT 1
   );
   CREATE INDEX idx_reports_prog ON status_reports(programme_id, period_end);
   CREATE TABLE budget_lines (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     programme_id INTEGER NOT NULL REFERENCES programmes(id) ON DELETE CASCADE,
     workstream_id INTEGER REFERENCES workstreams(id) ON DELETE SET NULL,
     category TEXT DEFAULT 'Other', description TEXT NOT NULL, owner TEXT DEFAULT '',
     budget REAL NOT NULL DEFAULT 0, forecast REAL NOT NULL DEFAULT 0, actual REAL NOT NULL DEFAULT 0,
     notes TEXT DEFAULT '',
     updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     version INTEGER NOT NULL DEFAULT 1
   );
   CREATE INDEX idx_budget_prog ON budget_lines(programme_id);`,
  // v1.3.0 – per-programme access. Existing users keep seeing everything they saw before (added with their current role).
  `CREATE TABLE programme_members (
     programme_id INTEGER NOT NULL REFERENCES programmes(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('editor','viewer')),
     added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     added_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (programme_id, user_id)
   );
   CREATE INDEX idx_members_user ON programme_members(user_id);
   INSERT INTO programme_members (programme_id, user_id, role)
     SELECT p.id, u.id, CASE WHEN u.role='viewer' THEN 'viewer' ELSE 'editor' END FROM programmes p CROSS JOIN users u WHERE u.role <> 'admin';`
];

db.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
let current = db.prepare('SELECT v FROM schema_version').get();
if (!current) { db.prepare('INSERT INTO schema_version (v) VALUES (0)').run(); current = { v: 0 }; }
for (let i = current.v; i < MIGRATIONS.length; i++) {
  db.exec('BEGIN');
  try {
    db.exec(MIGRATIONS[i]);
    db.prepare('UPDATE schema_version SET v = ?').run(i + 1);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { db, tx, DB_PATH, DATA_DIR };
