import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DishRole } from '../../menu.ts';
import { foldCase, normalizeName } from '../../text.ts';
import { db } from '../db/index.ts';
import { groceryNeeds, items, partyAllocations, partyItems, partyLists } from '../db/schema.ts';
import {
	expectHttpError,
	freshDb,
	ingredient,
	makeDinner,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '../testing.ts';
import { setDishArchived } from './dishes.ts';
import {
	findItemByName,
	getOnHand,
	listCatalog,
	setDefaultStore,
	setItemArchived,
	setItemStock
} from './items.ts';
import {
	addNeed,
	deleteLine,
	listActiveLines,
	listHistory,
	markAllOrdered,
	markAllReceived,
	markGotFewer,
	markOrdered,
	markReceived,
	undoReceived,
	updateLine,
	type GroceryLine
} from './needs.ts';
import {
	addDinnerToPartyList,
	addPartyItem,
	addPartyItemToGroceries,
	addToGroceries,
	createPartyList,
	deletePartyList,
	getPartyList,
	listPartyLists,
	markBought,
	removePartyItem,
	renamePartyList,
	setPartyItemQuantity,
	unmarkBought,
	type PartyListChoice
} from './party-lists.ts';

const TZ = 'America/Chicago';
// Sat 2026-10-03 12:00 in Chicago.
const NOON = Date.UTC(2026, 9, 3, 17, 0);

let householdId: number;
let walmart: number;
let aldi: number;

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold(TZ));
	walmart = makeStore(householdId, 'Walmart');
	aldi = makeStore(householdId, 'Aldi');
});

function newList(name: string): number {
	return createPartyList(householdId, name, NOON);
}

/** The thing on a party list whose item has this name, ignoring case and spacing. */
function thing(listId: number, itemName: string) {
	const key = foldCase(normalizeName(itemName));
	const found = getPartyList(householdId, listId).items.find((t) => foldCase(t.itemName) === key);
	if (!found) throw new Error(`${itemName} isn't on the list`);
	return found;
}

/** Adds something to a party list, and returns it as the list shows it. */
function addThing(listId: number, itemName: string, quantity: number, unit: string | null = null) {
	addPartyItem(householdId, listId, { itemName, quantity, unit }, NOON);
	return thing(listId, itemName);
}

function addToList(listId: number, ...things: { id: number }[]) {
	return addToGroceries(householdId, listId, things.map((t) => t.id), NOON);
}

/** Adds a line to the grocery list from the add bar, at Walmart unless another store is given. */
function addRegular(itemName: string, quantity: number, unit: string | null, store: number = walmart) {
	expect(addNeed(householdId, { itemName, quantity, unit, store, resolution: 'none' }, NOON)).toEqual({
		kind: 'added'
	});
}

function itemLines(itemName: string): GroceryLine[] {
	return listActiveLines(householdId, TZ, NOON)
		.filter((line) => line.itemName === itemName)
		.sort((a, b) => a.id - b.id);
}

/** The item's lines on the grocery list as [status, quantity, unit], oldest first. */
function linesOf(itemName: string) {
	return itemLines(itemName).map((line) => [line.status, line.quantity, line.unit]);
}

function lineOf(itemName: string, status: GroceryLine['status']): GroceryLine {
	const line = itemLines(itemName).find((l) => l.status === status);
	if (!line) throw new Error(`${itemName} has no ${status} line`);
	return line;
}

function defaultStoreOf(itemId: number) {
	return db().select().from(items).where(eq(items.id, itemId)).get()?.defaultStoreId;
}

function expectRefused(run: () => unknown, message: string) {
	try {
		run();
	} catch (e) {
		expect(isHttpError(e, 400) ? e.body.message : String(e)).toBe(message);
		return;
	}
	expect.fail(`expected "${message}", but nothing was refused`);
}

describe('party lists', () => {
	it('lists them by name with how many of their things are bought', () => {
		const picnic = newList('Picnic');
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 2, 'bags');
		addThing(birthday, 'Soda', 6);
		markBought(householdId, birthday, chips.id, undefined, NOON);
		expect(listPartyLists(householdId)).toEqual([
			{ id: birthday, name: 'Birthday', itemCount: 2, doneCount: 1 },
			{ id: picnic, name: 'Picnic', itemCount: 0, doneCount: 0 }
		]);
	});

	it('renames them, keeping names unique ignoring case', () => {
		const birthday = newList('Birthday');
		newList('Fête');
		expectRefused(() => newList('BIRTHDAY'), 'You already have a party list called BIRTHDAY.');
		expectRefused(() => newList('FÊTE'), 'You already have a party list called FÊTE.');
		expectRefused(
			() => renamePartyList(householdId, birthday, 'fête'),
			'You already have a party list called fête.'
		);
		renamePartyList(householdId, birthday, 'BIRTHDAY');
		expect(getPartyList(householdId, birthday).name).toBe('BIRTHDAY');
	});

	it("never shows or changes another household's lists", () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 2, 'bags');
		const other = makeHousehold(TZ).householdId;
		expect(listPartyLists(other)).toEqual([]);
		expectHttpError(() => getPartyList(other, birthday), 404);
		expectHttpError(() => renamePartyList(other, birthday, 'Mine'), 404);
		expectHttpError(() => deletePartyList(other, birthday), 404);
		const input = { itemName: 'Soda', quantity: 1, unit: null };
		expectHttpError(() => addPartyItem(other, birthday, input, NOON), 404);
		expectHttpError(() => addToGroceries(other, birthday, [chips.id], NOON), 404);
		expectHttpError(() => markBought(other, birthday, chips.id, walmart, NOON), 404);
		expectHttpError(() => unmarkBought(other, birthday, chips.id, NOON), 404);
		expectHttpError(() => setPartyItemQuantity(other, birthday, chips.id, 5, NOON), 404);
		expectHttpError(() => removePartyItem(other, birthday, chips.id), 404);
		// Nor through a list of their own.
		const theirs = createPartyList(other, 'Theirs', NOON);
		expectHttpError(() => markBought(other, theirs, chips.id, undefined, NOON), 404);
		expect(addToGroceries(other, theirs, [chips.id], NOON)).toBe(0);
		expect(thing(birthday, 'Chips')).toMatchObject({ quantity: 2, bought: 0, onGroceries: 0 });
	});

	it('rejects an allocation that points at another household in the database itself', () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 2, 'bags');
		addToList(birthday, chips);
		const other = makeHousehold(TZ).householdId;
		expect(() =>
			db()
				.insert(partyAllocations)
				.values({
					householdId: other,
					partyItemId: chips.id,
					needId: lineOf('Chips', 'to_order').id,
					quantity: 1
				})
				.run()
		).toThrow(/FOREIGN KEY/);
	});
});

