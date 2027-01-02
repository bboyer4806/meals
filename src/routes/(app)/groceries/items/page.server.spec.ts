import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '#lib/server/config.ts';
import { addStandardItemsToAllHouseholds } from '#lib/server/data/households.ts';
import {
	createItem,
	findItemByName,
	setItemArchived,
	setItemStock,
	updateItem
} from '#lib/server/data/items.ts';
import { changeStock } from '#lib/server/data/stock.ts';
import { STANDARD_ITEMS } from '#lib/server/standard-items.ts';
import {
	TEST_ENV,
	expectHttpError,
	freshDb,
	makeHousehold,
	servePages
} from '#lib/server/testing.ts';
import { actions, load } from './+page.server.ts';

const NOW = Date.UTC(2026, 11, 20, 18, 0);
const LINK = 'https://shop.example/milk.png';
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
const NO_IMAGE =
	"Couldn't get an image from that link. Use the image's own link, not the page it's on.";

let dataDir: string;
let householdId: number;
let userId: number;

beforeEach(() => {
	freshDb();
	({ householdId, userId } = makeHousehold());
	dataDir = mkdtempSync(join(tmpdir(), 'meals-items-page-'));
	loadConfig({ ...TEST_ENV, DATA_DIR: dataDir });
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	vi.restoreAllMocks();
});

type ActionName = keyof typeof actions;

/** Runs the action with this form as the household's member, or as nobody. */
function run(action: ActionName, form: FormData, as: 'member' | 'nobody' = 'member') {
	const request = new Request(`http://localhost/groceries/items?/${action}`, {
		method: 'POST',
		body: form
	});
	const member = { id: userId, householdId, email: 'pat@example.com', name: 'Pat', isAdmin: false };
	const event = { locals: { user: as === 'member' ? member : null }, request };
	return actions[action](event as unknown as Parameters<(typeof actions)[ActionName]>[0]);
}

function linkForm(link: string): FormData {
	const form = new FormData();
	form.set('link', link);
	return form;
}

describe('the image action', () => {
	it('gives the image a link points at, and saves nothing', async () => {
		servePages({ [LINK]: { status: 200, body: Buffer.from(PNG) } });
		const result = await run('image', linkForm(`  ${LINK} `));
		expect(result).toEqual({ action: 'image', image: new Uint8Array(PNG) });
	});

	it("says so when the link can't be opened or isn't to an image", async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		servePages({
			[LINK]: { status: 404 },
			'https://shop.example/milk': { status: 200, body: '<!doctype html><title>Milk</title>' }
		});
		for (const link of [LINK, 'https://shop.example/milk', 'http://127.0.0.1/milk.png']) {
			const result = await run('image', linkForm(link));
			expect(result, link).toMatchObject({
				status: 400,
				data: { action: 'image', error: NO_IMAGE }
			});
		}
		expect(logged).toHaveBeenCalledTimes(3);
	});

	it('takes only an http or https link of up to 2000 characters', async () => {
		const requested = servePages({});
		const http = { action: 'image', error: 'Enter a link that starts with http:// or https://' };
		for (const link of ['', 'shop.example/milk.png', 'ftp://shop.example/milk.png']) {
			expect(await run('image', linkForm(link)), link).toMatchObject({ status: 400, data: http });
		}
		const long = `https://shop.example/${'a'.repeat(1980)}`;
		expect(await run('image', linkForm(long))).toMatchObject({
			status: 400,
			data: { action: 'image', error: 'Keep the link under 2000 characters' }
		});
		expect(requested).toEqual([]);
	});

	it('sends someone who is not signed in to sign in, without fetching', async () => {
		const requested = servePages({});
		const thrown = await Promise.resolve()
			.then(() => run('image', linkForm(LINK), 'nobody'))
			.catch((e: unknown) => e);
		expect(isRedirect(thrown) && thrown.location).toBe('/login');
		expect(requested).toEqual([]);
	});
});

