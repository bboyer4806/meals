import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Stock } from '../../stock.ts';
import { db } from '../db/index.ts';
import { groceryNeeds, items, stores } from '../db/schema.ts';
import {
	expectHttpError,
	freshDb,
	ingredient,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '../testing.ts';
import { getDish } from './dishes.ts';
import {
	createItem,
	getOnHand,
	listCatalog,
	setAlwaysHave,
	setDefaultStore,
	setItemArchived,
	setItemStock,
	updateItem
} from './items.ts';
import {
	addAgain,
	addNeed,
	deleteLine,
	getLine,
	listActiveLines,
	listHistory,
	markAllOrdered,
	markAllReceived,
	markDidntCome,
	markGotFewer,
	markOrdered,
	markReceived,
	moveLine,
	undoReceived,
	updateLine,
	withItemName,
	withLineChanges,
	type AddInput,
	type LineChanges
} from './needs.ts';
import { addPartyItem, createPartyList, getPartyList } from './party-lists.ts';
import { answerQuestion } from './stock.ts';
import { createStore, listStores, withNewStore } from './stores.ts';

const TZ = 'America/Chicago';
// Sat 2026-10-03 12:00 in Chicago.
const NOON = Date.UTC(2026, 9, 3, 17, 0);
const HOUR = 60 * 60 * 1000;

function add(householdId: number, input: Partial<AddInput> & { itemName: string }) {
	return addNeed(
		householdId,
		{ quantity: 1, unit: null, store: 'usual', resolution: 'none', ...input },
		NOON
	);
}

function lines(householdId: number, now = NOON) {
	return listActiveLines(householdId, TZ, now);
}

function onlyLine(householdId: number) {
	const all = lines(householdId);
	expect(all).toHaveLength(1);
	return all[0]!;
}

function lineFor(householdId: number, itemName: string) {
	const line = lines(householdId).find((l) => l.itemName === itemName);
	expect(line, itemName).toBeDefined();
	return line!;
}

function defaultStoreOf(itemId: number) {
	return db().select().from(items).where(eq(items.id, itemId)).get()?.defaultStoreId;
}

/** The message a refusal shows the person. */
function refusal(run: () => unknown): string {
	try {
		run();
	} catch (e) {
		if (isHttpError(e, 400)) return e.body.message;
		throw e;
	}
	return expect.fail('expected a refusal, but nothing was thrown');
}

let householdId: number;
let walmart: number;
let aldi: number;

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold(TZ));
	walmart = makeStore(householdId, 'Walmart');
	aldi = makeStore(householdId, 'Aldi');
});

describe('adding', () => {
	it('creates the item and a To Order line without a store', () => {
		expect(add(householdId, { itemName: '  Paper   towels ', quantity: 2, unit: 'rolls' })).toEqual({
			kind: 'added'
		});
		const line = onlyLine(householdId);
		expect(line).toMatchObject({
			itemName: 'Paper towels',
			quantity: 2,
			unit: 'rolls',
			storeId: null,
			status: 'to_order'
		});
	});

	it('rolls back a new store when the line can no longer be checked off', () => {
		add(householdId, { itemName: 'Milk' });
		const line = onlyLine(householdId);
		markReceived(householdId, line.id, aldi, NOON);
		expect(() => withNewStore(householdId, 'Corner shop', (storeId) =>
			markReceived(householdId, line.id, storeId, NOON)
		)).toThrow();
		expect(listStores(householdId).map((store) => store.name)).toEqual(['Aldi', 'Walmart']);
		expect(onlyLine(householdId).storeId).toBe(aldi);
	});

	it('matches existing items ignoring case', () => {
		add(householdId, { itemName: 'Milk' });
		markReceived(householdId, onlyLine(householdId).id, walmart, NOON);
		add(householdId, { itemName: 'MILK' });
		expect(lines(householdId).filter((l) => l.status === 'to_order')[0]?.itemName).toBe('Milk');
		expect(db().select().from(items).all()).toHaveLength(1);
	});

	it('fills in the default store, uses a picked one, and leaves it out when asked', () => {
		add(householdId, { itemName: 'Milk' });
		add(householdId, { itemName: 'Eggs' });
		for (const line of lines(householdId)) markReceived(householdId, line.id, aldi, NOON);

		add(householdId, { itemName: 'Milk' });
		add(householdId, { itemName: 'Eggs', store: 'none' });
		add(householdId, { itemName: 'Bread', store: walmart });
		const open = lines(householdId).filter((l) => l.status === 'to_order');
		expect(open.find((l) => l.itemName === 'Milk')?.storeId).toBe(aldi);
		expect(open.find((l) => l.itemName === 'Eggs')?.storeId).toBeNull();
		expect(open.find((l) => l.itemName === 'Bread')?.storeId).toBe(walmart);
	});

	it('matches names ignoring case beyond A to Z', () => {
		add(householdId, { itemName: 'Éclairs', unit: 'box' });
		expect(add(householdId, { itemName: 'éclairs', unit: 'box' })).toMatchObject({
			kind: 'duplicate',
			itemName: 'Éclairs',
			suggestedQuantity: 2
		});
		expect(createStore(householdId, 'SEÑOR MARKET')).toMatchObject({ kind: 'saved', id: expect.any(Number) });
		expect(createStore(householdId, 'señor market')).toEqual({ kind: 'taken', archived: false });
		markReceived(householdId, onlyLine(householdId).id, walmart, NOON);
		expect(listHistory(householdId, 'éCLAIR', 10)).toHaveLength(1);
		expect(listHistory(householdId, 'eclair', 10)).toHaveLength(1);
	});

	it('matches accented names whichever way they were typed', () => {
		// Escapes, so an editor can't quietly turn the accents into single characters.
		add(householdId, { itemName: 'Cafe\u0301 beans' });
		expect(add(householdId, { itemName: 'CAF\u00c9 BEANS' })).toMatchObject({ kind: 'duplicate' });
		add(householdId, { itemName: 'J\u030cicama' });
		expect(add(householdId, { itemName: '\u01f0icama' })).toMatchObject({ kind: 'duplicate' });
	});

	it('skips an archived default store', () => {
		add(householdId, { itemName: 'Milk' });
		markReceived(householdId, onlyLine(householdId).id, aldi, NOON);
		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, aldi)).run();
		add(householdId, { itemName: 'Milk' });
		expect(lines(householdId).find((l) => l.status === 'to_order')?.storeId).toBeNull();
	});

	it('warns about a To Order duplicate and suggests the sum when units match', () => {
		add(householdId, { itemName: 'Milk', quantity: 2, unit: 'gal', store: walmart });
		expect(add(householdId, { itemName: 'milk', quantity: 1, unit: 'GAL' })).toEqual({
			kind: 'duplicate',
			status: 'to_order',
			itemName: 'Milk',
			amounts: [{ quantity: 2, unit: 'gal' }],
			storeName: 'Walmart',
			suggestedQuantity: 3,
			suggestedUnit: 'gal'
		});
		expect(add(householdId, { itemName: 'Milk', quantity: 1, unit: 'jug' })).toMatchObject({
			suggestedQuantity: 1,
			suggestedUnit: 'jug'
		});
		expect(add(householdId, { itemName: 'Milk', quantity: 3, unit: 'gal', resolution: 'update' })).toEqual({
			kind: 'updated'
		});
		expect(onlyLine(householdId)).toMatchObject({ quantity: 3, unit: 'gal', storeId: walmart });
	});

	it("suggests the sum in the line's unit when the units are the same however spelled (MEA-93)", () => {
		add(householdId, { itemName: 'Butter', quantity: 2, unit: 'lb' });
		expect(add(householdId, { itemName: 'Butter', quantity: 1, unit: 'lbs' })).toMatchObject({
			amounts: [{ quantity: 2, unit: 'lb' }],
			suggestedQuantity: 3,
			suggestedUnit: 'lb'
		});
		add(householdId, { itemName: 'Beans', quantity: 1, unit: 'Can' });
		expect(add(householdId, { itemName: 'Beans', quantity: 2, unit: 'can' })).toMatchObject({
			suggestedQuantity: 3,
			suggestedUnit: 'Can'
		});
	});

	it('suggests a sum without floating point noise (MEA-92)', () => {
		add(householdId, { itemName: 'Turkey', quantity: 1.1, unit: 'lb' });
		expect(add(householdId, { itemName: 'Turkey', quantity: 2.2, unit: 'lb' })).toMatchObject({
			suggestedQuantity: 3.3
		});
	});

	it('offers a new line when the item is only Ordered', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		markOrdered(householdId, onlyLine(householdId).id, undefined, NOON);
		expect(add(householdId, { itemName: 'Milk' })).toMatchObject({
			kind: 'duplicate',
			status: 'ordered'
		});
		expect(add(householdId, { itemName: 'Milk', resolution: 'add' })).toEqual({ kind: 'added' });
		expect(lines(householdId).map((l) => l.status).sort()).toEqual(['ordered', 'to_order']);
	});

	it('asks about all the To Order lines, and Update leaves the oldest with the new amount (MEA-225)', () => {
		add(householdId, { itemName: 'Yogurt', quantity: 1, unit: 'cups', store: walmart });
		const first = onlyLine(householdId).id;
		markOrdered(householdId, first, undefined, NOON);
		add(householdId, { itemName: 'Yogurt', quantity: 2, unit: 'cup', resolution: 'add' });
		// The order didn't come, so the item has two To Order lines, both still needed.
		markDidntCome(householdId, first);

		expect(add(householdId, { itemName: 'Yogurt', quantity: 1, unit: 'cups' })).toEqual({
			kind: 'duplicate',
			status: 'to_order',
			itemName: 'Yogurt',
			amounts: [{ quantity: 3, unit: 'cups' }],
			storeName: 'Walmart',
			suggestedQuantity: 4,
			suggestedUnit: 'cups'
		});
		expect(add(householdId, { itemName: 'Yogurt', quantity: 5, unit: 'cups', resolution: 'update' })).toEqual({
			kind: 'updated'
		});
		expect(onlyLine(householdId)).toMatchObject({ id: first, quantity: 5, unit: 'cups', storeId: walmart });
	});

	it('adds up each unit apart, and names a store only when all the lines are at it (MEA-225)', () => {
		add(householdId, { itemName: 'Beans', quantity: 2, unit: 'cans', store: walmart });
		const first = onlyLine(householdId).id;
		markOrdered(householdId, first, undefined, NOON);
		add(householdId, { itemName: 'Beans', quantity: 1, unit: 'lb', store: aldi, resolution: 'add' });
		markDidntCome(householdId, first);

		// With more than one unit, there's no one sum to suggest, so it's what was typed.
		expect(add(householdId, { itemName: 'Beans', quantity: 1, unit: 'cans' })).toMatchObject({
			amounts: [
				{ quantity: 2, unit: 'cans' },
				{ quantity: 1, unit: 'lb' }
			],
			storeName: null,
			suggestedQuantity: 1,
			suggestedUnit: 'cans'
		});
		add(householdId, { itemName: 'Beans', quantity: 3, unit: 'cans', resolution: 'update' });
		expect(onlyLine(householdId)).toMatchObject({ id: first, quantity: 3, unit: 'cans', storeId: walmart });
	});

	it('asks before reusing an archived item, then restores it', () => {
		add(householdId, { itemName: 'Milk' });
		const itemId = onlyLine(householdId).itemId;
		setItemArchived(householdId, itemId, true, NOON);
		db().delete(groceryNeeds).run();
		expect(add(householdId, { itemName: 'milk' })).toEqual({ kind: 'archived', itemName: 'Milk' });
		expect(add(householdId, { itemName: 'milk', resolution: 'restore' })).toEqual({ kind: 'added' });
		expect(db().select().from(items).get()?.archivedAt).toBeNull();
	});

	it("rejects another household's store", () => {
		const other = makeHousehold(TZ);
		const theirStore = makeStore(other.householdId, 'Target');
		expectHttpError(() => add(householdId, { itemName: 'Milk', store: theirStore }), 404);
	});
});

