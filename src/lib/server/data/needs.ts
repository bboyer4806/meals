import { error } from '@sveltejs/kit';
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { dateIn } from '../../dates.ts';
import { ALREADY_RECEIVED } from '../../groceries.ts';
import { WORD_UNITS } from '../../ingredient-text.ts';
import { foldCase, formatQuantity, normalizeName } from '../../text.ts';
import { conversionFactor, sameUnit } from '../../units.ts';
import { db, transaction } from '../db/index.ts';
import {
	groceryNeeds,
	items,
	partyAllocations,
	partyItems,
	stores,
	type NeedStatus
} from '../db/schema.ts';
import {
	createItem,
	findItemByName,
	getItem,
	getOnHand,
	itemNameProblem,
	setDefaultStore,
	setItemArchived,
	setItemStock,
	updateItem,
	type Item
} from './items.ts';
import { getStore, requireActiveStore } from './stores.ts';

// The rules in this file are design sections 6.2 to 6.4, how grocery lines keep the party list
// quantities that are part of them (6.15), and how receiving them adds to what's on hand (6.20).

const DAY = 24 * 60 * 60 * 1000;

/**
 * How close two quantities must be to count as the same. Converting between units leaves floating
 * point noise, such as a teaspoon on a line in quarts (6.15).
 */
export const TOLERANCE = 1e-9;

/**
 * A quantity worked out from others, rounded to 9 decimal places to drop the floating point noise
 * adding and subtracting leaves: 1.1 + 2.2 is 3.3, not 3.3000000000000003 (6.5, MEA-92). That
 * moves it by at most half of TOLERANCE, so a line stays in step with its party quantities (6.15).
 */
export function roundQuantity(quantity: number): number {
	return Math.round(quantity * 1e9) / 1e9;
}

/**
 * What a party item's quantity is multiplied by to give its share of a line. A party allocation's
 * unit always converts to its line's (6.15).
 */
export function shareFactor(partyUnit: string | null, lineUnit: string | null): number {
	const factor = conversionFactor(partyUnit, lineUnit);
	if (factor === undefined) {
		throw new Error(`A party quantity in ${partyUnit} can't be part of a line in ${lineUnit}`);
	}
	return factor;
}

type LineAllocation = {
	id: number;
	partyItemId: number;
	quantity: number;
	partyUnit: string | null;
};

/** The party allocations on a line, in the order they were added to Groceries (6.15). */
function allocationsOn(needId: number): LineAllocation[] {
	return db()
		.select({
			id: partyAllocations.id,
			partyItemId: partyAllocations.partyItemId,
			quantity: partyAllocations.quantity,
			partyUnit: partyItems.unit
		})
		.from(partyAllocations)
		.innerJoin(partyItems, eq(partyItems.id, partyAllocations.partyItemId))
		.where(eq(partyAllocations.needId, needId))
		.orderBy(asc(partyAllocations.id))
		.all();
}

/**
 * Keeps a line's party allocations within it once its quantity or unit is changed (6.15). One in a
 * unit the line's no longer converts to comes off it, and when they come to more than the line,
 * the oldest keep theirs and the newest give way.
 */
function fitAllocations(
	householdId: number,
	needId: number,
	quantity: number,
	unit: string | null
): void {
	let room = quantity;
	for (const allocation of allocationsOn(needId)) {
		const factor = conversionFactor(allocation.partyUnit, unit);
		if (factor === undefined || room <= TOLERANCE) {
			db()
				.delete(partyAllocations)
				.where(
					and(eq(partyAllocations.id, allocation.id), eq(partyAllocations.householdId, householdId))
				)
				.run();
		} else if (allocation.quantity * factor <= room + TOLERANCE) {
			room -= allocation.quantity * factor;
		} else {
			db()
				.update(partyAllocations)
				.set({ quantity: room / factor })
				.where(
					and(eq(partyAllocations.id, allocation.id), eq(partyAllocations.householdId, householdId))
				)
				.run();
			room = 0;
		}
	}
}

