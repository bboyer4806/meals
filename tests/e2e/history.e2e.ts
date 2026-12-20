import type { Locator, Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import {
	UNREACHABLE,
	addItem,
	addPhotoFiles,
	addStore,
	dayLabel,
	dropActions,
	expect,
	makeJpeg,
	open,
	test,
	today
} from './fixtures.ts';

/** Receives `count` lines of the item at the store, a millisecond apart, numbered by quantity. */
function receiveLines(
	db: Database.Database,
	householdId: number,
	store: number,
	name: string,
	count: number
) {
	const item = addItem(db, householdId, name, { defaultStoreId: store });
	const insert = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, ordered_at, received_at) values (?, ?, ?, ?, 'received', ?, ?, ?)"
	);
	const now = Date.now();
	for (let number = 1; number <= count; number += 1) {
		const at = now - number;
		insert.run(householdId, item, number, store, at, at, at);
	}
}

test('shows the year on dates from earlier years', async ({ page, db, person }) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const receive = (name: string, at: number) => {
		const item = addItem(db, person.householdId, name, { defaultStoreId: aldi });
		db.prepare(
			"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, ordered_at, received_at) values (?, ?, 1, ?, 'received', ?, ?, ?)"
		).run(person.householdId, item, aldi, at, at, at);
	};
	receive('Bread', Date.now());
	// Noon on Sun, Oct 19, 2025 in Chicago, where the household is.
	receive('Milk', Date.UTC(2025, 9, 19, 17, 0));

	await page.goto('/groceries/history');
	await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
		dayLabel(today()),
		'Sun, Oct 19, 2025'
	]);
});

// Show older adds the older lines below the ones read, and Back leaves History (design 7, MEA-137).
test("Show older keeps the reader's place and adds no Back step", async ({ page, db, person }) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	receiveLines(db, person.householdId, aldi, 'Milk', 150);
	const lines = page.locator('section.card li');
	const showOlder = page.getByRole('link', { name: 'Show older' });
	const scrollY = () => page.evaluate(() => window.scrollY);

	await page.goto('/groceries');
	await open(page, '/groceries/history');
	await expect(lines).toHaveCount(100);
	// With no search, its address has no q.
	await expect(showOlder).toHaveAttribute('href', '?show=200');

	// At the bottom of the newest 100.
	await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
	const scrolled = await scrollY();
	expect(scrolled).toBeGreaterThan(0);
	const where = await lines.nth(99).boundingBox();

	await showOlder.click();
	await expect(lines).toHaveCount(150);
	await expect(page).toHaveURL(/\/groceries\/history\?show=200$/);
	expect(await scrollY()).toBe(scrolled);
	expect(await lines.nth(99).boundingBox()).toEqual(where);
	await expect(lines.nth(100)).toBeInViewport();
	await expect(showOlder).toHaveCount(0);

	await page.goBack();
	await expect(page).toHaveURL(/\/groceries$/);
});

test('Show older keeps the search', async ({ page, db, person }) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	receiveLines(db, person.householdId, aldi, 'Milk', 150);
	// Received too, and left out by the search.
	receiveLines(db, person.householdId, aldi, 'Bread', 1);
	const lines = page.locator('section.card li');
	const showOlder = page.getByRole('link', { name: 'Show older' });

	await open(page, '/groceries/history?q=milk');
	await expect(showOlder).toHaveAttribute('href', '?q=milk&show=200');

	await showOlder.click();
	await expect(lines).toHaveCount(150);
	await expect(page).toHaveURL(/\/groceries\/history\?q=milk&show=200$/);
	await expect(page.getByLabel('Search history')).toHaveValue('milk');
});

test('says when a search found more than the page shows (MEA-171)', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	receiveLines(db, person.householdId, aldi, 'Milk', 150);
	receiveLines(db, person.householdId, aldi, 'Bread', 1);
	const search = page.getByLabel('Search history');
	const status = page.getByRole('status');

	await open(page, '/groceries/history');
	await expect(status).toHaveText('More than 100 items received');
	await search.fill('bread');
	await expect(status).toHaveText('1 item received');
	await search.fill('milk');
	await expect(status).toHaveText('More than 100 items received');
	// Show older shows the rest, and says how many there are.
	await page.getByRole('link', { name: 'Show older' }).click();
	await expect(status).toHaveText('150 items received');
});

// Add again (design 6.4 and 7, Grocery History; MEA-295).

type LineSeed = {
	store: number | null;
	quantity?: number;
	unit?: string;
	note?: string;
	status?: 'to_order' | 'ordered' | 'received';
};

