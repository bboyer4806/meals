import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { items } from '../db/schema.ts';
import { STANDARD_ITEMS } from '../standard-items.ts';
import { expectHttpError, freshDb, makeHousehold, makeStore } from '../testing.ts';
import { addStandardItemsToAllHouseholds } from './households.ts';
import {
	addItem,
	createItem,
	createItems,
	findItemByName,
	getItem,
	itemsByName,
	listCatalog,
	listPickerItems,
	setDefaultStore,
	setItemArchived,
	setItemPhoto,
	setStandardImage,
	updateItem
} from './items.ts';
import {
	addNeed,
	deleteLine,
	listActiveLines,
	listHistory,
	markOrdered,
	markReceived
} from './needs.ts';

const TZ = 'America/Chicago';
// Sat 2026-10-03 12:00 in Chicago.
const NOON = Date.UTC(2026, 9, 3, 17, 0);
const KEY = '0123456789abcdef0123456789abcdef';
const OTHER_KEY = 'fedcba9876543210fedcba9876543210';

let householdId: number;
let milk: number;

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold(TZ));
	milk = createItem(householdId, 'Milk', 0).id;
});

describe('setItemPhoto', () => {
	it('sets, replaces and clears the image, giving the key it replaced', () => {
		expect(getItem(householdId, milk).photoKey).toBeNull();

		expect(setItemPhoto(householdId, milk, KEY)).toBeNull();
		expect(getItem(householdId, milk).photoKey).toBe(KEY);

		expect(setItemPhoto(householdId, milk, OTHER_KEY)).toBe(KEY);
		expect(getItem(householdId, milk).photoKey).toBe(OTHER_KEY);

		expect(setItemPhoto(householdId, milk, null)).toBe(OTHER_KEY);
		expect(getItem(householdId, milk).photoKey).toBeNull();
	});

	it("gives no key when the image doesn't change", () => {
		expect(setItemPhoto(householdId, milk, null)).toBeNull();
		setItemPhoto(householdId, milk, KEY);
		expect(setItemPhoto(householdId, milk, KEY)).toBeNull();
		expect(getItem(householdId, milk).photoKey).toBe(KEY);
	});

	it("is not found for another household's item, which keeps its image", () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Milk', 0).id;
		setItemPhoto(other, theirs, KEY);

		expectHttpError(() => setItemPhoto(householdId, theirs, OTHER_KEY), 404);
		expectHttpError(() => setItemPhoto(householdId, theirs, null), 404);
		expect(getItem(other, theirs).photoKey).toBe(KEY);
	});

	it("gives each item an image of its own: another item's key is refused", () => {
		const eggs = createItem(householdId, 'Eggs', 0).id;
		setItemPhoto(householdId, milk, KEY);
		expect(() => setItemPhoto(householdId, eggs, KEY)).toThrow(/UNIQUE constraint failed/);
		expect(getItem(householdId, eggs).photoKey).toBeNull();
	});
});

describe("an item's image", () => {
	beforeEach(() => {
		setItemPhoto(householdId, milk, KEY);
	});

	it('stays through renaming, archiving and restoring', () => {
		expect(updateItem(householdId, milk, { name: 'Whole milk', notes: '1 gal' })).toEqual({
			kind: 'saved'
		});
		setItemArchived(householdId, milk, true, NOON);
		expect(listCatalog(householdId, true, '')).toMatchObject([{ id: milk, photoKey: KEY }]);
		setItemArchived(householdId, milk, false, NOON);
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Whole milk', photoKey: KEY });
	});

	it('comes with the item in Items, the suggestions, the list and History', () => {
		createItem(householdId, 'Eggs', 0);
		const walmart = makeStore(householdId, 'Walmart');
		addNeed(
			householdId,
			{ itemName: 'Milk', quantity: 1, unit: null, store: walmart, resolution: 'none' },
			NOON
		);
		addNeed(
			householdId,
			{ itemName: 'Eggs', quantity: 1, unit: null, store: walmart, resolution: 'none' },
			NOON
		);

		const byName = <T extends { photoKey: string | null }>(list: T[], name: (row: T) => string) =>
			Object.fromEntries(list.map((row) => [name(row), row.photoKey]));
		const images = { Milk: KEY, Eggs: null };
		expect(byName(listCatalog(householdId, false, ''), (item) => item.name)).toEqual(images);
		expect(byName(listPickerItems(householdId), (item) => item.name)).toEqual(images);

		const lines = listActiveLines(householdId, TZ, NOON);
		const lineImages = Object.fromEntries(lines.map((l) => [l.itemName, l.itemPhotoKey]));
		expect(lineImages).toEqual(images);

		for (const line of lines) markReceived(householdId, line.id, walmart, NOON);
		const history = listHistory(householdId, '', 10);
		expect(Object.fromEntries(history.map((l) => [l.itemName, l.itemPhotoKey]))).toEqual(images);
	});
});

