import { isHttpError } from '@sveltejs/kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { takeOffPastDinners } from '../data/dinner-stock.ts';
import { clearDinner, getDay } from '../data/dinners.ts';
import { findDishByName, getDish } from '../data/dishes.ts';
import { getHousehold } from '../data/households.ts';
import {
	createItem,
	findItemByName,
	getItem,
	getOnHand,
	listCatalog,
	setAlwaysHave,
	setItemArchived,
	setItemPhoto,
	setItemStock
} from '../data/items.ts';
import { addNeed, getLine, listActiveLines, markReceived } from '../data/needs.ts';
import {
	addRequest,
	addRestaurantRequest,
	listCompletedRequests,
	listRequests
} from '../data/requests.ts';
import { addConversion, changeStock } from '../data/stock.ts';
import { getStore, listStores } from '../data/stores.ts';
import { db, transaction } from '../db/index.ts';
import { dishes, groceryNeeds } from '../db/schema.ts';
import {
	expectHttpError,
	freshDb,
	ingredient,
	makeDinner,
	makeDish,
	makeHousehold,
	makeStore,
	recipe
} from '../testing.ts';
import { changeSchema, planChange } from './operations.ts';

beforeEach(freshDb);

// The image an image change's link led to, as proposing stores it (prepareChange).
const STORED = 'abcdef0123456789abcdef0123456789';

function plan(input: unknown, now: number) {
	const change = changeSchema.parse(input);
	if (change.operation === 'create_item') {
		return planChange({ ...change, photoKey: change.imageUrl === null ? null : STORED }, now);
	}
	return planChange('imageUrl' in change ? { ...change, photoKey: STORED } : change, now);
}

/** Looks the change up and makes it, as approving a proposal does. */
function make(input: unknown, now = 1000) {
	const planned = plan(input, now);
	transaction(() => planned.apply(now));
	return planned;
}

/** Why the data layer refused to make the change. */
function refusal(input: unknown): string {
	try {
		make(input);
	} catch (e) {
		if (isHttpError(e)) return e.body.message;
		throw e;
	}
	throw new Error('The change was made');
}

function problems(input: unknown): string[] {
	return changeSchema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];
}

const PANCAKES = {
	name: 'Pancakes',
	servings: 4,
	prepMinutes: 10,
	cookMinutes: 15,
	tags: ['Breakfast', 'breakfast', 'Sweet'],
	ingredients: [
		{ section: null, amount: '1 1/2', unit: 'cups', item: 'Flour', prepNote: 'sifted' },
		{ section: 'Topping', amount: null, unit: null, item: 'Maple syrup', prepNote: null }
	],
	steps: 'Mix\nCook',
	notes: null,
	source: null,
	calories: 250,
	proteinG: null,
	carbsG: null,
	fatG: null
};

describe('households', () => {
	it('changes the settings with the settings form’s rules', () => {
		const { householdId } = makeHousehold();
		const before = getHousehold(householdId).name;
		const change = {
			operation: 'update_household',
			householdId,
			name: '  The   Smiths ',
			defaultServings: 3,
			// Saved by its canonical name, America/New_York (section 5, MEA-272).
			timeZone: 'us/eastern'
		};
		expect(make(change)).toMatchObject({
			title: "Change the household's settings",
			householdName: before,
			record: `Household ${householdId}`,
			current: [
				{ name: 'Name', value: before },
				{ name: 'Usual servings', value: '4' },
				{ name: 'Time zone', value: 'America/Chicago' }
			],
			proposed: [
				{ name: 'Name', value: 'The Smiths' },
				{ name: 'Usual servings', value: '3' },
				{ name: 'Time zone', value: 'America/New_York' }
			]
		});
		expect(getHousehold(householdId)).toMatchObject({
			name: 'The Smiths',
			defaultServings: 3,
			timeZone: 'America/New_York'
		});
		expect(problems({ ...change, timeZone: 'Mars/Base' })).toEqual(['Pick a time zone']);
		expect(problems({ ...change, defaultServings: 51 })).toEqual(['Enter 50 servings or fewer']);
	});

	it("says so for a household that isn't there", () => {
		const change = { operation: 'create_store', householdId: 999, name: 'Aldi' };
		expect(refusal(change)).toBe("Household 999 wasn't found");
	});
});

