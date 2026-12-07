// Shared helpers for writing straight into the screenshot server's database, as tests/e2e/fixtures.ts does.
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire('/home/user/meals/package.json');
const Database = require('better-sqlite3');

export const BASE = 'http://localhost:4173';
export function open() {
	const db = new Database('/tmp/uidata/meals.db');
	db.pragma('busy_timeout = 5000');
	db.pragma('foreign_keys = ON');
	return db;
}
export function newSession(db, userId) {
	const token = randomBytes(20).toString('base64url');
	const id = createHash('sha256').update(token).digest('hex');
	db.prepare('insert into sessions (id, user_id, expires_at) values (?, ?, ?)').run(id, userId, Date.now() + 30 * 864e5);
	return token;
}