/**
 * Moves the party allocations a Got fewer received onto its Received line (6.15). Party lists get
 * what arrived before the rest of the list, in the order their quantities were added to Groceries,
 * and an allocation that's only partly covered is split.
 */
function receiveAllocations(
	householdId: number,
	line: GroceryLine,
	receivedId: number,
	received: number
): void {
	let left = received;
	for (const allocation of allocationsOn(line.id)) {
		if (left <= TOLERANCE) return;
		const factor = shareFactor(allocation.partyUnit, line.unit);
		const share = allocation.quantity * factor;
		if (share <= left + TOLERANCE) {
			db()
				.update(partyAllocations)
				.set({ needId: receivedId })
				.where(
					and(eq(partyAllocations.id, allocation.id), eq(partyAllocations.householdId, householdId))
				)
				.run();
			left -= share;
		} else {
			const part = left / factor;
			db()
				.insert(partyAllocations)
				.values({ householdId, partyItemId: allocation.partyItemId, needId: receivedId, quantity: part })
				.run();
			db()
				.update(partyAllocations)
				.set({ quantity: allocation.quantity - part })
				.where(
					and(eq(partyAllocations.id, allocation.id), eq(partyAllocations.householdId, householdId))
				)
				.run();
			left = 0;
		}
	}
}

export type GroceryLine = {
	id: number;
	itemId: number;
	itemName: string;
	itemNotes: string | null;
	itemPhotoKey: string | null;
	quantity: number;
	unit: string | null;
	storeId: number | null;
	storeName: string | null;
	status: NeedStatus;
	note: string | null;
	orderedAt: number | null;
	receivedAt: number | null;
};

function selectLines() {
	return db()
		.select({
			id: groceryNeeds.id,
			itemId: groceryNeeds.itemId,
			itemName: items.name,
			itemNotes: items.notes,
			itemPhotoKey: items.photoKey,
			quantity: groceryNeeds.quantity,
			unit: groceryNeeds.unit,
			storeId: groceryNeeds.storeId,
			storeName: stores.name,
			status: groceryNeeds.status,
			note: groceryNeeds.note,
			orderedAt: groceryNeeds.orderedAt,
			receivedAt: groceryNeeds.receivedAt
		})
		.from(groceryNeeds)
		.innerJoin(items, eq(items.id, groceryNeeds.itemId))
		.leftJoin(stores, eq(stores.id, groceryNeeds.storeId));
}

export function getLine(householdId: number, needId: number): GroceryLine {
	const line = selectLines()
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.get();
	if (!line) error(404, 'Not found');
	return line;
}

function receivedToday(line: GroceryLine, timeZone: string, now: number): boolean {
	return line.receivedAt !== null && dateIn(line.receivedAt, timeZone) === dateIn(now, timeZone);
}

/** The list: everything To Order or Ordered, plus what was received today (addition 2.2.3). */
export function listActiveLines(householdId: number, timeZone: string, now: number): GroceryLine[] {
	return selectLines()
		.where(
			and(
				eq(groceryNeeds.householdId, householdId),
				or(
					inArray(groceryNeeds.status, ['to_order', 'ordered']),
					// Today in any time zone started less than two days ago.
					gt(groceryNeeds.receivedAt, now - 2 * DAY)
				)
			)
		)
		.all()
		.filter((line) => line.status !== 'received' || receivedToday(line, timeZone, now));
}

/** The lines To Order, oldest first, for the grocery list email (6.16). */
export function listToOrderLines(householdId: number): GroceryLine[] {
	return selectLines()
		.where(and(eq(groceryNeeds.householdId, householdId), eq(groceryNeeds.status, 'to_order')))
		.orderBy(asc(groceryNeeds.id))
		.all();
}

/** Received lines, newest first, optionally filtered by item name. */
export function listHistory(householdId: number, search: string, limit: number): GroceryLine[] {
	return selectLines()
		.where(
			and(
				eq(groceryNeeds.householdId, householdId),
				eq(groceryNeeds.status, 'received'),
				search === '' ? undefined : sql`instr(search_key(${items.name}), search_key(${search})) > 0`
			)
		)
		.orderBy(desc(groceryNeeds.receivedAt), desc(groceryNeeds.id))
		.limit(limit)
		.all();
}

