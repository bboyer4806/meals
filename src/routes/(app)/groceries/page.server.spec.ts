import { fail, isHttpError } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { dateIn } from '#lib/dates.ts';
import {
	createItem,
	getOnHand,
	listConversions,
	setDefaultStore,
	setItemStock
} from '#lib/server/data/items.ts';
import { addNeed, getLine, listActiveLines, markOrdered } from '#lib/server/data/needs.ts';
import {
	freshDb,
	ingredient,
	makeDinner,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '#lib/server/testing.ts';
import { actions, load } from './+page.server.ts';

const TZ = 'America/Chicago';

let householdId: number;
let userId: number;
let aldi: number;

beforeEach(() => {
	freshDb();
	({ householdId, userId } = makeHousehold(TZ));
	aldi = makeStore(householdId, 'Aldi');
});

type ActionName = keyof typeof actions;

/** Runs the action with these form fields as the household's member. */
function run(action: ActionName, fields: Record<string, string>) {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) form.set(name, value);
	const request = new Request(`http://localhost/groceries?/${action}`, { method: 'POST', body: form });
	const user = { id: userId, householdId, email: 'pat@example.com', name: 'Pat', isAdmin: false };
	const event = { locals: { user }, request };
	return actions[action](event as unknown as Parameters<(typeof actions)[ActionName]>[0]);
}

/** Loads the Grocery list as the household's member. */
function open() {
	const user = { id: userId, householdId, email: 'pat@example.com', name: 'Pat', isAdmin: false };
	const event = { locals: { user }, cookies: { get: () => undefined } };
	return load(event as unknown as Parameters<typeof load>[0]);
}

/** Puts 2 gal of the item on the household's list, at Aldi unless it's another household's. */
function addLine(household: number, itemName: string): number {
	const store = household === householdId ? aldi : 'none';
	addNeed(household, { itemName, quantity: 2, unit: 'gal', store, resolution: 'none' }, Date.now());
	const line = listActiveLines(household, TZ, Date.now()).find((l) => l.itemName === itemName);
	if (!line) throw new Error(`No line for ${itemName}`);
	return line.id;
}

/** The line's sheet as it opens, with `changes`. */
function sheet(lineId: number, changes: Record<string, string> = {}) {
	return {
		id: String(lineId),
		itemName: 'Milk',
		quantity: '2',
		unit: 'gal',
		store: String(aldi),
		note: '',
		...changes
	};
}

// A line's sheet renames its item, as Items does (design 7, Grocery list; MEA-311).
describe("a line's sheet", () => {
	it("renames the line's item with Save and with each status button, keeping the line", async () => {
		const milk = addLine(householdId, 'Milk');

		expect(await run('update', sheet(milk, { itemName: '  Whole   milk ' }))).toBeUndefined();
		expect(getLine(householdId, milk)).toMatchObject({
			itemName: 'Whole milk',
			quantity: 2,
			unit: 'gal',
			storeId: aldi,
			status: 'to_order'
		});

		expect(await run('order', sheet(milk, { itemName: 'Oat milk' }))).toBeUndefined();
		expect(getLine(householdId, milk)).toMatchObject({ itemName: 'Oat milk', status: 'ordered' });

		expect(await run('didntCome', sheet(milk, { itemName: 'Skim milk' }))).toBeUndefined();
		expect(getLine(householdId, milk)).toMatchObject({ itemName: 'Skim milk', status: 'to_order' });

		const fewer = sheet(milk, { itemName: 'Milk', receivedQuantity: '1' });
		expect(await run('gotFewer', fewer)).toBeUndefined();
		const lines = listActiveLines(householdId, TZ, Date.now()).sort((a, b) => a.id - b.id);
		expect(lines).toMatchObject([
			{ id: milk, itemName: 'Milk', quantity: 1, status: 'to_order' },
			{ itemName: 'Milk', quantity: 1, status: 'received' }
		]);
	});

	it('refuses a name that is empty, only spaces, too long or taken, and changes nothing', async () => {
		const milk = addLine(householdId, 'Milk');
		addLine(householdId, 'Eggs');
		const before = getLine(householdId, milk);
		for (const [itemName, error] of [
			['', 'Enter a name'],
			['   ', 'Enter a name'],
			['x'.repeat(81), 'Keep a name under 80 characters'],
			['eggs', 'An item is already called eggs.']
		] as const) {
			const result = await run('update', sheet(milk, { itemName, quantity: '5' }));
			expect(result, itemName).toMatchObject({ status: 400, data: { action: 'line', error } });
		}
		expect(getLine(householdId, milk)).toEqual(before);
	});

	it("can't rename another household's item", async () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = addLine(other, 'Secret');
		const thrown = await Promise.resolve(run('update', sheet(theirs, { itemName: 'Ours' }))).catch(
			(e: unknown) => e
		);
		expect(isHttpError(thrown, 404), String(thrown)).toBe(true);
		expect(getLine(other, theirs).itemName).toBe('Secret');
	});
});