describe('stores and items', () => {
	it('adds, renames, archives and restores stores, with names unique as on Household', () => {
		const { householdId } = makeHousehold();
		make({ operation: 'create_store', householdId, name: 'Costco' });
		const [costco] = listStores(householdId);
		expect(refusal({ operation: 'create_store', householdId, name: 'costco' })).toBe(
			'A store is already called costco.'
		);
		const renamed = make({ operation: 'rename_store', householdId, storeId: costco!.id, name: 'Aldi' });
		expect(renamed.current).toEqual([
			{ name: 'Name', value: 'Costco' },
			{ name: 'Status', value: 'Active' }
		]);
		make({ operation: 'set_store_archived', householdId, storeId: costco!.id, archived: true });
		expect(getStore(householdId, costco!.id)).toMatchObject({ name: 'Aldi', archivedAt: 1000 });
		expect(refusal({ operation: 'create_store', householdId, name: 'Aldi' })).toBe(
			'An archived store is already called Aldi. Restore it instead.'
		);
		make({ operation: 'set_store_archived', householdId, storeId: costco!.id, archived: false });
		expect(getStore(householdId, costco!.id).archivedAt).toBeNull();
	});

	it('changes and archives items, with names unique as on Items', () => {
		const { householdId } = makeHousehold();
		const milk = createItem(householdId, 'Milk', 0);
		createItem(householdId, 'Eggs', 0);
		const change = { operation: 'update_item', householdId, itemId: milk.id, place: 'fridge' };
		make({ ...change, name: 'Whole milk', notes: ' Organic ' });
		expect(getItem(householdId, milk.id)).toMatchObject({ name: 'Whole milk', notes: 'Organic' });
		expect(refusal({ ...change, name: 'eggs', notes: null })).toBe('An item is already called eggs.');
		make({ operation: 'set_item_archived', householdId, itemId: milk.id, archived: true });
		expect(getItem(householdId, milk.id).archivedAt).toBe(1000);
	});

	it("shows and changes where an item is kept, which it can't go back to not having (6.21)", () => {
		const { householdId } = makeHousehold();
		const itemId = createItem(householdId, 'Tahini', 0).id;
		const change = { operation: 'update_item', householdId, itemId, name: 'Tahini', notes: null };
		const fields = (keptIn: string) => [
			{ name: 'Name', value: 'Tahini' },
			{ name: 'Notes', value: 'None' },
			{ name: 'Kept in', value: keptIn }
		];
		const active = { name: 'Status', value: 'Active' };

		expect(make({ ...change, place: null })).toMatchObject({
			current: [...fields('No place yet'), active],
			proposed: fields('No place yet')
		});
		expect(getItem(householdId, itemId).place).toBeNull();
		expect(make({ ...change, place: 'cupboard' })).toMatchObject({
			current: [...fields('No place yet'), active],
			proposed: fields('Cupboard')
		});
		expect(make({ ...change, place: 'household_supplies' })).toMatchObject({
			current: [...fields('Cupboard'), active],
			proposed: fields('Household supplies')
		});
		expect(refusal({ ...change, name: 'Sesame paste', place: null })).toBe(
			'Tahini has a place, which can change but not be taken away. Send household_supplies to keep it.'
		);
		expect(getItem(householdId, itemId)).toMatchObject({ name: 'Tahini', place: 'household_supplies' });

		const { current } = make({ operation: 'set_item_archived', householdId, itemId, archived: true });
		expect(current).toEqual([...fields('Household supplies'), active]);
	});

	it('needs a place Items has, or null, to change an item', () => {
		const change = { operation: 'update_item', householdId: 1, itemId: 1, name: 'Tahini', notes: null };
		expect(problems({ ...change, place: null })).toEqual([]);
		for (const wrong of [change, { ...change, place: 'garage' }, { ...change, place: '' }]) {
			expect(problems(wrong), JSON.stringify(wrong)).toHaveLength(1);
		}
	});

	it("never reaches another household's records", () => {
		const one = makeHousehold();
		const two = makeHousehold();
		const aldi = makeStore(two.householdId, 'Aldi');
		const eggs = createItem(two.householdId, 'Eggs', 0);
		const rename = { operation: 'rename_store', householdId: one.householdId, storeId: aldi, name: 'X' };
		expect(refusal(rename)).toBe(`Store ${aldi} wasn't found`);
		const archive = { operation: 'set_item_archived', householdId: one.householdId, itemId: eggs.id, archived: true };
		expect(refusal(archive)).toBe(`Item ${eggs.id} wasn't found`);
		expect(getItem(two.householdId, eggs.id).archivedAt).toBeNull();
	});
});

