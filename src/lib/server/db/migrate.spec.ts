import { execFile } from 'node:child_process';
import {
	appendFileSync,
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrate } from './index.ts';

/**
 * A copy of ./drizzle with these migrations appended in order, each created `after` ms after the
 * newest one in ./drizzle.
 */
function foldersWith(...migrations: { sql: string; after: number }[]): string {
	const folder = mkdtempSync(join(tmpdir(), 'meals-migrations-'));
	cpSync('drizzle', folder, { recursive: true });
	const journalPath = join(folder, 'meta', '_journal.json');
	const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
	const last = journal.entries.at(-1);
	for (const [index, { sql, after }] of migrations.entries()) {
		const tag = `${9990 + index}_extra`;
		journal.entries.push({ ...last, idx: last.idx + 1 + index, when: last.when + after, tag });
		writeFileSync(join(folder, `${tag}.sql`), sql);
	}
	writeFileSync(journalPath, JSON.stringify(journal));
	return folder;
}

/** A copy of ./drizzle that stops just before the migration tagged `tag`. */
function foldersBefore(tag: string): string {
	const folder = mkdtempSync(join(tmpdir(), 'meals-migrations-'));
	cpSync('drizzle', folder, { recursive: true });
	const journalPath = join(folder, 'meta', '_journal.json');
	const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
	const index = journal.entries.findIndex((entry: { tag: string }) => entry.tag === tag);
	if (index === -1) throw new Error(`No migration tagged ${tag}`);
	journal.entries = journal.entries.slice(0, index);
	writeFileSync(journalPath, JSON.stringify(journal));
	return folder;
}

function applied(sqlite: Database.Database): number {
	return sqlite.prepare('select count(*) from "__drizzle_migrations"').pluck().get() as number;
}

/**
 * Runs migrate() on the database file at `path` in a process of its own, as a second app process
 * would. Its migrations can call sleep(ms), to take long enough that another process starts
 * migrating meanwhile.
 */
function migrateInProcess(path: string, folder: string) {
	const script = [
		"import Database from 'better-sqlite3';",
		"import { migrate } from './src/lib/server/db/index.ts';",
		'const sqlite = new Database(process.argv[1]);',
		"sqlite.function('sleep', (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));",
		'migrate(sqlite, process.argv[2]);'
	].join('\n');
	return promisify(execFile)(process.execPath, [
		'--input-type=module',
		'--eval',
		script,
		path,
		folder
	]);
}

/** How many migrations the repo has. */
const MIGRATIONS = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')).entries.length;

describe('migrate', () => {
	it('applies pending migrations once', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, 'drizzle');
		migrate(sqlite, 'drizzle');
		expect(applied(sqlite)).toBe(MIGRATIONS);
		expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
	});

	it("applies each migration not yet recorded in the journal's order, even one created before the newest recorded", () => {
		const sqlite = new Database(':memory:');
		// Merged and deployed first.
		const newest = { sql: 'create table newest (id integer primary key);', after: 3 };
		migrate(sqlite, foldersWith(newest));
		// Created before it in a parallel branch, then merged after it, keeping their times.
		migrate(
			sqlite,
			foldersWith(
				newest,
				{ sql: 'create table older (id integer primary key);', after: 2 },
				{ sql: 'insert into older (id) values (1);', after: 1 }
			)
		);
		expect(applied(sqlite)).toBe(MIGRATIONS + 3);
		expect(sqlite.prepare('select id from older').pluck().all()).toEqual([1]);
	});

	it('stops at a migration that has changed since the database applied it, naming it', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, 'drizzle');
		const edited = foldersWith({ sql: 'create table extra (id integer primary key);', after: 1 });
		appendFileSync(join(edited, '0009_link-requests.sql'), '\n-- Fixed after it ran.\n');

		expect(() => migrate(sqlite, edited)).toThrow(
			'Migration 0009_link-requests has changed since this database applied it'
		);

		expect(applied(sqlite)).toBe(MIGRATIONS);
		expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
	});

	it('applies a migration once when two processes migrate at once, the second finding nothing to do', async () => {
		const dataDir = mkdtempSync(join(tmpdir(), 'meals-data-'));
		const path = join(dataDir, 'meals.db');
		const sqlite = new Database(path);
		sqlite.pragma('journal_mode = WAL');
		migrate(sqlite, 'drizzle');
		// Slow enough that both processes start migrating while the first holds the write lock.
		const folder = foldersWith({
			sql: 'select sleep(1000);\n--> statement-breakpoint\ncreate table extra (id integer primary key);',
			after: 1
		});

		await Promise.all([migrateInProcess(path, folder), migrateInProcess(path, folder)]);

		expect(applied(sqlite)).toBe(MIGRATIONS + 1);
		// The second found nothing to do, so it made no copy of its own.
		expect(readdirSync(join(dataDir, 'backups'))).toEqual([
			expect.stringMatching(/^pre-migrate-/)
		]);
	});

	it('rolls back a migration that leaves a broken reference, instead of recording it', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, 'drizzle');
		sqlite
			.prepare(
				"insert into households (name, default_servings, time_zone, created_at) values ('A', 2, 'UTC', 0)"
			)
			.run();
		const broken = foldersWith({
			sql: "insert into items (household_id, name, default_store_id, created_at) values (1, 'Ghost', 99, 0);",
			after: 1
		});
		expect(() => migrate(sqlite, broken)).toThrow(/Foreign key violations/);
		expect(applied(sqlite)).toBe(MIGRATIONS);
		expect(sqlite.prepare('select count(*) from items').pluck().get()).toBe(0);
	});

	it('never gives a deleted id again after rebuilding its table, even an empty one', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, 'drizzle');
		const invite = (email: string) =>
			Number(
				sqlite.prepare('insert into invites (email, created_at) values (?, 0)').run(email)
					.lastInsertRowid
			);
		invite('a@example.com');
		const removed = invite('b@example.com');
		sqlite.prepare('delete from invites').run();
		// As drizzle-kit rebuilds a table to change it.
		const rebuilt = foldersWith({
			sql: [
				'create table __new_invites (id integer primary key autoincrement not null, email text not null, household_id integer, created_at integer not null);',
				'insert into __new_invites select * from invites;',
				'drop table invites;',
				'alter table __new_invites rename to invites;'
			].join('\n'),
			after: 1
		});
		migrate(sqlite, rebuilt);
		expect(invite('c@example.com')).toBe(removed + 1);
	});
});

