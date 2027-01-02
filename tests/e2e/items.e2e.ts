import { existsSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import {
	UNREACHABLE,
	addDays,
	addDinner,
	addItem,
	addPartyList,
	addPhotoFiles,
	addRecipe,
	addStandardItems,
	addStore,
	dropActions,
	expect,
	makeJpeg,
	makePng,
	open,
	paragraph,
	photoFile,
	pickAction,
	test,
	today
} from './fixtures.ts';

test('renames and archives an item, and asks before adding it again', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	const add = page.getByRole('form', { name: 'Add to the list' });
	await add.getByRole('combobox', { name: 'Item' }).fill('Dish soap');
	await add.getByRole('button', { name: 'Add' }).click();
	await expect(page.getByRole('button', { name: /^Dish soap/ })).toBeVisible();

	await open(page, '/groceries/items');
	const dialog = page.getByRole('dialog');
	// Edits abandoned with the close button don't come back.
	await page.getByRole('button', { name: /^Dish soap/ }).click();
	await dialog.getByLabel('Name').fill('Something else');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await page.getByRole('button', { name: /^Dish soap/ }).click();
	await expect(dialog.getByLabel('Name')).toHaveValue('Dish soap');

	await dialog.getByLabel('Name').fill('Dawn dish soap');
	await dialog.getByLabel('Notes').fill('Blue, 20 oz');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('button', { name: /^Dawn dish soap\s*Not counted\s*Blue, 20 oz/ })).toBeVisible();

	await page.getByRole('button', { name: /^Dawn dish soap/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
	await page.getByRole('dialog').last().getByRole('button', { name: 'Archive' }).click();
	await expect(paragraph(page, 'No items.')).toBeVisible();

	// The line on the list keeps working; adding the archived name again asks first.
	await open(page, '/groceries');
	await expect(page.getByRole('button', { name: /^Dawn dish soap/ })).toBeVisible();
	await add.getByRole('combobox', { name: 'Item' }).fill('dawn dish soap');
	await add.getByRole('button', { name: 'Add' }).click();
	const prompt = page.getByRole('dialog');
	await expect(prompt).toContainText('Dawn dish soap is archived.');
	await prompt.getByRole('button', { name: 'Restore and add' }).click();
	// Restored, it's already on the list, so the duplicate question follows.
	await expect(page.getByRole('dialog')).toContainText('Already on the list: 1');
});

test("keeps an item's sheet and what was typed when Save can't reach Meals (MEA-111)", async ({
	page,
	db,
	person
}) => {
	const itemId = addItem(db, person.householdId, 'Dish soap');
	await open(page, '/groceries/items');
	const reconnect = await dropActions(page);

	await page.getByRole('button', { name: /^Dish soap/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill('Dawn dish soap');
	await dialog.getByLabel('Notes').fill('Blue, 20 oz');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(dialog.getByLabel('Name')).toHaveValue('Dawn dish soap');
	await expect(dialog.getByLabel('Notes')).toHaveValue('Blue, 20 oz');
	expect(db.prepare('select name from items where id = ?').pluck().get(itemId)).toBe('Dish soap');

	// Once Meals answers, the same Save goes through.
	await reconnect();
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Dawn dish soap\s*Not counted\s*Blue, 20 oz/ })).toBeVisible();
});

test('keeps the search and the archived list after saving, archiving and restoring (MEA-131)', async ({
	page,
	db,
	person
}) => {
	for (const name of ['Apples', 'Coffee', 'Decaf coffee']) addItem(db, person.householdId, name);
	for (const name of ['Bay leaves', 'Saffron']) {
		const itemId = addItem(db, person.householdId, name);
		db.prepare('update items set archived_at = ? where id = ?').run(Date.now(), itemId);
	}
	const search = page.getByLabel('Search items');
	const names = page.locator('.list .name');
	const dialog = page.getByRole('dialog');

	await open(page, '/groceries/items');
	await search.fill('coff');
	await expect(page).toHaveURL('/groceries/items?q=coff');
	await expect(names).toHaveText(['Coffee', 'Decaf coffee']);

	await page.getByRole('button', { name: /^Coffee/ }).click();
	await dialog.getByLabel('Notes').fill('Whole bean');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Coffee\s*Not counted\s*Whole bean/ })).toBeVisible();
	await expect(names).toHaveText(['Coffee', 'Decaf coffee']);
	await expect(search).toHaveValue('coff');
	await expect(page).toHaveURL('/groceries/items?q=coff');

	await page.getByRole('button', { name: /^Decaf coffee/ }).click();
	await dialog.getByRole('button', { name: 'Archive' }).click();
	await dialog.last().getByRole('button', { name: 'Archive' }).click();
	await expect(names).toHaveText(['Coffee']);
	await expect(page).toHaveURL('/groceries/items?q=coff');

	// Each restore stays on the archived list, for the next one.
	await page.getByRole('link', { name: 'Show archived items' }).click();
	await expect(names).toHaveText(['Bay leaves', 'Decaf coffee', 'Saffron']);
	await page.getByRole('button', { name: /^Saffron/ }).click();
	await dialog.getByRole('button', { name: 'Restore' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(names).toHaveText(['Bay leaves', 'Decaf coffee']);
	await page.getByRole('button', { name: /^Bay leaves/ }).click();
	await dialog.getByRole('button', { name: 'Restore' }).click();
	await expect(names).toHaveText(['Decaf coffee']);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Archived items');
	await expect(page).toHaveURL('/groceries/items?archived=1');
});

test.describe('on a phone in another time zone', () => {
	test.use({ timezoneId: 'Asia/Tokyo' });

	test("shows the last-bought date in the household's time zone", async ({
		page,
		db,
		person
	}) => {
		const aldi = addStore(db, person.householdId, 'Aldi');
		const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
		// 9 pm on Fri, Mar 14 in Chicago, where the household is, is already Mar 15 in UTC and Tokyo.
		const received = Date.UTC(2025, 2, 15, 2, 0);
		db.prepare(
			"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, ordered_at, received_at) values (?, ?, 1, ?, 'received', ?, ?, ?)"
		).run(person.householdId, milk, aldi, received, received, received);

		// As the server shows it, and as the phone shows it after going there within the app.
		await page.goto('/groceries/items');
		const row = page.getByRole('button', { name: /^Milk/ });
		await expect(row).toContainText('Aldi · last bought Fri, Mar 14, 2025 at Aldi');
		await open(page, '/groceries');
		await page.getByRole('link', { name: 'Items', exact: true }).click();
		await expect(page).toHaveURL(/\/groceries\/items$/);
		await expect(row).toContainText('Aldi · last bought Fri, Mar 14, 2025 at Aldi');
	});
});

// An item's image (design 7, Item images).

const sheet = (page: Page) => page.getByRole('dialog');
const imageGroup = (page: Page) => sheet(page).getByRole('group', { name: 'Image' });
const imageFile = (page: Page) => imageGroup(page).locator('input[type="file"]');
const itemRow = (page: Page, name: string) =>
	page.getByRole('button', { name: new RegExp(`^${name}`) });
const NO_IMAGE =
	"Couldn't get an image from that link. Use the image's own link, not the page it's on.";

/** The key of the item's image, or null. */
function imageKey(db: Database.Database, itemId: number): string | null {
	return db.prepare('select photo_key from items where id = ?').pluck().get(itemId) as
		string | null;
}

/** Gives the item an image, stored as the server stores one, and returns its key. */
async function giveImage(page: Page, db: Database.Database, itemId: number): Promise<string> {
	const key = addPhotoFiles(
		await makeJpeg(page, { width: 1600, height: 1200 }),
		await makeJpeg(page, { width: 400, height: 300 })
	);
	db.prepare('update items set photo_key = ? where id = ?').run(key, itemId);
	return key;
}

