import type { Locator, Page, Request } from '@playwright/test';
import type Database from 'better-sqlite3';
import {
	UNREACHABLE,
	addItem as addCatalogItem,
	addPhotoFiles,
	addRecipe,
	addStore,
	dropActions,
	expect,
	lineCount,
	makeJpeg,
	open,
	paragraph,
	test
} from './fixtures.ts';

/** The light theme's --muted, the color of dimmed text (app.css). */
const MUTED = 'rgb(107, 88, 71)';

function addForm(page: Page) {
	return page.getByRole('form', { name: 'Add to the list' });
}

async function addItem(
	page: Page,
	item: { name: string; quantity?: string; unit?: string; store?: string }
) {
	const form = addForm(page);
	await form.getByRole('combobox', { name: 'Item' }).fill(item.name);
	await form.getByLabel('Quantity').fill(item.quantity ?? '1');
	await form.getByLabel('Unit').fill(item.unit ?? '');
	if (item.store) await form.getByLabel('Store').selectOption({ label: item.store });
	await form.getByRole('button', { name: 'Add' }).click();
}

async function addAndWait(page: Page, item: Parameters<typeof addItem>[1]) {
	await addItem(page, item);
	await expect(addForm(page).getByRole('combobox', { name: 'Item' })).toHaveValue('');
}

/** A group's card: its store's ⋯, and its heading and lines, which fold away. */
function group(page: Page, name: string) {
	return page.locator('div.group', { has: page.getByRole('heading', { name, exact: true }) });
}

/** A store's ⋯, named with the store (MEA-290). */
function actions(page: Page, store: string) {
	return page.getByRole('button', { name: `Actions for ${store}`, exact: true });
}

/** The sheet a store's ⋯ opens, titled with the store's name. */
function actionsSheet(page: Page, store: string) {
	return page.getByRole('dialog', { name: store, exact: true });
}

/** Taps a store's ⋯, then one of its sheet's buttons, such as "Mark 2 items ordered". */
async function markAll(page: Page, store: string, button: string) {
	await actions(page, store).click();
	await actionsSheet(page, store).getByRole('button', { name: button, exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Puts new items on the list to order at a store, or with no store for null. */
function addLines(
	db: Database.Database,
	householdId: number,
	storeId: number | null,
	names: string[]
) {
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at) values (?, ?, 1, ?, 'to_order', 0)"
	);
	for (const name of names) {
		addLine.run(householdId, addItemRow.run(householdId, name).lastInsertRowid, storeId);
	}
}

/**
 * Holds the page's requests for an action, such as '?/receive', as a slow connection would, until
 * `answer()` lets those sent so far through. `sent` counts them.
 */
async function slowAction(page: Page, search: string) {
	let open = () => {};
	let gate = new Promise<void>((resolve) => (open = resolve));
	const action = {
		sent: 0,
		answer() {
			open();
			gate = new Promise<void>((resolve) => (open = resolve));
		}
	};
	await page.route(
		(url) => url.search === search,
		async (route) => {
			action.sent += 1;
			await gate;
			await route.continue();
		}
	);
	return action;
}

/**
 * A finger pressed, moved `down` pixels (negative is up) in steps across the middle of what's
 * there, then lifted. Real touch input, as a phone sends it; page.mouse would send a mouse pointer
 * even on the Pixel 7.
 */
async function drag(on: Locator, down: number) {
	const box = await on.boundingBox();
	if (!box) throw new Error('Nothing there to drag');
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2 - down / 2;
	const cdp = await on.page().context().newCDPSession(on.page());
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
	for (let step = 1; step <= 8; step += 1) {
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchMove',
			touchPoints: [{ x, y: y + (down * step) / 8 }]
		});
	}
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await cdp.detach();
}

test('orders and receives a store, then suggests that store next time', async ({
	page,
	db,
	person
}) => {
	const walmartId = addStore(db, person.householdId, 'Walmart');
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');

	await addAndWait(page, { name: 'Milk', quantity: '2', unit: 'gal', store: 'Walmart' });
	await addItem(page, { name: 'Eggs', quantity: '1', unit: 'dozen', store: 'Walmart' });
	const walmart = group(page, 'Walmart');
	await expect(walmart.getByRole('button', { name: /Milk\s*2 gal/ })).toBeVisible();

	await markAll(page, 'Walmart', 'Mark 2 items ordered');
	await expect(walmart.getByRole('heading', { name: 'Ordered' })).toBeVisible();

	await markAll(page, 'Walmart', 'Mark 2 ordered items received');
	await expect(walmart.getByRole('heading', { name: 'Received today' })).toBeVisible();
	await expect(walmart.getByRole('button', { name: 'Undo received: Milk' })).toBeVisible();

	// The item now suggests Walmart and the unit used last time.
	const item = addForm(page).getByRole('combobox', { name: 'Item' });
	await item.fill('mil');
	await page.getByRole('option', { name: 'Milk' }).click();
	await expect(item).toHaveValue('Milk');
	await expect(addForm(page).getByLabel('Store')).toHaveValue(String(walmartId));
	await expect(addForm(page).getByLabel('Unit')).toHaveValue('gal');
	await addForm(page).getByRole('button', { name: 'Add' }).click();
	await expect(walmart.getByRole('button', { name: /Milk\s*1 gal/ })).toBeVisible();
	await expect(item).toHaveValue('');
});

// Receiving adds to the item's stock, and undoing takes it back off (design 6.20, MEA-330).
test("adds what's received to what Items says is on hand, until it's undone", async ({
	page,
	context,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Walmart');
	addCatalogItem(db, person.householdId, 'Milk', { stock: { quantity: 2, unit: 'qt' } });
	const items = await context.newPage();
	const expectOnHand = async (milk: string, yogurt: string) => {
		await open(items, '/groceries/items');
		await expect(items.locator('.item .name')).toHaveText(['Milk', 'Yogurt']);
		await expect(items.locator('.item .amount')).toHaveText([milk, yogurt]);
	};
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk', quantity: '1', unit: 'gal', store: 'Walmart' });
	await addAndWait(page, { name: 'Yogurt', quantity: '6', unit: 'cups', store: 'Walmart' });
	const undo = (name: string) => page.getByRole('button', { name: `Undo received: ${name}` });

	await page.getByRole('button', { name: 'Mark received: Milk' }).click();
	await expect(undo('Milk')).toBeEnabled();
	await expectOnHand('6 qt on hand', 'Not counted');

	// Not counted, Yogurt starts with what arrived.
	await page.getByRole('button', { name: /^Yogurt/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('4');
	await dialog.getByRole('button', { name: 'Save received' }).click();
	await expect(undo('Yogurt')).toBeEnabled();
	await expectOnHand('6 qt on hand', '4 cups on hand');

	for (const name of ['Milk', 'Yogurt']) {
		await undo(name).click();
		await expect(page.getByRole('button', { name: `Mark received: ${name}` })).toBeEnabled();
	}
	await expectOnHand('2 qt on hand', 'Not counted');
});

// Received in a unit that doesn't convert to the item's stock's, an amount waits until someone says
// how it does on Items, which the list links to after its groups, so none of them moves under a tap
// (design 6.20 and 7, Grocery list; MEA-331).
test("links to what Items asks about groceries received in another unit, until it's answered", async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Walmart');
	addCatalogItem(db, person.householdId, 'Flour', { stock: { quantity: 3, unit: 'cups' } });
	addCatalogItem(db, person.householdId, 'Rice', { stock: { quantity: 2, unit: 'cups' } });
	const links = page.getByRole('main').getByRole('link');
	const always = ['Items', 'Grocery History', 'Party lists'];
	const undo = (name: string) => page.getByRole('button', { name: `Undo received: ${name}` });
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Flour', quantity: '5', unit: 'lb', store: 'Walmart' });
	await addAndWait(page, { name: 'Rice', quantity: '2', unit: 'lb', store: 'Walmart' });
	await expect(links).toHaveText(always);

	await page.getByRole('button', { name: 'Mark received: Flour' }).click();
	await expect(links).toHaveText(["Answer 1 question about what's on hand", ...always]);
	await page.getByRole('button', { name: 'Mark received: Rice' }).click();
	await expect(links).toHaveText(["Answer 2 questions about what's on hand", ...always]);
	await undo('Rice').click();
	await expect(links).toHaveText(["Answer 1 question about what's on hand", ...always]);

	await links.first().click();
	await expect(page).toHaveURL('/groceries/items');
	const form = page.getByRole('form', { name: 'Conversion for Flour' });
	await form.getByLabel('Second amount').fill('3.6');
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(page.locator('.item .amount')).toHaveText(['21 cups on hand', '2 cups on hand']);

	// Undoing takes back off what the answer let it add.
	await open(page, '/groceries');
	await expect(links).toHaveText(always);
	await undo('Flour').click();
	await expect(page.getByRole('button', { name: 'Mark received: Flour' })).toBeEnabled();
	await open(page, '/groceries/items');
	await expect(page.locator('.item .amount')).toHaveText(['3 cups on hand', '2 cups on hand']);
});

// The list doesn't update while it's open (design 6.11), so Mark all sends the ids of the lines its
// button counted, and changes only those (6.2; MEA-68).
test('marks only the lines its button counted, and says how many changed', async ({
	page,
	db,
	person
}) => {
	const walmartId = addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk', store: 'Walmart' });
	await addAndWait(page, { name: 'Bread', store: 'Walmart' });
	const walmart = group(page, 'Walmart');
	await expect(walmart.getByRole('button', { name: /^Bread/ })).toBeVisible();
	const counted = db
		.prepare('select id from grocery_needs where household_id = ? order by id')
		.pluck()
		.all(person.householdId);
	/** The ids a Mark all sent, smallest first. */
	const sentIds = async (request: Promise<Request>) =>
		(new URLSearchParams((await request).postData() ?? '').get('ids') ?? '')
			.split(',')
			.map(Number)
			.sort((a, b) => a - b);

	// Meanwhile, someone else adds Eggs at Walmart from their phone.
	const item = db
		.prepare("insert into items (household_id, name, created_at) values (?, 'Eggs', 0)")
		.run(person.householdId).lastInsertRowid;
	const eggs = db
		.prepare(
			"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at) values (?, ?, 1, ?, 'to_order', 0)"
		)
		.run(person.householdId, item, walmartId).lastInsertRowid;
	const eggsStatus = () =>
		db.prepare('select status from grocery_needs where id = ?').pluck().get(eggs);

	const ordered = page.waitForRequest((request) => request.url().endsWith('?/orderAll'));
	await markAll(page, 'Walmart', 'Mark 2 items ordered');
	expect(await sentIds(ordered)).toEqual(counted);
	await expect(walmart.getByRole('status')).toHaveText('Marked 2 Walmart items as ordered.');
	await expect(walmart.getByRole('button', { name: /^Eggs/ })).toBeVisible();
	expect(eggsStatus()).toBe('to_order');

	// Then they order Eggs on their own.
	db.prepare("update grocery_needs set status = 'ordered', ordered_at = ? where id = ?").run(
		Date.now(),
		eggs
	);
	const received = page.waitForRequest((request) => request.url().endsWith('?/receiveAll'));
	await markAll(page, 'Walmart', 'Mark 2 ordered items received');
	expect(await sentIds(received)).toEqual(counted);
	await expect(walmart.getByRole('status')).toHaveText('Marked 2 Walmart items as received.');
	expect(eggsStatus()).toBe('ordered');
});

// A cookie keeps the groups collapsed on this device, so the server sends them closed and the
// list doesn't move once the page's script starts (design 7, Grocery list; MEA-134).
test('sends the groups collapsed on this device closed', async ({
	page,
	context,
	browser,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Walmart');
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk', store: 'Walmart' });
	await addAndWait(page, { name: 'Bread', store: 'Aldi' });
	const walmart = group(page, 'Walmart');
	const milk = walmart.getByRole('button', { name: /^Milk/ });
	await expect(milk).toBeVisible();
	// The page writes the cookie once a group has toggled, and the browser stores it a moment later.
	const collapsedCookie = async () =>
		(await context.cookies()).find((cookie) => cookie.name === 'collapsed_groups');

	await walmart.getByRole('heading', { name: 'Walmart' }).click();
	await expect(milk).toBeHidden();
	await expect.poll(collapsedCookie).toBeDefined();

	// A page whose script never runs shows the list as the server sent it.
	const noScript = await browser.newContext({ javaScriptEnabled: false });
	await noScript.addCookies(await context.cookies());
	const sent = await noScript.newPage();
	await sent.goto('/groceries');
	await expect(group(sent, 'Walmart').locator('details')).not.toHaveAttribute('open');
	await expect(group(sent, 'Aldi').locator('details')).toHaveAttribute('open');
	await noScript.close();

	// Opening the list sets the cookie again, since Safari keeps one the page sets for 7 days.
	const cookie = await collapsedCookie();
	if (!cookie) throw new Error('No cookie keeps the collapsed groups');
	await context.addCookies([{ ...cookie, expires: Date.now() / 1000 + 60 }]);
	await open(page, '/groceries');
	await expect(milk).toBeHidden();
	await expect
		.poll(async () => (await collapsedCookie())?.expires)
		.toBeGreaterThan(Date.now() / 1000 + 300 * 24 * 60 * 60);

	// Opening the group again is remembered too.
	await walmart.getByRole('heading', { name: 'Walmart' }).click();
	await expect(milk).toBeVisible();
	await expect.poll(collapsedCookie).toBeUndefined();
	await open(page, '/groceries');
	await expect(milk).toBeVisible();
});

test('offers to update a line already on the list', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Butter', quantity: '2', unit: 'lb' });
	// "lbs" is "lb", so the prompt suggests the sum in the line's unit (design 6.4, MEA-93).
	await addItem(page, { name: 'butter', quantity: '1', unit: 'lbs' });

	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Already on the list: 2 lb');
	await expect(dialog.getByLabel('Quantity')).toHaveValue('3');
	await expect(dialog.getByLabel('Unit')).toHaveValue('lb');
	await dialog.getByRole('button', { name: 'Update' }).click();
	await expect(dialog).toHaveCount(0);

	const noStore = group(page, 'No store');
	await expect(noStore.getByRole('button', { name: /Butter\s*3 lb/ })).toBeVisible();
	await expect(noStore.getByRole('button', { name: /Butter/ })).toHaveCount(2); // check + line
});

// The question used to show only the first of an item's lines, and Update changed only that one, so
// 5 cups meant in all left 7 on the list (design 6.4; MEA-225).
test('asks about all of an item’s lines, and Update leaves one with the new amount', async ({
	page,
	db,
	person
}) => {
	const storeId = addStore(db, person.householdId, 'Walmart');
	// Two lines for one item, as Didn't come can leave.
	const yogurt = addCatalogItem(db, person.householdId, 'Yogurt');
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, created_at) values (?, ?, ?, 'cups', ?, 'to_order', 0)"
	);
	addLine.run(person.householdId, yogurt, 1, storeId);
	addLine.run(person.householdId, yogurt, 2, storeId);
	await open(page, '/groceries');

	await addItem(page, { name: 'Yogurt', quantity: '1', unit: 'cups' });
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Already on the list: 3 cups at Walmart.');
	await expect(dialog.getByLabel('Quantity')).toHaveValue('4');
	await dialog.getByLabel('Quantity').fill('5');
	await dialog.getByRole('button', { name: 'Update' }).click();
	await expect(dialog).toHaveCount(0);

	const walmart = group(page, 'Walmart');
	await expect(walmart.getByRole('button', { name: /^Yogurt\s*5 cups/ })).toBeVisible();
	await expect(walmart.getByRole('button', { name: /Yogurt/ })).toHaveCount(2); // check + line
});

