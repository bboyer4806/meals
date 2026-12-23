import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DinnerType, DishRole } from '../../menu.ts';
import type { Conversion, Question, Stock } from '../../stock.ts';
import { openDb } from '../db/index.ts';
import {
	freshDb,
	ingredient,
	makeDinner,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '../testing.ts';
import { startTakingOffDinnersForAllHouseholds, takeOffPastDinners } from './dinner-stock.ts';
import {
	addDinnerDish,
	addRequestedDish,
	clearDinner,
	copyDinner,
	getDay,
	moveDinners,
	removeDinnerDish,
	saveDinner,
	setDinnerDishRole
} from './dinners.ts';
import { updateDish } from './dishes.ts';
import { updateHousehold } from './households.ts';
import { createItem, getOnHand, listCatalog, setAlwaysHave, setItemStock } from './items.ts';
import { addNeed, listToOrderLines, markReceived } from './needs.ts';
import { addDinnerToPartyList, deletePartyList, getPartyList, removePartyItem } from './party-lists.ts';
import {
	addConversion,
	answerQuestion,
	countQuestions,
	removeConversion,
	takeBackStock
} from './stock.ts';

let householdId: number;
let flour: number;
let pancakes: number;

/** A time on a day of December 2026 in Chicago, 6 hours behind UTC then. */
function at(day: number, hour = 12, minute = 0): number {
	return Date.UTC(2026, 11, day, hour + 6, minute);
}

/** A household with 10 cups of flour, and pancakes that take 2 of them for 4 servings. */
function makeKitchen(timeZone = 'America/Chicago') {
	const { householdId } = makeHousehold(timeZone);
	const flour = createItem(householdId, 'Flour', 0).id;
	setItemStock(householdId, flour, { quantity: 10, unit: 'cups' });
	const ingredients = [ingredient('Flour', 2, 'cup')];
	const pancakes = makeDish(householdId, recipe('Pancakes', { servings: 4, ingredients }));
	return { householdId, flour, pancakes };
}

beforeEach(() => {
	freshDb();
	({ householdId, flour, pancakes } = makeKitchen());
	// The household's first request after MEA-332 went live, so dinners from the 1st on come off.
	takeOffPastDinners(householdId, at(1));
});

function stockOf(itemId: number): Stock | null {
	return getOnHand(householdId, itemId).stock;
}

/** What Items asks about the item. */
function questionOf(itemId: number): Question | null {
	return listCatalog(householdId, false, '').find((item) => item.id === itemId)!.question;
}

/** Saves December 2's dinner on the 3rd with these changes, as its form on that date's page does. */
function save(changes: Partial<Parameters<typeof saveDinner>[3]>): void {
	const { id, label, type, restaurantName, note, servings } = getDay(householdId, '2026-12-02')[0]!;
	const fields = { label, type, restaurantName, note, servings, ...changes };
	saveDinner(householdId, '2026-12-02', id, fields, at(3));
}

/** Buys cups of flour on the 3rd, as adding it to Groceries and checking it off does. */
function receiveFlour(quantity: number): void {
	const store = makeStore(householdId, 'Aldi');
	const input = { itemName: 'Flour', quantity, unit: 'cups', store, resolution: 'none' } as const;
	addNeed(householdId, input, at(3));
	markReceived(householdId, listToOrderLines(householdId)[0]!.id, undefined, at(3));
}

describe("a dinner's date passing", () => {
	it("takes its ingredients off at its servings, once, when the day ends in the household's time zone", () => {
		makeDinner(householdId, '2026-12-02', { servings: 6, dishes: [[pancakes, 'main']] });

		takeOffPastDinners(householdId, at(2, 23, 59));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		takeOffPastDinners(householdId, at(3, 0, 0));
		expect(stockOf(flour)).toEqual({ quantity: 7, unit: 'cups' });
		takeOffPastDinners(householdId, at(3, 0, 1));
		takeOffPastDinners(householdId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 7, unit: 'cups' });
	});
});