export type StoreChoice = 'usual' | 'none' | number;

export type AddInput = {
	itemName: string;
	quantity: number;
	unit: string | null;
	store: StoreChoice;
	/** How the person answered a previous prompt for this same add. */
	resolution: 'none' | 'restore' | 'update' | 'add';
};

/** A quantity and its unit, or with no unit, a count (6.5). */
export type Amount = { quantity: number; unit: string | null };

/**
 * What an add asks before it's done: whether to restore an archived item (6.10), or what to do
 * about the item's lines already on the list (6.4, Q22).
 */
export type AddQuestion =
	| { kind: 'archived'; itemName: string }
	| {
			kind: 'duplicate';
			status: 'to_order' | 'ordered';
			itemName: string;
			/** What the lines asked about come to, with storeName (onList). */
			amounts: Amount[];
			storeName: string | null;
			suggestedQuantity: number;
			suggestedUnit: string | null;
	  };

export type AddResult = { kind: 'added' } | { kind: 'updated' } | AddQuestion;

/**
 * What lines of an item, oldest first, come to, as the question about an item already on the list
 * says it (6.4, MEA-225): their quantities added up for each unit, however it's spelled (6.5), in
 * the unit as the oldest line in it has it, and the store they're all at, or null for no store or
 * more than one.
 */
function onList(lines: GroceryLine[]): { amounts: Amount[]; storeName: string | null } {
	const amounts: Amount[] = [];
	for (const line of lines) {
		const same = amounts.find((amount) => sameUnit(amount.unit, line.unit));
		if (same) same.quantity = roundQuantity(same.quantity + line.quantity);
		else amounts.push({ quantity: line.quantity, unit: line.unit });
	}
	const oneStore = lines.every((line) => line.storeId === lines[0]?.storeId);
	return { amounts, storeName: oneStore ? (lines[0]?.storeName ?? null) : null };
}

/**
 * Deletes lines whose quantities another line of the same item takes over, moving their party
 * allocations to it first, so the parties' quantities stay on Groceries (6.15). The caller sets
 * what that line holds now.
 */
function foldInto(householdId: number, intoId: number, lines: GroceryLine[]): void {
	const ids = lines.map((line) => line.id);
	db()
		.update(partyAllocations)
		.set({ needId: intoId })
		.where(and(eq(partyAllocations.householdId, householdId), inArray(partyAllocations.needId, ids)))
		.run();
	db()
		.delete(groceryNeeds)
		.where(and(eq(groceryNeeds.householdId, householdId), inArray(groceryNeeds.id, ids)))
		.run();
}

export function storeForNewLine(householdId: number, item: Item, store: StoreChoice): number | null {
	if (store === 'none') return null;
	if (store === 'usual') {
		if (item.defaultStoreId === null) return null;
		return getStore(householdId, item.defaultStoreId).archivedAt === null
			? item.defaultStoreId
			: null;
	}
	return requireActiveStore(householdId, store).id;
}

