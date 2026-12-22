import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Conversion, Stock } from '../../stock.ts';
import { db } from '../db/index.ts';
import { items } from '../db/schema.ts';
import { expectHttpError, freshDb, makeHousehold } from '../testing.ts';
import {
	createItem,
	getOnHand,
	listCatalog,
	listConversions,
	setAlwaysHave,
	setItemArchived,
	setItemStock
} from './items.ts';
import {
	addConversion,
	answerQuestion,
	changeStock,
	countQuestions,
	removeConversion
} from './stock.ts';

let householdId: number;
let flour: number;

const CUP_IN_OZ: Conversion = { quantity: 1, unit: 'cup', equalsQuantity: 4.25, equalsUnit: 'oz' };
const LB_IN_G: Conversion = { quantity: 1, unit: 'lb', equalsQuantity: 453.6, equalsUnit: 'g' };

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold());
	flour = createItem(householdId, 'Flour', 0).id;
	setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
});

function stockOf(itemId: number): Stock | null {
	return getOnHand(householdId, itemId).stock;
}

/** The item as Items lists it, with its conversions and question. */
function listed(itemId: number) {
	return listCatalog(householdId, false, '').find((item) => item.id === itemId)!;
}

/** What the change was refused with. */
function refusal(run: () => void): string {
	try {
		run();
	} catch (e) {
		if (isHttpError(e, 400)) return e.body.message;
		throw e;
	}
	return expect.fail('nothing was refused');
}

describe('changeStock', () => {
	it('adds and takes off an amount that converts, and asks nothing', () => {
		changeStock(householdId, flour, { quantity: 1, unit: 'pint' });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'cups' });
		changeStock(householdId, flour, { quantity: -0.5, unit: 'cup' });
		expect(stockOf(flour)).toEqual({ quantity: 4.5, unit: 'cups' });
		expect(listed(flour).question).toBeNull();
	});

	it("waits with an amount that doesn't convert, and asks about it", () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		changeStock(householdId, flour, { quantity: -8, unit: 'oz' });
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		expect(listed(flour).question).toEqual({ unit: 'lb', adds: 5, takes: 0.5 });
		// One that converts doesn't wait for it.
		changeStock(householdId, flour, { quantity: -1, unit: 'cup' });
		expect(stockOf(flour)).toEqual({ quantity: 2, unit: 'cups' });
		expect(listed(flour).question).toEqual({ unit: 'lb', adds: 5, takes: 0.5 });
	});

	it("takes an amount and its unit without asking when none is left or it isn't counted", () => {
		setItemStock(householdId, flour, { quantity: 0, unit: 'cups' });
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'lb' });
		setItemStock(householdId, flour, null);
		changeStock(householdId, flour, { quantity: 2, unit: 'bags' });
		expect(stockOf(flour)).toEqual({ quantity: 2, unit: 'bags' });
		expect(listed(flour).question).toBeNull();
	});

	it('takes nothing off when none is left, and never asks about it later', () => {
		setItemStock(householdId, flour, { quantity: 0, unit: 'cups' });
		changeStock(householdId, flour, { quantity: -1, unit: 'lb' });
		setItemStock(householdId, flour, null);
		changeStock(householdId, flour, { quantity: -1, unit: 'lb' });
		expect(stockOf(flour)).toBeNull();
		changeStock(householdId, flour, { quantity: 2, unit: 'cups' });
		expect(stockOf(flour)).toEqual({ quantity: 2, unit: 'cups' });
		expect(listed(flour).question).toBeNull();
	});

	it('adds what was waiting once none is left, with nothing to convert it to', () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		changeStock(householdId, flour, { quantity: 1, unit: 'bag' });
		changeStock(householdId, flour, { quantity: -4, unit: 'cups' });
		expect(stockOf(flour)).toEqual({ quantity: 5, unit: 'lb' });
		// Then the next is about that unit.
		expect(listed(flour).question).toEqual({ unit: 'bag', adds: 1, takes: 0 });
	});

	it('changes nothing for an item the household always has', () => {
		setAlwaysHave(householdId, flour, true);
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		expect(getOnHand(householdId, flour)).toEqual({ alwaysHave: true, stock: null });
		expect(listed(flour).question).toBeNull();
	});
});