// Every page and save asks for this first, so it can't wait on every save.
it("doesn't wait for someone else's save when no date has passed", () => {
	const dataDir = mkdtempSync(join(tmpdir(), 'meals-dinner-stock-'));
	openDb(join(dataDir, 'meals.db'));
	const { householdId } = makeKitchen();
	takeOffPastDinners(householdId, at(1));
	const other = new Database(join(dataDir, 'meals.db'));
	try {
		other.exec('begin immediate');
		expect(() => takeOffPastDinners(householdId, at(1, 13))).not.toThrow();
	} finally {
		other.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});

describe('what comes off', () => {
	it('is what Cooking at home and Bringing a dish dinners use, and nothing for Eating out or Leftovers', () => {
		const types = { cook: 8, going: 6, eat_out: 6, leftovers: 6 } as const;
		for (const [index, [type, left]] of Object.entries(types).entries()) {
			const date = `2026-12-0${index + 2}`;
			const dinnerId = makeDinner(householdId, date, { dishes: [[pancakes, 'main']] });
			const fields = { label: null, restaurantName: null, note: null, servings: 4 };
			saveDinner(householdId, date, dinnerId, { ...fields, type: type as DinnerType }, at(1));
			takeOffPastDinners(householdId, at(index + 3));
			expect(stockOf(flour), type).toEqual({ quantity: left, unit: 'cups' });
		}
	});

	it("is nothing for an ingredient without an amount, or an item that's Not counted or Always have", () => {
		const rice = createItem(householdId, 'Rice', 0).id;
		const salt = createItem(householdId, 'Salt', 0).id;
		setAlwaysHave(householdId, salt, true);
		const ingredients = [ingredient('Flour'), ingredient('Rice', 1, 'cup'), ingredient('Salt', 1, 'tsp')];
		const pudding = makeDish(householdId, recipe('Rice pudding', { ingredients }));
		makeDinner(householdId, '2026-12-02', { dishes: [[pudding, 'dessert']] });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		expect(getOnHand(householdId, rice)).toEqual({ alwaysHave: false, stock: null });
		expect(getOnHand(householdId, salt)).toEqual({ alwaysHave: true, stock: null });
		expect(countQuestions(householdId)).toBe(0);
	});

	it('is what each dish on it uses of an item, added up, and goes back by dish', () => {
		const rice = createItem(householdId, 'Rice', 0).id;
		setItemStock(householdId, rice, { quantity: 5, unit: 'cups' });
		const ingredients = [
			ingredient('Flour', 0.5, 'cup'),
			ingredient('Flour', 8, 'tbsp'),
			ingredient('Rice', 1, 'cup')
		];
		const gravy = makeDish(householdId, recipe('Gravy on rice', { servings: 2, ingredients }));
		const bowl = makeDish(householdId, recipe('Rice', { servings: 4, ingredients: [ingredient('Rice', 1, 'cup')] }));
		const dishes: [number, DishRole][] = [[pancakes, 'main'], [gravy, 'side'], [bowl, 'side']];
		const dinnerId = makeDinner(householdId, '2026-12-02', { dishes });
		const left = () => [stockOf(flour)?.quantity, stockOf(rice)?.quantity];
		takeOffPastDinners(householdId, at(3));
		expect(left()).toEqual([6, 2]);
		removeDinnerDish(householdId, '2026-12-02', dinnerId, gravy, at(3));
		expect(left()).toEqual([8, 4]);
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(left()).toEqual([10, 5]);
	});

	it('is what each dinner uses, and goes back by dinner', () => {
		const earlier = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		const later = makeDinner(householdId, '2026-12-03', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 6, unit: 'cups' });
		clearDinner(householdId, '2026-12-02', earlier, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
		clearDinner(householdId, '2026-12-03', later, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
	});

	it('goes by date when several have passed since anyone last opened Meals', () => {
		setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
		const later = makeDinner(householdId, '2026-12-03', { dishes: [[pancakes, 'main']] });
		makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(20));
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: 'cups' });
		// The 2nd took 2 cups, which left 1 for the 3rd.
		clearDinner(householdId, '2026-12-03', later, at(20));
		expect(stockOf(flour)).toEqual({ quantity: 1, unit: 'cups' });
	});

	it("is only the household's own, by its own time zone", () => {
		const tokyo = makeKitchen('Asia/Tokyo');
		takeOffPastDinners(tokyo.householdId, at(1));
		makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		makeDinner(tokyo.householdId, '2026-12-02', { servings: 8, dishes: [[tokyo.pancakes, 'main']] });
		/** What's left of each household's flour once one of them has asked. */
		const leftAfter = (askedBy: number, now: number) => {
			takeOffPastDinners(askedBy, now);
			return [stockOf(flour), getOnHand(tokyo.householdId, tokyo.flour).stock].map(
				(stock) => stock?.quantity
			);
		};
		// 10 AM on the 2nd in Chicago is 1 AM on the 3rd in Tokyo.
		expect(leftAfter(householdId, at(2, 10))).toEqual([10, 10]);
		expect(leftAfter(tokyo.householdId, at(2, 10))).toEqual([10, 6]);
		expect(leftAfter(tokyo.householdId, at(3))).toEqual([10, 6]);
		expect(leftAfter(householdId, at(3))).toEqual([8, 6]);
	});
});

