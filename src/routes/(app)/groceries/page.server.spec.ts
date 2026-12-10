import { isHttpError } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { addNeed, getLine, listActiveLines } from '#lib/server/data/needs.ts';
import { freshDb, makeHousehold, makeStore } from '#lib/server/testing.ts';
import { actions } from './+page.server.ts';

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