describe('new items (MEA-279)', () => {
	const LINK = 'https://shop.example/kiwis.jpg';
	const kiwis = (fields: object = {}) => ({
		operation: 'create_item',
		householdId: 1,
		name: 'Kiwis',
		notes: null,
		place: null,
		imageUrl: null,
		...fields
	});

	it('adds an item with its notes, place and image to the catalog, and nothing else', () => {
		const { householdId } = makeHousehold();
		const change = kiwis({
			householdId,
			name: '  Gold   kiwis ',
			notes: ' Zespri ',
			place: 'fridge',
			imageUrl: ` ${LINK} `
		});
		expect(make(change)).toMatchObject({
			title: 'Add an item',
			householdId,
			householdName: getHousehold(householdId).name,
			record: null,
			current: [],
			proposed: [
				{ name: 'Name', value: 'Gold kiwis' },
				{ name: 'Notes', value: 'Zespri' },
				{ name: 'Kept in', value: 'Fridge' },
				{ name: 'Image', value: LINK, photoKey: STORED }
			]
		});
		expect(findItemByName(householdId, 'GOLD KIWIS')).toMatchObject({
			name: 'Gold kiwis',
			notes: 'Zespri',
			place: 'fridge',
			photoKey: STORED,
			defaultStoreId: null,
			archivedAt: null
		});
		// No grocery line, recipe or purchase.
		expect(db().select().from(groceryNeeds).all()).toEqual([]);
		expect(db().select().from(dishes).all()).toEqual([]);
	});

	it('adds an item without notes, a place or an image', () => {
		const { householdId } = makeHousehold();
		expect(make(kiwis({ householdId })).proposed).toEqual([
			{ name: 'Name', value: 'Kiwis' },
			{ name: 'Notes', value: 'None' },
			{ name: 'Kept in', value: 'No place yet' },
			{ name: 'Image', value: 'None' }
		]);
		expect(findItemByName(householdId, 'Kiwis')).toMatchObject({
			notes: null,
			place: null,
			photoKey: null
		});
	});

	it('shows and keeps the place for its name when the change has none (6.21)', () => {
		const { householdId } = makeHousehold();
		const added = (name: string, place: string | null) => {
			const { proposed } = make(kiwis({ householdId, name, place }));
			const keptIn = proposed.find((field) => field.name === 'Kept in')?.value;
			return [keptIn, findItemByName(householdId, name)?.place];
		};
		expect(added('bananas', null)).toEqual(['Cupboard', 'cupboard']);
		expect(added('Butter', 'freezer')).toEqual(['Freezer', 'freezer']);
	});

	it('refuses a name an item has, archived ones included, changing neither', () => {
		const { householdId } = makeHousehold();
		createItem(householdId, 'Kiwis', 0);
		const saffron = createItem(householdId, 'Saffron', 0);
		setItemArchived(householdId, saffron.id, true, 0);
		expect(refusal(kiwis({ householdId, name: 'KIWIS', notes: 'Gold' }))).toBe('An item is already called KIWIS.');
		expect(refusal(kiwis({ householdId, name: 'saffron', imageUrl: LINK }))).toBe(
			'An archived item is already called saffron. Restore it instead.'
		);
		expect(listCatalog(householdId, false, '')).toMatchObject([{ name: 'Kiwis', notes: null }]);
		expect(getItem(householdId, saffron.id)).toMatchObject({ name: 'Saffron', photoKey: null, archivedAt: 0 });
	});

	it("adds it to its own household, whatever another household's catalog has", () => {
		const one = makeHousehold();
		const two = makeHousehold();
		createItem(two.householdId, 'Kiwis', 0);
		make(kiwis({ householdId: one.householdId, notes: 'Ripe' }));
		expect(findItemByName(one.householdId, 'Kiwis')?.notes).toBe('Ripe');
		expect(findItemByName(two.householdId, 'Kiwis')?.notes).toBeNull();
		expect(refusal(kiwis({ householdId: 999 }))).toBe("Household 999 wasn't found");
	});

	it("checks the name, notes and place as Items does, and the link as an image change's, needing each", () => {
		expect(problems(kiwis({ name: '   ' }))).toEqual(['Enter a name']);
		expect(problems(kiwis({ name: 'k'.repeat(81) }))).toEqual(['Keep a name under 80 characters']);
		expect(problems(kiwis({ notes: 'n'.repeat(201) }))).toEqual(['Keep it under 200 characters']);
		expect(problems(kiwis({ place: 'garage' }))).toHaveLength(1);
		for (const link of ['http://shop.example/kiwis.jpg', 'kiwis.jpg', '']) {
			expect(problems(kiwis({ imageUrl: link })), link).toEqual(['Send a link that starts with https://']);
		}
		const { notes: _, ...withoutNotes } = kiwis();
		expect(problems(withoutNotes)).toHaveLength(1);
		const { place: __, ...withoutPlace } = kiwis();
		expect(problems(withoutPlace)).toHaveLength(1);
		const { imageUrl: ___, ...withoutImage } = kiwis();
		expect(problems(withoutImage)).toHaveLength(1);
		// What proposing stores for its image is Meals's own, never the assistant's.
		expect(changeSchema.parse({ ...kiwis({ imageUrl: LINK }), photoKey: STORED })).not.toHaveProperty('photoKey');
	});
});

