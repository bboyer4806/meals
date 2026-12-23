import type { Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import {
	UNREACHABLE,
	addDays,
	addDinner,
	addItem,
	addRecipe,
	addStore,
	dropActions,
	expect,
	lineCount,
	open,
	pickAction,
	test,
	today,
	type RecipeSeed
} from './fixtures.ts';

// What planned dinners and items' minimums need beyond what's on hand and on the list, in a group of
// its own on Groceries (design 6.8 and 7, Grocery list; MEA-333, MEA-334).

const PLANNED = "What you'll need";

/** A group's card: a store's, or What you'll need. */
function group(page: Page, name: string) {
	return page.locator('div.group', { has: page.getByRole('heading', { name, exact: true }) });
}

/** What the group says about an item, whether it's to buy or a question about it. */
function row(page: Page, item: string) {
	return group(page, PLANNED).getByRole('listitem').filter({ hasText: item });
}

/** Plans pancakes that use these for tomorrow's dinner. */
function planPancakes(
	db: Database.Database,
	householdId: number,
	ingredients: NonNullable<RecipeSeed['ingredients']>
) {
	const pancakes = addRecipe(db, householdId, { name: 'Pancakes', ingredients });
	addDinner(db, householdId, addDays(today(), 1), { dishes: [[pancakes, 'main']] });
}

test("lists what's short, and Add all puts it on the list at each item's usual store", async ({
	page,
	db,
	person
}) => {
	const aldi = addStore(db, person.householdId, 'Aldi');
	const none = { quantity: 0, unit: 'cups' };
	addItem(db, person.householdId, 'Flour', { defaultStoreId: aldi, stock: none });
	addItem(db, person.householdId, 'Milk', { stock: { quantity: 0.5, unit: 'gal' } });
	addItem(db, person.householdId, 'Sugar', { stock: { quantity: 5, unit: 'cups' } });
	planPancakes(db, person.householdId, [
		{ item: 'Flour', amount: 2, unit: 'cups' },
		{ item: 'Milk', amount: 0.87, unit: 'gal' },
		{ item: 'Sugar', amount: 1, unit: 'cup' }
	]);
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	await expect(planned.getByRole('listitem')).toHaveText([
		/^\s*Flour\s*2 cups\s*0 cups on hand, dinners use 2 cups\s*$/,
		/^\s*Milk\s*1 gal\s*0\.5 gal on hand, dinners use 0\.87 gal\s*$/
	]);

	await planned.getByRole('button', { name: 'Add all to the list' }).click();
	const dialog = page.getByRole('dialog', { name: 'Add all to the list' });
	await expect(dialog).toContainText('Add 2 items to the list?');
	await dialog.getByRole('button', { name: 'Add to the list' }).click();
	await expect(planned.getByRole('status')).toHaveText('Added 2 items to the list.');
	await expect(planned.getByRole('listitem')).toHaveCount(0);
	await expect(planned.locator('summary')).toBeFocused();
	const flour = group(page, 'Aldi').getByRole('button', { name: /^Flour\s*2 cups$/ });
	await expect(flour).toBeVisible();
	await expect(
		group(page, 'No store').getByRole('button', { name: /^Milk\s*1 gal$/ })
	).toBeVisible();
	await open(page, '/groceries');
	await expect(flour).toBeVisible();
	await expect(planned).toHaveCount(0);

	// Removed from the list, it's short again, and stays off the list until someone adds it.
	await flour.click();
	const sheet = page.getByRole('dialog', { name: 'Flour' });
	await sheet.getByRole('button', { name: 'Delete' }).click();
	await page.getByRole('dialog', { name: 'Delete' }).getByRole('button', { name: 'Delete' }).click();
	await expect(row(page, 'Flour')).toContainText('2 cups');
	await expect(group(page, 'Aldi')).toHaveCount(0);
	await open(page, '/groceries');
	await expect(row(page, 'Flour')).toContainText('2 cups');
	await expect(group(page, 'Aldi')).toHaveCount(0);
});

test("asks how much is on hand of what isn't counted, with None and Always have one tap each", async ({
	page,
	db,
	person
}) => {
	planPancakes(db, person.householdId, [
		{ item: 'Eggs', amount: 3 },
		{ item: 'Flour', amount: 2, unit: 'cups' },
		{ item: 'Oil', amount: 2, unit: 'tbsp' },
		{ item: 'Salt', amount: 1, unit: 'tsp' }
	]);
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	const status = planned.getByRole('status');
	const none = (item: string) => planned.getByRole('button', { name: `None: ${item}` });
	await expect(row(page, 'Eggs')).toContainText('Not counted, dinners use 3');
	// Nothing is short until someone says how much there is.
	await expect(planned.getByRole('button', { name: 'Add all to the list' })).toHaveCount(0);

	// Each answer leaves the next question's button focused.
	await none('Eggs').click();
	await expect(status).toHaveText('Eggs: 0 on hand.');
	await expect(row(page, 'Eggs')).toHaveText(/^\s*Eggs\s*3\s*0 on hand, dinners use 3\s*$/);
	await expect(none('Flour')).toBeFocused();

	await planned.getByRole('button', { name: 'Always have: Flour' }).click();
	await expect(status).toHaveText('Flour: Always have.');
	await expect(row(page, 'Flour')).toHaveCount(0);
	await expect(none('Oil')).toBeFocused();

	// The recipe's unit is filled in, and Enter saves the amount rather than None.
	const oil = planned.getByRole('form', { name: 'Oil on hand' });
	await expect(oil.getByLabel('Unit')).toHaveValue('tbsp');
	await oil.getByLabel('Amount').fill('1');
	await oil.getByLabel('Unit').fill('cup');
	await oil.getByLabel('Unit').press('Enter');
	await expect(status).toHaveText('Oil: 1 cup on hand.');
	await expect(row(page, 'Oil')).toHaveCount(0);
	const salt = planned.getByRole('form', { name: 'Salt on hand' });
	await expect(salt.getByLabel('Amount')).toBeFocused();

	// With no question left, the group's heading has focus.
	await salt.getByLabel('Amount').fill('0.5');
	await salt.getByRole('button', { name: 'Save' }).click();
	await expect(status).toHaveText('Salt: 0.5 tsp on hand.');
	await expect(row(page, 'Salt')).toHaveText(/^\s*Salt\s*1 tsp\s*0\.5 tsp on hand, dinners use 1 tsp\s*$/);
	await expect(planned.getByRole('heading', { name: 'How much is on hand?' })).toHaveCount(0);
	await expect(planned.locator('summary')).toBeFocused();
});

test('lists an item below its minimum with no dinner planned, and Add all puts it on the list', async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Coffee', {
		stock: { quantity: 2, unit: 'bags' },
		minimum: { quantity: 1, unit: 'bag' }
	});
	addItem(db, person.householdId, 'Milk', {
		stock: { quantity: 0.5, unit: 'gal' },
		minimum: { quantity: 1, unit: 'gal' }
	});
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	await expect(planned.getByRole('listitem')).toHaveText([
		/^\s*Milk\s*1 gal\s*0\.5 gal on hand, minimum 1 gal\s*$/
	]);
	await expect(page.getByText('Nothing on the list.')).toBeVisible();

	await planned.getByRole('button', { name: 'Add all to the list' }).click();
	const dialog = page.getByRole('dialog', { name: 'Add all to the list' });
	await expect(dialog).toContainText('Add 1 item to the list?');
	await dialog.getByRole('button', { name: 'Add to the list' }).click();
	await expect(planned.getByRole('status')).toHaveText('Added 1 item to the list.');
	await expect(
		group(page, 'No store').getByRole('button', { name: /^Milk\s*1 gal$/ })
	).toBeVisible();
	await open(page, '/groceries');
	await expect(planned).toHaveCount(0);
});

