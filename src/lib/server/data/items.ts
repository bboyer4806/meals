import { error } from '@sveltejs/kit';
import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Place } from '../../places.ts';
import {
	questionFor,
	type Conversion,
	type OnHand,
	type Question,
	type Stock
} from '../../stock.ts';
import { foldCase } from '../../text.ts';
import { db, insertBatches, transaction } from '../db/index.ts';
import {
	groceryNeeds,
	households,
	itemConversions,
	items,
	stores,
	takenAmounts,
	waitingAmounts
} from '../db/schema.ts';
import { STANDARD_ITEMS, standardPlace } from '../standard-items.ts';

export type Item = {
	id: number;
	name: string;
	notes: string | null;
	/** Where it's kept (6.21), or null for no place yet. */
	place: Place | null;
	defaultStoreId: number | null;
	/** The item's image (photos.ts), if it has one. */
	photoKey: string | null;
	archivedAt: number | null;
};

const itemFields = {
	id: items.id,
	name: items.name,
	notes: items.notes,
	place: items.place,
	defaultStoreId: items.defaultStoreId,
	photoKey: items.photoKey,
	archivedAt: items.archivedAt
};

export function getItem(householdId: number, itemId: number): Item {
	const item = db()
		.select(itemFields)
		.from(items)
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.get();
	if (!item) error(404, 'Not found');
	return item;
}

/** Names are unique per household, ignoring case (fold() also folds non-ASCII letters). */
export function findItemByName(householdId: number, name: string): Item | undefined {
	return db()
		.select(itemFields)
		.from(items)
		.where(and(eq(items.householdId, householdId), sql`fold(${items.name}) = fold(${name})`))
		.get();
}

/**
 * The household's items, archived ones included, by name with case folded, as findItemByName
 * matches names, for looking up many at once (MEA-89).
 */
export function itemsByName(householdId: number): Map<string, Item> {
	const rows = db()
		.select(itemFields)
		.from(items)
		.where(eq(items.householdId, householdId))
		.all();
	return new Map(rows.map((item) => [foldCase(item.name), item]));
}

/**
 * Adds an item with nothing filled in but its name, unless it's given notes, a place and an image.
 * Without a place it starts in the one for its name, if there is one (6.21).
 */
export function createItem(
	householdId: number,
	name: string,
	now: number,
	details?: { notes: string | null; place: Place | null; photoKey: string | null }
): Item {
	return db()
		.insert(items)
		.values({
			householdId,
			name,
			...details,
			place: details?.place ?? standardPlace(name),
			createdAt: now
		})
		.returning(itemFields)
		.get();
}

/** Adds many items at once, as createItem adds one (MEA-89). */
export function createItems(householdId: number, names: string[], now: number): Item[] {
	return insertBatches(names).flatMap((batch) =>
		db()
			.insert(items)
			.values(
				batch.map((name) => ({ householdId, name, place: standardPlace(name), createdAt: now }))
			)
			.returning(itemFields)
			.all()
	);
}

export type PickerItem = {
	id: number;
	name: string;
	notes: string | null;
	photoKey: string | null;
	/** Empty when the item has no default store or it's archived. */
	defaultStoreId: number | null;
	lastUnit: string | null;
	timesAdded: number;
};

/** The unit an item was last on the list in, or null when that was a count or it never was. */
export const lastUnit = sql<string | null>`(select n.unit from ${groceryNeeds} n
	where n.item_id = ${items}.id order by n.created_at desc, n.id desc limit 1)`;

/** Active items for the add bar's suggestions. */
export function listPickerItems(householdId: number): PickerItem[] {
	return db()
		.select({
			id: items.id,
			name: items.name,
			notes: items.notes,
			photoKey: items.photoKey,
			defaultStoreId: sql<number | null>`case when ${stores.archivedAt} is null then ${items.defaultStoreId} end`,
			lastUnit,
			timesAdded: sql<number>`(select count(*) from ${groceryNeeds} where ${groceryNeeds.itemId} = ${items.id})`
		})
		.from(items)
		.leftJoin(stores, eq(stores.id, items.defaultStoreId))
		.where(and(eq(items.householdId, householdId), isNull(items.archivedAt)))
		.all();
}