it("comes off once when the household's time zone moves back to a day that had passed", () => {
	const settings = { name: 'Home', defaultServings: 4 };
	updateHousehold(householdId, { ...settings, timeZone: 'Asia/Tokyo' });
	makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
	// The 3rd in Tokyo, and still the 2nd in Chicago.
	takeOffPastDinners(householdId, at(2, 10));
	updateHousehold(householdId, { ...settings, timeZone: 'America/Chicago' });
	takeOffPastDinners(householdId, at(2, 11));
	takeOffPastDinners(householdId, at(3));
	expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
});

describe('a dinner from before this went live', () => {
	it('takes nothing off, unlike one on the day it did', () => {
		const older = makeKitchen();
		for (const date of ['2026-11-20', '2026-12-01', '2026-12-02']) {
			makeDinner(older.householdId, date, { dishes: [[older.pancakes, 'main']] });
		}
		const flourLeft = () => getOnHand(older.householdId, older.flour).stock?.quantity;
		takeOffPastDinners(older.householdId, at(2));
		expect(flourLeft()).toBe(10);
		takeOffPastDinners(older.householdId, at(3));
		expect(flourLeft()).toBe(8);
	});

	it('is one before the app started with it, for a household that next opens Meals days later', () => {
		const older = makeKitchen();
		startTakingOffDinnersForAllHouseholds(at(2));
		for (const date of ['2026-12-01', '2026-12-02', '2026-12-03']) {
			makeDinner(older.householdId, date, { dishes: [[older.pancakes, 'main']] });
		}
		takeOffPastDinners(older.householdId, at(6));
		expect(getOnHand(older.householdId, older.flour).stock).toEqual({ quantity: 6, unit: 'cups' });
	});

	it('is still only from before it did once the app starts again, which takes nothing off itself', () => {
		makeDinner(householdId, '2026-12-01', { dishes: [[pancakes, 'main']] });
		startTakingOffDinnersForAllHouseholds(at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it('changes nothing when it is changed, cleared or added since', () => {
		const dinnerId = makeDinner(householdId, '2026-11-30', { dishes: [[pancakes, 'main']] });
		const bread = makeDish(householdId, recipe('Bread', { ingredients: [ingredient('Flour', 3, 'cup')] }));
		addDinnerDish(householdId, '2026-11-30', dinnerId, { id: bread }, 'side', at(2));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		clearDinner(householdId, '2026-11-30', dinnerId, at(2));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		addDinnerDish(householdId, '2026-11-29', null, { id: bread }, 'main', at(2));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
	});
});

describe('a party dinner with a party list made from it (MEA-333)', () => {
	let eggs: number;
	let brunch: number;
	let dinnerId: number;

	beforeEach(() => {
		eggs = createItem(householdId, 'Eggs', 0).id;
		setItemStock(householdId, eggs, { quantity: 12, unit: null });
		const ingredients = [ingredient('Flour', 3, 'cup'), ingredient('Eggs', 6)];
		brunch = makeDish(householdId, recipe('Brunch', { ingredients }));
		dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[brunch, 'main']] });
	});

	/** Adds the party dinner's ingredients to a party list of its own, and returns the list's id. */
	function makeList(now = at(1)): number {
		return addDinnerToPartyList(householdId, '2026-12-02', dinnerId, { name: 'Party' }, now).list.id;
	}

	/** Takes an item off the party list. */
	function unlist(listId: number, itemId: number): void {
		const thing = getPartyList(householdId, listId).items.find((item) => item.itemId === itemId)!;
		removePartyItem(householdId, listId, thing.id);
	}

	const left = () => [stockOf(flour)?.quantity, stockOf(eggs)?.quantity];

	it("leaves what's on its list on hand, since the list buys it, and takes off the rest", () => {
		unlist(makeList(), eggs);
		takeOffPastDinners(householdId, at(3));
		expect(left()).toEqual([10, 6]);
	});

	it('takes off what other dinners use of the same things', () => {
		makeList();
		makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		makeDinner(householdId, '2026-12-03', { dishes: [[brunch, 'main']] });
		takeOffPastDinners(householdId, at(4));
		expect(left()).toEqual([5, 6]);
	});

	it('takes everything off once its list is deleted before the date passes', () => {
		deletePartyList(householdId, makeList());
		takeOffPastDinners(householdId, at(3));
		expect(left()).toEqual([7, 6]);
	});

	it('changes nothing on hand once its list is deleted or it is cleared after the date', () => {
		const listId = makeList();
		takeOffPastDinners(householdId, at(3));
		deletePartyList(householdId, listId);
		save({ note: 'Went well' });
		expect(left()).toEqual([10, 12]);
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(left()).toEqual([10, 12]);
	});

	it('keeps what it took off when it goes on a list after the date, until it is cleared', () => {
		takeOffPastDinners(householdId, at(3));
		makeList(at(3));
		expect(left()).toEqual([7, 6]);
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(left()).toEqual([10, 12]);
	});
});