describe("what's on hand (MEA-335)", () => {
	let householdId: number;
	let milk: number;

	beforeEach(() => {
		({ householdId } = makeHousehold());
		milk = createItem(householdId, 'Milk', 0).id;
		setItemStock(householdId, milk, { quantity: 1, unit: 'gal' });
	});

	const takeOff = (quantity: number, unit: string | null, fields: object = {}) => ({
		operation: 'take_off_stock',
		householdId,
		itemId: milk,
		quantity,
		unit,
		...fields
	});
	const setToZero = (fields: object = {}) => ({
		operation: 'set_stock_to_zero',
		householdId,
		itemId: milk,
		...fields
	});

	/** The item as Items lists it. */
	function listed(itemId: number) {
		return listCatalog(householdId, false, '').find((item) => item.id === itemId)!;
	}

	it('takes off what was used, in a unit that converts, and changes nothing else', () => {
		const before = listed(milk);
		expect(make(takeOff(2, ' cups '))).toMatchObject({
			title: "Take some of an item off what's on hand",
			householdId,
			householdName: getHousehold(householdId).name,
			record: `Item ${milk}`,
			current: [
				{ name: 'Name', value: 'Milk' },
				{ name: 'On hand', value: '1 gal' }
			],
			proposed: [{ name: 'Take off', value: '2 cups' }]
		});
		expect(listed(milk)).toEqual({ ...before, stock: { quantity: 0.875, unit: 'gal' } });
	});

	it('leaves none when more was used than is on hand', () => {
		make(takeOff(2, 'gal'));
		expect(listed(milk).stock).toEqual({ quantity: 0, unit: 'gal' });
	});

	it("sets what's on hand to 0, also of an item that isn't counted yet", () => {
		const before = listed(milk);
		expect(make(setToZero())).toMatchObject({
			title: "Set what's on hand of an item to zero",
			record: `Item ${milk}`,
			current: [
				{ name: 'Name', value: 'Milk' },
				{ name: 'On hand', value: '1 gal' }
			],
			proposed: [{ name: 'On hand', value: '0 gal' }]
		});
		expect(listed(milk)).toEqual({ ...before, stock: { quantity: 0, unit: 'gal' } });

		const coffee = createItem(householdId, 'Coffee', 0).id;
		expect(make(setToZero({ itemId: coffee }))).toMatchObject({
			current: [
				{ name: 'Name', value: 'Coffee' },
				{ name: 'On hand', value: 'Not counted' }
			],
			proposed: [{ name: 'On hand', value: '0' }]
		});
		expect(listed(coffee).stock).toEqual({ quantity: 0, unit: null });
	});

	it("says when an amount has to wait, as its unit doesn't convert, for Items to ask how it does", () => {
		const flour = createItem(householdId, 'Flour', 0).id;
		setItemStock(householdId, flour, { quantity: 5, unit: 'lb' });
		expect(make(takeOff(3, 'cup', { itemId: flour })).proposed).toEqual([
			{ name: 'Take off', value: '3 cups, once someone says on Items how it converts' }
		]);
		expect(listed(flour)).toMatchObject({
			stock: { quantity: 5, unit: 'lb' },
			question: { unit: 'cup', adds: 0, takes: 3 }
		});

		addConversion(householdId, flour, { quantity: 1, unit: 'cup', equalsQuantity: 4, equalsUnit: 'oz' });
		expect(listed(flour).stock).toEqual({ quantity: 4.25, unit: 'lb' });
		expect(make(takeOff(1, 'cup', { itemId: flour })).proposed).toEqual([
			{ name: 'Take off', value: '1 cup' }
		]);
		expect(listed(flour).stock).toEqual({ quantity: 4, unit: 'lb' });
	});

	it("shows what's waiting for a conversion, which setting it to 0 drops, as a count on Items does", () => {
		changeStock(householdId, milk, { quantity: 2, unit: 'cartons' });
		changeStock(householdId, milk, { quantity: -1, unit: 'bottle' });
		changeStock(householdId, milk, { quantity: 1, unit: 'carton' });
		expect(make(setToZero()).current).toContainEqual({
			name: 'On hand',
			value: '1 gal, 3 cartons to add, 1 bottle to take off'
		});
		expect(listed(milk)).toMatchObject({ stock: { quantity: 0, unit: 'gal' }, question: null });
	});

	it('goes by what past dinners left, though nobody has opened Meals since, and 0 settles them', () => {
		const [day1, day3] = [Date.UTC(2026, 11, 1, 18), Date.UTC(2026, 11, 3, 18)];
		takeOffPastDinners(householdId, day1);
		const pudding = makeDish(householdId, recipe('Pudding', { ingredients: [ingredient('Milk', 1, 'quart')] }));
		const dinnerId = makeDinner(householdId, '2026-12-02', { dishes: [[pudding, 'dessert']] });
		expect(make(takeOff(1, 'quart'), day3).current).toContainEqual({ name: 'On hand', value: '0.75 gal' });
		expect(listed(milk).stock).toEqual({ quantity: 0.5, unit: 'gal' });

		// It's a count, so what that dinner took doesn't come back.
		make(setToZero(), day3);
		clearDinner(householdId, '2026-12-02', dinnerId, day3);
		expect(listed(milk).stock).toEqual({ quantity: 0, unit: 'gal' });
	});

	it('refuses an item with no amount to take any off, saying why', () => {
		const coffee = createItem(householdId, 'Coffee', 0).id;
		expect(refusal(takeOff(1, 'bag', { itemId: coffee }))).toBe(
			"Coffee isn't counted, so there's nothing to take off. If it's all gone, send set_stock_to_zero."
		);
		expect(listed(coffee)).toMatchObject({ stock: null, question: null });
		make(setToZero({ itemId: coffee }));
		expect(refusal(takeOff(1, 'bag', { itemId: coffee }))).toBe(
			"Coffee has none left, so there's nothing to take off."
		);

		const salt = createItem(householdId, 'Salt', 0).id;
		setAlwaysHave(householdId, salt, true);
		for (const change of [takeOff(1, 'tsp', { itemId: salt }), setToZero({ itemId: salt })]) {
			expect(refusal(change)).toBe("Salt is marked Always have, so what's on hand isn't counted.");
		}
		expect(getOnHand(householdId, salt)).toEqual({ alwaysHave: true, stock: null });
	});

	it("checks the amount as a grocery line's, needing a unit or null", () => {
		expect(problems(takeOff(0, 'cups'))).toEqual(['Enter a quantity above 0']);
		expect(problems(takeOff(10_001, null))).toEqual(['Enter a smaller quantity']);
		expect(problems(takeOff(1, 'u'.repeat(21)))).toEqual(['Keep it under 20 characters']);
		const { unit: _, ...withoutUnit } = takeOff(1, null);
		expect(problems(withoutUnit)).toHaveLength(1);
	});

	it("never reaches another household's items", () => {
		const other = makeHousehold().householdId;
		for (const change of [takeOff(1, 'cup'), setToZero()]) {
			expect(refusal({ ...change, householdId: other })).toBe(`Item ${milk} wasn't found`);
			expect(refusal({ ...change, householdId: 999 })).toBe("Household 999 wasn't found");
		}
		expect(listed(milk).stock).toEqual({ quantity: 1, unit: 'gal' });
	});
});