// The copy made before migrating, so a release can be rolled back past its migrations (design
// 4.4, MEA-97).
describe('copy before migrating', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	/** A database file in a new data folder, with every migration applied and one household. */
	function databaseWithData(): { dataDir: string; sqlite: Database.Database } {
		const dataDir = mkdtempSync(join(tmpdir(), 'meals-data-'));
		const sqlite = new Database(join(dataDir, 'meals.db'));
		migrate(sqlite, 'drizzle');
		sqlite
			.prepare(
				"insert into households (name, default_servings, time_zone, created_at) values ('Kept', 2, 'UTC', 0)"
			)
			.run();
		return { dataDir, sqlite };
	}

	const names = (sqlite: Database.Database) =>
		sqlite.prepare('select name from households').pluck().all();

	it('copies the database as it was into backups, then applies the new migration', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-08T17:56:09.123Z'));
		const { dataDir, sqlite } = databaseWithData();

		migrate(sqlite, foldersWith({ sql: "update households set name = 'Changed';", after: 1 }));

		expect(names(sqlite)).toEqual(['Changed']);
		const backups = join(dataDir, 'backups');
		expect(readdirSync(backups)).toEqual(['pre-migrate-2026-11-08T17-56-09Z']);
		const copy = new Database(join(backups, 'pre-migrate-2026-11-08T17-56-09Z', 'meals.db'), {
			readonly: true
		});
		expect(names(copy)).toEqual(['Kept']);
		expect(applied(copy)).toBe(MIGRATIONS);
		copy.close();
	});

	it('copies nothing for a new database, or when no migration is new', () => {
		const { dataDir, sqlite } = databaseWithData();
		migrate(sqlite, 'drizzle');
		expect(existsSync(join(dataDir, 'backups'))).toBe(false);
	});

	it('copies nothing for a database in memory', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, 'drizzle');
		migrate(sqlite, foldersWith({ sql: 'select 1;', after: 1 }));
		expect(applied(sqlite)).toBe(MIGRATIONS + 1);
		// Beside ':memory:' is the working folder.
		expect(existsSync('backups')).toBe(false);
	});

	it('applies nothing when the copy fails', () => {
		const { dataDir, sqlite } = databaseWithData();
		// A file where the backups folder goes.
		writeFileSync(join(dataDir, 'backups'), '');

		expect(() =>
			migrate(sqlite, foldersWith({ sql: "update households set name = 'Changed';", after: 1 }))
		).toThrow(/partial-pre-migrate-/);

		expect(names(sqlite)).toEqual(['Kept']);
		expect(applied(sqlite)).toBe(MIGRATIONS);
	});
});

// The one-time change that links every old request to a recipe (design 6.12).
describe('link-requests', () => {
	it('links each unlinked request to a dish with its name, or a new one', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0009_link-requests'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = (servings: number) =>
			run(
				"insert into households (name, default_servings, time_zone, created_at) values ('H', ?, 'UTC', 0)",
				servings
			);
		const user = (householdId: number) =>
			run(
				"insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, 'P', 0)",
				householdId,
				`sub-${householdId}`,
				`p${householdId}@example.com`
			);
		const dish = (householdId: number, name: string, archivedAt: number | null) =>
			run(
				'insert into dishes (household_id, name, servings, archived_at, created_at, updated_at) values (?, ?, 2, ?, 0, 0)',
				householdId,
				name,
				archivedAt
			);
		const ask = (householdId: number, userId: number, name: string, at: number) =>
			run(
				'insert into dish_requests (household_id, user_id, name, note, dish_id, created_at) values (?, ?, ?, null, null, ?)',
				householdId,
				userId,
				name,
				at
			);

		const home = household(4);
		const other = household(6);
		const homeUser = user(home);
		const otherUser = user(other);
		const chili = dish(home, 'Chili', null);
		const lasagna = dish(home, 'Lasagna', 5);
		const otherGumbo = dish(other, 'Gumbo', null);
		const active = ask(home, homeUser, 'CHILI', 1);
		const archived = ask(home, homeUser, 'lasagna', 2);
		// The later spelling comes first by id, so only the date can pick the oldest.
		const later = ask(home, homeUser, 'éclairs', 4);
		const oldest = ask(home, homeUser, 'Éclairs', 3);
		const gumbo = ask(home, homeUser, 'Gumbo', 5);
		const elsewhere = ask(other, otherUser, 'Pho', 6);
		const elsewhereGumbo = ask(other, otherUser, 'gumbo', 7);

		migrate(sqlite, 'drizzle');

		const linkOf = (requestId: number) =>
			sqlite.prepare('select name, dish_id from dish_requests where id = ?').get(requestId) as {
				name: string;
				dish_id: number;
			};
		const dishById = (dishId: number) =>
			sqlite
				.prepare(
					'select household_id, name, servings, archived_at, created_at from dishes where id = ?'
				)
				.get(dishId);

		expect(linkOf(active)).toEqual({ name: 'CHILI', dish_id: chili });
		expect(linkOf(archived)).toEqual({ name: 'lasagna', dish_id: lasagna });
		expect(dishById(lasagna)).toMatchObject({ archived_at: 5 });
		expect(linkOf(elsewhereGumbo)).toEqual({ name: 'gumbo', dish_id: otherGumbo });

		const eclairs = linkOf(oldest).dish_id;
		expect(linkOf(later)).toEqual({ name: 'éclairs', dish_id: eclairs });
		expect(dishById(eclairs)).toEqual({
			household_id: home,
			name: 'Éclairs',
			servings: 4,
			archived_at: null,
			created_at: 3
		});
		// Its own Gumbo, not the other household's.
		expect(dishById(linkOf(gumbo).dish_id)).toMatchObject({ household_id: home, name: 'Gumbo' });
		expect(dishById(linkOf(elsewhere).dish_id)).toMatchObject({
			household_id: other,
			name: 'Pho',
			servings: 6
		});
		// Chili, Lasagna, the other Gumbo, and the new Éclairs, Gumbo and Pho.
		expect(sqlite.prepare('select count(*) from dishes').pluck().get()).toBe(6);
	});
});

