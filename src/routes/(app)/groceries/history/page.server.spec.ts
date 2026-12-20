import { isHttpError } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { addNeed, listActiveLines, markReceived } from '#lib/server/data/needs.ts';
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

/** Runs Add again with these form fields as the household's member. */
function addAgain(fields: Record<string, string>) {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) form.set(name, value);
	const request = new Request('http://localhost/groceries/history?/addAgain', {
		method: 'POST',
		body: form
	});
	const user = { id: userId, householdId, email: 'pat@example.com', name: 'Pat', isAdmin: false };
	const event = { locals: { user }, request };
	return actions.addAgain(event as unknown as Parameters<typeof actions.addAgain>[0]);
}

/** The household's lines on the list now. */
function lines(household = householdId) {
	return listActiveLines(household, TZ, Date.now());
}

/** Receives 2 gal of the item at the store, returning the received line's id. */
function receive(household: number, itemName: string, store: number): number {
	addNeed(household, { itemName, quantity: 2, unit: 'gal', store, resolution: 'none' }, Date.now());
	const line = lines(household).find((l) => l.itemName === itemName && l.status === 'to_order');
	if (!line) throw new Error(`No line for ${itemName}`);
	markReceived(household, line.id, undefined, Date.now());
	return line.id;
}

// Add again in Grocery History (design 6.4, MEA-295).
describe('Add again', () => {
	it('adds the received line again from its id alone', async () => {
		const milk = receive(householdId, 'Milk', aldi);
		expect(await addAgain({ id: String(milk), resolution: 'none' })).toEqual({
			action: 'again',
			done: true
		});
		expect(lines().filter((l) => l.status === 'to_order')).toMatchObject([
			{ itemName: 'Milk', quantity: 2, unit: 'gal', storeId: aldi }
		]);
	});

	it('asks with the amount the question is about, and takes the answer with its amount', async () => {
		const milk = receive(householdId, 'Milk', aldi);
		await addAgain({ id: String(milk), resolution: 'none' });

		expect(await addAgain({ id: String(milk), resolution: 'none' })).toEqual({
			action: 'again',
			prompt: {
				kind: 'duplicate',
				status: 'to_order',
				itemName: 'Milk',
				amounts: [{ quantity: 2, unit: 'gal' }],
				storeName: 'Aldi',
				suggestedQuantity: 4,
				suggestedUnit: 'gal',
				asked: { quantity: 2, unit: 'gal' }
			}
		});
		const update = { id: String(milk), resolution: 'update', quantity: '3', unit: ' gal ' };
		expect(await addAgain(update)).toEqual({ action: 'again', done: true });
		expect(lines().filter((l) => l.status === 'to_order')).toMatchObject([
			{ quantity: 3, unit: 'gal' }
		]);
	});

	it('refuses an answer without a usable amount, as a message, changing nothing', async () => {
		const milk = receive(householdId, 'Milk', aldi);
		const before = lines();
		for (const [fields, error] of [
			[{ quantity: '0', unit: '' }, 'Enter a quantity above 0'],
			[{ quantity: '2', unit: 'x'.repeat(21) }, 'Keep it under 20 characters']
		] as const) {
			const result = await addAgain({ id: String(milk), resolution: 'add', ...fields });
			expect(result).toMatchObject({ status: 400, data: { action: 'again', error } });
		}
		expect(lines()).toEqual(before);
	});

	it("is not found for another household's line, changing nothing", async () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = receive(other, 'Secret', makeStore(other, 'Target'));
		const thrown = await Promise.resolve(addAgain({ id: String(theirs), resolution: 'none' })).catch(
			(e: unknown) => e
		);
		expect(isHttpError(thrown, 404), String(thrown)).toBe(true);
		expect(lines()).toEqual([]);
		expect(lines(other).map((l) => l.status)).toEqual(['received']);
	});
});