describe('grocery lines', () => {
	it('adds, changes and deletes lines as the grocery list does', () => {
		const { householdId } = makeHousehold();
		const walmart = makeStore(householdId, 'Walmart');
		const add = {
			operation: 'add_grocery_line',
			householdId,
			itemName: 'Milk',
			quantity: 2,
			unit: 'gal',
			store: walmart
		};
		expect(make(add).proposed).toEqual([
			{ name: 'Item', value: 'Milk' },
			{ name: 'Amount', value: '2 gal' },
			{ name: 'Store', value: 'Walmart' }
		]);
		const [line] = listActiveLines(householdId, 'America/Chicago', 1000);
		expect(line).toMatchObject({ itemName: 'Milk', quantity: 2, unit: 'gal', storeName: 'Walmart' });
		// The add bar's duplicate warning.
		expect(refusal(add)).toBe('Milk is already on the grocery list (2 gal at Walmart, To order).');

		const update = {
			operation: 'update_grocery_line',
			householdId,
			lineId: line!.id,
			quantity: 3,
			unit: null,
			storeId: null,
			note: 'Organic'
		};
		expect(make(update).current).toEqual([
			{ name: 'Item', value: 'Milk' },
			{ name: 'Amount', value: '2 gal' },
			{ name: 'Store', value: 'Walmart' },
			{ name: 'Status', value: 'To order' },
			{ name: 'Note', value: 'None' }
		]);
		expect(getLine(householdId, line!.id)).toMatchObject({
			quantity: 3,
			unit: null,
			storeId: null,
			note: 'Organic'
		});
		make({ operation: 'delete_grocery_line', householdId, lineId: line!.id });
		expect(listActiveLines(householdId, 'America/Chicago', 1000)).toEqual([]);
	});

	it('names all of an item’s To Order lines when it’s already on the list (MEA-225)', () => {
		const { householdId } = makeHousehold();
		const walmart = makeStore(householdId, 'Walmart');
		addNeed(householdId, { itemName: 'Milk', quantity: 2, unit: 'gal', store: walmart, resolution: 'none' }, 0);
		const [line] = listActiveLines(householdId, 'America/Chicago', 0);
		// Another line for it, in another unit and at no store, as a party list can add.
		db()
			.insert(groceryNeeds)
			.values({ householdId, itemId: line!.itemId, quantity: 1, unit: 'jug', status: 'to_order', createdAt: 0 })
			.run();
		const add = { operation: 'add_grocery_line', householdId, itemName: 'Milk', quantity: 1, unit: 'gal', store: 'usual' };
		expect(refusal(add)).toBe('Milk is already on the grocery list (2 gal and 1 jug, To order).');
	});

	it('keeps the grocery list’s rules: quantities, archived items and history', () => {
		const { householdId } = makeHousehold();
		const add = { operation: 'add_grocery_line', householdId, itemName: 'Saffron', quantity: 0, unit: null, store: 'none' };
		expect(problems(add)).toEqual(['Enter a quantity above 0']);
		const saffron = createItem(householdId, 'Saffron', 0);
		setItemArchived(householdId, saffron.id, true, 0);
		expect(refusal({ ...add, quantity: 1 })).toBe(
			'Saffron is archived. Restore it before adding it to the list.'
		);

		const store = makeStore(householdId, 'Aldi');
		addNeed(householdId, { itemName: 'Eggs', quantity: 1, unit: null, store, resolution: 'none' }, 0);
		const [line] = listActiveLines(householdId, 'America/Chicago', 0);
		markReceived(householdId, line!.id, undefined, 0);
		expect(refusal({ operation: 'delete_grocery_line', householdId, lineId: line!.id })).toBe(
			'Received lines are kept as history'
		);
	});
});