test('keeps the next item typed while the previous one is still saving', async ({
	page,
	person: _
}) => {
	await open(page, '/groceries');
	await page.route(
		(url) => url.search === '?/add',
		async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 600));
			await route.continue();
		}
	);
	await addItem(page, { name: 'Flour', quantity: '1', unit: 'bag' });
	const item = addForm(page).getByRole('combobox', { name: 'Item' });
	await item.fill('Sugar');
	await expect(group(page, 'No store').getByRole('button', { name: /^Flour/ })).toBeVisible();
	await expect(item).toHaveValue('Sugar');
	// The fields not touched since were cleared for the next item.
	await expect(addForm(page).getByLabel('Unit')).toHaveValue('');
});

// A second Add before the first is answered would ask about the line the first one adds, and
// Update would double it (MEA-133).
test('reads "Adding…" while an add is on its way, and sends it only once', async ({
	page,
	db,
	person
}) => {
	await open(page, '/groceries');
	const add = await slowAction(page, '?/add');
	await addItem(page, { name: 'Coffee', quantity: '1', unit: 'bag' });
	const button = addForm(page).getByRole('button', { name: 'Adding…' });
	await expect(button).toBeVisible();
	await button.click();
	await addForm(page).getByLabel('Unit').press('Enter');

	add.answer();
	await expect(addForm(page).getByRole('combobox', { name: 'Item' })).toHaveValue('');
	await expect(addForm(page).getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	await expect(group(page, 'No store').getByRole('button', { name: /^Coffee\s*1 bag/ })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(add.sent).toBe(1);
	const lines = db
		.prepare('select quantity from grocery_needs where household_id = ?')
		.pluck()
		.all(person.householdId);
	expect(lines).toEqual([1]);
});

// On a slow connection, someone adds an item and goes down the list before the add lands. The page
// used to scroll back up and focus the item field, so a tap aimed at a line landed in the add bar
// (design 7, Grocery list; MEA-135).
test('keeps focus and the page where they are when a slow add finishes', async ({
	page,
	db,
	person
}) => {
	// A list longer than the screen, with Yogurt at its end, so what's added comes after it.
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
	);
	const names = [...Array.from({ length: 40 }, (_, index) => `Item ${index + 10}`), 'Yogurt'];
	for (const name of names) {
		addLine.run(person.householdId, addItemRow.run(person.householdId, name).lastInsertRowid);
	}
	await open(page, '/groceries');
	const add = await slowAction(page, '?/add');
	const item = addForm(page).getByRole('combobox', { name: 'Item' });
	const yogurt = page.getByRole('button', { name: 'Mark received: Yogurt' });
	const scrollY = () => page.evaluate(() => window.scrollY);

	// Still at the add bar, with focus left on Add, the item field takes it for the next item.
	await addItem(page, { name: 'Zinfandel' });
	add.answer();
	await expect(item).toHaveValue('');
	await expect(item).toBeFocused();
	expect(await scrollY()).toBe(0);

	// With the add bar scrolled away, nothing takes focus, so a phone's keyboard doesn't open over
	// the list, and the list stays where it is on the screen, though quantity, unit and store go
	// from the add bar above it (MEA-289). Safari doesn't keep it there by itself, as Chrome's
	// scroll anchoring does, so that's turned off here.
	await page.evaluate(() => (document.documentElement.style.overflowAnchor = 'none'));
	await addItem(page, { name: 'Zucchini' });
	await yogurt.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	expect(await scrollY()).toBeGreaterThan(0);
	const shown = await yogurt.boundingBox();
	add.answer();
	await expect(item).toHaveValue('');
	await expect(addForm(page).getByLabel('Quantity')).toHaveCount(0);
	await expect(item).not.toBeFocused();
	await expect.poll(() => yogurt.boundingBox()).toEqual(shown);

	// With focus gone on to a line, it stays there, and so does the line.
	await addItem(page, { name: 'Ziti' });
	await yogurt.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	await yogurt.focus();
	const where = await yogurt.boundingBox();
	add.answer();
	await expect(item).toHaveValue('');
	await expect(addForm(page).getByLabel('Quantity')).toHaveCount(0);
	await expect(yogurt).toBeFocused();
	await expect.poll(() => yogurt.boundingBox()).toEqual(where);
});

test('asks for a store when checking off a line without one, and can undo', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addItem(page, { name: 'Paper towels', quantity: '6', unit: 'rolls' });

	await group(page, 'No store').getByRole('button', { name: 'Mark received: Paper towels' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText("Paper towels doesn't have a store yet.");
	await dialog.getByRole('button', { name: 'Aldi' }).click();

	const aldi = group(page, 'Aldi');
	await expect(aldi.getByRole('heading', { name: 'Received today' })).toBeVisible();
	await aldi.getByRole('button', { name: 'Undo received: Paper towels' }).click();
	// Undoing takes off the store picked for it, so checking it off asks again (MEA-115).
	const noStore = group(page, 'No store');
	await noStore.getByRole('button', { name: 'Mark received: Paper towels' }).click();
	await expect(aldi).toHaveCount(0);
	await expect(dialog).toContainText("Paper towels doesn't have a store yet.");
});

test('splits off what arrived when an order comes up short', async ({ page, db, person }) => {
	addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addItem(page, { name: 'Yogurt', quantity: '3', unit: 'cups', store: 'Walmart' });
	const walmart = group(page, 'Walmart');

	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Mark ordered' }).click();
	await expect(walmart.getByRole('heading', { name: 'Ordered' })).toBeVisible();

	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('2');
	await dialog.getByRole('button', { name: 'Save received' }).click();
	await expect(dialog).toHaveCount(0);

	await expect(walmart.getByRole('button', { name: /^Yogurt\s*1 cups/ })).toBeVisible();
	await expect(walmart.getByText('Received today')).toBeVisible();
	await expect(walmart.locator('.done')).toContainText('2 cups');
});

// Undoing what Got fewer received used to leave the line in two, 1 and 2 cups (design 6.2; MEA-225).
test('puts what Got fewer received back into its line when undone, keeping focus there', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Yogurt', quantity: '3', unit: 'cups', store: 'Walmart' });
	const walmart = group(page, 'Walmart');
	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('2');
	await dialog.getByRole('button', { name: 'Save received' }).click();
	await expect(dialog).toHaveCount(0);

	await walmart.getByRole('button', { name: 'Undo received: Yogurt' }).press('Enter');
	await expect(walmart.getByRole('button', { name: /^Yogurt\s*3 cups/ })).toBeVisible();
	await expect(walmart.getByRole('button', { name: /Yogurt/ })).toHaveCount(2); // check + line
	await expect(walmart.getByText('Received today')).toHaveCount(0);
	// The undone line's circle is gone, so focus goes to the circle of the line it went back into.
	await expect(walmart.getByRole('button', { name: 'Mark received: Yogurt' })).toBeFocused();
});

test("can't change another household's lines", async ({ page, db, person, baseURL }) => {
	const other = db
		.prepare(
			"insert into households (name, default_servings, time_zone, created_at) values ('Other', 2, 'UTC', 0)"
		)
		.run().lastInsertRowid;
	const item = db
		.prepare("insert into items (household_id, name, created_at) values (?, 'Secret', 0)")
		.run(other).lastInsertRowid;
	const line = db
		.prepare(
			"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
		)
		.run(other, item).lastInsertRowid;

	await page.goto('/groceries');
	expect(person.householdId).not.toBe(other);
	const response = await page.request.post('/groceries?/delete', {
		form: { id: String(line) },
		headers: { origin: baseURL ?? '', 'x-sveltekit-action': 'true' }
	});
	expect(response.status()).toBe(404);
	expect(await response.json()).toMatchObject({ type: 'error' });
	expect(db.prepare('select count(*) from grocery_needs where id = ?').pluck().get(line)).toBe(1);

	// Nor move one to a store of theirs (MEA-281).
	const moved = await page.request.post('/groceries?/move', {
		form: { id: String(line), store: String(addStore(db, person.householdId, 'Aldi')) },
		headers: { origin: baseURL ?? '', 'x-sveltekit-action': 'true' }
	});
	expect(moved.status()).toBe(404);
	expect(db.prepare('select store_id from grocery_needs where id = ?').pluck().get(line)).toBeNull();

	// Nor rename their item from the line's sheet (MEA-311).
	const renamed = await page.request.post('/groceries?/update', {
		form: { id: String(line), itemName: 'Ours', quantity: '1', unit: '', store: 'none', note: '' },
		headers: { origin: baseURL ?? '', 'x-sveltekit-action': 'true' }
	});
	expect(renamed.status()).toBe(404);
	expect(db.prepare('select name from items where id = ?').pluck().get(item)).toBe('Secret');
});

test('fills in the unit and store when the typed name matches an item', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Chicken breast', quantity: '2', unit: 'lb', store: 'Aldi' });
	await group(page, 'Aldi').getByRole('button', { name: 'Mark received: Chicken breast' }).click();
	await expect(group(page, 'Aldi').getByRole('heading', { name: 'Received today' })).toBeVisible();
	await addAndWait(page, { name: 'Chips', quantity: '1', unit: 'bag' });

	const form = addForm(page);
	// Typing the whole name, without tapping a suggestion, is enough.
	await form.getByRole('combobox', { name: 'Item' }).fill('chicken breast');
	await expect(form.getByLabel('Unit')).toHaveValue('lb');
	await expect(form.getByLabel('Store')).toHaveValue(String(aldi));
	// Switching to another item replaces what was filled in automatically.
	await form.getByRole('combobox', { name: 'Item' }).fill('chips');
	await expect(form.getByLabel('Unit')).toHaveValue('bag');
	await expect(form.getByLabel('Store')).toHaveValue('usual');
	// A unit the person typed is kept.
	await form.getByLabel('Unit').fill('family size');
	await form.getByRole('combobox', { name: 'Item' }).fill('chicken breast');
	await expect(form.getByLabel('Unit')).toHaveValue('family size');
});

