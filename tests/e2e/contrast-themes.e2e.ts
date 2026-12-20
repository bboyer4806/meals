import type { Locator, Page } from '@playwright/test';
import { addDinner, addItem, addRecipe, expect, open, test, today } from './fixtures.ts';

// A Windows contrast theme puts its own colors in place of the page's, drops box shadows and
// draws its background behind text (forced colors). What's selected still shows (design 8;
// MEA-229).

test.use({ forcedColors: 'active' });

/** A system color, such as SelectedItem, as the contrast theme has it. */
function systemColor(page: Page, name: string): Promise<string> {
	return page.evaluate((name) => {
		const probe = document.body.appendChild(document.createElement('div'));
		probe.style.color = name;
		const color = getComputedStyle(probe).color;
		probe.remove();
		return color;
	}, name);
}

/**
 * `selected` is filled in with the theme's colors for something selected, with no background of
 * the theme's behind its label, which would hide it. None of `others` is filled in.
 */
async function expectFilledIn(page: Page, selected: Locator, others: Locator[]) {
	const background = await systemColor(page, 'SelectedItem');
	await expect(selected).toHaveCSS('background-color', background);
	await expect(selected).toHaveCSS('color', await systemColor(page, 'SelectedItemText'));
	await expect(selected).toHaveCSS('forced-color-adjust', 'none');
	for (const other of others) {
		await expect(other).toBeVisible();
		await expect(other).not.toHaveCSS('background-color', background);
	}
}

test("shows a dinner's type and the current tab", async ({ page, db, person }) => {
	const date = today();
	addDinner(db, person.householdId, date, { type: 'eat_out' });
	await open(page, `/menu/${date}`);

	const types = page.getByRole('form', { name: 'Type' });
	const type = (name: string) => types.getByRole('button', { name, exact: true });
	await expect(type('Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expectFilledIn(page, type('Eating out'), [
		type('Cooking at home'),
		type('Bringing a dish'),
		type('Leftovers')
	]);
	// Its focus ring is the theme's, as every other control's is.
	await expect(type('Eating out')).toHaveCSS('outline-color', await systemColor(page, 'Highlight'));

	// The bar along the top of the current tab is a border, which the theme keeps.
	const tabs = page.getByRole('navigation', { name: 'Main' });
	await expect(tabs.getByRole('link', { name: 'Menu' })).toHaveCSS('border-top-width', '3px');
	await expect(tabs.getByRole('link', { name: 'Menu' })).toHaveCSS('border-top-style', 'solid');
	for (const name of ['Groceries', 'Recipes']) {
		await expect(tabs.getByRole('link', { name })).toHaveCSS('border-top-width', '0px');
	}
});

test("shows whether + Request's sheet is for a dish or a restaurant (MEA-302)", async ({
	page,
	person: _
}) => {
	await open(page, '/menu');
	await page
		.getByRole('region', { name: 'Requests' })
		.getByRole('button', { name: 'Request', exact: true })
		.click();

	const kinds = page.getByRole('group', { name: 'Is it a dish or a restaurant?' });
	const kind = (name: string) => kinds.getByRole('button', { name, exact: true });
	await kind('Restaurant').click();
	await expect(kind('Restaurant')).toHaveAttribute('aria-pressed', 'true');
	await expectFilledIn(page, kind('Restaurant'), [kind('Dish')]);
	await expect(kind('Restaurant')).toHaveCSS('outline-color', await systemColor(page, 'Highlight'));
});

test('shows the tags Recipes is filtered by', async ({ page, db, person }) => {
	addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Mexican', 'Quick'] });
	addRecipe(db, person.householdId, { name: 'Soup', tags: ['Quick', 'Vegetarian'] });
	await open(page, '/recipes?tag=Quick');
	await page.getByRole('button', { name: 'Tags (1)', exact: true }).click();

	const chips = page.getByRole('list', { name: 'Filter by tag' });
	const chip = (name: string) => chips.getByRole('link', { name, exact: true });
	await expect(chip('Quick')).toHaveAttribute('aria-current', 'true');
	await expectFilledIn(page, chip('Quick'), [chip('Mexican'), chip('Vegetarian')]);
	await expect(chip('Quick')).toHaveCSS('outline-color', await systemColor(page, 'Highlight'));
});

test('shows the highlighted suggestion', async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Milk');
	addItem(db, person.householdId, 'Mint');
	await open(page, '/groceries');

	const field = page.getByRole('combobox', { name: 'Item' });
	await field.fill('Mi');
	await field.press('ArrowDown');
	await expectFilledIn(page, page.getByRole('option', { name: 'Milk', selected: true }), [
		page.getByRole('option', { name: 'Mint' }),
		page.getByRole('option', { name: 'Add “Mi” as a new item' })
	]);
});