/** Puts a To Order line for the item on the list, at the store. */
function addLine(db: Database.Database, householdId: number, itemId: number, storeId: number) {
	db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at) values (?, ?, 1, ?, 'to_order', ?)"
	).run(householdId, itemId, storeId, Date.now());
}

/** The key in a thumbnail's address. */
async function thumbKey(image: Locator): Promise<string> {
	const src = await image.getAttribute('src');
	const key = /^\/photos\/([0-9a-f]{32})-thumb\.jpg$/.exec(src ?? '')?.[1];
	if (!key) throw new Error(`Not a thumbnail address: ${src}`);
	return key;
}

/** Checks the image has loaded, and returns its width. */
async function loadedWidth(image: Locator): Promise<number> {
	await expect
		.poll(() =>
			image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
		)
		.toBeGreaterThan(0);
	return image.evaluate((element: HTMLImageElement) => element.naturalWidth);
}

/** The size of the stored image, as the browser reads it. */
function storedSize(page: Page, key: string): Promise<{ width: number; height: number }> {
	return page.evaluate(async (url) => {
		const bitmap = await createImageBitmap(await (await fetch(url)).blob());
		return { width: bitmap.width, height: bitmap.height };
	}, `/photos/${key}.jpg`);
}

/** Waits for the sheet to show a new image, resized on the phone, before it's saved. */
async function expectPreview(page: Page) {
	await expect(imageGroup(page).locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
	await expect(page.getByText('Getting the image ready…')).toHaveCount(0);
}

/** Checks a thumbnail has loaded at its size, left of the item's name and level with it. */
async function expectBeside(image: Locator, name: Locator, size: number) {
	expect(await loadedWidth(image)).toBe(400);
	const picture = await image.boundingBox();
	const text = await name.boundingBox();
	if (!picture || !text) throw new Error('Not shown');
	expect(picture).toMatchObject({ width: size, height: size });
	expect(picture.x + picture.width).toBeLessThan(text.x);
	expect(text.y + text.height / 2).toBeGreaterThan(picture.y);
	expect(text.y + text.height / 2).toBeLessThan(picture.y + picture.height);
}

/** The light theme's --surface-sunk, the color an image shows while it loads (app.css). */
const SUNK = 'rgb(243, 235, 221)';

/** Where the text of a row or suggestion starts, past its image or empty square. */
function textLeft(row: Locator): Promise<number> {
	return row.evaluate((element) => {
		const text = document.createRange();
		text.selectNodeContents(element);
		const image = element.querySelector('img, .empty');
		if (image) text.setStartAfter(image);
		return text.getBoundingClientRect().x;
	});
}

/**
 * Checks a row of an item without an image shows an empty square in its place: the image's size,
 * 8 px corners and loading color, hidden from screen readers, with the item's name starting where
 * it does in a row with an image, `nameLeft` (design 7, Item images; MEA-294).
 */
async function expectSquare(row: Locator, size: number, nameLeft: number) {
	const square = row.locator('.empty');
	await expect(row.locator('img')).toHaveCount(0);
	await expect(square).toHaveAttribute('aria-hidden', 'true');
	await expect(square).toHaveCSS('border-radius', '8px');
	await expect(square).toHaveCSS('background-color', SUNK);
	expect(await square.boundingBox()).toMatchObject({ width: size, height: size });
	expect(await textLeft(row)).toBeCloseTo(nameLeft, 0);
}

/**
 * Answers Get image as the server does for a link to this image, once `held` settles, and gives
 * the links asked for. The server only fetches public addresses (design 4.5), which these tests
 * don't have. SvelteKit sends an action's data as devalue writes it: a list of every value, where
 * an object holds the places of its values, and bytes are their buffer in base64.
 */
async function answerImage(page: Page, image: Buffer, held?: Promise<void>): Promise<string[]> {
	const asked: string[] = [];
	const data = [
		{ action: 1, image: 2 },
		'image',
		['Uint8Array', 3],
		['ArrayBuffer', image.toString('base64')]
	];
	await page.route(
		(url) => url.pathname === '/groceries/items' && url.search === '?/image',
		async (route) => {
			asked.push(new URLSearchParams(route.request().postData() ?? '').get('link') ?? '');
			await held;
			await route.fulfill({ json: { type: 'success', status: 200, data: JSON.stringify(data) } });
		}
	);
	return asked;
}

test('adds an image from the device and shows it beside the item throughout Groceries', async ({
	page,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: walmart });
	const eggs = addItem(db, person.householdId, 'Eggs', { defaultStoreId: walmart });
	addLine(db, person.householdId, milk, walmart);
	addLine(db, person.householdId, eggs, walmart);

	await open(page, '/groceries/items');
	await itemRow(page, 'Milk').click();
	await expect(imageGroup(page).locator('img')).toHaveCount(0);
	await expect(imageGroup(page).getByRole('button', { name: 'Remove image' })).toHaveCount(0);
	const photo = await makeJpeg(page, { width: 2000, height: 1500 });
	await expect(imageGroup(page).getByRole('button', { name: 'Add image' })).toBeVisible();
	await imageFile(page).setInputFiles({ name: 'milk.jpg', mimeType: 'image/jpeg', buffer: photo });
	await expectPreview(page);
	await expect(imageGroup(page).getByRole('button', { name: 'Change image' })).toBeVisible();
	// Nothing changes until Save.
	expect(imageKey(db, milk)).toBeNull();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);

	// Resized on the phone, as a recipe's photo is.
	const thumb = itemRow(page, 'Milk').locator('img');
	const key = await thumbKey(thumb);
	expect(imageKey(db, milk)).toBe(key);
	expect(await storedSize(page, key)).toEqual({ width: 1600, height: 1200 });
	await expectBeside(thumb, itemRow(page, 'Milk').getByText('Milk', { exact: true }), 48);
	// An item without an image shows an empty square in its place (MEA-294).
	await expectSquare(itemRow(page, 'Eggs'), 48, await textLeft(itemRow(page, 'Milk')));

	// On the list, in the add bar's suggestions, in History and on a party list.
	const src = `/photos/${key}-thumb.jpg`;
	await open(page, '/groceries');
	const line = page.getByRole('button', { name: /^Milk/ });
	await expectBeside(line.locator('img'), line.getByText('Milk', { exact: true }), 40);
	await expectSquare(page.getByRole('button', { name: /^Eggs/ }), 40, await textLeft(line));
	const item = page.getByRole('combobox', { name: 'Item' });
	await item.fill('m');
	const milkOption = page.getByRole('option', { name: 'Milk' });
	await expect(milkOption.locator('img')).toHaveAttribute('src', src);
	const milkText = await textLeft(milkOption);
	await item.fill('e');
	await expectSquare(page.getByRole('option', { name: 'Eggs' }), 32, milkText);
	await item.fill('');
	await page.getByRole('button', { name: 'Mark received: Milk' }).click();
	await expect(page.getByRole('button', { name: 'Undo received: Milk' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark received: Eggs' }).click();
	await expect(page.getByRole('button', { name: 'Undo received: Eggs' })).toBeVisible();
	await page.goto('/groceries/history');
	const received = page.getByRole('listitem').filter({ hasText: 'Milk' });
	await expectBeside(received.locator('img'), received.getByText('Milk', { exact: true }), 40);
	await expectSquare(
		page.getByRole('listitem').filter({ hasText: 'Eggs' }),
		40,
		await textLeft(received)
	);

	const party = addPartyList(db, person.householdId, 'Picnic', [
		{ item: 'Milk', quantity: 1 },
		{ item: 'Eggs', quantity: 12 }
	]);
	await open(page, `/groceries/parties/${party}`);
	const thing = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) });
	await expectBeside(thing('Milk').locator('img'), thing('Milk').getByText('Milk', { exact: true }), 40);
	await expectSquare(thing('Eggs'), 40, await textLeft(thing('Milk')));
});