// Add again on a line in Grocery History (6.4, MEA-295).
describe('adding again', () => {
	/** The household's To Order lines. */
	function toOrder() {
		return lines(householdId).filter((line) => line.status === 'to_order');
	}

	/** Puts the item on the list at `store` and receives it there, returning the received line. */
	function receive(itemName: string, store: number, fields: Partial<AddInput> = {}) {
		add(householdId, { itemName, store, ...fields });
		const line = onlyLine(householdId);
		markReceived(householdId, line.id, undefined, NOON);
		return line;
	}

	function again(id: number) {
		return addAgain(householdId, { id, resolution: 'none' }, NOON);
	}

	it("adds the item To Order with the line's amount at its store, without its note, changing nothing else", () => {
		const milk = receive('Milk', walmart, { quantity: 2, unit: 'gal' });
		db().update(groceryNeeds).set({ note: 'The organic one' }).where(eq(groceryNeeds.id, milk.id)).run();
		// Bought at Aldi since, so that's its usual store now.
		setDefaultStore(householdId, milk.itemId, aldi);
		const before = getLine(householdId, milk.id);

		expect(again(milk.id)).toEqual({ result: { kind: 'added' }, asked: { quantity: 2, unit: 'gal' } });
		expect(toOrder()).toMatchObject([
			{ itemId: milk.itemId, quantity: 2, unit: 'gal', storeId: walmart, note: null }
		]);
		expect(getLine(householdId, milk.id)).toEqual(before);
		expect(defaultStoreOf(milk.itemId)).toBe(aldi);
	});

	it("uses the item's usual store once the line's is archived, and No store when that's archived or there's none", () => {
		const milk = receive('Milk', walmart);
		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, walmart)).run();
		/** The store adding it again gives its line, taking the line off again for the next try. */
		function storeAgain() {
			again(milk.id);
			const [line] = toOrder();
			deleteLine(householdId, line!.id);
			return line!.storeId;
		}

		setDefaultStore(householdId, milk.itemId, aldi);
		expect(storeAgain()).toBe(aldi);
		setDefaultStore(householdId, milk.itemId, null);
		expect(storeAgain()).toBeNull();
		setDefaultStore(householdId, milk.itemId, aldi);
		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, aldi)).run();
		expect(storeAgain()).toBeNull();
	});

	it("asks the add bar's questions, and each answer sends the amount it was about", () => {
		const milk = receive('Milk', walmart, { quantity: 2, unit: 'gal' });
		add(householdId, { itemName: 'Milk', quantity: 1, unit: 'gal', store: aldi });
		const [open] = toOrder();

		// Already To Order: the question suggests the sum, and Update sends what it's changed to.
		expect(again(milk.id)).toEqual({
			result: {
				kind: 'duplicate',
				status: 'to_order',
				itemName: 'Milk',
				amounts: [{ quantity: 1, unit: 'gal' }],
				storeName: 'Aldi',
				suggestedQuantity: 3,
				suggestedUnit: 'gal'
			},
			asked: { quantity: 2, unit: 'gal' }
		});
		const update = { id: milk.id, resolution: 'update', quantity: 4, unit: 'gal' } as const;
		expect(addAgain(householdId, update, NOON).result).toEqual({ kind: 'updated' });
		expect(toOrder()).toMatchObject([{ id: open!.id, quantity: 4, unit: 'gal', storeId: aldi }]);

		// Already Ordered: adding more sends the amount the question named.
		markOrdered(householdId, open!.id, undefined, NOON);
		expect(again(milk.id).result).toMatchObject({ kind: 'duplicate', status: 'ordered' });
		const more = { id: milk.id, resolution: 'add', quantity: 2, unit: 'gal' } as const;
		expect(addAgain(householdId, more, NOON).result).toEqual({ kind: 'added' });
		expect(toOrder()).toMatchObject([{ quantity: 2, unit: 'gal', storeId: walmart }]);
	});

	it('asks before adding an archived item again, then restores it', () => {
		const milk = receive('Milk', walmart);
		setItemArchived(householdId, milk.itemId, true, NOON);

		expect(again(milk.id).result).toEqual({ kind: 'archived', itemName: 'Milk' });
		expect(toOrder()).toEqual([]);
		const restore = { id: milk.id, resolution: 'restore', quantity: 1, unit: null } as const;
		expect(addAgain(householdId, restore, NOON).result).toEqual({ kind: 'added' });
		expect(db().select().from(items).get()?.archivedAt).toBeNull();
		expect(toOrder()).toMatchObject([{ itemId: milk.itemId, storeId: walmart }]);
	});

	it("is not found for a line that isn't received, as when its check-off was undone", () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const milk = onlyLine(householdId);
		expectHttpError(() => again(milk.id), 404);
		markReceived(householdId, milk.id, undefined, NOON);
		undoReceived(householdId, milk.id, TZ, NOON);
		expectHttpError(() => again(milk.id), 404);
		expect(lines(householdId)).toMatchObject([{ id: milk.id, status: 'to_order' }]);
	});
});

