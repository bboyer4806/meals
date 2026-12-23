import {
	and,
	asc,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	lte,
	notExists,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import { dateIn } from '../../dates.ts';
import { addDays } from '../../menu.ts';
import { scaleFactor } from '../../scaling.ts';
import { stockFactor, type Stock } from '../../stock.ts';
import { roundQuantity } from '../../units.ts';
import { db, transaction } from '../db/index.ts';
import {
	dinnerDishes,
	dinners,
	dishes,
	dishIngredients,
	households,
	items,
	partyItems,
	partyListDinners,
	takenAmounts,
	waitingAmounts
} from '../db/schema.ts';
import { getHousehold } from './households.ts';
import { getOnHand, listConversions } from './items.ts';
import { changeStock } from './stock.ts';

// What dinners take off what's on hand: their dishes' ingredients, once their date has passed
// (design 6.20, MEA-332).

/**
 * Takes what the household's dinners used off what's on hand, once their dates have passed. Every
 * request does this before it reads or changes the household's data (requireHousehold in
 * guards.ts), so nobody reads, counts or changes an amount that a past dinner has yet to come off.
 * The first time takes nothing, and only starts it, with today's dinners.
 */
export function takeOffPastDinners(householdId: number, now: number): void {
	// Almost no request has any to do, and those don't wait for someone else's save.
	if (!findDue(householdId, now)) return;
	transaction(() => {
		// Asked again under the lock, as the other version may have done it during a deploy (4.4).
		const due = findDue(householdId, now);
		if (!due) return;
		const { through, yesterday } = due;
		if (through === null) {
			const today = addDays(yesterday, 1);
			setDates(householdId, { dinnersUsedFrom: today, dinnersUsedThrough: yesterday });
			return;
		}
		const passed: string[] = [];
		for (let date = addDays(through, 1); date <= yesterday; date = addDays(date, 1)) {
			passed.push(date);
		}
		const finish = () => setDates(householdId, { dinnersUsedThrough: yesterday });
		changeDinners(householdId, passed, finish);
	});
}

/**
 * Yesterday in the household's time zone, and the last date whose dinners have come off, or null
 * when it hasn't started. Undefined once they've come off through yesterday.
 */
function findDue(householdId: number, now: number) {
	const { timeZone, dinnersUsedThrough: through } = getHousehold(householdId);
	const yesterday = addDays(dateIn(now, timeZone), -1);
	return through === null || through < yesterday ? { through, yesterday } : undefined;
}

/**
 * Starts each household that hasn't started, so its dinners come off from today on even if nobody
 * in it opens Meals for days. The app does this when it starts.
 */
export function startTakingOffDinnersForAllHouseholds(now: number): void {
	const waiting = db()
		.select({ id: households.id })
		.from(households)
		.where(isNull(households.dinnersUsedThrough))
		.orderBy(asc(households.id))
		.all();
	for (const { id } of waiting) takeOffPastDinners(id, now);
}

function setDates(
	householdId: number,
	dates: { dinnersUsedFrom?: string; dinnersUsedThrough: string }
): void {
	db().update(households).set(dates).where(eq(households.id, householdId)).run();
}

/**
 * Makes a change to the dinners on these dates, then changes what's on hand to match, for those
 * whose date has passed: what one uses more of comes off, and what it uses less of goes back. What
 * it uses as much of as before stays as it is, whatever has happened since, such as a change to its
 * recipe.
 */
export function changeDinners<T>(householdId: number, dates: string[], change: () => T): T {
	return transaction(() => {
		const before = pastUses(householdId, dates);
		const result = change();
		const after = pastUses(householdId, dates);
		// First, as another dinner may use what goes back, such as when two swap dates.
		for (const [key, was] of before) {
			const is = after.get(key);
			// There's none once the dinner is cleared, or moved to a date that hasn't passed.
			if (is === undefined || roundQuantity(is.uses - was.uses) < 0) {
				putBack(householdId, was, is?.uses ?? 0);
			}
		}
		for (const [key, { dinnerId, itemId, unit, uses }] of after) {
			const more = roundQuantity(uses - (before.get(key)?.uses ?? 0));
			if (more > 0) changeStock(householdId, itemId, { quantity: -more, unit }, { dinnerId });
		}
		return result;
	});
}

/** What a dinner uses for one of its recipes' ingredients. */
export type DinnerUse = Stock & { dinnerId: number; itemId: number };

/**
 * What the dinners that `where` picks use, as their recipes say now, at their servings (6.6), from
 * the earliest dinner on. An ingredient without an amount uses none, as nothing says how much, and
 * neither does one on a party list made from its dinner, since the list buys that (6.15, MEA-333).
 */
export function dinnerUses(where: SQL | undefined): DinnerUse[] {
	const onItsPartyList = db()
		.select({ id: partyItems.id })
		.from(partyListDinners)
		.innerJoin(partyItems, eq(partyItems.partyListId, partyListDinners.partyListId))
		.where(
			and(
				eq(partyListDinners.dinnerId, dinners.id),
				eq(partyItems.itemId, dishIngredients.itemId)
			)
		);
	return db()
		.select({
			dinnerId: dinners.id,
			servings: dinners.servings,
			dishServings: dishes.servings,
			itemId: dishIngredients.itemId,
			amount: sql<number>`${dishIngredients.amount}`,
			unit: dishIngredients.unit
		})
		.from(dinners)
		.innerJoin(dinnerDishes, eq(dinnerDishes.dinnerId, dinners.id))
		.innerJoin(dishes, eq(dishes.id, dinnerDishes.dishId))
		.innerJoin(dishIngredients, eq(dishIngredients.dishId, dishes.id))
		.innerJoin(items, eq(items.id, dishIngredients.itemId))
		.where(and(where, isNotNull(dishIngredients.amount), notExists(onItsPartyList)))
		.orderBy(asc(dinners.date), asc(dinners.id))
		.all()
		.map(({ dinnerId, itemId, servings, dishServings, amount, unit }) => ({
			dinnerId,
			itemId,
			quantity: amount * scaleFactor(servings, dishServings),
			unit
		}));
}

/** What a dinner whose date has passed uses of an item, in one of its recipes' units. */
type Use = {
	dinnerId: number;
	itemId: number;
	unit: string | null;
	/** What its recipes say now, at its servings. */
	uses: number;
	/** What came off, which is less when there wasn't that much left. */
	taken: number;
	/** What will come off once someone says how its unit converts (MEA-331). */
	waiting: number;
};

/**
 * What the dinners on these dates use, for those whose date has passed, by dinner, item and unit.
 * It leaves out dinners from before the household's began to come off, and for each item, those its
 * count covers.
 */
function pastUses(householdId: number, dates: string[]): Map<string, Use> {
	const all = new Map<string, Use>();
	const { dinnersUsedFrom: from, dinnersUsedThrough: through } = getHousehold(householdId);
	if (from === null || through === null) return all;
	const past = and(
		eq(dinners.householdId, householdId),
		inArray(dinners.date, dates),
		gte(dinners.date, from),
		lte(dinners.date, through),
		or(isNull(items.countedThrough), gt(dinners.date, items.countedThrough))
	);
	const add = (
		{ dinnerId, itemId, unit }: Pick<Use, 'dinnerId' | 'itemId' | 'unit'>,
		kind: 'uses' | 'taken' | 'waiting',
		quantity: number
	) => {
		const key = JSON.stringify([dinnerId, itemId, unit]);
		const use = all.get(key) ?? { dinnerId, itemId, unit, uses: 0, taken: 0, waiting: 0 };
		use[kind] += quantity;
		all.set(key, use);
	};

	// When there isn't enough for all of them, the earliest takes what there is.
	for (const use of dinnerUses(past)) add(use, 'uses', use.quantity);

	const kept = (table: typeof takenAmounts | typeof waitingAmounts) =>
		db()
			.select({
				dinnerId: dinners.id,
				itemId: table.itemId,
				unit: table.unit,
				quantity: table.quantity
			})
			.from(dinners)
			.innerJoin(table, eq(table.dinnerId, dinners.id))
			.innerJoin(items, eq(items.id, table.itemId))
			.where(past)
			.all();
	for (const row of kept(takenAmounts)) add(row, 'taken', row.quantity);
	// Those waiting to come off are below 0.
	for (const row of kept(waitingAmounts)) add(row, 'waiting', -row.quantity);
	return all;
}

/**
 * Puts back what a dinner took of an item beyond what it `uses` now. What it has waiting to come
 * off goes before what did.
 */
function putBack(
	householdId: number,
	{ dinnerId, itemId, unit, taken, waiting }: Use,
	uses: number
): void {
	for (const table of [takenAmounts, waitingAmounts]) {
		db()
			.delete(table)
			.where(
				and(
					eq(table.householdId, householdId),
					eq(table.dinnerId, dinnerId),
					eq(table.itemId, itemId),
					sql`${table.unit} is ${unit}`
				)
			)
			.run();
	}
	const keeps = Math.min(taken, uses);
	if (keeps > 0) {
		const values = { householdId, dinnerId, itemId, quantity: keeps, unit };
		db().insert(takenAmounts).values(values).run();
	}
	addBack(householdId, itemId, { quantity: taken - keeps, unit });
	const waits = Math.min(waiting, roundQuantity(uses - keeps));
	if (waits > 0) changeStock(householdId, itemId, { quantity: -waits, unit }, { dinnerId });
}

/**
 * Adds an amount a dinner took back to what's on hand, in the unit the item is counted in when it
 * converts, so an item with none left keeps its unit. One that isn't counted anymore stays that
 * way.
 */
function addBack(householdId: number, itemId: number, { quantity, unit }: Stock): void {
	const { stock } = getOnHand(householdId, itemId);
	if (stock === null) return;
	const factor = stockFactor(unit, stock.unit, listConversions(householdId, itemId));
	const back =
		factor === undefined
			? { quantity: roundQuantity(quantity), unit }
			: { quantity: roundQuantity(quantity * factor), unit: stock.unit };
	if (back.quantity > 0) changeStock(householdId, itemId, back);
}