/**
 * An amount and its unit as stock. Without an amount the item isn't counted, or has no minimum,
 * whatever the unit.
 */
export function toStock(quantity: number | null, unit: string | null): Stock | null {
	return quantity === null ? null : { quantity, unit };
}

/** One of an item's conversions as it's kept (6.20). */
export type ItemConversion = Conversion & { id: number; itemId: number };

/** The conversions of the household's items, or of one of them, in the order they were added. */
export function listConversions(householdId: number, itemId?: number): ItemConversion[] {
	return db()
		.select({
			id: itemConversions.id,
			itemId: itemConversions.itemId,
			quantity: itemConversions.quantity,
			unit: itemConversions.unit,
			equalsQuantity: itemConversions.equalsQuantity,
			equalsUnit: itemConversions.equalsUnit
		})
		.from(itemConversions)
		.where(
			and(
				eq(itemConversions.householdId, householdId),
				itemId === undefined ? undefined : eq(itemConversions.itemId, itemId)
			)
		)
		.orderBy(asc(itemConversions.id))
		.all();
}

/**
 * What's waiting for a conversion on the household's items, or on one of them, oldest first, each
 * with the received line it adds or the dinner that used it, if any (6.20). The release before
 * MEA-331 leaves one behind when it undoes its line, so a line's only counts while the line is
 * received.
 */
export function listWaiting(householdId: number, itemId?: number) {
	return db()
		.select({
			id: waitingAmounts.id,
			itemId: waitingAmounts.itemId,
			itemArchivedAt: items.archivedAt,
			quantity: waitingAmounts.quantity,
			unit: waitingAmounts.unit,
			needId: waitingAmounts.needId,
			dinnerId: waitingAmounts.dinnerId
		})
		.from(waitingAmounts)
		.innerJoin(items, eq(items.id, waitingAmounts.itemId))
		.leftJoin(groceryNeeds, eq(groceryNeeds.id, waitingAmounts.needId))
		.where(
			and(
				eq(waitingAmounts.householdId, householdId),
				itemId === undefined ? undefined : eq(waitingAmounts.itemId, itemId),
				or(isNull(waitingAmounts.needId), eq(groceryNeeds.status, 'received'))
			)
		)
		.orderBy(asc(waitingAmounts.id))
		.all();
}

export type CatalogItem = OnHand & {
	/** The least to keep on hand (6.20), or null for no minimum. */
	minimum: Stock | null;
	id: number;
	name: string;
	notes: string | null;
	/** Where it's kept (6.21), or null for no place yet. */
	place: Place | null;
	photoKey: string | null;
	archivedAt: number | null;
	defaultStoreName: string | null;
	defaultStoreArchivedAt: number | null;
	lastBoughtAt: number | null;
	lastBoughtStoreName: string | null;
	/** A standard item the household hasn't used or changed, listed under More items (6.13). */
	unusedStandard: boolean;
	conversions: ItemConversion[];
	/** What Meals asks about it, while an amount waits for a conversion (6.20). */
	question: Question | null;
};

/** The standard items' names, spelled as the household got them (design 6.13). */
const STANDARD_NAMES: ReadonlySet<string> = new Set(STANDARD_ITEMS);

/**
 * The Items page: active items, or archived ones, optionally filtered by name. Sorted by name in
 * code rather than in SQL, so "Éclairs" sorts with the E's (MEA-88).
 */
