import { error } from '@sveltejs/kit';
import { and, eq, sql } from 'drizzle-orm';
import { db, transaction } from '../db/index.ts';
import { stores } from '../db/schema.ts';

export type Store = { id: number; name: string; archivedAt: number | null };

/**
 * Every store in the household, archived ones included, sorted by name in code rather than in
 * SQL, so "Épicerie" sorts with the E's (MEA-88).
 */
export function listStores(householdId: number): Store[] {
	return db()
		.select({ id: stores.id, name: stores.name, archivedAt: stores.archivedAt })
		.from(stores)
		.where(eq(stores.householdId, householdId))
		.all()
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function getStore(householdId: number, storeId: number): Store {
	const store = db()
		.select({ id: stores.id, name: stores.name, archivedAt: stores.archivedAt })
		.from(stores)
		.where(and(eq(stores.id, storeId), eq(stores.householdId, householdId)))
		.get();
	if (!store) error(404, 'Not found');
	return store;
}

/** For assigning a store to a line: it must be in the household and not archived. */
export function requireActiveStore(householdId: number, storeId: number): Store {
	const store = getStore(householdId, storeId);
	if (store.archivedAt !== null) error(400, `${store.name} is archived`);
	return store;
}

function findByName(householdId: number, name: string): Store | undefined {
	return db()
		.select({ id: stores.id, name: stores.name, archivedAt: stores.archivedAt })
		.from(stores)
		.where(and(eq(stores.householdId, householdId), sql`fold(${stores.name}) = fold(${name})`))
		.get();
}

export type StoreNameResult = { kind: 'saved' } | { kind: 'taken'; archived: boolean };

export function storeNameProblem(name: string, archived: boolean): string {
	return archived
		? `${name} is archived. Restore it from the archived stores.`
		: `You already have a store called ${name}.`;
}

export function createStore(householdId: number, name: string): { kind: 'saved'; id: number } | { kind: 'taken'; archived: boolean } {
	const existing = findByName(householdId, name);
	if (existing) return { kind: 'taken', archived: existing.archivedAt !== null };
	const store = db().insert(stores).values({ householdId, name }).returning({ id: stores.id }).get();
	return { kind: 'saved', id: store.id };
}

/** Save the new store and its line change together, including status and quantity checks. */
export function withNewStore<T>(householdId: number, name: string, change: (id: number) => T): T {
	return transaction(() => {
		const store = createStore(householdId, name);
		if (store.kind === 'taken') error(400, storeNameProblem(name, store.archived));
		return change(store.id);
	});
}

export function renameStore(householdId: number, storeId: number, name: string): StoreNameResult {
	getStore(householdId, storeId);
	const existing = findByName(householdId, name);
	if (existing && existing.id !== storeId) {
		return { kind: 'taken', archived: existing.archivedAt !== null };
	}
	db()
		.update(stores)
		.set({ name })
		.where(and(eq(stores.id, storeId), eq(stores.householdId, householdId)))
		.run();
	return { kind: 'saved' };
}

export function setStoreArchived(
	householdId: number,
	storeId: number,
	archived: boolean,
	now: number
): void {
	getStore(householdId, storeId);
	db()
		.update(stores)
		.set({ archivedAt: archived ? now : null })
		.where(and(eq(stores.id, storeId), eq(stores.householdId, householdId)))
		.run();
}