describe('answerQuestion', () => {
	it('makes the changes that were waiting, oldest first, and converts the same way from then on', () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		changeStock(householdId, flour, { quantity: -4.25, unit: 'oz' });
		answerQuestion(householdId, flour, CUP_IN_OZ);
		// 3 cups, 80 oz more at 4.25 oz to the cup, then 1 cup less.
		expect(stockOf(flour)).toEqual({ quantity: 20.823529412, unit: 'cups' });
		expect(listed(flour)).toMatchObject({ question: null, conversions: [CUP_IN_OZ] });

		setItemStock(householdId, flour, { quantity: 1, unit: 'lb' });
		changeStock(householdId, flour, { quantity: -1, unit: 'cup' });
		expect(stockOf(flour)).toEqual({ quantity: 0.734375, unit: 'lb' });
		expect(listed(flour).question).toBeNull();
	});

	it('leaves an amount in another unit waiting, for the next question', () => {
		changeStock(householdId, flour, { quantity: 1, unit: 'bag' });
		changeStock(householdId, flour, { quantity: 1, unit: 'lb' });
		answerQuestion(householdId, flour, {
			quantity: 1,
			unit: 'bag',
			equalsQuantity: 18,
			equalsUnit: 'cups'
		});
		expect(stockOf(flour)).toEqual({ quantity: 21, unit: 'cups' });
		expect(listed(flour).question).toEqual({ unit: 'lb', adds: 1, takes: 0 });
	});

	it("refuses a conversion that doesn't convert the amount waiting, and saves nothing", () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		const grams = { quantity: 1, unit: 'cup', equalsQuantity: 120, equalsUnit: 'g' };
		expect(refusal(() => answerQuestion(householdId, flour, grams))).toBe(
			"That doesn't say how to convert lb to cups"
		);
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		expect(listed(flour)).toMatchObject({ question: { unit: 'lb', adds: 5 }, conversions: [] });

		// With the other part known, it does.
		addConversion(householdId, flour, LB_IN_G);
		answerQuestion(householdId, flour, grams);
		expect(stockOf(flour)).toEqual({ quantity: 21.9, unit: 'cups' });
	});

	it("says a refused answer's units as more than one of each, or as a count", () => {
		setItemStock(householdId, flour, { quantity: 1, unit: 'can' });
		changeStock(householdId, flour, { quantity: 3, unit: null });
		expect(refusal(() => answerQuestion(householdId, flour, CUP_IN_OZ))).toBe(
			"That doesn't say how to convert a count to cans"
		);
	});

	it("keeps the conversion when someone's count has answered it meanwhile", () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		setItemStock(householdId, flour, { quantity: 20, unit: 'cups' });
		answerQuestion(householdId, flour, CUP_IN_OZ);
		expect(stockOf(flour)).toEqual({ quantity: 20, unit: 'cups' });
		expect(listed(flour)).toMatchObject({ question: null, conversions: [CUP_IN_OZ] });
	});
});

describe('a count by hand', () => {
	it('covers what was waiting, so nothing more is added or asked', () => {
		const counts: [count: () => void, withAPound: Stock][] = [
			[
				() => setItemStock(householdId, flour, { quantity: 8, unit: 'lb' }),
				{ quantity: 9, unit: 'lb' }
			],
			[() => setItemStock(householdId, flour, null), { quantity: 1, unit: 'lb' }],
			[
				() => {
					setAlwaysHave(householdId, flour, true);
					expect(listed(flour).question).toBeNull();
					setAlwaysHave(householdId, flour, false);
				},
				{ quantity: 1, unit: 'lb' }
			]
		];
		for (const [count, withAPound] of counts) {
			setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
			changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
			count();
			expect(listed(flour).question).toBeNull();
			// The next pound comes without the 5 from before.
			changeStock(householdId, flour, { quantity: 1, unit: 'lb' });
			expect(stockOf(flour)).toEqual(withAPound);
		}
	});
});

describe('addConversion', () => {
	it('adds a conversion before anything needs it', () => {
		addConversion(householdId, flour, CUP_IN_OZ);
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		expect(stockOf(flour)).toEqual({ quantity: 21.823529412, unit: 'cups' });
		expect(listed(flour)).toMatchObject({ question: null, conversions: [CUP_IN_OZ] });
	});

	it('makes the changes that were waiting for it, and only those', () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		addConversion(householdId, flour, LB_IN_G);
		expect(stockOf(flour)).toEqual({ quantity: 3, unit: 'cups' });
		expect(listed(flour)).toMatchObject({ question: { unit: 'lb' }, conversions: [LB_IN_G] });
		addConversion(householdId, flour, CUP_IN_OZ);
		expect(stockOf(flour)).toEqual({ quantity: 21.823529412, unit: 'cups' });
	});

	it('refuses units that already convert, so an amount never converts two ways', () => {
		addConversion(householdId, flour, LB_IN_G);
		addConversion(householdId, flour, CUP_IN_OZ);
		const known: [unit: string | null, equalsUnit: string | null][] = [
			['cups', 'quart'],
			['lb', 'oz'],
			['can', 'cans'],
			['Bag', 'bag'],
			[null, null],
			['oz', 'cup'],
			['tbsp', 'lb'],
			['cup', 'g']
		];
		for (const [unit, equalsUnit] of known) {
			const again = { quantity: 1, unit, equalsQuantity: 2, equalsUnit };
			expect(refusal(() => addConversion(householdId, flour, again)), `${unit}`).toBe(
				'Meals already converts between those units'
			);
		}
		expect(listed(flour).conversions).toHaveLength(2);
	});
});