describe("another household's party list", () => {
	/** The household's party lists, their things and allocations, and its lines, as stored. */
	function rowsOf(household: number) {
		return {
			lists: db().select().from(partyLists).where(eq(partyLists.householdId, household)).all(),
			things: db().select().from(partyItems).where(eq(partyItems.householdId, household)).all(),
			allocations: db()
				.select()
				.from(partyAllocations)
				.where(eq(partyAllocations.householdId, household))
				.all(),
			lines: db().select().from(groceryNeeds).where(eq(groceryNeeds.householdId, household)).all()
		};
	}

	it("can't be renamed, changed, checked off or deleted, and stays as it was (4.5)", () => {
		const other = makeHousehold(TZ).householdId;
		const list = createPartyList(other, 'Cookout', NOON);
		addPartyItem(other, list, { itemName: 'Chips', quantity: 2, unit: 'bags' }, NOON);
		addPartyItem(other, list, { itemName: 'Soda', quantity: 6, unit: null }, NOON);
		const [chips, soda] = getPartyList(other, list).items;
		if (!chips || !soda) throw new Error('Expected Chips and Soda');
		addToGroceries(other, list, [chips.id], NOON);
		markBought(other, list, soda.id, undefined, NOON);
		const [line] = listActiveLines(other, TZ, NOON);
		if (!line) throw new Error('Expected the line for the chips');
		const before = rowsOf(other);

		expectHttpError(() => renamePartyList(householdId, list, 'Mine'), 404);
		expectHttpError(() => setPartyItemQuantity(householdId, list, chips.id, 1, NOON), 404);
		expectHttpError(() => addPartyItemToGroceries(householdId, list, chips.id, NOON), 404);
		expectHttpError(() => markBought(householdId, list, chips.id, walmart, NOON), 404);
		expectHttpError(() => unmarkBought(householdId, list, soda.id, NOON), 404);
		expectHttpError(() => removePartyItem(householdId, list, chips.id), 404);
		expectHttpError(() => deletePartyList(householdId, list), 404);
		// Nor through its line on Groceries, which holds the chips' allocation (6.15).
		const changes = { quantity: 1, unit: null, storeId: null, note: null };
		expectHttpError(() => updateLine(householdId, line.id, changes), 404);
		expectHttpError(() => markGotFewer(householdId, line.id, 1, walmart, NOON), 404);
		expectHttpError(() => deleteLine(householdId, line.id), 404);
		expect(rowsOf(other)).toEqual(before);
	});
});

describe('things on a list', () => {
	it('come from the household’s items, adding new names to them, once per list', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		expect(addThing(birthday, '  Paper   plates ', 20)).toMatchObject({
			itemName: 'Paper plates',
			quantity: 20,
			unit: null,
			bought: 0,
			onGroceries: 0,
			toAdd: 20,
			done: false
		});
		expectRefused(() => addThing(birthday, 'paper PLATES', 10), 'Paper plates is already on this list.');
		addThing(picnic, 'paper plates', 10, 'packs');
		expect(db().select().from(items).where(eq(items.householdId, householdId)).all()).toHaveLength(1);
	});

	it('refuse an archived item', () => {
		const birthday = newList('Birthday');
		addRegular('Candles', 1, null);
		setItemArchived(householdId, lineOf('Candles', 'to_order').itemId, true, NOON);
		expectRefused(() => addThing(birthday, 'candles', 12), 'Candles is archived. Restore it on Items first.');
	});
});

describe('adding to Groceries', () => {
	it('adds a line at the usual store once, and keeps the thing on its list', () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		db().update(items).set({ defaultStoreId: aldi }).where(eq(items.id, chips.itemId)).run();
		expect(addToList(birthday, chips)).toBe(1);
		expect(itemLines('Chips')).toMatchObject([
			{ status: 'to_order', quantity: 3, unit: 'bags', storeId: aldi }
		]);
		expect(thing(birthday, 'Chips')).toMatchObject({ quantity: 3, onGroceries: 3, toAdd: 0 });

		expect(addToList(birthday, chips)).toBe(0);
		expect(linesOf('Chips')).toEqual([['to_order', 3, 'bags']]);
	});

	it('adds to a To Order line in the same or a converting unit, keeping its own quantity and unit', () => {
		const birthday = newList('Birthday');
		addRegular('Milk', 1, 'quart');
		addRegular('Soda', 2, 'Bottles');
		const milk = addThing(birthday, 'Milk', 2, 'cups');
		const soda = addThing(birthday, 'Soda', 4, 'bottles');
		expect(addToList(birthday, milk, soda)).toBe(2);
		expect(linesOf('Milk')).toEqual([['to_order', 1.5, 'quart']]);
		expect(linesOf('Soda')).toEqual([['to_order', 6, 'Bottles']]);
		expect(thing(birthday, 'Milk')).toMatchObject({ quantity: 2, unit: 'cups', onGroceries: 2 });
	});

	it("keeps units that don't convert, and ordered lines, apart", () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'box');
		addRegular('Ice', 2, 'bags');
		markOrdered(householdId, lineOf('Ice', 'to_order').id, undefined, NOON);
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'), addThing(birthday, 'Ice', 3, 'bags'));
		expect(linesOf('Chips')).toEqual([
			['to_order', 1, 'box'],
			['to_order', 3, 'bags']
		]);
		expect(linesOf('Ice')).toEqual([
			['ordered', 2, 'bags'],
			['to_order', 3, 'bags']
		]);
	});

	it('adds all that the things counted still need, leaving out what’s there or bought', () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		const soda = addThing(birthday, 'Soda', 2);
		const plates = addThing(birthday, 'Plates', 20);
		const balloons = addThing(birthday, 'Balloons', 12);
		addToList(birthday, chips);
		markBought(householdId, birthday, balloons.id, undefined, NOON);
		// Meanwhile, on another phone, Soda comes off the list.
		removePartyItem(householdId, birthday, soda.id);

		expect(addToList(birthday, chips, soda, plates, balloons)).toBe(1);
		expect(linesOf('Chips')).toEqual([['to_order', 3, 'bags']]);
		expect(linesOf('Plates')).toEqual([['to_order', 20, null]]);
		expect(linesOf('Soda')).toEqual([]);
		expect(linesOf('Balloons')).toEqual([]);
	});

	it('adds one thing once, and refuses one no longer on the list (MEA-280)', () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		const soda = addThing(birthday, 'Soda', 2);
		addPartyItemToGroceries(householdId, birthday, chips.id, NOON);
		addPartyItemToGroceries(householdId, birthday, chips.id, NOON);
		expect(linesOf('Chips')).toEqual([['to_order', 3, 'bags']]);
		expect(thing(birthday, 'Chips')).toMatchObject({ onGroceries: 3, toAdd: 0 });

		// Meanwhile, on another phone, Soda comes off the list. It stays off, and nothing goes on
		// Groceries for it.
		removePartyItem(householdId, birthday, soda.id);
		expectHttpError(() => addPartyItemToGroceries(householdId, birthday, soda.id, NOON), 404);
		expect(linesOf('Soda')).toEqual([]);
		expect(getPartyList(householdId, birthday).items.map((t) => t.itemName)).toEqual(['Chips']);
	});

	it('adds to a line without floating point noise (MEA-267)', () => {
		const birthday = newList('Birthday');
		addRegular('Turkey', 1.1, 'lb');
		addToList(birthday, addThing(birthday, 'Turkey', 2.2, 'lb'));
		expect(linesOf('Turkey')).toEqual([['to_order', 3.3, 'lb']]);
	});

	it('puts what’s still needed on a new line without floating point noise (MEA-267)', () => {
		const birthday = newList('Birthday');
		const cheese = addThing(birthday, 'Cheese', 0.3, 'lb');
		markBought(householdId, birthday, cheese.id, undefined, NOON);
		setPartyItemQuantity(householdId, birthday, cheese.id, 0.4, NOON);
		// 0.4 less the 0.3 bought is 0.10000000000000003 in floating point.
		addToList(birthday, cheese);
		expect(linesOf('Cheese')).toEqual([['to_order', 0.1, 'lb']]);
	});
});