/** Adds an item to the list, creating the item if the name is new (Q1, Q18, Q22). */
export function addNeed(householdId: number, input: AddInput, now: number): AddResult {
	return transaction(() => {
		const name = normalizeName(input.itemName);
		let item = findItemByName(householdId, name);
		if (item && item.archivedAt !== null) {
			if (input.resolution !== 'restore') return { kind: 'archived', itemName: item.name };
			setItemArchived(householdId, item.id, false, now);
		}
		item ??= createItem(householdId, name, now);

		const open = selectLines()
			.where(
				and(
					eq(groceryNeeds.householdId, householdId),
					eq(groceryNeeds.itemId, item.id),
					inArray(groceryNeeds.status, ['to_order', 'ordered'])
				)
			)
			.orderBy(asc(groceryNeeds.id))
			.all();
		// The question and its Update cover all of the item's To Order lines, and Update leaves the
		// item only the oldest, so the list never asks for more than people meant (6.4, MEA-225).
		const toOrder = open.filter((line) => line.status === 'to_order');
		const [oldest, ...others] = toOrder;
		const ordered = open.find((line) => line.status === 'ordered');

		if (oldest) {
			if (input.resolution === 'update') {
				foldInto(householdId, oldest.id, others);
				db()
					.update(groceryNeeds)
					.set({ quantity: input.quantity, unit: input.unit })
					.where(and(eq(groceryNeeds.id, oldest.id), eq(groceryNeeds.householdId, householdId)))
					.run();
				fitAllocations(householdId, oldest.id, input.quantity, input.unit);
				return { kind: 'updated' };
			}
			const { amounts, storeName } = onList(toOrder);
			// The same unit, however it's spelled, suggests the sum in the line's unit (6.4, MEA-93).
			const total = amounts.length === 1 ? amounts[0] : undefined;
			const same = total !== undefined && sameUnit(total.unit, input.unit);
			return {
				kind: 'duplicate',
				status: 'to_order',
				itemName: item.name,
				amounts,
				storeName,
				suggestedQuantity: same ? roundQuantity(total.quantity + input.quantity) : input.quantity,
				suggestedUnit: same ? total.unit : input.unit
			};
		}
		if (ordered && input.resolution !== 'add') {
			return {
				kind: 'duplicate',
				status: 'ordered',
				itemName: item.name,
				...onList([ordered]),
				suggestedQuantity: input.quantity,
				suggestedUnit: input.unit
			};
		}

		db()
			.insert(groceryNeeds)
			.values({
				householdId,
				itemId: item.id,
				quantity: input.quantity,
				unit: input.unit,
				storeId: storeForNewLine(householdId, item, input.store),
				status: 'to_order',
				createdAt: now
			})
			.run();
		return { kind: 'added' };
	});
}

/**
 * Add again on a received line in Grocery History, or an answer to the question it asked, which
 * sends the amount the question was about (6.4, MEA-295).
 */
export type AgainInput =
	| { id: number; resolution: 'none' }
	| { id: number; resolution: 'restore' | 'update' | 'add'; quantity: number; unit: string | null };

/**
 * The store Add again puts a received line's item at (6.4): the one it was received at, or once
 * that's archived, the item's usual store, as the add bar fills in, which is No store when that's
 * archived too or the item has none (6.3).
 */
function storeAgain(householdId: number, line: GroceryLine): StoreChoice {
	if (line.storeId !== null && getStore(householdId, line.storeId).archivedAt === null) {
		return line.storeId;
	}
	return 'usual';
}

/**
 * Adds a received line's item to the list again, from Grocery History (6.4, MEA-295), as the add
 * bar adds it: with the line's amount, or the one an answer sends, at storeAgain's store and
 * without the line's note. It asks the add bar's questions, finds the item by its name as the
 * add bar does, and leaves the line as it is. A line that isn't received, such as one whose
 * check-off was undone since, isn't history, so it's not found. Returns what the add did or asks,
 * with the amount it was for.
 */
export function addAgain(
	householdId: number,
	input: AgainInput,
	now: number
): { result: AddResult; asked: Amount } {
	return transaction(() => {
		const line = getLine(householdId, input.id);
		if (line.status !== 'received') error(404, 'Not found');
		const from = input.resolution === 'none' ? line : input;
		const asked = { quantity: from.quantity, unit: from.unit };
		const store = storeAgain(householdId, line);
		const result = addNeed(
			householdId,
			{ itemName: line.itemName, ...asked, store, resolution: input.resolution },
			now
		);
		return { result, asked };
	});
}

/**
 * The store a line is ordered or received from: the one picked in the request, or the line's
 * own. A line with neither can't change status; the page asks for a store first. Only a newly
 * picked store must be active.
 */