/** Writes a line of the item straight into the list, received unless `status` says otherwise. */
function addLine(db: Database.Database, householdId: number, item: number, line: LineSeed): number {
	const status = line.status ?? 'received';
	const now = Date.now();
	return Number(
		db
			.prepare(
				'insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, note, created_at, ordered_at, received_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
			)
			.run(
				householdId,
				item,
				line.quantity ?? 1,
				line.unit ?? null,
				line.store,
				status,
				line.note ?? null,
				now,
				status === 'to_order' ? null : now,
				status === 'received' ? now : null
			).lastInsertRowid
	);
}

/** The household's lines To Order, oldest first, as stored. */
function toOrder(db: Database.Database, householdId: number) {
	return db
		.prepare(
			"select item_id as itemId, quantity, unit, store_id as storeId, note from grocery_needs where household_id = ? and status = 'to_order' order by id"
		)
		.all(householdId);
}

/** A line in Grocery History, by its item's name. */
function historyLine(page: Page, name: string): Locator {
	return page.locator('section.card li').filter({ has: page.getByText(name, { exact: true }) });
}

function addAgain(page: Page, name: string): Locator {
	return page.getByRole('button', { name: `Add again: ${name}`, exact: true });
}

function added(line: Locator): Locator {
	return line.getByText('Added', { exact: true });
}

test("Add again adds the line's item with its amount at its store, without its note", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const costco = addStore(db, person.householdId, 'Costco');
	// Bought at Costco since, so that's its usual store now.
	const tortillas = addItem(db, person.householdId, 'Tortillas', { defaultStoreId: costco });
	const received = addLine(db, person.householdId, tortillas, {
		quantity: 2,
		unit: 'packs',
		store: aldi,
		note: 'The corn ones'
	});
	const stored = () => db.prepare('select * from grocery_needs where id = ?').get(received);
	const before = stored();
	const line = historyLine(page, 'Tortillas');

	await open(page, '/groceries/history');
	await expect(line).toContainText('Tortillas 2 packs Aldi The corn ones');
	await addAgain(page, 'Tortillas').click();
	await expect(added(line)).toBeVisible();
	await expect(addAgain(page, 'Tortillas')).toHaveCount(0);

	expect(toOrder(db, person.householdId)).toEqual([
		{ itemId: tortillas, quantity: 2, unit: 'packs', storeId: aldi, note: null }
	]);
	// The line in history stays as it was, and so do the item's usual store and the page.
	expect(stored()).toEqual(before);
	expect(db.prepare('select default_store_id from items where id = ?').pluck().get(tortillas)).toBe(
		costco
	);
	await expect(line).toContainText('Tortillas 2 packs Aldi The corn ones');
});

test('Add again keeps the search, the place in the list and the older lines Show older added', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	receiveLines(db, person.householdId, aldi, 'Milk', 150);
	receiveLines(db, person.householdId, aldi, 'Bread', 1);
	const lines = page.locator('section.card li');
	const scrollY = () => page.evaluate(() => window.scrollY);

	await open(page, '/groceries/history?q=milk');
	await page.getByRole('link', { name: 'Show older' }).click();
	await expect(lines).toHaveCount(150);
	// Among the older lines, scrolled to.
	const line = lines.nth(119);
	await line.scrollIntoViewIfNeeded();
	const scrolled = await scrollY();
	expect(scrolled).toBeGreaterThan(0);
	const where = await line.boundingBox();

	await line.getByRole('button', { name: 'Add again: Milk' }).click();
	await expect(added(line)).toBeVisible();
	await expect(lines).toHaveCount(150);
	await expect(page).toHaveURL(/\/groceries\/history\?q=milk&show=200$/);
	await expect(page.getByLabel('Search history')).toHaveValue('milk');
	expect(await scrollY()).toBe(scrolled);
	// Added takes the button's room, so the line doesn't move or change size.
	expect(await line.boundingBox()).toEqual(where);
	expect(toOrder(db, person.householdId)).toMatchObject([{ quantity: 120, storeId: aldi }]);
});

test("Add again uses the item's usual store once the line's is archived, or No store", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const costco = addStore(db, person.householdId, 'Costco');
	const eggs = addItem(db, person.householdId, 'Eggs', { defaultStoreId: aldi });
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: costco });
	addLine(db, person.householdId, eggs, { store: costco });
	addLine(db, person.householdId, milk, { store: costco });
	db.prepare('update stores set archived_at = 1 where id = ?').run(costco);

	await open(page, '/groceries/history');
	await addAgain(page, 'Eggs').click();
	await expect(added(historyLine(page, 'Eggs'))).toBeVisible();
	// Milk's usual store is Costco too.
	await addAgain(page, 'Milk').click();
	await expect(added(historyLine(page, 'Milk'))).toBeVisible();
	expect(toOrder(db, person.householdId)).toEqual([
		{ itemId: eggs, quantity: 1, unit: null, storeId: aldi, note: null },
		{ itemId: milk, quantity: 1, unit: null, storeId: null, note: null }
	]);
});