describe('buying on Groceries', () => {
	it('buys the things on a line that is received, with the rest of the line', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		markReceived(householdId, lineOf('Chips', 'to_order').id, undefined, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 3, onGroceries: 0, done: true });
		expect(linesOf('Chips')).toEqual([['received', 4, 'bags']]);
	});

	it("buys them with a store's Mark all received", () => {
		const birthday = newList('Birthday');
		const soda = addThing(birthday, 'Soda', 6, 'cans');
		db().update(items).set({ defaultStoreId: walmart }).where(eq(items.id, soda.itemId)).run();
		addToList(birthday, soda);
		const line = lineOf('Soda', 'to_order').id;
		markAllOrdered(householdId, walmart, [line], NOON);
		markAllReceived(householdId, walmart, [line], NOON);
		expect(thing(birthday, 'Soda')).toMatchObject({ bought: 6, done: true });
	});

	it('gives party lists what arrived first, in the order they were added to Groceries', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Chips', 1, 'bags');
		addToList(picnic, addThing(picnic, 'Chips', 2, 'bags'));
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'));
		const line = lineOf('Chips', 'to_order').id;

		markGotFewer(householdId, line, 4, undefined, NOON);
		expect(thing(picnic, 'Chips')).toMatchObject({ bought: 2, onGroceries: 0, done: true });
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 2, onGroceries: 1, done: false });
		expect(linesOf('Chips')).toEqual([
			['to_order', 2, 'bags'],
			['received', 4, 'bags']
		]);

		markGotFewer(householdId, line, 1, undefined, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 3, onGroceries: 0, done: true });
		// What's left is the household's own bag.
		expect(itemLines('Chips')[0]).toMatchObject({ id: line, status: 'to_order', quantity: 1 });
	});

	it('splits a party quantity in another unit by what arrived', () => {
		const birthday = newList('Birthday');
		addRegular('Milk', 2, 'quarts');
		addToList(birthday, addThing(birthday, 'Milk', 1, 'gallon'));
		expect(linesOf('Milk')).toEqual([['to_order', 6, 'quarts']]);
		markGotFewer(householdId, lineOf('Milk', 'to_order').id, 2, undefined, NOON);
		expect(thing(birthday, 'Milk')).toMatchObject({ bought: 0.5, onGroceries: 0.5 });
	});

	it('keeps the rest of a Got fewer in step with a party quantity in another unit (MEA-92)', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addToList(birthday, addThing(birthday, 'Cheese', 1, 'lb'));
		const cheese = addThing(picnic, 'Cheese', 5, 'oz');
		addToList(picnic, cheese);
		expect(linesOf('Cheese')).toEqual([['to_order', 1.3125, 'lb']]);
		markGotFewer(householdId, lineOf('Cheese', 'to_order').id, 1, walmart, NOON);
		// The picnic's 5 oz is all that's left, so checking it off receives the whole line.
		markBought(householdId, picnic, cheese.id, undefined, NOON);
		expect(linesOf('Cheese')).toEqual([
			['received', 0.3125, 'lb'],
			['received', 1, 'lb']
		]);
	});
});

// Only the household's own part of a line is added to what's on hand (design 6.20, MEA-330).
describe('stock and the parts of a line for parties', () => {
	function stockOf(itemName: string) {
		return getOnHand(householdId, findItemByName(householdId, itemName)!.id).stock;
	}

	/** What Items asks about the item (MEA-331). */
	function questionOf(itemName: string) {
		return listCatalog(householdId, false, '').find((item) => item.name === itemName)!.question;
	}

	it("adds only the household's own part of a line, and undoing takes back only that", () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Milk', 2, 'quarts');
		addToList(birthday, addThing(birthday, 'Milk', 1, 'gallon'));
		addToList(picnic, addThing(picnic, 'Milk', 2, 'cups'));
		expect(linesOf('Milk')).toEqual([['to_order', 6.5, 'quarts']]);
		const line = lineOf('Milk', 'to_order').id;

		setItemStock(householdId, thing(birthday, 'Milk').itemId, { quantity: 1, unit: 'gal' });
		markReceived(householdId, line, undefined, NOON);
		expect(stockOf('Milk')).toEqual({ quantity: 1.5, unit: 'gal' });
		undoReceived(householdId, line, TZ, NOON);
		expect(stockOf('Milk')).toEqual({ quantity: 1, unit: 'gal' });
	});

	it("adds nothing of a line that's all a party's, however it's received", () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		const soda = addThing(birthday, 'Soda', 6, 'cans');
		const beef = addThing(birthday, 'Beef', 1.1, 'lb');
		addToList(birthday, soda, beef, addThing(birthday, 'Cheese', 1, 'lb'));
		// Two parties' parts of one line, in different units: 1.3125 lb in all.
		addToList(picnic, addThing(picnic, 'Cheese', 5, 'oz'));
		for (const { itemId } of [soda, beef]) setDefaultStore(householdId, itemId, walmart);

		markReceived(householdId, lineOf('Cheese', 'to_order').id, walmart, NOON);
		expect(stockOf('Cheese')).toBeNull();
		const sodaLine = lineOf('Soda', 'to_order').id;
		markOrdered(householdId, sodaLine, walmart, NOON);
		markAllReceived(householdId, walmart, [sodaLine], NOON);
		expect(stockOf('Soda')).toBeNull();
		markGotFewer(householdId, lineOf('Beef', 'to_order').id, 1, walmart, NOON);
		expect(stockOf('Beef')).toBeNull();
	});

	it('adds what Got fewer leaves the household once the parties have theirs', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 2, 'bags');
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'));
		const line = lineOf('Chips', 'to_order').id;

		markGotFewer(householdId, line, 2, undefined, NOON);
		expect(stockOf('Chips')).toBeNull();
		// 1 more for the birthday, and the household's first.
		markGotFewer(householdId, line, 2, undefined, NOON);
		expect(stockOf('Chips')).toEqual({ quantity: 1, unit: 'bags' });
		markReceived(householdId, line, undefined, NOON);
		expect(stockOf('Chips')).toEqual({ quantity: 2, unit: 'bags' });
	});

	it('takes back only what it added once a party no longer needs its part', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		setItemStock(householdId, chips.itemId, { quantity: 5, unit: 'bags' });
		addToList(birthday, chips);
		const line = lineOf('Chips', 'to_order').id;
		markReceived(householdId, line, undefined, NOON);
		expect(stockOf('Chips')).toEqual({ quantity: 6, unit: 'bags' });

		// The whole line counts as the household's own from now on (6.15).
		removePartyItem(householdId, birthday, chips.id);
		expect(stockOf('Chips')).toEqual({ quantity: 6, unit: 'bags' });
		undoReceived(householdId, line, TZ, NOON);
		expect(stockOf('Chips')).toEqual({ quantity: 5, unit: 'bags' });
	});

	it("adds nothing when a party's part is checked off on its list, or takes it off when unchecked", () => {
		const birthday = newList('Birthday');
		addRegular('Ice', 1, 'bags');
		// Part of a line, and a whole line.
		const ice = addThing(birthday, 'Ice', 2, 'bags');
		const cups = addThing(birthday, 'Cups', 50);
		addToList(birthday, ice, cups);
		for (const { id, itemName } of [ice, cups]) {
			markBought(householdId, birthday, id, walmart, NOON);
			expect(stockOf(itemName), itemName).toBeNull();
			unmarkBought(householdId, birthday, id, NOON);
			expect(stockOf(itemName), `${itemName} unchecked`).toBeNull();
		}
	});

	it("waits with only the household's own part while the line's unit doesn't convert (MEA-331)", () => {
		const birthday = newList('Birthday');
		addRegular('Flour', 2, 'lb');
		const flour = addThing(birthday, 'Flour', 48, 'oz');
		setItemStock(householdId, flour.itemId, { quantity: 3, unit: 'cups' });
		addToList(birthday, flour);
		const line = lineOf('Flour', 'to_order').id;
		markReceived(householdId, line, undefined, NOON);
		expect(stockOf('Flour')).toEqual({ quantity: 3, unit: 'cups' });
		expect(questionOf('Flour')).toEqual({ unit: 'lb', adds: 2, takes: 0 });
		// The party's part goes back on the list, and the household's own still waits.
		unmarkBought(householdId, birthday, flour.id, NOON);
		expect(linesOf('Flour')).toEqual([
			['received', 2, 'lb'],
			['to_order', 3, 'lb']
		]);
		expect(questionOf('Flour')).toEqual({ unit: 'lb', adds: 2, takes: 0 });
	});

	// As the release before this one may do while a deploy switches over.
	it('forgets what a line had waiting before the last version undid it, once it is all for a party', () => {
		const birthday = newList('Birthday');
		addRegular('Flour', 1, 'lb');
		const flour = addThing(birthday, 'Flour', 3, 'lb');
		setItemStock(householdId, flour.itemId, { quantity: 3, unit: 'cups' });
		const line = lineOf('Flour', 'to_order').id;
		markReceived(householdId, line, walmart, NOON);
		expect(questionOf('Flour')).toEqual({ unit: 'lb', adds: 1, takes: 0 });
		db()
			.update(groceryNeeds)
			.set({
				status: 'to_order',
				receivedAt: null,
				storeBeforeReceived: null,
				defaultStoreBeforeReceived: null
			})
			.where(eq(groceryNeeds.id, line))
			.run();
		addToList(birthday, flour);
		updateLine(householdId, line, { quantity: 3, unit: 'lb', storeId: walmart, note: null });
		markBought(householdId, birthday, flour.id, undefined, NOON);
		expect(linesOf('Flour')).toEqual([['received', 3, 'lb']]);
		expect(questionOf('Flour')).toBeNull();
	});

	// A line that the release before MEA-330 undid still has what it added recorded on it.
	it('forgets what a line added before a version that kept it undid it, once it is all for a party', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		const line = lineOf('Chips', 'to_order').id;
		markReceived(householdId, line, walmart, NOON);
		db()
			.update(groceryNeeds)
			.set({
				status: 'to_order',
				receivedAt: null,
				storeBeforeReceived: null,
				defaultStoreBeforeReceived: null
			})
			.where(eq(groceryNeeds.id, line))
			.run();
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		updateLine(householdId, line, { quantity: 3, unit: 'bags', storeId: walmart, note: null });
		markBought(householdId, birthday, chips.id, undefined, NOON);
		expect(linesOf('Chips')).toEqual([['received', 3, 'bags']]);
		unmarkBought(householdId, birthday, chips.id, NOON);
		expect(stockOf('Chips')).toEqual({ quantity: 1, unit: 'bags' });
	});

	it("keeps the household's own part when a party's part of the same line is unchecked", () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		const line = lineOf('Chips', 'to_order').id;
		markReceived(householdId, line, undefined, NOON);
		unmarkBought(householdId, birthday, chips.id, NOON);
		expect(linesOf('Chips')).toEqual([
			['received', 1, 'bags'],
			['to_order', 3, 'bags']
		]);
		expect(stockOf('Chips')).toEqual({ quantity: 1, unit: 'bags' });
		undoReceived(householdId, line, TZ, NOON);
		expect(stockOf('Chips')).toBeNull();
	});
});