describe('removeConversion', () => {
	it("leaves what's on hand as it is, and asks again the next time", () => {
		addConversion(householdId, flour, CUP_IN_OZ);
		changeStock(householdId, flour, { quantity: 1, unit: 'lb' });
		const stock = stockOf(flour);
		const { id } = listed(flour).conversions[0]!;
		removeConversion(householdId, id);
		// Someone else's tap on it changes nothing more.
		removeConversion(householdId, id);
		expect(stockOf(flour)).toEqual(stock);
		expect(listed(flour)).toMatchObject({ question: null, conversions: [] });
		changeStock(householdId, flour, { quantity: 1, unit: 'lb' });
		expect(stockOf(flour)).toEqual(stock);
		expect(listed(flour).question).toEqual({ unit: 'lb', adds: 1, takes: 0 });
	});
});

describe('household isolation', () => {
	it("never reads or changes another household's items, conversions or amounts waiting", () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		addConversion(householdId, flour, LB_IN_G);
		const mine = listed(flour);
		const theirs = makeHousehold().householdId;
		const theirFlour = createItem(theirs, 'Flour', 0).id;
		setItemStock(theirs, theirFlour, { quantity: 1, unit: 'g' });

		expectHttpError(() => changeStock(theirs, flour, { quantity: 1, unit: 'cup' }), 404);
		expectHttpError(() => addConversion(theirs, flour, CUP_IN_OZ), 404);
		expectHttpError(() => answerQuestion(theirs, flour, CUP_IN_OZ), 404);
		removeConversion(theirs, mine.conversions[0]!.id);
		expect(listed(flour)).toEqual(mine);
		expect(listConversions(theirs)).toEqual([]);
		expect(listConversions(theirs, flour)).toEqual([]);

		// What converts here doesn't there.
		changeStock(theirs, theirFlour, { quantity: 1, unit: 'lb' });
		expect(listCatalog(theirs, false, '')).toMatchObject([
			{ stock: { quantity: 1, unit: 'g' }, conversions: [], question: { unit: 'lb', adds: 1 } }
		]);
		expect(countQuestions(theirs)).toBe(1);
		answerQuestion(theirs, theirFlour, LB_IN_G);
		expect(countQuestions(theirs)).toBe(0);
		expect(listed(flour)).toEqual(mine);
	});
});

describe('countQuestions', () => {
	it('counts each active item with an amount waiting once', () => {
		expect(countQuestions(householdId)).toBe(0);
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		changeStock(householdId, flour, { quantity: 1, unit: 'bag' });
		const rice = createItem(householdId, 'Rice', 0).id;
		setItemStock(householdId, rice, { quantity: 2, unit: 'cups' });
		changeStock(householdId, rice, { quantity: -1, unit: 'lb' });
		expect(countQuestions(householdId)).toBe(2);

		setItemArchived(householdId, rice, true, 1);
		expect(countQuestions(householdId)).toBe(1);
		expect(listCatalog(householdId, true, '')).toMatchObject([
			{ name: 'Rice', question: { unit: 'lb', adds: 0, takes: 1 } }
		]);
		setItemArchived(householdId, rice, false, 2);
		answerQuestion(householdId, rice, { quantity: 1, unit: 'cup', equalsQuantity: 7, equalsUnit: 'oz' });
		expect(countQuestions(householdId)).toBe(1);
	});

	// It changes what's on hand without looking at what waits.
	it('counts only what Items asks once the release before MEA-331 has counted an item', () => {
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
		const counted = { stockQuantity: 8, stockUnit: 'lb' };
		db().update(items).set(counted).where(eq(items.id, flour)).run();
		expect(listed(flour).question).toBeNull();
		expect(countQuestions(householdId)).toBe(0);
	});
});