test('replaces and removes an image, and a failed save keeps it', async ({ page, db, person }) => {
	const milk = addItem(db, person.householdId, 'Milk');
	addItem(db, person.householdId, 'Eggs');
	const first = await giveImage(page, db, milk);
	await open(page, '/groceries/items');
	const thumb = itemRow(page, 'Milk').locator('img');
	await expect(thumb).toHaveAttribute('src', `/photos/${first}-thumb.jpg`);
	const png = await makePng(page, { width: 900, height: 900, hue: 200 });
	const pickPng = async () => {
		await expect(imageGroup(page).getByRole('button', { name: 'Change image' })).toBeVisible();
		await imageFile(page).setInputFiles({ name: 'milk.png', mimeType: 'image/png', buffer: png });
		await expectPreview(page);
	};

	// A picked image that isn't saved doesn't come back.
	await itemRow(page, 'Milk').click();
	await expect(imageGroup(page).locator('img')).toHaveAttribute(
		'src',
		`/photos/${first}-thumb.jpg`
	);
	await pickPng();
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await itemRow(page, 'Milk').click();
	await expect(imageGroup(page).locator('img')).toHaveAttribute(
		'src',
		`/photos/${first}-thumb.jpg`
	);

	// A save that fails changes nothing, and keeps what was picked and typed for another try.
	await pickPng();
	await sheet(page).getByLabel('Name').fill('eggs');
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page).getByRole('alert')).toHaveText('An item is already called eggs.');
	expect(imageKey(db, milk)).toBe(first);
	await expectPreview(page);
	await expect(sheet(page).getByLabel('Name')).toHaveValue('eggs');

	// Saved with the right name, the PNG replaces the image, and the old files go.
	await sheet(page).getByLabel('Name').fill('Milk');
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(thumb).not.toHaveAttribute('src', `/photos/${first}-thumb.jpg`);
	const second = await thumbKey(thumb);
	expect(imageKey(db, milk)).toBe(second);
	expect(await storedSize(page, second)).toEqual({ width: 900, height: 900 });
	expect(existsSync(photoFile(first, 'full'))).toBe(false);
	expect(existsSync(photoFile(first, 'thumb'))).toBe(false);

	// Remove asks nothing, and Keep the old image takes it back before saving.
	await itemRow(page, 'Milk').click();
	await imageGroup(page).getByRole('button', { name: 'Remove image' }).click();
	await expect(imageGroup(page).locator('img')).toHaveCount(0);
	await expect(imageGroup(page)).toContainText('The image is removed when you save.');
	await imageGroup(page).getByRole('button', { name: 'Keep the old image' }).click();
	await expect(imageGroup(page).locator('img')).toHaveAttribute(
		'src',
		`/photos/${second}-thumb.jpg`
	);
	await imageGroup(page).getByRole('button', { name: 'Remove image' }).click();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(thumb).toHaveCount(0);
	expect(imageKey(db, milk)).toBeNull();
	expect(existsSync(photoFile(second, 'full'))).toBe(false);
	expect(existsSync(photoFile(second, 'thumb'))).toBe(false);
});

test("gets an image from a link, and keeps the old one when a link can't be used", async ({
	page,
	db,
	person
}) => {
	const milk = addItem(db, person.householdId, 'Milk');
	const first = await giveImage(page, db, milk);
	await open(page, '/groceries/items');
	await itemRow(page, 'Milk').click();
	const link = sheet(page).getByLabel('Image link');
	const getImage = sheet(page).getByRole('button', { name: 'Get image' });

	// The server only fetches public addresses (design 4.5), and this one is its own.
	await link.fill('http://localhost:4173/favicon.svg');
	await getImage.click();
	await expect(imageGroup(page).getByRole('alert')).toHaveText(NO_IMAGE);
	await expect(link).toHaveValue('http://localhost:4173/favicon.svg');
	await expect(imageGroup(page).locator('img')).toHaveAttribute(
		'src',
		`/photos/${first}-thumb.jpg`
	);
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	expect(imageKey(db, milk)).toBe(first);

	// A link the server can get. A smaller image keeps its size.
	const asked = await answerImage(page, await makePng(page, { width: 1000, height: 500 }));
	await itemRow(page, 'Milk').click();
	await link.fill('https://shop.example/milk.png');
	await getImage.click();
	await expectPreview(page);
	await expect(link).toHaveValue('');
	expect(asked).toEqual(['https://shop.example/milk.png']);
	expect(imageKey(db, milk)).toBe(first);
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	const thumb = itemRow(page, 'Milk').locator('img');
	await expect(thumb).not.toHaveAttribute('src', `/photos/${first}-thumb.jpg`);
	const second = await thumbKey(thumb);
	expect(imageKey(db, milk)).toBe(second);
	expect(await storedSize(page, second)).toEqual({ width: 1000, height: 500 });
	expect(existsSync(photoFile(first, 'full'))).toBe(false);
});

test('drops an image still on its way when its sheet closes', async ({ page, db, person }) => {
	const milk = addItem(db, person.householdId, 'Milk');
	const eggs = addItem(db, person.householdId, 'Eggs');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await answerImage(page, await makePng(page, { width: 600, height: 600 }), held);
	await open(page, '/groceries/items');
	await itemRow(page, 'Milk').click();
	await sheet(page).getByLabel('Image link').fill('https://shop.example/milk.png');
	await sheet(page).getByRole('button', { name: 'Get image' }).click();
	await expect(imageGroup(page)).toContainText('Getting the image ready…');
	await sheet(page).getByRole('button', { name: 'Close' }).click();

	// Milk's image arrives once Eggs' sheet is open, and goes on neither.
	await itemRow(page, 'Eggs').click();
	const answered = page.waitForResponse((response) => response.url().endsWith('?/image'));
	release();
	await answered;
	// Time to resize it, had it been kept.
	await page.waitForTimeout(500);
	await expect(imageGroup(page).locator('img')).toHaveCount(0);
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	expect(imageKey(db, eggs)).toBeNull();
	expect(imageKey(db, milk)).toBeNull();
});

test('keeps the image of an archived item, and shows it once restored', async ({
	page,
	db,
	person
}) => {
	const milk = addItem(db, person.householdId, 'Milk');
	const key = await giveImage(page, db, milk);
	await open(page, '/groceries/items');
	await itemRow(page, 'Milk').click();
	await sheet(page).getByRole('button', { name: 'Archive' }).click();
	await sheet(page).last().getByRole('button', { name: 'Archive' }).click();
	await expect(paragraph(page, 'No items.')).toBeVisible();

	await page.getByRole('link', { name: 'Show archived items' }).click();
	const thumb = itemRow(page, 'Milk').locator('img');
	await expect(thumb).toHaveAttribute('src', `/photos/${key}-thumb.jpg`);
	expect(await loadedWidth(thumb)).toBe(400);
	await itemRow(page, 'Milk').click();
	await expect(imageGroup(page).locator('img')).toHaveAttribute('src', `/photos/${key}-thumb.jpg`);
	await sheet(page).getByRole('button', { name: 'Restore' }).click();
	await expect(paragraph(page, 'No items.')).toBeVisible();
	await page.getByRole('link', { name: 'Show active items' }).click();
	await expect(page.getByRole('heading', { name: 'Items', exact: true })).toBeVisible();
	await expect(thumb).toHaveAttribute('src', `/photos/${key}-thumb.jpg`);
	expect(imageKey(db, milk)).toBe(key);
});