test('puts the store under quantity and unit on a phone too narrow for it beside them', async ({
	page,
	person: _
}) => {
	await open(page, '/groceries');
	const form = addForm(page);
	const where = async (field: Locator) => (await field.boundingBox())!;
	const item = form.getByRole('combobox', { name: 'Item' });
	const quantity = form.getByLabel('Quantity');
	const store = form.getByLabel('Store');
	// They show once a name is typed (MEA-289).
	await item.fill('Milk');

	// On the Pixel 7 the tests run as, it shows whole beside them.
	expect((await where(store)).y).toBe((await where(quantity)).y);

	// Beside them on a 320 px phone, it would show only the first letter of a store's name, so it
	// goes under them, across the add bar, from the item field's left to Add's right (MEA-138).
	await page.setViewportSize({ width: 320, height: 640 });
	const below = (await where(quantity)).y + (await where(quantity)).height;
	expect((await where(store)).y).toBeGreaterThanOrEqual(below);
	const add = await where(form.getByRole('button', { name: 'Add' }));
	const shown = await where(store);
	expect(shown.x).toBeCloseTo((await where(item)).x, 1);
	expect(shown.x + shown.width).toBeCloseTo(add.x + add.width, 1);
});

// Items, Grocery History and Party lists, used now and then, follow the list rather than taking
// room beside the title (design 7, Grocery list; MEA-313).
test('puts Items, Grocery History and Party lists after the list', async ({
	page,
	db,
	person
}) => {
	const links = page.getByRole('main').getByRole('link');
	/** Checks every link is below `above`. */
	const linksBelow = async (above: Locator) => {
		const bottom = (await above.boundingBox())!.y + (await above.boundingBox())!.height;
		for (const link of await links.all()) {
			expect((await link.boundingBox())!.y).toBeGreaterThanOrEqual(bottom);
		}
	};

	// After "Nothing on the list" while it's empty.
	await open(page, '/groceries');
	await expect(links).toHaveText(['Items', 'Grocery History', 'Party lists']);
	await linksBelow(paragraph(page, 'Nothing on the list.'));

	// After the last store's group.
	addLines(db, person.householdId, null, ['Paper towels']);
	addLines(db, person.householdId, addStore(db, person.householdId, 'Walmart'), ['Milk']);
	await open(page, '/groceries');
	await expect(links).toHaveText(['Items', 'Grocery History', 'Party lists']);
	await linksBelow(group(page, 'Walmart'));
	await expect(links.first()).toHaveAttribute('href', '/groceries/items');
	await expect(links.nth(1)).toHaveAttribute('href', '/groceries/history');
	await expect(links.nth(2)).toHaveAttribute('href', '/groceries/parties');
});

/** Where the element's edges are on the screen. */
async function edges(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error('Not shown');
	return { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };
}

// Until something is typed or picked, the add bar is the item field with Add beside it. Quantity,
// unit and store show under them once there's a name, filled in as before (design 6.4 and 7,
// Grocery list; MEA-289).
test('keeps the add bar to one row until a name is typed or picked', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	addCatalogItem(db, person.householdId, 'Milk', { defaultStoreId: aldi });
	await open(page, '/groceries');
	const form = addForm(page);
	const item = form.getByRole('combobox', { name: 'Item' });
	const fields = [form.getByLabel('Quantity'), form.getByLabel('Unit'), form.getByLabel('Store')];
	const fieldsShown = async (shown: boolean) => {
		for (const field of fields) await expect(field).toHaveCount(shown ? 1 : 0);
	};

	// One row: Add beside the item field, level with it, and nothing else.
	await fieldsShown(false);
	const field = await edges(item);
	const add = await edges(form.getByRole('button', { name: 'Add' }));
	expect(add.top).toBeCloseTo(field.top, 0);
	expect(add.left).toBeGreaterThan(field.right);

	// Once a name is typed, the fields show under them, filled in for the item.
	await item.fill('milk');
	await fieldsShown(true);
	await expect(form.getByLabel('Quantity')).toHaveValue('1');
	await expect(form.getByLabel('Store')).toHaveValue(String(aldi));
	expect((await edges(form.getByLabel('Quantity'))).top).toBeGreaterThanOrEqual(field.bottom);

	// Emptied, or only spaces, which are no name, they go.
	await item.fill('');
	await fieldsShown(false);
	await item.fill('   ');
	await fieldsShown(false);

	// A name picked from the suggestions shows them too.
	await item.fill('mi');
	await page.getByRole('option', { name: 'Milk' }).click();
	await fieldsShown(true);
	await expect(form.getByLabel('Store')).toHaveValue(String(aldi));

	// After an Add, sent from the unit with Enter, they go, and focus goes to the item field for
	// the next item, as before (MEA-135).
	await form.getByLabel('Unit').fill('gal');
	await form.getByLabel('Unit').press('Enter');
	await expect(group(page, 'Aldi').getByRole('button', { name: /^Milk\s*1 gal/ })).toBeVisible();
	await expect(item).toHaveValue('');
	await fieldsShown(false);
	await expect(item).toBeFocused();
});

// A store's ⋯, at the end of its heading's row, opens its Mark all. It sits beside the heading's
// <summary>, not in it, so tapping it doesn't fold the group, and it shows on a folded group too
// (design 7, Grocery list; MEA-290).
test("shows ⋯ for a store with something to mark, beside its heading's name and count", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const costco = addStore(db, person.householdId, 'Costco');
	const kroger = addStore(db, person.householdId, 'Kroger');
	addLines(db, person.householdId, null, ['Tape']);
	addLines(db, person.householdId, aldi, ['Bread']);
	addLine(db, person.householdId, 'Coffee', { storeId: costco, ordered: true });
	// Kroger has only a line received today, so nothing to mark.
	addLines(db, person.householdId, kroger, ['Apples']);
	db.prepare("update grocery_needs set status = 'received', received_at = ? where store_id = ?").run(
		Date.now(),
		kroger
	);
	await open(page, '/groceries');

	// No store has none, as it had no Mark all, and neither has a store with nothing to mark.
	const all = page.getByRole('button', { name: /^Actions for / });
	expect(await all.evaluateAll((buttons) => buttons.map((button) => button.ariaLabel))).toEqual([
		'Actions for Aldi',
		'Actions for Costco'
	]);
	await expect(group(page, 'No store').getByRole('heading', { name: 'No store' })).toBeVisible();
	await expect(group(page, 'Kroger').getByRole('heading', { name: 'Kroger' })).toBeVisible();

	// The store's name, then its count, then ⋯ at the end of the row, a full-size tap target that
	// isn't in the <summary>.
	const aldiGroup = group(page, 'Aldi');
	const more = actions(page, 'Aldi');
	const name = await edges(aldiGroup.getByRole('heading', { name: 'Aldi' }));
	const count = await edges(aldiGroup.locator('summary > span'));
	const dots = await edges(more);
	expect(count.left).toBeGreaterThan(name.right);
	expect(dots.left).toBeGreaterThan(count.right);
	expect(dots.right).toBeLessThanOrEqual((await edges(aldiGroup)).right);
	expect(Math.min(dots.right - dots.left, dots.bottom - dots.top)).toBeGreaterThanOrEqual(44);
	expect((dots.top + dots.bottom) / 2).toBeCloseTo((name.top + name.bottom) / 2, 0);
	expect(await more.evaluate((button) => button.closest('summary'))).toBeNull();

	// Tapping it opens the store's sheet and leaves the group open. Tapping the heading folds it.
	const details = aldiGroup.locator('details');
	await more.tap();
	await expect(actionsSheet(page, 'Aldi')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(actionsSheet(page, 'Aldi')).toHaveCount(0);
	await expect(details).toHaveAttribute('open');
	await aldiGroup.getByRole('heading', { name: 'Aldi' }).tap();
	await expect(details).not.toHaveAttribute('open');

	// Folded, the group still shows ⋯, which opens the sheet and leaves the group folded.
	await expect(more).toBeVisible();
	await more.tap();
	await expect(actionsSheet(page, 'Aldi')).toBeVisible();
	await actionsSheet(page, 'Aldi').getByRole('button', { name: 'Close' }).click();
	await expect(details).not.toHaveAttribute('open');
});