describe('checking off on a party list', () => {
	it('receives only its part of the line, leaving the rest as it was', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Chips', 1, 'bags');
		const forBirthday = addThing(birthday, 'Chips', 2, 'bags');
		addToList(birthday, forBirthday);
		addToList(picnic, addThing(picnic, 'Chips', 3, 'bags'));
		const line = lineOf('Chips', 'to_order');

		markBought(householdId, birthday, forBirthday.id, undefined, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 2, done: true });
		expect(thing(picnic, 'Chips')).toMatchObject({ bought: 0, onGroceries: 3 });
		expect(itemLines('Chips')).toMatchObject([
			{ id: line.id, status: 'to_order', quantity: 4, storeId: walmart },
			{ status: 'received', quantity: 2, storeId: walmart, receivedAt: NOON }
		]);
	});

	it('leaves the rest of an ordered line ordered, and takes a whole line that is all its own', () => {
		const birthday = newList('Birthday');
		addRegular('Ice', 1, 'bags');
		const ice = addThing(birthday, 'Ice', 2, 'bags');
		const cups = addThing(birthday, 'Cups', 50);
		addToList(birthday, ice, cups);
		markOrdered(householdId, lineOf('Ice', 'to_order').id, undefined, NOON);
		markBought(householdId, birthday, ice.id, undefined, NOON);
		expect(linesOf('Ice')).toEqual([
			['ordered', 1, 'bags'],
			['received', 2, 'bags']
		]);
		expect(lineOf('Ice', 'received').orderedAt).toBe(NOON);

		const cupsLine = lineOf('Cups', 'to_order').id;
		markBought(householdId, birthday, cups.id, aldi, NOON);
		expect(itemLines('Cups')).toMatchObject([{ id: cupsLine, status: 'received', storeId: aldi }]);
	});

	it('needs a store for a line without one, and makes it the default store (6.3)', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags', aldi);
		const chips = addThing(birthday, 'Chips', 2, 'bags');
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, chips, candles);
		expect(thing(birthday, 'Candles').needsStore).toBe(true);
		expect(thing(birthday, 'Chips').needsStore).toBe(false);

		expectRefused(() => markBought(householdId, birthday, candles.id, undefined, NOON), 'Pick a store first');
		markBought(householdId, birthday, candles.id, walmart, NOON);
		expect(lineOf('Candles', 'received').storeId).toBe(walmart);
		expect(defaultStoreOf(candles.itemId)).toBe(walmart);

		// A picked store doesn't move a line that has its own.
		markBought(householdId, birthday, chips.id, walmart, NOON);
		expect(lineOf('Chips', 'received').storeId).toBe(aldi);
	});

	it('buys a thing that isn’t on Groceries on the list alone', () => {
		const birthday = newList('Birthday');
		const balloons = addThing(birthday, 'Balloons', 12);
		markBought(householdId, birthday, balloons.id, undefined, NOON);
		expect(thing(birthday, 'Balloons')).toMatchObject({ bought: 12, toAdd: 0, done: true });
		expect(linesOf('Balloons')).toEqual([]);
		expectRefused(
			() => markBought(householdId, birthday, balloons.id, undefined, NOON),
			'Balloons is already bought'
		);
	});

	it('receives what’s on Groceries and counts the rest as bought on the list', () => {
		const birthday = newList('Birthday');
		const cups = addThing(birthday, 'Cups', 10);
		addToList(birthday, cups);
		const line = lineOf('Cups', 'to_order');
		updateLine(householdId, line.id, { quantity: 6, unit: null, storeId: walmart, note: null });
		expect(thing(birthday, 'Cups')).toMatchObject({ onGroceries: 6, toAdd: 4 });
		markBought(householdId, birthday, cups.id, undefined, NOON);
		expect(thing(birthday, 'Cups')).toMatchObject({ bought: 10, onGroceries: 0, done: true });
		expect(linesOf('Cups')).toEqual([['received', 6, null]]);
	});

	it('splits a line without floating point noise (MEA-267)', () => {
		const birthday = newList('Birthday');
		addRegular('Turkey', 1, 'lb');
		const turkey = addThing(birthday, 'Turkey', 3.3, 'lb');
		addToList(birthday, turkey);
		// 1.1 lb of the 4.3 arrives, all of it the party's, which leaves its 3.3 less 1.1 on the
		// line: 2.1999999999999997 in floating point.
		markGotFewer(householdId, lineOf('Turkey', 'to_order').id, 1.1, undefined, NOON);
		markBought(householdId, birthday, turkey.id, undefined, NOON);
		expect(linesOf('Turkey')).toEqual([
			['to_order', 1, 'lb'],
			['received', 1.1, 'lb'],
			['received', 2.2, 'lb']
		]);
	});
});