test('gives a new item with a standard name a copy of its standard image', async ({
	page,
	db,
	person
}) => {
	await open(page, '/groceries');
	const add = page.getByRole('form', { name: 'Add to the list' });
	for (const name of ['bananas', 'Dragon fruit']) {
		await add.getByRole('combobox', { name: 'Item' }).fill(name);
		await add.getByRole('button', { name: 'Add' }).click();
		await expect(itemRow(page, name)).toBeVisible();
	}

	// Matched ignoring case, and shown like any image (design 6.14).
	const thumb = itemRow(page, 'bananas').locator('img');
	const key = await thumbKey(thumb);
	expect(await loadedWidth(thumb)).toBe(400);
	await expect(itemRow(page, 'Dragon fruit').locator('img')).toHaveCount(0);
	const bananas = db
		.prepare('select id from items where household_id = ? and name = ?')
		.pluck()
		.get(person.householdId, 'bananas') as number;
	expect(imageKey(db, bananas)).toBe(key);

	// It's the household's own, removed on Items like any other.
	await open(page, '/groceries/items');
	await itemRow(page, 'bananas').click();
	await imageGroup(page).getByRole('button', { name: 'Remove image' }).click();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(itemRow(page, 'bananas').locator('img')).toHaveCount(0);
	expect(imageKey(db, bananas)).toBeNull();
	expect(existsSync(photoFile(key, 'full'))).toBe(false);
});

// The household's items first, then More items, the standard items it hasn't used or changed
// (design 7, Items; 6.13).

/** The names in the household's list, above More items, or in the list a search shows. */
const ownNames = (page: Page) => page.locator('main > ul .name');
/** More items, folded or open. */
const moreItems = (page: Page) => page.locator('main > details');
const moreHeader = (page: Page) => moreItems(page).locator('summary');
const moreNames = (page: Page) => moreItems(page).locator('.name');

/** Checks More items is open or folded: its fold, which browsers give screen readers as its header's, and its rows. */
async function expectMoreOpen(page: Page, open: boolean) {
	if (open) await expect(moreItems(page)).toHaveAttribute('open');
	else await expect(moreItems(page)).not.toHaveAttribute('open');
	await expect(moreNames(page).first()).toBeVisible({ visible: open });
}

test('folds the standard items the household has never used under More items', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	addStandardItems(db, person.householdId, ['Zucchini', 'Chocolate Milk', 'Apples', 'Bananas']);
	addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	addItem(db, person.householdId, 'Dish soap');
	// The household's own, though a standard item has its name (6.13).
	addItem(db, person.householdId, 'Eggs');
	const search = page.getByLabel('Search items');

	await open(page, '/groceries/items');
	await expect(page.locator('main > p.muted').first()).toHaveText(
		"Every item you can add, including common groceries. An item's store is the one it was last ordered or bought from."
	);
	await expect(ownNames(page)).toHaveText(['Dish soap', 'Eggs', 'Milk']);
	await expect(moreItems(page).getByRole('heading', { name: 'More items', level: 2 })).toBeVisible();
	await expectMoreOpen(page, false);

	// A tap on its header opens and closes it, and so do Enter and Space.
	await moreHeader(page).click();
	await expectMoreOpen(page, true);
	await expect(moreNames(page)).toHaveText(['Apples', 'Bananas', 'Chocolate Milk', 'Zucchini']);
	await moreHeader(page).click();
	await expectMoreOpen(page, false);
	await moreHeader(page).press('Enter');
	await expectMoreOpen(page, true);
	await moreHeader(page).press('Space');
	await expectMoreOpen(page, false);

	// Tab goes from the list to its header, and once it's open, on to its items.
	await itemRow(page, 'Milk').focus();
	await page.keyboard.press('Tab');
	await expect(moreHeader(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Tab');
	await expect(itemRow(page, 'Apples')).toBeFocused();

	// A search lists all it finds together, without opening More items.
	await moreHeader(page).click();
	await expectMoreOpen(page, false);
	await search.fill('milk');
	await expect(page).toHaveURL('/groceries/items?q=milk');
	await expect(ownNames(page)).toHaveText(['Chocolate Milk', 'Milk']);
	await expect(moreItems(page)).toHaveCount(0);
	await expect(page.locator('form.search').getByRole('status')).toHaveText('2 items');

	// Clearing it brings back the household's list, and More items folded.
	await search.fill('');
	await expect(ownNames(page)).toHaveText(['Dish soap', 'Eggs', 'Milk']);
	await expectMoreOpen(page, false);
	await expect(moreNames(page)).toHaveText(['Apples', 'Bananas', 'Chocolate Milk', 'Zucchini']);
	await expect(page.locator('form.search').getByRole('status')).toHaveText('7 items');
});

// What's on hand of an item (design 6.20, MEA-329).

const onHand = (page: Page) => sheet(page).getByLabel('On hand');
const onHandUnit = (page: Page) => sheet(page).getByLabel('Unit', { exact: true });
const minimum = (page: Page) => sheet(page).getByLabel('Minimum', { exact: true });
const minimumUnit = (page: Page) => sheet(page).getByLabel('Minimum unit');
const alwaysHave = (page: Page) => sheet(page).getByLabel('Always have');
const keptIn = (page: Page) => sheet(page).getByLabel('Kept in');

/** Saves the open sheet, which closes it. */
async function saveSheet(page: Page) {
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
}

test("shows what's on hand of the household's own items, and of no unused standard item", async ({
	page,
	db,
	person
}) => {
	addStandardItems(db, person.householdId, ['Apples', 'Chocolate Milk']);
	// The unit matches the amount, however it was typed (MEA-331).
	addItem(db, person.householdId, 'Beans', { stock: { quantity: 2, unit: 'can' } });
	addItem(db, person.householdId, 'Coffee');
	addItem(db, person.householdId, 'Eggs', { stock: { quantity: 12, unit: null } });
	addItem(db, person.householdId, 'Flour', { stock: { quantity: 0, unit: 'lb' } });
	addItem(db, person.householdId, 'Milk', { stock: { quantity: 1.5, unit: 'gal' } });
	addItem(db, person.householdId, 'Salt', { alwaysHave: true });
	const rows = page.locator('main > ul > li');

	await open(page, '/groceries/items');
	await expect(rows).toHaveText([
		'Beans 2 cans on hand',
		'Coffee Not counted',
		'Eggs 12 on hand',
		'Flour 0 lb on hand',
		'Milk 1.5 gal on hand',
		'Salt Always have'
	]);
	await expect(moreItems(page).locator('li')).toHaveText(['Apples', 'Chocolate Milk']);

	// A search lists both kinds together.
	await page.getByLabel('Search items').fill('milk');
	await expect(rows).toHaveText(['Chocolate Milk', 'Milk 1.5 gal on hand']);
});

test("sets how much of an item is on hand, changes it, and goes back to Not counted", async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Milk');
	const milk = itemRow(page, 'Milk');
	await open(page, '/groceries/items');
	await milk.click();
	await expect(onHand(page)).toHaveValue('');
	await onHand(page).fill('2');
	await onHandUnit(page).fill('gal');
	await saveSheet(page);
	await expect(milk).toHaveText('Milk 2 gal on hand');

	await milk.click();
	await expect(onHand(page)).toHaveValue('2');
	await expect(onHandUnit(page)).toHaveValue('gal');
	await onHand(page).fill('0.5');
	await saveSheet(page);
	await expect(milk).toHaveText('Milk 0.5 gal on hand');

	// Clearing the amount is enough. The unit goes with it.
	await milk.click();
	await onHand(page).fill('');
	await saveSheet(page);
	await expect(milk).toHaveText('Milk Not counted');
	await milk.click();
	await expect(onHandUnit(page)).toHaveValue('');
});