export function storeForStatusChange(
	householdId: number,
	line: GroceryLine,
	storeId: number | undefined
): number {
	// The line's own store keeps working even if it was archived since (design 6.10).
	if (storeId !== undefined && storeId !== line.storeId) {
		return requireActiveStore(householdId, storeId).id;
	}
	if (line.storeId === null) error(400, 'Pick a store first');
	return line.storeId;
}

/**
 * What receiving a line replaces, kept on it so undoing puts it back (addition 2.2.3, MEA-115):
 * its store, and when it's To Order, the item's default store, which receiving makes its store
 * (6.3). Read before receiving changes either.
 */
export function replacedByReceiving(householdId: number, line: GroceryLine) {
	return {
		storeBeforeReceived: line.storeId,
		defaultStoreBeforeReceived:
			line.status === 'to_order' ? getItem(householdId, line.itemId).defaultStoreId : null
	};
}

// Each common word unit's singular, by its plural (ingredient-text.ts).
const SINGULARS = new Map(WORD_UNITS.map(([singular, plural]) => [plural, singular]));

/**
 * What a line's amount is multiplied by to give the same amount in its item's stock's unit, or
 * undefined when it doesn't convert (6.5). Unlike on the lists, a common word unit and its plural
 * are one unit, so 2 cans add to a stock of 1 can (6.20, MEA-208).
 */
function stockFactor(lineUnit: string | null, stockUnit: string | null): number | undefined {
	const singular = (unit: string | null) =>
		unit === null ? null : (SINGULARS.get(foldCase(unit)) ?? unit);
	return conversionFactor(singular(lineUnit), singular(stockUnit));
}

/**
 * Adds a line that was just received to its item's stock, but for its parts for party lists, and
 * records on the line what it added, if anything, for undoing to take back off (6.20, MEA-330).
 * The stock keeps its unit, and an item that isn't counted starts with the line's amount. Nothing
 * is added for an item the household always has, or when the line's unit doesn't convert to the
 * stock's. The line can still have a record from before, as the release before this one leaves it
 * when it undoes a line during a deploy.
 */
function addToStock(householdId: number, needId: number): void {
	const line = getLine(householdId, needId);
	const forParties = allocationsOn(needId).reduce(
		(sum, { quantity, partyUnit }) => sum + quantity * shareFactor(partyUnit, line.unit),
		0
	);
	const own = roundQuantity(line.quantity - forParties);
	const { alwaysHave, stock } = getOnHand(householdId, line.itemId);
	const { quantity, unit } = stock ?? { quantity: 0, unit: line.unit };
	const factor = stockFactor(line.unit, unit);
	const adds = own > TOLERANCE && !alwaysHave && factor !== undefined;
	if (adds) {
		const total = roundQuantity(quantity + own * factor);
		setItemStock(householdId, line.itemId, { quantity: total, unit });
	}
	db()
		.update(groceryNeeds)
		.set({
			stockAdded: adds ? own : null,
			countedBeforeReceived: adds ? stock !== null : null
		})
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.run();
}

/**
 * Takes what receiving a line added back off its item's stock, which never goes below none left
 * (6.20, MEA-330). When nothing is left of an item that wasn't counted before, it's Not counted
 * again. One that's no longer counted, or in a unit the line's no longer converts to, stays as it
 * is.
 */
function takeBackStock(
	householdId: number,
	line: GroceryLine,
	added: number,
	countedBefore: boolean
): void {
	const { stock } = getOnHand(householdId, line.itemId);
	if (stock === null) return;
	const factor = stockFactor(line.unit, stock.unit);
	if (factor === undefined) return;
	const quantity = Math.max(0, roundQuantity(stock.quantity - added * factor));
	const counted = quantity > 0 || countedBefore;
	setItemStock(householdId, line.itemId, counted ? { quantity, unit: stock.unit } : null);
}

export function markOrdered(
	householdId: number,
	needId: number,
	storeId: number | undefined,
	now: number
): void {
	transaction(() => {
		const line = getLine(householdId, needId);
		if (line.status !== 'to_order') error(400, 'Only lines to order can be marked ordered');
		const store = storeForStatusChange(householdId, line, storeId);
		db()
			.update(groceryNeeds)
			.set({ status: 'ordered', storeId: store, orderedAt: now })
			.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
			.run();
		setDefaultStore(householdId, line.itemId, store);
	});
}