describe('the update action', () => {
	it("saves the item's name, notes, place, amount on hand and minimum for the signed-in household only", async () => {
		const milk = createItem(householdId, 'Milk', 0).id;
		const form = new FormData();
		form.set('id', String(milk));
		form.set('name', 'Whole milk');
		form.set('notes', 'Organic');
		form.set('openedPlace', 'fridge');
		form.set('place', 'freezer');
		form.set('openedAlwaysHave', '');
		form.set('openedStockQuantity', '');
		form.set('openedStockUnit', '');
		form.set('openedMinimumQuantity', '');
		form.set('openedMinimumUnit', '');
		form.set('stockQuantity', '2');
		form.set('stockUnit', 'gal');
		form.set('minimumQuantity', '4');
		form.set('minimumUnit', 'quarts');
		expect(await run('update', form)).toEqual({ action: 'item' });
		expect(open('').items).toMatchObject([
			{
				name: 'Whole milk',
				notes: 'Organic',
				place: 'freezer',
				stock: { quantity: 2, unit: 'gal' },
				minimum: { quantity: 4, unit: 'quarts' }
			}
		]);

		const other = makeHousehold().householdId;
		form.set('id', String(createItem(other, 'Eggs', 0).id));
		const thrown = await Promise.resolve(run('update', form)).catch((e: unknown) => e);
		expect(isHttpError(thrown, 404), String(thrown)).toBe(true);
	});
});

// How an item's units convert (design 6.20, MEA-331).
describe('conversions', () => {
	let flour: number;

	beforeEach(() => {
		flour = createItem(householdId, 'Flour', 0).id;
		setItemStock(householdId, flour, { quantity: 3, unit: 'cups' });
		changeStock(householdId, flour, { quantity: 5, unit: 'lb' });
	});

	/** 1 cup = 4.25 oz for the item, with `changes`. */
	function conversionForm(changes: Record<string, string> = {}): FormData {
		const fields = {
			id: String(flour),
			quantity: '1',
			unit: 'cup',
			equalsQuantity: '4.25',
			equalsUnit: 'oz',
			...changes
		};
		const form = new FormData();
		for (const [name, value] of Object.entries(fields)) form.set(name, value);
		return form;
	}

	it("answers the item's question, which adds what was waiting", async () => {
		expect(open('').items).toMatchObject([{ question: { unit: 'lb', adds: 5, takes: 0 } }]);
		expect(await run('answer', conversionForm())).toEqual({
			action: 'answer',
			message: 'Flour: 21.82 cups on hand.'
		});
		expect(open('').items).toMatchObject([
			{
				stock: { quantity: 21.823529412, unit: 'cups' },
				conversions: [{ quantity: 1, unit: 'cup', equalsQuantity: 4.25, equalsUnit: 'oz' }],
				question: null
			}
		]);
	});

	it('adds and removes a conversion from the sheet, where a unit left out is a count', async () => {
		const bag = conversionForm({ unit: ' ', equalsQuantity: '5', equalsUnit: ' lb ' });
		expect(await run('addConversion', bag)).toEqual({ action: 'conversion' });
		const [item] = open('').items;
		expect(item).toMatchObject({
			conversions: [{ quantity: 1, unit: null, equalsQuantity: 5, equalsUnit: 'lb' }],
			question: { unit: 'lb' }
		});
		const removed = new FormData();
		removed.set('id', String(item!.conversions[0]!.id));
		expect(await run('removeConversion', removed)).toEqual({ action: 'conversion' });
		expect(open('').items).toMatchObject([{ conversions: [], question: { unit: 'lb' } }]);
	});

	it("says what's wrong with a conversion, and saves nothing", async () => {
		const wrong: [changes: Record<string, string>, error: string][] = [
			[{ quantity: '' }, 'Enter a quantity above 0'],
			[{ equalsQuantity: '0' }, 'Enter a quantity above 0'],
			[{ quantity: '10001' }, 'Enter a smaller quantity'],
			[{ equalsUnit: 'x'.repeat(21) }, 'Keep it under 20 characters'],
			[{ equalsUnit: 'quarts' }, 'Meals already converts between those units']
		];
		for (const [changes, error] of wrong) {
			expect(await run('answer', conversionForm(changes)), error).toMatchObject({
				status: 400,
				data: { action: 'answer', error }
			});
			expect(await run('addConversion', conversionForm(changes)), error).toMatchObject({
				status: 400,
				data: { action: 'conversion', error }
			});
		}
		expect(await run('answer', conversionForm({ equalsUnit: 'g' }))).toMatchObject({
			status: 400,
			data: { action: 'answer', error: "That doesn't say how to convert lb to cups" }
		});
		expect(open('').items).toMatchObject([
			{ stock: { quantity: 3 }, conversions: [], question: { adds: 5 } }
		]);
	});

	it("is only for the signed-in household's items", async () => {
		const other = makeHousehold();
		const theirs = createItem(other.householdId, 'Flour', 0).id;
		for (const action of ['answer', 'addConversion'] as const) {
			const form = conversionForm({ id: String(theirs) });
			const thrown = await Promise.resolve(run(action, form)).catch((e: unknown) => e);
			expect(isHttpError(thrown, 404), String(thrown)).toBe(true);
			const nobody = await Promise.resolve()
				.then(() => run(action, conversionForm(), 'nobody'))
				.catch((e: unknown) => e);
			expect(isRedirect(nobody) && nobody.location).toBe('/login');
		}
		expect(open('', other).items).toMatchObject([{ conversions: [] }]);
		expect(open('').items).toMatchObject([{ conversions: [] }]);
	});
});

