import { error } from '@sveltejs/kit';
import { and, eq, gte, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { dateIn } from '../../dates.ts';
import { addDays } from '../../menu.ts';
import {
	addUp,
	questionFor,
	shortfall,
	showOnHand,
	type Conversion,
	type OnHand,
	type Question,
	type Shortfall,
	type Stock
} from '../../stock.ts';
import { db, transaction } from '../db/index.ts';
import { dinners, items } from '../db/schema.ts';
import { dinnerUses } from './dinner-stock.ts';
import {
	getItem,
	getOnHand,
	lastUnit,
	listConversions,
	listWaiting,
	setAlwaysHave,
	setItemStock,
	toStock
} from './items.ts';
import { listOwnAmounts, putOnList } from './needs.ts';
import { addConversion, requireConversion } from './stock.ts';

// What planned dinners and items' minimums need beyond what's on hand and on the list, which
// Groceries shows in a group of its own, What you'll need (design 6.8, MEA-333, MEA-334).

/** How many days of dinners it covers, from today's on (Q5). */
const DAYS = 7;

/** The least to keep on hand of an item, none while it's archived, as one they don't buy anymore. */
const minimumQuantity = sql<number | null>`case when ${items.archivedAt} is null then ${items.minimumQuantity} end`;

/** An item they'll need more of, or that Meals has to ask about to tell. */
export type PlannedNeed = OnHand & {
	itemId: number;
	itemName: string;
	itemPhotoKey: string | null;
	/** The least to keep on hand, or null for no minimum. */
	minimum: Stock | null;
	/** What planned dinners use of it, nothing when none does. */
	uses: Stock[];
	/** What's on the list, but for its parts for party lists. */
	onList: Stock[];
	/** What Items asks about it, while an amount waits for a conversion (6.20). */
	question: Question | null;
	shortfall: Shortfall;
};

/** What planned dinners and items' minimums need, by item name. */
export function listPlannedNeeds(householdId: number, timeZone: string, now: number): PlannedNeed[] {
	const today = dateIn(now, timeZone);
	const planned = and(
		eq(dinners.householdId, householdId),
		gte(dinners.date, today),
		lte(dinners.date, addDays(today, DAYS - 1))
	);
	const uses = Map.groupBy(dinnerUses(planned), (use) => use.itemId);
	const onList = Map.groupBy(listOwnAmounts(householdId), (amount) => amount.itemId);
	const waiting = Map.groupBy(listWaiting(householdId), (amount) => amount.itemId);
	const conversions = Map.groupBy(listConversions(householdId), (conversion) => conversion.itemId);
	return db()
		.select({
			id: items.id,
			name: items.name,
			photoKey: items.photoKey,
			alwaysHave: items.alwaysHave,
			stockQuantity: items.stockQuantity,
			stockUnit: items.stockUnit,
			minimumQuantity,
			minimumUnit: items.minimumUnit,
			lastUnit
		})
		.from(items)
		.where(
			and(
				eq(items.householdId, householdId),
				or(inArray(items.id, [...uses.keys()]), isNotNull(minimumQuantity))
			)
		)
		.all()
		.flatMap((item) => {
			const onHand = {
				alwaysHave: item.alwaysHave,
				stock: toStock(item.stockQuantity, item.stockUnit)
			};
			const minimum = toStock(item.minimumQuantity, item.minimumUnit);
			const used = uses.get(item.id) ?? [];
			const listed = onList.get(item.id) ?? [];
			const waits = waiting.get(item.id) ?? [];
			const own = conversions.get(item.id) ?? [];
			const changes = [
				...used.map(({ quantity, unit }) => ({ quantity: -quantity, unit })),
				...listed,
				...waits
			];
			const short = shortfall(onHand, changes, own, item.lastUnit, minimum);
			if (short === null) return [];
			return [
				{
					...onHand,
					itemId: item.id,
					itemName: item.name,
					itemPhotoKey: item.photoKey,
					minimum,
					uses: addUp(used),
					onList: addUp(listed),
					question: questionFor(onHand, waits, own),
					shortfall: short
				}
			];
		})
		.sort((a, b) => a.itemName.localeCompare(b.itemName));
}

/**
 * Puts what they'll need of these items on the list, each at its usual store, as Add all to
 * Groceries does on a party list (6.15). One there's enough of by now is left out, as the page that
 * sent it may be out of date (6.11). Returns how many had something added.
 */
export function addPlannedNeeds(
	householdId: number,
	timeZone: string,
	itemIds: number[],
	now: number
): number {
	return transaction(() => {
		let added = 0;
		for (const { itemId, shortfall } of listPlannedNeeds(householdId, timeZone, now)) {
			if (shortfall.kind !== 'buy' || !itemIds.includes(itemId)) continue;
			putOnList(householdId, itemId, shortfall, now);
			added += 1;
		}
		return added;
	});
}

/**
 * Answers how much is on hand of an item that isn't counted: an amount, 0 for none, or that they
 * always have it. Refused once it has an answer, so one from a page that's out of date doesn't
 * change what someone else said or received since.
 */
export function answerOnHand(householdId: number, itemId: number, answer: Stock | 'always'): void {
	transaction(() => {
		const { name } = getItem(householdId, itemId);
		const onHand = getOnHand(householdId, itemId);
		if (onHand.alwaysHave || onHand.stock !== null) {
			error(400, `${name} is set already: ${showOnHand(onHand)}`);
		}
		if (answer === 'always') setAlwaysHave(householdId, itemId, true);
		else setItemStock(householdId, itemId, answer);
	});
}

/**
 * Adds the conversion an item's question asks for. Refused when it still doesn't convert what the
 * question is about, as on Items (answerQuestion).
 */
export function answerConversion(
	householdId: number,
	timeZone: string,
	itemId: number,
	conversion: Conversion,
	now: number
): void {
	transaction(() => {
		const needs = listPlannedNeeds(householdId, timeZone, now);
		const asked = needs.find((need) => need.itemId === itemId)?.shortfall;
		addConversion(householdId, itemId, conversion);
		if (asked?.kind !== 'convert') return;
		requireConversion(householdId, itemId, asked.question.unit, asked.unit);
	});
}