describe('changing a dinner whose date has passed', () => {
	let dinnerId: number;

	beforeEach(() => {
		dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it('takes more off for more servings, and puts back what fewer leave', () => {
		save({ servings: 8 });
		expect(stockOf(flour)).toEqual({ quantity: 6, unit: 'cups' });
		save({ servings: 2 });
		expect(stockOf(flour)).toEqual({ quantity: 9, unit: 'cups' });
	});

	it('takes off what a dish added to it uses, and puts it back once the dish is removed', () => {
		const bread = makeDish(householdId, recipe('Bread', { ingredients: [ingredient('Flour', 3, 'cup')] }));
		addDinnerDish(householdId, '2026-12-02', dinnerId, { id: bread }, 'side', at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		removeDinnerDish(householdId, '2026-12-02', dinnerId, bread, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it('puts back all it took once it is cleared', () => {
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
	});

	it('puts back all it took once it was Eating out', () => {
		save({ type: 'eat_out' });
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
	});

	it("changes nothing when what it uses stays the same, whatever's been bought or edited since", () => {
		// 12 cups, of which there were 10.
		save({ servings: 24 });
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: 'cups' });
		receiveFlour(5);
		save({ note: 'With syrup' });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		const ingredients = [ingredient('Flour', 1, 'cup')];
		updateDish(householdId, pancakes, recipe('Pancakes', { servings: 4, ingredients }), 'keep', [], at(3));
		const salad = makeDish(householdId, recipe('Salad'));
		addDinnerDish(householdId, '2026-12-02', dinnerId, { id: salad }, 'side', at(3));
		setDinnerDishRole(householdId, '2026-12-02', dinnerId, salad, 'dessert', at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
	});

	it('puts back all it took once it is cleared, though its recipe has changed since', () => {
		updateDish(householdId, pancakes, recipe('Pancakes'), 'keep', [], at(3));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
	});

	it('takes off a dinner added to a date that has passed, by its dish, a request or a copy', () => {
		const requested = { dishId: pancakes, note: null };
		const labels = { first: null, added: null };
		takeOffPastDinners(householdId, at(6));
		addDinnerDish(householdId, '2026-12-03', null, { id: pancakes }, 'main', at(6));
		expect(stockOf(flour)).toEqual({ quantity: 6, unit: 'cups' });
		addRequestedDish(householdId, '2026-12-04', { labels }, requested, at(6));
		expect(stockOf(flour)).toEqual({ quantity: 4, unit: 'cups' });
		copyDinner(householdId, '2026-12-05', null, [pancakes], at(6));
		expect(stockOf(flour)).toEqual({ quantity: 2, unit: 'cups' });
	});

	it('puts back what a copy replaces, and takes off what it brings', () => {
		const bread = makeDish(householdId, recipe('Bread', { ingredients: [ingredient('Flour', 3, 'cup')] }));
		makeDinner(householdId, '2026-11-20', { dishes: [[bread, 'main']] });
		copyDinner(householdId, '2026-12-02', dinnerId, [bread], at(3));
		expect(stockOf(flour)).toEqual({ quantity: 7, unit: 'cups' });
	});
});

describe('moving a dinner', () => {
	let dinnerId: number;

	beforeEach(() => {
		dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
	});

	it('puts back what it took once its new date is still to come, until that passes', () => {
		takeOffPastDinners(householdId, at(3));
		moveDinners(householdId, '2026-12-02', '2026-12-04', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'cups' });
		takeOffPastDinners(householdId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it('takes it off at once on a date that has passed, and changes nothing between two of those', () => {
		takeOffPastDinners(householdId, at(2));
		moveDinners(householdId, '2026-12-02', '2026-12-01', dinnerId, at(2));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
		takeOffPastDinners(householdId, at(5));
		moveDinners(householdId, '2026-12-01', '2026-12-04', dinnerId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it('puts back what one of two swapped took before the other takes any off', () => {
		setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
		makeDinner(householdId, '2026-12-05', { servings: 8, dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 1, unit: 'cups' });
		// 2 cups back, then the 4 that the one moved here used, of which there were 3.
		moveDinners(householdId, '2026-12-02', '2026-12-05', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: 'cups' });
	});
});

describe('an item a dinner uses up', () => {
	it('stops at 0, and gets back only what came off, though more has been bought since', () => {
		setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
		const dishes: [number, DishRole][] = [[pancakes, 'main']];
		const dinnerId = makeDinner(householdId, '2026-12-02', { servings: 12, dishes });
		// It used 6 cups, and 3 came off.
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: 'cups' });
		receiveFlour(5);
		save({ servings: 8 });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		save({ servings: 4 });
		expect(stockOf(flour)).toEqual({ quantity: 6, unit: 'cups' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 8, unit: 'cups' });
	});

	it("gets it back in the unit it's counted in, not the recipe's", () => {
		// 10 of the 96 tsp in 2 cups.
		setItemStock(householdId, flour, { quantity: 10, unit: 'tsp' });
		const dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: 'tsp' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 10, unit: 'tsp' });
	});

	it.each([
		{ quantity: 4, unit: 'cups' },
		{ quantity: 64, unit: 'tbsp' }
	])('has none left of $quantity $unit once 3 dinners have each used a third', (stock) => {
		setItemStock(householdId, flour, stock);
		const ingredients = [ingredient('Flour', 2, 'cup')];
		const crepes = makeDish(householdId, recipe('Crepes', { servings: 6, ingredients }));
		for (const date of ['2026-12-02', '2026-12-03', '2026-12-04']) {
			makeDinner(householdId, date, { servings: 4, dishes: [[crepes, 'main']] });
		}
		takeOffPastDinners(householdId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 0, unit: stock.unit });
	});
});

describe("an amount in a unit that doesn't convert to the item's", () => {
	const CUP_IN_OZ: Conversion = { quantity: 1, unit: 'cup', equalsQuantity: 4, equalsUnit: 'oz' };
	let dinnerId: number;

	beforeEach(() => {
		setItemStock(householdId, flour, { quantity: 5, unit: 'lb' });
		dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
	});

	it('waits for someone to say how it converts, then comes off, and goes back as it came', () => {
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'lb' });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 0, takes: 2 });
		answerQuestion(householdId, flour, CUP_IN_OZ);
		// 2 cups are 8 oz.
		expect(stockOf(flour)).toEqual({ quantity: 4.5, unit: 'lb' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'lb' });
	});

	it('waits for what the dinner uses as it changes, and for nothing once it is cleared', () => {
		save({ servings: 8 });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 0, takes: 4 });
		save({ servings: 6 });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 0, takes: 3 });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(questionOf(flour)).toBeNull();
		addConversion(householdId, flour, CUP_IN_OZ);
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'lb' });
	});

	it('waits to go back too, once someone has removed the conversion it came off by', () => {
		addConversion(householdId, flour, CUP_IN_OZ);
		removeConversion(householdId, listCatalog(householdId, false, '')[0]!.conversions[0]!.id);
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 4.5, unit: 'lb' });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 2, takes: 0 });
	});

	it("stops waiting before it puts any back, when only part of what the dinner used came off", () => {
		addConversion(householdId, flour, CUP_IN_OZ);
		removeConversion(householdId, listCatalog(householdId, false, '')[0]!.conversions[0]!.id);
		save({ servings: 8 });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 0, takes: 2 });
		save({ servings: 6 });
		expect(questionOf(flour)).toEqual({ unit: 'cup', adds: 0, takes: 1 });
		save({ servings: 4 });
		expect(questionOf(flour)).toBeNull();
		expect(stockOf(flour)).toEqual({ quantity: 4.5, unit: 'lb' });
	});
});