// A store's sheet lists only what its group has to mark, saying how many lines each marks. Tapping
// one is the asking design 6.2 requires, so it marks them straight away (MEA-290).
test("lists only what a store's group has to mark, and marks it with no further question", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const costco = addStore(db, person.householdId, 'Costco');
	const walmart = addStore(db, person.householdId, 'Walmart');
	addLines(db, person.householdId, aldi, ['Bread']);
	addLine(db, person.householdId, 'Coffee', { storeId: costco, ordered: true });
	addLine(db, person.householdId, 'Tea', { storeId: costco, ordered: true });
	addLines(db, person.householdId, walmart, ['Eggs', 'Flour', 'Milk']);
	addLine(db, person.householdId, 'Soap', { storeId: walmart, ordered: true });
	await open(page, '/groceries');
	const buttons = async (store: string) => {
		await actions(page, store).click();
		const sheet = actionsSheet(page, store);
		// Titled with the store's name, with ✕ to close it.
		await expect(sheet.getByRole('heading', { name: store, exact: true })).toBeVisible();
		const texts = await sheet.getByRole('button').allTextContents();
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
		return texts.map((text) => text.trim());
	};
	expect(await buttons('Aldi')).toEqual(['✕', 'Mark 1 item ordered']);
	expect(await buttons('Costco')).toEqual(['✕', 'Mark 2 ordered items received']);
	expect(await buttons('Walmart')).toEqual([
		'✕',
		'Mark 3 items ordered',
		'Mark 1 ordered item received'
	]);

	// Closing it, with ✕ or Escape, marks nothing, and focus goes back to ⋯.
	await actions(page, 'Walmart').click();
	await actionsSheet(page, 'Walmart').getByRole('button', { name: 'Close' }).click();
	await expect(actions(page, 'Walmart')).toBeFocused();
	await actions(page, 'Walmart').click();
	await page.keyboard.press('Escape');
	await expect(actions(page, 'Walmart')).toBeFocused();
	const statuses = () =>
		db
			.prepare(
				'select i.name, g.status from grocery_needs g join items i on i.id = g.item_id where g.household_id = ? order by i.name'
			)
			.all(person.householdId);
	expect(statuses()).toEqual([
		{ name: 'Bread', status: 'to_order' },
		{ name: 'Coffee', status: 'ordered' },
		{ name: 'Eggs', status: 'to_order' },
		{ name: 'Flour', status: 'to_order' },
		{ name: 'Milk', status: 'to_order' },
		{ name: 'Soap', status: 'ordered' },
		{ name: 'Tea', status: 'ordered' }
	]);

	// A tap on one marks its lines, with no question, and the group says so. Focus goes back to
	// ⋯, which stays while there's still something to mark.
	await markAll(page, 'Walmart', 'Mark 3 items ordered');
	const walmartGroup = group(page, 'Walmart');
	await expect(walmartGroup.getByRole('status')).toHaveText('Marked 3 Walmart items as ordered.');
	await expect(actions(page, 'Walmart')).toBeFocused();
	expect(await buttons('Walmart')).toEqual(['✕', 'Mark 4 ordered items received']);
	await markAll(page, 'Walmart', 'Mark 4 ordered items received');
	await expect(walmartGroup.getByRole('status')).toHaveText('Marked 4 Walmart items as received.');

	// With nothing left to mark, ⋯ goes, and focus goes to the group's heading.
	await expect(actions(page, 'Walmart')).toHaveCount(0);
	await expect(walmartGroup.locator('summary')).toBeFocused();

	// Marked from a folded group, it says so under the heading, the group still folded.
	const costcoGroup = group(page, 'Costco');
	await costcoGroup.getByRole('heading', { name: 'Costco' }).click();
	await expect(costcoGroup.locator('details')).not.toHaveAttribute('open');
	await markAll(page, 'Costco', 'Mark 2 ordered items received');
	await expect(costcoGroup.getByRole('status')).toHaveText('Marked 2 Costco items as received.');
	await expect(costcoGroup.getByRole('status')).toBeVisible();
	await expect(costcoGroup.locator('details')).not.toHaveAttribute('open');
	expect(statuses()).toEqual([
		{ name: 'Bread', status: 'to_order' },
		{ name: 'Coffee', status: 'received' },
		{ name: 'Eggs', status: 'received' },
		{ name: 'Flour', status: 'received' },
		{ name: 'Milk', status: 'received' },
		{ name: 'Soap', status: 'received' },
		{ name: 'Tea', status: 'received' }
	]);

	// Grocery list help says where Mark all is.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Grocery list' })).toContainText(
		'Tap ⋯ beside a store to mark all its items ordered'
	);
});

// On a 320 px phone, a store's name, its count and ⋯ share the heading's row, and a long name
// wraps before ⋯ (design 7, Grocery list; MEA-313).
test("keeps a store's name, count and ⋯ on one row on a 320 px phone", async ({
	page,
	db,
	person
}) => {
	addLines(db, person.householdId, addStore(db, person.householdId, "Trader Joe's"), ['Bagels']);
	const long = 'Neighborhood Farmers Market';
	addLines(db, person.householdId, addStore(db, person.householdId, long), ['Honey']);
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, '/groceries');
	for (const store of ["Trader Joe's", long]) {
		const summary = await edges(group(page, store).locator('summary'));
		const name = await edges(group(page, store).getByRole('heading', { name: store }));
		const count = await edges(group(page, store).locator('summary > span'));
		const dots = await edges(actions(page, store));
		// Each is in the heading's row, in that order, and nothing goes past the screen.
		for (const part of [name, count, dots]) {
			expect(part.top, store).toBeLessThan(summary.bottom);
			expect(part.bottom, store).toBeGreaterThan(summary.top);
		}
		expect(name.right, store).toBeLessThanOrEqual(dots.left);
		expect(count.right, store).toBeLessThanOrEqual(dots.left);
		expect(dots.right, store).toBeLessThanOrEqual(320);
	}
	expect(await lineCount(group(page, long).getByRole('heading', { name: long }))).toBeGreaterThan(1);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		)
	).toBe(0);
});

// A line received today is dimmed and has no image, so it takes 44 px, not 59 (design 7, Grocery
// list; MEA-313). It's still struck through, its notes still show, and its circle still undoes it.
test('dims a line received today and shows it without an image', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	addLine(db, person.householdId, 'Milk', { storeId: aldi, note: 'blue cap' });
	addLines(db, person.householdId, aldi, ['Bread']);
	db.prepare("update items set notes = 'Organic' where household_id = ? and name = 'Milk'").run(
		person.householdId
	);
	// Both have an image.
	for (const name of ['Milk', 'Bread']) {
		const key = addPhotoFiles(
			await makeJpeg(page, { width: 800, height: 600 }),
			await makeJpeg(page, { width: 400, height: 300 })
		);
		db.prepare('update items set photo_key = ? where household_id = ? and name = ?').run(
			key,
			person.householdId,
			name
		);
	}
	await open(page, '/groceries');
	const aldiGroup = group(page, 'Aldi');
	await aldiGroup.getByRole('button', { name: 'Mark received: Milk' }).click();
	const undo = page.getByRole('button', { name: 'Undo received: Milk' });
	await expect(undo).toBeVisible();
	const received = aldiGroup.getByRole('listitem').filter({ has: undo });
	const bread = aldiGroup.getByRole('listitem').filter({ hasText: 'Bread' });
	await expect(received).toHaveCount(1);
	await expect(bread).toHaveCount(1);

	// No image or empty square, so the name starts by the circle.
	await expect(received.locator('img')).toHaveCount(0);
	await expect(received.locator('.empty')).toHaveCount(0);
	await expect(bread.locator('img')).toHaveCount(1);
	const name = received.getByText('Milk', { exact: true });
	expect((await edges(name)).left - (await edges(undo)).right).toBeLessThan(20);

	// Dimmed and struck through, its notes still showing.
	await expect(name).toHaveCSS('text-decoration-line', 'line-through');
	for (const text of [name, received.getByText('blue cap'), received.getByText('Organic')]) {
		await expect(text).toBeVisible();
		await expect(text).toHaveCSS('color', MUTED);
	}
	await expect(bread.getByText('Bread', { exact: true })).not.toHaveCSS('color', MUTED);

	// With a one-line name and no notes, 44 px tall rather than 59, the 44 px circle and all.
	await page.getByRole('button', { name: 'Mark received: Bread' }).click();
	const breadUndo = page.getByRole('button', { name: 'Undo received: Bread' });
	await expect(breadUndo).toBeVisible();
	const oneLine = aldiGroup.getByRole('listitem').filter({ has: breadUndo }).locator('.body');
	const height = (await edges(oneLine)).bottom - (await edges(oneLine)).top;
	expect(height).toBeGreaterThanOrEqual(44);
	expect(height).toBeLessThan(45);
	const circle = await edges(breadUndo);
	expect(circle.bottom - circle.top).toBe(44);
	expect(circle.right - circle.left).toBe(44);

	// Its circle undoes it.
	await undo.click();
	await expect(aldiGroup.getByRole('button', { name: 'Mark received: Milk' })).toBeVisible();
	await expect(
		aldiGroup.getByRole('listitem').filter({ hasText: 'Milk' }).locator('img')
	).toHaveCount(1);
});

// On a phone, the first screen holds the lines still to get and a quick way to add one: on a
// 412 x 915 screen, with nothing typed, a list like the mockups' shows its first 7 lines whole,
// below the header and above the feedback button (design 7, Grocery list; MEA-313).
test("shows the first 7 lines whole on a 412 x 915 phone's first screen", async ({
	page,
	db,
	person
}) => {
	addLines(db, person.householdId, null, ['Birthday candles', 'Sparkling water', 'Thai basil']);
	const costco = addStore(db, person.householdId, 'Costco');
	addLines(db, person.householdId, costco, ['Chicken', 'Eggs', 'Milk', 'Paper towels', 'Soda']);
	addLine(db, person.householdId, 'Coffee', { storeId: costco, ordered: true });
	addLine(db, person.householdId, 'Toilet paper', { storeId: costco, ordered: true });
	await page.setViewportSize({ width: 412, height: 915 });
	await open(page, '/groceries');

	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	const header = await edges(page.getByRole('banner'));
	const feedback = await edges(page.getByRole('button', { name: 'Send feedback' }));
	const tabs = await edges(page.getByRole('navigation', { name: 'Main' }));
	const lines = page.getByRole('main').getByRole('listitem');
	await expect(lines).toHaveCount(10);
	for (let index = 0; index < 7; index += 1) {
		const { top, bottom } = await edges(lines.nth(index));
		expect(top, `line ${index + 1}`).toBeGreaterThanOrEqual(header.bottom);
		expect(bottom, `line ${index + 1}`).toBeLessThanOrEqual(Math.min(feedback.top, tabs.top));
	}
});

test.describe('on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

	test("grows the list's text and fields with the browser's font size setting", async ({
		page,
		db,
		person
	}) => {
		addLines(db, person.householdId, null, ['Bread']);
		await open(page, '/groceries');
		const name = page.getByRole('button', { name: /^Bread/ }).getByText('Bread', { exact: true });
		const item = addForm(page).getByRole('combobox', { name: 'Item' });

		// 17 px at the browser's usual font size, 16 px.
		await expect(name).toHaveCSS('font-size', '17px');
		await expect(item).toHaveCSS('font-size', '17px');

		// With the browser's font size set to Large, 20 px, as someone with low vision might set it,
		// they grow by a quarter, as headings and spacing do (MEA-173).
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Page.setFontSizes', { fontSizes: { standard: 20 } });
		await expect(name).toHaveCSS('font-size', '21.25px');
		await expect(item).toHaveCSS('font-size', '21.25px');
	});
});

test('offers to add a name that matches no item as a new item', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk' });
	const item = addForm(page).getByRole('combobox', { name: 'Item' });
	// A partial name shows the matching item and the offer to add a new one.
	await item.fill('Mil');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
		'Milk',
		'Add “Mil” as a new item'
	]);
	// An exact name offers only the item.
	await item.fill('milk');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Milk']);
	await item.fill('Oat milk');
	await page.getByRole('option', { name: 'Add “Oat milk” as a new item' }).click();
	await expect(page.getByRole('listbox')).toHaveCount(0);
	await expect(addForm(page).getByRole('combobox', { name: 'Item' })).toHaveValue('Oat milk');
});

/**
 * Where a suggestion's top, with the line over it, and its text are on the screen, and how tall a
 * line of its text is.
 */
function suggestionEdges(option: Locator) {
	return option.evaluate((element) => {
		const text = document.createRange();
		text.selectNodeContents(element);
		const { top, bottom } = text.getBoundingClientRect();
		const style = getComputedStyle(element);
		return {
			top: element.getBoundingClientRect().top,
			textTop: top,
			textBottom: bottom,
			lineHeight: parseFloat(style.lineHeight),
			line: `${style.borderTopWidth} ${style.borderTopStyle}`
		};
	});
}