describe('status changes', () => {
	it('needs a store to order or receive', () => {
		add(householdId, { itemName: 'Milk' });
		const id = onlyLine(householdId).id;
		expectHttpError(() => markOrdered(householdId, id, undefined, NOON), 400);
		expectHttpError(() => markReceived(householdId, id, undefined, NOON), 400);
		markReceived(householdId, id, aldi, NOON);
		expect(onlyLine(householdId)).toMatchObject({ status: 'received', storeId: aldi });
	});

	it('keeps working for a line whose store was archived (design 6.10)', () => {
		add(householdId, { itemName: 'Bread', quantity: 2, store: aldi });
		const id = onlyLine(householdId).id;
		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, aldi)).run();
		markOrdered(householdId, id, aldi, NOON);
		markGotFewer(householdId, id, 1, aldi, NOON);
		expect(lines(householdId).map((l) => [l.status, l.storeId]).sort()).toEqual([
			['received', aldi],
			['to_order', aldi]
		]);
		// Moving a line to an archived store is still refused.
		add(householdId, { itemName: 'Eggs', store: walmart });
		const eggs = lines(householdId).find((l) => l.itemName === 'Eggs')!;
		expectHttpError(() => markOrdered(householdId, eggs.id, aldi, NOON), 400);
	});

	it('learns the default store only when a line leaves To Order (design 6.3)', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const walmartOrder = onlyLine(householdId);
		markOrdered(householdId, walmartOrder.id, undefined, NOON);
		add(householdId, { itemName: 'Milk', store: aldi, resolution: 'add' });
		const aldiLine = lines(householdId).find((l) => l.status === 'to_order')!;
		markReceived(householdId, aldiLine.id, undefined, NOON);
		expect(defaultStoreOf(walmartOrder.itemId)).toBe(aldi);

		markReceived(householdId, walmartOrder.id, undefined, NOON);
		expect(defaultStoreOf(walmartOrder.itemId)).toBe(aldi);
	});

	it('learns the default store from Got fewer only when the line was To Order (design 6.3)', () => {
		add(householdId, { itemName: 'Milk', quantity: 2, store: walmart });
		const walmartOrder = onlyLine(householdId);
		markOrdered(householdId, walmartOrder.id, undefined, NOON);
		add(householdId, { itemName: 'Milk', quantity: 2, store: aldi, resolution: 'add' });
		const aldiLine = lines(householdId).find((l) => l.status === 'to_order')!;
		markGotFewer(householdId, aldiLine.id, 1, undefined, NOON);
		expect(defaultStoreOf(walmartOrder.itemId)).toBe(aldi);

		markGotFewer(householdId, walmartOrder.id, 1, undefined, NOON);
		expect(defaultStoreOf(walmartOrder.itemId)).toBe(aldi);
	});

	it('saves sheet edits with a status change, or neither', () => {
		add(householdId, { itemName: 'Bread', quantity: 2, store: walmart });
		const id = onlyLine(householdId).id;
		const edits = { quantity: 5, unit: 'loaves', storeId: walmart, note: 'whole wheat' };
		withLineChanges(householdId, id, edits, () => markOrdered(householdId, id, undefined, NOON));
		expect(onlyLine(householdId)).toMatchObject({ status: 'ordered', quantity: 5, unit: 'loaves' });

		add(householdId, { itemName: 'Eggs', quantity: 1 });
		const eggs = lines(householdId).find((l) => l.itemName === 'Eggs')!;
		const noStore = { quantity: 3, unit: null, storeId: null, note: null };
		expectHttpError(
			() =>
				withLineChanges(householdId, eggs.id, noStore, () =>
					markOrdered(householdId, eggs.id, undefined, NOON)
				),
			400
		);
		expect(lines(householdId).find((l) => l.itemName === 'Eggs')?.quantity).toBe(1);
	});

	it('makes the store used the default store', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const line = onlyLine(householdId);
		markOrdered(householdId, line.id, aldi, NOON);
		expect(onlyLine(householdId)).toMatchObject({ status: 'ordered', storeId: aldi });
		expect(defaultStoreOf(line.itemId)).toBe(aldi);
	});

	it('marks a whole store ordered, then received', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		add(householdId, { itemName: 'Eggs', store: walmart });
		add(householdId, { itemName: 'Bread', store: aldi });
		const walmartIds = lines(householdId)
			.filter((l) => l.storeId === walmart)
			.map((l) => l.id);
		expect(markAllOrdered(householdId, walmart, walmartIds, NOON)).toBe(2);
		const walmartLines = lines(householdId).filter((l) => l.storeId === walmart);
		expect(walmartLines.every((l) => l.status === 'ordered')).toBe(true);
		for (const line of walmartLines) expect(defaultStoreOf(line.itemId)).toBe(walmart);

		expect(markAllReceived(householdId, walmart, walmartIds, NOON)).toBe(2);
		expect(lines(householdId).find((l) => l.storeId === aldi)?.status).toBe('to_order');
	});

	it('orders only the lines the confirmation counted (MEA-68)', () => {
		for (const itemName of ['Milk', 'Bread', 'Butter', 'Rice']) {
			add(householdId, { itemName, store: walmart });
		}
		const milk = lineFor(householdId, 'Milk').id;
		const bread = lineFor(householdId, 'Bread').id;
		const butter = lineFor(householdId, 'Butter').id;
		const rice = lineFor(householdId, 'Rice').id;
		// Meanwhile, on another phone: Eggs is added, Bread is checked off in the store, Butter
		// moves to Aldi and Rice comes off the list.
		add(householdId, { itemName: 'Eggs', store: walmart });
		markReceived(householdId, bread, undefined, NOON);
		updateLine(householdId, butter, { quantity: 1, unit: null, storeId: aldi, note: null });
		deleteLine(householdId, rice);

		expect(markAllOrdered(householdId, walmart, [milk, bread, butter, rice], NOON)).toBe(1);
		expect(lineFor(householdId, 'Milk').status).toBe('ordered');
		const eggs = lineFor(householdId, 'Eggs');
		expect(eggs.status).toBe('to_order');
		expect(defaultStoreOf(eggs.itemId)).toBeNull();
		expect(lineFor(householdId, 'Bread').status).toBe('received');
		expect(lineFor(householdId, 'Butter')).toMatchObject({ status: 'to_order', storeId: aldi });
	});

	it('receives only the ordered lines the confirmation counted (MEA-68)', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		add(householdId, { itemName: 'Bread', store: walmart });
		const milk = lineFor(householdId, 'Milk').id;
		const bread = lineFor(householdId, 'Bread').id;
		markAllOrdered(householdId, walmart, [milk, bread], NOON);
		// Meanwhile, on another phone: Eggs is ordered on its own, and Bread didn't come.
		add(householdId, { itemName: 'Eggs', store: walmart });
		markOrdered(householdId, lineFor(householdId, 'Eggs').id, undefined, NOON);
		markDidntCome(householdId, bread);

		expect(markAllReceived(householdId, walmart, [milk, bread], NOON)).toBe(1);
		expect(lineFor(householdId, 'Milk').status).toBe('received');
		expect(lineFor(householdId, 'Bread').status).toBe('to_order');
		expect(lineFor(householdId, 'Eggs').status).toBe('ordered');
	});

	it("puts a line that didn't come back to To Order with its store", () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const id = onlyLine(householdId).id;
		expectHttpError(() => markDidntCome(householdId, id), 400);
		markOrdered(householdId, id, undefined, NOON);
		markDidntCome(householdId, id);
		expect(onlyLine(householdId)).toMatchObject({
			status: 'to_order',
			storeId: walmart,
			orderedAt: null
		});
	});

	it('splits off what arrived when there were fewer', () => {
		add(householdId, { itemName: 'Yogurt', quantity: 3, unit: 'cups', store: walmart });
		const id = onlyLine(householdId).id;
		markOrdered(householdId, id, undefined, NOON);
		expectHttpError(() => markGotFewer(householdId, id, 3, undefined, NOON), 400);
		markGotFewer(householdId, id, 2, undefined, NOON);
		const all = lines(householdId);
		expect(all.find((l) => l.status === 'received')).toMatchObject({ quantity: 2, unit: 'cups' });
		expect(all.find((l) => l.status === 'to_order')).toMatchObject({
			id,
			quantity: 1,
			storeId: walmart,
			orderedAt: null
		});
	});

	it('leaves the rest of a Got fewer without floating point noise (MEA-92)', () => {
		add(householdId, { itemName: 'Beef', quantity: 1.1, unit: 'lb', store: walmart });
		const id = onlyLine(householdId).id;
		markGotFewer(householdId, id, 1, undefined, NOON);
		expect(lines(householdId).find((l) => l.status === 'to_order')).toMatchObject({
			id,
			quantity: 0.1
		});
		expect(refusal(() => markGotFewer(householdId, id, 0.1, undefined, NOON))).toBe(
			'Enter an amount less than 0.1'
		);
	});

	it('shows the amount in a Got fewer refusal as the list does (MEA-92)', () => {
		add(householdId, { itemName: 'Beef', quantity: 1, unit: 'lb', store: walmart });
		const id = onlyLine(householdId).id;
		// Floating point noise, as Got fewer left it before MEA-92.
		db().update(groceryNeeds).set({ quantity: 0.3 - 0.1 }).where(eq(groceryNeeds.id, id)).run();
		expect(refusal(() => markGotFewer(householdId, id, 0.2, undefined, NOON))).toBe(
			'Enter an amount less than 0.2'
		);
	});

	it('receives the whole line when the rest of a Got fewer rounds to nothing (MEA-92)', () => {
		add(householdId, { itemName: 'Beef', quantity: 1, unit: 'lb', store: walmart });
		const line = onlyLine(householdId);
		// What Got fewer left of 1.1 lb after 1 lb arrived, before MEA-92.
		db().update(groceryNeeds).set({ quantity: 1.1 - 1 }).where(eq(groceryNeeds.id, line.id)).run();
		markGotFewer(householdId, line.id, 0.1, undefined, NOON);
		expect(onlyLine(householdId)).toMatchObject({
			id: line.id,
			status: 'received',
			storeId: walmart,
			receivedAt: NOON
		});
		expect(defaultStoreOf(line.itemId)).toBe(walmart);
	});

	it('undoes a line received today, but not one from yesterday', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const id = onlyLine(householdId).id;
		markOrdered(householdId, id, undefined, NOON - HOUR);
		markReceived(householdId, id, undefined, NOON);
		undoReceived(householdId, id, TZ, NOON + HOUR);
		expect(onlyLine(householdId).status).toBe('ordered');

		markReceived(householdId, id, undefined, NOON);
		expectHttpError(() => undoReceived(householdId, id, TZ, NOON + 24 * HOUR), 400);
	});

	it('puts back a store picked when checking off, and the default store it replaced (MEA-115)', () => {
		add(householdId, { itemName: 'Paper towels', store: walmart });
		markReceived(householdId, onlyLine(householdId).id, undefined, NOON - HOUR);
		add(householdId, { itemName: 'Paper towels', store: 'none' });
		const line = lines(householdId).find((l) => l.status === 'to_order')!;
		// Where did you get it? Aldi, by mistake.
		markReceived(householdId, line.id, aldi, NOON);
		expect(defaultStoreOf(line.itemId)).toBe(aldi);

		undoReceived(householdId, line.id, TZ, NOON);
		expect(lines(householdId).find((l) => l.id === line.id)).toMatchObject({
			status: 'to_order',
			storeId: null,
			receivedAt: null
		});
		expect(defaultStoreOf(line.itemId)).toBe(walmart);
		deleteLine(householdId, line.id);
		add(householdId, { itemName: 'Paper towels' });
		expect(lines(householdId).find((l) => l.status === 'to_order')?.storeId).toBe(walmart);
	});

	it('puts back no default store for an item that had none, keeping the line its own store (MEA-115)', () => {
		add(householdId, { itemName: 'Milk', store: aldi });
		const line = onlyLine(householdId);
		markReceived(householdId, line.id, undefined, NOON);
		expect(defaultStoreOf(line.itemId)).toBe(aldi);

		undoReceived(householdId, line.id, TZ, NOON);
		expect(onlyLine(householdId)).toMatchObject({ status: 'to_order', storeId: aldi });
		expect(defaultStoreOf(line.itemId)).toBeNull();
	});

	it('puts an ordered line back as ordered from its store (MEA-115)', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		add(householdId, { itemName: 'Eggs', store: 'none' });
		const milk = lineFor(householdId, 'Milk');
		const eggs = lineFor(householdId, 'Eggs');
		markAllOrdered(householdId, walmart, [milk.id], NOON);
		markAllReceived(householdId, walmart, [milk.id], NOON);
		// Eggs is ordered from Walmart on another phone, while this one still asks where it was bought.
		markOrdered(householdId, eggs.id, walmart, NOON);
		markReceived(householdId, eggs.id, aldi, NOON);

		undoReceived(householdId, milk.id, TZ, NOON);
		undoReceived(householdId, eggs.id, TZ, NOON);
		expect(lineFor(householdId, 'Milk')).toMatchObject({ status: 'ordered', storeId: walmart });
		expect(lineFor(householdId, 'Eggs')).toMatchObject({ status: 'ordered', storeId: walmart });
		// Ordering made Walmart their default store, and receiving left it (6.3).
		expect(defaultStoreOf(milk.itemId)).toBe(walmart);
		expect(defaultStoreOf(eggs.itemId)).toBe(walmart);
	});

	it('leaves a default store that changed again after the check-off (MEA-115)', () => {
		add(householdId, { itemName: 'Milk', store: 'none' });
		const first = onlyLine(householdId);
		markReceived(householdId, first.id, aldi, NOON);
		add(householdId, { itemName: 'Milk', store: walmart });
		const second = lines(householdId).find((l) => l.status === 'to_order')!;
		markOrdered(householdId, second.id, undefined, NOON);
		expect(defaultStoreOf(first.itemId)).toBe(walmart);

		undoReceived(householdId, first.id, TZ, NOON);
		expect(lines(householdId).find((l) => l.id === first.id)).toMatchObject({
			status: 'to_order',
			storeId: null
		});
		expect(defaultStoreOf(first.itemId)).toBe(walmart);
	});

	it('puts back the default store when undoing what Got fewer received (MEA-115)', () => {
		add(householdId, { itemName: 'Yogurt', quantity: 3, unit: 'cups', store: aldi });
		const id = onlyLine(householdId).id;
		markGotFewer(householdId, id, 2, undefined, NOON);
		const received = lines(householdId).find((l) => l.status === 'received')!;
		expect(defaultStoreOf(received.itemId)).toBe(aldi);

		undoReceived(householdId, received.id, TZ, NOON);
		expect(onlyLine(householdId)).toMatchObject({ id, status: 'to_order', quantity: 3, storeId: aldi });
		expect(defaultStoreOf(received.itemId)).toBeNull();
	});

	it('puts what Got fewer received back into the line it was split from, as before (MEA-225)', () => {
		add(householdId, { itemName: 'Yogurt', quantity: 3, unit: 'cups', store: walmart });
		const id = onlyLine(householdId).id;
		markGotFewer(householdId, id, 2, undefined, NOON);
		const received = lines(householdId).find((l) => l.status === 'received')!;

		// It says which line has it now, for the list to keep focus there.
		expect(undoReceived(householdId, received.id, TZ, NOON)).toBe(id);
		expect(onlyLine(householdId)).toMatchObject({
			id,
			status: 'to_order',
			quantity: 3,
			unit: 'cups',
			storeId: walmart
		});
	});

	it('joins an undone line only to a To Order line in its unit, at its store, with its note (MEA-225)', () => {
		/** Got fewer 2 of 3 cups at Walmart, then a change to the rest: the rest's id and what arrived. */
		function splitAndChange(itemName: string, changes: Partial<LineChanges>) {
			add(householdId, { itemName, quantity: 3, unit: 'cups', store: walmart });
			const rest = lineFor(householdId, itemName).id;
			markGotFewer(householdId, rest, 2, undefined, NOON);
			updateLine(householdId, rest, { quantity: 1, unit: 'cups', storeId: walmart, note: null, ...changes });
			const received = lines(householdId).find((l) => l.itemName === itemName && l.status === 'received');
			return { rest, received: received!.id };
		}

		// The same unit however it's spelled (6.5), in the spelling of the line it joins.
		const spelled = splitAndChange('Yogurt', { unit: 'Cup' });
		expect(undoReceived(householdId, spelled.received, TZ, NOON)).toBe(spelled.rest);
		expect(lineFor(householdId, 'Yogurt')).toMatchObject({ id: spelled.rest, quantity: 3, unit: 'Cup' });

		const apart: [string, Partial<LineChanges>][] = [
			['Milk', { unit: 'tbsp' }],
			['Cream', { storeId: aldi }],
			['Kefir', { note: 'plain' }]
		];
		for (const [itemName, changes] of apart) {
			const { received } = splitAndChange(itemName, changes);
			expect(undoReceived(householdId, received, TZ, NOON)).toBe(received);
			expect(lines(householdId).filter((l) => l.itemName === itemName), itemName).toHaveLength(2);
		}

		// What arrived of an order goes back to Ordered, and only a line To Order joins one.
		add(householdId, { itemName: 'Butter', quantity: 3, unit: 'lb', store: walmart });
		const butter = lineFor(householdId, 'Butter').id;
		markOrdered(householdId, butter, undefined, NOON);
		markGotFewer(householdId, butter, 2, undefined, NOON);
		const arrived = lines(householdId).find((l) => l.itemName === 'Butter' && l.status === 'received')!;
		undoReceived(householdId, arrived.id, TZ, NOON);
		const oldestFirst = lines(householdId).filter((l) => l.itemName === 'Butter').sort((a, b) => a.id - b.id);
		expect(oldestFirst.map((l) => [l.status, l.quantity])).toEqual([
			['to_order', 1],
			['ordered', 2]
		]);
	});

	it('only lets an ordered line keep a store', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const id = onlyLine(householdId).id;
		const change = { quantity: 2, unit: null, storeId: null, note: 'blue cap' };
		updateLine(householdId, id, change);
		expect(onlyLine(householdId)).toMatchObject({ quantity: 2, storeId: null, note: 'blue cap' });
		markOrdered(householdId, id, walmart, NOON);
		expectHttpError(() => updateLine(householdId, id, change), 400);
	});

	it('is not found for a deleted line once a newer one is added, and leaves that one as it was (6.11)', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const milk = onlyLine(householdId).id;
		deleteLine(householdId, milk);
		add(householdId, { itemName: 'Eggs', store: walmart });
		expectHttpError(() => markReceived(householdId, milk, undefined, NOON), 404);
		expect(onlyLine(householdId)).toMatchObject({ itemName: 'Eggs', status: 'to_order' });
	});
});