describe('unchecking on a party list', () => {
	it('puts back only what Groceries received for it, as it was before', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		addRegular('Ice', 1, 'bags');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		const ice = addThing(birthday, 'Ice', 2, 'bags');
		addToList(birthday, chips, ice);
		markReceived(householdId, lineOf('Chips', 'to_order').id, undefined, NOON);
		markOrdered(householdId, lineOf('Ice', 'to_order').id, undefined, NOON);
		markReceived(householdId, lineOf('Ice', 'ordered').id, undefined, NOON);

		unmarkBought(householdId, birthday, chips.id, NOON);
		unmarkBought(householdId, birthday, ice.id, NOON);
		expect(linesOf('Chips')).toEqual([
			['received', 1, 'bags'],
			['to_order', 3, 'bags']
		]);
		expect(linesOf('Ice')).toEqual([
			['received', 1, 'bags'],
			['ordered', 2, 'bags']
		]);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 0, onGroceries: 3, done: false });
		expect(listHistory(householdId, 'Chips', 10).map((line) => line.quantity)).toEqual([1]);
	});

	it('puts a whole line back when it was all its own, and forgets what was bought on the list', () => {
		const birthday = newList('Birthday');
		const cups = addThing(birthday, 'Cups', 10);
		addToList(birthday, cups);
		updateLine(householdId, lineOf('Cups', 'to_order').id, { quantity: 6, unit: null, storeId: aldi, note: null });
		markBought(householdId, birthday, cups.id, undefined, NOON);
		const line = lineOf('Cups', 'received').id;

		unmarkBought(householdId, birthday, cups.id, NOON);
		expect(itemLines('Cups')).toMatchObject([{ id: line, status: 'to_order', quantity: 6, storeId: aldi }]);
		expect(thing(birthday, 'Cups')).toMatchObject({ bought: 0, onGroceries: 6, toAdd: 4 });
		expectRefused(() => unmarkBought(householdId, birthday, cups.id, NOON), "Cups isn't bought yet");
	});

	it('puts back no store when one was picked for it, and the default store it replaced (MEA-275)', () => {
		const birthday = newList('Birthday');
		const balloons = addThing(birthday, 'Balloons', 10);
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, balloons, candles);
		const lines = [lineOf('Balloons', 'to_order').id, lineOf('Candles', 'to_order').id];
		// Candles were last bought at Walmart, though their line has no store.
		setDefaultStore(householdId, candles.itemId, walmart);
		// Where did you get it? Aldi, by mistake.
		markBought(householdId, birthday, balloons.id, aldi, NOON);
		markBought(householdId, birthday, candles.id, aldi, NOON);
		expect(defaultStoreOf(candles.itemId)).toBe(aldi);

		unmarkBought(householdId, birthday, balloons.id, NOON);
		unmarkBought(householdId, birthday, candles.id, NOON);
		expect([...itemLines('Balloons'), ...itemLines('Candles')]).toMatchObject([
			{ id: lines[0], status: 'to_order', quantity: 10, storeId: null, receivedAt: null },
			{ id: lines[1], status: 'to_order', quantity: 12, storeId: null, receivedAt: null }
		]);
		expect(defaultStoreOf(balloons.itemId)).toBeNull();
		expect(defaultStoreOf(candles.itemId)).toBe(walmart);
		// So checking them off asks where they were bought again.
		expect(thing(birthday, 'Balloons')).toMatchObject({ done: false, needsStore: true });
		expect(thing(birthday, 'Candles')).toMatchObject({ done: false, needsStore: true });
	});

	it('puts back what the latest check-off replaced, each time (MEA-275)', () => {
		const birthday = newList('Birthday');
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, candles);
		markBought(householdId, birthday, candles.id, aldi, NOON);
		unmarkBought(householdId, birthday, candles.id, NOON);
		expect(defaultStoreOf(candles.itemId)).toBeNull();

		// Bought at Walmart since, then checked off here at Aldi again.
		setDefaultStore(householdId, candles.itemId, walmart);
		markBought(householdId, birthday, candles.id, aldi, NOON);
		unmarkBought(householdId, birthday, candles.id, NOON);
		expect(itemLines('Candles')).toMatchObject([{ status: 'to_order', storeId: null }]);
		expect(defaultStoreOf(candles.itemId)).toBe(walmart);
	});

	it('leaves a default store that changed again after the check-off (MEA-275)', () => {
		const birthday = newList('Birthday');
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, candles);
		markBought(householdId, birthday, candles.id, aldi, NOON);
		// More candles, ordered from Walmart since.
		addRegular('Candles', 6, null);
		markOrdered(householdId, lineOf('Candles', 'to_order').id, undefined, NOON);
		expect(defaultStoreOf(candles.itemId)).toBe(walmart);

		unmarkBought(householdId, birthday, candles.id, NOON);
		expect(itemLines('Candles').map((line) => [line.status, line.quantity, line.storeId])).toEqual([
			['to_order', 12, null],
			['ordered', 6, walmart]
		]);
		expect(defaultStoreOf(candles.itemId)).toBe(walmart);
	});

	it('puts its part of a line received on Groceries back with the store the line had (MEA-275)', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addNeed(
			householdId,
			{ itemName: 'Chips', quantity: 1, unit: 'bags', store: 'none', resolution: 'none' },
			NOON
		);
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		addToList(picnic, addThing(picnic, 'Chips', 2, 'bags'));
		const line = lineOf('Chips', 'to_order').id;
		// Where did you get it? Aldi, for the whole line.
		markReceived(householdId, line, aldi, NOON);

		unmarkBought(householdId, birthday, chips.id, NOON);
		expect(itemLines('Chips')).toMatchObject([
			{ id: line, status: 'received', quantity: 3, storeId: aldi },
			{ status: 'to_order', quantity: 3, storeId: null }
		]);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 0, onGroceries: 3, needsStore: true });
		expect(thing(picnic, 'Chips')).toMatchObject({ bought: 2, done: true });
		// The rest of the line was still bought at Aldi (6.3), until it's undone on Groceries too.
		expect(defaultStoreOf(chips.itemId)).toBe(aldi);
		undoReceived(householdId, line, TZ, NOON);
		expect(defaultStoreOf(chips.itemId)).toBeNull();
	});

	it('splits a line without floating point noise (MEA-267)', () => {
		const birthday = newList('Birthday');
		addRegular('Turkey', 1, 'lb');
		const turkey = addThing(birthday, 'Turkey', 3.3, 'lb');
		addToList(birthday, turkey);
		const line = lineOf('Turkey', 'to_order').id;
		// 1.1 lb of the 4.3 arrives, all of it the party's, which leaves its 3.3 less 1.1 on the
		// line: 2.1999999999999997 in floating point.
		markGotFewer(householdId, line, 1.1, undefined, NOON);
		markReceived(householdId, line, undefined, NOON);
		unmarkBought(householdId, birthday, turkey.id, NOON);
		expect(linesOf('Turkey')).toEqual([
			['received', 1, 'lb'],
			['to_order', 1.1, 'lb'],
			['to_order', 2.2, 'lb']
		]);
	});
});

