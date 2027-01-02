import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Place } from '../../places.ts';
import { db } from '../db/index.ts';
import { items } from '../db/schema.ts';
import { STANDARD_ITEMS } from '../standard-items.ts';
import {
	expectHttpError,
	freshDb,
	ingredient,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '../testing.ts';
import { importDishes } from './dishes.ts';
import { addStandardItemsToAllHouseholds } from './households.ts';
import {
	addItem,
	assignAllStandardPlaces,
	createItem,
	createItems,
	findItemByName,
	getItem,
	getOnHand,
	itemsByName,
	listCatalog,
	listConversions,
	listPickerItems,
	setAlwaysHave,
	setDefaultStore,
	setItemArchived,
	setItemMinimum,
	setItemPhoto,
	setItemPlace,
	setItemStock,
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
import { addPartyItem, createPartyList } from './party-lists.ts';
import { addConversion, removeConversion } from './stock.ts';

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

// How much of an item is on hand (design 6.20, MEA-329).
describe("an item's stock", () => {
	/** What Items lists for the item, active or archived, which getOnHand gives too. */
	function stockOf(household: number, itemId: number) {
		const listed = [...listCatalog(household, false, ''), ...listCatalog(household, true, '')];
		const { alwaysHave, stock } = listed.find((item) => item.id === itemId)!;
		expect(getOnHand(household, itemId)).toEqual({ alwaysHave, stock });
		return { alwaysHave, stock };
	}

	it("isn't counted until an amount is set, which can change to any other, none left included", () => {
		const notCounted = { alwaysHave: false, stock: null };
		expect(stockOf(householdId, milk)).toEqual(notCounted);

		for (const stock of [
			{ quantity: 2, unit: 'gal' },
			{ quantity: 0.5, unit: null },
			{ quantity: 0, unit: 'jugs' }
		]) {
			setItemStock(householdId, milk, stock);
			expect(stockOf(householdId, milk)).toEqual({ alwaysHave: false, stock });
		}

		setItemStock(householdId, milk, null);
		expect(stockOf(householdId, milk)).toEqual(notCounted);
	});

	it("goes when the item becomes one they always have, and doesn't come back after", () => {
		setItemStock(householdId, milk, { quantity: 2, unit: 'gal' });
		setAlwaysHave(householdId, milk, true);
		expect(stockOf(householdId, milk)).toEqual({ alwaysHave: true, stock: null });
		setAlwaysHave(householdId, milk, false);
		expect(stockOf(householdId, milk)).toEqual({ alwaysHave: false, stock: null });
	});

	it('ends Always have when set, and stays when Always have is only taken off (MEA-330)', () => {
		const stock = { quantity: 2, unit: 'gal' };
		setAlwaysHave(householdId, milk, true);
		setItemStock(householdId, milk, stock);
		expect(stockOf(householdId, milk)).toEqual({ alwaysHave: false, stock });
		setAlwaysHave(householdId, milk, false);
		expect(stockOf(householdId, milk)).toEqual({ alwaysHave: false, stock });
	});

	it('stays through renaming, archiving and restoring', () => {
		const counted = { alwaysHave: false, stock: { quantity: 2, unit: 'gal' } };
		setItemStock(householdId, milk, counted.stock);
		updateItem(householdId, milk, { name: 'Whole milk', notes: 'Organic' });
		setItemArchived(householdId, milk, true, NOON);
		expect(stockOf(householdId, milk)).toEqual(counted);
		setItemArchived(householdId, milk, false, NOON);
		expect(stockOf(householdId, milk)).toEqual(counted);
	});

	it("is not found for another household's item, which keeps its own", () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Milk', 0).id;
		const counted = { alwaysHave: false, stock: { quantity: 2, unit: 'gal' } };
		setItemStock(other, theirs, counted.stock);

		expectHttpError(() => getOnHand(householdId, theirs), 404);
		expectHttpError(() => setAlwaysHave(householdId, theirs, true), 404);
		expectHttpError(() => setItemStock(householdId, theirs, null), 404);
		expect(stockOf(other, theirs)).toEqual(counted);
	});

	it('is never less than none, a unit without an amount, or on an item they always have', () => {
		const set = (fields: Partial<typeof items.$inferInsert>) => () =>
			db().update(items).set(fields).where(eq(items.id, milk)).run();
		expect(set({ stockQuantity: -0.5 })).toThrow(/CHECK constraint failed: items_stock_quantity/);
		expect(set({ stockUnit: 'gal' })).toThrow(/CHECK constraint failed: items_stock_unit/);
		expect(set({ alwaysHave: true, stockQuantity: 0 })).toThrow(
			/CHECK constraint failed: items_always_have/
		);
	});
});

describe("an item's minimum (MEA-334)", () => {
	const GALLON = { quantity: 1, unit: 'gal' };

	/** What Items lists of the item's minimum and what's on hand, active or archived. */
	function kept(household: number, itemId: number) {
		const listed = [...listCatalog(household, false, ''), ...listCatalog(household, true, '')];
		const { alwaysHave, stock, minimum } = listed.find((item) => item.id === itemId)!;
		return { alwaysHave, stock, minimum };
	}

	/** The unit stored for Milk's minimum, which nothing lists once it has none. */
	function storedUnit() {
		return db().select({ unit: items.minimumUnit }).from(items).where(eq(items.id, milk)).get()!.unit;
	}

	it("is none until it's set, which can change it to any other, and leaves what's on hand", () => {
		const uncounted = { alwaysHave: false, stock: null };
		expect(kept(householdId, milk)).toEqual({ ...uncounted, minimum: null });
		setItemMinimum(householdId, milk, GALLON);
		expect(kept(householdId, milk)).toEqual({ ...uncounted, minimum: GALLON });

		const counted = { alwaysHave: false, stock: { quantity: 3, unit: 'quarts' } };
		setItemStock(householdId, milk, counted.stock);
		expect(kept(householdId, milk)).toEqual({ ...counted, minimum: GALLON });
		setItemMinimum(householdId, milk, { quantity: 2.5, unit: null });
		expect(kept(householdId, milk)).toEqual({ ...counted, minimum: { quantity: 2.5, unit: null } });
	});

	it('goes with its unit when cleared', () => {
		setItemMinimum(householdId, milk, GALLON);
		setItemMinimum(householdId, milk, null);
		expect(kept(householdId, milk)).toEqual({ alwaysHave: false, stock: null, minimum: null });
		expect(storedUnit()).toBeNull();
	});

	it("goes when the item becomes one they always have, and doesn't come back after", () => {
		setItemMinimum(householdId, milk, GALLON);
		setAlwaysHave(householdId, milk, true);
		expect(kept(householdId, milk)).toEqual({ alwaysHave: true, stock: null, minimum: null });
		expect(storedUnit()).toBeNull();
		setAlwaysHave(householdId, milk, false);
		expect(kept(householdId, milk)).toEqual({ alwaysHave: false, stock: null, minimum: null });
	});

	it('ends Always have when set, but not when cleared', () => {
		setAlwaysHave(householdId, milk, true);
		setItemMinimum(householdId, milk, null);
		expect(kept(householdId, milk)).toEqual({ alwaysHave: true, stock: null, minimum: null });
		setItemMinimum(householdId, milk, GALLON);
		expect(kept(householdId, milk)).toEqual({ alwaysHave: false, stock: null, minimum: GALLON });
	});

	it('stays through renaming, archiving and restoring', () => {
		setItemMinimum(householdId, milk, GALLON);
		updateItem(householdId, milk, { name: 'Whole milk', notes: 'Organic' });
		setItemArchived(householdId, milk, true, NOON);
		expect(kept(householdId, milk).minimum).toEqual(GALLON);
		setItemArchived(householdId, milk, false, NOON);
		expect(kept(householdId, milk).minimum).toEqual(GALLON);
	});

	it("is not found for another household's item, which keeps its own", () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Milk', 0).id;
		setItemMinimum(other, theirs, GALLON);
		expectHttpError(() => setItemMinimum(householdId, theirs, null), 404);
		expect(kept(other, theirs).minimum).toEqual(GALLON);
	});
});

