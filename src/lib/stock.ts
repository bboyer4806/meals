import { ingredientName } from './recipe-view.ts';
import { typedUnitLabel } from './scaling.ts';
import { foldCase, formatQuantity } from './text.ts';
import { conversionFactor, roundQuantity } from './units.ts';

// What's on hand of an item, and how amounts in different units add to it and take from it (design
// 6.20).

/** How much of an item is on hand, 0 for none left, in a unit as typed, as a grocery line's is. */
export type Stock = { quantity: number; unit: string | null };

/** What's kept about an item on hand. */
export type OnHand = {
	/** Whether the household always has it, so it's never counted. */
	alwaysHave: boolean;
	/** Null while it's not counted, and for an item they always have. */
	stock: Stock | null;
};

/** An amount to add to what's on hand, or below 0 to take off it. */
export type StockChange = { quantity: number; unit: string | null };

/**
 * One of an item's conversions: `quantity` of `unit` is as much of it as `equalsQuantity` of
 * `equalsUnit`, such as 1 cup = 4.25 oz for flour. No unit is a count, as in 1 onion = 1 cup.
 */
export type Conversion = {
	quantity: number;
	unit: string | null;
	equalsQuantity: number;
	equalsUnit: string | null;
};

function reversed({ quantity, unit, equalsQuantity, equalsUnit }: Conversion): Conversion {
	return { quantity: equalsQuantity, unit: equalsUnit, equalsQuantity: quantity, equalsUnit: unit };
}

/** Whether two units are a word and its plural, such as can and Cans or box and boxes. */
function isPluralPair(unit: string | null, other: string | null): boolean {
	if (unit === null || other === null) return false;
	const [a, b] = [foldCase(unit), foldCase(other)];
	return ['s', 'es'].some((ending) => a + ending === b || b + ending === a);
}

/**
 * What converts between two units of any item (6.5). Unlike on the lists, a unit and its plural are
 * one unit, so 2 bags add to a stock of 1 bag (6.20).
 */
function builtInFactor(from: string | null, to: string | null): number | undefined {
	return isPluralPair(from, to) ? 1 : conversionFactor(from, to);
}

/**
 * What an amount of an item in one unit is multiplied by to give the same amount in another, for
 * units as typed or stored, where no unit is a count. Units that don't convert for every item (6.5)
 * go through the item's own conversions, as many as it takes: with 1 onion = 1 cup and 1 cup = 5 oz,
 * an onion is 5 oz. Undefined when nothing converts between them.
 */
export function stockFactor(
	from: string | null,
	to: string | null,
	conversions: readonly Conversion[]
): number | undefined {
	const builtIn = builtInFactor(from, to);
	if (builtIn !== undefined) return builtIn;
	for (const conversion of conversions) {
		const others = conversions.filter((other) => other !== conversion);
		for (const { quantity, unit, equalsQuantity, equalsUnit } of [conversion, reversed(conversion)]) {
			const toUnit = builtInFactor(from, unit);
			if (toUnit === undefined) continue;
			const onward = stockFactor(equalsUnit, to, others);
			if (onward !== undefined) return ((toUnit * equalsQuantity) / quantity) * onward;
		}
	}
	return undefined;
}

/** As much as counts as none left, which rounding (6.5) can leave of an item that's used up. */
const NONE_LEFT = 1e-6;

/**
 * What's on hand of an item once an amount is added to it or taken off: null while it isn't
 * counted, and undefined when the amount has to wait, as its unit doesn't convert to the one the
 * item is counted in.
 */
export function stockAfter(
	{ alwaysHave, stock }: OnHand,
	{ quantity, unit }: StockChange,
	conversions: readonly Conversion[]
): Stock | null | undefined {
	if (alwaysHave) return null;
	// None left is the same in any unit, so an amount added brings its own.
	if (stock === null || stock.quantity === 0) return quantity > 0 ? { quantity, unit } : stock;
	const factor = stockFactor(unit, stock.unit, conversions);
	if (factor === undefined) return undefined;
	const left = roundQuantity(stock.quantity + quantity * factor);
	return { quantity: left > NONE_LEFT ? left : 0, unit: stock.unit };
}