// The change that adds restaurant requests, in request-kind and restaurant-requests (design 6.12).
describe('restaurant-requests', () => {
	it('keeps every older request as a dish request, linked as before', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0011_request-kind'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const user = run(
			"insert into users (household_id, google_sub, email, name, created_at) values (?, 'sub', 'p@example.com', 'P', 0)",
			household
		);
		const dish = (name: string, archivedAt: number | null) =>
			run(
				'insert into dishes (household_id, name, servings, archived_at, created_at, updated_at) values (?, ?, 2, ?, 0, 0)',
				household,
				name,
				archivedAt
			);
		const ask = (name: string, note: string | null, dishId: number, at: number) =>
			run(
				'insert into dish_requests (household_id, user_id, name, note, dish_id, created_at) values (?, ?, ?, ?, ?, ?)',
				household,
				user,
				name,
				note,
				dishId,
				at
			);
		const chili = dish('Chili', null);
		const lasagna = dish('Lasagna', 5);
		const first = ask('CHILI', 'Extra beans', chili, 1);
		const second = ask('lasagna', null, lasagna, 2);

		migrate(sqlite, 'drizzle');

		expect(
			sqlite
				.prepare(
					'select id, user_id, kind, name, note, dish_id, created_at from dish_requests order by id'
				)
				.all()
		).toEqual([
			{
				id: first,
				user_id: user,
				kind: 'dish',
				name: 'CHILI',
				note: 'Extra beans',
				dish_id: chili,
				created_at: 1
			},
			{
				id: second,
				user_id: user,
				kind: 'dish',
				name: 'lasagna',
				note: null,
				dish_id: lasagna,
				created_at: 2
			}
		]);
	});
});

// The change that gives an Eating out dinner its restaurant (design 6.9).
describe('restaurant-name', () => {
	it('keeps every dinner and its dishes as they were, with no restaurant', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0013_restaurant-name'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const tacos = run(
			"insert into dishes (household_id, name, servings, created_at, updated_at) values (?, 'Tacos', 2, 0, 0)",
			household
		);
		const dinner = (date: string, type: string, label: string | null, note: string | null) =>
			run(
				'insert into dinners (household_id, date, label, type, note, servings, created_at, updated_at) values (?, ?, ?, ?, ?, 3, 1, 2)',
				household,
				date,
				label,
				type,
				note
			);
		const kids = dinner('2026-10-01', 'cook', 'Kids', 'Busy');
		dinner('2026-10-01', 'eat_out', 'Adults', 'Thai place');
		dinner('2026-10-02', 'going', null, null);
		dinner('2026-10-03', 'leftovers', null, 'Soup');
		run(
			"insert into dinner_dishes (household_id, dinner_id, dish_id, role) values (?, ?, ?, 'main')",
			household,
			kids,
			tacos
		);
		const dinners = () => sqlite.prepare('select * from dinners order by id').all();
		const before = dinners() as Record<string, unknown>[];

		migrate(sqlite, 'drizzle');

		expect(dinners()).toEqual(before.map((row) => ({ ...row, restaurant_name: null })));
		expect(sqlite.prepare('select dinner_id, dish_id, role from dinner_dishes').all()).toEqual([
			{ dinner_id: kids, dish_id: tacos, role: 'main' }
		]);
	});
});