/**
 * Ids as a store's Mark all sends them, to exactly `length` characters with the commas: `first`,
 * then ids no line has, of 7 digits while there's room for two more, then one for the rest.
 */
function idsOfLength(first: number, length: number): string {
	let ids = String(first);
	while (length - ids.length >= 16) ids += ',1000000';
	return `${ids},${'1'.padEnd(length - ids.length - 1, '0')}`;
}

// A store's Mark all takes at most 1000 characters of ids, checked before they're split (design
// 6.2; MEA-237).
describe("a store's Mark all", () => {
	const tooMany = 'Too many items to mark at once. Mark some items individually, then try again.';

	for (const [action, from, to] of [
		['orderAll', 'to_order', 'ordered'],
		['receiveAll', 'ordered', 'received']
	] as const) {
		describe(action, () => {
			/** Milk's line at Aldi, To Order or Ordered as the action marks it. */
			function milkLine(): number {
				const milk = addLine(householdId, 'Milk');
				if (from === 'ordered') markOrdered(householdId, milk, undefined, Date.now());
				expect(getLine(householdId, milk).status).toBe(from);
				return milk;
			}

			for (const length of [999, 1000]) {
				it(`marks the lines in ${length} characters of ids`, async () => {
					const milk = milkLine();
					const ids = idsOfLength(milk, length);
					expect(ids).toHaveLength(length);
					const result = await run(action, { storeId: String(aldi), ids });
					expect(result).toEqual({ action: 'group', storeId: aldi, marked: to, count: 1 });
					expect(getLine(householdId, milk).status).toBe(to);
				});
			}

			it('refuses 1001 characters of ids, changing nothing', async () => {
				const milk = milkLine();
				const before = getLine(householdId, milk);
				const ids = idsOfLength(milk, 1001);
				expect(ids).toHaveLength(1001);
				const result = await run(action, { storeId: String(aldi), ids });
				expect(result).toEqual(fail(400, { action: 'group', error: tooMany }));
				expect(getLine(householdId, milk)).toEqual(before);
			});

			it('refuses missing or malformed ids as before', async () => {
				const milk = milkLine();
				const before = getLine(householdId, milk);
				const store = { storeId: String(aldi) };
				const missing = 'Invalid input: expected string, received undefined';
				expect(await run(action, store)).toEqual(fail(400, { action: 'group', error: missing }));
				for (const [ids, error] of [
					[`${milk},`, 'Too small: expected number to be >0'],
					[`${milk},x`, 'Invalid input: expected number, received NaN']
				] as const) {
					const result = await run(action, { ...store, ids });
					expect(result, ids).toEqual(fail(400, { action: 'group', error }));
				}
				expect(getLine(householdId, milk)).toEqual(before);
			});
		});
	}
});

// What was received in a unit that doesn't convert to what's on hand waits for an answer on Items,
// which the list links to (design 6.20, MEA-331).
describe("questions about what's on hand", () => {
	it('counts them once groceries are received, until undone', async () => {
		const milk = addLine(householdId, 'Milk');
		setItemStock(householdId, getLine(householdId, milk).itemId, { quantity: 1, unit: 'jug' });
		expect(open().questions).toBe(0);
		await run('receive', { id: String(milk) });
		expect(open().questions).toBe(1);
		await run('undoReceive', { id: String(milk) });
		expect(open().questions).toBe(0);
	});
});

