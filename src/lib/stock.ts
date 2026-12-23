import { ingredientName } from './recipe-view.ts';
import { typedUnitLabel } from './scaling.ts';
import { foldCase, formatQuantity, joinAnd } from './text.ts';
import { conversionFactor, inBestUnit, roundQuantity } from './units.ts';

// What's on hand of an item, how amounts in different units add to it and take from it (design
// 6.20), and what planned dinners and the minimum to keep on hand leave it short of (6.8).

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
	return asked === undefined ? null : questionAbout(asked.unit, waiting, conversions);
}

/** The question about a unit, with the changes that convert to it added up. */
function questionAbout(
	askedUnit: string | null,
	changes: readonly StockChange[],
	conversions: readonly Conversion[]
): Question {
	const question: Question = { unit: askedUnit, adds: 0, takes: 0 };
	for (const { quantity, unit } of changes) {
		const amount = quantity * (stockFactor(unit, askedUnit, conversions) ?? 0);
		if (amount > 0) question.adds = roundQuantity(question.adds + amount);
		else question.takes = roundQuantity(question.takes - amount);
	}
	return question;
}

/**
 * Amounts of an item added up, one for each set of units that convert for any item (6.5), a unit and
 * its plural among them. Each is in the unit whose range holds it (6.6), or its own.
 */
export function addUp(amounts: readonly Stock[]): Stock[] {
	const totals: Stock[] = [];
	for (const { quantity, unit } of amounts) {
		const total = totals.find((other) => builtInFactor(unit, other.unit) !== undefined);
		if (total === undefined) totals.push({ quantity, unit });
		else total.quantity += quantity * (builtInFactor(unit, total.unit) ?? 0);
	}
	return totals.map(({ quantity, unit }) => inBestUnit(quantity, unit));
}

/**
 * What an item is short of (6.8): how much to buy, a whole number of a unit named to match it, or
 * what Meals asks to tell. That's how much is on hand of an item that isn't counted, which `unit`
 * suggests a unit for, or how the question's unit converts to `unit`.
 */
export type Shortfall =
	| { kind: 'buy'; quantity: number; unit: string | null }
	| { kind: 'count'; unit: string | null }
	| { kind: 'convert'; question: Question; unit: string | null };

/**
 * What an item is short of its minimum once `changes` are made to what's on hand: what planned
 * dinners use, below 0, and what's coming, on the list or waiting to be added. Null when there's
 * enough. What's coming in a unit that doesn't convert is asked about only when there isn't enough
 * without it. `lastUnit` is the one the item was last on the list in, and no `minimum` is 0.
 */
export function shortfall(
	{ alwaysHave, stock }: OnHand,
	changes: readonly StockChange[],
	conversions: readonly Conversion[],
	lastUnit: string | null = null,
	minimum: Stock | null = null
): Shortfall | null {
	if (alwaysHave) return null;
	const kept = minimum === null ? [] : [{ quantity: -minimum.quantity, unit: minimum.unit }];
	const all = [...kept, ...changes];
	const unit = shortfallUnit(stock, all, conversions, lastUnit, minimum);
	let left = stock?.quantity ?? 0;
	const unconverted: StockChange[] = [];
	for (const change of all) {
		const factor = stockFactor(change.unit, unit, conversions);
		if (factor === undefined) unconverted.push(change);
		else left += change.quantity * factor;
	}
	const isEnough = left >= -NONE_LEFT && unconverted.every(({ quantity }) => quantity > 0);
	if (isEnough) return null;
	if (stock === null) return { kind: 'count', unit };
	const [asked] = unconverted;
	if (asked !== undefined) {
		return { kind: 'convert', question: questionAbout(asked.unit, all, conversions), unit };
	}
	const quantity = Math.ceil(-left - NONE_LEFT);
	return { kind: 'buy', quantity, unit: unit === null ? null : typedUnitLabel(unit, quantity) };
}

/**
 * The unit a shortfall is in: the one the item is counted in. None on hand is the same in any unit,
 * so then it's the first that all the dinners use and the minimum convert to of that one and the one
 * the item was last on the list in, or else the minimum's, or the recipes' own without one.
 */
function shortfallUnit(
	stock: Stock | null,
	changes: readonly StockChange[],
	conversions: readonly Conversion[],
	lastUnit: string | null,
	minimum: Stock | null
): string | null {
	if (stock !== null && stock.quantity > 0) return stock.unit;
	const uses = changes
		.filter(({ quantity }) => quantity < 0)
		.map(({ quantity, unit }) => ({ quantity: -quantity, unit }));
	const units = stock === null ? [lastUnit] : [stock.unit, lastUnit];
	const unit = units.find((candidate) =>
		uses.every((use) => stockFactor(use.unit, candidate, conversions) !== undefined)
	);
	if (unit !== undefined) return unit;
	return minimum === null ? (addUp(uses)[0]?.unit ?? null) : minimum.unit;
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

/**
 * What an item's need goes by, as after its name on Groceries (6.8): "1 bag on hand, dinners use 2
 * cups, minimum 1 bag", with what's on the list and what waits for a conversion after what's on hand.
 */
export function showNeed({
	onList,
	question,
	uses,
	minimum,
	...onHand
}: OnHand & {
	onList: Stock[];
	question: Question | null;
	uses: Stock[];
	minimum: Stock | null;
}): string {
	const amounts = (stocks: Stock[]) => joinAnd(stocks.map(showStock));
	const parts = [showOnHand(onHand)];
	if (onList.length > 0) parts.push(`${amounts(onList)} on the list`);
	if (question !== null) parts.push(showWaiting(question));
	if (uses.length > 0) parts.push(`dinners use ${amounts(uses)}`);
	if (minimum !== null) parts.push(`minimum ${showStock(minimum)}`);
	return parts.join(', ');
}

/** An item's conversion as shown: "1 cup = 4.25 oz", or "1 Egg = 2 oz" for a count of the item. */
export function showConversion(conversion: Conversion, itemName: string): string {
	const side = (quantity: number, unit: string | null) =>
		`${quantity} ${unit === null ? ingredientName(itemName, quantity) : typedUnitLabel(unit, quantity)}`;
	const { quantity, unit, equalsQuantity, equalsUnit } = conversion;
	return `${side(quantity, unit)} = ${side(equalsQuantity, equalsUnit)}`;
}
