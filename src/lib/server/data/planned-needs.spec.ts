import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DishRole } from '../../menu.ts';
import type { Conversion, Stock } from '../../stock.ts';
import { db } from '../db/index.ts';
import { items } from '../db/schema.ts';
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
import {
	createItem,
	findItemByName,
	getOnHand,
	listConversions,
	setAlwaysHave,
	setDefaultStore,
	setItemArchived,
	setItemMinimum,
	setItemStock
} from './items.ts';
import {
	addNeed,
	deleteLine,
	listActiveLines,
	listToOrderLines,
	markOrdered,
	markReceived
} from './needs.ts';
import {
	addDinnerToPartyList,
	addPartyItem,
	addToGroceries,
	createPartyList,
	getPartyList
} from './party-lists.ts';
import {
	addPlannedNeeds,
	answerConversion,
	answerOnHand,
	listPlannedNeeds,
	type PlannedNeed
} from './planned-needs.ts';
import { changeStock } from './stock.ts';

const TZ = 'America/Chicago';
// Thu 2026-12-03 at noon in Chicago.
const NOW = Date.UTC(2026, 11, 3, 18, 0);
const TODAY = '2026-12-03';

let householdId: number;
let walmart: number;
let flour: number;
/** Uses 2 cups of flour for 4. */
let pancakes: number;

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold(TZ));
	walmart = makeStore(householdId, 'Walmart');
	flour = createItem(householdId, 'Flour', 0).id;
	pancakes = makeDish(householdId, recipe('Pancakes', { ingredients: [ingredient('Flour', 2, 'cup')] }));
});

/** A dinner for 4, or as many as given, of these dishes. */
function plan(date: string, dishIds: number[], servings = 4): number {
	const dishes = dishIds.map((dishId): [number, DishRole] => [dishId, 'main']);
	return makeDinner(householdId, date, { servings, dishes });
}

function count(itemId: number, quantity: number, unit: string | null) {
	setItemStock(householdId, itemId, { quantity, unit });
}

const needs = () => listPlannedNeeds(householdId, TZ, NOW);

function need(itemId: number): PlannedNeed | undefined {
	return needs().find((found) => found.itemId === itemId);
}

/** What to buy of each item, as [name, quantity, unit]. */
function toBuy() {
	return needs().flatMap(({ itemName, shortfall }) =>
		shortfall.kind === 'buy' ? [[itemName, shortfall.quantity, shortfall.unit]] : []
	);
}

/** Adds a line for flour from the add bar at Walmart, and returns its id. */
function addLine(quantity: number, unit: string | null): number {
	const input = { itemName: 'Flour', quantity, unit, store: walmart, resolution: 'add' } as const;
	expect(addNeed(householdId, input, NOW)).toEqual({ kind: 'added' });
	return listToOrderLines(householdId).at(-1)!.id;
}

/** The lines on the list, as [name, quantity, unit, store, status]. */
function lines() {
	return listActiveLines(householdId, TZ, NOW).map((line) => [
		line.itemName,
		line.quantity,
		line.unit,
		line.storeName,
		line.status
	]);
}