/** Loads Items with the query as a member of the household. */
function open(query: string, member = { householdId, userId }) {
	const url = new URL(`http://localhost/groceries/items${query}`);
	const user = { id: member.userId, email: 'pat@example.com', name: 'Pat', isAdmin: false };
	const locals = { user: { ...user, householdId: member.householdId } };
	return load({ locals, url } as unknown as Parameters<typeof load>[0]);
}

const ids = (items: { id: number }[]) => items.map((item) => item.id);
const names = (items: { name: string }[]) => items.map((item) => item.name);

// The standard items the household hasn't used or changed wait under More items (design 7,
// Items).
describe('the lists', () => {
	beforeEach(() => {
		for (const name of ['Dish soap', 'Eggs']) createItem(householdId, name, 0);
		addStandardItemsToAllHouseholds(NOW);
		updateItem(householdId, findItemByName(householdId, 'Apples')!.id, {
			name: 'Apples',
			notes: 'Honeycrisp'
		});
	});

	it("lists the household's items first, and the rest under More items, each once by name", () => {
		const { items, moreItems } = open('');
		// Dish soap and Eggs, its own from before, keep the standard items' names (6.13).
		expect(names(items)).toEqual(['Apples', 'Dish soap', 'Eggs']);
		const rest = STANDARD_ITEMS.filter((name) => !['Apples', 'Dish Soap', 'Eggs'].includes(name));
		expect(names(moreItems)).toEqual(rest.toSorted((a, b) => a.localeCompare(b)));
	});

	it('lists every item a search finds together, by name', () => {
		expect(open('?q=APPLE')).toMatchObject({ search: 'APPLE', moreItems: [] });
		expect(names(open('?q=APPLE').items)).toEqual([
			'Apple Cider Vinegar',
			'Apple Juice',
			'Apples',
			'Applesauce',
			'Applesauce Pouches',
			'Canned Pineapple',
			'Pineapple'
		]);
	});

	it('lists the archived items together, standard ones the household never used included', () => {
		for (const name of ['Eggs', 'Kale']) {
			setItemArchived(householdId, findItemByName(householdId, name)!.id, true, NOW);
		}
		expect(open('?archived=1')).toMatchObject({ archived: true, moreItems: [] });
		expect(names(open('?archived=1').items)).toEqual(['Eggs', 'Kale']);
	});

	it('opens the sheet of an item under More items from a link to it', () => {
		const kale = findItemByName(householdId, 'Kale')!.id;
		const opened = open(`?item=${kale}`);
		expect(opened.openedId).toBe(kale);
		expect(ids(opened.moreItems)).toContain(kale);
	});
});

// A link to one item, such as from Reports (design 7, Items).
describe('a link to an item', () => {
	it('opens its sheet in the list it is in now, archived or not', () => {
		const milk = createItem(householdId, 'Milk', 0).id;
		const saffron = createItem(householdId, 'Saffron', 0).id;
		setItemArchived(householdId, saffron, true, 0);

		const active = open(`?item=${milk}`);
		expect(active).toMatchObject({ archived: false, openedId: milk });
		expect(ids(active.items)).toEqual([milk]);

		const archived = open(`?item=${saffron}`);
		expect(archived).toMatchObject({ archived: true, openedId: saffron });
		expect(ids(archived.items)).toEqual([saffron]);

		// Whichever list the link asks for.
		expect(open(`?archived=1&item=${milk}`)).toMatchObject({ archived: false, openedId: milk });
	});

	it('opens nothing without one', () => {
		createItem(householdId, 'Milk', 0);
		expect(open('').openedId).toBeNull();
		expect(open('?archived=1').openedId).toBeNull();
	});

	it("is not found for another household's item, or a link that isn't to an item", () => {
		const theirs = createItem(makeHousehold().householdId, 'Milk', 0).id;
		for (const query of [`?item=${theirs}`, '?item=99999', '?item=0', '?item=abc', '?item=']) {
			expectHttpError(() => open(query), 404);
		}
	});
});