describe('an item counted by hand', () => {
	beforeEach(() => {
		makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
	});

	it('stays as counted when dinners from before the count change', () => {
		const dinnerId = getDay(householdId, '2026-12-02')[0]!.id;
		const bread = makeDish(householdId, recipe('Bread', { ingredients: [ingredient('Flour', 3, 'cup')] }));
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		save({ servings: 8 });
		addDinnerDish(householdId, '2026-12-02', dinnerId, { id: bread }, 'side', at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
	});

	it("still has that day's dinner come off once it passes, and follows changes to it", () => {
		const dinnerId = makeDinner(householdId, '2026-12-03', { dishes: [[pancakes, 'main']] });
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		takeOffPastDinners(householdId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		clearDinner(householdId, '2026-12-03', dinnerId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
	});

	it('leaves other items to follow those dinners', () => {
		const rice = createItem(householdId, 'Rice', 0).id;
		const dishId = makeDish(householdId, recipe('Rice', { ingredients: [ingredient('Rice', 1, 'cup')] }));
		setItemStock(householdId, rice, { quantity: 5, unit: 'cups' });
		const dinnerId = makeDinner(householdId, '2026-12-03', { dishes: [[dishId, 'main']] });
		takeOffPastDinners(householdId, at(4));
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		clearDinner(householdId, '2026-12-03', dinnerId, at(4));
		expect(stockOf(rice)).toEqual({ quantity: 5, unit: 'cups' });
	});

	it('has a dinner moved to after the count come off once, and go back once', () => {
		const dinnerId = getDay(householdId, '2026-12-02')[0]!.id;
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		moveDinners(householdId, '2026-12-02', '2026-12-04', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		takeOffPastDinners(householdId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		clearDinner(householdId, '2026-12-04', dinnerId, at(5));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
	});
});

describe('an item whose count starts with groceries received', () => {
	it('stays as it is when dinners from before that change, and has the next ones come off', () => {
		setItemStock(householdId, flour, null);
		const dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
		expect(stockOf(flour)).toBeNull();
		receiveFlour(5);
		save({ servings: 8 });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		makeDinner(householdId, '2026-12-03', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		clearDinner(householdId, '2026-12-02', dinnerId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
	});

	it('stays Not counted once undoing those groceries leaves none, when a dinner puts some back', () => {
		setItemStock(householdId, flour, null);
		const dinnerId = makeDinner(householdId, '2026-12-03', { dishes: [[pancakes, 'main']] });
		receiveFlour(5);
		takeOffPastDinners(householdId, at(4));
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		takeBackStock(householdId, flour, { quantity: 5, unit: 'cups' }, false);
		expect(stockOf(flour)).toBeNull();
		clearDinner(householdId, '2026-12-03', dinnerId, at(4));
		expect(stockOf(flour)).toBeNull();
	});

	it("doesn't get back what dinners took before it was Not counted", () => {
		const dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pancakes, 'main']] });
		takeOffPastDinners(householdId, at(3));
		setItemStock(householdId, flour, null);
		receiveFlour(5);
		clearDinner(householdId, '2026-12-02', dinnerId, at(3));
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
	});
});