function addAll(itemIds = needs().map((found) => found.itemId)): number {
	return addPlannedNeeds(householdId, TZ, itemIds, NOW);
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

describe('what planned dinners need', () => {
	it("is what those in the next 7 days, from today's on, use beyond what's on hand", () => {
		count(flour, 1, 'cups');
		plan('2026-12-02', [pancakes]);
		expect(needs()).toEqual([]);
		plan(TODAY, [pancakes]);
		expect(toBuy()).toEqual([['Flour', 1, 'cup']]);
		plan('2026-12-09', [pancakes]);
		expect(toBuy()).toEqual([['Flour', 3, 'cups']]);
		plan('2026-12-10', [pancakes]);
		expect(toBuy()).toEqual([['Flour', 3, 'cups']]);
	});

	it("goes by today in the household's time zone", () => {
		count(flour, 0, 'cups');
		plan('2026-12-10', [pancakes]);
		// 8 PM on the 3rd in Chicago is the 4th in Tokyo.
		const evening = Date.UTC(2026, 11, 4, 2, 0);
		expect(listPlannedNeeds(householdId, TZ, evening)).toEqual([]);
		expect(listPlannedNeeds(householdId, 'Asia/Tokyo', evening)).toHaveLength(1);
	});

	it("scales each dish to the dinner's servings, and says what it went by", () => {
		const bread = makeDish(
			householdId,
			recipe('Bread', { servings: 2, ingredients: [ingredient('Flour', 8, 'tbsp')] })
		);
		count(flour, 1, 'cup');
		addLine(1, 'cup');
		plan(TODAY, [pancakes, bread], 6);
		// 3 cups and 24 tbsp, which are 4.5 cups.
		expect(needs()).toEqual([
			{
				itemId: flour,
				itemName: 'Flour',
				itemPhotoKey: null,
				alwaysHave: false,
				stock: { quantity: 1, unit: 'cup' },
				minimum: null,
				uses: [{ quantity: 4.5, unit: 'cup' }],
				onList: [{ quantity: 1, unit: 'cup' }],
				question: null,
				shortfall: { kind: 'buy', quantity: 3, unit: 'cups' }
			}
		]);
	});

	it('lists items by name', () => {
		const names = ['Zucchini', 'Éclairs', 'eggs', 'Dill'];
		const feast = makeDish(
			householdId,
			recipe('Feast', { ingredients: names.map((name) => ingredient(name, 1)) })
		);
		plan(TODAY, [feast]);
		expect(needs().map((found) => found.itemName)).toEqual(['Dill', 'Éclairs', 'eggs', 'Zucchini']);
	});

	it("counts what's on the list To Order and Ordered, and what's received once it's on hand", () => {
		count(flour, 1, 'cup');
		plan(TODAY, [pancakes], 10);
		const ordered = addLine(1, 'cup');
		markOrdered(householdId, ordered, undefined, NOW);
		const toOrder = addLine(1, 'cup');
		expect(toBuy()).toEqual([['Flour', 2, 'cups']]);
		markReceived(householdId, toOrder, undefined, NOW);
		expect(toBuy()).toEqual([['Flour', 2, 'cups']]);
		deleteLine(householdId, ordered);
		expect(toBuy()).toEqual([['Flour', 3, 'cups']]);
	});

	it("leaves out the parts of the list's lines that are for a party", () => {
		count(flour, 0, 'cups');
		plan(TODAY, [pancakes]);
		addLine(1, 'cup');
		const party = createPartyList(householdId, 'Party', NOW);
		addPartyItem(householdId, party, { itemName: 'Flour', quantity: 16, unit: 'tbsp' }, NOW);
		addToGroceries(householdId, party, [getPartyList(householdId, party).items[0]!.id], NOW);
		expect(lines()).toEqual([['Flour', 2, 'cup', 'Walmart', 'to_order']]);
		expect(toBuy()).toEqual([['Flour', 1, 'cup']]);
	});

	it("leaves out what a dinner's party list buys, and not what other dinners use of it", () => {
		count(flour, 0, 'cups');
		const party = plan(TODAY, [pancakes], 40);
		plan('2026-12-05', [pancakes]);
		expect(toBuy()).toEqual([['Flour', 22, 'cups']]);
		addDinnerToPartyList(householdId, TODAY, party, { name: 'Party' }, NOW);
		expect(toBuy()).toEqual([['Flour', 2, 'cups']]);
	});

	it('leaves out an item they always have, and an ingredient without an amount', () => {
		const salt = createItem(householdId, 'Salt', 0).id;
		const pepper = createItem(householdId, 'Pepper', 0).id;
		const ingredients = [ingredient('Salt', 1, 'tsp'), ingredient('Pepper')];
		const steak = makeDish(householdId, recipe('Steak', { ingredients }));
		setAlwaysHave(householdId, salt, true);
		count(pepper, 0, null);
		plan(TODAY, [steak]);
		expect(needs()).toEqual([]);
	});

	it("asks how much is on hand of an item that isn't counted, in the unit it was last on the list in", () => {
		plan(TODAY, [pancakes]);
		expect(need(flour)).toMatchObject({ stock: null, shortfall: { kind: 'count', unit: 'cup' } });
		const line = addLine(1, 'quart');
		// Enough is on its way, so there's nothing to ask until they plan another.
		expect(needs()).toEqual([]);
		plan('2026-12-05', [pancakes], 8);
		expect(need(flour)).toMatchObject({ shortfall: { kind: 'count', unit: 'quart' } });
		deleteLine(householdId, line);
		expect(need(flour)).toMatchObject({ shortfall: { kind: 'count', unit: 'cup' } });
	});

	it("asks how units convert, counting what's waiting for the same answer on Items", () => {
		count(flour, 1, 'cup');
		plan(TODAY, [pancakes]);
		changeStock(householdId, flour, { quantity: 1, unit: 'bag' });
		expect(need(flour)).toMatchObject({
			question: { unit: 'bag', adds: 1, takes: 0 },
			shortfall: { kind: 'convert', question: { unit: 'bag', adds: 1, takes: 0 }, unit: 'cup' }
		});
	});

	it("goes by the household's own dinners, groceries and conversions", () => {
		count(flour, 1, 'bag');
		plan(TODAY, [pancakes]);
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Flour', 0).id;
		const dishId = makeDish(other, recipe('Bread', { ingredients: [ingredient('Flour', 9, 'cup')] }));
		makeDinner(other, TODAY, { dishes: [[dishId, 'main']] });
		setItemStock(other, theirs, { quantity: 0, unit: 'cup' });
		expect(need(flour)).toMatchObject({ uses: [{ quantity: 2, unit: 'cup' }], onList: [] });
		expect(listPlannedNeeds(other, TZ, NOW)).toMatchObject([
			{ itemId: theirs, shortfall: { kind: 'buy', quantity: 9, unit: 'cups' } }
		]);
	});
});

describe('a minimum to keep on hand (MEA-334)', () => {
	let milk: number;

	beforeEach(() => {
		milk = createItem(householdId, 'Milk', 0).id;
		setItemMinimum(householdId, milk, { quantity: 1, unit: 'gal' });
	});

	it('adds to what planned dinners use', () => {
		count(flour, 1, 'cup');
		setItemMinimum(householdId, flour, { quantity: 8, unit: 'tbsp' });
		plan(TODAY, [pancakes]);
		// 2 cups and half a cup, less the one on hand, round up to 2.
		expect(toBuy()).toEqual([['Flour', 2, 'cups']]);
		expect(need(flour)).toMatchObject({
			uses: [{ quantity: 2, unit: 'cup' }],
			minimum: { quantity: 8, unit: 'tbsp' }
		});
	});

	it('is short with no dinner planned, and goes on the list only with Add all', () => {
		count(milk, 0.5, 'gal');
		expect(needs()).toEqual([
			{
				itemId: milk,
				itemName: 'Milk',
				itemPhotoKey: null,
				alwaysHave: false,
				stock: { quantity: 0.5, unit: 'gal' },
				minimum: { quantity: 1, unit: 'gal' },
				uses: [],
				onList: [],
				question: null,
				shortfall: { kind: 'buy', quantity: 1, unit: 'gal' }
			}
		]);
		expect(lines()).toEqual([]);
		expect(addAll()).toBe(1);
		expect(lines()).toEqual([['Milk', 1, 'gal', null, 'to_order']]);
		expect(needs()).toEqual([]);
		count(milk, 1, 'gal');
		deleteLine(householdId, listToOrderLines(householdId)[0]!.id);
		expect(needs()).toEqual([]);
	});

	it("asks how much is on hand of an item that isn't counted, as of one a dinner uses", () => {
		expect(need(milk)).toMatchObject({ stock: null, shortfall: { kind: 'count', unit: 'gal' } });
		answerOnHand(householdId, milk, { quantity: 2, unit: 'cup' });
		// A gallon is 16 cups.
		expect(toBuy()).toEqual([['Milk', 14, 'cups']]);
	});

	it('asks how its unit converts, and counts it once that is answered', () => {
		count(milk, 3, 'cartons');
		expect(need(milk)?.shortfall).toEqual({
			kind: 'convert',
			question: { unit: 'gal', adds: 0, takes: 1 },
			unit: 'cartons'
		});
		const carton = { quantity: 1, unit: 'carton', equalsQuantity: 1, equalsUnit: 'quart' };
		answerConversion(householdId, TZ, milk, carton, NOW);
		expect(toBuy()).toEqual([['Milk', 1, 'carton']]);
	});

	it("doesn't count while the item is archived, when only what dinners use of it does", () => {
		const cocoa = makeDish(householdId, recipe('Cocoa', { ingredients: [ingredient('Milk', 1, 'pint')] }));
		count(milk, 0, 'gal');
		setItemArchived(householdId, milk, true, NOW);
		expect(needs()).toEqual([]);
		plan(TODAY, [cocoa], 32);
		expect(need(milk)).toMatchObject({
			minimum: null,
			shortfall: { kind: 'buy', quantity: 1, unit: 'gal' }
		});
		setItemArchived(householdId, milk, false, NOW);
		expect(toBuy()).toEqual([['Milk', 2, 'gal']]);
	});

	it('is nothing for an item the last version marks as one they always have, which keeps it (4.4)', () => {
		db().update(items).set({ alwaysHave: true }).where(eq(items.id, milk)).run();
		expect(needs()).toEqual([]);
	});

	it("is the household's own", () => {
		const other = makeHousehold(TZ).householdId;
		expect(listPlannedNeeds(other, TZ, NOW)).toEqual([]);
		expect(addPlannedNeeds(other, TZ, [milk], NOW)).toBe(0);
	});
});

describe('Add all', () => {
	let milk: number;

	beforeEach(() => {
		milk = createItem(householdId, 'Milk', 0).id;
		const ingredients = [ingredient('Milk', 6, 'cup'), ingredient('Flour', 1, 'cup')];
		const pudding = makeDish(householdId, recipe('Pudding', { ingredients }));
		count(milk, 0, 'gal');
		count(flour, 0, 'cups');
		plan(TODAY, [pudding]);
	});

	it("puts what's short on the list, each item at its usual store", () => {
		setDefaultStore(householdId, milk, walmart);
		expect(lines()).toEqual([]);
		expect(addAll()).toBe(2);
		expect(lines()).toEqual([
			['Flour', 1, 'cup', null, 'to_order'],
			['Milk', 1, 'gal', 'Walmart', 'to_order']
		]);
		expect(needs()).toEqual([]);
	});

	it('leaves the list as it is until then, so a line someone removed stays off it', () => {
		addAll();
		deleteLine(householdId, listToOrderLines(householdId)[0]!.id);
		expect(toBuy()).toEqual([['Flour', 1, 'cup']]);
		expect(lines()).toEqual([['Milk', 1, 'gal', null, 'to_order']]);
	});

	it("adds to an item's line To Order when its unit converts, but not to one that's Ordered", () => {
		plan('2026-12-04', [pancakes]);
		const ordered = addLine(1, 'cup');
		markOrdered(householdId, ordered, undefined, NOW);
		addLine(8, 'tbsp');
		// 3 cups, less the 1 1/2 on the list, round up to 2.
		expect(addAll([flour])).toBe(1);
		expect(lines()).toEqual([
			['Flour', 1, 'cup', 'Walmart', 'ordered'],
			['Flour', 40, 'tbsp', 'Walmart', 'to_order']
		]);
	});

	it('adds only what the page showed that is still short', () => {
		count(flour, 1, 'cups');
		plan('2026-12-05', [makeDish(householdId, recipe('Salad', { ingredients: [ingredient('Dill', 1)] }))]);
		count(findItemByName(householdId, 'Dill')!.id, 0, null);
		expect(toBuy()).toEqual([
			['Dill', 1, null],
			['Milk', 1, 'gal']
		]);
		expect(addAll([flour, milk])).toBe(1);
		expect(lines()).toEqual([['Milk', 1, 'gal', null, 'to_order']]);
	});

	it("leaves out what Meals has to ask about, and other households' items", () => {
		setItemStock(householdId, flour, null);
		const other = makeHousehold(TZ).householdId;
		expect(addPlannedNeeds(other, TZ, [flour, milk], NOW)).toBe(0);
		expect(addAll([flour])).toBe(0);
		expect(lines()).toEqual([]);
	});

	it('adds an archived item that a dinner still uses', () => {
		setItemArchived(householdId, milk, true, NOW);
		expect(addAll([milk])).toBe(1);
		expect(lines()).toEqual([['Milk', 1, 'gal', null, 'to_order']]);
	});
});

describe('an answer about how much is on hand', () => {
	const onHand = () => getOnHand(householdId, flour);

	it('sets an amount, none, or that they always have it', () => {
		plan(TODAY, [pancakes]);
		answerOnHand(householdId, flour, { quantity: 1, unit: 'cup' });
		expect(onHand()).toEqual({ alwaysHave: false, stock: { quantity: 1, unit: 'cup' } });
		expect(toBuy()).toEqual([['Flour', 1, 'cup']]);

		setItemStock(householdId, flour, null);
		answerOnHand(householdId, flour, { quantity: 0, unit: 'cup' });
		expect(toBuy()).toEqual([['Flour', 2, 'cups']]);

		setItemStock(householdId, flour, null);
		setItemMinimum(householdId, flour, { quantity: 5, unit: 'lb' });
		answerOnHand(householdId, flour, 'always');
		expect(onHand()).toEqual({ alwaysHave: true, stock: null });
		expect(needs()).toEqual([]);
	});

	it("is refused once there's another, such as groceries received since", () => {
		const none: Stock = { quantity: 0, unit: 'cup' };
		markReceived(householdId, addLine(5, 'cups'), undefined, NOW);
		for (const answer of [none, 'always'] as const) {
			expectRefused(
				() => answerOnHand(householdId, flour, answer),
				'Flour is set already: 5 cups on hand'
			);
		}
		expect(onHand()).toEqual({ alwaysHave: false, stock: { quantity: 5, unit: 'cups' } });

		setAlwaysHave(householdId, flour, true);
		expectRefused(() => answerOnHand(householdId, flour, none), 'Flour is set already: Always have');
		expect(onHand()).toEqual({ alwaysHave: true, stock: null });
	});

	it("isn't taken for another household's item", () => {
		const other = makeHousehold(TZ).householdId;
		expectHttpError(() => answerOnHand(other, flour, 'always'), 404);
		expect(onHand()).toEqual({ alwaysHave: false, stock: null });
	});
});

describe('an answer about how units convert', () => {
	const BAG: Conversion = { quantity: 1, unit: 'bag', equalsQuantity: 18, equalsUnit: 'cup' };
	const answer = (conversion: Conversion) =>
		answerConversion(householdId, TZ, flour, conversion, NOW);

	it("has what's on the list count once it converts", () => {
		count(flour, 0, 'cups');
		addLine(1, 'bag');
		plan(TODAY, [pancakes]);
		expect(need(flour)?.shortfall.kind).toBe('convert');
		answer(BAG);
		expect(needs()).toEqual([]);
	});

	it("is refused, and not kept, when it still doesn't convert what the question asks about", () => {
		count(flour, 1, 'bag');
		plan(TODAY, [pancakes]);
		const inPounds = { ...BAG, equalsQuantity: 5, equalsUnit: 'lb' };
		expectRefused(() => answer(inPounds), "That doesn't say how to convert cups to bags");
		expect(listConversions(householdId, flour)).toEqual([]);
		answer(BAG);
		expect(needs()).toEqual([]);
	});

	it('is kept when nothing asks for it anymore', () => {
		answer(BAG);
		expect(listConversions(householdId, flour)).toMatchObject([BAG]);
	});
});