// The least of an item to keep on hand (design 6.20, MEA-334).
test('sets a minimum to keep on hand, changes it, and clears it', async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Milk', { stock: { quantity: 2, unit: 'gal' } });
	const milk = itemRow(page, 'Milk');
	const kept = () =>
		db
			.prepare('select minimum_quantity, minimum_unit from items where household_id = ?')
			.raw()
			.get(person.householdId);
	await open(page, '/groceries/items');
	await milk.click();
	await expect(minimum(page)).toHaveValue('');
	await expect(minimum(page)).toHaveAccessibleDescription(/^The least to keep on hand\./);
	await expect(minimumUnit(page)).toHaveValue('gal');
	await minimum(page).fill('1');
	await saveSheet(page);
	expect(kept()).toEqual([1, 'gal']);
	await expect(milk).toHaveText('Milk 2 gal on hand');

	await milk.click();
	await expect(minimum(page)).toHaveValue('1');
	await expect(minimumUnit(page)).toHaveValue('gal');
	await minimum(page).fill('3');
	await minimumUnit(page).fill('quarts');
	await saveSheet(page);
	expect(kept()).toEqual([3, 'quarts']);

	// Clearing the amount is enough. The unit goes with it.
	await milk.click();
	await minimum(page).fill('');
	await saveSheet(page);
	expect(kept()).toEqual([null, null]);
	await expect(milk).toHaveText('Milk 2 gal on hand');
});

test("has a new minimum's unit follow what's on hand's until it's typed", async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Coffee');
	addItem(db, person.householdId, 'Milk', { minimum: { quantity: 2, unit: 'quarts' } });
	await open(page, '/groceries/items');
	await itemRow(page, 'Coffee').click();
	await expect(minimumUnit(page)).toHaveValue('');
	await onHandUnit(page).fill('bag');
	await expect(minimumUnit(page)).toHaveValue('bag');
	await minimumUnit(page).fill('box');
	await onHandUnit(page).fill('bags');
	await expect(minimumUnit(page)).toHaveValue('box');

	// Opened again, it starts over, and a minimum already set keeps its own unit.
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await itemRow(page, 'Coffee').click();
	await expect(minimumUnit(page)).toHaveValue('');
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await itemRow(page, 'Milk').click();
	await onHandUnit(page).fill('gal');
	await expect(minimumUnit(page)).toHaveValue('quarts');
});

// Where an item is kept (design 6.21, MEA-341).

const PLACES = ['Fridge', 'Freezer', 'Cupboard', 'Spices', 'Household supplies'];

/** Expects the open sheet to show the item kept in `place`, with these places to choose from. */
async function expectKeptIn(page: Page, place: string, choices: string[]) {
	await expect(keptIn(page).getByRole('option')).toHaveText(choices);
	await expect(keptIn(page).locator('option:checked')).toHaveText(place);
}

test('says No place yet until a place is saved, which after that only changes to another', async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Tahini');
	const tahini = itemRow(page, 'Tahini');
	const unplaced = ['No place yet', ...PLACES];
	await open(page, '/groceries/items');
	await tahini.click();
	await expectKeptIn(page, 'No place yet', unplaced);

	// One picked and not saved doesn't come back, and saving something else picks none.
	await keptIn(page).selectOption('Freezer');
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await tahini.click();
	await expectKeptIn(page, 'No place yet', unplaced);
	await sheet(page).getByLabel('Notes').fill('Stir first');
	await saveSheet(page);
	await tahini.click();
	await expectKeptIn(page, 'No place yet', unplaced);

	await keptIn(page).selectOption('Cupboard');
	await saveSheet(page);
	await tahini.click();
	await expectKeptIn(page, 'Cupboard', PLACES);
	await keptIn(page).selectOption('Household supplies');
	await saveSheet(page);

	// Renamed, it's kept where it was.
	await tahini.click();
	await sheet(page).getByLabel('Name').fill('Sesame paste');
	await saveSheet(page);
	await itemRow(page, 'Sesame paste').click();
	await expectKeptIn(page, 'Household supplies', PLACES);
});

// A change to an item's conversions shows the item as it is now in the open sheet (6.20).
test('keeps a place picked in the sheet when a conversion is added there, or else shows one saved since', async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Miso');
	const tahini = addItem(db, person.householdId, 'Tahini');
	const addConversion = async () => {
		await fillConversion(addConversionForm(page), ['1', 'jar', '16', 'oz']);
		await addConversionForm(page).getByRole('button', { name: 'Add' }).click();
		await expect(conversions(page)).toHaveText(['1 jar = 16 oz']);
	};
	await open(page, '/groceries/items');
	await itemRow(page, 'Miso').click();
	await keptIn(page).selectOption('Freezer');
	await addConversion();
	await expectKeptIn(page, 'Freezer', ['No place yet', ...PLACES]);
	await saveSheet(page);
	await itemRow(page, 'Miso').click();
	await expectKeptIn(page, 'Freezer', PLACES);
	await sheet(page).getByRole('button', { name: 'Close' }).click();

	await itemRow(page, 'Tahini').click();
	db.prepare("update items set place = 'cupboard' where id = ?").run(tahini);
	await addConversion();
	await expectKeptIn(page, 'Cupboard', PLACES);
});

test('keeps a place someone else saved while the sheet was open, unless it was changed here too', async ({
	page,
	db,
	person
}) => {
	const butter = addItem(db, person.householdId, 'Butter', { place: 'fridge' });
	const move = db.prepare('update items set place = ? where id = ?');
	await open(page, '/groceries/items');
	await itemRow(page, 'Butter').click();
	move.run('freezer', butter);
	await expectKeptIn(page, 'Fridge', PLACES);
	await sheet(page).getByLabel('Notes').fill('Salted');
	await saveSheet(page);
	await itemRow(page, 'Butter').click();
	await expectKeptIn(page, 'Freezer', PLACES);

	move.run('fridge', butter);
	await keptIn(page).selectOption('Cupboard');
	await saveSheet(page);
	await itemRow(page, 'Butter').click();
	await expectKeptIn(page, 'Cupboard', PLACES);
});

test("marks an item Always have in place of an amount on hand and a minimum", async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Salt', {
		stock: { quantity: 1, unit: 'box' },
		minimum: { quantity: 2, unit: 'boxes' }
	});
	const salt = itemRow(page, 'Salt');
	await open(page, '/groceries/items');
	await salt.click();
	await expect(alwaysHave(page)).not.toBeChecked();

	// While it's checked there's no amount to fill in. What was typed is there again after, and
	// doesn't stop Save, though it couldn't be saved itself.
	await onHand(page).fill('-3');
	await alwaysHave(page).check();
	await expect(onHand(page)).toBeHidden();
	await expect(onHandUnit(page)).toBeHidden();
	await expect(minimum(page)).toBeHidden();
	await expect(minimumUnit(page)).toBeHidden();
	await alwaysHave(page).uncheck();
	await expect(onHand(page)).toHaveValue('-3');
	await expect(minimum(page)).toHaveValue('2');
	await alwaysHave(page).check();
	await saveSheet(page);
	await expect(salt).toHaveText('Salt Always have');

	// It stays through other changes.
	await salt.click();
	await expect(alwaysHave(page)).toBeChecked();
	await expect(onHand(page)).toBeHidden();
	await sheet(page).getByLabel('Notes').fill('Kosher');
	await saveSheet(page);
	await expect(salt).toHaveText('Salt Always have Kosher');

	// Unchecked, the item isn't counted. The amount from before could be long out of date.
	await salt.click();
	await alwaysHave(page).uncheck();
	await expect(onHand(page)).toHaveValue('');
	await expect(minimum(page)).toHaveValue('');
	await saveSheet(page);
	await expect(salt).toHaveText('Salt Not counted Kosher');
});

