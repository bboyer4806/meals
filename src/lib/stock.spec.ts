import { describe, expect, it } from 'vitest';
import {
	answerUnits,
	questionFor,
	showConversion,
	showOnHand,
	showStock,
	showWaiting,
	stockAfter,
	stockFactor,
	takenOff,
	type Conversion,
	type OnHand
} from './stock.ts';

/** A conversion as people say it, such as "1 cup = 4.25 oz", or "1 = 1 cup" for a count. */
function conversion(text: string): Conversion {
	const sides = /^(\S+)(?: (.+))? = (\S+)(?: (.+))?$/.exec(text)!;
	return {
		quantity: Number(sides[1]),
		unit: sides[2] ?? null,
		equalsQuantity: Number(sides[3]),
		equalsUnit: sides[4] ?? null
	};
}

const flour = [conversion('1 cup = 4.25 oz')];

describe('stockFactor', () => {
	// An onion is a cup, and a cup of it is 5 oz.
	const onion = [conversion('1 = 1 cup'), conversion('1 cup = 5 oz')];

	it('converts within volume and within weight without any conversions (6.5)', () => {
		expect(stockFactor('quarts', 'gal', [])).toBe(0.25);
		expect(stockFactor('lb', 'oz', [])).toBe(16);
		expect(stockFactor('Jugs', 'jugs', [])).toBe(1);
		expect(stockFactor(null, null, [])).toBe(1);
	});

	it('takes any unit and its plural for one unit', () => {
		const pairs = [['cans', 'Can'], ['bunch', 'bunches'], ['bags', 'bag'], ['Box', 'boxes'], ['cases', 'case']];
		for (const [from, to] of pairs) expect(stockFactor(from!, to!, []), from).toBe(1);
		expect(stockFactor('bag', 'baggies', [])).toBeUndefined();
		expect(stockFactor('g', 'kg', [])).toBeUndefined();
	});

	it("converts with the item's conversion, both ways, in its units and ones they convert to", () => {
		const factors: [from: string, to: string, factor: number][] = [
			['cup', 'oz', 4.25],
			['oz', 'cups', 1 / 4.25],
			['lb', 'cup', 16 / 4.25],
			['tbsp', 'lbs', 4.25 / 16 / 16]
		];
		for (const [from, to, factor] of factors) {
			expect(stockFactor(from, to, flour), `${from} to ${to}`).toBeCloseTo(factor, 12);
		}
	});

	it('converts a count and word units with a conversion', () => {
		expect(stockFactor(null, 'cups', [conversion('2 = 3 cups')])).toBeCloseTo(1.5, 12);
		expect(stockFactor('oz', null, [conversion('1 = 8 oz')])).toBeCloseTo(1 / 8, 12);
		expect(stockFactor('cans', 'lb', [conversion('1 can = 8 oz')])).toBeCloseTo(0.5, 12);
	});

	it('goes through as many conversions as it takes, in any order', () => {
		expect(stockFactor(null, 'lb', onion)).toBeCloseTo(5 / 16, 12);
		expect(stockFactor(null, 'lb', onion.toReversed())).toBeCloseTo(5 / 16, 12);
		expect(stockFactor('oz', null, onion)).toBeCloseTo(1 / 5, 12);
		const boxes = [conversion('1 box = 4 bags'), conversion('1 bag = 2 lb'), ...flour];
		expect(stockFactor('box', 'cups', boxes)).toBeCloseTo((4 * 2 * 16) / 4.25, 10);
	});

	it("is undefined for units nothing converts between, whatever else the item's conversions do", () => {
		expect(stockFactor('lb', 'cups', [])).toBeUndefined();
		expect(stockFactor(null, 'cups', flour)).toBeUndefined();
		expect(stockFactor('bag', 'cups', flour)).toBeUndefined();
		expect(stockFactor('cups', 'bag', onion)).toBeUndefined();
	});
});

/** An item with this much of it on hand. */
function counted(quantity: number, unit: string | null): OnHand {
	return { alwaysHave: false, stock: { quantity, unit } };
}
const notCounted: OnHand = { alwaysHave: false, stock: null };
const alwaysHave: OnHand = { alwaysHave: true, stock: null };