// The change that records the newest release someone has seen on What's new by its version
// instead of its date (design 7, MEA-25).
describe('whats-new-seen-version', () => {
	/** A database from just before the change, with one person per saved value, in order. */
	function savedBefore(values: (string | null)[]): Database.Database {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0014_whats-new-seen-version'));
		const household = sqlite
			.prepare(
				"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
			)
			.run().lastInsertRowid;
		values.forEach((value, i) => {
			sqlite
				.prepare(
					"insert into users (household_id, google_sub, email, name, created_at, whats_new_seen) values (?, ?, ?, 'P', 0, ?)"
				)
				.run(household, `sub-${i}`, `p${i}@example.com`, value);
		});
		return sqlite;
	}

	const seen = (sqlite: Database.Database) =>
		sqlite.prepare('select whats_new_seen from users order by id').pluck().all();

	it('changes each saved date to the newest release that day, and keeps empty ones', () => {
		const sqlite = savedBefore([
			'2026-10-14',
			'2026-10-20',
			'2026-10-21',
			null,
			'2026-10-24',
			'2026-10-26',
			'2026-11-02'
		]);
		migrate(sqlite, 'drizzle');
		// 1.3, 1.4 and 1.5 all came out on 2026-10-21.
		expect(seen(sqlite)).toEqual(['1.1', '1.2', '1.5', null, '1.6', '1.7', '1.8']);
	});

	it('stops at a date that no release has, changing nothing', () => {
		const sqlite = savedBefore(['2026-10-21', '2026-10-22']);
		const before = applied(sqlite);
		expect(() => migrate(sqlite, 'drizzle')).toThrow(
			'whats_new_seen has a date that no release has'
		);
		expect(seen(sqlite)).toEqual(['2026-10-21', '2026-10-22']);
		expect(applied(sqlite)).toBe(before);
	});
});

// The change that stops reusing the ids of deleted grocery lines, requests and invites (MEA-67).
describe('never-reuse-ids', () => {
	it('keeps every line, request and invite with its id, and never gives a deleted id again', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0015_never-reuse-ids'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const user = run(
			"insert into users (household_id, google_sub, email, name, created_at) values (?, 'sub', 'p@example.com', 'P', 0)",
			household
		);
		const milk = run(
			"insert into items (household_id, name, created_at) values (?, 'Milk', 0)",
			household
		);
		const line = () =>
			run(
				"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)",
				household,
				milk
			);
		const request = () =>
			run(
				"insert into dish_requests (household_id, user_id, kind, name, created_at) values (?, ?, 'restaurant', 'Diner', 0)",
				household,
				user
			);
		const invite = (email: string) =>
			run(
				'insert into invites (email, household_id, created_at) values (?, ?, 0)',
				email,
				household
			);
		line();
		line();
		request();
		request();
		invite('a@example.com');
		invite('b@example.com');
		const rows = () =>
			['grocery_needs', 'dish_requests', 'invites'].map((table) =>
				sqlite.prepare(`select * from ${table} order by id`).all()
			);
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before);
		for (const [table, add] of [
			['grocery_needs', line],
			['dish_requests', request],
			['invites', () => invite('c@example.com')]
		] as const) {
			const newest = sqlite.prepare(`select max(id) from ${table}`).pluck().get() as number;
			sqlite.prepare(`delete from ${table} where id = ?`).run(newest);
			expect(add(), table).toBe(newest + 1);
		}
	});
});

// The change that ties requests and ratings to a member of their own household (design 4.5,
// MEA-70).
describe('household-member-keys', () => {
	it("keeps every request and rating, and never gives a removed request's id again", () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0016_household-member-keys'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const user = run(
			"insert into users (household_id, google_sub, email, name, created_at) values (?, 'sub', 'p@example.com', 'P', 0)",
			household
		);
		const chili = run(
			"insert into dishes (household_id, name, servings, created_at, updated_at) values (?, 'Chili', 2, 0, 0)",
			household
		);
		run(
			"insert into dish_requests (household_id, user_id, kind, name, dish_id, created_at) values (?, ?, 'dish', 'Chili', ?, 0)",
			household,
			user,
			chili
		);
		const request = () =>
			run(
				"insert into dish_requests (household_id, user_id, kind, name, created_at) values (?, ?, 'restaurant', 'Diner', 0)",
				household,
				user
			);
		const removed = request();
		sqlite.prepare('delete from dish_requests where id = ?').run(removed);
		const rate = (userId: number | null, stars: number) =>
			run(
				'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)',
				household,
				chili,
				userId,
				stars
			);
		rate(user, 4);
		// A removed member's.
		rate(null, 2);
		const rows = () =>
			['dish_requests', 'dish_ratings'].map((table) =>
				sqlite.prepare(`select * from ${table} order by id`).all()
			);
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before);
		expect(request()).toBe(removed + 1);
	});
});

// The change that keeps completed requests (design 6.12, MEA-245).
describe('completed-requests', () => {
	it('keeps every request as it was, and active', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0020_completed-requests'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const user = run(
			"insert into users (household_id, google_sub, email, name, created_at) values (?, 'sub', 'p@example.com', 'P', 0)",
			household
		);
		const chili = run(
			"insert into dishes (household_id, name, servings, created_at, updated_at) values (?, 'Chili', 2, 0, 0)",
			household
		);
		run(
			"insert into dish_requests (household_id, user_id, kind, name, note, dish_id, created_at) values (?, ?, 'dish', 'CHILI', 'Extra beans', ?, 1)",
			household,
			user,
			chili
		);
		run(
			"insert into dish_requests (household_id, user_id, kind, name, created_at) values (?, ?, 'restaurant', 'Diner', 2)",
			household,
			user
		);
		const rows = () =>
			sqlite.prepare('select * from dish_requests order by id').all() as Record<string, unknown>[];
		const before = rows();

		migrate(sqlite, 'drizzle');

		expect(rows()).toEqual(before.map((row) => ({ ...row, completed_at: null, asked_by: null })));
	});
});