describe('undoing on Groceries', () => {
	it('puts back the party quantities of the line undone, and no others', () => {
		const birthday = newList('Birthday');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		const line = lineOf('Chips', 'to_order').id;
		updateLine(householdId, line, { quantity: 3, unit: 'bags', storeId: walmart, note: null });
		markGotFewer(householdId, line, 1, undefined, NOON);
		const first = lineOf('Chips', 'received').id;
		markReceived(householdId, line, undefined, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 3, done: true });

		undoReceived(householdId, line, TZ, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 1, onGroceries: 2, done: false });
		undoReceived(householdId, first, TZ, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 0, onGroceries: 3 });
		// Back in the line Got fewer split it from, with its party quantity (MEA-225).
		expect(linesOf('Chips')).toEqual([['to_order', 3, 'bags']]);
	});

	it('puts back no store when one was picked on the party list, and the default store (MEA-115)', () => {
		const birthday = newList('Birthday');
		addNeed(
			householdId,
			{ itemName: 'Balloons', quantity: 2, unit: null, store: 'none', resolution: 'none' },
			NOON
		);
		const balloons = addThing(birthday, 'Balloons', 10);
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, balloons, candles);
		markBought(householdId, birthday, balloons.id, aldi, NOON);
		markBought(householdId, birthday, candles.id, aldi, NOON);

		undoReceived(householdId, lineOf('Balloons', 'received').id, TZ, NOON);
		undoReceived(householdId, lineOf('Candles', 'received').id, TZ, NOON);
		// The balloons go back into the household's line they were split from (MEA-225).
		expect(itemLines('Balloons').map((line) => [line.status, line.quantity, line.storeId])).toEqual([
			['to_order', 12, null]
		]);
		expect(thing(birthday, 'Balloons')).toMatchObject({ bought: 0, onGroceries: 10 });
		expect(itemLines('Candles')).toMatchObject([{ status: 'to_order', quantity: 12, storeId: null }]);
		expect(defaultStoreOf(balloons.itemId)).toBeNull();
		expect(defaultStoreOf(candles.itemId)).toBeNull();
	});
});

describe('changing what a party needs', () => {
	it('changes what’s on Groceries by as much, never undoing what was bought', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, 'bags');
		const chips = addThing(birthday, 'Chips', 3, 'bags');
		addToList(birthday, chips);
		const line = lineOf('Chips', 'to_order').id;

		setPartyItemQuantity(householdId, birthday, chips.id, 5, NOON);
		expect(linesOf('Chips')).toEqual([['to_order', 6, 'bags']]);
		setPartyItemQuantity(householdId, birthday, chips.id, 2, NOON);
		expect(linesOf('Chips')).toEqual([['to_order', 3, 'bags']]);
		expect(thing(birthday, 'Chips')).toMatchObject({ quantity: 2, onGroceries: 2, toAdd: 0 });

		markGotFewer(householdId, line, 1, undefined, NOON);
		setPartyItemQuantity(householdId, birthday, chips.id, 1, NOON);
		expect(thing(birthday, 'Chips')).toMatchObject({ bought: 1, onGroceries: 0, done: true });
		expect(linesOf('Chips')).toEqual([
			['to_order', 1, 'bags'],
			['received', 1, 'bags']
		]);
	});

	it('leaves Groceries as it is for a thing that isn’t on it', () => {
		const birthday = newList('Birthday');
		const plates = addThing(birthday, 'Plates', 20);
		setPartyItemQuantity(householdId, birthday, plates.id, 30, NOON);
		expect(linesOf('Plates')).toEqual([]);
		expect(thing(birthday, 'Plates')).toMatchObject({ quantity: 30, toAdd: 30 });

		markBought(householdId, birthday, plates.id, undefined, NOON);
		setPartyItemQuantity(householdId, birthday, plates.id, 40, NOON);
		expect(linesOf('Plates')).toEqual([]);
		expect(thing(birthday, 'Plates')).toMatchObject({ bought: 30, toAdd: 10, done: false });
	});

	it('adds more to a To Order line, and takes the newest off first', () => {
		const birthday = newList('Birthday');
		const ice = addThing(birthday, 'Ice', 2, 'bags');
		addToList(birthday, ice);
		markOrdered(householdId, lineOf('Ice', 'to_order').id, walmart, NOON);

		setPartyItemQuantity(householdId, birthday, ice.id, 5, NOON);
		expect(linesOf('Ice')).toEqual([
			['ordered', 2, 'bags'],
			['to_order', 3, 'bags']
		]);
		setPartyItemQuantity(householdId, birthday, ice.id, 3, NOON);
		expect(linesOf('Ice')).toEqual([
			['ordered', 2, 'bags'],
			['to_order', 1, 'bags']
		]);
		setPartyItemQuantity(householdId, birthday, ice.id, 1, NOON);
		expect(linesOf('Ice')).toEqual([['ordered', 1, 'bags']]);
	});
});

describe('removing', () => {
	it('takes a thing’s part off Groceries, keeping what was received and the other parts', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Chips', 1, 'bags');
		const forBirthday = addThing(birthday, 'Chips', 2, 'bags');
		addToList(birthday, forBirthday);
		addToList(picnic, addThing(picnic, 'Chips', 3, 'bags'));
		markGotFewer(householdId, lineOf('Chips', 'to_order').id, 1, undefined, NOON);

		removePartyItem(householdId, birthday, forBirthday.id);
		expect(linesOf('Chips')).toEqual([
			['to_order', 4, 'bags'],
			['received', 1, 'bags']
		]);
		expect(thing(picnic, 'Chips')).toMatchObject({ onGroceries: 3 });
		expect(getPartyList(householdId, birthday).items).toEqual([]);
	});

	it('takes a thing’s part off a line without floating point noise (MEA-267)', () => {
		const birthday = newList('Birthday');
		const turkey = addThing(birthday, 'Turkey', 2.2, 'lb');
		addToList(birthday, turkey);
		// The household wants 1.1 lb of its own too.
		updateLine(householdId, lineOf('Turkey', 'to_order').id, {
			quantity: 3.3,
			unit: 'lb',
			storeId: walmart,
			note: null
		});
		removePartyItem(householdId, birthday, turkey.id);
		// 3.3 less 2.2 is 1.0999999999999996 in floating point.
		expect(linesOf('Turkey')).toEqual([['to_order', 1.1, 'lb']]);
	});

	it('deletes a line that was all its own', () => {
		const birthday = newList('Birthday');
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, candles);
		removePartyItem(householdId, birthday, candles.id);
		expect(linesOf('Candles')).toEqual([]);
		expectHttpError(() => removePartyItem(householdId, birthday, candles.id), 404);
	});

	it('deletes a list, taking its parts off Groceries and leaving the rest', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Chips', 1, 'bags');
		const soda = addThing(birthday, 'Soda', 6, 'cans');
		const candles = addThing(birthday, 'Candles', 12);
		addToList(birthday, addThing(birthday, 'Chips', 2, 'bags'), soda, candles);
		addToList(picnic, addThing(picnic, 'Chips', 3, 'bags'));
		markBought(householdId, birthday, candles.id, walmart, NOON);

		deletePartyList(householdId, birthday);
		expect(linesOf('Chips')).toEqual([['to_order', 4, 'bags']]);
		expect(linesOf('Soda')).toEqual([]);
		expect(linesOf('Candles')).toEqual([['received', 12, null]]);
		expect(thing(picnic, 'Chips')).toMatchObject({ onGroceries: 3 });
		expect(listPartyLists(householdId).map((list) => list.name)).toEqual(['Picnic']);
		expectHttpError(() => getPartyList(householdId, birthday), 404);
		expect(db().select().from(partyAllocations).all()).toHaveLength(1);
	});
});