describe("another household's item", () => {
	it("can't be edited, archived or restored, and stays as it was (4.5)", () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Eggs', 0).id;

		const changes = { name: 'Brown eggs', notes: 'Dozen' };
		expectHttpError(() => updateItem(householdId, theirs, changes), 404);
		expectHttpError(() => setItemArchived(householdId, theirs, true, NOON), 404);
		expect(getItem(other, theirs)).toMatchObject({ name: 'Eggs', notes: null, archivedAt: null });

		setItemArchived(other, theirs, true, NOON);
		expectHttpError(() => setItemArchived(householdId, theirs, false, NOON), 404);
		expect(getItem(other, theirs).archivedAt).toBe(NOON);
	});
});

// An item an AI assistant proposes (design 6.17, MEA-279).
describe('addItem', () => {
	it('adds an item with its notes and image to the catalog, and nothing else', () => {
		const kiwis = { name: 'Kiwis', notes: 'Gold', photoKey: KEY };
		expect(addItem(householdId, kiwis, NOON)).toEqual({ kind: 'saved' });
		expect(findItemByName(householdId, 'kiwis')).toEqual({
			id: expect.any(Number),
			...kiwis,
			defaultStoreId: null,
			archivedAt: null
		});
		expect(listCatalog(householdId, false, 'kiwi')).toMatchObject([
			{ ...kiwis, lastBoughtAt: null }
		]);
		expect(listActiveLines(householdId, TZ, NOON)).toEqual([]);
	});

	it('refuses a name an item has, ignoring case, archived ones included', () => {
		setItemArchived(householdId, milk, true, NOON);
		createItem(householdId, 'Éclairs', 0);
		const named = (name: string) => ({ name, notes: 'Taken', photoKey: KEY });
		expect(addItem(householdId, named('MILK'), NOON)).toEqual({ kind: 'taken', archived: true });
		expect(addItem(householdId, named('éclairs'), NOON)).toEqual({ kind: 'taken', archived: false });
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Milk', notes: null, photoKey: null });
		expect(listCatalog(householdId, false, '').map((item) => item.name)).toEqual(['Éclairs']);

		// Another household's names are its own.
		const other = makeHousehold(TZ).householdId;
		expect(addItem(other, named('Milk'), NOON)).toEqual({ kind: 'saved' });
	});
});

describe('the Items page', () => {
	it("sorts by name ignoring case, so Éclairs sorts with the E's (MEA-88)", () => {
		for (const name of ['Zucchini', 'Éclairs', 'apples', 'Eggs']) createItem(householdId, name, 0);
		expect(listCatalog(householdId, false, '').map((item) => item.name)).toEqual([
			'apples',
			'Éclairs',
			'Eggs',
			'Milk',
			'Zucchini'
		]);
	});
});