// The change that keeps invites per household and email, and has setting up a household take an
// invite to start one (design 6.1, MEA-112).
describe('household-invites', () => {
	it('keeps every invite, and gives an account without a household an invite to start one', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0027_household-invites'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = (name: string) =>
			run(
				"insert into households (name, default_servings, time_zone, created_at) values (?, 4, 'UTC', 0)",
				name
			);
		const mine = household('Mine');
		const theirs = household('Theirs');
		run(
			"insert into users (household_id, google_sub, email, name, created_at) values (?, 'a', 'member@example.com', 'M', 1)",
			mine
		);
		run(
			"insert into users (google_sub, email, name, created_at) values ('b', 'new@example.com', 'N', 2)"
		);
		const invite = (email: string, householdId: number | null) =>
			run(
				'insert into invites (email, household_id, created_at) values (?, ?, 3)',
				email,
				householdId
			);
		invite('sam@example.com', mine);
		invite('pat@example.com', null);

		migrate(sqlite, 'drizzle');

		expect(
			sqlite.prepare('select email, household_id, created_at from invites order by id').all()
		).toEqual([
			{ email: 'sam@example.com', household_id: mine, created_at: 3 },
			{ email: 'pat@example.com', household_id: null, created_at: 3 },
			{ email: 'new@example.com', household_id: null, created_at: 2 }
		]);
		// Another household can invite the same person, but no household twice, and nobody has two
		// invites to start a household.
		invite('sam@example.com', theirs);
		expect(() => invite('sam@example.com', mine)).toThrow(/UNIQUE/);
		expect(() => invite('pat@example.com', null)).toThrow(/UNIQUE/);
	});
});

// The change that has undoing a check-off put back the store and default store that receiving
// replaced (design 2.2.3, MEA-115).
describe('received-line-stores', () => {
	it('keeps every line, and records its own store as what each received line replaced', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0029_received-line-stores'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const walmart = run("insert into stores (household_id, name) values (?, 'Walmart')", household);
		const milk = run(
			"insert into items (household_id, name, default_store_id, created_at) values (?, 'Milk', ?, 0)",
			household,
			walmart
		);
		const line = (status: string, storeId: number | null, orderedAt: number | null) =>
			run(
				'insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, ordered_at, received_at) values (?, ?, 1, ?, ?, 0, ?, ?)',
				household,
				milk,
				storeId,
				status,
				orderedAt,
				status === 'received' ? 2 : null
			);
		line('to_order', null, null);
		line('ordered', walmart, 1);
		// Bought in the store, and ordered before it came.
		line('received', walmart, null);
		line('received', walmart, 1);
		const rows = () =>
			sqlite.prepare('select * from grocery_needs order by id').all() as Record<string, unknown>[];
		const before = rows();

		migrate(sqlite, 'drizzle');

		const kept = (storeBefore: number | null, defaultStoreBefore: number | null) => ({
			store_before_received: storeBefore,
			default_store_before_received: defaultStoreBefore
		});
		expect(rows()).toMatchObject([
			{ ...before[0], ...kept(null, null) },
			{ ...before[1], ...kept(null, null) },
			{ ...before[2], ...kept(walmart, walmart) },
			{ ...before[3], ...kept(walmart, null) }
		]);
	});
});

// The change that saves households' time zones by their canonical names (section 5, MEA-272).
describe('canonical-time-zones', () => {
	/** A database from just before the change, with one household per saved time zone, in order. */
	function savedBefore(timeZones: string[]): Database.Database {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0032_canonical-time-zones'));
		timeZones.forEach((timeZone, i) => {
			sqlite
				.prepare(
					'insert into households (name, default_servings, time_zone, created_at, standard_items_added_at) values (?, ?, ?, ?, ?)'
				)
				.run(`H${i}`, i + 1, timeZone, i, i + 10);
		});
		return sqlite;
	}

	const households = (sqlite: Database.Database) =>
		sqlite.prepare('select * from households order by id').all() as Record<string, unknown>[];

	it('gives each household its time zone by its canonical name, and keeps the rest', () => {
		const sqlite = savedBefore([
			'America/Chicago',
			'america/chicago',
			'US/Central',
			'Asia/Kolkata',
			'Etc/UTC',
			'UTC'
		]);
		const before = households(sqlite);

		migrate(sqlite, 'drizzle');

		const canonical = [
			'America/Chicago',
			'America/Chicago',
			'America/Chicago',
			'Asia/Calcutta',
			'UTC',
			'UTC'
		];
		// Later migrations may add columns, which these rows didn't have.
		expect(households(sqlite)).toMatchObject(
			before.map((row, i) => ({ ...row, time_zone: canonical[i] }))
		);
	});

	it("stops at a time zone Node doesn't know, changing nothing", () => {
		const sqlite = savedBefore(['US/Central', 'Mars/Olympus']);
		const before = applied(sqlite);
		expect(() => migrate(sqlite, 'drizzle')).toThrow('Mars/Olympus');
		expect(households(sqlite).map((row) => row.time_zone)).toEqual(['US/Central', 'Mars/Olympus']);
		expect(applied(sqlite)).toBe(before);
	});
});