test("adds a minimum to what dinners use, and asks about an item with one that isn't counted", async ({
	page,
	db,
	person
}) => {
	addItem(db, person.householdId, 'Coffee', { minimum: { quantity: 2, unit: 'bags' } });
	addItem(db, person.householdId, 'Flour', {
		stock: { quantity: 1, unit: 'cup' },
		minimum: { quantity: 2, unit: 'cups' }
	});
	planPancakes(db, person.householdId, [{ item: 'Flour', amount: 2, unit: 'cups' }]);
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	await expect(row(page, 'Flour')).toHaveText(
		/^\s*Flour\s*3 cups\s*1 cup on hand, dinners use 2 cups, minimum 2 cups\s*$/
	);

	await expect(row(page, 'Coffee')).toContainText('Not counted, minimum 2 bags');
	for (const answer of ['None: Coffee', 'Always have: Coffee']) {
		await expect(planned.getByRole('button', { name: answer })).toBeVisible();
	}
	const coffee = planned.getByRole('form', { name: 'Coffee on hand' });
	await expect(coffee.getByLabel('Unit')).toHaveValue('bags');
	await coffee.getByLabel('Amount').fill('1');
	await coffee.getByRole('button', { name: 'Save' }).click();
	await expect(planned.getByRole('status')).toHaveText('Coffee: 1 bag on hand.');
	await expect(row(page, 'Coffee')).toHaveText(
		/^\s*Coffee\s*1 bag\s*1 bag on hand, minimum 2 bags\s*$/
	);
});