// Two long names that wrap used to run together, so it was unclear where one suggestion ended
// and someone could tap the wrong one (design 6.4; MEA-139).
test('sets each suggestion apart when long names wrap', async ({ page, db, person }) => {
	const mild = 'Mild cheddar cheese, shredded, family size';
	const mini = 'Mini semi-sweet chocolate chips for cookies';
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	for (const name of [mild, mini]) addItemRow.run(person.householdId, name);
	await open(page, '/groceries');
	await addForm(page).getByRole('combobox', { name: 'Item' }).fill('mi');
	const newItem = 'Add “mi” as a new item';
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText([mild, mini, newItem]);
	const edges = (name: string) => suggestionEdges(page.getByRole('option', { name, exact: true }));
	const first = await edges(mild);
	const second = await edges(mini);
	const last = await edges(newItem);

	// Both names wrap onto a second line.
	for (const wrapped of [first, second]) {
		expect(wrapped.textBottom - wrapped.textTop).toBeGreaterThan(wrapped.lineHeight);
	}

	// A line runs between each suggestion and the next, with at least 0.5rem on either side.
	expect(first.line).toBe('0px none');
	for (const [above, below] of [
		[first, second],
		[second, last]
	] as const) {
		expect(below.line).toBe('1px solid');
		expect(below.top - above.textBottom).toBeGreaterThanOrEqual(8);
		expect(below.textTop - (below.top + 1)).toBeGreaterThanOrEqual(8);
	}
});