describe('stockAfter', () => {
	it("adds an amount to what's on hand or takes it off, in the unit it's counted in", () => {
		const quart = { quantity: 1, unit: 'quart' };
		expect(stockAfter(counted(1, 'gal'), quart, [])).toEqual({ quantity: 1.25, unit: 'gal' });
		const used = { ...quart, quantity: -1 };
		expect(stockAfter(counted(1, 'gal'), used, [])).toEqual({ quantity: 0.75, unit: 'gal' });
		// Rounded as other sums are (6.5).
		const bag = { quantity: 5, unit: 'lb' };
		expect(stockAfter(counted(3, 'cups'), bag, flour)).toEqual({
			quantity: 21.823529412,
			unit: 'cups'
		});
	});

	it('takes off no more than there is', () => {
		const used = { quantity: -2, unit: 'cups' };
		expect(stockAfter(counted(1, 'cup'), used, [])).toEqual({ quantity: 0, unit: 'cup' });
	});

	it("is none when only what rounding leaves is left, and not when it's a real amount", () => {
		// The last of three dinners that use 4 cups, each a third of it, rounded.
		const third = { quantity: -1.333333333, unit: 'cups' };
		expect(stockAfter(counted(1.333333334, 'cups'), third, [])).toEqual({ quantity: 0, unit: 'cups' });
		const most = { quantity: -0.9995, unit: 'lb' };
		expect(stockAfter(counted(1, 'lb'), most, [])).toEqual({ quantity: 0.0005, unit: 'lb' });
	});

	it("becomes the amount in its own unit when none is left or it isn't counted", () => {
		const bag = { quantity: 5, unit: 'lb' };
		expect(stockAfter(counted(0, 'cups'), bag, [])).toEqual(bag);
		expect(stockAfter(counted(0, 'oz'), bag, [])).toEqual(bag);
		expect(stockAfter(counted(0, null), bag, [])).toEqual(bag);
		expect(stockAfter(notCounted, bag, [])).toEqual(bag);
	});

	it("takes nothing off when none is left or it isn't counted, in any unit", () => {
		const used = { quantity: -1, unit: 'lb' };
		expect(stockAfter(counted(0, 'cups'), used, [])).toEqual({ quantity: 0, unit: 'cups' });
		expect(stockAfter(notCounted, used, [])).toBeNull();
	});

	it('never counts an item the household always has', () => {
		expect(stockAfter(alwaysHave, { quantity: 1, unit: 'box' }, [])).toBeNull();
	});

	it("is undefined while the amount's unit doesn't convert to the one it's counted in", () => {
		expect(stockAfter(counted(3, 'cups'), { quantity: 5, unit: 'lb' }, [])).toBeUndefined();
		expect(stockAfter(counted(3, null), { quantity: -1, unit: 'cup' }, flour)).toBeUndefined();
	});
});

describe('takenOff', () => {
	const used = { quantity: -2, unit: 'cups' };

	it("is all of an amount when there's that much, or else what's left, in the amount's unit", () => {
		expect(takenOff(counted(1, 'quart'), used, [])).toBe(2);
		expect(takenOff(counted(2, 'cups'), used, [])).toBe(2);
		expect(takenOff(counted(8, 'tbsp'), used, [])).toBe(0.5);
		// 3 oz at 4.25 oz to the cup, not rounded, so that putting it back gives 3 oz.
		expect(takenOff(counted(3, 'oz'), used, flour)).toBe(0.7058823529411765);
	});

	it("is nothing when none is left or it isn't counted, in any unit", () => {
		expect(takenOff(counted(0, 'cups'), used, [])).toBe(0);
		expect(takenOff(counted(0, 'lb'), used, [])).toBe(0);
		expect(takenOff(notCounted, used, [])).toBe(0);
		expect(takenOff(alwaysHave, used, [])).toBe(0);
	});
});

