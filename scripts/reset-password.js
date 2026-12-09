'use strict';
// Usage: node scripts/reset-password.js user@company.com "NewPassword123" [--admin]
// Resets a password from the server console (e.g. if every admin is locked out).
const { db } = require('../lib/db');
const auth = require('../lib/auth');
const [email, pw, flag] = process.argv.slice(2);
if (!email || !pw) { console.error('Usage: node scripts/reset-password.js <email> <new-password> [--admin]'); process.exit(1); }
const err = auth.validatePassword(pw); if (err) { console.error(err); process.exit(1); }
const u = db.prepare('SELECT id FROM users WHERE email=?').get(email.toLowerCase());
if (!u) { console.error('No user with that email.'); process.exit(1); }
db.prepare('UPDATE users SET password_hash=?, active=1, must_change_password=1' + (flag === '--admin' ? ", role='admin'" : '') + ' WHERE id=?').run(auth.hashPassword(pw), u.id);
console.log('Password reset. The user will be asked to choose a new one at next sign-in.');