// Items lists the standard items a household hasn't used or changed under More items (design
// 6.13, 7).
describe('an unused standard item', () => {
	const LATER = NOON + 60_000;

	// The household gets the standard items but Milk, which it made itself before they came.
	beforeEach(() => addStandardItemsToAllHouseholds(NOON));

	const id = (name: string) => findItemByName(householdId, name)!.id;

	/** The active items Items lists under More items, by name. */
	const unused = () =>
		listCatalog(householdId, false, '')
			.filter((item) => item.unusedStandard)
			.map((item) => item.name);

	/** Adds a line for the item to the list, and gives its id. */
	function addLine(name: string): number {
		addNeed(
			householdId,
			{ itemName: name, quantity: 1, unit: null, store: 'none', resolution: 'none' },
			LATER
		);
		return listActiveLines(householdId, TZ, LATER).find((line) => line.itemName === name)!.id;
	}

	it('is each standard item the household got, as it got it, and no item it made', () => {
		createItem(householdId, 'Oat milk', LATER);
		const others = STANDARD_ITEMS.filter((name) => name !== 'Milk');
		expect(unused()).toEqual(others.toSorted((a, b) => a.localeCompare(b)));

		// Another household's standard items are its own.
		const other = makeHousehold(TZ).householdId;
		addStandardItemsToAllHouseholds(LATER);
		expect(listCatalog(other, false, '').filter((item) => item.unusedStandard)).toHaveLength(288);
		expect(unused()).toHaveLength(287);
	});

	it("is used once it's on the grocery list, ordered or bought (6.3)", () => {
		const walmart = makeStore(householdId, 'Walmart');
		// Taken off the list before it was ordered, it's as the household got it again.
		deleteLine(householdId, addLine('Apples'));
		expect(unused()).toContain('Apples');
		// Ordered, it keeps the store when its line is gone.
		const bananas = addLine('Bananas');
		expect(unused()).not.toContain('Bananas');
		markOrdered(householdId, bananas, walmart, LATER);
		deleteLine(householdId, bananas);
		markReceived(householdId, addLine('Carrots'), walmart, LATER);
		expect(unused().filter((name) => ['Bananas', 'Carrots'].includes(name))).toEqual([]);
	});

	it('is changed by a new name, even in case only, notes, an image, a store or Always have', () => {
		const changed = ['Apples', 'Bananas', 'Carrots', 'Celery', 'Garlic', 'Kale', 'Spinach'];
		// The standard image check's images (6.14) don't change them.
		setStandardImage(householdId, id('Kale'), KEY, NOON);
		setStandardImage(householdId, id('Spinach'), OTHER_KEY, NOON);
		setStandardImage(householdId, id('Lemons'), 'a'.repeat(32), NOON);
		expect(unused()).toEqual(expect.arrayContaining([...changed, 'Lemons']));

		updateItem(householdId, id('Apples'), { name: 'apples', notes: null });
		updateItem(householdId, id('Bananas'), { name: 'Bananas', notes: 'Organic' });
		setDefaultStore(householdId, id('Carrots'), makeStore(householdId, 'Aldi'));
		db().update(items).set({ alwaysHave: true }).where(eq(items.id, id('Celery'))).run();
		// An image given before the check, one in place of the check's, and none in place of it.
		setItemPhoto(householdId, id('Garlic'), 'b'.repeat(32));
		setItemPhoto(householdId, id('Kale'), 'c'.repeat(32));
		setItemPhoto(householdId, id('Spinach'), null);

		const names = unused();
		expect(names).toContain('Lemons');
		expect(names.filter((name) => [...changed, 'apples'].includes(name))).toEqual([]);

		// Back as the household got it, it's unused again.
		updateItem(householdId, id('Bananas'), { name: 'Bananas', notes: null });
		expect(unused()).toContain('Bananas');
	});

	it('stays unused through archiving and restoring, and is listed with the archived items', () => {
		setItemArchived(householdId, id('Kale'), true, LATER);
		expect(unused()).not.toContain('Kale');
		expect(listCatalog(householdId, true, '')).toMatchObject([{ name: 'Kale' }]);
		setItemArchived(householdId, id('Kale'), false, LATER);
		expect(unused()).toContain('Kale');
	});
});

// Import recipes looks up and adds many items at once (design 7, MEA-89).
describe('many items at once', () => {
	it('adds as many as one statement takes, and more', () => {
		const names = Array.from({ length: 2_500 }, (_, index) => `Item ${index + 1}`);
		const added = createItems(householdId, names, NOON);
		expect(added.map((item) => item.name).sort()).toEqual(names.toSorted());
		const byName = itemsByName(householdId);
		expect(byName.size).toBe(2_501);
		expect(added.map((item) => byName.get(item.name.toLowerCase()))).toEqual(added);
	});

	it('looks them up by name as findItemByName does, archived ones included', () => {
		const [jalapenos, salt] = createItems(householdId, ['Jalapeños', 'Salt'], NOON);
		if (!jalapenos || !salt) throw new Error('Expected two items');
		setItemArchived(householdId, salt.id, true, NOON);
		createItem(makeHousehold(TZ).householdId, 'Pepper', 0);
		const byName = itemsByName(householdId);
		expect([...byName.keys()].sort()).toEqual(['jalapeños', 'milk', 'salt']);
		expect(byName.get('jalapeños')).toEqual(jalapenos);
		expect(byName.get('salt')).toEqual(findItemByName(householdId, 'SALT'));
		expect(byName.get('salt')?.archivedAt).toBe(NOON);
	});
});