describe('questionFor', () => {
	it('asks nothing while nothing is waiting', () => {
		expect(questionFor(counted(3, 'cups'), [], [])).toBeNull();
	});

	it('asks about the unit that has waited longest, with all there is to add and to take off in it', () => {
		const waiting = [
			{ quantity: 5, unit: 'lb' },
			{ quantity: 1, unit: 'bag' },
			{ quantity: -8, unit: 'oz' },
			{ quantity: 2, unit: 'lbs' }
		];
		expect(questionFor(counted(3, 'cups'), waiting, [])).toEqual({ unit: 'lb', adds: 7, takes: 0.5 });
		// Once that's answered, the next.
		expect(questionFor(counted(3, 'cups'), waiting, flour)).toEqual({ unit: 'bag', adds: 1, takes: 0 });
		expect(questionFor(counted(2, 'lb'), [{ quantity: -3, unit: null }], [])).toEqual({
			unit: null,
			adds: 0,
			takes: 3
		});
	});

	it('drops the noise that adding amounts up leaves (MEA-92)', () => {
		const waiting = [1.1, 2.2, -1.1, -2.2].map((quantity) => ({ quantity, unit: 'lb' }));
		expect(questionFor(counted(3, 'cups'), waiting, [])).toEqual({ unit: 'lb', adds: 3.3, takes: 3.3 });
	});
});

describe('showStock', () => {
	it('shows the unit to match the amount (MEA-331)', () => {
		expect(showStock({ quantity: 2, unit: 'can' })).toBe('2 cans');
		expect(showStock({ quantity: 1, unit: 'cans' })).toBe('1 can');
		expect(showStock({ quantity: 1.5, unit: 'gal' })).toBe('1.5 gal');
		expect(showStock({ quantity: 0, unit: 'cup' })).toBe('0 cups');
		expect(showStock({ quantity: 12, unit: null })).toBe('12');
	});

	it('goes by the number shown', () => {
		expect(showStock({ quantity: 1.004, unit: 'cans' })).toBe('1 can');
		expect(showStock({ quantity: 21.823529412, unit: 'cup' })).toBe('21.82 cups');
	});
});

describe('answerUnits', () => {
	it('starts from the unit the item was bought in, for one of it', () => {
		expect(answerUnits({ unit: 'lbs', adds: 5, takes: 0 }, 'cups')).toEqual(['lb', 'cups']);
		expect(answerUnits({ unit: null, adds: 0, takes: 2 }, 'boxes')).toEqual(['box', null]);
		expect(answerUnits({ unit: 'cups', adds: 0, takes: 2 }, null)).toEqual([null, 'cups']);
		// Bought in both, it's the one that's waiting.
		expect(answerUnits({ unit: 'dozen', adds: 1, takes: 1 }, null)).toEqual(['dozen', null]);
	});
});

describe('showOnHand', () => {
	it('says how much is on hand, that nobody counts it, or that they always have it', () => {
		expect(showOnHand(counted(2, 'can'))).toBe('2 cans on hand');
		expect(showOnHand(counted(0, null))).toBe('0 on hand');
		expect(showOnHand(notCounted)).toBe('Not counted');
		expect(showOnHand(alwaysHave)).toBe('Always have');
	});
});

describe('showWaiting', () => {
	it("says what's waiting to be added, taken off or both", () => {
		expect(showWaiting({ unit: 'lb', adds: 5, takes: 0 })).toBe('5 lb to add');
		expect(showWaiting({ unit: 'cup', adds: 0, takes: 2 })).toBe('2 cups to take off');
		expect(showWaiting({ unit: null, adds: 3, takes: 0.5 })).toBe('3 to add, 0.5 to take off');
	});
});

describe('showConversion', () => {
	it('shows both amounts as entered, with their units to match', () => {
		expect(showConversion(conversion('1 cup = 4.25 oz'), 'Flour')).toBe('1 cup = 4.25 oz');
		expect(showConversion(conversion('2 can = 0.0625 gallons'), 'Beans')).toBe(
			'2 cans = 0.0625 gallon'
		);
	});

	it('names the item for a count of it', () => {
		expect(showConversion(conversion('1 = 1 cup'), 'Yellow Onions')).toBe('1 Yellow Onion = 1 cup');
		expect(showConversion(conversion('1 lb = 3'), 'Yellow Onions')).toBe('1 lb = 3 Yellow Onions');
	});
});