// The list doesn't update while it's open (6.11), so the sheet can show an amount from before
// groceries were received (6.20, MEA-330).
test("keeps what was received while an item's sheet was open, unless its amount was changed", async ({
	page,
	context,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	const eggs = itemRow(page, 'Eggs');
	addLine(
		db,
		person.householdId,
		addItem(db, person.householdId, 'Eggs', { stock: { quantity: 6, unit: null } }),
		walmart
	);
	await open(page, '/groceries/items');
	await eggs.click();
	await sheet(page).getByLabel('Notes').fill('Large');

	const phone = await context.newPage();
	await open(phone, '/groceries');
	await phone.getByRole('button', { name: 'Mark received: Eggs' }).click();
	const undo = phone.getByRole('button', { name: 'Undo received: Eggs' });
	await expect(undo).toBeEnabled();

	await expect(onHand(page)).toHaveValue('6');
	await saveSheet(page);
	await expect(eggs).toContainText('Eggs 7 on hand Large');

	// Counted by hand meanwhile, it's what was typed.
	await eggs.click();
	await onHand(page).fill('10');
	await undo.click();
	await expect(phone.getByRole('button', { name: 'Mark received: Eggs' })).toBeEnabled();
	await saveSheet(page);
	await expect(eggs).toContainText('Eggs 10 on hand Large');
});

test("saves an item with more on hand than can be typed, as receiving can leave it (MEA-330)", async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Water', { stock: { quantity: 12_000, unit: 'ml' } });
	const water = itemRow(page, 'Water');
	await open(page, '/groceries/items');
	await water.click();
	await sheet(page).getByLabel('Notes').fill('Sparkling');
	await saveSheet(page);
	await expect(water).toHaveText('Water 12000 ml on hand Sparkling');
});

// How an item's units convert, and what Items asks about them (design 6.20, MEA-331).

/** Leaves an amount waiting for a conversion, or below 0 one to take off. */
function addWaiting(
	db: Database.Database,
	householdId: number,
	itemId: number,
	amount: { quantity: number; unit: string | null }
) {
	db.prepare(
		'insert into waiting_amounts (household_id, item_id, quantity, unit) values (?, ?, ?, ?)'
	).run(householdId, itemId, amount.quantity, amount.unit);
}

/** What Items asks: each item, what's on hand of it and what's waiting. */
const questions = (page: Page) => page.locator('main > section li > p');
const answerForm = (page: Page, item: string) =>
	page.getByRole('form', { name: `Conversion for ${item}` });
const addConversionForm = (page: Page) =>
	sheet(page).getByRole('form', { name: 'Add a conversion' });
/** What the open sheet says converts. */
const conversions = (page: Page) => sheet(page).locator('section li span');

type ConversionFields = [quantity: string, unit: string, equalsQuantity: string, equalsUnit: string];

const conversionFields = (form: Locator) =>
	['First amount', 'First unit', 'Second amount', 'Second unit'].map((name) =>
		form.getByLabel(name)
	);

async function fillConversion(form: Locator, values: ConversionFields) {
	for (const [index, field] of conversionFields(form).entries()) await field.fill(values[index]!);
}

async function expectConversion(form: Locator, values: ConversionFields) {
	for (const [index, field] of conversionFields(form).entries()) {
		await expect(field).toHaveValue(values[index]!);
	}
}

test("asks how an amount's unit converts, and makes the change once someone says", async ({
	page,
	db,
	person
}) => {
	const { householdId } = person;
	const flour = addItem(db, householdId, 'Flour', { stock: { quantity: 3, unit: 'cup' } });
	addWaiting(db, householdId, flour, { quantity: 5, unit: 'lb' });
	const onion = addItem(db, householdId, 'Onion', { stock: { quantity: 4, unit: 'cups' } });
	addWaiting(db, householdId, onion, { quantity: -2, unit: null });
	const said = page.locator('main > p[role="status"]');

	await open(page, '/groceries/items');
	await expect(questions(page)).toHaveText([
		'Flour 3 cups on hand, 5 lb to add',
		'Onion 4 cups on hand, 2 to take off'
	]);
	await expect(said).toHaveText('');
	const flourForm = answerForm(page, 'Flour');
	await expectConversion(flourForm, ['1', 'lb', '', 'cup']);
	// It starts from the unit the item was bought in. The empty unit of a count names the item.
	const onionForm = answerForm(page, 'Onion');
	await expectConversion(onionForm, ['1', 'cup', '', '']);
	await expect(onionForm.getByLabel('Second unit')).toHaveAttribute('placeholder', 'Onion');

	// An answer that leaves the amount without a way to convert is refused, and stays as typed.
	await fillConversion(flourForm, ['1', 'cup', '120', 'g']);
	await flourForm.getByRole('button', { name: 'Save' }).click();
	await expect(flourForm.getByRole('alert')).toHaveText(
		"That doesn't say how to convert lb to cups"
	);
	await expectConversion(flourForm, ['1', 'cup', '120', 'g']);
	await expect(itemRow(page, 'Flour')).toHaveText('Flour 3 cups on hand');

	// Any units that say it will do. The next question has focus after it.
	await fillConversion(flourForm, ['1', 'cup', '4.25', 'oz']);
	await flourForm.getByRole('button', { name: 'Save' }).click();
	await expect(said).toHaveText('Flour: 21.82 cups on hand.');
	await expect(itemRow(page, 'Flour')).toHaveText('Flour 21.82 cups on hand');
	await expect(questions(page)).toHaveText(['Onion 4 cups on hand, 2 to take off']);
	const count = onionForm.getByLabel('Second amount');
	await expect(count).toBeFocused();

	// After the last, its item does.
	await count.fill('1');
	await count.press('Enter');
	await expect(said).toHaveText('Onion: 2 cups on hand.');
	await expect(questions(page)).toHaveCount(0);
	await expect(itemRow(page, 'Onion')).toBeFocused();

	// Kept, it isn't asked again.
	await itemRow(page, 'Flour').click();
	await expect(conversions(page)).toHaveText(['1 cup = 4.25 oz']);
});

test("keeps an answer that couldn't reach Meals, and the search and list it was given in", async ({
	page,
	db,
	person
}) => {
	const flour = addItem(db, person.householdId, 'Flour', { stock: { quantity: 3, unit: 'cups' } });
	addWaiting(db, person.householdId, flour, { quantity: 5, unit: 'lb' });
	db.prepare('update items set archived_at = 0 where id = ?').run(flour);
	// An archived item's question is with the archived items.
	await open(page, '/groceries/items');
	await expect(questions(page)).toHaveCount(0);
	await open(page, '/groceries/items?archived=1&q=flo');
	const form = answerForm(page, 'Flour');
	await form.getByLabel('Second amount').fill('3.6');
	const reconnect = await dropActions(page);
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(form.getByRole('alert')).toHaveText(UNREACHABLE);
	await expectConversion(form, ['1', 'lb', '3.6', 'cups']);

	await reconnect();
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(itemRow(page, 'Flour')).toHaveText('Flour 21 cups on hand');
	await expect(page).toHaveURL('/groceries/items?archived=1&q=flo');
});