// The change that stops reusing the ids of removed members (6.1, MEA-230).
describe('never-reuse-member-ids', () => {
	it('keeps every member with their id and what points at them, and never gives a removed id again', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0033_never-reuse-member-ids'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const chili = run(
			"insert into dishes (household_id, name, servings, created_at, updated_at) values (?, 'Chili', 2, 0, 0)",
			household
		);
		const join = (name: string) =>
			run(
				'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)',
				household,
				`sub-${name}`,
				`${name}@example.com`,
				name
			);
		// A session, a request, a rating and an AI connection point at each member.
		const pointAt = (userId: number) => {
			run('insert into sessions (id, user_id, expires_at) values (?, ?, 0)', `s-${userId}`, userId);
			run(
				"insert into dish_requests (household_id, user_id, kind, name, created_at) values (?, ?, 'restaurant', 'Diner', 0)",
				household,
				userId
			);
			run(
				'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, 4)',
				household,
				chili,
				userId
			);
			run(
				"insert into ai_connections (client_id, platform, redirect_uris, created_at, user_id, authorized_at) values (?, 'claude', '[]', 0, ?, 0)",
				`client-${userId}`,
				userId
			);
		};
		pointAt(join('Sam'));
		const kim = join('Kim');
		pointAt(kim);
		const rows = () =>
			['users', 'sessions', 'dish_requests', 'dish_ratings', 'ai_connections'].map((table) =>
				sqlite.prepare(`select * from ${table} order by id`).all()
			);
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before);
		// Kim is the newest member. Removing them empties who rated first, as removeMember does.
		sqlite.prepare('update dish_ratings set user_id = null where user_id = ?').run(kim);
		sqlite.prepare('delete from users where id = ?').run(kim);
		expect(join('Pat')).toBe(kim + 1);
	});
});

// The change that adds how much of each item is on hand, in item-stock and item-stock-checks
// (design 6.20, MEA-329).
describe('item-stock', () => {
	it('keeps every item and what points at it, not counted, and takes what the last version writes', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0035_item-stock'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const walmart = run("insert into stores (household_id, name) values (?, 'Walmart')", household);
		// Every column the version before the change has.
		const item = (name: string, fields: { alwaysHave?: number; key?: string } = {}) =>
			run(
				'insert into items (household_id, name, notes, default_store_id, always_have, photo_key, standard_image_checked_at, standard_photo_key, archived_at, created_at) values (?, ?, ?, ?, ?, ?, 1, ?, 2, 3)',
				household,
				name,
				'Notes',
				walmart,
				fields.alwaysHave ?? 0,
				fields.key ?? null,
				fields.key ?? null
			);
		const milk = item('Milk', { key: 'milk-image' });
		item('Salt', { alwaysHave: 1 });
		// A grocery line, an ingredient and a party's item point at an item.
		run(
			"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)",
			household,
			milk
		);
		const pancakes = run(
			"insert into dishes (household_id, name, servings, created_at, updated_at) values (?, 'Pancakes', 4, 0, 0)",
			household
		);
		run(
			'insert into dish_ingredients (household_id, dish_id, position, item_id) values (?, ?, 0, ?)',
			household,
			pancakes,
			milk
		);
		const party = run(
			"insert into party_lists (household_id, name, created_at) values (?, 'Brunch', 0)",
			household
		);
		run(
			'insert into party_items (household_id, party_list_id, item_id, quantity, created_at) values (?, ?, ?, 1, 0)',
			household,
			party,
			milk
		);
		const rows = () =>
			['items', 'grocery_needs', 'dish_ingredients', 'party_items'].map((table) =>
				sqlite.prepare(`select * from ${table} order by id`).all()
			);
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before);
		// The last version still adds items, whose names and images stay unique.
		item('Eggs', { key: 'eggs-image' });
		expect(() => item('MILK')).toThrow(/UNIQUE/);
		expect(() => item('Oat milk', { key: 'milk-image' })).toThrow(/UNIQUE/);
		expect(
			sqlite.prepare('select name, stock_quantity, stock_unit from items order by id').all()
		).toEqual([
			{ name: 'Milk', stock_quantity: null, stock_unit: null },
			{ name: 'Salt', stock_quantity: null, stock_unit: null },
			{ name: 'Eggs', stock_quantity: null, stock_unit: null }
		]);
	});
});

// The change that has a received line record what it added to its item's stock (design 6.20,
// MEA-330).
describe('received-line-stock', () => {
	it('keeps every line, none with anything added, and takes what the last version writes', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0038_received-line-stock'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const walmart = run("insert into stores (household_id, name) values (?, 'Walmart')", household);
		const milk = run(
			"insert into items (household_id, name, stock_quantity, stock_unit, created_at) values (?, 'Milk', 1, 'gal', 0)",
			household
		);
		const line = (status: string, orderedAt: number | null) =>
			run(
				'insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, note, created_at, ordered_at, received_at, store_before_received) values (?, ?, 2, ?, ?, ?, ?, 0, ?, ?, ?)',
				household,
				milk,
				'gal',
				walmart,
				status,
				'Organic',
				orderedAt,
				status === 'received' ? 2 : null,
				status === 'received' ? walmart : null
			);
		line('to_order', null);
		line('ordered', 1);
		const received = line('received', null);
		const rows = () =>
			sqlite.prepare('select * from grocery_needs order by id').all() as Record<string, unknown>[];
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		const nothing = { stock_added: null, counted_before_received: null };
		expect(rows()).toMatchObject(before.map((row) => ({ ...row, ...nothing })));
		// The last version still adds lines, and undoes one that this version received, which leaves
		// what it added recorded on it.
		line('received', 1);
		run(
			'update grocery_needs set stock_added = 2, counted_before_received = 1 where id = ?',
			received
		);
		run(
			"update grocery_needs set status = 'to_order', store_id = null, received_at = null, store_before_received = null, default_store_before_received = null where id = ?",
			received
		);
		expect(rows()[2]).toMatchObject({ status: 'to_order', stock_added: 2 });
	});
});