describe('recipes', () => {
	it('adds a recipe checked and stored as the recipe editor does', () => {
		const { householdId } = makeHousehold();
		const planned = make({ operation: 'create_recipe', householdId, recipe: PANCAKES });
		expect(planned.proposed).toContainEqual({
			name: 'Ingredients',
			value: '1 1/2 cup Flour, sifted\nTopping:\nMaple syrup'
		});
		const id = findDishByName(householdId, 'Pancakes')!.id;
		expect(getDish(householdId, id)).toMatchObject({
			servings: 4,
			prepMinutes: 10,
			tags: ['Breakfast', 'Sweet'],
			steps: 'Mix\nCook',
			calories: 250,
			ingredients: [
				{ amount: 1.5, unit: 'cup', itemName: 'Flour', prepNote: 'sifted', section: null },
				{ amount: null, unit: null, itemName: 'Maple syrup', section: 'Topping' }
			]
		});
	});

	it("refuses a recipe the editor wouldn't save, with the editor's messages", () => {
		const recipeWith = (fields: object) => ({
			operation: 'create_recipe',
			householdId: 1,
			recipe: { ...PANCAKES, ...fields }
		});
		expect(
			problems(
				recipeWith({
					servings: 0,
					ingredients: [{ section: null, amount: '2-3', unit: null, item: 'Eggs', prepNote: null }]
				})
			)
		).toEqual([
			'Enter at least 1 serving',
			'Ingredient 1: enter one amount, and put a range like 2 to 3 in the prep note'
		]);
		expect(problems(recipeWith({ prepMinutes: 1.5 }))).toEqual(['Enter the prep time in whole minutes']);
		// Every field is needed, so a change never empties one by leaving it out.
		const { notes: _, ...withoutNotes } = PANCAKES;
		expect(problems({ operation: 'create_recipe', householdId: 1, recipe: withoutNotes })).toHaveLength(1);
	});

	it('saves over a recipe, keeping its photo, and refuses a name another recipe has', () => {
		const { householdId } = makeHousehold();
		const soup = makeDish(householdId, recipe('Soup', { ingredients: [ingredient('Leeks', 2)] }), 0, 'soup-photo');
		makeDish(householdId, recipe('Stew'));
		const planned = make({ operation: 'update_recipe', householdId, recipeId: soup, recipe: PANCAKES });
		expect(planned.current).toContainEqual({ name: 'Ingredients', value: '2 Leeks' });
		expect(getDish(householdId, soup)).toMatchObject({ name: 'Pancakes', photoKey: 'soup-photo' });
		const renamed = { operation: 'update_recipe', householdId, recipeId: soup, recipe: { ...PANCAKES, name: 'stew' } };
		expect(refusal(renamed)).toBe('A recipe is already called stew.');
	});

	it('refuses a recipe that would start using archived items, and archives and restores', () => {
		const { householdId } = makeHousehold();
		const flour = createItem(householdId, 'Flour', 0);
		setItemArchived(householdId, flour.id, true, 0);
		expect(refusal({ operation: 'create_recipe', householdId, recipe: PANCAKES })).toBe(
			'Flour is archived. Restore it before using it in a recipe.'
		);
		const soup = makeDish(householdId, recipe('Soup'));
		make({ operation: 'set_recipe_archived', householdId, recipeId: soup, archived: true });
		expect(getDish(householdId, soup).archivedAt).toBe(1000);
	});
});