export function listCatalog(householdId: number, archived: boolean, search: string): CatalogItem[] {
	const lastBought = db()
		.select({
			itemId: groceryNeeds.itemId,
			receivedAt: sql<number>`max(${groceryNeeds.receivedAt})`.as('received_at')
		})
		.from(groceryNeeds)
		.where(and(eq(groceryNeeds.householdId, householdId), eq(groceryNeeds.status, 'received')))
		.groupBy(groceryNeeds.itemId)
		.as('last_bought');
	const conversions = Map.groupBy(listConversions(householdId), (conversion) => conversion.itemId);
	const waiting = Map.groupBy(listWaiting(householdId), (amount) => amount.itemId);

	return db()
		.select({
			id: items.id,
			name: items.name,
			notes: items.notes,
			place: items.place,
			photoKey: items.photoKey,
			alwaysHave: items.alwaysHave,
			stockQuantity: items.stockQuantity,
			stockUnit: items.stockUnit,
			minimumQuantity: items.minimumQuantity,
			minimumUnit: items.minimumUnit,
			archivedAt: items.archivedAt,
			defaultStoreName: stores.name,
			defaultStoreArchivedAt: stores.archivedAt,
			lastBoughtAt: lastBought.receivedAt,
			lastBoughtStoreName: sql<string | null>`(select s.name from ${groceryNeeds} n join ${stores} s on s.id = n.store_id
				where n.item_id = ${items.id} and n.status = 'received'
				order by n.received_at desc, n.id desc limit 1)`,
			// Made with the household's standard items, and as it got it (design 6.13): never on
			// the grocery list, ordered or bought, no store, notes or Always have, not counted and
			// without a minimum or conversions (6.20), and the image the standard image check gave it,
			// or none before the check (6.14). Never NULL, which Drizzle wouldn't map. Its name,
			// place and conversions are checked below.
			asGot: sql<boolean>`${items.createdAt} is ${households.standardItemsAddedAt}
				and ${items.notes} is null and ${items.defaultStoreId} is null and not ${items.alwaysHave}
				and ${items.stockQuantity} is null and ${items.minimumQuantity} is null
				and ((${items.standardImageCheckedAt} is null and ${items.photoKey} is null)
					or (${items.photoKey} is not null and ${items.photoKey} is ${items.standardPhotoKey}))
				and not exists (select 1 from ${groceryNeeds} where ${groceryNeeds.itemId} = ${items.id})`.mapWith(
				Boolean
			)
		})
		.from(items)
		.innerJoin(households, eq(households.id, items.householdId))
		.leftJoin(stores, eq(stores.id, items.defaultStoreId))
		.leftJoin(lastBought, eq(lastBought.itemId, items.id))
		.where(
			and(
				eq(items.householdId, householdId),
				archived ? isNotNull(items.archivedAt) : isNull(items.archivedAt),
				search === '' ? undefined : sql`instr(search_key(${items.name}), search_key(${search})) > 0`
			)
		)
		.all()
		.map(({ asGot, stockQuantity, stockUnit, minimumQuantity, minimumUnit, ...item }) => {
			const stock = toStock(stockQuantity, stockUnit);
			const own = conversions.get(item.id) ?? [];
			return {
				...item,
				stock,
				minimum: toStock(minimumQuantity, minimumUnit),
				// A standard item renamed, even only in case, is the household's own (6.13), and so is
				// one moved from where it started (6.21).
				unusedStandard:
					asGot &&
					STANDARD_NAMES.has(item.name) &&
					(item.place === null || item.place === standardPlace(item.name)) &&
					own.length === 0,
				conversions: own,
				question: questionFor({ ...item, stock }, waiting.get(item.id) ?? [], own)
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

export type ItemNameResult = { kind: 'saved' } | { kind: 'taken'; archived: boolean };

/**
 * What a name another item has says, on Items and on a grocery line's sheet (design 7, Items and
 * Grocery list; MEA-311).
 */
export function itemNameProblem(name: string, archived: boolean): string {
	return archived
		? `An archived item is already called ${name}.`
		: `An item is already called ${name}.`;
}

/**
 * Adds an item to the catalog with its notes, place and image, as an AI assistant proposes one
 * (design 6.17), unless an item already has its name, archived ones included.
 */
export function addItem(
	householdId: number,
	item: { name: string; notes: string | null; place: Place | null; photoKey: string | null },
	now: number
): ItemNameResult {
	const existing = findItemByName(householdId, item.name);
	if (existing) return { kind: 'taken', archived: existing.archivedAt !== null };
	const { name, ...details } = item;
	createItem(householdId, name, now, details);
	return { kind: 'saved' };
}

export function updateItem(
	householdId: number,
	itemId: number,
	changes: { name: string; notes: string | null }
): ItemNameResult {
	getItem(householdId, itemId);
	const existing = findItemByName(householdId, changes.name);
	if (existing && existing.id !== itemId) {
		return { kind: 'taken', archived: existing.archivedAt !== null };
	}
	db()
		.update(items)
		.set(changes)
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
	return { kind: 'saved' };
}

/** What's on hand of the item now. */
export function getOnHand(householdId: number, itemId: number): OnHand {
	const item = db()
		.select({
			alwaysHave: items.alwaysHave,
			stockQuantity: items.stockQuantity,
			stockUnit: items.stockUnit
		})
		.from(items)
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.get();
	if (!item) error(404, 'Not found');
	return { alwaysHave: item.alwaysHave, stock: toStock(item.stockQuantity, item.stockUnit) };
}

/** Forgets what's waiting for a conversion, which what's on hand as someone sets it covers. */
function dropWaiting(householdId: number, itemId: number): void {
	db()
		.delete(waitingAmounts)
		.where(and(eq(waitingAmounts.itemId, itemId), eq(waitingAmounts.householdId, householdId)))
		.run();
}

/**
 * Has what's on hand of the item, as it's now counted, cover every dinner that has come off by now,
 * so changing those doesn't change it (design 6.20, MEA-332).
 */
export function coverPastDinners(householdId: number, itemId: number): void {
	db()
		.delete(takenAmounts)
		.where(and(eq(takenAmounts.itemId, itemId), eq(takenAmounts.householdId, householdId)))
		.run();
	const through = sql`(select ${households.dinnersUsedThrough} from ${households}
		where ${households.id} = ${householdId})`;
	db()
		.update(items)
		.set({ countedThrough: through })
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}

/**
 * Sets whether the household always has the item (design 6.20). One they always have isn't counted
 * and has no minimum, so it loses any amount it had of either.
 */
export function setAlwaysHave(householdId: number, itemId: number, alwaysHave: boolean): void {
	transaction(() => {
		getItem(householdId, itemId);
		dropWaiting(householdId, itemId);
		db()
			.update(items)
			.set(
				alwaysHave
					? {
							alwaysHave,
							stockQuantity: null,
							stockUnit: null,
							minimumQuantity: null,
							minimumUnit: null
						}
					: { alwaysHave }
			)
			.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
			.run();
	});
}

/**
 * Sets how much of the item someone counted on hand, or for null, that it isn't counted. Either way
 * it's no longer one they always have (design 6.20).
 */
export function setItemStock(householdId: number, itemId: number, stock: Stock | null): void {
	transaction(() => {
		getItem(householdId, itemId);
		dropWaiting(householdId, itemId);
		coverPastDinners(householdId, itemId);
		db()
			.update(items)
			.set({
				alwaysHave: false,
				stockQuantity: stock?.quantity ?? null,
				stockUnit: stock?.unit ?? null
			})
			.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
			.run();
	});
}

/**
 * Sets the least of the item to keep on hand, or for null, that it has no minimum. One with a minimum
 * is no longer one they always have (design 6.20, MEA-334).
 */
export function setItemMinimum(householdId: number, itemId: number, minimum: Stock | null): void {
	getItem(householdId, itemId);
	db()
		.update(items)
		.set(
			minimum === null
				? { minimumQuantity: null, minimumUnit: null }
				: { alwaysHave: false, minimumQuantity: minimum.quantity, minimumUnit: minimum.unit }
		)
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}

/**
 * Sets or clears the item's image (MEA-50). Returns the previous key, so the caller can delete its
 * files, or null when there was none or it didn't change.
 */
export function setItemPhoto(
	householdId: number,
	itemId: number,
	photoKey: string | null
): string | null {
	return transaction(() => {
		const previous = getItem(householdId, itemId).photoKey;
		db()
			.update(items)
			.set({ photoKey })
			.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
			.run();
		return previous === photoKey ? null : previous;
	});
}

/** Sets where the item is kept. One that has a place always keeps one (design 6.21). */
export function setItemPlace(householdId: number, itemId: number, place: Place): void {
	getItem(householdId, itemId);
	db()
		.update(items)
		.set({ place })
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}

/**
 * Gives every item without a place, archived ones included, the one for its name, if it has one
 * (design 6.21): items from before places, and any the version a deploy replaces added (4.4). The
 * app does this when it starts. A place an item has never changes.
 */
export function assignAllStandardPlaces(): void {
	transaction(() => {
		const unplaced = db()
			.select({ id: items.id, name: items.name })
			.from(items)
			.where(isNull(items.place))
			.all();
		for (const { id, name } of unplaced) {
			const place = standardPlace(name);
			if (place !== null) db().update(items).set({ place }).where(eq(items.id, id)).run();
		}
	});
}

/** Households with items not yet checked for a standard image, oldest first (design 6.14). */
export function listHouseholdsToCheck(): number[] {
	return db()
		.selectDistinct({ householdId: items.householdId })
		.from(items)
		.where(isNull(items.standardImageCheckedAt))
		.orderBy(asc(items.householdId))
		.all()
		.map((row) => row.householdId);
}

/** The household's items not yet checked for a standard image, archived ones included (6.14). */
export function listUncheckedItems(
	householdId: number
): { id: number; name: string; photoKey: string | null }[] {
	return db()
		.select({ id: items.id, name: items.name, photoKey: items.photoKey })
		.from(items)
		.where(and(eq(items.householdId, householdId), isNull(items.standardImageCheckedAt)))
		.orderBy(asc(items.id))
		.all();
}

/**
 * Records that the item has been checked for a standard image, which happens once (design 6.14).
 * The first time, it takes `photoKey` if it still has no image, and records that it's the
 * standard one (6.13). Returns whether it took it, so the caller can delete the files of a key it
 * didn't.
 */
export function setStandardImage(
	householdId: number,
	itemId: number,
	photoKey: string | null,
	now: number
): boolean {
	return transaction(() => {
		const item = db()
			.select({ photoKey: items.photoKey, checkedAt: items.standardImageCheckedAt })
			.from(items)
			.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
			.get();
		if (!item) error(404, 'Not found');
		if (item.checkedAt !== null) return false;
		const takes = photoKey !== null && item.photoKey === null;
		db()
			.update(items)
			.set(
				takes
					? { photoKey, standardPhotoKey: photoKey, standardImageCheckedAt: now }
					: { standardImageCheckedAt: now }
			)
			.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
			.run();
		return takes;
	});
}

/**
 * Items, archived ones included, checked for a standard image and with an image not recorded as
 * the one the check gave them (design 6.14): any checked before that was recorded (MEA-297), or by
 * the version a deploy replaces (4.4), and any the household gave an image of its own.
 */
export function listUnrecordedImages(): {
	householdId: number;
	id: number;
	name: string;
	photoKey: string;
}[] {
	return db()
		.select({
			householdId: items.householdId,
			id: items.id,
			name: items.name,
			photoKey: sql<string>`${items.photoKey}`
		})
		.from(items)
		.where(
			and(
				isNotNull(items.standardImageCheckedAt),
				isNotNull(items.photoKey),
				isNull(items.standardPhotoKey)
			)
		)
		.orderBy(asc(items.id))
		.all();
}

/**
 * Records that the item's image is the one the standard image check gave it, found to be a copy
 * of its standard photo (6.14), unless its image changed meanwhile.
 */
export function recordStandardImage(householdId: number, itemId: number, photoKey: string): void {
	db()
		.update(items)
		.set({ standardPhotoKey: photoKey })
		.where(
			and(
				eq(items.id, itemId),
				eq(items.householdId, householdId),
				eq(items.photoKey, photoKey)
			)
		)
		.run();
}

/** Archiving only hides an item from suggestions and lists; everything using it keeps working. */
export function setItemArchived(
	householdId: number,
	itemId: number,
	archived: boolean,
	now: number
): void {
	getItem(householdId, itemId);
	db()
		.update(items)
		.set({ archivedAt: archived ? now : null })
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}

/**
 * The item's default store becomes the store it was just ordered or bought from (Q17), or goes
 * back to the one it had, which may be none, when buying it is undone (6.3, MEA-115).
 */
export function setDefaultStore(householdId: number, itemId: number, storeId: number | null): void {
	db()
		.update(items)
		.set({ defaultStoreId: storeId })
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}