// Migration 0039 adds item_conversions and waiting_amounts, which the last version doesn't use, and
// changes no other table (MEA-331).
describe('item-conversions', () => {
	it('keeps every item and line, and lets the last version undo and delete a line with an amount waiting', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0039_item-conversions'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const costco = run("insert into stores (household_id, name) values (?, 'Costco')", household);
		const flour = run(
			"insert into items (household_id, name, stock_quantity, stock_unit, created_at) values (?, 'Flour', 3, 'cups', 0)",
			household
		);
		// As the last version leaves a line whose unit doesn't convert to the amount on hand.
		const received = run(
			"insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, created_at, received_at, store_before_received) values (?, ?, 5, 'lb', ?, 'received', 0, 2, ?)",
			household,
			flour,
			costco,
			costco
		);
		const rows = (table: string) => sqlite.prepare(`select * from ${table} order by id`).all();
		const before = { items: rows('items'), lines: rows('grocery_needs') };

		migrate(sqlite, 'drizzle');

		expect(rows('items')).toMatchObject(before.items);
		expect(rows('grocery_needs')).toMatchObject(before.lines);
		// Nothing is asked about what was received before.
		expect(rows('waiting_amounts')).toEqual([]);
		expect(rows('item_conversions')).toEqual([]);

		run(
			"insert into waiting_amounts (household_id, item_id, quantity, unit, need_id) values (?, ?, 5, 'lb', ?)",
			household,
			flour,
			received
		);
		run(
			"update grocery_needs set status = 'to_order', received_at = null, store_before_received = null, default_store_before_received = null, stock_added = null, counted_before_received = null where id = ?",
			received
		);
		run('delete from grocery_needs where id = ?', received);
		expect(rows('waiting_amounts')).toEqual([]);
	});
});

// Migrations 0040 and 0041 keep which dinners have come off what's on hand, and what each took
// (design 6.20, MEA-332).
describe('dinner-stock', () => {
	it('keeps every row, with nothing taken off yet, and lets the last version clear a dinner that took something', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0040_dinner-stock'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const costco = run("insert into stores (household_id, name) values (?, 'Costco')", household);
		const flour = run(
			"insert into items (household_id, name, stock_quantity, stock_unit, created_at) values (?, 'Flour', 3, 'cups', 0)",
			household
		);
		const received = run(
			"insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, created_at, received_at) values (?, ?, 5, 'lb', ?, 'received', 0, 2)",
			household,
			flour,
			costco
		);
		// As the last version leaves amounts waiting: a received line's, and one taken back off.
		const waits = (quantity: number, needId: number | null) =>
			run(
				"insert into waiting_amounts (household_id, item_id, quantity, unit, need_id) values (?, ?, ?, 'lb', ?)",
				household,
				flour,
				quantity,
				needId
			);
		waits(5, received);
		waits(-1, null);
		const plan = () =>
			run(
				"insert into dinners (household_id, date, type, servings, created_at, updated_at) values (?, '2026-12-01', 'cook', 4, 0, 0)",
				household
			);
		plan();
		const rows = (table: string) =>
			sqlite.prepare(`select * from ${table} order by id`).all() as Record<string, unknown>[];
		const tables = ['households', 'items', 'grocery_needs', 'waiting_amounts', 'dinners'];
		const before = tables.map(rows);

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		expect(tables.map(rows)).toMatchObject(before);
		expect(rows('households')).toMatchObject([
			{ dinners_used_from: null, dinners_used_through: null }
		]);
		expect(rows('items')).toMatchObject([{ counted_through: null }]);
		expect(rows('waiting_amounts')).toMatchObject([{ dinner_id: null }, { dinner_id: null }]);
		expect(rows('taken_amounts')).toEqual([]);

		// The last version still leaves amounts waiting, and clears a dinner this version took off,
		// which takes what the dinner has waiting and took with it.
		waits(2, null);
		const dinner = plan();
		run(
			"insert into waiting_amounts (household_id, item_id, quantity, unit, dinner_id) values (?, ?, -2, 'lb', ?)",
			household,
			flour,
			dinner
		);
		run(
			"insert into taken_amounts (household_id, dinner_id, item_id, quantity, unit) values (?, ?, ?, 1, 'cup')",
			household,
			dinner,
			flour
		);
		run('delete from dinners where id = ?', dinner);
		expect(rows('waiting_amounts').map((row) => row.quantity)).toEqual([5, -1, 2]);
		expect(rows('taken_amounts')).toEqual([]);
	});
});

