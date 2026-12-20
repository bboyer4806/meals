import type { Locator, Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import {
	actionsMenu,
	addDays,
	addDinner,
	addItem,
	addPartyList,
	addPerson,
	addPhotoFiles,
	addRecipe,
	addStore,
	expect,
	lineCount,
	makeJpeg,
	monthDay,
	moreActions,
	open,
	pickAction,
	test,
	today,
	weekday
} from './fixtures.ts';

// Party lists (design 6.15) and how they keep the grocery list in step.

function group(page: Page, name: string) {
	return page.locator('details', { has: page.getByRole('heading', { name, exact: true }) });
}

/** A thing's row on its party list. */
function row(page: Page, itemName: string) {
	return page.getByRole('listitem').filter({ hasText: itemName });
}

/** A line on the grocery list, To Order at the store, which becomes the item's usual store. */
function addLine(
	db: Database.Database,
	householdId: number,
	item: string,
	quantity: number,
	unit: string | null,
	storeId: number
) {
	const itemId = addItem(db, householdId, item, { defaultStoreId: storeId });
	db.prepare(
		`insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, created_at)
		values (?, ?, ?, ?, ?, 'to_order', ?)`
	).run(householdId, itemId, quantity, unit, storeId, Date.now());
}

/** Takes a thing off its party list, as someone on another phone might. */
function removeThing(db: Database.Database, householdId: number, itemName: string) {
	db.prepare(
		'delete from party_items where household_id = ? and item_id = (select id from items where household_id = ? and name = ?)'
	).run(householdId, householdId, itemName);
}

/** Puts a thing on the grocery list from its party list, and waits for the list to say so. */
async function addToGroceries(page: Page, itemName: string) {
	await page.getByRole('button', { name: `Add to Groceries: ${itemName}` }).click();
	await expect(row(page, itemName)).toContainText('On Groceries');
}

/** The button that opens a thing's sheet, with its image, name and amount. */
function body(page: Page, itemName: string) {
	return row(page, itemName).getByRole('button', { name: new RegExp(`^${itemName}`) });
}

async function edges(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error('Not shown');
	return { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };
}

test('starts a list from Groceries and puts its things on lines that match', async ({
	page,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addLine(db, person.householdId, 'Chips', 1, 'bags', walmart);
	await open(page, '/groceries');
	await page.getByRole('link', { name: 'Party lists' }).click();
	await expect(page.getByRole('heading', { name: 'Party lists' })).toBeVisible();
	await expect(page.getByText('No party lists yet.')).toBeVisible();
	await page.getByLabel('Name').fill('Birthday party');
	await page.getByRole('button', { name: 'New list' }).click();
	await expect(page.getByRole('heading', { name: 'Birthday party' })).toBeVisible();

	const add = page.getByRole('form', { name: 'Add to the party list' });
	for (const [name, quantity, unit] of [
		['Chips', '3', 'bags'],
		['Candles', '12', '']
	] as const) {
		await add.getByRole('combobox', { name: 'Item' }).fill(name);
		await add.getByLabel('Quantity').fill(quantity);
		await add.getByLabel('Unit').fill(unit);
		await add.getByRole('button', { name: 'Add' }).click();
		await expect(add.getByRole('combobox', { name: 'Item' })).toHaveValue('');
	}
	await expect(page.getByRole('button', { name: /^Chips\s*3 bags/ })).toBeVisible();

	await addToGroceries(page, 'Chips');
	await page.getByRole('button', { name: 'Add all to Groceries' }).click();
	await expect(page.getByRole('dialog')).toContainText('Add 1 item to Groceries?');
	await page.getByRole('dialog').getByRole('button', { name: 'Add to Groceries' }).click();
	await expect(page.getByText('Added 1 item to Groceries.')).toBeVisible();
	await expect(row(page, 'Candles')).toContainText('On Groceries');
	await expect(page.getByRole('button', { name: 'Add all to Groceries' })).toHaveCount(0);

	await page.getByRole('link', { name: '‹ Party lists' }).click();
	await expect(page.getByRole('link', { name: /^Birthday party\s*0 of 2 bought$/ })).toBeVisible();

	// The party's 3 bags joined the household's 1, and the candles have a line of their own.
	await open(page, '/groceries');
	await expect(group(page, 'Walmart').getByRole('button', { name: /^Chips\s*4 bags/ })).toBeVisible();
	await expect(group(page, 'No store').getByRole('button', { name: /^Candles\s*12/ })).toBeVisible();
});

test('a thing checked off on Groceries is checked off on its list, and unchecking it puts it back', async ({
	page,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addItem(db, person.householdId, 'Soda', { defaultStoreId: walmart });
	const listId = addPartyList(db, person.householdId, 'Picnic', [
		{ item: 'Soda', quantity: 6, unit: 'cans' }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await addToGroceries(page, 'Soda');

	await open(page, '/groceries');
	await group(page, 'Walmart').getByRole('button', { name: 'Mark received: Soda' }).click();
	await expect(group(page, 'Walmart').getByRole('button', { name: 'Undo received: Soda' })).toBeVisible();

	await open(page, `/groceries/parties/${listId}`);
	await expect(row(page, 'Soda')).toContainText('Bought');
	await page.getByRole('button', { name: 'Undo bought: Soda' }).click();
	await expect(page.getByRole('button', { name: 'Mark bought: Soda' })).toBeVisible();
	await expect(row(page, 'Soda')).toContainText('On Groceries');

	await open(page, '/groceries');
	await expect(group(page, 'Walmart').getByRole('button', { name: 'Mark received: Soda' })).toBeVisible();
	await expect(group(page, 'Walmart').getByText('Received today')).toHaveCount(0);
});

test('checking off on its list receives only its part of the grocery line', async ({
	page,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addLine(db, person.householdId, 'Chips', 1, 'bags', walmart);
	const listId = addPartyList(db, person.householdId, 'Game night', [
		{ item: 'Chips', quantity: 2, unit: 'bags' }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await addToGroceries(page, 'Chips');
	await page.getByRole('button', { name: 'Mark bought: Chips' }).click();
	await expect(page.getByRole('button', { name: 'Undo bought: Chips' })).toBeVisible();

	await open(page, '/groceries');
	const walmartGroup = group(page, 'Walmart');
	await expect(walmartGroup.getByRole('button', { name: /^Chips\s*1 bags/ })).toBeVisible();
	await expect(walmartGroup.locator('.done')).toContainText('2 bags');
});

test('asks where it was bought when its grocery line has no store', async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Aldi');
	const listId = addPartyList(db, person.householdId, 'Birthday', [
		{ item: 'Candles', quantity: 12 }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await addToGroceries(page, 'Candles');
	await page.getByRole('button', { name: 'Mark bought: Candles' }).click();
	const dialog = page.getByRole('dialog', { name: 'Where did you get it?' });
	await expect(dialog).toContainText('Candles is on Groceries without a store.');
	await dialog.getByRole('button', { name: 'Aldi' }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('button', { name: 'Undo bought: Candles' })).toBeVisible();

	await open(page, '/groceries');
	await expect(group(page, 'Aldi').getByRole('heading', { name: 'Received today' })).toBeVisible();

	// Unchecking takes off the store picked for it, so checking it off asks again (MEA-275).
	await open(page, `/groceries/parties/${listId}`);
	await page.getByRole('button', { name: 'Undo bought: Candles' }).click();
	await expect(row(page, 'Candles')).toContainText('On Groceries');
	await open(page, `/groceries/parties/${listId}`);
	await page.getByRole('button', { name: 'Mark bought: Candles' }).click();
	await expect(dialog).toContainText('Candles is on Groceries without a store.');

	await open(page, '/groceries');
	await expect(group(page, 'Aldi')).toHaveCount(0);
	await expect(group(page, 'No store').getByRole('button', { name: 'Mark received: Candles' })).toBeVisible();
});

test('a short order on Groceries goes to the party first', async ({ page, db, person }) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addLine(db, person.householdId, 'Chips', 1, 'bags', walmart);
	const listId = addPartyList(db, person.householdId, 'Birthday', [
		{ item: 'Chips', quantity: 3, unit: 'bags' }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await addToGroceries(page, 'Chips');

	await open(page, '/groceries');
	await group(page, 'Walmart').getByRole('button', { name: /^Chips\s*4 bags/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Chips' });
	await sheet.getByRole('button', { name: 'Got fewer' }).click();
	await sheet.getByLabel('How many did you get?').fill('2');
	await sheet.getByRole('button', { name: 'Save received' }).click();
	await expect(sheet).toBeHidden();

	await open(page, `/groceries/parties/${listId}`);
	await expect(row(page, 'Chips')).toContainText('Bought 2 of 3 bags · On Groceries');
	await expect(page.getByRole('button', { name: 'Mark bought: Chips' })).toBeVisible();
});

test('changing how much a party needs changes the grocery list, and removing a thing takes it off', async ({
	page,
	db,
	person
}) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addItem(db, person.householdId, 'Ice', { defaultStoreId: walmart });
	const listId = addPartyList(db, person.householdId, 'Cookout', [
		{ item: 'Ice', quantity: 2, unit: 'bags' }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await addToGroceries(page, 'Ice');

	await page.getByRole('button', { name: /^Ice\s*2 bags/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Ice' });
	await expect(sheet).toContainText("What's on Groceries for it changes to match.");
	await sheet.getByLabel('How much the party needs').fill('5');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('button', { name: /^Ice\s*5 bags/ })).toBeVisible();

	await open(page, '/groceries');
	await expect(group(page, 'Walmart').getByRole('button', { name: /^Ice\s*5 bags/ })).toBeVisible();

	await open(page, `/groceries/parties/${listId}`);
	await page.getByRole('button', { name: /^Ice\s*5 bags/ }).click();
	await sheet.getByRole('button', { name: 'Remove' }).click();
	const ask = page.getByRole('dialog', { name: 'Remove' });
	await expect(ask).toContainText('Take Ice off Cookout? It comes off Groceries too.');
	await ask.getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByText('Nothing on this list yet.')).toBeVisible();

	await open(page, '/groceries');
	await expect(group(page, 'Walmart')).toHaveCount(0);
});

test('says so in its sheet when someone else removed the thing, and the list reloads behind it', async ({
	page,
	db,
	person
}) => {
	const listId = addPartyList(db, person.householdId, 'Picnic', [
		{ item: 'Chips', quantity: 2, unit: 'bags' },
		{ item: 'Soda', quantity: 6 }
	]);
	await open(page, `/groceries/parties/${listId}`);
	await page.getByRole('button', { name: /^Chips/ }).click();
	removeThing(db, person.householdId, 'Chips');

	const sheet = page.getByRole('dialog', { name: 'Chips' });
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet.getByRole('alert')).toHaveText('This item has been removed by a user');
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('button', { name: /^Chips/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Soda/ })).toBeVisible();
});

// The list used to reload without the thing, so it vanished, taking any message in its row with it
// (MEA-280).
test('says so where it was tapped when a thing was already removed, until the list reloads', async ({
	page,
	db,
	person
}) => {
	// A list longer than the screen, with Napkins and Soda far down it.
	const names = Array.from({ length: 30 }, (_, index) => `Item ${index + 10}`);
	const listId = addPartyList(
		db,
		person.householdId,
		'Picnic',
		[...names, 'Napkins', 'Soda', 'Ziti'].map((item) => ({ item, quantity: 2 }))
	);
	await open(page, `/groceries/parties/${listId}`);
	// Meanwhile, on another phone, Napkins and Soda come off the list.
	removeThing(db, person.householdId, 'Napkins');
	removeThing(db, person.householdId, 'Soda');

	const check = page.getByRole('button', { name: 'Mark bought: Soda' });
	const soda = row(page, 'Soda');
	await check.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	await check.click();
	// Once the answer is in, the row is still where it was tapped, saying why, its buttons dimmed.
	await expect(soda.getByRole('alert')).toHaveText('This item has been removed by a user');
	await expect(soda.getByRole('alert')).toBeInViewport();
	await expect(check).toBeDisabled();
	await expect(soda.getByRole('button', { name: /^Soda/ })).toBeDisabled();
	await expect(soda.getByRole('button', { name: 'Add to Groceries: Soda' })).toBeDisabled();

	// Add to Groceries finds Napkins removed the same way.
	const napkins = row(page, 'Napkins');
	await napkins.getByRole('button', { name: 'Add to Groceries: Napkins' }).click();
	await expect(napkins.getByRole('alert')).toHaveText('This item has been removed by a user');
	await expect(napkins.getByRole('button', { name: 'Mark bought: Napkins' })).toBeDisabled();
	await expect(page.getByRole('alert')).toHaveCount(2);
	// Neither came back, and nothing went on Groceries.
	const things = db.prepare('select count(*) from party_items where party_list_id = ?').pluck();
	expect(things.get(listId)).toBe(31);
	const lines = db.prepare('select count(*) from grocery_needs where household_id = ?').pluck();
	expect(lines.get(person.householdId)).toBe(0);

	// The next change reloads the list, without them.
	await page.getByRole('button', { name: 'Mark bought: Ziti' }).click();
	await expect(page.getByRole('button', { name: 'Undo bought: Ziti' })).toBeVisible();
	await expect(page.getByRole('listitem').filter({ hasText: /Napkins|Soda/ })).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
});

// A thing's Add is at the end of its row, beside its name and amount rather than on a line of its
// own, and screen readers still hear it as Add to Groceries and the thing (design 7, Party list;
// MEA-296).
test("puts a thing's Add at the end of its row", async ({ page, db, person }) => {
	const listId = addPartyList(db, person.householdId, 'Game night', [
		{ item: 'Napkins', quantity: 2, unit: 'pack' },
		{ item: 'Salsa', quantity: 2, unit: 'jar' }
	]);
	// Napkins has an image, and Salsa the empty square in its place.
	const key = addPhotoFiles(
		await makeJpeg(page, { width: 800, height: 600 }),
		await makeJpeg(page, { width: 400, height: 300 })
	);
	db.prepare('update items set photo_key = ? where household_id = ? and name = ?').run(
		key,
		person.householdId,
		'Napkins'
	);
	await open(page, `/groceries/parties/${listId}`);

	for (const [name, amount] of [
		['Napkins', '2 pack'],
		['Salsa', '2 jar']
	] as const) {
		const add = row(page, name).getByRole('button', { name: `Add to Groceries: ${name}` });
		await expect(add, name).toHaveText('Add');
		// Beside the thing, within its height and at the end of its row, as big as a tap needs.
		const button = await edges(add);
		const thing = await edges(body(page, name));
		expect(button.left, name).toBeGreaterThanOrEqual(thing.right);
		expect(button.top, name).toBeGreaterThanOrEqual(thing.top);
		expect(button.bottom, name).toBeLessThanOrEqual(thing.bottom);
		expect(button.right, name).toBe((await edges(row(page, name))).right);
		expect(button.bottom - button.top, name).toBeGreaterThanOrEqual(44);
		expect(button.right - button.left, name).toBeGreaterThanOrEqual(44);
		// A short name and its amount share one line on a 412 px phone.
		const nameText = await edges(body(page, name).getByText(name, { exact: true }));
		const amountText = await edges(body(page, name).getByText(amount, { exact: true }));
		expect(amountText.left, name).toBeGreaterThan(nameText.right);
		expect(Math.abs(amountText.top - nameText.top), name).toBeLessThan(1);
	}
	// The image and the empty square keep their 40 px.
	for (const picture of [
		row(page, 'Napkins').locator('img'),
		row(page, 'Salsa').locator('.empty')
	]) {
		const { top, bottom, left, right } = await edges(picture);
		expect([right - left, bottom - top]).toEqual([40, 40]);
	}

	// From the keyboard, Add comes after the thing. It puts the thing on Groceries without opening
	// its sheet, and goes once there's nothing more to add. Tapping the thing still opens its sheet.
	const salsa = row(page, 'Salsa').getByRole('button', { name: 'Add to Groceries: Salsa' });
	await body(page, 'Salsa').focus();
	await page.keyboard.press('Tab');
	await expect(salsa).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(row(page, 'Salsa')).toContainText('On Groceries');
	await expect(salsa).toHaveCount(0);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await body(page, 'Salsa').click();
	await expect(page.getByRole('dialog', { name: 'Salsa' })).toBeVisible();
});

// On a 320 px phone, a long name or amount wraps beside Add, and so do a thing's notes and what's
// bought, with nothing under Add or past the screen (design 7, Party list; MEA-296).
test('wraps long names and amounts beside Add on a 320 px phone', async ({
	page,
	db,
	person
}) => {
	const cheese = 'Extra sharp white cheddar cheese';
	const listId = addPartyList(db, person.householdId, 'Cookout', [
		{ item: cheese, quantity: 12.5, unit: 'family-size bags' },
		{ item: 'Ice', quantity: 3, unit: 'bags' }
	]);
	// Ice has notes, and 1 of its 3 bags was checked off on the list.
	db.prepare('update items set notes = ? where household_id = ? and name = ?').run(
		'Two coolers, filled the night before',
		person.householdId,
		'Ice'
	);
	db.prepare(
		'update party_items set bought_quantity = 1 where party_list_id = ? and item_id = (select id from items where household_id = ? and name = ?)'
	).run(listId, person.householdId, 'Ice');
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, `/groceries/parties/${listId}`);

	for (const [name, texts] of [
		[cheese, [cheese, '12.5 family-size bags']],
		['Ice', ['Ice', '3 bags', 'Two coolers, filled the night before', 'Bought 1 of 3 bags']]
	] as const) {
		const add = await edges(
			row(page, name).getByRole('button', { name: `Add to Groceries: ${name}` })
		);
		const thing = await edges(body(page, name));
		expect(add.top, name).toBeGreaterThanOrEqual(thing.top);
		expect(add.bottom, name).toBeLessThanOrEqual(thing.bottom);
		expect(add.right, name).toBeLessThanOrEqual(320);
		for (const text of texts) {
			const shown = body(page, name).getByText(text, { exact: true });
			await expect(shown).toBeVisible();
			expect((await edges(shown)).right, text).toBeLessThanOrEqual(add.left);
		}
	}
	// The long name and amount wrap rather than being cut off.
	for (const text of [cheese, '12.5 family-size bags']) {
		const shown = body(page, cheese).getByText(text, { exact: true });
		expect(await lineCount(shown), text).toBeGreaterThan(1);
	}
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		)
	).toBe(0);
});

test('renames a list, keeping names unique, and deletes it after asking', async ({
	page,
	db,
	person
}) => {
	addPartyList(db, person.householdId, 'Picnic');
	const listId = addPartyList(db, person.householdId, 'Birthday');
	await open(page, `/groceries/parties/${listId}`);

	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Edit party list' });
	await sheet.getByLabel('Name').fill('picnic');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet.getByRole('alert')).toHaveText('You already have a party list called picnic.');
	await sheet.getByLabel('Name').fill('Birthday party');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('heading', { name: 'Birthday party' })).toBeVisible();

	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	await sheet.getByRole('button', { name: 'Delete list' }).click();
	const ask = page.getByRole('dialog', { name: 'Delete list' });
	await expect(ask).toContainText('Delete Birthday party?');
	await ask.getByRole('button', { name: 'Delete list' }).click();
	await expect(page).toHaveURL(/\/groceries\/parties$/);
	await expect(page.getByRole('link', { name: /^Picnic/ })).toBeVisible();
	await expect(page.getByRole('link', { name: /^Birthday party/ })).toHaveCount(0);
});

test("can't open or change another household's list", async ({
	page,
	db,
	person: _signedIn,
	baseURL
}) => {
	const other = addPerson(db);
	const listId = addPartyList(db, other.householdId, 'Secret', [{ item: 'Cake', quantity: 1 }]);
	const response = await page.goto(`/groceries/parties/${listId}`);
	expect(response?.status()).toBe(404);
	const post = await page.request.post(`/groceries/parties/${listId}?/delete`, {
		form: { confirm: '1' },
		headers: { origin: baseURL ?? '', 'x-sveltekit-action': 'true' }
	});
	expect(post.status()).toBe(404);
	expect(db.prepare('select count(*) from party_lists where id = ?').pluck().get(listId)).toBe(1);
});

test("adds a party dinner's ingredients to a new party list from its date's page", async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 3);
	const burgers = addRecipe(db, person.householdId, {
		name: 'Burgers',
		servings: 4,
		ingredients: [
			{ item: 'Ground beef', amount: 1, unit: 'lb' },
			{ item: 'Buns', amount: 4 },
			{ item: 'Mayonnaise', amount: 2, unit: 'tbsp' },
			{ item: 'Salt' }
		]
	});
	const slaw = addRecipe(db, person.householdId, {
		name: 'Slaw',
		servings: 4,
		ingredients: [
			{ item: 'Cabbage', amount: 1 },
			{ item: 'Mayonnaise', amount: 0.25, unit: 'cup' }
		]
	});
	// The family eats out, and the cookout is a dinner of its own for twice the recipes' servings.
	const family = addDinner(db, person.householdId, date, { type: 'eat_out' });
	const cookout = addDinner(db, person.householdId, date, {
		servings: 8,
		dishes: [
			[burgers, 'main'],
			[slaw, 'side']
		]
	});
	const label = db.prepare('update dinners set label = ? where id = ?');
	label.run('Family', family);
	label.run('Cookout', cookout);

	await open(page, `/menu/${date}`);
	// Only a dinner with dishes has it, under More actions before Clear (MEA-303).
	const familyDinner = page.getByRole('region', { name: 'Family' });
	const cookoutDinner = page.getByRole('region', { name: 'Cookout' });
	await moreActions(familyDinner).click();
	await expect(actionsMenu(familyDinner).getByRole('button')).toHaveText(['Clear']);
	await moreActions(cookoutDinner).click();
	await expect(actionsMenu(cookoutDinner).getByRole('button')).toHaveText([
		'Add to party list',
		'Clear'
	]);
	await actionsMenu(cookoutDinner).getByRole('button', { name: 'Add to party list' }).click();
	const dialog = page.getByRole('dialog', { name: 'Add to party list' });
	await expect(dialog).toContainText('for its 8 servings');
	const name = `Cookout ${weekday(date)} ${monthDay(date)}`;
	await expect(dialog.getByLabel('New list')).toHaveValue(name);
	await dialog.getByRole('button', { name: 'Add to new list' }).click();
	await expect(dialog).toBeHidden();
	await expect(moreActions(cookoutDinner)).toBeFocused();
	await expect(cookoutDinner.getByText(`Added 5 things to ${name}.`)).toBeVisible();
	await expect(
		cookoutDinner.getByText('Salt is on the list as 1. Set how much the party needs there.')
	).toBeVisible();

	// Again, to the list it went on: nothing changes.
	await pickAction(cookoutDinner, 'Add to party list');
	await dialog.getByRole('button', { name, exact: true }).click();
	await expect(cookoutDinner.getByText(`Nothing was added to ${name}.`)).toBeVisible();
	await expect(
		cookoutDinner.getByText(
			"Buns, Cabbage, Ground beef, Mayonnaise and Salt were already on the list and weren't changed."
		)
	).toBeVisible();

	await cookoutDinner.getByRole('link', { name }).click();
	await expect(page.getByRole('heading', { name })).toBeVisible();
	// Twice each recipe's amounts, and the mayonnaise from both dishes, 4 tbsp and 1/2 cup.
	for (const thing of [
		/^Buns\s*8$/,
		/^Cabbage\s*2$/,
		/^Ground beef\s*2 lb$/,
		/^Mayonnaise\s*0\.75 cup$/,
		/^Salt\s*1$/
	]) {
		await expect(page.getByRole('button', { name: thing })).toBeVisible();
	}
	await expect(page.getByRole('button', { name: /^Mark bought:/ })).toHaveCount(5);
});