test("adds and removes an item's conversions in its sheet", async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Yellow Onions', { stock: { quantity: 2, unit: 'cups' } });
	const onions = itemRow(page, 'Yellow Onions');
	const form = addConversionForm(page);
	const add = form.getByRole('button', { name: 'Add' });
	await open(page, '/groceries/items');
	await onions.click();
	await sheet(page).getByLabel('Notes').fill('Sweet');
	await expect(conversions(page)).toHaveCount(0);

	// Without a unit it's a count. The next one can be added after it, and the sheet's other fields
	// keep what was typed.
	await expectConversion(form, ['1', '', '', '']);
	await fillConversion(form, ['2', '', '1', 'cup']);
	await add.click();
	await expect(conversions(page)).toHaveText(['2 Yellow Onions = 1 cup']);
	await expectConversion(form, ['1', '', '', '']);
	await expect(add).toBeFocused();
	await fillConversion(form, ['1', 'cup', '5', 'oz']);
	await add.click();
	await expect(conversions(page)).toHaveText(['2 Yellow Onions = 1 cup', '1 cup = 5 oz']);

	// What converts already, here through both, is refused.
	await fillConversion(form, ['1', '', '3', 'oz']);
	await add.click();
	await expect(form.getByRole('alert')).toHaveText('Meals already converts between those units');
	await expectConversion(form, ['1', '', '3', 'oz']);

	await sheet(page).getByRole('button', { name: 'Remove 1 cup = 5 oz' }).click();
	await expect(conversions(page)).toHaveText(['2 Yellow Onions = 1 cup']);
	await expect(add).toBeFocused();
	await add.click();
	await expect(conversions(page)).toHaveText(['2 Yellow Onions = 1 cup', '1 Yellow Onion = 3 oz']);
	await saveSheet(page);
	await expect(onions).toHaveText('Yellow Onions 2 cups on hand Sweet');

	// What was typed and not added doesn't come back, and an item they always have needs none.
	await onions.click();
	await form.getByLabel('Second unit').fill('bag');
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await onions.click();
	await expectConversion(form, ['1', '', '', '']);
	await alwaysHave(page).check();
	await expect(conversions(page).first()).toBeHidden();
	await expect(form).toBeHidden();
});

test("makes the change that was waiting for a conversion added in the item's sheet", async ({
	page,
	db,
	person
}) => {
	const flour = addItem(db, person.householdId, 'Flour', { stock: { quantity: 3, unit: 'cups' } });
	addWaiting(db, person.householdId, flour, { quantity: 5, unit: 'lb' });
	await open(page, '/groceries/items');
	await itemRow(page, 'Flour').click();
	const waiting = sheet(page).getByText('5 lb to add');
	await expect(waiting).toBeVisible();
	await fillConversion(addConversionForm(page), ['1', 'lb', '3.6', 'cups']);
	await addConversionForm(page).getByRole('button', { name: 'Add' }).click();
	await expect(onHand(page)).toHaveValue('21');
	await expect(waiting).toHaveCount(0);
	await sheet(page).getByLabel('Notes').fill('Bread');
	await saveSheet(page);
	await expect(itemRow(page, 'Flour')).toHaveText('Flour 21 cups on hand Bread');
	await expect(questions(page)).toHaveCount(0);
});

test("keeps a count typed in the sheet when a conversion added there changes what's on hand", async ({
	page,
	db,
	person
}) => {
	const rice = addItem(db, person.householdId, 'Rice', { stock: { quantity: 3, unit: 'cups' } });
	addWaiting(db, person.householdId, rice, { quantity: 2, unit: 'lb' });
	await open(page, '/groceries/items');
	await itemRow(page, 'Rice').click();
	await onHand(page).fill('10');
	await fillConversion(addConversionForm(page), ['1', 'lb', '2.5', 'cups']);
	await addConversionForm(page).getByRole('button', { name: 'Add' }).click();
	await expect(conversions(page)).toHaveText(['1 lb = 2.5 cups']);
	await expect(itemRow(page, 'Rice')).toHaveText('Rice 8 cups on hand');
	await expect(onHand(page)).toHaveValue('10');
	await saveSheet(page);
	await expect(itemRow(page, 'Rice')).toHaveText('Rice 10 cups on hand');
});

test("stops asking about an item once someone counts it", async ({ page, db, person }) => {
	const flour = addItem(db, person.householdId, 'Flour', { stock: { quantity: 3, unit: 'cups' } });
	addWaiting(db, person.householdId, flour, { quantity: 5, unit: 'lb' });
	await open(page, '/groceries/items');
	await itemRow(page, 'Flour').click();
	await sheet(page).getByLabel('Notes').fill('Bread');
	await saveSheet(page);
	await expect(questions(page)).toHaveText(['Flour 3 cups on hand, 5 lb to add']);

	await itemRow(page, 'Flour').click();
	await onHand(page).fill('6');
	await onHandUnit(page).fill('lb');
	await saveSheet(page);
	await expect(itemRow(page, 'Flour')).toHaveText('Flour 6 lb on hand Bread');
	await expect(questions(page)).toHaveCount(0);
});

test("takes what a past dinner used off what's on hand, and follows changes to it (MEA-332)", async ({
	page,
	db,
	person
}) => {
	const now = today();
	const yesterday = addDays(now, -1);
	addItem(db, person.householdId, 'Flour', { stock: { quantity: 10, unit: 'cups' } });
	const pancakes = addRecipe(db, person.householdId, {
		name: 'Pancakes',
		servings: 4,
		ingredients: [{ item: 'Flour', amount: 2, unit: 'cup' }]
	});
	for (const date of [yesterday, now]) {
		addDinner(db, person.householdId, date, { dishes: [[pancakes, 'main']] });
	}
	// As if the household's dinners began to come off before yesterday.
	const before = addDays(now, -2);
	db.prepare(
		'update households set dinners_used_from = ?, dinners_used_through = ? where id = ?'
	).run(before, before, person.householdId);

	const flour = itemRow(page, 'Flour');
	await open(page, '/groceries/items');
	await expect(flour).toHaveText('Flour 8 cups on hand');

	await open(page, `/menu/${yesterday}`);
	await page.getByLabel('Servings', { exact: true }).fill('8');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/menu\?week=/);
	await open(page, '/groceries/items');
	await expect(flour).toHaveText('Flour 6 cups on hand');

	await open(page, `/menu/${yesterday}`);
	await pickAction(page, 'Clear');
	await page.getByRole('dialog').getByRole('button', { name: 'Clear' }).click();
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await open(page, '/groceries/items');
	await expect(flour).toHaveText('Flour 10 cups on hand');
});