// Migration 0042 drops the pantry checklist's tables, which the last version doesn't use (design
// 6.8, MEA-333).
describe('drop-pantry-checklist', () => {
	it('drops a check in progress, keeps the line its Need added, and lets the last version delete it', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0042_drop-pantry-checklist'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const milk = run(
			"insert into items (household_id, name, created_at) values (?, 'Milk', 0)",
			household
		);
		const line = run(
			"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)",
			household,
			milk
		);
		const checklist = run(
			"insert into pantry_checklists (household_id, start_date, end_date, created_at) values (?, '2026-11-01', '2026-11-07', 0)",
			household
		);
		run(
			"insert into pantry_marks (household_id, checklist_id, item_id, state, need_id) values (?, ?, ?, 'need', ?)",
			household,
			checklist,
			milk,
			line
		);
		const rows = () =>
			['items', 'grocery_needs'].map((table) => sqlite.prepare(`select * from ${table}`).all());
		const before = rows();

		migrate(sqlite, 'drizzle');

		const tables = sqlite.prepare("select name from sqlite_master where type = 'table'").pluck().all();
		expect(tables.filter((name) => String(name).startsWith('pantry'))).toEqual([]);
		// Later migrations may add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before);
		run('delete from grocery_needs where id = ?', line);
		run('delete from items where id = ?', milk);
		expect(rows()).toEqual([[], []]);
	});
});

// Migration 0043 adds party_list_dinners, which the last version doesn't use, and changes no other
// table (design 6.15, MEA-333).
describe('party-list-dinners', () => {
	it('knows no dinner of the lists already made, and lets the last version delete a list or clear a dinner that has one', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0043_party-list-dinners'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const list = (name: string) =>
			run(
				'insert into party_lists (household_id, name, created_at) values (?, ?, 0)',
				household,
				name
			);
		const plan = (date: string) =>
			run(
				"insert into dinners (household_id, date, type, servings, created_at, updated_at) values (?, ?, 'cook', 4, 0, 0)",
				household,
				date
			);
		const [birthday, picnic] = [list('Birthday'), list('Picnic')];
		const [saturday, sunday] = [plan('2026-12-05'), plan('2026-12-06')];
		const rows = (table: string) => sqlite.prepare(`select * from ${table} order by id`).all();
		const before = { lists: rows('party_lists'), dinners: rows('dinners') };

		migrate(sqlite, 'drizzle');

		expect(rows('party_lists')).toMatchObject(before.lists);
		expect(rows('dinners')).toMatchObject(before.dinners);
		expect(rows('party_list_dinners')).toEqual([]);

		const made = (listId: number, dinnerId: number) =>
			run(
				'insert into party_list_dinners (household_id, party_list_id, dinner_id) values (?, ?, ?)',
				household,
				listId,
				dinnerId
			);
		made(birthday, saturday);
		made(picnic, saturday);
		made(picnic, sunday);
		run('delete from party_lists where id = ?', birthday);
		run('delete from dinners where id = ?', sunday);
		expect(rows('party_list_dinners')).toMatchObject([
			{ party_list_id: picnic, dinner_id: saturday }
		]);
	});
});

// Migration 0044 gives items a minimum to keep on hand, which the last version doesn't use (design
// 6.20, MEA-334).
describe('item-minimum', () => {
	it('keeps every item, none with a minimum, and takes what the last version writes', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0044_item-minimum'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const add = (name: string, stockQuantity: number | null, alwaysHave = 0) =>
			run(
				'insert into items (household_id, name, always_have, stock_quantity, created_at) values (?, ?, ?, ?, 0)',
				household,
				name,
				alwaysHave,
				stockQuantity
			);
		const milk = add('Milk', 2);
		add('Coffee', null);
		add('Salt', null, 1);
		const rows = () =>
			sqlite.prepare('select * from items order by id').all() as Record<string, unknown>[];
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		const none = { minimum_quantity: null, minimum_unit: null };
		expect(rows()).toMatchObject(before.map((row) => ({ ...row, ...none })));

		// The last version still adds items, and marks one that has a minimum as one they always have,
		// which clears only what it knows of.
		add('Eggs', 12);
		run("update items set minimum_quantity = 1, minimum_unit = 'gal' where id = ?", milk);
		run(
			'update items set always_have = 1, stock_quantity = null, stock_unit = null where id = ?',
			milk
		);
		expect(rows()).toMatchObject([
			{ name: 'Milk', always_have: 1, stock_quantity: null, minimum_quantity: 1 },
			{ name: 'Coffee', ...none },
			{ name: 'Salt', ...none },
			{ name: 'Eggs', stock_quantity: 12, ...none }
		]);
	});
});

describe('item-place', () => {
	it('keeps every item, none with a place, and takes what the last version writes', () => {
		const sqlite = new Database(':memory:');
		migrate(sqlite, foldersBefore('0045_item-place'));
		const run = (statement: string, ...values: unknown[]) =>
			Number(sqlite.prepare(statement).run(...values).lastInsertRowid);
		const household = run(
			"insert into households (name, default_servings, time_zone, created_at) values ('H', 4, 'UTC', 0)"
		);
		const add = (name: string) =>
			run('insert into items (household_id, name, created_at) values (?, ?, 0)', household, name);
		const milk = add('Milk');
		add('Oat milk');
		const rows = () =>
			sqlite.prepare('select * from items order by id').all() as Record<string, unknown>[];
		const before = rows();

		migrate(sqlite, 'drizzle');

		// Later migrations may add columns, which these rows didn't have.
		expect(rows()).toMatchObject(before.map((row) => ({ ...row, place: null })));

		// The last version still adds items, and renames and archives one that has a place, which
		// it doesn't know of and so leaves as it is.
		add('Eggs');
		run("update items set place = 'fridge' where id = ?", milk);
		run("update items set name = 'Whole milk', archived_at = 1 where id = ?", milk);
		expect(rows()).toMatchObject([
			{ name: 'Whole milk', archived_at: 1, place: 'fridge' },
			{ name: 'Oat milk', place: null },
			{ name: 'Eggs', place: null }
		]);
	});
});