export function markReceived(
	householdId: number,
	needId: number,
	storeId: number | undefined,
	now: number
): void {
	transaction(() => {
		const line = getLine(householdId, needId);
		if (line.status === 'received') error(400, ALREADY_RECEIVED);
		const store = storeForStatusChange(householdId, line, storeId);
		db()
			.update(groceryNeeds)
			.set({
				status: 'received',
				storeId: store,
				receivedAt: now,
				...replacedByReceiving(householdId, line)
			})
			.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
			.run();
		addToStock(householdId, needId);
		if (line.status === 'to_order') setDefaultStore(householdId, line.itemId, store);
	});
}

/**
 * Marks the To Order lines a store's confirmation counted as Ordered (6.2). The list doesn't
 * update itself (Q11), so a line added since isn't among them, and a counted line that's no
 * longer To Order at the store is left as it is. Returns how many changed.
 */
export function markAllOrdered(
	householdId: number,
	storeId: number,
	needIds: number[],
	now: number
): number {
	return transaction(() => {
		getStore(householdId, storeId);
		const lines = db()
			.update(groceryNeeds)
			.set({ status: 'ordered', orderedAt: now })
			.where(
				and(
					eq(groceryNeeds.householdId, householdId),
					eq(groceryNeeds.storeId, storeId),
					eq(groceryNeeds.status, 'to_order'),
					inArray(groceryNeeds.id, needIds)
				)
			)
			.returning({ itemId: groceryNeeds.itemId })
			.all();
		for (const line of lines) setDefaultStore(householdId, line.itemId, storeId);
		return lines.length;
	});
}

/**
 * Marks the Ordered lines a store's confirmation counted as Received, leaving a counted line
 * that's no longer Ordered at the store as it is (6.2, Q11). Returns how many changed.
 */
export function markAllReceived(
	householdId: number,
	storeId: number,
	needIds: number[],
	now: number
): number {
	return transaction(() => {
		getStore(householdId, storeId);
		// Ordered lines keep their store, and receiving them leaves the default store as it is
		// (6.3), so the store is all it replaces (MEA-115).
		const lines = db()
			.update(groceryNeeds)
			.set({ status: 'received', receivedAt: now, storeBeforeReceived: storeId })
			.where(
				and(
					eq(groceryNeeds.householdId, householdId),
					eq(groceryNeeds.storeId, storeId),
					eq(groceryNeeds.status, 'ordered'),
					inArray(groceryNeeds.id, needIds)
				)
			)
			.returning({ id: groceryNeeds.id })
			.all();
		for (const line of lines) addToStock(householdId, line.id);
		return lines.length;
	});
}

/** An ordered line that didn't arrive goes back to To Order, keeping its store (Q20). */
export function markDidntCome(householdId: number, needId: number): void {
	const line = getLine(householdId, needId);
	if (line.status !== 'ordered') error(400, 'Only ordered lines can be marked as not arrived');
	db()
		.update(groceryNeeds)
		.set({ status: 'to_order', orderedAt: null })
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.run();
}

/**
 * Some of a line arrived or was bought: a Received line is split off for that amount, and the
 * original stays To Order with the rest (Q20). Party lists get what arrived first (6.15). A rest
 * that rounds to nothing means all of it arrived, so the whole line is received (6.2, MEA-92).
 */
