'use strict';
// Usage: node scripts/backup.js [target-folder]
// Writes a consistent, point-in-time copy of the database while the app keeps running.
const path = require('node:path'); const fs = require('node:fs');
const { db, DATA_DIR } = require('../lib/db');
const dir = path.resolve(process.argv[2] || path.join(DATA_DIR, 'backups'));
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `pmhub-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
console.log('Backup written to', file);
