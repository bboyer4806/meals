import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Place } from '../places.ts';
import type { OnHand, Stock } from '../stock.ts';
import { loadConfig } from './config.ts';
import {
	createItem,
	getItem,
	getOnHand,
	listCatalog,
	setAlwaysHave,
	setItemArchived,
	setItemMinimum,
	setItemPhoto,
	setItemStock
} from './data/items.ts';
import { db } from './db/index.ts';
import { items } from './db/schema.ts';
import { saveItem } from './item-form.ts';
import { PHOTO_MAX_BYTES, photoPath, THUMB_MAX_BYTES } from './photos.ts';
import { TEST_ENV, freshDb, makeHousehold } from './testing.ts';

// The real function, which a test can make fail once.
vi.mock('./data/items.ts', async (importOriginal) => {
	const items = await importOriginal<typeof import('./data/items.ts')>();
	return { ...items, setItemPhoto: vi.fn(items.setItemPhoto) };
});

let dataDir: string;
let householdId: number;
let milk: number;

beforeEach(() => {
	freshDb();
	({ householdId } = makeHousehold());
	milk = createItem(householdId, 'Milk', 0).id;
	dataDir = mkdtempSync(join(tmpdir(), 'meals-item-form-'));
	loadConfig({ ...TEST_ENV, DATA_DIR: dataDir });
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	vi.mocked(setItemPhoto).mockClear();
});

/** A file of `size` bytes that starts like a JPEG. */
function jpeg(size = 100, fill = 7): File {
	const bytes = new Uint8Array(size).fill(fill);
	bytes.set([0xff, 0xd8, 0xff]);
	return new File([bytes], 'photo.jpg', { type: 'image/jpeg' });
}

/** A new image for the form, as the page sends it: resized, with its thumbnail. */
function newImage(fill = 7) {
	return { photo: jpeg(500, fill), thumb: jpeg(50, fill) };
}

/** The fields that show what's on hand in the sheet. */
function onHandFields({ alwaysHave, stock }: OnHand): Record<string, string> {
	if (alwaysHave) return { alwaysHave: 'on' };
	return { stockQuantity: String(stock?.quantity ?? ''), stockUnit: stock?.unit ?? '' };
}

/** The fields that show the item's minimum in the sheet. */
function minimumFields(minimum: Stock | null): Record<string, string> {
	return {
		minimumQuantity: String(minimum?.quantity ?? ''),
		minimumUnit: minimum?.unit ?? ''
	};
}

/**
 * The sheet's form for an item: its name, its notes, where it was kept, what was on hand as it
 * opened and its minimum, just now unless given, what it says they are, the same unless given, and
 * anything else it sends.
 */
function formData(
	fields: {
		id?: number;
		name?: string;
		notes?: string;
		openedPlace?: Place | null;
		place?: string;
		opened?: OnHand;
		onHand?: Record<string, string>;
		openedMinimum?: Stock | null;
		minimum?: Record<string, string>;
	} = {},
	extra: Record<string, string | File> = {}
): FormData {
	const form = new FormData();
	form.set('id', String(fields.id ?? milk));
	form.set('name', fields.name ?? 'Milk');
	form.set('notes', fields.notes ?? '');
	const openedPlace = fields.openedPlace === undefined ? placeOf() : fields.openedPlace;
	form.set('openedPlace', openedPlace ?? '');
	form.set('place', fields.place ?? openedPlace ?? '');
	const opened = fields.opened ?? onHandOf();
	form.set('openedAlwaysHave', opened.alwaysHave ? 'on' : '');
	form.set('openedStockQuantity', String(opened.stock?.quantity ?? ''));
	form.set('openedStockUnit', opened.stock?.unit ?? '');
	const openedMinimum = fields.openedMinimum === undefined ? minimumOf() : fields.openedMinimum;
	form.set('openedMinimumQuantity', String(openedMinimum?.quantity ?? ''));
	form.set('openedMinimumUnit', openedMinimum?.unit ?? '');
	const onHand = fields.onHand ?? onHandFields(opened);
	// Not sent while Always have is checked, as what's on hand isn't.
	const minimum = onHand.alwaysHave ? {} : (fields.minimum ?? minimumFields(openedMinimum));
	const sent = { ...onHand, ...minimum, ...extra };
	for (const [name, value] of Object.entries(sent)) form.set(name, value);
	return form;
}