// Dragging a line onto another store's group on the list (design 7, Grocery list; MEA-281). It
// changes only the line's store, never the item's default store (6.3, MEA-282).
// What's received is added to what's on hand (design 6.20, MEA-330).
describe('adding what was received to stock', () => {
	/** Puts an amount of a new item on the list at Walmart, with this much of it on hand. */
	function listed(itemName: string, quantity: number, unit: string | null, stock: Stock | null) {
		add(householdId, { itemName, quantity, unit, store: walmart });
		const { id, itemId } = lineFor(householdId, itemName);
		setItemStock(householdId, itemId, stock);
		return { id, itemId };
	}

	function stockOf(itemId: number) {
		return getOnHand(householdId, itemId).stock;
	}

	/** What Items asks about the item (MEA-331). */
	function questionOf(itemId: number) {
		return listCatalog(householdId, false, '').find((item) => item.id === itemId)!.question;
	}

	/** What the line keeps of adding it. */
	function added(needId: number) {
		return db()
			.select({
				stockAdded: groceryNeeds.stockAdded,
				countedBeforeReceived: groceryNeeds.countedBeforeReceived
			})
			.from(groceryNeeds)
			.where(eq(groceryNeeds.id, needId))
			.get();
	}

	/**
	 * Puts a received line back To Order as the release before MEA-331 does while a deploy switches
	 * over, which leaves what it doesn't know about.
	 */
	function undoneByLastVersion(needId: number) {
		db()
			.update(groceryNeeds)
			.set({
				status: 'to_order',
				receivedAt: null,
				storeBeforeReceived: null,
				defaultStoreBeforeReceived: null,
				stockAdded: null,
				countedBeforeReceived: null
			})
			.where(eq(groceryNeeds.id, needId))
			.run();
	}

	it('keeps what a line added with it only while it is received', () => {
		const { id } = listed('Milk', 2, 'quarts', { quantity: 1, unit: 'gal' });
		const nothing = { stockAdded: null, countedBeforeReceived: null };
		expect(added(id)).toEqual(nothing);
		markReceived(householdId, id, undefined, NOON);
		expect(added(id)).toEqual({ stockAdded: 2, countedBeforeReceived: true });
		undoReceived(householdId, id, TZ, NOON);
		expect(added(id)).toEqual(nothing);
	});

	it("adds a line's quantity, converted to the stock's unit, and undoing takes it back off", () => {
		const added: [quantity: number, unit: string | null, stock: Stock, total: number][] = [
			[2, 'gal', { quantity: 1, unit: 'gal' }, 3],
			[2, 'quarts', { quantity: 1, unit: 'Gal' }, 1.5],
			[8, 'oz', { quantity: 0.5, unit: 'lbs' }, 1],
			[1, 'tsp', { quantity: 1, unit: 'cup' }, 1.020833333],
			[12, null, { quantity: 6, unit: null }, 18],
			[2, 'Jugs', { quantity: 1, unit: 'jugs' }, 3],
			// 0.30000000000000004 in floating point (6.5).
			[0.2, 'lb', { quantity: 0.1, unit: 'lb' }, 0.3],
			// None left, which undoing says again.
			[2, 'gal', { quantity: 0, unit: 'gal' }, 2]
		];
		for (const [index, [quantity, unit, stock, total]] of added.entries()) {
			const { id, itemId } = listed(`Item ${index}`, quantity, unit, stock);
			markReceived(householdId, id, undefined, NOON);
			expect(stockOf(itemId), `${quantity} ${unit}`).toEqual({ quantity: total, unit: stock.unit });
			undoReceived(householdId, id, TZ, NOON);
			expect(stockOf(itemId), `${quantity} ${unit} undone`).toEqual(stock);
		}
	});

	it("starts an item that isn't counted with the line's amount, and undoing it is Not counted again", () => {
		const { id, itemId } = listed('Milk', 2, 'gal', null);
		markReceived(householdId, id, undefined, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 2, unit: 'gal' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toBeNull();

		// Counted since, it's Not counted again only when that leaves nothing.
		markReceived(householdId, id, undefined, NOON);
		setItemStock(householdId, itemId, { quantity: 3, unit: 'gal' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 1, unit: 'gal' });
		setItemStock(householdId, itemId, null);
		markReceived(householdId, id, undefined, NOON);
		setItemStock(householdId, itemId, { quantity: 1, unit: 'gal' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toBeNull();
	});

	it("waits while the line's unit doesn't convert to the stock's, and undoing forgets it", () => {
		const apart: [unit: string | null, stockUnit: string | null][] = [
			['jugs', 'gal'],
			['lb', 'cups'],
			['bags', 'box'],
			[null, 'dozen'],
			['dozen', null]
		];
		for (const [index, [unit, stockUnit]] of apart.entries()) {
			const stock = { quantity: 3, unit: stockUnit };
			const { id, itemId } = listed(`Item ${index}`, 2, unit, stock);
			markReceived(householdId, id, undefined, NOON);
			expect(stockOf(itemId), `${unit} received`).toEqual(stock);
			expect(questionOf(itemId), `${unit} received`).toEqual({ unit, adds: 2, takes: 0 });
			undoReceived(householdId, id, TZ, NOON);
			expect(stockOf(itemId), `${unit} undone`).toEqual(stock);
			expect(questionOf(itemId), `${unit} undone`).toBeNull();
		}
	});

	it('adds what waited once someone says how it converts, and undoing takes that back off', () => {
		const { id, itemId } = listed('Flour', 5, 'lb', { quantity: 3, unit: 'cups' });
		markReceived(householdId, id, undefined, NOON);
		expect(added(id)).toEqual({ stockAdded: null, countedBeforeReceived: null });
		const answer = { quantity: 1, unit: 'cup', equalsQuantity: 4.25, equalsUnit: 'oz' };
		answerQuestion(householdId, itemId, answer);
		expect(stockOf(itemId)).toEqual({ quantity: 21.823529412, unit: 'cups' });
		expect(added(id)).toEqual({ stockAdded: 5, countedBeforeReceived: true });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 3, unit: 'cups' });
		// Received again, there's nothing left to ask.
		markReceived(householdId, id, undefined, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 21.823529412, unit: 'cups' });
		expect(questionOf(itemId)).toBeNull();
	});

	it("takes the line's unit when none is left, and undoing says none is left in it", () => {
		const flour = listed('Flour', 5, 'lb', { quantity: 0, unit: 'cups' });
		const milk = listed('Milk', 2, 'quarts', { quantity: 0, unit: 'gal' });
		for (const { id } of [flour, milk]) markReceived(householdId, id, undefined, NOON);
		expect(stockOf(flour.itemId)).toEqual({ quantity: 5, unit: 'lb' });
		expect(stockOf(milk.itemId)).toEqual({ quantity: 2, unit: 'quarts' });
		for (const { id } of [flour, milk]) undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(flour.itemId)).toEqual({ quantity: 0, unit: 'lb' });
		expect(stockOf(milk.itemId)).toEqual({ quantity: 0, unit: 'quarts' });
	});

	it('goes on with what another line has waiting when the one that started the count is undone', () => {
		const cans = listed('Beans', 2, 'cans', null);
		markReceived(householdId, cans.id, undefined, NOON);
		add(householdId, { itemName: 'Beans', quantity: 1, unit: 'lb', store: walmart });
		const pound = lines(householdId).find((line) => line.status === 'to_order')!;
		markReceived(householdId, pound.id, undefined, NOON);
		expect(stockOf(cans.itemId)).toEqual({ quantity: 2, unit: 'cans' });

		undoReceived(householdId, cans.id, TZ, NOON);
		expect(stockOf(cans.itemId)).toEqual({ quantity: 1, unit: 'lb' });
		expect(questionOf(cans.itemId)).toBeNull();
		undoReceived(householdId, pound.id, TZ, NOON);
		expect(stockOf(cans.itemId)).toBeNull();
	});

	it('takes a unit and its plural for one unit, whatever the word (MEA-331)', () => {
		const beans = listed('Beans', 1, 'can', { quantity: 2, unit: 'Cans' });
		const kale = listed('Kale', 2, 'Bunches', { quantity: 1, unit: 'bunch' });
		const chips = listed('Chips', 2, 'bags', { quantity: 1, unit: 'bag' });
		const lines = [beans, kale, chips];
		for (const { id } of lines) markReceived(householdId, id, undefined, NOON);
		expect(stockOf(beans.itemId)).toEqual({ quantity: 3, unit: 'Cans' });
		expect(stockOf(kale.itemId)).toEqual({ quantity: 3, unit: 'bunch' });
		expect(stockOf(chips.itemId)).toEqual({ quantity: 3, unit: 'bag' });
		for (const { id } of lines) undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(beans.itemId)).toEqual({ quantity: 2, unit: 'Cans' });
		expect(stockOf(kale.itemId)).toEqual({ quantity: 1, unit: 'bunch' });
		expect(stockOf(chips.itemId)).toEqual({ quantity: 1, unit: 'bag' });
	});

	it('never counts an item the household always has', () => {
		const { id, itemId } = listed('Salt', 1, 'box', null);
		setAlwaysHave(householdId, itemId, true);
		markReceived(householdId, id, undefined, NOON);
		expect(getOnHand(householdId, itemId)).toEqual({ alwaysHave: true, stock: null });
		undoReceived(householdId, id, TZ, NOON);
		expect(getOnHand(householdId, itemId)).toEqual({ alwaysHave: true, stock: null });
	});

	it("adds every line a store's Mark all received marks", () => {
		const milk = listed('Milk', 2, 'gal', { quantity: 1, unit: 'gal' });
		const eggs = listed('Eggs', 12, null, null);
		const bread = listed('Bread', 1, null, { quantity: 1, unit: null });
		markAllOrdered(householdId, walmart, [milk.id, eggs.id, bread.id], NOON);
		// Bread has been received already, so it isn't added again.
		markReceived(householdId, bread.id, undefined, NOON);
		markAllReceived(householdId, walmart, [milk.id, eggs.id, bread.id], NOON);
		expect(stockOf(milk.itemId)).toEqual({ quantity: 3, unit: 'gal' });
		expect(stockOf(eggs.itemId)).toEqual({ quantity: 12, unit: null });
		expect(stockOf(bread.itemId)).toEqual({ quantity: 2, unit: null });
		undoReceived(householdId, milk.id, TZ, NOON);
		expect(stockOf(milk.itemId)).toEqual({ quantity: 1, unit: 'gal' });
	});

	it('adds only what arrived from Got fewer, then the rest once it does', () => {
		const { id, itemId } = listed('Yogurt', 3, 'cups', { quantity: 1, unit: 'cups' });
		markGotFewer(householdId, id, 2, undefined, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 3, unit: 'cups' });
		const arrived = lines(householdId).find((l) => l.status === 'received')!;
		markReceived(householdId, id, undefined, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 4, unit: 'cups' });
		undoReceived(householdId, arrived.id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 2, unit: 'cups' });
	});

	it('takes back what it added from the stock as it is by then, and never below none left', () => {
		const changed: [now: Stock | null, after: Stock | null][] = [
			// Some used since, or counted again, in this unit or another it converts to.
			[{ quantity: 2.5, unit: 'gal' }, { quantity: 0.5, unit: 'gal' }],
			[{ quantity: 9, unit: 'quarts' }, { quantity: 1, unit: 'quarts' }],
			[{ quantity: 1, unit: 'gal' }, { quantity: 0, unit: 'gal' }],
			// Not counted anymore, there's nothing to take it from.
			[null, null]
		];
		for (const [index, [now, after]] of changed.entries()) {
			const { id, itemId } = listed(`Item ${index}`, 2, 'gal', { quantity: 1, unit: 'gal' });
			markReceived(householdId, id, undefined, NOON);
			setItemStock(householdId, itemId, now);
			undoReceived(householdId, id, TZ, NOON);
			expect(stockOf(itemId), JSON.stringify(now)).toEqual(after);
		}
	});

	it("asks how to take back what it added when the stock is in a unit it doesn't convert to by then", () => {
		const { id, itemId } = listed('Milk', 2, 'gal', { quantity: 1, unit: 'gal' });
		markReceived(householdId, id, undefined, NOON);
		setItemStock(householdId, itemId, { quantity: 5, unit: 'jugs' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 5, unit: 'jugs' });
		expect(questionOf(itemId)).toEqual({ unit: 'gal', adds: 0, takes: 2 });
		const answer = { quantity: 1, unit: 'jugs', equalsQuantity: 0.5, equalsUnit: 'gal' };
		answerQuestion(householdId, itemId, answer);
		expect(stockOf(itemId)).toEqual({ quantity: 1, unit: 'jugs' });
	});

	it('takes nothing back off for a line that added nothing', () => {
		const { id, itemId } = listed('Salt', 1, 'box', { quantity: 3, unit: 'box' });
		// Received and undone once, so nothing is left of that when it's received again.
		markReceived(householdId, id, undefined, NOON);
		undoReceived(householdId, id, TZ, NOON);
		setAlwaysHave(householdId, itemId, true);
		markReceived(householdId, id, undefined, NOON);
		// Counted since.
		setItemStock(householdId, itemId, { quantity: 5, unit: 'box' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 5, unit: 'box' });
	});

	it('forgets what a line had waiting before the last version undid it', () => {
		const { id, itemId } = listed('Flour', 5, 'lb', { quantity: 3, unit: 'cups' });
		markReceived(householdId, id, undefined, NOON);
		undoneByLastVersion(id);
		expect(questionOf(itemId)).toBeNull();
		// Received again, it waits once.
		markReceived(householdId, id, undefined, NOON);
		expect(questionOf(itemId)).toEqual({ unit: 'lb', adds: 5, takes: 0 });
		undoneByLastVersion(id);
		deleteLine(householdId, id);
		expect(questionOf(itemId)).toBeNull();
	});

	// A line that the release before MEA-330 undid still has what it added recorded on it.
	it('forgets what a line added before a version that kept it undid it', () => {
		const { id, itemId } = listed('Salt', 1, 'box', { quantity: 3, unit: 'box' });
		db()
			.update(groceryNeeds)
			.set({ stockAdded: 1, countedBeforeReceived: true })
			.where(eq(groceryNeeds.id, id))
			.run();
		setAlwaysHave(householdId, itemId, true);
		markReceived(householdId, id, undefined, NOON);
		setItemStock(householdId, itemId, { quantity: 5, unit: 'box' });
		undoReceived(householdId, id, TZ, NOON);
		expect(stockOf(itemId)).toEqual({ quantity: 5, unit: 'box' });
	});
});