export function markGotFewer(
	householdId: number,
	needId: number,
	receivedQuantity: number,
	storeId: number | undefined,
	now: number
): void {
	transaction(() => {
		const line = getLine(householdId, needId);
		if (line.status === 'received') error(400, ALREADY_RECEIVED);
		if (!(receivedQuantity > 0 && receivedQuantity < line.quantity)) {
			error(400, `Enter an amount less than ${formatQuantity(line.quantity)}`);
		}
		const rest = roundQuantity(line.quantity - receivedQuantity);
		if (rest === 0) {
			markReceived(householdId, needId, storeId, now);
			return;
		}
		const store = storeForStatusChange(householdId, line, storeId);
		const received = db()
			.insert(groceryNeeds)
			.values({
				householdId,
				itemId: line.itemId,
				quantity: receivedQuantity,
				unit: line.unit,
				storeId: store,
				status: 'received',
				note: line.note,
				createdAt: now,
				orderedAt: line.orderedAt,
				receivedAt: now,
				...replacedByReceiving(householdId, line)
			})
			.returning({ id: groceryNeeds.id })
			.get();
		receiveAllocations(householdId, line, received.id, receivedQuantity);
		addToStock(householdId, received.id);
		db()
			.update(groceryNeeds)
			.set({
				quantity: rest,
				storeId: store,
				status: 'to_order',
				orderedAt: null
			})
			.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
			.run();
		if (line.status === 'to_order') setDefaultStore(householdId, line.itemId, store);
	});
}

/**
 * What receiving a received line replaced, kept on it by replacedByReceiving (MEA-115), and what it
 * added to stock, kept by addToStock (MEA-330).
 */
export function replacedWhenReceived(householdId: number, needId: number) {
	const replaced = db()
		.select({
			storeId: groceryNeeds.storeBeforeReceived,
			defaultStoreId: groceryNeeds.defaultStoreBeforeReceived,
			stockAdded: groceryNeeds.stockAdded,
			countedBefore: groceryNeeds.countedBeforeReceived
		})
		.from(groceryNeeds)
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.get();
	if (!replaced) error(404, 'Not found');
	return replaced;
}

/**
 * Puts a received line back to Ordered or To Order with the store it had (addition 2.2.3), and
 * takes what it added to stock back off (6.20). When receiving it made its store the item's default
 * store, the default goes back to what it was, if it's still that store (6.3, MEA-115). Undoing on
 * Groceries and unchecking on a party list both do it (6.15, MEA-275).
 */
export function unreceiveLine(householdId: number, line: GroceryLine): void {
	const replaced = replacedWhenReceived(householdId, line.id);
	db()
		.update(groceryNeeds)
		.set({
			status: line.orderedAt === null ? 'to_order' : 'ordered',
			storeId: replaced.storeId,
			receivedAt: null,
			storeBeforeReceived: null,
			defaultStoreBeforeReceived: null,
			stockAdded: null,
			countedBeforeReceived: null
		})
		.where(and(eq(groceryNeeds.id, line.id), eq(groceryNeeds.householdId, householdId)))
		.run();
	// Only receiving a line that was To Order changed the default store (6.3).
	const defaultStoreId = getItem(householdId, line.itemId).defaultStoreId;
	if (line.orderedAt === null && defaultStoreId === line.storeId) {
		setDefaultStore(householdId, line.itemId, replaced.defaultStoreId);
	}
	if (replaced.stockAdded !== null) {
		takeBackStock(householdId, line, replaced.stockAdded, replaced.countedBefore === true);
	}
}

/**
 * Puts a line that's back To Order into the item's oldest other To Order line with the same unit,
 * however it's spelled (6.5), store and note, so undoing what Got fewer received leaves the line it
 * was split from as it was (6.2, MEA-225). That line keeps its unit and takes the line's party
 * allocations (6.15). Returns the id of the line that has the quantity now.
 */
function rejoinToOrder(householdId: number, line: GroceryLine): number {
	const into = selectLines()
		.where(
			and(
				eq(groceryNeeds.householdId, householdId),
				eq(groceryNeeds.itemId, line.itemId),
				eq(groceryNeeds.status, 'to_order')
			)
		)
		.orderBy(asc(groceryNeeds.id))
		.all()
		.find(
			(other) =>
				other.id !== line.id &&
				other.storeId === line.storeId &&
				other.note === line.note &&
				sameUnit(other.unit, line.unit)
		);
	if (!into) return line.id;
	db()
		.update(groceryNeeds)
		.set({ quantity: roundQuantity(into.quantity + line.quantity) })
		.where(and(eq(groceryNeeds.id, into.id), eq(groceryNeeds.householdId, householdId)))
		.run();
	foldInto(householdId, into.id, [line]);
	return into.id;
}