describe('images (MEA-276)', () => {
	const LINK = 'https://recipes.example/soup.jpg';
	const OLD = '0123456789abcdef0123456789abcdef';

	it('gives a recipe an image, and changes nothing else about it', () => {
		const { householdId } = makeHousehold();
		const soup = makeDish(householdId, recipe('Soup', { steps: 'Simmer', ingredients: [ingredient('Leeks', 2)] }));
		const before = getDish(householdId, soup);
		const change = { operation: 'set_recipe_image', householdId, recipeId: soup, imageUrl: ` ${LINK} `, replace: false };
		expect(make(change)).toMatchObject({
			title: 'Add an image to a recipe',
			record: `Recipe ${soup}`,
			current: [
				{ name: 'Name', value: 'Soup' },
				{ name: 'Image', value: 'None' }
			],
			proposed: [{ name: 'Image', value: LINK, photoKey: STORED }]
		});
		expect(getDish(householdId, soup)).toEqual({ ...before, photoKey: STORED });
	});

	it("replaces an item's image only when the change says to", () => {
		const { householdId } = makeHousehold();
		const milk = createItem(householdId, 'Milk', 0);
		setItemPhoto(householdId, milk.id, OLD);
		const change = { operation: 'set_item_image', householdId, itemId: milk.id, imageUrl: LINK, replace: false };
		expect(refusal(change)).toBe(`Item ${milk.id} already has an image. Send replace: true to replace it.`);
		expect(getItem(householdId, milk.id).photoKey).toBe(OLD);

		const replaced = make({ ...change, replace: true });
		expect(replaced).toMatchObject({
			title: "Replace an item's image",
			current: [
				{ name: 'Name', value: 'Milk' },
				{ name: 'Image', value: 'An image', photoKey: OLD }
			]
		});
		expect(getItem(householdId, milk.id)).toEqual({ ...milk, photoKey: STORED });
	});

	it("never reaches another household's records", () => {
		const one = makeHousehold();
		const two = makeHousehold();
		const soup = makeDish(two.householdId, recipe('Soup'));
		const eggs = createItem(two.householdId, 'Eggs', 0);
		const image = { imageUrl: LINK, replace: true, householdId: one.householdId };
		expect(refusal({ ...image, operation: 'set_recipe_image', recipeId: soup })).toBe(`Recipe ${soup} wasn't found`);
		expect(refusal({ ...image, operation: 'set_item_image', itemId: eggs.id })).toBe(`Item ${eggs.id} wasn't found`);
		expect(getDish(two.householdId, soup).photoKey).toBeNull();
		expect(getItem(two.householdId, eggs.id).photoKey).toBeNull();
	});

	it("takes only the image's own https link, of up to 2000 characters", () => {
		const change = (imageUrl: string) => ({ operation: 'set_item_image', householdId: 1, itemId: 1, imageUrl, replace: false });
		for (const link of ['http://shop.example/milk.jpg', 'ftp://shop.example/milk.jpg', 'milk.jpg', '']) {
			expect(problems(change(link)), link).toEqual(['Send a link that starts with https://']);
		}
		expect(problems(change(`https://shop.example/${'m'.repeat(2000)}.jpg`))).toEqual([
			'Keep the link under 2000 characters'
		]);
		expect(problems({ ...change(LINK), replace: undefined })).toHaveLength(1);
		// What proposing stores for it is Meals's own, never the assistant's.
		const sent = changeSchema.parse({ ...change(LINK), photoKey: OLD });
		expect(sent).not.toHaveProperty('photoKey');
	});
});