describe('moving a line to another store', () => {
	it("changes only the line's store, and the item keeps its default store for next time", () => {
		add(householdId, { itemName: 'Milk', quantity: 2, unit: 'gal', store: walmart });
		const added = onlyLine(householdId);
		updateLine(householdId, added.id, { quantity: 2, unit: 'gal', storeId: walmart, note: 'blue cap' });
		setDefaultStore(householdId, added.itemId, walmart);
		const line = onlyLine(householdId);

		moveLine(householdId, line.id, aldi);
		expect(onlyLine(householdId)).toEqual({ ...line, storeId: aldi, storeName: 'Aldi' });
		expect(defaultStoreOf(line.itemId)).toBe(walmart);

		// Again and again, to No store and back, the default store stays.
		moveLine(householdId, line.id, null);
		expect(onlyLine(householdId)).toEqual({ ...line, storeId: null, storeName: null });
		moveLine(householdId, line.id, walmart);
		moveLine(householdId, line.id, aldi);
		expect(onlyLine(householdId)).toEqual({ ...line, storeId: aldi, storeName: 'Aldi' });
		expect(defaultStoreOf(line.itemId)).toBe(walmart);

		// Added again later, it goes to its usual store.
		deleteLine(householdId, line.id);
		add(householdId, { itemName: 'Milk' });
		expect(onlyLine(householdId).storeId).toBe(walmart);
	});

	it('gives an item without a default store none', () => {
		add(householdId, { itemName: 'Paper towels', store: 'none' });
		const line = onlyLine(householdId);
		moveLine(householdId, line.id, aldi);
		expect(onlyLine(householdId).storeId).toBe(aldi);
		expect(defaultStoreOf(line.itemId)).toBeNull();
		moveLine(householdId, line.id, null);
		expect(onlyLine(householdId).storeId).toBeNull();
		expect(defaultStoreOf(line.itemId)).toBeNull();
	});

	it('keeps an ordered line ordered at its new store, and never takes it to No store', () => {
		add(householdId, { itemName: 'Yogurt', store: walmart });
		const id = onlyLine(householdId).id;
		markOrdered(householdId, id, undefined, NOON);
		const line = onlyLine(householdId);

		moveLine(householdId, id, aldi);
		expect(onlyLine(householdId)).toEqual({ ...line, storeId: aldi, storeName: 'Aldi' });
		expect(defaultStoreOf(line.itemId)).toBe(walmart);
		expect(refusal(() => moveLine(householdId, id, null))).toBe('An ordered line needs a store');
		expect(onlyLine(householdId).storeId).toBe(aldi);
	});

	it('leaves the default store to be learned as before, once the line leaves To Order (6.3)', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const line = onlyLine(householdId);
		setDefaultStore(householdId, line.itemId, walmart);
		moveLine(householdId, line.id, aldi);
		expect(defaultStoreOf(line.itemId)).toBe(walmart);
		markOrdered(householdId, line.id, undefined, NOON);
		expect(defaultStoreOf(line.itemId)).toBe(aldi);
	});

	it("refuses a received line, an archived store and another household's store, changing nothing", () => {
		add(householdId, { itemName: 'Bread', store: walmart });
		const id = onlyLine(householdId).id;
		setDefaultStore(householdId, onlyLine(householdId).itemId, walmart);
		const line = onlyLine(householdId);

		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, aldi)).run();
		expect(refusal(() => moveLine(householdId, id, aldi))).toBe('Aldi is archived');
		const theirs = makeStore(makeHousehold(TZ).householdId, 'Target');
		expectHttpError(() => moveLine(householdId, id, theirs), 404);
		expect(onlyLine(householdId)).toEqual(line);

		markReceived(householdId, id, undefined, NOON);
		expect(refusal(() => moveLine(householdId, id, null))).toBe(
			'Received lines can no longer be edited'
		);
		expect(onlyLine(householdId)).toMatchObject({ status: 'received', storeId: walmart });
		expect(defaultStoreOf(line.itemId)).toBe(walmart);
	});

	it('keeps working for a line whose own store was archived (design 6.10)', () => {
		add(householdId, { itemName: 'Bread', store: aldi });
		const id = onlyLine(householdId).id;
		db().update(stores).set({ archivedAt: 1 }).where(eq(stores.id, aldi)).run();
		moveLine(householdId, id, walmart);
		expect(onlyLine(householdId).storeId).toBe(walmart);
	});
});