// What planned dinners and items' minimums need has a group of its own (design 6.8 and 7, Grocery
// list; MEA-333, MEA-334).
describe("what they'll need", () => {
	let flour: number;

	beforeEach(() => {
		flour = createItem(householdId, 'Flour', 0).id;
		const ingredients = [ingredient('Flour', 2, 'cup')];
		const pancakes = makeDish(householdId, recipe('Pancakes', { ingredients }));
		makeDinner(householdId, dateIn(Date.now(), TZ), { dishes: [[pancakes, 'main']] });
	});

	const onHand = () => getOnHand(householdId, flour);

	it('is on the page, and off it once Add all puts it on the list', async () => {
		setDefaultStore(householdId, flour, aldi);
		setItemStock(householdId, flour, { quantity: 0, unit: 'cups' });
		const planned = () => open().planned.map(({ itemId, shortfall }) => ({ itemId, shortfall }));
		expect(planned()).toEqual([
			{ itemId: flour, shortfall: { kind: 'buy', quantity: 2, unit: 'cups' } }
		]);
		expect(await run('addPlanned', { ids: String(flour) })).toEqual({
			action: 'planned',
			message: 'Added 1 item to the list.'
		});
		expect(listActiveLines(householdId, TZ, Date.now())).toMatchObject([
			{ itemId: flour, quantity: 2, unit: 'cups', storeId: aldi, status: 'to_order' }
		]);
		expect(planned()).toEqual([]);
		// Sent again, as from a page that's out of date, it adds nothing.
		expect(await run('addPlanned', { ids: String(flour) })).toEqual({
			action: 'planned',
			message: "Nothing was added, as there's enough of everything now."
		});
	});

	it('takes an amount, none or Always have for how much is on hand', async () => {
		const id = String(flour);
		expect(await run('onHand', { id, quantity: '1.5', unit: ' cups ' })).toEqual({
			action: 'planned',
			message: 'Flour: 1.5 cups on hand.'
		});
		expect(onHand()).toEqual({ alwaysHave: false, stock: { quantity: 1.5, unit: 'cups' } });

		setItemStock(householdId, flour, null);
		expect(await run('onHand', { id, quantity: '0', unit: '' })).toMatchObject({
			message: 'Flour: 0 on hand.'
		});
		expect(onHand()).toEqual({ alwaysHave: false, stock: { quantity: 0, unit: null } });

		setItemStock(householdId, flour, null);
		expect(await run('alwaysHave', { id })).toEqual({
			action: 'planned',
			message: 'Flour: Always have.'
		});
		expect(onHand()).toEqual({ alwaysHave: true, stock: null });
	});

	it('refuses an amount on hand that is missing, below 0 or too large, and changes nothing', async () => {
		for (const [quantity, error] of [
			['', 'Enter how much is on hand'],
			[' ', 'Enter how much is on hand'],
			['some', 'Enter an amount of 0 or more'],
			['-1', 'Enter an amount of 0 or more'],
			['10001', 'Enter a smaller amount']
		] as const) {
			const result = await run('onHand', { id: String(flour), quantity, unit: 'cup' });
			expect(result, quantity).toMatchObject({ status: 400, data: { action: 'planned', error } });
		}
		expect(onHand()).toEqual({ alwaysHave: false, stock: null });
	});

	it('says why an answer was not taken', async () => {
		setItemStock(householdId, flour, { quantity: 1, unit: 'bag' });
		const id = String(flour);
		const stale = { action: 'planned', error: 'Flour is set already: 1 bag on hand' };
		expect(await run('onHand', { id, quantity: '0', unit: 'cup' })).toMatchObject({ data: stale });
		expect(await run('alwaysHave', { id })).toMatchObject({ data: stale });
		const inPounds = { id, quantity: '1', unit: 'bag', equalsQuantity: '5', equalsUnit: 'lb' };
		expect(await run('convertPlanned', inPounds)).toMatchObject({
			status: 400,
			data: { action: 'planned', error: "That doesn't say how to convert cups to bags" }
		});
		expect(listConversions(householdId, flour)).toEqual([]);
	});

	it('takes how units convert', async () => {
		setItemStock(householdId, flour, { quantity: 1, unit: 'bag' });
		const bag = { quantity: '1', unit: 'bag', equalsQuantity: '18', equalsUnit: 'cup' };
		expect(open().planned).toHaveLength(1);
		expect(await run('convertPlanned', { id: String(flour), ...bag })).toEqual({
			action: 'planned',
			message: 'Flour: 1 bag on hand.'
		});
		expect(open().planned).toEqual([]);
	});
});