test('Add again asks before restoring an archived item, and Cancel changes nothing', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	addLine(db, person.householdId, milk, { quantity: 2, unit: 'gal', store: aldi });
	db.prepare('update items set archived_at = 1 where id = ?').run(milk);
	const archivedAt = () => db.prepare('select archived_at from items where id = ?').pluck().get(milk);
	const dialog = page.getByRole('dialog');

	await open(page, '/groceries/history');
	await addAgain(page, 'Milk').click();
	await expect(dialog).toContainText('Milk is archived. Restore it and add it to the list?');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(addAgain(page, 'Milk')).toBeVisible();
	expect(archivedAt()).toBe(1);
	expect(toOrder(db, person.householdId)).toEqual([]);

	await addAgain(page, 'Milk').click();
	await dialog.getByRole('button', { name: 'Restore and add' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(added(historyLine(page, 'Milk'))).toBeVisible();
	expect(archivedAt()).toBeNull();
	expect(toOrder(db, person.householdId)).toEqual([
		{ itemId: milk, quantity: 2, unit: 'gal', storeId: aldi, note: null }
	]);
});

test('Add again asks about an item already on the list, and Update leaves it one line', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const butter = addItem(db, person.householdId, 'Butter', { defaultStoreId: aldi });
	addLine(db, person.householdId, butter, { quantity: 2, unit: 'lb', store: aldi });
	// On the list twice, in two units.
	addLine(db, person.householdId, butter, { quantity: 1, unit: 'cup', store: null, status: 'to_order' });
	addLine(db, person.householdId, butter, { quantity: 1, unit: 'lb', store: aldi, status: 'to_order' });
	const dialog = page.getByRole('dialog');

	await open(page, '/groceries/history');
	await addAgain(page, 'Butter').click();
	await expect(dialog).toContainText('Already on the list: 1 cup and 1 lb.');
	// With two units there's no one sum, so it suggests what was bought.
	await expect(dialog.getByLabel('Quantity')).toHaveValue('2');
	await expect(dialog.getByLabel('Unit')).toHaveValue('lb');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	expect(toOrder(db, person.householdId)).toHaveLength(2);

	await addAgain(page, 'Butter').click();
	await dialog.getByLabel('Quantity').fill('3');
	await dialog.getByRole('button', { name: 'Update' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(added(historyLine(page, 'Butter'))).toBeVisible();
	expect(toOrder(db, person.householdId)).toEqual([
		{ itemId: butter, quantity: 3, unit: 'lb', storeId: null, note: null }
	]);
});

test('Add again asks about an item already ordered, and adds more to order', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	addLine(db, person.householdId, milk, { quantity: 2, unit: 'gal', store: aldi });
	addLine(db, person.householdId, milk, { quantity: 1, unit: 'gal', store: aldi, status: 'ordered' });
	const dialog = page.getByRole('dialog');

	await open(page, '/groceries/history');
	await addAgain(page, 'Milk').click();
	await expect(dialog).toContainText('Already ordered: 1 gal from Aldi.');
	await dialog.getByRole('button', { name: 'Add 2 gal more to order' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(added(historyLine(page, 'Milk'))).toBeVisible();
	expect(toOrder(db, person.householdId)).toEqual([
		{ itemId: milk, quantity: 2, unit: 'gal', storeId: aldi, note: null }
	]);
});

test('Add again tapped again while it’s on its way sends it once', async ({ page, db, person }) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	addLine(db, person.householdId, milk, { store: aldi });
	let sent = 0;
	await page.route(
		(url) => url.search === '?/addAgain',
		async (route) => {
			sent += 1;
			await new Promise((resolve) => setTimeout(resolve, 600));
			await route.continue();
		}
	);
	const button = addAgain(page, 'Milk');

	await open(page, '/groceries/history');
	await button.click();
	// Dimmed while it's on its way, and tapping it then does nothing.
	await expect(button).toHaveAttribute('aria-disabled', 'true');
	await button.click({ force: true });
	await button.click({ force: true });
	await expect(added(historyLine(page, 'Milk'))).toBeVisible();
	expect(sent).toBe(1);
	expect(toOrder(db, person.householdId)).toHaveLength(1);
});

test("Add again that can't reach Meals says so under its line, and can be tried again", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	addLine(db, person.householdId, milk, { store: aldi });
	const line = historyLine(page, 'Milk');
	const button = addAgain(page, 'Milk');

	await open(page, '/groceries/history');
	const reconnect = await dropActions(page);
	await button.click();
	await expect(line.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(button).toBeEnabled();
	expect(toOrder(db, person.householdId)).toEqual([]);

	await reconnect();
	await button.click();
	await expect(added(line)).toBeVisible();
	await expect(line.getByRole('alert')).toHaveCount(0);
	expect(toOrder(db, person.householdId)).toHaveLength(1);
});

test('Add again says so when its line is no longer in history', async ({ page, db, person }) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	const received = addLine(db, person.householdId, milk, { store: aldi });
	const line = historyLine(page, 'Milk');

	await open(page, '/groceries/history');
	// Undone on another phone, so it's back on the list.
	db.prepare("update grocery_needs set status = 'to_order', ordered_at = null, received_at = null where id = ?").run(received);
	await addAgain(page, 'Milk').click();
	await expect(line.getByRole('alert')).toHaveText('This line is no longer in Grocery History.');
	expect(toOrder(db, person.householdId)).toHaveLength(1);
});

test('Add again works from the keyboard, and focus stays on its line', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const milk = addItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	const eggs = addItem(db, person.householdId, 'Eggs', { defaultStoreId: aldi });
	addLine(db, person.householdId, milk, { store: aldi });
	// Eggs is newer, so it comes first.
	const newer = addLine(db, person.householdId, eggs, { store: aldi });
	db.prepare('update grocery_needs set received_at = received_at + 1 where id = ?').run(newer);
	db.prepare('update items set archived_at = 1 where id = ?').run(eggs);
	const dialog = page.getByRole('dialog');

	await open(page, '/groceries/history');
	await page.getByLabel('Search history').focus();
	await page.keyboard.press('Tab');
	await expect(addAgain(page, 'Eggs')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(addAgain(page, 'Milk')).toBeFocused();
	await page.keyboard.press('Enter');
	// Added takes the button's place, and its focus.
	await expect(added(historyLine(page, 'Milk'))).toBeFocused();

	// Closing a question gives focus back to the button, and an answer gives it to Added.
	await addAgain(page, 'Eggs').focus();
	await page.keyboard.press('Enter');
	await expect(dialog).toContainText('Eggs is archived.');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(addAgain(page, 'Eggs')).toBeFocused();
	await page.keyboard.press('Enter');
	await dialog.getByRole('button', { name: 'Restore and add' }).focus();
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(added(historyLine(page, 'Eggs'))).toBeFocused();
});

test('lines stay readable on a narrow phone, and line up with and without images', async ({
	page,
	db,
	person
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const store = addStore(db, person.householdId, 'Neighborhood Market on Main Street');
	// Names of every length up to the longest, so some end where "1 bunch" would wrap.
	const longest = 'Bananas from the farmers market';
	for (let length = 1; length <= longest.length; length += 1) {
		const name = longest.slice(0, length).trim();
		if (name !== longest.slice(0, length)) continue;
		const item = addItem(db, person.householdId, name);
		addLine(db, person.householdId, item, { quantity: 1, unit: 'bunch', store });
	}
	const photo = addPhotoFiles(
		await makeJpeg(page, { width: 80, height: 80 }),
		await makeJpeg(page, { width: 40, height: 40 })
	);
	db.prepare('update items set photo_key = ? where household_id = ? and name = ?').run(
		photo,
		person.householdId,
		longest
	);

	await open(page, '/groceries/history');
	const lines = page.locator('section.card li');
	await expect(lines.locator('img')).toHaveCount(1);
	const measured = await lines.evaluateAll((items) =>
		items.map((li) => {
			const box = (selector: string) => li.querySelector(selector)!.getBoundingClientRect();
			const thumb = li.firstElementChild!.getBoundingClientRect();
			return {
				thumb: [thumb.left, thumb.width],
				text: box('.grow').left,
				button: [box('.again button').left, box('.again button').right],
				textRight: box('.grow').right,
				amountLines: li.querySelector('.amount')!.getClientRects().length,
				overflows: li.scrollWidth > li.clientWidth
			};
		})
	);
	const [first] = measured;
	for (const line of measured) {
		expect(line.thumb).toEqual(first!.thumb);
		expect(line.text).toBe(first!.text);
		expect(line.button).toEqual(first!.button);
		expect(line.textRight).toBeLessThanOrEqual(line.button[0]!);
		expect(line.amountLines).toBe(1);
		expect(line.overflows).toBe(false);
	}
	// The button shows whole, inside the window.
	expect(first!.button[1]).toBeLessThanOrEqual(320);
});