async function save(fields: Parameters<typeof formData>[0] = {}, extra = {}) {
	const result = await saveItem(householdId, formData(fields, extra));
	expect(result, JSON.stringify(result)).toEqual({ action: 'item' });
}

async function refused(fields: Parameters<typeof formData>[0] = {}, extra = {}) {
	const result = await saveItem(householdId, formData(fields, extra));
	if (!('status' in result)) throw new Error('Expected a failure');
	expect(result.status).toBe(400);
	return result.data;
}

function storedFiles(): string[] {
	const dir = join(dataDir, 'photos');
	return existsSync(dir) ? readdirSync(dir).sort() : [];
}

function filesFor(key: string): string[] {
	return [`${key}-thumb.jpg`, `${key}.jpg`];
}

function imageOf(itemId = milk): string | null {
	return getItem(householdId, itemId).photoKey;
}

function placeOf(): Place | null {
	return getItem(householdId, milk).place;
}

/** What's on hand of Milk, whatever it's called now. */
function onHandOf(): OnHand {
	return getOnHand(householdId, milk);
}

/** The least of Milk to keep on hand. */
function minimumOf(): Stock | null {
	return listCatalog(householdId, false, '').find((item) => item.id === milk)!.minimum;
}

describe('saveItem', () => {
	it('saves the name and notes, leaving the item without an image', async () => {
		await save({ name: '  Whole   milk ', notes: ' 1 gal ' });
		expect(getItem(householdId, milk)).toMatchObject({
			name: 'Whole milk',
			notes: '1 gal',
			photoKey: null
		});
		expect(setItemPhoto).not.toHaveBeenCalled();
		expect(storedFiles()).toEqual([]);
	});

	it('checks the fields as before', async () => {
		expect(await refused({ name: ' ' }, newImage())).toEqual({
			action: 'item',
			error: 'Enter a name'
		});
		expect(await refused({ notes: 'x'.repeat(201) })).toEqual({
			action: 'item',
			error: 'Keep it under 200 characters'
		});
		expect(storedFiles()).toEqual([]);
	});

	// What's on hand (design 6.20, MEA-329).
	it("saves how much is on hand, that it isn't counted, or Always have", async () => {
		await save({ onHand: { stockQuantity: ' 1.5 ', stockUnit: ' gal ' } });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: { quantity: 1.5, unit: 'gal' } });
		// None left, which isn't the same as not counted.
		await save({ onHand: { stockQuantity: '0', stockUnit: '' } });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: { quantity: 0, unit: null } });
		await save({ onHand: { alwaysHave: 'on' } });
		expect(onHandOf()).toEqual({ alwaysHave: true, stock: null });
		// Not counted without an amount, whatever unit is left beside it.
		await save({ onHand: { stockQuantity: ' ', stockUnit: 'gal' } });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: null });
	});

	it("refuses an amount or a unit that can't be on hand, changing nothing", async () => {
		await save({ onHand: { stockQuantity: '10000', stockUnit: 'x'.repeat(20) } });
		const saved = onHandOf();
		for (const [stockQuantity, stockUnit, error] of [
			['-1', '', 'Enter an amount of 0 or more'],
			['some', '', 'Enter an amount of 0 or more'],
			['10001', '', 'Enter a smaller amount'],
			['1', 'x'.repeat(21), 'Keep it under 20 characters']
		] as const) {
			const sent = { name: 'Whole milk', onHand: { stockQuantity, stockUnit } };
			expect(await refused(sent), error).toEqual({ action: 'item', error });
		}
		expect(onHandOf()).toEqual(saved);
		expect(getItem(householdId, milk).name).toBe('Milk');
	});

	it("refuses a form that doesn't say what's on hand, rather than clear Always have", async () => {
		await save({ onHand: { alwaysHave: 'on' } });
		await refused({ name: 'Whole milk', onHand: {} });
		expect(onHandOf()).toEqual({ alwaysHave: true, stock: null });
		expect(getItem(householdId, milk).name).toBe('Milk');
	});

	// Groceries may have been received since the sheet opened (design 6.20, MEA-330).
	it("changes what's on hand only where it was changed in the sheet", async () => {
		const counted = (quantity: number, unit: string | null = 'gal'): OnHand => ({
			alwaysHave: false,
			stock: { quantity, unit }
		});
		const notCounted: OnHand = { alwaysHave: false, stock: null };
		const always: OnHand = { alwaysHave: true, stock: null };
		const saves: [opened: OnHand, now: OnHand, sent: Record<string, string>, after: OnHand][] = [
			// Not touched, or typed again as it was.
			[counted(2), counted(5), onHandFields(counted(2)), counted(5)],
			[counted(2), counted(5), { stockQuantity: ' 2.0', stockUnit: ' gal ' }, counted(5)],
			[counted(2), notCounted, onHandFields(counted(2)), notCounted],
			[notCounted, counted(5), onHandFields(notCounted), counted(5)],
			[always, counted(5), onHandFields(always), counted(5)],
			[counted(2), always, onHandFields(counted(2)), always],
			// The amount or its unit changed.
			[counted(2), counted(5), onHandFields(counted(3)), counted(3)],
			[counted(2), counted(5), onHandFields(counted(2, 'jugs')), counted(2, 'jugs')],
			[counted(2), counted(5), onHandFields(counted(2, null)), counted(2, null)],
			[counted(2), counted(5), onHandFields(notCounted), notCounted],
			[notCounted, counted(5), onHandFields(counted(1)), counted(1)],
			[counted(2), always, onHandFields(counted(3)), counted(3)],
			// Always have checked, which clears the amount, or unchecked, with an amount or without.
			[counted(2), counted(5), onHandFields(always), always],
			[always, always, onHandFields(notCounted), notCounted],
			[always, counted(5), onHandFields(notCounted), counted(5)],
			[always, counted(5), onHandFields(counted(1)), counted(1)]
		];
		for (const [index, [opened, now, onHand, after]] of saves.entries()) {
			if (now.alwaysHave) setAlwaysHave(householdId, milk, true);
			else setItemStock(householdId, milk, now.stock);
			await save({ notes: `Save ${index}`, opened, onHand });
			expect(onHandOf(), JSON.stringify([opened, now, onHand])).toEqual(after);
			expect(getItem(householdId, milk).notes).toBe(`Save ${index}`);
		}
	});

	it('keeps an amount receiving took past the most that can be typed (MEA-330)', async () => {
		setItemStock(householdId, milk, { quantity: 12_000, unit: 'ml' });
		await save({ notes: 'Organic' });
		expect(getItem(householdId, milk).notes).toBe('Organic');
		expect(onHandOf().stock).toEqual({ quantity: 12_000, unit: 'ml' });
		expect(await refused({ onHand: { stockQuantity: '11999', stockUnit: 'ml' } })).toEqual({
			action: 'item',
			error: 'Enter a smaller amount'
		});
	});

	it('asks for a reload when the page is from before the sheet said what it opened with (MEA-330)', async () => {
		await save({ onHand: { stockQuantity: '2', stockUnit: 'gal' } });
		const form = formData({ name: 'Whole milk', onHand: { stockQuantity: '3', stockUnit: 'gal' } });
		for (const field of ['openedAlwaysHave', 'openedStockQuantity', 'openedStockUnit']) {
			form.delete(field);
		}
		expect(await saveItem(householdId, form)).toMatchObject({
			status: 400,
			data: { action: 'item', error: 'This page is out of date. Reload it, then save again.' }
		});
		expect(onHandOf().stock).toEqual({ quantity: 2, unit: 'gal' });
		expect(getItem(householdId, milk).name).toBe('Milk');
	});

	// The least to keep on hand (design 6.20, MEA-334).
	it("saves a minimum, whether or not what's on hand is counted, and clears it", async () => {
		await save({ minimum: { minimumQuantity: ' 1.5 ', minimumUnit: ' gal ' } });
		expect(minimumOf()).toEqual({ quantity: 1.5, unit: 'gal' });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: null });
		const stock = { quantity: 3, unit: 'quarts' };
		const both = { onHand: { stockQuantity: '3', stockUnit: 'quarts' } };
		await save({ ...both, minimum: { minimumQuantity: '2', minimumUnit: '' } });
		expect(minimumOf()).toEqual({ quantity: 2, unit: null });
		expect(onHandOf().stock).toEqual(stock);
		// None without an amount, whatever unit is left beside it.
		await save({ minimum: { minimumQuantity: ' ', minimumUnit: 'gal' } });
		expect(minimumOf()).toBeNull();
		expect(onHandOf().stock).toEqual(stock);
	});

	it('clears the minimum with Always have, which has none', async () => {
		await save({ minimum: { minimumQuantity: '1', minimumUnit: 'gal' } });
		expect(minimumOf()).not.toBeNull();
		await save({ onHand: { alwaysHave: 'on' } });
		expect(onHandOf()).toEqual({ alwaysHave: true, stock: null });
		expect(minimumOf()).toBeNull();
		await save({ onHand: onHandFields({ alwaysHave: false, stock: null }) });
		expect(minimumOf()).toBeNull();
	});

	it("refuses a minimum or a unit that can't be one, changing nothing", async () => {
		await save({ minimum: { minimumQuantity: '10000', minimumUnit: 'x'.repeat(20) } });
		const saved = minimumOf();
		const none = 'Enter a minimum above 0, or leave it empty';
		for (const [minimumQuantity, minimumUnit, error] of [
			['0', '', none],
			['-1', '', none],
			['some', '', none],
			['10001', '', 'Enter a smaller minimum'],
			['1', 'x'.repeat(21), 'Keep it under 20 characters']
		] as const) {
			const sent = { name: 'Whole milk', minimum: { minimumQuantity, minimumUnit } };
			expect(await refused(sent), error).toEqual({ action: 'item', error });
		}
		expect(minimumOf()).toEqual(saved);
		expect(getItem(householdId, milk).name).toBe('Milk');
	});

	it("changes the minimum only where it was changed in the sheet, and not what's on hand", async () => {
		const gallons = (quantity: number): Stock => ({ quantity, unit: 'gal' });
		const onHand = (quantity: number): OnHand => ({ alwaysHave: false, stock: gallons(quantity) });
		const saves: [opened: Stock | null, now: Stock | null, sent: Stock | null, after: Stock | null][] = [
			// Not touched, while someone else changed it.
			[gallons(1), gallons(2), gallons(1), gallons(2)],
			[null, gallons(2), null, gallons(2)],
			[gallons(1), null, gallons(1), null],
			// Its amount or its unit changed, or it was cleared.
			[gallons(1), gallons(2), gallons(3), gallons(3)],
			[gallons(1), gallons(2), { quantity: 1, unit: 'jug' }, { quantity: 1, unit: 'jug' }],
			[gallons(1), gallons(2), null, null],
			[null, null, gallons(1), gallons(1)]
		];
		for (const [index, [openedMinimum, now, sent, after]] of saves.entries()) {
			setItemStock(householdId, milk, gallons(5));
			setItemMinimum(householdId, milk, now);
			await save({
				notes: `Save ${index}`,
				opened: onHand(2),
				openedMinimum,
				minimum: minimumFields(sent)
			});
			expect(minimumOf(), JSON.stringify([openedMinimum, now, sent])).toEqual(after);
			expect(onHandOf()).toEqual(onHand(5));
			expect(getItem(householdId, milk).notes).toBe(`Save ${index}`);
		}
	});

	it('asks for a reload when the page is from before items had a minimum (MEA-334)', async () => {
		await save({ minimum: { minimumQuantity: '1', minimumUnit: 'gal' } });
		const counted: Record<string, string> = { stockQuantity: '3', stockUnit: 'gal' };
		for (const onHand of [counted, { alwaysHave: 'on' }]) {
			const form = formData({ name: 'Whole milk', onHand });
			for (const field of ['minimumQuantity', 'minimumUnit']) form.delete(field);
			for (const field of ['openedMinimumQuantity', 'openedMinimumUnit']) form.delete(field);
			expect(await saveItem(householdId, form)).toMatchObject({
				status: 400,
				data: { action: 'item', error: 'This page is out of date. Reload it, then save again.' }
			});
		}
		expect(minimumOf()).toEqual({ quantity: 1, unit: 'gal' });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: null });
		expect(getItem(householdId, milk).name).toBe('Milk');
	});

	// Where it's kept (design 6.21, MEA-341).
	it("changes where it's kept only where that was changed in the sheet", async () => {
		const saves: [opened: Place | null, now: Place | null, sent: Place | '', after: Place | null][] =
			[
				// Not touched, whether or not someone else saved a place, or Meals restarted and gave it
				// one, since the sheet opened.
				[null, null, '', null],
				[null, 'fridge', '', 'fridge'],
				['fridge', 'fridge', 'fridge', 'fridge'],
				['fridge', 'freezer', 'fridge', 'freezer'],
				// Picked.
				[null, null, 'cupboard', 'cupboard'],
				[null, 'fridge', 'cupboard', 'cupboard'],
				['fridge', 'fridge', 'household_supplies', 'household_supplies'],
				['fridge', 'freezer', 'spices', 'spices']
			];
		for (const [index, [openedPlace, now, place, after]] of saves.entries()) {
			db().update(items).set({ place: now }).where(eq(items.id, milk)).run();
			await save({ notes: `Save ${index}`, openedPlace, place });
			expect(placeOf(), JSON.stringify([openedPlace, now, place])).toBe(after);
			expect(getItem(householdId, milk).notes).toBe(`Save ${index}`);
		}
	});

	it("never goes back to no place, and refuses one that isn't a place, changing nothing", async () => {
		await save({ place: '' });
		expect(placeOf()).toBe('fridge');
		expect(await refused({ name: 'Whole milk', place: 'garage' })).toEqual({
			action: 'item',
			error: 'This page is out of date. Reload it, then save again.'
		});
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Milk', place: 'fridge' });
	});

	it('asks for a reload when the page is from before items had places (MEA-341)', async () => {
		const form = formData({ name: 'Whole milk' });
		for (const field of ['place', 'openedPlace']) form.delete(field);
		expect(await saveItem(householdId, form)).toMatchObject({
			status: 400,
			data: { action: 'item', error: 'This page is out of date. Reload it, then save again.' }
		});
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Milk', place: 'fridge' });
	});

	it('stores a new image with the name and notes', async () => {
		const { photo, thumb } = newImage(1);
		await save({ notes: 'Organic' }, { photo, thumb });

		const key = imageOf();
		expect(key).toMatch(/^[0-9a-f]{32}$/);
		if (key === null) return;
		expect(getItem(householdId, milk).notes).toBe('Organic');
		expect(storedFiles()).toEqual(filesFor(key));
		expect(readFileSync(photoPath(key, 'full'))).toEqual(Buffer.from(await photo.arrayBuffer()));
		expect(readFileSync(photoPath(key, 'thumb'))).toEqual(Buffer.from(await thumb.arrayBuffer()));
	});

	it('replaces an image and deletes the old one', async () => {
		await save({}, newImage(1));
		const oldKey = imageOf();

		await save({}, newImage(2));
		const newKey = imageOf();
		expect(newKey).not.toBeNull();
		expect(newKey).not.toBe(oldKey);
		if (newKey === null) return;
		expect(storedFiles()).toEqual(filesFor(newKey));
	});

	it('keeps the image when none is sent', async () => {
		await save({}, newImage());
		const key = imageOf();

		await save({ name: 'Whole milk' });
		expect(imageOf()).toBe(key);
		expect(storedFiles()).toHaveLength(2);
		expect(setItemPhoto).toHaveBeenCalledTimes(1);
	});

	it('removes the image and its files', async () => {
		await save({}, newImage());
		await save({}, { removePhoto: '1' });
		expect(imageOf()).toBeNull();
		expect(storedFiles()).toEqual([]);
	});

	it('takes a new image over removing one, as the page never sends both', async () => {
		await save({}, newImage(1));
		await save({}, { ...newImage(2), removePhoto: '1' });
		const key = imageOf();
		expect(key).not.toBeNull();
		if (key === null) return;
		expect(storedFiles()).toEqual(filesFor(key));
	});

	it('refuses a name another item has, changing nothing and keeping no new image', async () => {
		await save({ onHand: { stockQuantity: '2', stockUnit: 'gal' } }, newImage(1));
		const key = imageOf();
		if (key === null) throw new Error('Expected an image');
		createItem(householdId, 'Eggs', 0);
		const flour = createItem(householdId, 'Flour', 0).id;
		setItemArchived(householdId, flour, true, 0);

		expect(await refused({ name: 'EGGS', notes: 'Dozen' }, newImage(2))).toEqual({
			action: 'item',
			error: 'An item is already called EGGS.'
		});
		expect(await refused({ name: 'flour' }, { removePhoto: '1' })).toEqual({
			action: 'item',
			error: 'An archived item is already called flour.'
		});
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Milk', notes: null, photoKey: key });
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: { quantity: 2, unit: 'gal' } });
		expect(storedFiles()).toEqual(filesFor(key));
	});

	it("refuses an image that isn't a JPEG or is too large, changing nothing", async () => {
		await save({}, newImage(1));
		const key = imageOf();
		if (key === null) throw new Error('Expected an image');
		const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png');

		expect(await refused({ name: 'Whole milk' }, { photo: png, thumb: jpeg() })).toEqual({
			action: 'item',
			error: 'The photo must be a JPEG.'
		});
		expect(await refused({}, { photo: jpeg(PHOTO_MAX_BYTES + 1), thumb: jpeg() })).toEqual({
			action: 'item',
			error: 'That photo is too large. Try another one.'
		});
		expect(await refused({}, { photo: jpeg(), thumb: jpeg(THUMB_MAX_BYTES + 1) })).toEqual({
			action: 'item',
			error: 'That photo is too large. Try another one.'
		});
		expect(getItem(householdId, milk)).toMatchObject({ name: 'Milk', photoKey: key });
		expect(storedFiles()).toEqual(filesFor(key));
	});

	it("says so when the image's files can't be read, changing nothing", async () => {
		const message = { action: 'item', error: "The image couldn't be uploaded. Choose it again." };
		expect(await refused({ name: 'Whole milk' }, { photo: jpeg() })).toEqual(message);
		expect(await refused({}, { photo: 'not a file', thumb: jpeg() })).toEqual(message);
		expect(getItem(householdId, milk).name).toBe('Milk');
		expect(storedFiles()).toEqual([]);
	});

	it("is not found for another household's item, and keeps no new image", async () => {
		const other = makeHousehold().householdId;
		const theirs = createItem(other, 'Eggs', 0).id;

		const thrown = await saveItem(householdId, formData({ id: theirs }, newImage())).catch(
			(e: unknown) => e
		);
		expect(isHttpError(thrown, 404), String(thrown)).toBe(true);
		expect(getItem(other, theirs)).toMatchObject({ name: 'Eggs', photoKey: null });
		expect(storedFiles()).toEqual([]);
	});

	it("deletes the new image when it can't be set, keeping the old name, notes, amount and image", async () => {
		await save({ onHand: { stockQuantity: '2', stockUnit: 'gal' } }, newImage(1));
		const oldKey = imageOf();
		if (oldKey === null) throw new Error('Expected an image');

		vi.mocked(setItemPhoto).mockImplementationOnce(() => {
			throw new Error('disk I/O error');
		});
		await expect(
			saveItem(householdId, formData({ name: 'Whole milk', notes: '1 gal' }, newImage(2)))
		).rejects.toThrow('disk I/O error');
		expect(getItem(householdId, milk)).toMatchObject({
			name: 'Milk',
			notes: null,
			photoKey: oldKey
		});
		expect(onHandOf()).toEqual({ alwaysHave: false, stock: { quantity: 2, unit: 'gal' } });
		expect(storedFiles()).toEqual(filesFor(oldKey));
	});

	it("still saves when the old image's files can't be deleted", async () => {
		await save({}, newImage(1));
		const key = imageOf();
		if (key === null) throw new Error('Expected an image');
		// A folder in place of the image can't be deleted as a file.
		rmSync(photoPath(key, 'full'));
		mkdirSync(photoPath(key, 'full'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await save({}, { removePhoto: '1' });
			expect(imageOf()).toBeNull();
			expect(logged).toHaveBeenCalledOnce();
		} finally {
			logged.mockRestore();
		}
	});
});