// A line's sheet renames its item as Items does, everywhere in the household (design 7, Grocery
// list; MEA-311).
describe("renaming a line's item from its sheet", () => {
	/**
	 * Saves the line's sheet with the name `itemName`, and its other fields as they are or as
	 * `changes` has them.
	 */
	function saveSheet(needId: number, itemName: string, changes: Partial<LineChanges> = {}) {
		const { quantity, unit, storeId, note } = lines(householdId).find((l) => l.id === needId)!;
		withItemName(householdId, needId, itemName, () =>
			updateLine(householdId, needId, { quantity, unit, storeId, note, ...changes })
		);
	}

	function itemsOf(household: number) {
		return db().select().from(items).where(eq(items.householdId, household)).all();
	}

	it('renames the item everywhere in the household, keeping it and its lines as they were', () => {
		add(householdId, { itemName: 'Milk', quantity: 2, unit: 'gal', store: walmart });
		const received = onlyLine(householdId);
		markOrdered(householdId, received.id, undefined, NOON);
		add(householdId, { itemName: 'Milk', quantity: 1, unit: 'gal', store: aldi, resolution: 'add' });
		markReceived(householdId, received.id, undefined, NOON);
		const line = lines(householdId).find((l) => l.status === 'to_order')!;
		updateItem(householdId, line.itemId, { name: 'Milk', notes: '2%' });
		const pancakes = makeDish(
			householdId,
			recipe('Pancakes', { ingredients: [ingredient('Milk', 1, 'cup')] })
		);
		const brunch = createPartyList(householdId, 'Brunch', NOON);
		addPartyItem(householdId, brunch, { itemName: 'Milk', quantity: 1, unit: 'gal' }, NOON);
		const before = lines(householdId);
		const item = itemsOf(householdId).find((row) => row.id === line.itemId);

		saveSheet(line.id, 'Whole milk');

		// The same item, renamed, and the same lines, with their amounts, stores, statuses and notes.
		expect(itemsOf(householdId).find((row) => row.id === line.itemId)).toEqual({
			...item,
			name: 'Whole milk'
		});
		expect(lines(householdId)).toEqual(before.map((l) => ({ ...l, itemName: 'Whole milk' })));
		expect(listHistory(householdId, '', 10).map((l) => l.itemName)).toEqual(['Whole milk']);
		expect(getDish(householdId, pancakes).ingredients).toMatchObject([
			{ itemId: line.itemId, itemName: 'Whole milk' }
		]);
		expect(getPartyList(householdId, brunch).items).toMatchObject([
			{ itemId: line.itemId, itemName: 'Whole milk' }
		]);
	});

	it('changes nothing about the item when the name is the same, and takes a change of case', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const line = onlyLine(householdId);
		const before = itemsOf(householdId);

		saveSheet(line.id, 'Milk', { quantity: 3 });
		expect(itemsOf(householdId)).toEqual(before);
		expect(onlyLine(householdId)).toEqual({ ...line, quantity: 3 });

		saveSheet(line.id, 'milk');
		expect(onlyLine(householdId)).toEqual({ ...line, itemName: 'milk', quantity: 3 });
		expect(itemsOf(householdId)).toHaveLength(before.length);
	});

	it('refuses a name another item has, archived or not, as Items does, changing nothing', () => {
		add(householdId, { itemName: 'Milk', quantity: 2, store: walmart });
		add(householdId, { itemName: 'Eggs', store: walmart });
		setItemArchived(householdId, createItem(householdId, 'Oat milk', NOON).id, true, NOON);
		const milk = lineFor(householdId, 'Milk');
		const before = { lines: lines(householdId), items: itemsOf(householdId) };

		expect(refusal(() => saveSheet(milk.id, 'EGGS', { quantity: 5 }))).toBe(
			'An item is already called EGGS.'
		);
		expect(refusal(() => saveSheet(milk.id, 'oat milk', { quantity: 5 }))).toBe(
			'An archived item is already called oat milk.'
		);
		expect({ lines: lines(householdId), items: itemsOf(householdId) }).toEqual(before);
	});

	it('renames with a status change as one change, or not at all', () => {
		add(householdId, { itemName: 'Bread', quantity: 2, store: walmart });
		const bread = onlyLine(householdId);
		const edits = { quantity: 2, unit: null, storeId: walmart, note: null };
		withItemName(householdId, bread.id, 'Sourdough', () =>
			withLineChanges(householdId, bread.id, edits, () =>
				markOrdered(householdId, bread.id, undefined, NOON)
			)
		);
		expect(onlyLine(householdId)).toMatchObject({
			id: bread.id,
			itemName: 'Sourdough',
			status: 'ordered'
		});

		// A change the line can't take, such as ordering it without a store, keeps the old name.
		add(householdId, { itemName: 'Eggs' });
		const eggs = lineFor(householdId, 'Eggs');
		const noStore = { quantity: 1, unit: null, storeId: null, note: null };
		const orderEggs = () =>
			withItemName(householdId, eggs.id, 'Brown eggs', () =>
				withLineChanges(householdId, eggs.id, noStore, () =>
					markOrdered(householdId, eggs.id, undefined, NOON)
				)
			);
		expect(refusal(orderEggs)).toBe('Pick a store first');
		expect(lineFor(householdId, 'Eggs')).toEqual(eggs);

		// So does a received line, which can no longer be edited.
		markReceived(householdId, bread.id, undefined, NOON);
		expect(refusal(() => saveSheet(bread.id, 'Rye'))).toBe(
			'Received lines can no longer be edited'
		);
		expect(lineFor(householdId, 'Sourdough').status).toBe('received');
	});
});