describe('changing a line on Groceries', () => {
	it('takes a smaller line from the rest of the list first, then the newest party quantity', () => {
		const birthday = newList('Birthday');
		const picnic = newList('Picnic');
		addRegular('Chips', 1, 'bags');
		addToList(picnic, addThing(picnic, 'Chips', 2, 'bags'));
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'));
		updateLine(householdId, lineOf('Chips', 'to_order').id, {
			quantity: 4,
			unit: 'bags',
			storeId: walmart,
			note: null
		});
		expect(thing(picnic, 'Chips')).toMatchObject({ onGroceries: 2, toAdd: 0 });
		expect(thing(birthday, 'Chips')).toMatchObject({ onGroceries: 2, toAdd: 1 });
	});

	it("keeps party quantities in a unit that converts, and lets go of them in one that doesn't", () => {
		const birthday = newList('Birthday');
		addRegular('Milk', 1, 'quart');
		addToList(birthday, addThing(birthday, 'Milk', 2, 'cups'));
		const line = lineOf('Milk', 'to_order').id;
		updateLine(householdId, line, { quantity: 6, unit: 'cups', storeId: walmart, note: null });
		expect(thing(birthday, 'Milk')).toMatchObject({ onGroceries: 2, toAdd: 0 });
		updateLine(householdId, line, { quantity: 2, unit: 'jugs', storeId: walmart, note: null });
		expect(thing(birthday, 'Milk')).toMatchObject({ onGroceries: 0, toAdd: 2 });
		expect(linesOf('Milk')).toEqual([['to_order', 2, 'jugs']]);
	});

	it('lets go of party quantities on a line that’s deleted', () => {
		const birthday = newList('Birthday');
		addToList(birthday, addThing(birthday, 'Candles', 12));
		deleteLine(householdId, lineOf('Candles', 'to_order').id);
		expect(thing(birthday, 'Candles')).toMatchObject({ onGroceries: 0, toAdd: 12 });
	});

	it('keeps party quantities within a line updated from the add bar', () => {
		const birthday = newList('Birthday');
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'));
		const update = { itemName: 'Chips', quantity: 2, unit: 'bags', store: 'usual' as const };
		expect(addNeed(householdId, { ...update, resolution: 'update' }, NOON)).toEqual({
			kind: 'updated'
		});
		expect(thing(birthday, 'Chips')).toMatchObject({ onGroceries: 2, toAdd: 1 });
	});

	it('keeps the party quantities of the lines that Update from the add bar takes off (MEA-225)', () => {
		const birthday = newList('Birthday');
		addRegular('Chips', 1, null);
		// Bags don't join a count, so the party's go on a line of their own (6.15).
		addToList(birthday, addThing(birthday, 'Chips', 3, 'bags'));
		expect(linesOf('Chips')).toEqual([
			['to_order', 1, null],
			['to_order', 3, 'bags']
		]);
		const update = { itemName: 'Chips', quantity: 5, unit: 'bags', store: 'usual' as const };
		expect(addNeed(householdId, { ...update, resolution: 'update' }, NOON)).toEqual({
			kind: 'updated'
		});
		expect(linesOf('Chips')).toEqual([['to_order', 5, 'bags']]);
		expect(thing(birthday, 'Chips')).toMatchObject({ onGroceries: 3, toAdd: 0 });
	});
});