test('asks how units convert when that decides what to buy', async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Chicken', { stock: { quantity: 1, unit: 'bag' } });
	planPancakes(db, person.householdId, [{ item: 'Chicken', amount: 2, unit: 'lb' }]);
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	await expect(row(page, 'Chicken')).toContainText('1 bag on hand, dinners use 2 lb');

	const form = planned.getByRole('form', { name: 'Conversion for Chicken' });
	await form.locator('[name="equalsQuantity"]').fill('1.5');
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(planned.getByRole('status')).toHaveText('Chicken: 1 bag on hand.');
	await expect(row(page, 'Chicken')).toHaveText(
		/^\s*Chicken\s*1 bag\s*1 bag on hand, dinners use 2 lb\s*$/
	);
	await expect(planned.getByRole('heading', { name: 'How do these convert?' })).toHaveCount(0);
	await expect(planned.locator('summary')).toBeFocused();
});

test("says beside an item why its answer wasn't taken, and changes nothing else", async ({
	page,
	db,
	person
}) => {
	const eggs = addItem(db, person.householdId, 'Eggs');
	planPancakes(db, person.householdId, [
		{ item: 'Eggs', amount: 3 },
		{ item: 'Flour', amount: 2, unit: 'cups' }
	]);
	await open(page, '/groceries');
	const amount = row(page, 'Eggs').getByLabel('Amount');
	const button = (name: string) => row(page, 'Eggs').getByRole('button', { name });

	// Focus stays on what was tapped, and what was typed stays too, to send again.
	const reconnect = await dropActions(page);
	for (const name of ['None: Eggs', 'Always have: Eggs']) {
		await button(name).click();
		await expect(row(page, 'Eggs').getByRole('alert')).toHaveText(UNREACHABLE);
		await expect(button(name)).toBeFocused();
	}
	await amount.fill('12');
	await button('Save').click();
	await expect(row(page, 'Eggs').getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(button('Save')).toBeFocused();
	await expect(amount).toHaveValue('12');
	await expect(row(page, 'Flour').getByRole('alert')).toHaveCount(0);
	await reconnect();

	// Someone else said how much there is meanwhile, so this answer doesn't replace theirs.
	db.prepare('update items set stock_quantity = 6 where id = ?').run(eggs);
	await button('Save').click();
	await expect(row(page, 'Eggs').getByRole('alert')).toHaveText('Eggs is set already: 6 on hand');
	await open(page, '/groceries');
	await expect(row(page, 'Eggs')).toHaveCount(0);
	await expect(row(page, 'Flour')).toBeVisible();
});

test('leaves out what a party list made from the dinner buys', async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Buns', { stock: { quantity: 0, unit: null } });
	const date = addDays(today(), 2);
	const burgers = addRecipe(db, person.householdId, {
		name: 'Burgers',
		ingredients: [{ item: 'Buns', amount: 4 }]
	});
	addDinner(db, person.householdId, date, { dishes: [[burgers, 'main']] });
	await open(page, '/groceries');
	await expect(row(page, 'Buns')).toContainText('0 on hand, dinners use 4');

	await open(page, `/menu/${date}`);
	await pickAction(page, 'Add to party list');
	const dialog = page.getByRole('dialog', { name: 'Add to party list' });
	await dialog.getByLabel('New list').fill('Cookout');
	await dialog.getByRole('button', { name: 'Add to new list' }).click();
	await expect(page.getByText('Added 1 thing to Cookout.')).toBeVisible();
	await open(page, '/groceries');
	await expect(page.getByText('Nothing on the list.')).toBeVisible();
	await expect(group(page, PLANNED)).toHaveCount(0);
});

test("folds away on this device, and isn't printed", async ({ page, context, db, person }) => {
	planPancakes(db, person.householdId, [{ item: 'Eggs', amount: 3 }]);
	await open(page, '/groceries');
	const planned = group(page, PLANNED);
	await page.emulateMedia({ media: 'print' });
	await expect(page.locator('div.group')).toHaveCount(1);
	await expect(page.locator('div.group')).toBeHidden();
	await page.emulateMedia({ media: 'screen' });

	await planned.getByRole('heading', { name: PLANNED }).click();
	await expect(row(page, 'Eggs')).toBeHidden();
	const kept = async () => (await context.cookies()).some(({ name }) => name === 'collapsed_groups');
	await expect.poll(kept).toBe(true);
	await open(page, '/groceries');
	await expect(planned).toBeVisible();
	await expect(row(page, 'Eggs')).toBeHidden();
});

test('fits a 320 px phone', async ({ page, db, person }) => {
	// A long name wraps, whether it's to buy or a question.
	const long = 'Supercalifragilisticexpialidocious';
	addItem(db, person.householdId, 'Chicken', { stock: { quantity: 1, unit: 'bag' } });
	addItem(db, person.householdId, `${long}flour`, { stock: { quantity: 0, unit: 'cups' } });
	planPancakes(db, person.householdId, [
		{ item: 'Chicken', amount: 2, unit: 'lb' },
		{ item: `${long}flour`, amount: 2, unit: 'cups' },
		{ item: `${long}eggs`, amount: 3 }
	]);
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, '/groceries');
	await expect(row(page, long)).toHaveCount(2);
	expect(await lineCount(page.getByRole('heading', { name: PLANNED }))).toBe(1);
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
});
