import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { canonicalTimeZone } from '../../dates.ts';
import { foldCase, searchKey } from '../../text.ts';
import * as schema from './schema.ts';

export type DB = BetterSQLite3Database<typeof schema>;

let instance: DB | undefined;

/**
 * Opens the database file at `path`, applies any new migrations from ./drizzle, and makes the
 * database available through `db()`. Called once when the server starts, and by tests.
 */
export function openDb(path: string): DB {
	const sqlite = new Database(path);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('busy_timeout = 5000');
	sqlite.pragma('synchronous = NORMAL');
	migrate(sqlite, 'drizzle');
	instance = drizzle(sqlite, { schema });
	return instance;
}

export function db(): DB {
	if (!instance) throw new Error('The database has not been opened');
	return instance;
}

/**
 * Runs `fn` in a transaction that takes the write lock when it begins. A transaction that reads
 * before it writes would otherwise fail at once (SQLITE_BUSY_SNAPSHOT) if another connection
 * wrote in between, such as the next app container during a deploy. This one waits its turn.
 */
export function transaction<T>(fn: () => T): T {
	return db().transaction(fn, { behavior: 'immediate' });
}

// SQLite takes at most 32,766 values in one statement. The widest table has 18 columns, and
// 1,000 rows of it come to 18,000.
const ROWS_PER_INSERT = 1_000;

/** The rows in groups small enough for one INSERT each, for adding many at once (MEA-89). */
export function insertBatches<T>(rows: T[]): T[][] {
	const batches: T[][] = [];
	for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
		batches.push(rows.slice(start, start + ROWS_PER_INSERT));
	}
	return batches;
}

/**
 * Applies each migration in `folder` that the database hasn't recorded, in the journal's order,
 * in one transaction (4.4, MEA-227). A migration is known by when it was created, so one merged
 * after a newer one still applies. The transaction takes the write lock before it reads what's
 * recorded, so a second process starting at the same time waits, then finds nothing to do. A
 * recorded migration whose file has changed since stops it with an error naming the migration.
 * Foreign keys are checked before it commits, so a migration that breaks them rolls back instead
 * of being recorded. A table a migration rebuilds still never gives a deleted row's id again.
 * Keeps the same bookkeeping table as Drizzle's own migrator. Registers fold() first, so
 * migrations and the app's queries match names the same way, and canonical_time_zone(), so
 * migrations name time zones as the app saves them. A database file that already has data is
 * copied before any migration changes it.
 */
export function migrate(sqlite: Database.Database, folder: string): void {
	// SQLite's lower() only folds A-Z, so name matching and search use this instead. It is used
	// in queries and migrations only, never in the schema, so other tools can still read and write
	// the file.
	sqlite.function('fold', { deterministic: true }, (value: unknown) =>
		typeof value === 'string' ? foldCase(value) : value
	);
	sqlite.function('search_key', { deterministic: true }, (value: unknown) =>
		typeof value === 'string' ? searchKey(value) : value
	);
	// Used in migrations only, and likewise never in the schema (section 5, MEA-272).
	sqlite.function('canonical_time_zone', { deterministic: true }, canonicalTimeZone);
	sqlite.exec(
		'CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)'
	);
	const migrations = readMigrations(folder);

	// Rebuilding a table needs foreign keys off, and SQLite ignores that pragma inside a
	// transaction, so it's set around it.
	sqlite.pragma('foreign_keys = OFF');
	try {
		// Immediate, so it holds the write lock before it reads what's recorded.
		sqlite
			.transaction(() => {
				const recorded = recordedHashes(sqlite);
				checkUnchanged(migrations, recorded);
				const pending = migrations.filter(({ createdAt }) => !recorded.has(createdAt));
				if (pending.length === 0) return;
				// A new database has nothing to keep yet, and one in memory is gone when it closes.
				if (recorded.size > 0 && !sqlite.memory) copyBeforeMigrating(sqlite.name);
				apply(sqlite, pending);
			})
			.immediate();
	} finally {
		sqlite.pragma('foreign_keys = ON');
	}
}

type Migration = { tag: string; createdAt: number; hash: string; statements: string[] };

/**
 * The migrations in `folder`, in the journal's order. Each is known by the time drizzle-kit
 * created it, which the database records as created_at, and has the hash Drizzle's own migrator
 * records: the SHA-256 of its file.
 */