describe('listing', () => {
	it('shows received lines only on the day they were received', () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		markReceived(householdId, onlyLine(householdId).id, undefined, NOON);
		expect(lines(householdId, NOON + 6 * HOUR)).toHaveLength(1);
		// Midnight in Chicago.
		expect(lines(householdId, NOON + 12 * HOUR)).toHaveLength(0);
		expect(listHistory(householdId, 'mil', 10)).toHaveLength(1);
		expect(listHistory(householdId, 'eggs', 10)).toHaveLength(0);
	});

	it("never shows or changes another household's lines", () => {
		add(householdId, { itemName: 'Milk', store: walmart });
		const id = onlyLine(householdId).id;
		const other = makeHousehold(TZ);
		expect(lines(other.householdId)).toHaveLength(0);
		expectHttpError(() => markReceived(other.householdId, id, undefined, NOON), 404);
		expectHttpError(() => markAllOrdered(other.householdId, walmart, [id], NOON), 404);
		const theirs = makeStore(other.householdId, 'Walmart');
		expect(markAllOrdered(other.householdId, theirs, [id], NOON)).toBe(0);
		expect(onlyLine(householdId).status).toBe('to_order');
	});

	it('rejects a line that points at another household in the database itself', () => {
		add(householdId, { itemName: 'Milk' });
		const itemId = onlyLine(householdId).itemId;
		const other = makeHousehold(TZ);
		expect(() =>
			db()
				.insert(groceryNeeds)
				.values({
					householdId: other.householdId,
					itemId,
					quantity: 1,
					status: 'to_order',
					createdAt: NOON
				})
				.run()
		).toThrow(/FOREIGN KEY/);
		// Nor what receiving it replaced (MEA-115).
		const theirStore = makeStore(other.householdId, 'Target');
		const replacements = [
			{ storeBeforeReceived: theirStore },
			{ defaultStoreBeforeReceived: theirStore }
		];
		for (const replaced of replacements) {
			expect(() =>
				db()
					.insert(groceryNeeds)
					.values({
						householdId,
						itemId,
						quantity: 1,
						storeId: walmart,
						status: 'received',
						createdAt: NOON,
						receivedAt: NOON,
						...replaced
					})
					.run()
			).toThrow(/FOREIGN KEY/);
		}
	});
});