describe("a dinner's ingredients", () => {
	// A Saturday, after NOON's.
	const DATE = '2026-10-10';

	/** A Cooking at home dinner on DATE with these dishes, the first as Main and the rest as Sides. */
	function partyDinner(dishIds: number[], servings: number): number {
		const dishes = dishIds.map((dishId, index): [number, DishRole] => [
			dishId,
			index === 0 ? 'main' : 'side'
		]);
		return makeDinner(householdId, DATE, { servings, dishes });
	}

	function addDinner(dinnerId: number, to: PartyListChoice, date = DATE) {
		return addDinnerToPartyList(householdId, date, dinnerId, to, NOON);
	}

	/** The list's things as [name, quantity, unit], by name. */
	function thingsOn(listId: number) {
		return getPartyList(householdId, listId).items.map((t) => [t.itemName, t.quantity, t.unit]);
	}

	function itemId(name: string): number {
		const item = findItemByName(householdId, name);
		if (!item) throw new Error(`No item called ${name}`);
		return item.id;
	}

	it("scales each ingredient by the dinner's servings over its recipe's", () => {
		const burgers = makeDish(
			householdId,
			recipe('Burgers', {
				servings: 4,
				ingredients: [
					ingredient('Ground beef', 1, 'lb'),
					ingredient('Buns', 4),
					ingredient('Pickles', 2, 'jar')
				]
			})
		);
		const slaw = makeDish(
			householdId,
			recipe('Slaw', { servings: 8, ingredients: [ingredient('Cabbage', 1)] })
		);
		// An archived dish is still on the dinner, so it counts (6.10).
		setDishArchived(householdId, slaw, true, NOON);
		const cookout = newList('Cookout');
		expect(addDinner(partyDinner([burgers, slaw], 12), { listId: cookout })).toEqual({
			list: { id: cookout, name: 'Cookout' },
			added: 4,
			unmeasured: [],
			alreadyOnList: [],
			archived: []
		});
		expect(thingsOn(cookout)).toEqual([
			['Buns', 12, null],
			['Cabbage', 1.5, null],
			['Ground beef', 3, 'lb'],
			['Pickles', 6, 'jar']
		]);
		// Nothing goes on Groceries until the list's Add to Groceries.
		expect(thing(cookout, 'Buns')).toMatchObject({ onGroceries: 0, toAdd: 12 });
	});

	it("adds up an item's amounts from each dish when their units convert", () => {
		const burgers = makeDish(
			householdId,
			recipe('Burgers', {
				ingredients: [
					ingredient('Mayonnaise', 2, 'tbsp'),
					ingredient('Beef', 8, 'oz'),
					ingredient('Tomatoes', 1, 'can')
				]
			})
		);
		const slaw = makeDish(
			householdId,
			recipe('Slaw', {
				ingredients: [
					ingredient('Mayonnaise', 0.25, 'cup'),
					ingredient('Beef', 1, 'lb'),
					ingredient('Tomatoes', 2, 'Can')
				]
			})
		);
		const cookout = newList('Cookout');
		// Twice each recipe's 4 servings.
		expect(addDinner(partyDinner([burgers, slaw], 8), { listId: cookout })).toMatchObject({
			added: 3,
			unmeasured: []
		});
		// 4 tbsp and 1/2 cup are 3/4 cup, and 16 oz and 2 lb are 3 lb, in the unit whose range holds
		// the total (6.6). A custom unit adds up with the same one, ignoring case.
		expect(thingsOn(cookout)).toEqual([
			['Beef', 3, 'lb'],
			['Mayonnaise', 0.75, 'cup'],
			['Tomatoes', 6, 'can']
		]);
	});

	it('puts amounts on the list without floating point noise, to 9 decimal places (MEA-321)', () => {
		const pudding = makeDish(
			householdId,
			recipe('Pudding', { ingredients: [ingredient('Milk', 1.1, 'cup')] })
		);
		const pancakes = makeDish(
			householdId,
			recipe('Pancakes', { ingredients: [ingredient('Milk', 2.2, 'cup')] })
		);
		const paella = makeDish(
			householdId,
			recipe('Paella', {
				ingredients: [ingredient('Saffron', 0.1, 'g'), ingredient('Lemons', 0.7)]
			})
		);
		const burgers = makeDish(
			householdId,
			recipe('Burgers', { ingredients: [ingredient('Mayonnaise', 2, 'tbsp')] })
		);
		const slaw = makeDish(
			householdId,
			recipe('Slaw', { ingredients: [ingredient('Mayonnaise', 1, 'tsp')] })
		);
		const cookout = newList('Cookout');
		// Each recipe is for 4.
		addDinner(partyDinner([pudding, pancakes], 4), { listId: cookout });
		addDinner(partyDinner([paella], 12), { listId: cookout });
		addDinner(partyDinner([burgers, slaw], 4), { listId: cookout });
		// Unrounded, 1.1 + 2.2 cups is 3.3000000000000003, 3 times 0.1 g and 0.7 are
		// 0.30000000000000004 and 2.0999999999999996, and 2 tbsp + 1 tsp is 2.3333333333333335 tbsp.
		expect(thingsOn(cookout)).toEqual([
			['Lemons', 2.1, null],
			['Mayonnaise', 2.333333333, 'tbsp'],
			['Milk', 3.3, 'cup'],
			['Saffron', 0.3, 'g']
		]);
	});

	it("adds an item with no amount, or amounts that don't add up, once at 1 with no unit", () => {
		const burgers = makeDish(
			householdId,
			recipe('Burgers', {
				ingredients: [
					ingredient('Salt'),
					ingredient('Garlic', 2, 'cloves'),
					ingredient('Pepper', 1, 'tsp'),
					ingredient('Bacon', 4, 'slices'),
					ingredient('Onion', 1)
				]
			})
		);
		const slaw = makeDish(
			householdId,
			recipe('Slaw', {
				ingredients: [
					ingredient('Garlic', 1, 'tbsp'),
					ingredient('Pepper'),
					ingredient('Bacon', 1, 'slice'),
					ingredient('Onion', 2, 'oz')
				]
			})
		);
		const cookout = newList('Cookout');
		expect(addDinner(partyDinner([burgers, slaw], 8), { listId: cookout })).toMatchObject({
			added: 5,
			unmeasured: ['Bacon', 'Garlic', 'Onion', 'Pepper', 'Salt']
		});
		expect(thingsOn(cookout)).toEqual([
			['Bacon', 1, null],
			['Garlic', 1, null],
			['Onion', 1, null],
			['Pepper', 1, null],
			['Salt', 1, null]
		]);
	});

	it('leaves out items marked Always have and archived items, naming the archived ones', () => {
		const tacos = makeDish(
			householdId,
			recipe('Tacos', {
				ingredients: [
					ingredient('Salt', 1, 'tsp'),
					ingredient('Cilantro', 1, 'bunch'),
					ingredient('Tortillas', 12)
				]
			})
		);
		db().update(items).set({ alwaysHave: true }).where(eq(items.id, itemId('Salt'))).run();
		setItemArchived(householdId, itemId('Cilantro'), true, NOON);
		const fiesta = newList('Fiesta');
		expect(addDinner(partyDinner([tacos], 4), { listId: fiesta })).toEqual({
			list: { id: fiesta, name: 'Fiesta' },
			added: 1,
			unmeasured: [],
			alreadyOnList: [],
			archived: ['Cilantro']
		});
		expect(thingsOn(fiesta)).toEqual([['Tortillas', 12, null]]);
	});

	it("leaves what's already on the list as it was, so adding the same dinner again adds nothing", () => {
		const burgers = makeDish(
			householdId,
			recipe('Burgers', {
				ingredients: [ingredient('Buns', 4), ingredient('Ground beef', 1, 'lb'), ingredient('Salt')]
			})
		);
		const dinnerId = partyDinner([burgers], 8);
		const cookout = newList('Cookout');
		addToList(cookout, addThing(cookout, 'buns', 3, 'packs'));
		expect(addDinner(dinnerId, { listId: cookout })).toEqual({
			list: { id: cookout, name: 'Cookout' },
			added: 2,
			unmeasured: ['Salt'],
			alreadyOnList: ['Buns'],
			archived: []
		});
		const before = getPartyList(householdId, cookout);
		const groceries = linesOf('Buns');
		expect(addDinner(dinnerId, { listId: cookout })).toEqual({
			list: { id: cookout, name: 'Cookout' },
			added: 0,
			unmeasured: [],
			alreadyOnList: ['Buns', 'Ground beef', 'Salt'],
			archived: []
		});
		expect(getPartyList(householdId, cookout)).toEqual(before);
		expect(linesOf('Buns')).toEqual(groceries);
		expect(thingsOn(cookout)).toEqual([
			['Buns', 3, 'packs'],
			['Ground beef', 2, 'lb'],
			['Salt', 1, null]
		]);
	});

	it('starts a new list by the name given, unless the household has a list by that name', () => {
		const burgers = makeDish(householdId, recipe('Burgers', { ingredients: [ingredient('Buns', 4)] }));
		const dinnerId = partyDinner([burgers], 4);
		const added = addDinner(dinnerId, { name: 'Party Sat Oct 10' });
		expect(added).toMatchObject({ list: { name: 'Party Sat Oct 10' }, added: 1 });
		expect(listPartyLists(householdId)).toEqual([
			{ id: added.list.id, name: 'Party Sat Oct 10', itemCount: 1, doneCount: 0 }
		]);
		expectRefused(
			() => addDinner(dinnerId, { name: 'PARTY sat oct 10' }),
			'You already have a party list called PARTY sat oct 10.'
		);
		expect(listPartyLists(householdId)).toHaveLength(1);
	});

	it('adds nothing for dishes without ingredients, though a new list still starts', () => {
		const rolls = makeDish(householdId, recipe('Rolls'));
		const added = addDinner(partyDinner([rolls], 4), { name: 'Bake sale' });
		expect(added).toMatchObject({ added: 0, unmeasured: [], alreadyOnList: [], archived: [] });
		expect(thingsOn(added.list.id)).toEqual([]);
	});

	it("refuses a dinner that isn't on the date, or has no dishes now", () => {
		const burgers = makeDish(householdId, recipe('Burgers', { ingredients: [ingredient('Buns', 4)] }));
		const dinnerId = partyDinner([burgers], 4);
		const cookout = newList('Cookout');
		// Someone moved it to another date since the page showed it.
		expectHttpError(() => addDinner(dinnerId, { listId: cookout }, '2026-10-11'), 404);
		const noDishes = makeDinner(householdId, '2026-10-12', { servings: 8 });
		const eatingOut = makeDinner(householdId, '2026-10-13', { type: 'eat_out' });
		for (const [id, date] of [
			[noDishes, '2026-10-12'],
			[eatingOut, '2026-10-13']
		] as const) {
			expectRefused(() => addDinner(id, { name: 'New' }, date), 'This dinner has no dishes now.');
		}
		expect(thingsOn(cookout)).toEqual([]);
		expect(listPartyLists(householdId).map((list) => list.name)).toEqual(['Cookout']);
	});

	it("uses only the household's own dinners and party lists", () => {
		const burgers = makeDish(householdId, recipe('Burgers', { ingredients: [ingredient('Buns', 4)] }));
		const dinnerId = partyDinner([burgers], 4);
		const cookout = newList('Cookout');
		const other = makeHousehold(TZ).householdId;
		const theirs = createPartyList(other, 'Theirs', NOON);
		expectHttpError(() => addDinnerToPartyList(other, DATE, dinnerId, { listId: theirs }, NOON), 404);
		expectHttpError(() => addDinnerToPartyList(other, DATE, dinnerId, { name: 'Ours' }, NOON), 404);
		expectHttpError(() => addDinner(dinnerId, { listId: theirs }), 404);
		expect(listPartyLists(other)).toEqual([{ id: theirs, name: 'Theirs', itemCount: 0, doneCount: 0 }]);
		expect(thingsOn(cookout)).toEqual([]);
	});
});