function readMigrations(folder: string): Migration[] {
	const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
		entries: { tag: string; when: number }[];
	};
	return journal.entries.map(({ tag, when }) => {
		const sql = readFileSync(join(folder, `${tag}.sql`), 'utf8');
		return {
			tag,
			createdAt: when,
			hash: createHash('sha256').update(sql).digest('hex'),
			statements: sql.split('--> statement-breakpoint')
		};
	});
}

/** The hash of each migration the database has applied, by its created_at. */
function recordedHashes(sqlite: Database.Database): Map<number, string> {
	const rows = sqlite.prepare('SELECT created_at, hash FROM "__drizzle_migrations"').all() as {
		created_at: number;
		hash: string;
	}[];
	return new Map(rows.map((row) => [row.created_at, row.hash]));
}

/**
 * Throws for a migration the database applied whose file has changed since, as the change would
 * never reach the database. A fix to a migration that has run goes in a new one (4.4).
 */
function checkUnchanged(migrations: Migration[], recorded: Map<number, string>): void {
	for (const { tag, createdAt, hash } of migrations) {
		const applied = recorded.get(createdAt);
		if (applied !== undefined && applied !== hash) {
			throw new Error(`Migration ${tag} has changed since this database applied it`);
		}
	}
}

/** Applies and records each of `pending` in turn. */
function apply(sqlite: Database.Database, pending: Migration[]): void {
	const given = highestIds(sqlite);
	for (const migration of pending) {
		for (const statement of migration.statements) sqlite.exec(statement);
		sqlite
			.prepare('INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)')
			.run(migration.hash, migration.createdAt);
	}
	keepHighestIds(sqlite, given);
	const violations = sqlite.pragma('foreign_key_check') as unknown[];
	if (violations.length > 0) {
		throw new Error(`Foreign key violations after migrating: ${JSON.stringify(violations)}`);
	}
}

/**
 * Copies the database into backups/pre-migrate-<time>/ beside it, so a release can be rolled back
 * past its migrations without going back to the last nightly backup (4.4, README "Rolling back").
 * migrate() calls it holding the write lock, so the copy is the database just as the migrations
 * find it. VACUUM INTO can't run inside that transaction, so a second connection makes the copy.
 * It only reads, so the lock doesn't stop it, and the old version, still running during a deploy,
 * goes on reading meanwhile, while its saves wait (busy_timeout). The copy is made in a partial-
 * folder and moved into place once complete, so a pre-migrate folder always holds a whole copy. A
 * failed copy throws, so nothing is migrated without one, and the next nightly backup removes the
 * partial- folder it leaves.
 */
function copyBeforeMigrating(path: string): void {
	const backups = join(dirname(path), 'backups');
	// UTC, with - for :, which Windows doesn't allow in a name: 2026-11-08T17-56-00Z.
	const time = `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}Z`;
	const partial = join(backups, `partial-pre-migrate-${time}`);
	mkdirSync(partial, { recursive: true });
	const reader = new Database(path, { fileMustExist: true });
	try {
		reader.prepare('VACUUM INTO ?').run(join(partial, basename(path)));
	} finally {
		reader.close();
	}
	renameSync(partial, join(backups, `pre-migrate-${time}`));
}

type HighestId = { name: string; seq: number };

/** The highest id each AUTOINCREMENT table has ever given, as SQLite records it. */
function highestIds(sqlite: Database.Database): HighestId[] {
	const recorded = sqlite
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")
		.get();
	if (!recorded) return [];
	return sqlite.prepare('SELECT name, seq FROM sqlite_sequence').all() as HighestId[];
}

/**
 * Rebuilding a table, as drizzle-kit does to change one, leaves SQLite's record of its highest id
 * at the highest row copied, or gone when none was. A deleted row's id could then be given again,
 * and a page that still shows that row would reach the new one (6.11, 6.12). This puts back the
 * highest id each table had given.
 */
function keepHighestIds(sqlite: Database.Database, given: HighestId[]): void {
	for (const { name, seq } of given) {
		const raised = sqlite
			.prepare('UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?')
			.run(seq, name);
		if (raised.changes === 0) {
			sqlite.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(name, seq);
		}
	}
}