/**
 * Undoes a mis-tap: a line received today goes back as it was (unreceiveLine; addition 2.2.3), and
 * one back To Order joins the line it was split from (rejoinToOrder). Returns the id of the line
 * that has it now, its own or the one it joined.
 */
export function undoReceived(
	householdId: number,
	needId: number,
	timeZone: string,
	now: number
): number {
	return transaction(() => {
		const line = getLine(householdId, needId);
		if (line.status !== 'received' || !receivedToday(line, timeZone, now)) {
			error(400, 'Only lines received today can be undone');
		}
		unreceiveLine(householdId, line);
		const back = getLine(householdId, needId);
		return back.status === 'to_order' ? rejoinToOrder(householdId, back) : back.id;
	});
}

export type LineChanges = {
	quantity: number;
	unit: string | null;
	storeId: number | null;
	note: string | null;
};

/**
 * Refuses a change to a line that's received, or one that gives it a store it can't have (6.2): an
 * ordered line needs one, and a store other than its own must be active. Its own keeps working if
 * it was archived since (6.10). Its sheet and dragging it to another store share these rules
 * (MEA-282).
 */
function checkEditable(householdId: number, line: GroceryLine, storeId: number | null): void {
	if (line.status === 'received') error(400, 'Received lines can no longer be edited');
	if (storeId === null && line.status === 'ordered') error(400, 'An ordered line needs a store');
	if (storeId !== null && storeId !== line.storeId) requireActiveStore(householdId, storeId);
}

export function updateLine(householdId: number, needId: number, changes: LineChanges): void {
	transaction(() => {
		checkEditable(householdId, getLine(householdId, needId), changes.storeId);
		db()
			.update(groceryNeeds)
			.set(changes)
			.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
			.run();
		fitAllocations(householdId, needId, changes.quantity, changes.unit);
	});
}

/**
 * Moves a line To Order or Ordered to another store, or a line To Order to No store, as dragging
 * it onto that store's group on the list does (design 7, Grocery list; MEA-281). Only the line's
 * store changes: its amount, note and status stay as they are, and so does the item's default
 * store, which only a line leaving To Order changes (6.3, MEA-282).
 */
export function moveLine(householdId: number, needId: number, storeId: number | null): void {
	transaction(() => {
		checkEditable(householdId, getLine(householdId, needId), storeId);
		db()
			.update(groceryNeeds)
			.set({ storeId })
			.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
			.run();
	});
}

/** Saves the edit sheet's changes, then applies a status change to the line, as one change. */
export function withLineChanges(
	householdId: number,
	needId: number,
	changes: LineChanges,
	statusChange: () => void
): void {
	transaction(() => {
		updateLine(householdId, needId, changes);
		statusChange();
	});
}

/**
 * Saves the name on a line's sheet, then applies `change`, the rest of the sheet, as one change
 * (design 7, Grocery list; MEA-311). A name other than the item's renames the item, as Items does:
 * everywhere in the household, on its other lines and in history, recipes and party lists, and
 * refused when another item has the name, archived or not. The same name changes nothing.
 */
export function withItemName<T>(
	householdId: number,
	needId: number,
	itemName: string,
	change: () => T
): T {
	return transaction(() => {
		const line = getLine(householdId, needId);
		if (itemName !== line.itemName) {
			const renamed = updateItem(householdId, line.itemId, { name: itemName, notes: line.itemNotes });
			if (renamed.kind === 'taken') error(400, itemNameProblem(itemName, renamed.archived));
		}
		return change();
	});
}

/** Deleting a line deletes its party allocations, so their party items need adding again (6.15). */
export function deleteLine(householdId: number, needId: number): void {
	const line = getLine(householdId, needId);
	if (line.status === 'received') error(400, 'Received lines are kept as history');
	db()
		.delete(groceryNeeds)
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.run();
}