test("moves a standard item to the household's list once it's used or changed", async ({
	page,
	db,
	person
}) => {
	addStandardItems(db, person.householdId, ['Apples', 'Bananas', 'Carrots', 'Limes']);
	// None used yet, so only More items shows.
	await open(page, '/groceries/items');
	await expect(page.locator('main > ul')).toHaveCount(0);
	await expect(moreNames(page)).toHaveText(['Apples', 'Bananas', 'Carrots', 'Limes']);

	// Bananas goes on the list. The save gives all four their standard images (6.14), which leave
	// the others under More items.
	await open(page, '/groceries');
	const add = page.getByRole('form', { name: 'Add to the list' });
	await add.getByRole('combobox', { name: 'Item' }).fill('Bananas');
	await add.getByRole('button', { name: 'Add' }).click();
	await expect(itemRow(page, 'Bananas')).toBeVisible();
	await open(page, '/groceries/items');
	await expect(ownNames(page)).toHaveText(['Bananas']);
	await moreHeader(page).click();
	await expect(moreNames(page)).toHaveText(['Apples', 'Carrots', 'Limes']);
	for (const name of ['Apples', 'Carrots', 'Limes']) {
		expect(await loadedWidth(itemRow(page, name).locator('img'))).toBe(400);
	}

	// Given notes, Apples is the household's own.
	await itemRow(page, 'Apples').click();
	await sheet(page).getByLabel('Notes').fill('Honeycrisp');
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(ownNames(page)).toHaveText(['Apples', 'Bananas']);
	await expect(moreNames(page)).toHaveText(['Carrots', 'Limes']);

	// Counted, even as none left, Limes is too, and so is Carrots while it's moved from where it
	// started (6.21).
	await itemRow(page, 'Limes').click();
	await onHand(page).fill('0');
	await saveSheet(page);
	await expect(ownNames(page)).toHaveText(['Apples', 'Bananas', 'Limes']);
	await expect(moreNames(page)).toHaveText(['Carrots']);
	for (const [place, own] of [
		['Cupboard', ['Apples', 'Bananas', 'Carrots', 'Limes']],
		['Fridge', ['Apples', 'Bananas', 'Limes']]
	] as const) {
		await itemRow(page, 'Carrots').click();
		await keptIn(page).selectOption(place);
		await saveSheet(page);
		await expect(ownNames(page)).toHaveText([...own]);
	}
	await expect(moreNames(page)).toHaveText(['Carrots']);
	// More items went while it was empty, so it's folded again.
	await moreHeader(page).click();

	// Archived, Carrots is with the archived items and More items goes, and restored, it's back.
	await itemRow(page, 'Carrots').click();
	await sheet(page).getByRole('button', { name: 'Archive' }).click();
	await sheet(page).last().getByRole('button', { name: 'Archive' }).click();
	await expect(moreItems(page)).toHaveCount(0);
	await expect(ownNames(page)).toHaveText(['Apples', 'Bananas', 'Limes']);
	await page.getByRole('link', { name: 'Show archived items' }).click();
	await expect(ownNames(page)).toHaveText(['Carrots']);
	await itemRow(page, 'Carrots').click();
	await sheet(page).getByRole('button', { name: 'Restore' }).click();
	await expect(paragraph(page, 'No items.')).toBeVisible();
	await page.getByRole('link', { name: 'Show active items' }).click();
	await expect(moreNames(page)).toHaveText(['Carrots']);

	// A link to it opens its sheet.
	const carrots = db
		.prepare('select id from items where household_id = ? and name = ?')
		.pluck()
		.get(person.householdId, 'Carrots') as number;
	await open(page, `/groceries/items?item=${carrots}`);
	await expect(sheet(page).getByLabel('Name')).toHaveValue('Carrots');
});

test('shows the line under an item only for its store or when it was last bought', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	addItem(db, person.householdId, 'Dish soap');
	addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	// Bought at Aldi with no store since, as when buying it again is undone (6.3).
	const eggs = addItem(db, person.householdId, 'Eggs');
	const received = Date.UTC(2025, 2, 15, 2, 0);
	db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, ordered_at, received_at) values (?, ?, 1, ?, 'received', ?, ?, ?)"
	).run(person.householdId, eggs, aldi, received, received, received);

	await open(page, '/groceries/items');
	await expect(ownNames(page)).toHaveText(['Dish soap', 'Eggs', 'Milk']);
	await expect(itemRow(page, 'Dish soap').locator('.small')).toHaveCount(0);
	await expect(itemRow(page, 'Milk').locator('.small')).toHaveText(['Aldi']);
	await expect(itemRow(page, 'Eggs').locator('.small')).toHaveText([
		'Last bought Fri, Mar 14, 2025 at Aldi'
	]);
	await expect(page.getByText('No store yet')).toHaveCount(0);
});

for (const width of [320, 412]) {
	test(`fits More items on a ${width} px phone`, async ({ page, db, person }) => {
		await page.setViewportSize({ width, height: 800 });
		addStandardItems(db, person.householdId, ['All-Purpose Cleaner', 'Frozen Mixed Vegetables']);
		// As wide as an amount on hand gets, in a unit as long as one can be.
		addItem(db, person.householdId, 'Dish soap', {
			stock: { quantity: 1234.56, unit: 'W'.repeat(20) }
		});
		await open(page, '/groceries/items');
		await moreHeader(page).click();
		await expectMoreOpen(page, true);

		// Nothing goes past the screen's edge, its card stands apart from the list's, its header is
		// a full tap target across the card, and the items under it line up with the list's.
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			)
		).toBe(0);
		const list = (await page.locator('main > ul').boundingBox())!;
		const header = (await moreHeader(page).boundingBox())!;
		const card = (await moreItems(page).boundingBox())!;
		expect(card.y - (list.y + list.height)).toBeCloseTo(16, 0);
		expect(header.height).toBeGreaterThanOrEqual(44);
		expect(header.width).toBeCloseTo(card.width - 2, 0);
		const left = await textLeft(itemRow(page, 'Dish soap'));
		for (const name of ['All-Purpose Cleaner', 'Frozen Mixed Vegetables']) {
			expect(await textLeft(itemRow(page, name))).toBeCloseTo(left, 0);
		}
	});
}

test.describe('on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

	test('shows each image beside its item', async ({ page, db, person }) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: walmart });
		addLine(db, person.householdId, milk, walmart);
		await giveImage(page, db, milk);

		await open(page, '/groceries');
		const line = page.getByRole('button', { name: /^Milk/ });
		await expectBeside(line.locator('img'), line.getByText('Milk', { exact: true }), 40);
		await page.getByRole('combobox', { name: 'Item' }).fill('m');
		const suggested = page.getByRole('option', { name: 'Milk' }).locator('img');
		expect(await loadedWidth(suggested)).toBe(400);
		expect(await suggested.boundingBox()).toMatchObject({ width: 32, height: 32 });

		await open(page, '/groceries/items');
		const row = itemRow(page, 'Milk');
		await expectBeside(row.locator('img'), row.getByText('Milk', { exact: true }), 48);
		await row.click();
		const preview = imageGroup(page).locator('img');
		expect(await loadedWidth(preview)).toBe(400);
		expect(await preview.boundingBox()).toMatchObject({ width: 96, height: 96 });
	});
});

test('rejects a sign-in callback that did not start here', async ({ page }) => {
	await page.goto('/login/google/callback?code=abc&state=forged');
	// Back on the sign-in page, which says so (6.1).
	await expect(page).toHaveURL(/\/login\?error=cancelled$/);
	await expect(page.getByText('Sign-in was cancelled or expired.')).toBeVisible();
});

test('shows the invite-only page only the address that was really used', async ({
	page,
	context,
	baseURL
}) => {
	await context.addCookies([
		{ name: 'not_invited_email', value: 'stranger@example.com', url: `${baseURL}/not-invited` }
	]);
	await page.goto('/not-invited');
	await expect(page.getByText("stranger@example.com hasn't been invited.")).toBeVisible();

	// Text in the URL is ignored, so nobody can make the page say something else.
	await context.clearCookies();
	await page.goto('/not-invited?email=Your%20account%20is%20locked');
	await expect(page.getByText("This account hasn't been invited.")).toBeVisible();
});
