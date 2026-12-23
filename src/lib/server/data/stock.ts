import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { typedUnitLabel } from '../../scaling.ts';
import {
	questionFor,
	stockAfter,
	stockFactor,
	takenOff,
	type Conversion,
	type Stock,
	type StockChange
} from '../../stock.ts';
import { db, transaction } from '../db/index.ts';
import {
	groceryNeeds,
	itemConversions,
	items,
	takenAmounts,
	waitingAmounts
} from '../db/schema.ts';
import { coverPastDinners, getItem, getOnHand, listConversions, listWaiting } from './items.ts';

// The changes that come to what's on hand of an item, such as groceries received, and the
// conversions they need (design 6.20). What someone counts by hand is in items.ts.

/**
 * Adds an amount to what's on hand of an item, or takes it off. While its unit doesn't convert to
 * the one the item is counted in, it waits, and Items asks how it does. `source` is the received
 * line it adds or the dinner that used it, which keeps what it added or took, for undoing it
 * (MEA-330, MEA-332).
 */
export function changeStock(
	householdId: number,
	itemId: number,
	change: StockChange,
	source: { needId?: number; dinnerId?: number } = {}
): void {
	transaction(() => {
		getItem(householdId, itemId);
		db().insert(waitingAmounts).values({ householdId, itemId, ...change, ...source }).run();
		applyWaiting(householdId, itemId);
	});
}

/** Makes every change waiting on an item that can be made by now. */
function applyWaiting(householdId: number, itemId: number): void {
	let applied = true;
	// Each one changes what's on hand, and one that leaves none lets any other be made.
	while (applied) applied = applyOldest(householdId, itemId);
}

/** Makes the oldest change waiting on an item that can be made. False when there isn't one. */
function applyOldest(householdId: number, itemId: number): boolean {
	const onHand = getOnHand(householdId, itemId);
	const conversions = listConversions(householdId, itemId);
	for (const { id, needId, dinnerId, quantity, unit } of listWaiting(householdId, itemId)) {
		const stock = stockAfter(onHand, { quantity, unit }, conversions);
		if (stock === undefined) continue;
		saveStock(householdId, itemId, stock);
		// Its count starts with what was added, which the dinners before that didn't use.
		if (onHand.stock === null && stock !== null) coverPastDinners(householdId, itemId);
		db()
			.delete(waitingAmounts)
			.where(and(eq(waitingAmounts.id, id), eq(waitingAmounts.householdId, householdId)))
			.run();
		if (needId !== null && !onHand.alwaysHave) {
			db()
				.update(groceryNeeds)
				.set({ stockAdded: quantity, countedBeforeReceived: onHand.stock !== null })
				.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
				.run();
		}
		if (dinnerId !== null) {
			const taken = takenOff(onHand, { quantity, unit }, conversions);
			if (taken > 0) {
				const values = { householdId, dinnerId, itemId, quantity: taken, unit };
				db().insert(takenAmounts).values(values).run();
			}
		}
		return true;
	}
	return false;
}

function saveStock(householdId: number, itemId: number, stock: Stock | null): void {
	db()
		.update(items)
		.set({ stockQuantity: stock?.quantity ?? null, stockUnit: stock?.unit ?? null })
		.where(and(eq(items.id, itemId), eq(items.householdId, householdId)))
		.run();
}

/**
 * Takes back off what receiving a line added (MEA-330). An item that wasn't counted before the line
 * was received is Not counted again when nothing's left of it.
 */
export function takeBackStock(
	householdId: number,
	itemId: number,
	added: Stock,
	countedBefore: boolean
): void {
	const change = { quantity: -added.quantity, unit: added.unit };
	const conversions = listConversions(householdId, itemId);
	const left = stockAfter(getOnHand(householdId, itemId), change, conversions);
	if (left?.quantity === 0 && !countedBefore) {
		saveStock(householdId, itemId, null);
		applyWaiting(householdId, itemId);
	} else {
		changeStock(householdId, itemId, change);
	}
}

/**
 * Clears what a line keeps of being received: what it added, or has waiting to be added. A line
 * that isn't received has neither, but for one the last release undid during a deploy.
 */
export function forgetAdded(householdId: number, needId: number): void {
	db()
		.delete(waitingAmounts)
		.where(and(eq(waitingAmounts.needId, needId), eq(waitingAmounts.householdId, householdId)))
		.run();
	db()
		.update(groceryNeeds)
		.set({ stockAdded: null, countedBeforeReceived: null })
		.where(and(eq(groceryNeeds.id, needId), eq(groceryNeeds.householdId, householdId)))
		.run();
}

/**
 * Adds a conversion to an item, and makes the changes that were waiting for it. Refused for units
 * that already convert, for any item (6.5) or with the item's other conversions, so an amount never
 * converts two ways.
 */
export function addConversion(householdId: number, itemId: number, conversion: Conversion): void {
	transaction(() => {
		getItem(householdId, itemId);
		const { unit, equalsUnit } = conversion;
		if (stockFactor(unit, equalsUnit, listConversions(householdId, itemId)) !== undefined) {
			error(400, 'Meals already converts between those units');
		}
		db().insert(itemConversions).values({ householdId, itemId, ...conversion }).run();
		applyWaiting(householdId, itemId);
	});
}

/**
 * Adds the conversion an item's question asks for (questionFor). One that still leaves its unit
 * without a way to convert is refused, such as one in grams about an amount in pounds.
 */
export function answerQuestion(householdId: number, itemId: number, conversion: Conversion): void {
	transaction(() => {
		const onHand = getOnHand(householdId, itemId);
		const question = questionFor(
			onHand,
			listWaiting(householdId, itemId),
			listConversions(householdId, itemId)
		);
		addConversion(householdId, itemId, conversion);
		if (question === null || onHand.stock === null) return;
		requireConversion(householdId, itemId, question.unit, onHand.stock.unit);
	});
}

/** Refuses the answer that was just added when an item's amounts still don't convert as asked. */
export function requireConversion(
	householdId: number,
	itemId: number,
	from: string | null,
	to: string | null
): void {
	if (stockFactor(from, to, listConversions(householdId, itemId)) === undefined) {
		error(400, `That doesn't say how to convert ${unitsOf(from)} to ${unitsOf(to)}`);
	}
}

/** A unit as named in a message, for more than one of it. */
function unitsOf(unit: string | null): string {
	return unit === null ? 'a count' : typedUnitLabel(unit, 2);
}

/** Removes a conversion, if someone else hasn't. What's on hand stays as it is. */
export function removeConversion(householdId: number, conversionId: number): void {
	db()
		.delete(itemConversions)
		.where(
			and(eq(itemConversions.id, conversionId), eq(itemConversions.householdId, householdId))
		)
		.run();
}

/** How many of the household's active items Meals asks about on Items. */
export function countQuestions(householdId: number): number {
	const active = listWaiting(householdId).filter((amount) => amount.itemArchivedAt === null);
	const waiting = Map.groupBy(active, (amount) => amount.itemId);
	return [...waiting].filter(([itemId, amounts]) => {
		const onHand = getOnHand(householdId, itemId);
		return questionFor(onHand, amounts, listConversions(householdId, itemId)) !== null;
	}).length;
}