/**
 * How much of an amount to take off (below 0) comes off what's on hand of an item, in the amount's
 * unit: all of it, or what's left when that's less. That isn't rounded, so it converts back to just
 * what was there. Not for an amount that has to wait (stockAfter).
 */
export function takenOff(
	{ stock }: OnHand,
	{ quantity, unit }: StockChange,
	conversions: readonly Conversion[]
): number {
	if (stock === null || stock.quantity === 0) return 0;
	const factor = stockFactor(unit, stock.unit, conversions);
	if (factor === undefined) throw new Error(`${unit} doesn't convert to ${stock.unit}`);
	return Math.min(-quantity, stock.quantity / factor);
}

/**
 * What Meals asks about an item: how a unit converts to the one it's counted in, with how much is
 * waiting in it to add to what's on hand and to take off, 0 for none.
 */
export type Question = { unit: string | null; adds: number; takes: number };

/**
 * The item's question, about the unit of the amount that has waited longest, or null for none.
 * Amounts waiting in a unit that doesn't convert to that one are asked about after it.
 */
export function questionFor(
	onHand: OnHand,
	waiting: readonly StockChange[],
	conversions: readonly Conversion[]
): Question | null {
	const asked = waiting.find((change) => stockAfter(onHand, change, conversions) === undefined);
	if (asked === undefined) return null;
	const question: Question = { unit: asked.unit, adds: 0, takes: 0 };
	for (const { quantity, unit } of waiting) {
		const amount = quantity * (stockFactor(unit, asked.unit, conversions) ?? 0);
		if (amount > 0) question.adds = roundQuantity(question.adds + amount);
		else question.takes = roundQuantity(question.takes - amount);
	}
	return question;
}

/**
 * The units an answer to the question starts with, for 1 of the first. The one the item was bought in
 * comes first, as it's likely the bigger: 1 lb = ? cups, and 1 dozen = ? eggs, not 1 egg = ? dozen.
 */
export function answerUnits(
	{ unit, adds }: Question,
	stockUnit: string | null
): [string | null, string | null] {
	const [bought, other] = adds > 0 ? [unit, stockUnit] : [stockUnit, unit];
	return [bought === null ? null : typedUnitLabel(bought, 1), other];
}

/** An amount on hand as shown, with its unit to match the number shown: "2 cans", "1 can". */
export function showStock({ quantity, unit }: Stock): string {
	const shown = formatQuantity(quantity);
	return unit === null ? shown : `${shown} ${typedUnitLabel(unit, Number(shown))}`;
}

/** What's on hand of an item, as beside its name on Items. */
export function showOnHand({ alwaysHave, stock }: OnHand): string {
	if (alwaysHave) return 'Always have';
	return stock === null ? 'Not counted' : `${showStock(stock)} on hand`;
}

/** What a question says is waiting: "5 lb to add", or "5 lb to add, 1 lb to take off". */
export function showWaiting({ unit, adds, takes }: Question): string {
	const parts: string[] = [];
	if (adds > 0) parts.push(`${showStock({ quantity: adds, unit })} to add`);
	if (takes > 0) parts.push(`${showStock({ quantity: takes, unit })} to take off`);
	return parts.join(', ');
}

/** An item's conversion as shown: "1 cup = 4.25 oz", or "1 Egg = 2 oz" for a count of the item. */
export function showConversion(conversion: Conversion, itemName: string): string {
	const side = (quantity: number, unit: string | null) =>
		`${quantity} ${unit === null ? ingredientName(itemName, quantity) : typedUnitLabel(unit, quantity)}`;
	const { quantity, unit, equalsQuantity, equalsUnit } = conversion;
	return `${side(quantity, unit)} = ${side(equalsQuantity, equalsUnit)}`;
}