describe("an item's place (design 6.21, MEA-341)", () => {
	const place = (name: string) => findItemByName(householdId, name)!.place;

	it('starts as the one for its name, ignoring case, and as none for a name without one', () => {
		expect(createItem(householdId, 'JALAPEÑOS', 0).place).toBe('fridge');
		expect(createItem(householdId, 'Oat milk', 0).place).toBeNull();
	});

	it('starts the same way from Groceries, a recipe, an import and a party list', () => {
		for (const itemName of ['bananas', 'Tahini']) {
			addNeed(
				householdId,
				{ itemName, quantity: 1, unit: null, store: 'none', resolution: 'none' },
				NOON
			);
		}
		const using = (...names: string[]) => ({ ingredients: names.map((name) => ingredient(name)) });
		makeDish(householdId, recipe('Hummus', using('chickpeas', 'Sumac')));
		const tacos = recipe('Tacos', using('ground beef', 'Cotija'));
		importDishes(
			householdId,
			[{ dishId: null, input: tacos }],
			itemsByName(householdId),
			NOON
		);
		const party = createPartyList(householdId, 'Birthday', NOON);
		for (const itemName of ['napkins', 'Balloons']) {
			addPartyItem(householdId, party, { itemName, quantity: 1, unit: null }, NOON);
		}

		expect(['bananas', 'chickpeas', 'ground beef', 'napkins'].map(place)).toEqual([
			'cupboard',
			'cupboard',
			'freezer',
			'household_supplies'
		]);
		expect(['Tahini', 'Sumac', 'Cotija', 'Balloons'].map(place)).toEqual([null, null, null, null]);
	});

	it('changes to any other, and stays through renaming, archiving and restoring', () => {
		setItemPlace(householdId, milk, 'freezer');
		// Even to a name with a place of its own.
		updateItem(householdId, milk, { name: 'Salt', notes: null });
		setItemArchived(householdId, milk, true, NOON);
		expect(listCatalog(householdId, true, '')).toMatchObject([{ id: milk, place: 'freezer' }]);
		setItemArchived(householdId, milk, false, NOON);
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Salt', place: 'freezer' });
	});

	it("is not found for another household's item, which keeps its own", () => {
		const other = makeHousehold(TZ).householdId;
		const theirs = createItem(other, 'Milk', 0).id;
		expectHttpError(() => setItemPlace(householdId, theirs, 'freezer'), 404);
		expect(getItem(other, theirs).place).toBe('fridge');
	});

	// Items from before places, and ones the version a deploy replaces adds (4.4), have none.
	describe('assignAllStandardPlaces', () => {
		it("gives every household's items without one the one for their names, archived or not", () => {
			createItem(householdId, 'JALAPEÑOS', 0);
			createItem(householdId, 'Oat milk', 0);
			setItemArchived(householdId, milk, true, NOON);
			const other = makeHousehold(TZ).householdId;
			const theirs = createItem(other, 'Salt', 0).id;
			db().update(items).set({ place: null }).run();

			assignAllStandardPlaces();

			expect(['Milk', 'JALAPEÑOS', 'Oat milk'].map(place)).toEqual(['fridge', 'fridge', null]);
			expect(getItem(other, theirs).place).toBe('spices');
		});

		it('changes no place an item has', () => {
			setItemPlace(householdId, milk, 'freezer');
			// One renamed to a name that's kept somewhere else.
			const oatMilk = createItem(householdId, 'Oat milk', 0).id;
			setItemPlace(householdId, oatMilk, 'fridge');
			updateItem(householdId, oatMilk, { name: 'Coffee', notes: null });

			assignAllStandardPlaces();

			expect(['Milk', 'Coffee'].map(place)).toEqual(['freezer', 'fridge']);
		});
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
	it('adds an item with its notes, place and image to the catalog, and nothing else', () => {
		const kiwis = { name: 'Kiwis', notes: 'Gold', place: 'fridge', photoKey: KEY } as const;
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

	it('keeps the place it was given, or without one starts in the one for its name (6.21)', () => {
		const add = (name: string, place: Place | null) => {
			addItem(householdId, { name, notes: null, place, photoKey: null }, NOON);
			return findItemByName(householdId, name)!.place;
		};
		expect(add('Butter', 'freezer')).toBe('freezer');
		expect(add('Bananas', null)).toBe('cupboard');
		expect(add('Kiwis', null)).toBeNull();
	});

	it('refuses a name an item has, ignoring case, archived ones included', () => {
		setItemArchived(householdId, milk, true, NOON);
		createItem(householdId, 'Éclairs', 0);
		const named = (name: string) => ({ name, notes: 'Taken', place: null, photoKey: KEY });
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

	it('is changed by a new name, even in case only, notes, a place, an image, a store, an amount on hand, a minimum, Always have or a conversion', () => {
		const changed = [
			'All-Purpose Flour',
			'Apples',
			'Bananas',
			'Carrots',
			'Celery',
			'Eggs',
			'Garlic',
			'Kale',
			'Limes',
			'Mushrooms',
			'Spinach'
		];
		// The standard image check's images (6.14) don't change them.
		setStandardImage(householdId, id('Kale'), KEY, NOON);
		setStandardImage(householdId, id('Spinach'), OTHER_KEY, NOON);
		setStandardImage(householdId, id('Lemons'), 'a'.repeat(32), NOON);
		// Nor does having no place, as one the version a deploy replaces added has none (6.21).
		db().update(items).set({ place: null }).where(eq(items.id, id('Lemons'))).run();
		expect(unused()).toEqual(expect.arrayContaining([...changed, 'Lemons']));

		updateItem(householdId, id('Apples'), { name: 'apples', notes: null });
		updateItem(householdId, id('Bananas'), { name: 'Bananas', notes: 'Organic' });
		setItemPlace(householdId, id('Mushrooms'), 'cupboard');
		setDefaultStore(householdId, id('Carrots'), makeStore(householdId, 'Aldi'));
		setAlwaysHave(householdId, id('Celery'), true);
		// None left is an amount too.
		setItemStock(householdId, id('Limes'), { quantity: 0, unit: null });
		setItemMinimum(householdId, id('Eggs'), { quantity: 6, unit: null });
		const cup = { quantity: 1, unit: 'cup', equalsQuantity: 4.25, equalsUnit: 'oz' };
		addConversion(householdId, id('All-Purpose Flour'), cup);
		// An image given before the check, one in place of the check's, and none in place of it.
		setItemPhoto(householdId, id('Garlic'), 'b'.repeat(32));
		setItemPhoto(householdId, id('Kale'), 'c'.repeat(32));
		setItemPhoto(householdId, id('Spinach'), null);

		const names = unused();
		expect(names).toContain('Lemons');
		expect(names.filter((name) => [...changed, 'apples'].includes(name))).toEqual([]);

		// Back as the household got it, it's unused again.
		updateItem(householdId, id('Bananas'), { name: 'Bananas', notes: null });
		setItemPlace(householdId, id('Mushrooms'), 'fridge');
		setAlwaysHave(householdId, id('Celery'), false);
		setItemStock(householdId, id('Limes'), null);
		setItemMinimum(householdId, id('Eggs'), null);
		removeConversion(householdId, listConversions(householdId)[0]!.id);
		expect(unused()).toEqual(
			expect.arrayContaining([
				'All-Purpose Flour',
				'Bananas',
				'Celery',
				'Eggs',
				'Limes',
				'Mushrooms'
			])
		);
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