describe("another household's lines", () => {
	/** The household's lines and items, as stored. */
	function rowsOf(household: number) {
		return {
			lines: db().select().from(groceryNeeds).where(eq(groceryNeeds.householdId, household)).all(),
			items: db().select().from(items).where(eq(items.householdId, household)).all()
		};
	}

	it("can't be ordered, received, edited, renamed, moved, undone, deleted or added again, and stay as they were (4.5)", () => {
		const other = makeHousehold(TZ).householdId;
		const target = makeStore(other, 'Target');
		for (const itemName of ['Eggs', 'Milk', 'Bread']) add(other, { itemName, quantity: 2, store: target });
		const eggs = lineFor(other, 'Eggs').id;
		const milk = lineFor(other, 'Milk').id;
		const bread = lineFor(other, 'Bread').id;
		markOrdered(other, milk, undefined, NOON);
		markReceived(other, bread, undefined, NOON);
		const before = rowsOf(other);

		expectHttpError(() => markOrdered(householdId, eggs, undefined, NOON), 404);
		expectHttpError(() => markReceived(householdId, eggs, undefined, NOON), 404);
		expectHttpError(() => markGotFewer(householdId, eggs, 1, undefined, NOON), 404);
		expectHttpError(() => markDidntCome(householdId, milk), 404);
		expectHttpError(() => undoReceived(householdId, bread, TZ, NOON), 404);
		const changes = { quantity: 5, unit: null, storeId: null, note: 'Ours' };
		expectHttpError(() => updateLine(householdId, eggs, changes), 404);
		expectHttpError(
			() =>
				withLineChanges(householdId, eggs, changes, () =>
					markOrdered(householdId, eggs, undefined, NOON)
				),
			404
		);
		expectHttpError(() => moveLine(householdId, eggs, null), 404);
		expectHttpError(() => deleteLine(householdId, eggs), 404);
		// Nor can their item be renamed from their line's sheet (MEA-311).
		expectHttpError(() => withItemName(householdId, eggs, 'Ours', () => {}), 404);
		// Nor can their history be added to this household's list (MEA-295).
		expectHttpError(() => addAgain(householdId, { id: bread, resolution: 'none' }, NOON), 404);
		expect(rowsOf(other)).toEqual(before);
		expect(rowsOf(householdId)).toEqual({ lines: [], items: [] });
	});
});