describe('dinners', () => {
	const DATE = '2026-11-17';
	const dinner = (fields: object) => ({
		operation: 'save_dinner',
		date: DATE,
		dinnerId: null,
		type: 'cook',
		servings: 4,
		note: null,
		restaurantName: null,
		label: null,
		dishes: [],
		...fields
	});

	it('plans a date with its dishes, adding new names to Recipes as the menu does', () => {
		const { householdId } = makeHousehold();
		makeDish(householdId, recipe('Lasagna'));
		const planned = make(
			dinner({
				householdId,
				note: ' Early ',
				dishes: [
					{ name: 'lasagna', role: 'main' },
					{ name: 'Garlic bread', role: 'side' }
				]
			})
		);
		expect(planned).toMatchObject({ title: 'Plan a dinner', record: 'Tue, Nov 17, 2026, not planned yet' });
		expect(getDay(householdId, DATE)).toMatchObject([
			{
				type: 'cook',
				note: 'Early',
				dishes: [
					{ name: 'Lasagna', role: 'main' },
					{ name: 'Garlic bread', role: 'side' }
				]
			}
		]);
		// A dish typed by name on the menu has no recipe yet (2.3).
		expect(getDish(householdId, findDishByName(householdId, 'Garlic bread')!.id).ingredients).toEqual([]);
	});

	it("gives a dinner exactly the dishes listed, and takes them off a dinner that can't have them", () => {
		const { householdId } = makeHousehold();
		const tacos = makeDish(householdId, recipe('Tacos'));
		const rice = makeDish(householdId, recipe('Rice'));
		makeDish(householdId, recipe('Beans'));
		const dinnerId = makeDinner(householdId, DATE, { dishes: [[tacos, 'main'], [rice, 'side']] });
		const planned = make(
			dinner({
				householdId,
				dinnerId,
				dishes: [
					{ name: 'Tacos', role: 'main' },
					{ name: 'Beans', role: 'side' },
					{ name: 'Rice', role: 'other' }
				]
			})
		);
		expect(planned.current).toContainEqual({ name: 'Dishes', value: 'Tacos (Main), Rice (Side)' });
		expect(getDay(householdId, DATE)[0]!.dishes.map((dish) => [dish.name, dish.role])).toEqual([
			['Tacos', 'main'],
			['Beans', 'side'],
			['Rice', 'other']
		]);

		make(dinner({ householdId, dinnerId, type: 'eat_out', restaurantName: ' Olive  Garden ' }));
		expect(getDay(householdId, DATE)).toMatchObject([
			{ type: 'eat_out', restaurantName: 'Olive Garden', dishes: [] }
		]);
		expect(
			refusal(dinner({ householdId, dinnerId, type: 'leftovers', dishes: [{ name: 'Tacos', role: 'main' }] }))
		).toBe('Switch to Cooking at home or Bringing a dish to add dishes');
	});

	it("won't plan over a date's dinner without naming it, and clears one", () => {
		const { householdId } = makeHousehold();
		const dinnerId = makeDinner(householdId, DATE);
		expect(refusal(dinner({ householdId }))).toBe(`${DATE} already has a dinner. Send its dinnerId to change it.`);
		expect(refusal(dinner({ householdId, dinnerId: dinnerId + 1 }))).toBe(`Dinner ${dinnerId + 1} isn't on ${DATE}`);
		expect(problems(dinner({ householdId, date: '2026-13-01' }))).toEqual(['Enter a date as YYYY-MM-DD']);
		const cleared = make({ operation: 'clear_dinner', householdId, date: DATE, dinnerId });
		expect(cleared.record).toBe(`Dinner ${dinnerId} on Tue, Nov 17, 2026`);
		expect(getDay(householdId, DATE)).toEqual([]);
	});
});

describe('requests', () => {
	it('completes and removes active requests', () => {
		const { householdId, userId } = makeHousehold();
		addRequest(householdId, userId, { name: 'Chili', note: 'Spicy' }, 0);
		addRestaurantRequest(householdId, userId, { name: 'Olive Garden', note: null }, 0);
		const [chili, olive] = listRequests(householdId);
		const completed = make({ operation: 'complete_request', householdId, requestId: chili!.id });
		expect(completed.current).toEqual([
			{ name: 'Dish', value: 'Chili' },
			{ name: 'Note', value: 'Spicy' },
			{ name: 'Asked by', value: 'Person' }
		]);
		make({ operation: 'remove_request', householdId, requestId: olive!.id });
		expect(listRequests(householdId)).toEqual([]);
		expect(listCompletedRequests(householdId).map((request) => request.name)).toEqual(['Chili']);
		expect(refusal({ operation: 'remove_request', householdId, requestId: chili!.id })).toBe(
			`Request ${chili!.id} isn't an active request`
		);
	});
});