test('shows a prompt error inside the prompt', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Coffee', quantity: '1', unit: 'bag' });
	await addItem(page, { name: 'Coffee', quantity: '1', unit: 'bag' });
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Quantity').fill('0');
	await dialog.getByRole('button', { name: 'Update' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('Enter a quantity above 0');
});

test('saves the sheet edits with Mark ordered, and starts fresh when reopened', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', quantity: '2', store: 'Aldi' });
	const aldi = group(page, 'Aldi');

	// Edits abandoned with the close button don't come back.
	await aldi.getByRole('button', { name: /^Bread/ }).click();
	let dialog = page.getByRole('dialog');
	await dialog.getByLabel('Quantity').fill('9');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await aldi.getByRole('button', { name: /^Bread/ }).click();
	dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Quantity')).toHaveValue('2');

	await dialog.getByLabel('Quantity').fill('5');
	await dialog.getByLabel('Unit').fill('loaves');
	await dialog.getByLabel('Note').fill('whole wheat');
	await dialog.getByRole('button', { name: 'Mark ordered' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(aldi.getByRole('button', { name: /^Bread\s*5 loaves\s*whole wheat/ })).toBeVisible();
	await expect(aldi.getByRole('heading', { name: 'Ordered' })).toBeVisible();
});

// A line's sheet renames its item as Items does: everywhere in the household, on its other lines
// and in recipes, keeping the item and the line (design 7, Grocery list; MEA-311).
test("renames an item everywhere from a line's sheet, keeping the line as it was", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const walmart = addStore(db, person.householdId, 'Walmart');
	addLine(db, person.householdId, 'Milk', { storeId: aldi, unit: 'gal', note: 'blue cap' });
	addLine(db, person.householdId, 'Milk', { storeId: walmart, unit: 'gal', ordered: true });
	const pancakes = addRecipe(db, person.householdId, {
		name: 'Pancakes',
		ingredients: [{ item: 'Milk', amount: 1, unit: 'cup' }]
	});
	const milk = addCatalogItem(db, person.householdId, 'Milk');
	const lineId = db
		.prepare('select id from grocery_needs where store_id = ?')
		.pluck()
		.get(aldi) as number;
	await open(page, '/groceries');

	await lineIn(page, 'Aldi', 'Milk').click();
	const sheet = page.getByRole('dialog', { name: 'Milk' });
	const name = sheet.getByLabel('Name', { exact: true });
	await expect(name).toHaveValue('Milk');
	await expect(name).toHaveAccessibleDescription(
		'A new name renames the item everywhere, in recipes and party lists too.'
	);
	await name.fill('Whole milk');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toBeHidden();

	// The same line shows the new name, with its amount, store and note, and so does the item's
	// ordered line.
	await expect(page.locator(`#line-${lineId}`)).toHaveAccessibleName(/^Whole milk\s*2 gal\s*blue cap/);
	await expect(page.locator(`#line-${lineId}`)).toBeFocused();
	await expect(group(page, 'Walmart').getByRole('heading', { name: 'Ordered' })).toBeVisible();
	await expect(lineIn(page, 'Walmart', 'Whole milk')).toBeVisible();
	await expect(page.getByRole('button', { name: /^Milk/ })).toHaveCount(0);
	expect(db.prepare('select name from items where id = ?').pluck().get(milk)).toBe('Whole milk');

	await open(page, `/recipes/${pancakes}`);
	const ingredients = page.locator('section', {
		has: page.getByRole('heading', { name: 'Ingredients', level: 2 })
	});
	await expect(ingredients.getByRole('listitem')).toHaveText(['1 cup Whole milk']);
});

test('says why a name is refused, keeps what was typed, and Close changes nothing', async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	addLine(db, person.householdId, 'Milk', { storeId: aldi });
	addLine(db, person.householdId, 'Eggs', { storeId: aldi });
	await open(page, '/groceries');
	await lineIn(page, 'Aldi', 'Milk').click();
	const sheet = page.getByRole('dialog', { name: 'Milk' });
	const name = sheet.getByLabel('Name', { exact: true });
	const save = sheet.getByRole('button', { name: 'Save' });

	// A name another item has.
	await name.fill('eggs');
	await sheet.getByLabel('Quantity').fill('5');
	await save.click();
	await expect(sheet.getByRole('alert')).toHaveText('An item is already called eggs.');
	await expect(name).toHaveValue('eggs');
	await expect(sheet.getByLabel('Quantity')).toHaveValue('5');

	// Only spaces, and nothing at all, which isn't sent.
	await name.fill('   ');
	await save.click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter a name');
	await name.fill('');
	await save.click();
	expect(await name.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
	await expect(sheet).toBeVisible();

	// Closed, the line and its item are as they were, and the sheet opens with them.
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toBeHidden();
	expect(stored(db, person.householdId, 'Milk')).toMatchObject({ quantity: 2 });
	await lineIn(page, 'Aldi', 'Milk').click();
	await expect(name).toHaveValue('Milk');
	await expect(sheet.getByLabel('Quantity')).toHaveValue('2');
	await expect(sheet.getByRole('alert')).toHaveCount(0);
});

// Mark ordered moves the line, taking away the button that opened its sheet, so focus used to go
// to the top of the page (design 7, Grocery list; MEA-167).
test('gives focus back to a line once Mark ordered moves it', async ({ page, db, person }) => {
	addLines(db, person.householdId, addStore(db, person.householdId, 'Aldi'), ['Bread', 'Milk']);
	await open(page, '/groceries');
	const aldi = group(page, 'Aldi');
	const bread = aldi.getByRole('button', { name: /^Bread/ });

	await bread.press('Enter');
	await page.getByRole('dialog').getByRole('button', { name: 'Mark ordered' }).press('Enter');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(aldi.getByRole('heading', { name: 'Ordered' })).toBeVisible();
	await expect(bread).toBeFocused();
});

test('records Got fewer when Enter is pressed in the amount', async ({ page, db, person }) => {
	addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Yogurt', quantity: '3', unit: 'cups', store: 'Walmart' });
	const walmart = group(page, 'Walmart');
	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('2');
	await dialog.getByLabel('How many did you get?').press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(walmart.getByRole('heading', { name: 'Received today' })).toBeVisible();
	await expect(walmart.getByRole('button', { name: /^Yogurt\s*1 cups/ })).toBeVisible();
});

test('shows a Got fewer error beside the amount', async ({ page, db, person }) => {
	addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Yogurt', quantity: '3', unit: 'cups', store: 'Walmart' });
	await group(page, 'Walmart').getByRole('button', { name: /^Yogurt/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('3');
	await dialog.getByRole('button', { name: 'Save received' }).click();
	await expect(dialog.locator('.fewer + [role="alert"]')).toHaveText('Enter an amount less than 3');
	await expect(dialog.getByRole('alert')).toHaveCount(1);
});

test('keeps working for a line whose store was archived', async ({ page, db, person }) => {
	const costco = addStore(db, person.householdId, 'Costco');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', quantity: '2', store: 'Costco' });
	db.prepare('update stores set archived_at = 1 where id = ?').run(costco);
	await page.reload();

	const group_ = group(page, 'Costco');
	await group_.getByRole('button', { name: /^Bread/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Mark ordered' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(group_.getByRole('heading', { name: 'Ordered' })).toBeVisible();
});

test('shows a failed check-off next to its line and refreshes the list', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk', store: 'Aldi' });
	// Someone else checks it off first.
	db.prepare(
		"update grocery_needs set status = 'received', received_at = ? where household_id = ?"
	).run(Date.now(), person.householdId);

	const aldi = group(page, 'Aldi');
	await aldi.getByRole('button', { name: 'Mark received: Milk' }).click();
	await expect(aldi.getByRole('alert')).toHaveText('This line was already received');
	await expect(aldi.getByRole('button', { name: 'Undo received: Milk' })).toBeVisible();
});

// On a slow connection a second tap used to show "already received", or check off the line that
// moved under the finger (MEA-133).
test('fills a circle as soon as it is tapped, and the row waits for the check-off', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', store: 'Aldi' });
	await addAndWait(page, { name: 'Milk', store: 'Aldi' });
	const aldi = group(page, 'Aldi');
	const receive = await slowAction(page, '?/receive');
	const undo = await slowAction(page, '?/undoReceive');

	const check = aldi.getByRole('button', { name: 'Mark received: Bread' });
	await check.dblclick();
	await expect(check.locator('.circle')).toHaveText('✓');
	await expect(check).toBeDisabled();
	await expect(aldi.getByRole('button', { name: /^Bread/ })).toBeDisabled();
	await expect(aldi.getByRole('heading', { name: 'Received today' })).toHaveCount(0);

	receive.answer();
	const uncheck = aldi.getByRole('button', { name: 'Undo received: Bread' });
	await expect(uncheck).toBeEnabled();
	await expect(uncheck.locator('.circle')).toHaveText('✓');
	await expect(aldi.getByRole('button', { name: 'Mark received: Milk' })).toBeEnabled();
	await expect(aldi.getByRole('alert')).toHaveCount(0);
	expect(receive.sent).toBe(1);

	// Undoing empties the circle the same way.
	await uncheck.dblclick();
	await expect(uncheck.locator('.circle')).toHaveText('');
	await expect(uncheck).toBeDisabled();
	undo.answer();
	await expect(check).toBeEnabled();
	await expect(check.locator('.circle')).toHaveText('');
	await expect(aldi.getByRole('heading', { name: 'Received today' })).toHaveCount(0);
	expect(undo.sent).toBe(1);
	const statuses = db
		.prepare('select status from grocery_needs where household_id = ?')
		.pluck()
		.all(person.householdId);
	expect(statuses).toEqual(['to_order', 'to_order']);
});

test('dims the stores under "Where did you get it?" until the check-off is saved', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	addStore(db, person.householdId, 'Costco');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Paper towels' });
	const receive = await slowAction(page, '?/receive');

	const check = group(page, 'No store').getByRole('button', { name: 'Mark received: Paper towels' });
	await check.click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Aldi' }).dblclick();
	await expect(dialog.getByRole('button', { name: 'Aldi' })).toBeDisabled();
	await expect(dialog.getByRole('button', { name: 'Costco' })).toBeDisabled();
	await expect(check.locator('.circle')).toHaveText('✓');

	receive.answer();
	await expect(dialog).toHaveCount(0);
	await expect(
		group(page, 'Aldi').getByRole('button', { name: 'Undo received: Paper towels' })
	).toBeVisible();
	expect(receive.sent).toBe(1);
});

// The first tap went through, but its answer was lost on the way back (design 6.11).
test('counts a second tap as done when the first reached Meals but got no answer', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', store: 'Aldi' });
	const aldi = group(page, 'Aldi');
	const receive = (url: URL) => url.search === '?/receive';
	await page.route(receive, async (route) => {
		await route.fetch();
		await route.abort('internetdisconnected');
	});

	const check = aldi.getByRole('button', { name: 'Mark received: Bread' });
	await check.click();
	await expect(aldi.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(check).toBeEnabled();
	await expect(check.locator('.circle')).toHaveText('');
	const status = db.prepare('select status from grocery_needs where household_id = ?').pluck();
	expect(status.get(person.householdId)).toBe('received');

	await page.unroute(receive);
	await check.click();
	await expect(aldi.getByRole('button', { name: 'Undo received: Bread' })).toBeVisible();
	await expect(aldi.getByRole('alert')).toHaveCount(0);
});

// Someone with a keyboard or a screen reader checks off one line after another. Focus used to go
// to the top of the page after each, so reaching the next line meant going through the header and
// the add bar again (design 7, Grocery list; MEA-167).
test('keeps focus on the list through a run of check-offs, an undo and a failed one', async ({
	page,
	db,
	person
}) => {
	addLines(db, person.householdId, addStore(db, person.householdId, 'Aldi'), ['Bread']);
	addLines(db, person.householdId, addStore(db, person.householdId, 'Costco'), ['Cheese']);
	addLines(db, person.householdId, addStore(db, person.householdId, 'Walmart'), ['Milk', 'Yogurt']);
	await open(page, '/groceries');
	await group(page, 'Costco').getByRole('heading', { name: 'Costco' }).click();
	const circle = (name: string) => page.getByRole('button', { name, exact: true });

	// The last line on the list keeps focus on its own circle.
	await circle('Mark received: Yogurt').press('Enter');
	await expect(circle('Undo received: Yogurt')).toBeFocused();

	// Focus goes on to the next line showing, past a collapsed group's.
	await circle('Mark received: Bread').press('Enter');
	await expect(circle('Mark received: Milk')).toBeFocused();
	// The next line can be one already received.
	await page.keyboard.press('Enter');
	await expect(circle('Undo received: Yogurt')).toBeFocused();

	// Undoing keeps focus on the line's circle, back with the lines still to get.
	await page.keyboard.press('Enter');
	await expect(circle('Mark received: Yogurt')).toBeFocused();

	// A check-off that can't reach Meals leaves focus on the line's circle, to try again. The
	// circle is turned off while it's on its way, which takes focus from it meanwhile.
	let drop = () => {};
	await page.route(
		(url) => url.search === '?/receive',
		(route) => {
			drop = () => void route.abort('internetdisconnected');
		}
	);
	await page.keyboard.press('Enter');
	await expect(circle('Mark received: Yogurt')).toBeDisabled();
	await expect(circle('Mark received: Yogurt')).not.toBeFocused();
	drop();
	await expect(page.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(circle('Mark received: Yogurt')).toBeFocused();
});

// "Where did you get it?" gives focus back to the circle that opened it, which the check-off moves
// to the store picked, so focus used to go to the top of the page (design 7, Grocery list;
// MEA-167).
test('goes on to the next line once "Where did you get it?" checks one off', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	addLines(db, person.householdId, null, ['Paper towels', 'Tape']);
	await open(page, '/groceries');

	await page.getByRole('button', { name: 'Mark received: Paper towels' }).press('Enter');
	await page.getByRole('dialog').getByRole('button', { name: 'Aldi' }).press('Enter');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(
		group(page, 'Aldi').getByRole('button', { name: 'Undo received: Paper towels' })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Mark received: Tape' })).toBeFocused();
});

test('asks the duplicate question fresh each time, and clears an old add error', async ({
	page,
	person: _
}) => {
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Coffee', quantity: '1', unit: 'bag' });
	await addItem(page, { name: 'Coffee', quantity: '0', unit: 'bag' });
	await expect(addForm(page).getByRole('alert')).toHaveText('Enter a quantity above 0');

	await addForm(page).getByLabel('Quantity').fill('1');
	await addForm(page).getByRole('button', { name: 'Add' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Quantity')).toHaveValue('2');
	await dialog.getByLabel('Quantity').fill('7');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(addForm(page).getByRole('alert')).toHaveCount(0);

	// Asked again, the question shows its own suggestion, not the abandoned answer.
	await addForm(page).getByRole('button', { name: 'Add' }).click();
	await expect(dialog.getByLabel('Quantity')).toHaveValue('2');
});

test('says so when someone else deleted the line, and stays on the list', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Milk', store: 'Aldi' });
	await addAndWait(page, { name: 'Eggs', store: 'Aldi' });
	const aldi = group(page, 'Aldi');
	await aldi.getByRole('button', { name: /^Milk/ }).click();
	db.prepare(
		"delete from grocery_needs where item_id = (select id from items where household_id = ? and name = 'Milk')"
	).run(person.householdId);

	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('This line is no longer on the list.');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(aldi.getByRole('button', { name: /^Milk/ })).toHaveCount(0);
	await expect(aldi.getByRole('button', { name: /^Eggs/ })).toBeVisible();
});

// The list used to reload without the line, and its row took the message with it (MEA-136).
test('says so where it was tapped when a line was already deleted, until the list reloads', async ({
	page,
	db,
	person
}) => {
	// A list longer than the screen, with Yogurt far down it.
	const aldi = addStore(db, person.householdId, 'Aldi');
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at) values (?, ?, 1, ?, 'to_order', 0)"
	);
	const names = Array.from({ length: 30 }, (_, index) => `Item ${index + 10}`);
	for (const name of [...names, 'Yogurt', 'Ziti']) {
		addLine.run(person.householdId, addItemRow.run(person.householdId, name).lastInsertRowid, aldi);
	}
	await open(page, '/groceries');
	db.prepare(
		"delete from grocery_needs where item_id = (select id from items where household_id = ? and name = 'Yogurt')"
	).run(person.householdId);

	const check = page.getByRole('button', { name: 'Mark received: Yogurt' });
	const yogurt = page.getByRole('listitem').filter({ has: check });
	await check.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	await check.click();
	// Once the answer is in, the row is still where it was tapped, saying why, its buttons dimmed.
	await expect(check.locator('.circle')).toHaveText('');
	await expect(yogurt.getByRole('alert')).toHaveText('This line is no longer on the list.');
	await expect(yogurt.getByRole('alert')).toBeInViewport();
	await expect(check).toBeDisabled();
	await expect(yogurt.getByRole('button', { name: /^Yogurt/ })).toBeDisabled();
	await expect(page.getByRole('alert')).toHaveCount(1);

	// The next change reloads the list, without Yogurt.
	await page.getByRole('button', { name: 'Mark received: Ziti' }).click();
	await expect(page.getByRole('button', { name: 'Undo received: Ziti' })).toBeVisible();
	await expect(page.getByRole('button', { name: /Yogurt/ })).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test("keeps the list, an open sheet and what was typed when an action can't reach Meals (MEA-111)", async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', store: 'Aldi' });
	await addAndWait(page, { name: 'Milk', store: 'Aldi' });
	const aldi = group(page, 'Aldi');
	const item = addForm(page).getByRole('combobox', { name: 'Item' });
	const reconnect = await dropActions(page);

	// Bread's circle says so beside it, and the list, its tabs and what's typed above stay.
	await item.fill('Eggs');
	await aldi.getByRole('button', { name: 'Mark received: Bread' }).click();
	await expect(aldi.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(aldi.getByRole('button', { name: 'Mark received: Bread' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Recipes' })).toBeVisible();
	await expect(item).toHaveValue('Eggs');

	// The add bar keeps what it would have added.
	await addForm(page).getByLabel('Quantity').fill('12');
	await addForm(page).getByRole('button', { name: 'Add' }).click();
	await expect(addForm(page).getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(item).toHaveValue('Eggs');
	await expect(addForm(page).getByLabel('Quantity')).toHaveValue('12');

	// An open sheet stays open with what was typed in it.
	await aldi.getByRole('button', { name: /^Milk/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Note').fill('Oat milk if they are out');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(dialog.getByLabel('Note')).toHaveValue('Oat milk if they are out');
	await dialog.getByRole('button', { name: 'Close' }).click();

	// Mark all says so in its store's group, with focus back on its ⋯.
	await markAll(page, 'Aldi', 'Mark 2 items ordered');
	await expect(aldi.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(actions(page, 'Aldi')).toBeFocused();

	// Nothing changed, and once Meals answers, the same tap goes through.
	const toOrder = db.prepare(
		"select count(*) from grocery_needs where household_id = ? and status = 'to_order' and note is null"
	);
	expect(toOrder.pluck().get(person.householdId)).toBe(2);
	await reconnect();
	await aldi.getByRole('button', { name: 'Mark received: Bread' }).click();
	await expect(aldi.getByRole('heading', { name: 'Received today' })).toBeVisible();
	await expect(aldi.getByRole('alert')).toHaveCount(0);
	await expect(item).toHaveValue('Eggs');
});

test('says something went wrong when the server breaks, and keeps the list (MEA-111)', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Bread', store: 'Aldi' });
	const aldi = group(page, 'Aldi');
	const check = aldi.getByRole('button', { name: 'Mark received: Bread' });
	const receive = (url: URL) => url.search === '?/receive';

	// The action broke, and the server answers as SvelteKit does.
	await page.route(receive, (route) =>
		route.fulfill({
			status: 500,
			json: { type: 'error', error: { status: 500, message: 'Internal Error' } }
		})
	);
	await check.click();
	await expect(aldi.getByRole('alert')).toHaveText('Something went wrong. Please try again.');
	await expect(check).toBeVisible();

	// A proxy's own error page is no answer from Meals.
	await page.unroute(receive);
	await page.route(receive, (route) =>
		route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' })
	);
	await check.click();
	await expect(aldi.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(check).toBeVisible();
});

test("saves the sheet edits with Didn't come and Got fewer", async ({ page, db, person }) => {
	addStore(db, person.householdId, 'Walmart');
	await open(page, '/groceries');
	await addAndWait(page, { name: 'Yogurt', quantity: '3', unit: 'cups', store: 'Walmart' });
	const walmart = group(page, 'Walmart');
	const dialog = page.getByRole('dialog');
	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	await dialog.getByRole('button', { name: 'Mark ordered' }).click();
	await expect(walmart.getByRole('heading', { name: 'Ordered' })).toBeVisible();

	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	await dialog.getByLabel('Note').fill('vanilla');
	await dialog.getByRole('button', { name: "Didn't come" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(walmart.getByRole('heading', { name: 'Ordered' })).toHaveCount(0);
	await expect(walmart.getByRole('button', { name: /^Yogurt\s*3 cups\s*vanilla/ })).toBeVisible();

	await walmart.getByRole('button', { name: /^Yogurt/ }).click();
	await dialog.getByLabel('Quantity').fill('5');
	await dialog.getByRole('button', { name: 'Got fewer' }).click();
	await dialog.getByLabel('How many did you get?').fill('1');
	await dialog.getByRole('button', { name: 'Save received' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(walmart.getByRole('button', { name: /^Yogurt\s*4 cups\s*vanilla/ })).toBeVisible();
	await expect(walmart.locator('.done')).toContainText('1 cups');
});

// While a sheet is open, dragging scrolls only the sheet (design 8; MEA-164).
test('scrolls only the edit sheet when dragged, and the list behind stays where it was', async ({
	page,
	db,
	person
}) => {
	// A list longer than the screen.
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
	);
	for (let number = 10; number < 50; number += 1) {
		const item = addItemRow.run(person.householdId, `Item ${number}`).lastInsertRowid;
		addLine.run(person.householdId, item);
	}
	await page.setViewportSize({ width: 412, height: 520 });
	await open(page, '/groceries');
	const line = page.getByRole('button', { name: /^Item 30/ });
	await line.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	const scrollY = () => page.evaluate(() => window.scrollY);
	const scrolled = await scrollY();
	expect(scrolled).toBeGreaterThan(0);
	const where = await line.boundingBox();

	// On this short screen, with Got fewer showing, the sheet is taller than it can show at once.
	await line.click();
	const sheet = page.getByRole('dialog', { name: 'Item 30' });
	await sheet.getByRole('button', { name: 'Got fewer' }).click();
	const below = () =>
		sheet.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
	expect(await below()).toBeGreaterThan(0);

	// Up the sheet to its end, where Delete is, then on up from there.
	await drag(sheet, -300);
	await expect.poll(below).toBeLessThan(1);
	await expect(sheet.getByRole('button', { name: 'Delete' })).toBeInViewport();
	await drag(sheet, -300);
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	expect(await scrollY()).toBe(scrolled);
	expect(await line.boundingBox()).toEqual(where);

	// Once the sheet is closed, the list scrolls again.
	await drag(line, -300);
	await expect.poll(scrollY).toBeGreaterThan(scrolled);
});

// Someone with a keyboard tabs down a list longer than the screen, then back up. The page scrolls
// so each control reached shows with its focus ring, clear of the sticky header, the tab bar and
// the feedback button above it. The header stays on screen, so focusing what's in it, as a tap
// does, leaves the page where it is (design 8; MEA-168).
test('keeps each control tabbed to clear of the header, the tab bar and the feedback button', async ({
	page,
	db,
	person
}) => {
	const addItemRow = db.prepare(
		'insert into items (household_id, name, created_at) values (?, ?, 0)'
	);
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
	);
	for (let number = 10; number < 40; number += 1) {
		const item = addItemRow.run(person.householdId, `Item ${number}`).lastInsertRowid;
		addLine.run(person.householdId, item);
	}
	await open(page, '/groceries');
	const first = page.getByRole('button', { name: 'Mark received: Item 10' });
	const last = page.getByRole('button', { name: 'Mark received: Item 39' });
	const header = page.getByRole('banner');
	const scrollY = () => page.evaluate(() => window.scrollY);
	const focused = (control: Locator) =>
		control.evaluate((element) => element === document.activeElement);
	// Where the header ends and the feedback button, above the tab bar, starts. Both stay put as
	// the page scrolls.
	const headerBottom = await header.evaluate((element) => element.getBoundingClientRect().bottom);
	const feedbackTop = (await page.getByRole('button', { name: 'Send feedback' }).boundingBox())!.y;
	// The focus ring's 3 px outline and the 2 px gap inside it (app.css).
	const ring = 5;

	// Down to the last line with Tab, then back up to the first with Shift+Tab, the page scrolling
	// along the way.
	await first.focus();
	for (const [key, end] of [
		['Tab', last],
		['Shift+Tab', first]
	] as const) {
		const before = await scrollY();
		for (let presses = 0; presses < 100 && !(await focused(end)); presses += 1) {
			await page.keyboard.press(key);
			const control = (await page.locator(':focus').boundingBox())!;
			expect(control.y - ring).toBeGreaterThanOrEqual(headerBottom);
			expect(control.y + control.height + ring).toBeLessThanOrEqual(feedbackTop);
		}
		await expect(end).toBeFocused();
		expect(await scrollY()).not.toBe(before);
	}

	// Scrolled down, tapping More, tabbing to its first link and closing it with Escape, which
	// focuses More again, leave the page where it is. So does tapping Help.
	await last.focus();
	const scrolled = await scrollY();
	expect(scrolled).toBeGreaterThan(0);
	const more = page.getByRole('navigation', { name: 'More' });
	await header.getByText('More', { exact: true }).tap();
	await expect(more).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(more.getByRole('link', { name: 'Items' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(more).toBeHidden();
	await expect(header.getByText('More', { exact: true })).toBeFocused();
	expect(await scrollY()).toBe(scrolled);
	await header.getByRole('button', { name: 'Help', exact: true }).tap();
	await expect(page.getByRole('dialog', { name: /^Help/ })).toBeVisible();
	expect(await scrollY()).toBe(scrolled);
});

// A sheet closes on a tap on the backdrop, and a mouse drag that ends there isn't one (design 7,
// "Help"; MEA-162).
test.describe('the edit sheet on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

	test('stays open with what was typed when a mouse selection in it ends on the backdrop', async ({
		page,
		db,
		person
	}) => {
		addStore(db, person.householdId, 'Aldi');
		await open(page, '/groceries');
		await addAndWait(page, { name: 'Bread', store: 'Aldi' });
		await group(page, 'Aldi').getByRole('button', { name: /^Bread/ }).click();
		const sheet = page.getByRole('dialog', { name: 'Bread' });
		const note = sheet.getByLabel('Note');
		await note.fill('whole wheat');

		// Pressed in the note, dragged left past the centered sheet's edge, selecting what's typed,
		// and let go over the backdrop.
		const field = await note.boundingBox();
		const shown = await sheet.boundingBox();
		if (!field || !shown) throw new Error('No note or sheet');
		const y = field.y + field.height / 2;
		await page.mouse.move(field.x + field.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(shown.x - 40, y, { steps: 5 });
		await page.mouse.up();
		await expect(sheet).toBeVisible();
		await expect(note).toHaveValue('whole wheat');

		// A click there closes it.
		await page.mouse.click(shown.x - 40, y);
		await expect(sheet).toBeHidden();
	});
});

// Dragging a line onto another store's group moves it there, and changes nothing else: not its
// amount, note or status, and not its item's usual store (design 7, Grocery list; MEA-281,
// MEA-282).

/** Puts 2 of an item on the list straight into the database, To Order unless `ordered`. */
function addLine(
	db: Database.Database,
	householdId: number,
	name: string,
	line: {
		storeId: number | null;
		usualStoreId?: number;
		unit?: string;
		note?: string;
		ordered?: boolean;
	}
) {
	const itemId = addCatalogItem(db, householdId, name, { defaultStoreId: line.usualStoreId });
	db.prepare(
		'insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, note, created_at, ordered_at) values (?, ?, 2, ?, ?, ?, ?, 0, ?)'
	).run(
		householdId,
		itemId,
		line.unit ?? null,
		line.storeId,
		line.ordered ? 'ordered' : 'to_order',
		line.note ?? null,
		line.ordered ? 1 : null
	);
}

/** An item's line as stored, with the item's usual store. */
function stored(db: Database.Database, householdId: number, name: string) {
	return db
		.prepare(
			`select g.store_id as storeId, g.quantity, g.unit, g.note, g.status, g.ordered_at as orderedAt,
				i.default_store_id as usualStoreId
			from grocery_needs g join items i on i.id = g.item_id
			where g.household_id = ? and i.name = ?`
		)
		.get(householdId, name) as {
		storeId: number | null;
		quantity: number;
		unit: string | null;
		note: string | null;
		status: string;
		orderedAt: number | null;
		usualStoreId: number | null;
	};
}

/** The middle of what's there, on the screen. */
async function middle(on: Locator) {
	const box = await on.boundingBox();
	if (!box) throw new Error('Nothing there');
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A line's own button, which opens its sheet and drags it, in a store's group. */
function lineIn(page: Page, store: string, item: string) {
	return group(page, store).getByRole('button', { name: new RegExp(`^${item}`) });
}

/** A store group's heading, where a line is let go to move it there. */
function heading(page: Page, store: string) {
	return group(page, store).getByRole('heading', { name: store, exact: true });
}

test.describe('dragging a line to another store with a mouse', () => {
	// Tall enough that no group is near the header or the tab bar, where a drag scrolls the page.
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 1400 } });

	/** Presses on `from` with the mouse, moves to `to` in steps and lets go there. */
	async function mouseDrag(from: Locator, to: Locator) {
		const page = from.page();
		const start = await middle(from);
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		const end = await middle(to);
		await page.mouse.move(end.x, end.y, { steps: 8 });
		await page.mouse.up();
	}

	test('moves the line and nothing else, keeping its usual store', async ({
		page,
		db,
		person
	}) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const aldi = addStore(db, person.householdId, 'Aldi');
		const milk = { storeId: walmart, usualStoreId: walmart, unit: 'gal', note: 'blue cap' };
		addLine(db, person.householdId, 'Milk', milk);
		addLine(db, person.householdId, 'Eggs', { storeId: walmart });
		addLine(db, person.householdId, 'Bread', { storeId: aldi });
		const before = stored(db, person.householdId, 'Milk');
		await open(page, '/groceries');

		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Aldi'));
		await expect(lineIn(page, 'Aldi', 'Milk')).toHaveText(/Milk\s*2 gal\s*blue cap/);
		await expect(lineIn(page, 'Walmart', 'Milk')).toHaveCount(0);
		// Dragging it opened nothing and checked nothing off.
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(stored(db, person.householdId, 'Milk')).toEqual({ ...before, storeId: aldi });

		// It's still there when the list opens again, and the item still suggests its usual store.
		await open(page, '/groceries');
		await expect(lineIn(page, 'Aldi', 'Milk')).toBeVisible();
		const item = addForm(page).getByRole('combobox', { name: 'Item' });
		await item.fill('Milk');
		await expect(addForm(page).getByLabel('Store')).toHaveValue(String(walmart));
		await item.fill('');

		// Back and forth again, it keeps its usual store.
		await mouseDrag(lineIn(page, 'Aldi', 'Milk'), heading(page, 'Walmart'));
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeVisible();
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Aldi'));
		await expect(lineIn(page, 'Aldi', 'Milk')).toBeVisible();
		expect(stored(db, person.householdId, 'Milk')).toEqual({ ...before, storeId: aldi });

		// Grocery list help tells people about it.
		await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Help: Grocery list' })).toContainText(
			'To move a line to another store, drag it onto that store.'
		);
	});

	test('outlines the groups a line can go to, and moves lines to and from No store', async ({
		page,
		db,
		person
	}) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const costco = addStore(db, person.householdId, 'Costco');
		addLine(db, person.householdId, 'Paper towels', { storeId: null });
		addLine(db, person.householdId, 'Tape', { storeId: null });
		addLine(db, person.householdId, 'Eggs', { storeId: walmart, usualStoreId: walmart });
		addLine(db, person.householdId, 'Milk', { storeId: walmart, ordered: true });
		addLine(db, person.householdId, 'Bread', { storeId: costco });
		db.prepare('update stores set archived_at = 1 where id = ?').run(costco);
		await open(page, '/groceries');

		// While Paper towels is dragged, Walmart is outlined, and more strongly under the pointer,
		// but not its own group, or an archived store's.
		const start = await middle(lineIn(page, 'No store', 'Paper towels'));
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		const walmartHeading = await middle(heading(page, 'Walmart'));
		await page.mouse.move(walmartHeading.x, walmartHeading.y, { steps: 8 });
		await expect(page.locator('li.dragged')).toHaveText(/Paper towels/);
		await expect(page.locator('div.group.takes')).toHaveCount(1);
		await expect(group(page, 'Walmart')).toHaveClass(/\btakes\b/);
		await expect(group(page, 'Walmart')).toHaveClass(/\btarget\b/);
		const costcoHeading = await middle(heading(page, 'Costco'));
		await page.mouse.move(costcoHeading.x, costcoHeading.y, { steps: 4 });
		await expect(page.locator('div.group.target')).toHaveCount(0);
		await page.mouse.move(walmartHeading.x, walmartHeading.y, { steps: 4 });
		await page.mouse.up();
		await expect(lineIn(page, 'Walmart', 'Paper towels')).toBeVisible();
		await expect(page.locator('div.group.takes, div.group.target, li.dragged')).toHaveCount(0);
		expect(stored(db, person.householdId, 'Paper towels')).toMatchObject({
			storeId: walmart,
			usualStoreId: null,
			status: 'to_order'
		});

		// A line To Order goes to No store, keeping its usual store.
		await mouseDrag(lineIn(page, 'Walmart', 'Eggs'), heading(page, 'No store'));
		await expect(lineIn(page, 'No store', 'Eggs')).toBeVisible();
		expect(stored(db, person.householdId, 'Eggs')).toMatchObject({
			storeId: null,
			usualStoreId: walmart,
			status: 'to_order'
		});

		// An ordered line needs a store, so No store doesn't take it.
		const milkStart = await middle(lineIn(page, 'Walmart', 'Milk'));
		await page.mouse.move(milkStart.x, milkStart.y);
		await page.mouse.down();
		const noStore = await middle(heading(page, 'No store'));
		await page.mouse.move(noStore.x, noStore.y, { steps: 8 });
		await expect(page.locator('li.dragged')).toHaveText(/Milk/);
		await expect(page.locator('div.group.takes, div.group.target')).toHaveCount(0);
		await page.mouse.up();
		await expect(page.locator('li.dragged')).toHaveCount(0);
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeVisible();
		expect(stored(db, person.householdId, 'Milk')).toMatchObject({
			storeId: walmart,
			status: 'ordered'
		});
	});

	test('changes nothing let go on its own group or outside the groups, and still opens on a click', async ({
		page,
		db,
		person
	}) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const aldi = addStore(db, person.householdId, 'Aldi');
		addLine(db, person.householdId, 'Milk', { storeId: walmart });
		addLine(db, person.householdId, 'Eggs', { storeId: walmart });
		addLine(db, person.householdId, 'Bread', { storeId: aldi });
		const before = stored(db, person.householdId, 'Milk');
		await open(page, '/groceries');

		// Onto its own group, the page's heading, and from its circle, which never drags.
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Walmart'));
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), page.getByRole('heading', { level: 1 }));
		await mouseDrag(
			group(page, 'Walmart').getByRole('button', { name: 'Mark received: Milk' }),
			heading(page, 'Aldi')
		);
		await expect(page.locator('div.group.takes, div.group.target, li.dragged')).toHaveCount(0);
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeEnabled();
		expect(stored(db, person.householdId, 'Milk')).toEqual(before);

		// A click without dragging still opens the line's sheet.
		await lineIn(page, 'Walmart', 'Milk').click();
		await expect(page.getByRole('dialog', { name: 'Milk' })).toBeVisible();
	});

	test('leaves the line where it was and says why when the move fails', async ({
		page,
		db,
		person
	}) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const aldi = addStore(db, person.householdId, 'Aldi');
		const target = addStore(db, person.householdId, 'Target');
		addLine(db, person.householdId, 'Milk', { storeId: walmart, usualStoreId: walmart });
		addLine(db, person.householdId, 'Eggs', { storeId: walmart });
		addLine(db, person.householdId, 'Bread', { storeId: aldi });
		addLine(db, person.householdId, 'Soap', { storeId: target });
		const before = stored(db, person.householdId, 'Milk');
		await open(page, '/groceries');
		const milkRow = group(page, 'Walmart').getByRole('listitem').filter({ hasText: 'Milk' });

		// Meals can't be reached.
		const reconnect = await dropActions(page);
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Aldi'));
		await expect(milkRow.getByRole('alert')).toHaveText(UNREACHABLE);
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeEnabled();
		await reconnect();

		// Someone else archives Aldi meanwhile, and the list then shows it as it is.
		db.prepare('update stores set archived_at = 1 where id = ?').run(aldi);
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Aldi'));
		await expect(milkRow.getByRole('alert')).toHaveText('Aldi is archived');
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeEnabled();
		expect(stored(db, person.householdId, 'Milk')).toEqual(before);

		// Someone else deletes it meanwhile: its row stays, dimmed, saying so.
		db.prepare(
			"delete from grocery_needs where item_id = (select id from items where household_id = ? and name = 'Milk')"
		).run(person.householdId);
		await mouseDrag(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Target'));
		await expect(milkRow.getByRole('alert')).toHaveText('This line is no longer on the list.');
		await expect(lineIn(page, 'Walmart', 'Milk')).toBeDisabled();
		await expect(page.getByRole('alert')).toHaveCount(1);
	});
});

test.describe('dragging a line to another store with a finger', () => {
	/**
	 * A finger pressed on `from`, held still for `hold` ms, moved to `to` in steps and lifted. Real
	 * touch input, as a phone sends it; page.mouse would send a mouse pointer even on the Pixel 7.
	 */
	async function touch(from: Locator, to: Locator, hold: number) {
		const page = from.page();
		const start = await middle(from);
		const end = await middle(to);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
		await page.waitForTimeout(hold);
		for (let step = 1; step <= 8; step += 1) {
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [
					{
						x: start.x + ((end.x - start.x) * step) / 8,
						y: start.y + ((end.y - start.y) * step) / 8
					}
				]
			});
		}
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();
	}

	test('moves a line held for a moment, while a tap still opens it and a swipe scrolls', async ({
		page,
		db,
		person
	}) => {
		const walmart = addStore(db, person.householdId, 'Walmart');
		const aldi = addStore(db, person.householdId, 'Aldi');
		addLine(db, person.householdId, 'Milk', { storeId: walmart, usualStoreId: walmart });
		addLine(db, person.householdId, 'Eggs', { storeId: walmart });
		addLine(db, person.householdId, 'Bread', { storeId: aldi });
		const before = stored(db, person.householdId, 'Milk');
		await open(page, '/groceries');

		await touch(lineIn(page, 'Walmart', 'Milk'), heading(page, 'Aldi'), 800);
		await expect(lineIn(page, 'Aldi', 'Milk')).toBeVisible();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(stored(db, person.householdId, 'Milk')).toEqual({ ...before, storeId: aldi });

		// Moved without holding first, the finger scrolls the page and moves nothing.
		await touch(lineIn(page, 'Walmart', 'Eggs'), heading(page, 'Aldi'), 0);
		// Held, then let go where it started, it opens nothing.
		await touch(lineIn(page, 'Walmart', 'Eggs'), lineIn(page, 'Walmart', 'Eggs'), 800);
		await expect(page.locator('div.group.takes, div.group.target, li.dragged')).toHaveCount(0);
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(stored(db, person.householdId, 'Eggs')).toMatchObject({ storeId: walmart });

		// A tap still opens the line's sheet.
		await lineIn(page, 'Walmart', 'Eggs').tap();
		await expect(page.getByRole('dialog', { name: 'Eggs' })).toBeVisible();
	});

	test('scrolls the page while a line is dragged near the tab bar, to a group off the screen', async ({
		page,
		db,
		person
	}) => {
		const aldi = addStore(db, person.householdId, 'Aldi');
		const walmart = addStore(db, person.householdId, 'Walmart');
		for (let number = 10; number < 40; number += 1) {
			addLine(db, person.householdId, `Item ${number}`, { storeId: aldi });
		}
		addLine(db, person.householdId, 'Milk', { storeId: walmart });
		await open(page, '/groceries');
		const walmartHeading = heading(page, 'Walmart');
		await expect(walmartHeading).not.toBeInViewport();

		// Held, then taken down to just above the tab bar, where the page scrolls until Walmart
		// shows, then up onto Walmart.
		const start = await middle(lineIn(page, 'Aldi', 'Item 10'));
		const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
		if (!tabs) throw new Error('No tab bar');
		const cdp = await page.context().newCDPSession(page);
		const at = (x: number, y: number) =>
			cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
		await page.waitForTimeout(800);
		for (let step = 1; step <= 8; step += 1) {
			await at(start.x, start.y + ((tabs.y - 10 - start.y) * step) / 8);
		}
		await expect(walmartHeading).toBeInViewport();
		const end = await middle(walmartHeading);
		await at(end.x, end.y);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();

		await expect(lineIn(page, 'Walmart', 'Item 10')).toBeVisible();
		expect(stored(db, person.householdId, 'Item 10')).toMatchObject({ storeId: walmart });
	});
});

// Every page reloads its data when opened (design 6.11), so Back never shows a stored copy.
test('shows the current list after going Back from a page outside the app', async ({
	page,
	db,
	person
}) => {
	await page.goto('/groceries');
	await expect(page.getByText('Nothing on the list. Add something above.')).toBeVisible();
	await page.goto('/privacy');

	// Meanwhile another member adds a line.
	const item = db
		.prepare("insert into items (household_id, name, created_at) values (?, 'Bread', 0)")
		.run(person.householdId).lastInsertRowid;
	db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
	).run(person.householdId, item);

	await page.goBack();
	await expect(page).toHaveURL(/\/groceries$/);
	await expect(group(page, 'No store').getByRole('button', { name: /^Bread/ })).toBeVisible();
});

test('shows the sign-in page after going Back from signing out', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await page.getByText('More', { exact: true }).click();
	await page.getByRole('button', { name: 'Sign out' }).click();
	await expect(page).toHaveURL(/\/login$/);

	await page.goBack();
	await expect(page).toHaveURL(/\/login\?next=%2Fgroceries$/);
	await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
});

test('goes back to Groceries from Grocery History and Items, opened from Groceries or More', async ({
	page,
	person: _
}) => {
	const back = page.getByRole('link', { name: '‹ Groceries', exact: true });
	const more = page.getByRole('navigation', { name: 'More' });
	for (const [name, url] of [
		['Grocery History', /\/groceries\/history$/],
		['Items', /\/groceries\/items$/]
	] as const) {
		await open(page, '/groceries');
		await page.getByRole('main').getByRole('link', { name, exact: true }).click();
		await expect(page).toHaveURL(url);
		await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
		await expect(page).toHaveTitle(`${name} · Meals`);
		await back.click();
		await expect(page).toHaveURL(/\/groceries$/);

		await page.getByText('More', { exact: true }).click();
		await more.getByRole('link', { name, exact: true }).click();
		await expect(page).toHaveURL(url);
		await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
		await back.click();
		await expect(page).toHaveURL(/\/groceries$/);
	}
});

test('creates a store while receiving or editing a line', async ({ page, db, person }) => {
	addLines(db, person.householdId, null, ['Milk', 'Coffee']);
	await open(page, '/groceries');
	await page.getByRole('button', { name: 'Mark received: Milk' }).click();
	const picker = page.getByRole('dialog', { name: 'Where did you get it?' });
	await picker.getByLabel('New store').fill('Local market');
	await picker.getByRole('button', { name: 'Add store and mark received' }).click();
	await expect(group(page, 'Local market').getByRole('button', { name: 'Undo received: Milk' })).toBeVisible();

	await lineIn(page, 'No store', 'Coffee').click();
	const editor = page.getByRole('dialog', { name: 'Coffee' });
	await editor.getByLabel('Store', { exact: true }).selectOption('new');
	await editor.getByLabel('New store').fill('Local market');
	await editor.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(editor.getByRole('alert')).toHaveText('You already have a store called Local market.');
	await editor.getByLabel('New store').fill('Corner shop');
	await editor.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(group(page, 'Corner shop').getByRole('button', { name: 'Mark received: Coffee' })).toBeVisible();
});

// Printing leaves out the add bar, each store's ⋯ and the links after the list (design 7, Grocery
// list; MEA-313).
test('prints the contents of a collapsed store and keeps it closed afterwards', async ({ page, db, person }) => {
	const store = addStore(db, person.householdId, 'Corner shop');
	addLines(db, person.householdId, store, ['Coffee']);
	await open(page, '/groceries');
	const section = group(page, 'Corner shop');
	const details = section.locator('details');
	// Found while printing too, which hides them from the page's roles.
	const more = page.getByRole('button', { name: 'Actions for Corner shop', includeHidden: true });
	const links = page.getByRole('main').getByRole('link', { includeHidden: true });
	await section.locator('summary').click();
	await expect(details).not.toHaveAttribute('open');
	await expect(more).toBeVisible();
	await page.emulateMedia({ media: 'print' });
	expect(await details.evaluate((el) => getComputedStyle(el, '::details-content').contentVisibility)).toBe('visible');
	await expect(section.getByRole('button', { name: 'Mark received: Coffee' })).toBeVisible();
	await expect(addForm(page)).toBeHidden();
	await expect(more).toBeHidden();
	await expect(links).toHaveCount(3);
	for (const link of await links.all()) await expect(link).toBeHidden();
	await page.emulateMedia({ media: 'screen' });
	await expect(details).not.toHaveAttribute('open');
	await expect(more).toBeVisible();
});
