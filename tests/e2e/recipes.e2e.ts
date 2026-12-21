import { existsSync } from 'node:fs';
import type { Dialog, Locator, Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import type { LinkValues } from '#lib/recipe-schema.ts';
import type { RecipeRow } from '#lib/server/recipe-form.ts';
import {
	UNREACHABLE,
	addDays,
	addDinner,
	addItem,
	addPerson,
	addPhotoFiles,
	addRecipe,
	answerAction,
	dayLabel,
	dropActions,
	expect,
	keyboard,
	lineCount,
	makeJpeg,
	open,
	pan,
	paragraph,
	photoFile,
	signInAs,
	test,
	today
} from './fixtures.ts';

function ingredientRow(page: Page, number: number) {
	return page.getByRole('group', { name: `Ingredient ${number}`, exact: true });
}

function sectionRow(page: Page, number: number) {
	return page.getByRole('group', { name: `Section ${number}`, exact: true });
}

/** Types into one ingredient row of the editor. The item goes last, as a person would type it. */
async function fillIngredient(
	row: Locator,
	fields: { amount?: string; unit?: string; item: string; prepNote?: string }
) {
	if (fields.amount !== undefined) {
		await row.getByLabel('Amount', { exact: true }).fill(fields.amount);
	}
	if (fields.unit !== undefined) await row.getByLabel('Unit', { exact: true }).fill(fields.unit);
	await row.getByRole('combobox', { name: 'Item', exact: true }).fill(fields.item);
	if (fields.prepNote !== undefined) {
		await row.getByLabel('Prep note', { exact: true }).fill(fields.prepNote);
	}
}

/** A card on the recipe page, found by its heading. */
function section(page: Page, heading: string) {
	return page.locator('section', { has: page.getByRole('heading', { name: heading, level: 2 }) });
}

function ingredients(page: Page) {
	return section(page, 'Ingredients').getByRole('listitem');
}

function steps(page: Page) {
	return section(page, 'Steps').getByRole('listitem');
}

const photoInput = (page: Page) => page.getByRole('main').locator('input[type="file"]');

/** The preview the editor shows once a picked photo has been resized. */
async function expectPreview(page: Page) {
	await expect(page.getByRole('group', { name: 'Photo' }).locator('img')).toHaveAttribute(
		'src',
		/^data:image\/jpeg;base64,/
	);
	await expect(page.getByText('Getting the photo ready…')).toHaveCount(0);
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

async function expectJpeg(page: Page, url: string) {
	const response = await page.request.get(url);
	expect(response.status()).toBe(200);
	expect(response.headers()['content-type']).toBe('image/jpeg');
	expect(response.headers()['cache-control']).toBe('private, max-age=31536000, immutable');
	// People send photos, so the browser must go by the type stated, not guess (4.5).
	expect(response.headers()['x-content-type-options']).toBe('nosniff');
	const body = await response.body();
	expect([...body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
}

function photoKeyOf(src: string | null): string {
	const key = /^\/photos\/([0-9a-f]{32})(?:-thumb)?\.jpg$/.exec(src ?? '')?.[1];
	if (!key) throw new Error(`Not a photo address: ${src}`);
	return key;
}

function recipeIdIn(page: Page): number {
	const id = /\/recipes\/(\d+)/.exec(page.url())?.[1];
	if (!id) throw new Error(`Not a recipe page: ${page.url()}`);
	return Number(id);
}

// Import from a link on Edit recipe (design 7; MEA-264). The server can't fetch a page these
// tests can reach (design 4.5, and import-link.e2e.ts), so they answer Import themselves.
const LINK = 'https://recipes.example/pancakes';
const FILLED = 'Filled in from the page. Check it, then tap Save.';
const LEAVE = 'Leave without saving? What you typed will be lost.';

/** Answers Import on the recipe's editor as the server does for a page with these fields. */
async function answerEditImport(page: Page, dishId: number, fields: Partial<LinkValues>) {
	const values: LinkValues = {
		name: null,
		servings: null,
		prepMinutes: null,
		cookMinutes: null,
		steps: null,
		source: LINK,
		calories: null,
		proteinG: null,
		carbsG: null,
		fatG: null,
		rows: null,
		...fields
	};
	await answerAction(page, `/recipes/${dishId}/edit`, 'import', {
		action: 'import',
		values,
		leftOut: []
	});
}

function importedIngredient(amount: string, unit: string, item: string, prepNote = ''): RecipeRow {
	return { kind: 'ingredient', amount, unit, item, prepNote };
}

/** Imports LINK into the editor. */
async function importLink(page: Page) {
	await page.getByLabel('Link', { exact: true }).fill(LINK);
	await page.getByRole('button', { name: 'Import', exact: true }).click();
}

/** The sheet that shows what an import would change. */
function importReview(page: Page) {
	return page.getByRole('dialog', { name: 'Import from the page' });
}

test('creates a recipe with every field on a phone, with a photo', async ({ page, db, person }) => {
	// Tags and an item the household already has, for the suggestions.
	addRecipe(db, person.householdId, { name: 'Banana bread', tags: ['Baking', 'Breakfast'] });
	addItem(db, person.householdId, 'Powdered sugar');
	const jpeg = await makeJpeg(page, { width: 2000, height: 1500 });

	await open(page, '/recipes');
	await page.getByRole('link', { name: 'New recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/new$/);
	await expect(page.getByRole('heading', { name: 'New recipe', level: 1 })).toBeVisible();
	// The household's usual servings.
	await expect(page.getByLabel('Servings')).toHaveValue('4');

	await page.getByLabel('Name', { exact: true }).fill('Pound cake');
	await expect(page.getByRole('button', { name: 'Add photo' })).toBeVisible();
	await photoInput(page).setInputFiles({ name: 'cake.jpg', mimeType: 'image/jpeg', buffer: jpeg });
	await expectPreview(page);
	await expect(page.getByRole('button', { name: 'Change photo' })).toBeVisible();

	await page.getByLabel('Servings').fill('8');
	await page.getByLabel('Prep (min)').fill('15');
	await page.getByLabel('Cook (min)').fill('60');

	// A tag typed in full, and one finished by tapping a suggestion.
	const tags = page.getByLabel('Tags');
	await tags.fill('Dessert, ba');
	const suggestions = page.getByRole('list', { name: 'Add a tag' });
	await expect(suggestions.getByRole('button')).toHaveText(['+ Baking']);
	await suggestions.getByRole('button', { name: 'Add Baking' }).click();
	await expect(tags).toHaveValue('Dessert, Baking');
	await expect(suggestions.getByRole('button')).toHaveText(['+ Breakfast']);

	// A custom unit, a known unit typed another way, a count with a prep note.
	await fillIngredient(ingredientRow(page, 1), {
		amount: '2',
		unit: 'sticks',
		item: 'Butter',
		prepNote: 'softened'
	});
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await expect(ingredientRow(page, 2).getByRole('combobox', { name: 'Item' })).toBeFocused();
	await fillIngredient(ingredientRow(page, 2), { amount: '1 1/2', unit: 'cups', item: 'Sugar' });
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 3), {
		amount: '4',
		item: 'Eggs',
		prepNote: 'room temperature'
	});

	// A section with two rows; the first one, with no amount, then moves above the heading.
	await page.getByRole('button', { name: 'Add section' }).click();
	await expect(sectionRow(page, 1).getByLabel('Heading')).toBeFocused();
	await sectionRow(page, 1).getByLabel('Heading').fill('For the glaze');
	await fillIngredient(ingredientRow(page, 4), { item: 'Salt' });
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	// An item the household has, picked from the suggestions.
	const row5 = ingredientRow(page, 5);
	await row5.getByLabel('Amount', { exact: true }).fill('1');
	await row5.getByLabel('Unit', { exact: true }).fill('cup');
	await row5.getByRole('combobox', { name: 'Item' }).fill('powd');
	await page.getByRole('option', { name: 'Powdered sugar' }).click();
	await expect(row5.getByRole('combobox', { name: 'Item' })).toHaveValue('Powdered sugar');
	await row5.getByLabel('Prep note', { exact: true }).fill('sifted');
	await page.getByRole('button', { name: 'Move ingredient 4 up' }).click();
	await expect(page.locator('ol.rows > li .label')).toHaveText([
		'Ingredient 1',
		'Ingredient 2',
		'Ingredient 3',
		'Ingredient 4',
		'Section 1',
		'Ingredient 5'
	]);
	await expect(ingredientRow(page, 4).getByRole('combobox', { name: 'Item' })).toHaveValue('Salt');

	await page
		.getByLabel('Steps')
		.fill(
			[
				'Cream the butter and sugar.',
				'Beat in the eggs, then fold in 2 cups of flour.',
				'Bake at 325°F for 60 to 70 minutes.',
				'Whisk the glaze and pour it over.'
			].join('\n')
		);
	await page.getByLabel('Notes').fill('Keeps for a week.\nFreezes well.');
	await page.getByLabel('Source').fill('https://example.com/pound-cake (we halve the sugar)');
	await page.getByLabel('Calories').fill('420');
	await page.getByLabel('Protein (g)').fill('5');
	await page.getByLabel('Carbs (g)').fill('52.5');
	await page.getByLabel('Fat (g)').fill('21');

	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/recipes\/\d+$/);
	const dishId = recipeIdIn(page);

	await expect(page.getByRole('heading', { name: 'Pound cake', level: 1 })).toBeVisible();
	const tabs = page.getByRole('navigation', { name: 'Main' });
	await expect(tabs.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page');
	await expect(tabs.getByRole('link', { name: 'Groceries' })).not.toHaveAttribute('aria-current');
	await expect(page.getByRole('list', { name: 'Tags' }).getByRole('link')).toHaveText([
		'Dessert',
		'Baking'
	]);
	await expect(page.getByRole('link', { name: 'Baking' })).toHaveAttribute(
		'href',
		'/recipes?tag=Baking'
	);
	await expect(page.locator('.times')).toHaveText(
		/Prep\s*15 min\s*Cook\s*1 hr\s*Total\s*1 hr 15 min/
	);
	await expect(page.getByRole('status')).toHaveText('8 servings');
	await expect(ingredients(page)).toHaveText([
		'2 sticks Butter, softened',
		'1 1/2 cups Sugar',
		'4 Eggs, room temperature',
		'Salt',
		'1 cup Powdered sugar, sifted'
	]);
	await expect(section(page, 'Ingredients').getByRole('heading', { level: 3 })).toHaveText([
		'For the glaze'
	]);
	// The heading comes after Salt and before Powdered sugar.
	await expect(
		section(page, 'Ingredients').locator('h3 + ul').getByRole('listitem')
	).toHaveText(['1 cup Powdered sugar, sifted']);
	await expect(steps(page)).toHaveText([
		'Cream the butter and sugar.',
		'Beat in the eggs, then fold in 2 cups of flour.',
		'Bake at 325°F for 60 to 70 minutes.',
		'Whisk the glaze and pour it over.'
	]);
	// Unscaled, so no step is marked.
	await expect(page.getByText("Amounts in this step aren't scaled.")).toHaveCount(0);
	expect(await section(page, 'Notes').locator('p').innerText()).toBe(
		'Keeps for a week.\nFreezes well.'
	);
	// Only the address is the link, with the words after it as text (MEA-158).
	const source = page.getByRole('link', { name: 'https://example.com/pound-cake', exact: true });
	await expect(source).toHaveAttribute('href', 'https://example.com/pound-cake');
	await expect(source).toHaveAttribute('target', '_blank');
	await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
	// Both in Details, each under its label.
	const details = section(page, 'Details');
	await expect(details.getByRole('heading', { level: 3 })).toHaveText([
		'Source',
		'Nutrition per serving'
	]);
	await expect(details.locator('.source')).toHaveText(
		'https://example.com/pound-cake (we halve the sugar)'
	);
	await expect(details.locator('dl > div')).toHaveText([
		/Calories\s*420/,
		/Protein\s*5 g/,
		/Carbs\s*52.5 g/,
		/Fat\s*21 g/
	]);

	// Resized on the phone: 1600 px on the longest side, and a 400 px thumbnail.
	const photo = page.locator('img.photo');
	const key = photoKeyOf(await photo.getAttribute('src'));
	expect(await loadedWidth(photo)).toBe(1600);
	await expectJpeg(page, `/photos/${key}.jpg`);
	await expectJpeg(page, `/photos/${key}-thumb.jpg`);
	expect(db.prepare('select photo_key from dishes where id = ?').pluck().get(dishId)).toBe(key);

	await page.getByRole('link', { name: 'Recipes', exact: true }).click();
	const listed = page.getByRole('link', { name: /^Pound cake/ });
	await expect(listed).toContainText('1 hr 15 min · Dessert, Baking');
	const thumb = listed.locator('img');
	await expect(thumb).toHaveAttribute('src', `/photos/${key}-thumb.jpg`);
	expect(await loadedWidth(thumb)).toBe(400);

	// The editor reads the recipe back the same way.
	await page.goto(`/recipes/${dishId}/edit`);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Pound cake');
	await expect(page.getByLabel('Tags')).toHaveValue('Dessert, Baking');
	await expect(ingredientRow(page, 2).getByLabel('Amount')).toHaveValue('1 1/2');
	await expect(ingredientRow(page, 2).getByLabel('Unit')).toHaveValue('cup');
	await expect(sectionRow(page, 1).getByLabel('Heading')).toHaveValue('For the glaze');
	await expect(page.getByRole('group', { name: 'Photo' }).locator('img')).toHaveAttribute(
		'src',
		`/photos/${key}-thumb.jpg`
	);
});

test("shows the household's other tags only while someone works on the tags (MEA-210)", async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Pancakes', tags: ['Baking', 'Breakfast', 'Quick'] });
	const chiliId = addRecipe(db, person.householdId, {
		name: 'Chili',
		tags: ['Dinner'],
		ingredients: [{ item: 'Ground beef', amount: 1, unit: 'lb' }]
	});
	await open(page, `/recipes/${chiliId}/edit`);
	const tags = page.getByLabel('Tags');
	const suggestions = page.getByRole('list', { name: 'Add a tag' });
	const add = (tag: string) => suggestions.getByRole('button', { name: `Add ${tag}` });

	// The other tags don't show until someone works on the tags.
	await expect(tags).toHaveValue('Dinner');
	await expect(suggestions).toHaveCount(0);
	await tags.click();
	await expect(suggestions.getByRole('button')).toHaveText(['+ Baking', '+ Breakfast', '+ Quick']);

	// A tag tapped or chosen with the keyboard is added, and the next one in its place has focus.
	await add('Baking').click();
	await expect(tags).toHaveValue('Dinner, Baking');
	await expect(add('Breakfast')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(tags).toHaveValue('Dinner, Baking, Breakfast');
	await expect(add('Quick')).toBeFocused();
	// Leaving the last one takes them away.
	await page.keyboard.press('Tab');
	await expect(suggestions).toHaveCount(0);

	// A tag partly typed keeps the ones that finish it after focus leaves, but a new one doesn't.
	await tags.fill('Dinner, q');
	await page.getByLabel('Steps').click();
	await expect(page.getByLabel('Steps')).toBeFocused();
	await expect(suggestions.getByRole('button')).toHaveText(['+ Quick']);
	await tags.fill('Dinner, Game day');
	await expect(suggestions.getByRole('button')).toHaveText(['+ Baking', '+ Breakfast', '+ Quick']);

	// They go once a tap elsewhere is let go, so it lands on what was under it as it started, even
	// when it's held a moment, as people do.
	await page.getByRole('button', { name: 'Add ingredient' }).click({ delay: 100 });
	await expect(ingredientRow(page, 2).getByRole('combobox', { name: 'Item' })).toBeFocused();
	await expect(suggestions).toHaveCount(0);
});

test('keeps everything typed when the name is taken, and offers to restore an archived one', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Pound cake' });
	const bananaId = addRecipe(db, person.householdId, { name: 'Banana bread', archived: true });
	const lemonId = addRecipe(db, person.householdId, {
		name: 'Lemon bars',
		steps: 'Mix.\nBake.',
		ingredients: [{ item: 'Lemon juice', amount: 0.5, unit: 'cup' }]
	});
	const jpeg = await makeJpeg(page, { width: 900, height: 900, hue: 50 });

	await open(page, `/recipes/${lemonId}/edit`);
	await expect(page.getByRole('heading', { name: 'Edit recipe' })).toBeVisible();
	await expect(ingredientRow(page, 1).getByLabel('Amount')).toHaveValue('1/2');
	await page.getByLabel('Name', { exact: true }).fill('pound cake');
	await page.getByLabel('Servings').fill('12');
	await page.getByLabel('Tags').fill('Dessert');
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 2), { amount: '3', item: 'Eggs', prepNote: 'beaten' });
	await page.getByLabel('Steps').fill('Mix.\nBake for 25 minutes.\nCool.');
	await photoInput(page).setInputFiles({ name: 'bars.jpg', mimeType: 'image/jpeg', buffer: jpeg });
	await expectPreview(page);

	await page.getByRole('button', { name: 'Save' }).click();
	const problem = page.getByRole('alert');
	await expect(problem).toHaveText('A recipe is already called pound cake.');
	await expect(problem).toBeFocused();
	await expect(page.getByRole('button', { name: 'Restore it' })).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/recipes/${lemonId}/edit$`));
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('pound cake');
	await expect(page.getByLabel('Servings')).toHaveValue('12');
	await expect(page.getByLabel('Tags')).toHaveValue('Dessert');
	await expect(ingredientRow(page, 2).getByLabel('Amount')).toHaveValue('3');
	await expect(ingredientRow(page, 2).getByRole('combobox', { name: 'Item' })).toHaveValue('Eggs');
	await expect(ingredientRow(page, 2).getByLabel('Prep note')).toHaveValue('beaten');
	await expect(page.getByLabel('Steps')).toHaveValue('Mix.\nBake for 25 minutes.\nCool.');
	await expect(page.getByRole('group', { name: 'Photo' }).locator('img')).toHaveAttribute(
		'src',
		/^data:image\/jpeg/
	);
	expect(db.prepare('select name, servings from dishes where id = ?').get(lemonId)).toEqual({
		name: 'Lemon bars',
		servings: 4
	});

	// An archived recipe's name is still taken, and it can be restored from here.
	await page.getByLabel('Name', { exact: true }).fill('banana bread');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(problem).toHaveText('An archived recipe is called banana bread.');
	await expect(problem).toBeFocused();
	await expect(page.getByLabel('Steps')).toHaveValue('Mix.\nBake for 25 minutes.\nCool.');

	// A new name saves everything that was kept.
	await page.getByLabel('Name', { exact: true }).fill('Lemon squares');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${lemonId}$`));
	await expect(page.getByRole('heading', { name: 'Lemon squares', level: 1 })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('12 servings');
	await expect(ingredients(page)).toHaveText(['1/2 cup Lemon juice', '3 Eggs, beaten']);
	await expect(steps(page)).toHaveText(['Mix.', 'Bake for 25 minutes.', 'Cool.']);
	await expect(page.getByRole('list', { name: 'Tags' })).toHaveText('Dessert');
	expect(await loadedWidth(page.locator('img.photo'))).toBe(900);

	// Back to the editor to take up the offer this time.
	await open(page, `/recipes/${lemonId}/edit`);
	await page.getByLabel('Name', { exact: true }).fill('Banana Bread');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(problem).toHaveText('An archived recipe is called Banana Bread.');
	// What was typed here is dropped, so it asks first, and staying restores nothing.
	page.once('dialog', (dialog) => {
		expect(dialog.message()).toBe('Leave without saving? What you typed will be lost.');
		void dialog.dismiss();
	});
	await page.getByRole('button', { name: 'Restore it' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${lemonId}/edit$`));
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Banana Bread');
	expect(
		db.prepare('select archived_at from dishes where id = ?').pluck().get(bananaId)
	).not.toBeNull();
	page.once('dialog', (dialog) => void dialog.accept());
	await page.getByRole('button', { name: 'Restore it' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${bananaId}$`));
	await expect(page.getByRole('heading', { name: 'Banana bread', level: 1 })).toBeVisible();
	await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
	expect(db.prepare('select archived_at from dishes where id = ?').pluck().get(bananaId)).toBeNull();
	expect(db.prepare('select name from dishes where id = ?').pluck().get(lemonId)).toBe(
		'Lemon squares'
	);
});

test('asks before restoring archived items a recipe names, restoring only those it asked about', async ({
	page,
	db,
	person
}) => {
	const archived = (name: string) => {
		const id = addItem(db, person.householdId, name);
		db.prepare('update items set archived_at = ? where id = ?').run(Date.now(), id);
		return id;
	};
	const cardamom = archived('Cardamom');
	const nutmeg = archived('Nutmeg');
	const archivedAt = (id: number) =>
		db.prepare('select archived_at from items where id = ?').pluck().get(id);
	const dishCount = () =>
		db.prepare('select count(*) from dishes where household_id = ?').pluck().get(person.householdId);
	const preview = page.getByRole('group', { name: 'Photo' }).locator('img');
	const jpeg = await makeJpeg(page, { width: 800, height: 600, hue: 30 });

	await open(page, '/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('Chai');
	await photoInput(page).setInputFiles({ name: 'chai.jpg', mimeType: 'image/jpeg', buffer: jpeg });
	await expectPreview(page);
	await page.getByLabel('Servings').fill('2');
	await fillIngredient(ingredientRow(page, 1), { amount: '4', item: 'cardamom', prepNote: 'crushed' });
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 2), { amount: '2', unit: 'cups', item: 'Milk' });
	await page.getByLabel('Steps').fill('Simmer.\nStrain.');

	// Saving names the item, and changes nothing until it's restored.
	await page.getByRole('button', { name: 'Save' }).click();
	const problem = page.getByRole('alert');
	await expect(problem).toHaveText('Cardamom is archived. Restore it and save the recipe?');
	await expect(problem).toBeFocused();
	await expect(page).toHaveURL(/\/recipes\/new$/);
	expect(archivedAt(cardamom)).not.toBeNull();
	expect(dishCount()).toBe(0);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chai');
	await expect(ingredientRow(page, 1).getByRole('combobox', { name: 'Item' })).toHaveValue(
		'cardamom'
	);
	await expect(preview).toHaveAttribute('src', /^data:image\/jpeg/);

	// Another archived item typed after the question isn't restored without being named. Saving
	// again names both, and still changes nothing.
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 3), { amount: '1', item: 'nutmeg', prepNote: 'grated' });
	await page.getByRole('button', { name: 'Restore and save' }).click();
	await expect(problem).toHaveText(
		'Cardamom and Nutmeg are archived. Restore them and save the recipe?'
	);
	await expect(problem).toBeFocused();
	await expect(page).toHaveURL(/\/recipes\/new$/);
	expect(archivedAt(cardamom)).not.toBeNull();
	expect(archivedAt(nutmeg)).not.toBeNull();
	expect(dishCount()).toBe(0);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chai');
	await expect(ingredientRow(page, 3).getByRole('combobox', { name: 'Item' })).toHaveValue(
		'nutmeg'
	);
	await expect(preview).toHaveAttribute('src', /^data:image\/jpeg/);

	await page.getByRole('button', { name: 'Restore and save' }).click();
	await expect(page).toHaveURL(/\/recipes\/\d+$/);
	await expect(page.getByRole('heading', { name: 'Chai', level: 1 })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('2 servings');
	await expect(ingredients(page)).toHaveText([
		'4 Cardamom, crushed',
		'2 cups Milk',
		'1 Nutmeg, grated'
	]);
	await expect(steps(page)).toHaveText(['Simmer.', 'Strain.']);
	expect(await loadedWidth(page.locator('img.photo'))).toBe(800);
	expect(archivedAt(cardamom)).toBeNull();
	expect(archivedAt(nutmeg)).toBeNull();

	// Restored, the add bar suggests it again.
	await open(page, '/groceries');
	const add = page.getByRole('form', { name: 'Add to the list' });
	await add.getByRole('combobox', { name: 'Item' }).fill('carda');
	await expect(page.getByRole('option', { name: 'Cardamom' })).toBeVisible();
});

test('shows every problem beside its field at once, and focuses the first (MEA-207)', async ({
	page,
	db,
	person
}) => {
	const dishCount = () =>
		db.prepare('select count(*) from dishes where household_id = ?').pluck().get(person.householdId);
	await open(page, '/recipes/new');
	const name = page.getByLabel('Name', { exact: true });
	const tags = page.getByLabel('Tags');
	const item = (row: number) => ingredientRow(page, row).getByRole('combobox', { name: 'Item' });
	const amount = (row: number) => ingredientRow(page, row).getByLabel('Amount', { exact: true });

	// Blank once trimmed, so the browser lets it through and the server refuses it.
	await name.fill('   ');
	await tags.fill(Array.from({ length: 11 }, (_, i) => `Tag ${i}`).join(', '));
	await fillIngredient(ingredientRow(page, 1), { amount: '2-3', unit: 'cloves', item: 'Garlic' });
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 2), { amount: '1', unit: 'cup', item: '' });
	await page.getByRole('button', { name: 'Save' }).click();

	// Each problem shows under its field, which is marked invalid and described by it, and the
	// first one has focus. Nothing shows above the form, and nothing is saved.
	await expect(name).toBeFocused();
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await expect(name).toHaveAccessibleDescription('Enter a recipe name');
	await expect(tags).toHaveAttribute('aria-invalid', 'true');
	await expect(tags).toHaveAccessibleDescription(
		'Use 10 tags or fewer Separate them with commas, like Dinner, Quick.'
	);
	const range = 'Ingredient 1: enter one amount, and put a range like 2 to 3 in the prep note';
	await expect(amount(1)).toHaveAttribute('aria-invalid', 'true');
	await expect(amount(1)).toHaveAccessibleDescription(range);
	await expect(ingredientRow(page, 1).getByText(range)).toBeVisible();
	await expect(item(2)).toHaveAttribute('aria-invalid', 'true');
	await expect(item(2)).toHaveAccessibleDescription('Ingredient 2 needs an item');
	await expect(ingredientRow(page, 2).getByText('Ingredient 2 needs an item')).toBeVisible();
	for (const field of [
		page.getByLabel('Servings'),
		item(1),
		ingredientRow(page, 1).getByLabel('Unit', { exact: true }),
		amount(2),
		page.getByLabel('Steps')
	]) {
		await expect(field).not.toHaveAttribute('aria-invalid');
	}
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page).toHaveURL(/\/recipes\/new$/);
	expect(dishCount()).toBe(0);

	// A row's problems move with it, and go when it's removed.
	await page.getByRole('button', { name: 'Move ingredient 2 up' }).click();
	await expect(item(1)).toHaveAccessibleDescription('Ingredient 2 needs an item');
	await expect(amount(2)).toHaveAccessibleDescription(range);
	await page.getByRole('button', { name: 'Remove ingredient 1' }).click();
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await expect(item(2)).not.toHaveAttribute('aria-invalid');
	await expect(ingredientRow(page, 2).locator('.field-problem')).toHaveCount(0);

	// Saving again checks everything again: what's fixed is no longer marked, and focus goes to
	// the first problem left.
	await name.fill('Garlic bread');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(tags).toBeFocused();
	await expect(name).not.toHaveAttribute('aria-invalid');
	await expect(name).toHaveAccessibleDescription('');
	await expect(amount(1)).toHaveAccessibleDescription(range);
	expect(dishCount()).toBe(0);

	await tags.fill('Bread');
	await amount(1).fill('2');
	await ingredientRow(page, 1).getByLabel('Prep note', { exact: true }).fill('2 to 3, minced');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/recipes\/\d+$/);
	await expect(page.getByRole('heading', { name: 'Garlic bread', level: 1 })).toBeVisible();
	await expect(ingredients(page)).toHaveText(['2 cloves Garlic, 2 to 3, minced']);
});

test('says which row Remove took out, keeping focus on the Remove in its place (MEA-155)', async ({
	page,
	person: _
}) => {
	const remove = (row: string) => page.getByRole('button', { name: `Remove ${row}`, exact: true });
	const item = (row: number) => ingredientRow(page, row).getByRole('combobox', { name: 'Item' });
	await open(page, '/recipes/new');
	await fillIngredient(ingredientRow(page, 1), { amount: '1', unit: 'lb', item: 'Ground beef' });
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await fillIngredient(ingredientRow(page, 2), { item: 'Onion', prepNote: 'diced' });
	// A section, which brings a blank row, and a second blank row.
	await page.getByRole('button', { name: 'Add section' }).click();
	await sectionRow(page, 1).getByLabel('Heading').fill('For the sauce');
	await page.getByRole('button', { name: 'Add ingredient' }).click();

	// The status is there before anything is removed, so a screen reader announces what it says.
	// Each time, its words are put in as new text, which a screen reader announces even when they
	// are the words it had.
	const status = page.getByRole('status');
	await expect(status).toHaveText('');
	const said = await status.evaluateHandle((element) => {
		const texts: string[] = [];
		new MutationObserver((records) => {
			for (const record of records) {
				for (const node of record.addedNodes) texts.push(node.textContent ?? '');
			}
		}).observe(element, { childList: true, subtree: true });
		return texts;
	});

	// The next row's Remove takes the removed row's number, and the focus.
	await remove('ingredient 1').click();
	await expect(status).toHaveText('Removed ingredient 1, Ground beef');
	await expect(remove('ingredient 1')).toBeFocused();
	await expect(item(1)).toHaveValue('Onion');
	await remove('section 1').click();
	await expect(status).toHaveText('Removed section 1, For the sauce');
	await expect(remove('ingredient 2')).toBeFocused();

	// Pressed again and again, Remove says each row it takes, blank ones by their number. The last
	// row's gives focus to the row before, and with no rows left, to Add ingredient.
	await page.keyboard.press('Enter');
	await expect(status).toHaveText('Removed ingredient 2');
	await expect(remove('ingredient 2')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(remove('ingredient 1')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(status).toHaveText('Removed ingredient 1, Onion');
	await expect(page.getByRole('button', { name: 'Add ingredient' })).toBeFocused();
	await expect.poll(() => said.jsonValue()).toEqual([
		'Removed ingredient 1, Ground beef',
		'Removed section 1, For the sauce',
		'Removed ingredient 2',
		'Removed ingredient 2',
		'Removed ingredient 1, Onion'
	]);
});

test('asks before leaving the editor with changes, and leaves it behind once saved', async ({
	page,
	person: _
}) => {
	const name = page.getByLabel('Name', { exact: true });
	const tab = (label: string) => page.getByRole('navigation', { name: 'Main' }).getByText(label);
	await open(page, '/recipes');
	await page.getByRole('link', { name: 'New recipe' }).click();
	await expect(name).toBeVisible();
	// Nothing typed yet, so nothing to ask. Blank rows and an empty heading aren't typing.
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await page.getByRole('button', { name: 'Add section' }).click();
	await tab('Groceries').click();
	await expect(page).toHaveURL(/\/groceries$/);
	await page.goBack();
	await expect(name).toHaveValue('');

	await name.fill('Ricotta toast');
	await page.getByLabel('Steps').fill('Toast the bread.\nSpread the ricotta.');
	const questions: string[] = [];
	const stay = (dialog: Dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	};
	page.on('dialog', stay);
	await tab('Groceries').click();
	await expect.poll(() => questions).toEqual(['Leave without saving? What you typed will be lost.']);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect.poll(() => questions).toHaveLength(2);
	await expect(page).toHaveURL(/\/recipes\/new$/);
	await expect(name).toHaveValue('Ricotta toast');
	await expect(page.getByLabel('Steps')).toHaveValue('Toast the bread.\nSpread the ricotta.');
	page.off('dialog', stay);

	// Saving doesn't ask, and Back from the new recipe goes to the list, not the editor.
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Ricotta toast', level: 1 })).toBeVisible();
	expect(questions).toHaveLength(2);
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(page.getByRole('heading', { name: 'Recipes', level: 1 })).toBeVisible();
});

test('goes back to the recipe after saving an edit, so Back leaves it in one step', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Omelet/ }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Cheese omelet');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Cheese omelet', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=5$`));
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(page.getByRole('link', { name: /^Cheese omelet/ })).toBeVisible();
});

test('goes back to the recipe on Cancel, at its servings, so Back leaves it in one step', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Omelet/ }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}/edit\\?servings=5$`));
	// With changes, it asks first.
	await page.getByLabel('Name', { exact: true }).fill('Cheese omelet');
	page.once('dialog', (dialog) => {
		expect(dialog.message()).toBe('Leave without saving? What you typed will be lost.');
		void dialog.accept();
	});
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Omelet', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=5$`));
	await expect(page.getByRole('status')).toHaveText('5 servings');
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(page.getByRole('heading', { name: 'Recipes', level: 1 })).toBeVisible();
});

test('goes back to Recipes on Cancel from a new recipe, keeping its search', async ({
	page,
	person: _
}) => {
	await open(page, '/groceries');
	await page.getByRole('navigation', { name: 'Main' }).getByText('Recipes').click();
	const search = page.getByLabel('Search recipes');
	await search.fill('pie');
	await search.press('Enter');
	await expect(page).toHaveURL(/\/recipes\?q=pie&sort=name$/);
	await page.getByRole('link', { name: 'New recipe' }).click();
	await expect(page.getByRole('heading', { name: 'New recipe', level: 1 })).toBeVisible();
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/recipes\?q=pie&sort=name$/);
	await expect(search).toHaveValue('pie');
	await page.goBack();
	await expect(page).toHaveURL(/\/groceries$/);
});

test("puts the recipe in the editor's place on Cancel when it was opened elsewhere", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	await page.goto('/recipes');
	// Opened from its address, with the servings Edit passes on.
	await open(page, `/recipes/${dishId}/edit?servings=6`);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=6$`));
	await expect(page.getByRole('status')).toHaveText('6 servings');
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
});

test('shows what was saved after tapping Cancel and staying', async ({ page, db, person }) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	// With its servings in the address, as from a dinner, the recipe is where Cancel goes.
	await open(page, `/recipes/${dishId}?servings=4`);
	await page.getByRole('link', { name: 'Edit' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Cheese omelet');
	const questions: string[] = [];
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect.poll(() => questions).toHaveLength(1);
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}/edit\\?servings=4$`));
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=4$`));
	await expect(page.getByRole('heading', { name: 'Cheese omelet', level: 1 })).toBeVisible();
});

test('opens the editor from Edit beside the name, at the servings shown (MEA-285)', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, {
		name: 'Omelet',
		servings: 2,
		steps: 'Whisk.'
	});
	const plainId = addRecipe(db, person.householdId, { name: 'Shrimp boil' });
	const edit = page.getByRole('link', { name: 'Edit', exact: true });
	const editor = page.getByRole('heading', { name: 'Edit recipe', level: 1 });

	// The page's only Edit, at the right of the name, passing on the servings shown.
	await open(page, `/recipes/${dishId}`);
	await expect(edit).toHaveCount(1);
	const name = (await page.getByRole('heading', { name: 'Omelet', level: 1 }).boundingBox())!;
	const button = (await edit.boundingBox())!;
	expect(button.x).toBeGreaterThanOrEqual(name.x + name.width);
	expect(button.y).toBeLessThan(name.y + name.height);
	expect(button.y + button.height).toBeGreaterThan(name.y);
	await page.getByRole('button', { name: 'More servings' }).click();
	await edit.click();
	await expect(editor).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}/edit\\?servings=3$`));

	// With no recipe yet there's no servings control, so it passes none. It's still the only Edit,
	// since the "No recipe yet." card has no button of its own.
	await open(page, `/recipes/${plainId}`);
	await expect(page.getByText('No recipe yet.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'More servings' })).toHaveCount(0);
	await expect(edit).toHaveCount(1);
	await edit.click();
	await expect(editor).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${plainId}/edit$`));
});

test('imports a link into the editor, filling in empty fields and replacing only what is chosen', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, {
		name: 'Pancakes',
		prepMinutes: 10,
		steps: 'Mix.\nFry.',
		notes: 'Family favorite',
		tags: ['Breakfast'],
		ingredients: [{ item: 'Flour', amount: 2, unit: 'cup' }]
	});
	// The page has no prep time.
	await answerEditImport(page, dishId, {
		name: 'Buttermilk pancakes',
		servings: '6',
		cookMinutes: '15',
		steps: 'Whisk.\nFry.',
		calories: '300'
	});
	await open(page, `/recipes/${dishId}/edit`);
	await expect(page.getByLabel('Link', { exact: true })).toHaveAccessibleDescription(
		"Paste a recipe's web address to update the recipe below. You choose what it replaces."
	);
	// Typed and not saved, so the import compares the page with it.
	await page.getByLabel('Name', { exact: true }).fill('Fluffy pancakes');
	await importLink(page);

	const review = importReview(page);
	await expect(review.getByRole('definition')).toHaveText(['15', LINK, '300']);
	await expect(review.getByRole('term')).toHaveText(['Cook (min)', 'Source', 'Calories']);
	// The rest is kept unless it's chosen.
	await expect(review.getByRole('group')).toHaveCount(3);
	const name = review.getByRole('group', { name: 'Name' });
	await expect(name.getByRole('radio', { name: 'Keep: Fluffy pancakes' })).toBeChecked();
	await expect(
		name.getByRole('radio', { name: 'Replace with: Buttermilk pancakes' })
	).not.toBeChecked();
	const servings = review.getByRole('group', { name: 'Servings' });
	await expect(servings.getByRole('radio', { name: 'Keep: 4' })).toBeChecked();
	await servings.getByRole('radio', { name: 'Replace with: 6' }).check();
	// The steps are one choice.
	const steps = review.getByRole('group', { name: 'Steps' });
	await expect(steps.getByRole('radio')).toHaveCount(2);
	await steps.getByRole('radio', { name: 'Replace with: Whisk. Fry.' }).check();
	await review.getByRole('button', { name: 'Apply' }).click();
	await expect(review).toBeHidden();

	await expect(page.getByText(FILLED)).toBeVisible();
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Fluffy pancakes');
	await expect(page.getByLabel('Servings')).toHaveValue('6');
	await expect(page.getByLabel('Prep (min)')).toHaveValue('10');
	await expect(page.getByLabel('Cook (min)')).toHaveValue('15');
	await expect(page.getByLabel('Steps')).toHaveValue('Whisk.\nFry.');
	await expect(page.getByLabel('Source')).toHaveValue(LINK);
	await expect(page.getByLabel('Calories')).toHaveValue('300');
	await expect(page.getByLabel('Protein (g)')).toHaveValue('');
	await expect(page.getByLabel('Tags', { exact: true })).toHaveValue('Breakfast');
	await expect(page.getByLabel('Notes', { exact: true })).toHaveValue('Family favorite');
	await expect(ingredientRow(page, 1).getByRole('combobox', { name: 'Item' })).toHaveValue('Flour');
	// Nothing is saved until Save, which saves over the recipe rather than adding one.
	const saved = db.prepare(
		`select id, name, servings, prep_minutes as prep, cook_minutes as cook, calories
		from dishes where household_id = ?`
	);
	expect(saved.all(person.householdId)).toEqual([
		{ id: dishId, name: 'Pancakes', servings: 4, prep: 10, cook: null, calories: null }
	]);
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Fluffy pancakes', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
	expect(saved.all(person.householdId)).toEqual([
		{ id: dishId, name: 'Fluffy pancakes', servings: 6, prep: 10, cook: 15, calories: 300 }
	]);
	await expect(page.getByText('Family favorite')).toBeVisible();
});

test("matches a page's ingredients by item, keeping the recipe's order and sections", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, {
		name: 'Shortcake',
		ingredients: [
			{ item: 'Flour', amount: 2, unit: 'cup' },
			{ item: 'Sugar', amount: 1, unit: 'cup', section: 'Batter' },
			{ item: 'Egg', amount: 2, section: 'Batter' },
			{ item: 'Sugar', amount: 2, unit: 'tbsp', section: 'Topping' },
			{ item: 'Butter', amount: 1, unit: 'tbsp', section: 'Topping' }
		]
	});
	await answerEditImport(page, dishId, {
		rows: [
			importedIngredient('2', 'cups', 'flour'),
			importedIngredient('3/4', 'cup', 'sugar'),
			importedIngredient('1', 'tbsp', 'sugar'),
			importedIngredient('3', '', 'egg'),
			importedIngredient('1', 'tbsp', 'butter', 'softened'),
			importedIngredient('1', 'cup', 'milk'),
			importedIngredient('1', 'tsp', 'vanilla')
		]
	});
	await open(page, `/recipes/${dishId}/edit`);
	await importLink(page);
	const review = importReview(page);

	// The flour is already there.
	await expect(review.getByText(/flour/i)).toHaveCount(0);
	// The recipe has sugar twice, so each of the page's is matched by hand, starting at Skip, and
	// each of the recipe's can be replaced by one of them.
	const sugar = review.getByRole('group', { name: '3/4 cup sugar' });
	const moreSugar = review.getByRole('group', { name: '1 tbsp sugar' });
	// Skip, a Replace for each of the recipe's, and Add.
	await expect(sugar.getByRole('radio')).toHaveCount(4);
	await expect(sugar.getByRole('radio', { name: 'Skip' })).toBeChecked();
	await expect(moreSugar.getByRole('radio', { name: 'Skip' })).toBeChecked();
	await sugar.getByRole('radio', { name: 'Replace ingredient 2: 1 cup Sugar' }).check();
	await expect(
		moreSugar.getByRole('radio', { name: 'Replace ingredient 2: 1 cup Sugar' })
	).toBeDisabled();
	await expect(
		moreSugar.getByRole('radio', { name: 'Replace ingredient 4: 2 tbsp Sugar' })
	).toBeEnabled();
	await expect(moreSugar.getByRole('radio', { name: 'Add as a new ingredient' })).toBeEnabled();
	// The egg and butter are matched by item, and replaced only when chosen.
	const egg = review.getByRole('group', { name: 'Egg' });
	await expect(egg.getByRole('radio', { name: 'Keep: 2 Egg' })).toBeChecked();
	await egg.getByRole('radio', { name: 'Replace with: 3 Egg' }).check();
	const butter = review.getByRole('group', { name: 'Butter' });
	await expect(butter.getByRole('radio', { name: 'Keep: 1 tbsp Butter' })).toBeChecked();
	await expect(
		butter.getByRole('radio', { name: 'Replace with: 1 tbsp Butter, softened' })
	).not.toBeChecked();
	// New ones are added only when ticked.
	const milk = review.getByRole('checkbox', { name: 'Add 1 cup milk' });
	await expect(milk).not.toBeChecked();
	await expect(review.getByRole('checkbox', { name: 'Add 1 tsp vanilla' })).not.toBeChecked();
	await milk.check();
	await review.getByRole('button', { name: 'Apply' }).click();
	await expect(review).toBeHidden();

	// Replaced in place, with the recipe's items, and the milk added at the end, after a blank
	// heading that keeps it out of the Topping section.
	const row = (number: number) => {
		const fields = ingredientRow(page, number);
		return [
			fields.getByLabel('Amount', { exact: true }),
			fields.getByLabel('Unit', { exact: true }),
			fields.getByRole('combobox', { name: 'Item', exact: true }),
			fields.getByLabel('Prep note', { exact: true })
		];
	};
	const expectRow = async (number: number, values: string[]) => {
		for (const [at, field] of row(number).entries()) await expect(field).toHaveValue(values[at]!);
	};
	await expectRow(1, ['2', 'cup', 'Flour', '']);
	await expect(sectionRow(page, 1).getByLabel('Heading')).toHaveValue('Batter');
	await expectRow(2, ['3/4', 'cup', 'Sugar', '']);
	await expectRow(3, ['3', '', 'Egg', '']);
	await expect(sectionRow(page, 2).getByLabel('Heading')).toHaveValue('Topping');
	await expectRow(4, ['2', 'tbsp', 'Sugar', '']);
	await expectRow(5, ['1', 'tbsp', 'Butter', '']);
	await expect(sectionRow(page, 3).getByLabel('Heading')).toHaveValue('');
	await expectRow(6, ['1', 'cup', 'milk', '']);
	await expect(ingredientRow(page, 7)).toHaveCount(0);

	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Shortcake', level: 1 })).toBeVisible();
	await expect(ingredients(page)).toHaveText([
		'2 cups Flour',
		'3/4 cup Sugar',
		'3 Egg',
		'2 tbsp Sugar',
		'1 tbsp Butter',
		'1 cup milk'
	]);
	const sections = db.prepare(
		'select section from dish_ingredients where dish_id = ? order by position'
	);
	expect(sections.pluck().all(dishId)).toEqual([
		null,
		'Batter',
		'Batter',
		'Topping',
		'Topping',
		null
	]);
});

test('leaves the editor as it was when an import fails or its review is cancelled', async ({
	page,
	baseURL,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Pancakes', steps: 'Mix.\nFry.' });
	const name = page.getByLabel('Name', { exact: true });
	const cook = page.getByLabel('Cook (min)');
	await open(page, `/recipes/${dishId}/edit`);
	await name.fill('Fluffy pancakes');

	// The server refuses its own address, as a page that can't be opened.
	await page.getByLabel('Link', { exact: true }).fill(`${baseURL}/recipes`);
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText(
		"Couldn't open that page. Check the link and try again."
	);
	await expect(name).toHaveValue('Fluffy pancakes');
	await expect(page.getByLabel('Source')).toHaveValue('');

	await answerEditImport(page, dishId, { name: 'Buttermilk pancakes', cookMinutes: '15' });
	await importLink(page);
	const review = importReview(page);
	const reviewName = review.getByRole('group', { name: 'Name' });
	await reviewName.getByRole('radio', { name: /^Replace/ }).check();
	await review.getByRole('button', { name: 'Cancel' }).click();
	await expect(review).toBeHidden();
	await expect(name).toHaveValue('Fluffy pancakes');
	await expect(cook).toHaveValue('');
	await expect(page.getByLabel('Source')).toHaveValue('');
	await expect(page.getByText(FILLED)).toHaveCount(0);

	// Importing again starts afresh, and Escape closes it the same way.
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(reviewName.getByRole('radio', { name: 'Keep: Fluffy pancakes' })).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(review).toBeHidden();
	await expect(cook).toHaveValue('');

	// Applied and not saved, Cancel asks first, and the recipe stays as it was saved.
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await review.getByRole('button', { name: 'Apply' }).click();
	await expect(cook).toHaveValue('15');
	page.once('dialog', (dialog) => {
		expect(dialog.message()).toBe(LEAVE);
		void dialog.accept();
	});
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Pancakes', level: 1 })).toBeVisible();
	expect(db.prepare('select cook_minutes, source from dishes where id = ?').get(dishId)).toEqual({
		cook_minutes: null,
		source: null
	});
});

test('says when a page has nothing the recipe lacks, and applies only once something is chosen', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Pancakes', prepMinutes: 10 });
	db.prepare('update dishes set source = ? where id = ?').run(LINK, dishId);
	await answerEditImport(page, dishId, { name: 'Pancakes', servings: '4', prepMinutes: '10' });
	await open(page, `/recipes/${dishId}/edit`);
	await importLink(page);
	await expect(
		page.getByText('Nothing to change. The recipe already matches the page.')
	).toBeVisible();
	await expect(importReview(page)).toBeHidden();

	// A later answer takes the place of the first.
	await answerEditImport(page, dishId, { name: 'Buttermilk pancakes' });
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	const review = importReview(page);
	const apply = review.getByRole('button', { name: 'Apply' });
	await expect(apply).toBeDisabled();
	await review.getByRole('radio', { name: 'Replace with: Buttermilk pancakes' }).check();
	await expect(apply).toBeEnabled();
	await apply.click();
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Buttermilk pancakes');
	await expect(page.getByText(FILLED)).toBeVisible();
	await expect(page.getByText('Nothing to change', { exact: false })).toHaveCount(0);
});

test('marks a recipe tried from its page, shown as a badge on its card', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', tags: ['Breakfast'] });
	addRecipe(db, person.householdId, { name: 'Pancakes' });
	const tried = () => db.prepare('select tried from dishes where id = ?').pluck().get(dishId);
	const badges = page.locator('.recipes .badge', { hasText: /^Tried$/ });
	// The line under the recipe's name, with no rating to show.
	const summary = page.locator('.summary');

	await open(page, `/recipes/${dishId}`);
	const box = page.getByRole('checkbox', { name: 'Tried it' });
	await expect(box).not.toBeChecked();
	await expect(summary).toHaveCount(0);
	// Saved on tap, with no Save button, and then the line under the name says so.
	await box.check();
	await expect.poll(tried).toBe(1);
	await expect(summary).toHaveText('Tried');
	await page.reload();
	await expect(box).toBeChecked();
	await expect(summary).toHaveText('Tried');
	// Left out of the printed recipe.
	await page.emulateMedia({ media: 'print' });
	await expect(box).toBeHidden();
	await expect(summary).toBeHidden();
	await page.emulateMedia({ media: 'screen' });

	await page.goto('/recipes');
	await expect(badges).toHaveCount(1);
	await expect(page.getByRole('link', { name: /^Omelet/ })).toContainText('Tried');

	await open(page, `/recipes/${dishId}`);
	await box.uncheck();
	await expect.poll(tried).toBe(0);
	await expect(summary).toHaveCount(0);
	await page.goto('/recipes');
	await expect(badges).toHaveCount(0);

	// The same on an archived recipe and on Show archived.
	db.prepare('update dishes set archived_at = ? where id = ?').run(Date.now(), dishId);
	await open(page, `/recipes/${dishId}`);
	await box.check();
	await expect.poll(tried).toBe(1);
	await page.goto('/recipes?archived=1');
	await expect(page.getByRole('link', { name: /^Omelet/ })).toContainText('Tried');
});

/**
 * Checks the household's average as it's shown under the recipe's name and under Everyone in
 * Ratings, or that neither shows while nobody has rated. Screen readers hear it in words instead
 * (MEA-175).
 */
async function expectAverage(page: Page, shown: string | null) {
	const averages = page.locator('.summary, .everyone').locator('.average [aria-hidden="true"]');
	if (shown === null) await expect(averages).toHaveCount(0);
	else await expect(averages).toHaveText([shown, shown]);
}

test("rates a recipe from its page, shown with the household's average on its card", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet' });
	addRecipe(db, person.householdId, { name: 'Pancakes' });
	const card = page.getByRole('link', { name: /^Omelet/ });
	const cardRating = page.locator('.recipes .rating');
	const fourStars = page.getByRole('button', { name: '4 stars' });

	await open(page, `/recipes/${dishId}`);
	await expectAverage(page, null);
	// Saved on tap, with no Save button.
	await fourStars.click();
	await expectAverage(page, '★ 4 (1)');
	for (const place of ['.summary', '.everyone']) {
		await expect(page.locator(`${place} .average`)).toMatchAriaSnapshot(
			'- text: Rated 4 by 1 person'
		);
	}
	await expect(fourStars).toHaveAttribute('aria-pressed', 'true');
	await page.reload();
	await expectAverage(page, '★ 4 (1)');
	// Rating doesn't change Tried it.
	await expect(page.getByRole('checkbox', { name: 'Tried it' })).not.toBeChecked();
	// Left out of the printed recipe.
	await page.emulateMedia({ media: 'print' });
	await expect(fourStars).toBeHidden();
	await expect(page.locator('.summary')).toBeHidden();
	await expect(page.locator('.everyone')).toBeHidden();
	await page.emulateMedia({ media: 'screen' });

	// In the upper right corner of the rated recipe's card only, which screen readers name with the
	// rating in words (MEA-175).
	await page.goto('/recipes');
	await expect(cardRating).toHaveCount(1);
	await expect(card.locator('.rating [aria-hidden="true"]')).toHaveText('★ 4 (1)');
	await expect(card).toHaveAccessibleName('Omelet Rated 4 by 1 person');
	const cardBox = await card.boundingBox();
	const ratingBox = await cardRating.boundingBox();
	expect(cardBox && ratingBox).toBeTruthy();
	if (cardBox && ratingBox) {
		expect(ratingBox.y + ratingBox.height).toBeLessThan(cardBox.y + cardBox.height / 2);
		expect(ratingBox.x + ratingBox.width).toBeGreaterThan(cardBox.x + cardBox.width - 2);
	}

	// Tapping the current star again clears it from both pages.
	await open(page, `/recipes/${dishId}`);
	await fourStars.click();
	await expectAverage(page, null);
	await expect(fourStars).toHaveAttribute('aria-pressed', 'false');
	await page.goto('/recipes');
	await expect(card).toBeVisible();
	await expect(cardRating).toHaveCount(0);
});

/**
 * Taps the star twice before the page hears back, as with a double tap or on a slow phone
 * connection: the server saves both taps before the page gets either answer.
 */
async function tapTwiceUnanswered(page: Page, star: Locator) {
	let answered = 0;
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(
		(url) => url.search === '?/rate',
		async (route) => {
			const response = await route.fetch();
			answered += 1;
			await released;
			await route.fulfill({ response });
		}
	);
	await star.click();
	await star.click();
	await expect.poll(() => answered).toBe(2);
	release();
}

test('keeps what a star did when it is tapped again before the page shows it (MEA-86)', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet' });
	const ownStars = () =>
		db.prepare('select stars from dish_ratings where dish_id = ?').pluck().get(dishId);
	const fourStars = page.getByRole('button', { name: '4 stars' });

	// Shown unrated, both taps set 4 stars.
	await open(page, `/recipes/${dishId}`);
	await tapTwiceUnanswered(page, fourStars);
	expect(ownStars()).toBe(4);
	await expectAverage(page, '★ 4 (1)');
	await expect(fourStars).toHaveAttribute('aria-pressed', 'true');

	// Shown as yours, both taps clear them.
	await open(page, `/recipes/${dishId}`);
	await tapTwiceUnanswered(page, fourStars);
	expect(ownStars()).toBeUndefined();
	await expectAverage(page, null);
	await expect(fourStars).toHaveAttribute('aria-pressed', 'false');
});

test('lists who rated a recipe, with a removed member as Former member', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet' });
	const unratedId = addRecipe(db, person.householdId, { name: 'Pancakes' });
	// You're Person 1 or the like, named by your first name (6.1).
	const you = 'Person';
	const addMember = db.prepare(
		'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
	);
	function member(name: string): number {
		const tag = `${name}-${person.userId}`;
		return Number(
			addMember.run(person.householdId, tag, `${tag}@example.com`, name).lastInsertRowid
		);
	}
	const rate = db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)'
	);
	rate.run(person.householdId, dishId, member('Robin'), 5);
	const quinn = member('Quinn');
	rate.run(person.householdId, dishId, quinn, 3);
	// Removing a member, as the Household page does, keeps their rating without them: who rated is
	// emptied first, since the database refuses to delete a member a rating still names (4.5).
	db.prepare('update dish_ratings set user_id = null where user_id = ?').run(quinn);
	db.prepare('delete from users where id = ?').run(quinn);

	// Under Everyone in the Ratings card, named for what it adds to the card's heading.
	const ratingsCard = section(page, 'Ratings');
	const list = ratingsCard.getByRole('list', { name: 'Who rated' });
	const ratings = list.getByRole('listitem');
	const fourStars = page.getByRole('button', { name: '4 stars' });

	// While nobody has rated, the card has no Everyone.
	await open(page, `/recipes/${unratedId}`);
	await expect(page.getByRole('heading', { name: 'Pancakes' })).toBeVisible();
	await expect(ratingsCard).toContainText('Your rating');
	await expect(ratingsCard).not.toContainText('Everyone');
	await expect(list).toHaveCount(0);

	await open(page, `/recipes/${dishId}`);
	await expectAverage(page, '★ 4 (2)');
	await expect(ratings).toHaveText(['Robin ★★★★★', 'Former member ★★★☆☆']);
	await expect(ratings.first().getByRole('img')).toHaveAccessibleName('5 stars');
	expect(await page.content()).not.toContain('Quinn');

	// Adding, changing and clearing your stars updates the list right away, and nobody else's.
	await fourStars.click();
	await expect(ratings).toHaveText([`${you} ★★★★☆`, 'Robin ★★★★★', 'Former member ★★★☆☆']);
	await expectAverage(page, '★ 4 (3)');
	await page.getByRole('button', { name: '2 stars' }).click();
	await expect(ratings).toHaveText([`${you} ★★☆☆☆`, 'Robin ★★★★★', 'Former member ★★★☆☆']);
	await page.getByRole('button', { name: '2 stars' }).click();
	await expect(ratings).toHaveText(['Robin ★★★★★', 'Former member ★★★☆☆']);
	await expectAverage(page, '★ 4 (2)');

	// Recipe help tells people where Tried it, the stars and this list are.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Recipe' })).toContainText(
		"Ratings, after the recipe, has Tried it and your stars, which save as soon as you tap them. Tap your star again to clear it. Everyone's ratings are listed under yours."
	);
	await page.keyboard.press('Escape');

	// Left out of the printed recipe.
	await page.emulateMedia({ media: 'print' });
	await expect(list).toBeHidden();
	await page.emulateMedia({ media: 'screen' });

	// The same on an archived recipe.
	db.prepare('update dishes set archived_at = ? where id = ?').run(Date.now(), dishId);
	await open(page, `/recipes/${dishId}`);
	await page.getByRole('button', { name: '1 star' }).click();
	await expect(ratings).toHaveText([`${you} ★☆☆☆☆`, 'Robin ★★★★★', 'Former member ★★★☆☆']);

	// The card on Recipes shows only the household's average.
	await page.goto('/recipes?archived=1');
	const card = page.getByRole('link', { name: /^Omelet/ });
	await expect(card.locator('.rating [aria-hidden="true"]')).toHaveText('★ 3 (3)');
	await expect(card).not.toContainText('Robin');
});

/** The scaling test recipe at 3 servings: in the address, on the control and in its amounts. */
async function expectThreeServings(page: Page, dishId: number) {
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=3$`));
	await expect(page.getByRole('status')).toHaveText('3 servings');
	await expect(ingredients(page).nth(6)).toHaveText('3 cloves Garlic');
	await expect(ingredients(page).nth(7)).toHaveText('1 1/2 Eggs');
}

test('keeps the servings shown when marking a recipe tried and rating it', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	const tried = () => db.prepare('select tried from dishes where id = ?').pluck().get(dishId);
	const box = page.getByRole('checkbox', { name: 'Tried it' });
	const fourStars = page.getByRole('button', { name: '4 stars' });
	const twoStars = page.getByRole('button', { name: '2 stars' });

	await open(page, `/recipes/${dishId}`);
	await page.getByRole('button', { name: 'More servings' }).click();
	await expectThreeServings(page, dishId);

	await box.check();
	await expect.poll(tried).toBe(1);
	await expectThreeServings(page, dishId);
	await box.uncheck();
	await expect.poll(tried).toBe(0);
	await expectThreeServings(page, dishId);

	// Adding, changing and clearing your stars.
	await fourStars.click();
	await expectAverage(page, '★ 4 (1)');
	await expectThreeServings(page, dishId);
	await twoStars.click();
	await expectAverage(page, '★ 2 (1)');
	await expect(twoStars).toHaveAttribute('aria-pressed', 'true');
	await expectThreeServings(page, dishId);
	await twoStars.click();
	await expectAverage(page, null);
	await expectThreeServings(page, dishId);
});

test("keeps the servings shown when Tried it or a star isn't saved", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	const alert = page.getByRole('alert');

	await open(page, `/recipes/${dishId}`);
	await page.getByRole('button', { name: 'More servings' }).click();
	await expectThreeServings(page, dishId);

	// The page only sends what the server takes, so each is changed on the way to something it
	// turns down. Its message shows, and nothing is saved.
	await page.route(
		(url) => url.search === '?/tried',
		(route) => route.continue({ postData: 'tried=yes' })
	);
	await page.getByRole('checkbox', { name: 'Tried it' }).check();
	await expect(alert).toHaveText('Invalid input: expected "on"');
	await expectThreeServings(page, dishId);

	await page.route(
		(url) => url.search === '?/rate',
		(route) => route.continue({ postData: 'stars=6' })
	);
	await page.getByRole('button', { name: '4 stars' }).click();
	await expect(alert).toHaveText('Too big: expected number to be <=5');
	await expectThreeServings(page, dishId);

	expect(db.prepare('select tried from dishes where id = ?').pluck().get(dishId)).toBe(0);
	expect(
		db.prepare('select count(*) from dish_ratings where dish_id = ?').pluck().get(dishId)
	).toBe(0);
});

// Each used to leave focus at the top of the page once saved, so someone with a keyboard or a
// screen reader went on from there (section 7, "Recipe"; MEA-167).
test('keeps focus on Tried it and the stars once they are saved', async ({ page, db, person }) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet' });
	const box = page.getByRole('checkbox', { name: 'Tried it' });
	const fourStars = page.getByRole('button', { name: '4 stars' });
	await open(page, `/recipes/${dishId}`);

	// Nothing else on the page changes as Tried it saves, so the box is seen to lose focus to the
	// save before it gets it back.
	await box.evaluate((element) =>
		element.addEventListener('focusout', () => element.setAttribute('data-left', ''), {
			once: true
		})
	);
	await box.press('Space');
	await expect(box).toHaveAttribute('data-left');
	await expect(box).toBeFocused();
	expect(db.prepare('select tried from dishes where id = ?').pluck().get(dishId)).toBe(1);

	await fourStars.press('Enter');
	await expectAverage(page, '★ 4 (1)');
	await expect(fourStars).toBeFocused();
	// Pressed again, it clears the stars, and keeps focus still.
	await page.keyboard.press('Enter');
	await expectAverage(page, null);
	await expect(fourStars).toBeFocused();
});

// Requesting a dish from its recipe (design 6.12; section 7, "Recipe").

const requestButton = (page: Page) => page.getByRole('button', { name: 'Request', exact: true });
const requested = (page: Page) => page.getByText('Requested', { exact: true });

/** The household's dish requests, oldest first. */
function requestRows(db: Database.Database, householdId: number) {
	return db
		.prepare(
			'select user_id as userId, name, note, dish_id as dishId from dish_requests where household_id = ? order by id'
		)
		.all(householdId);
}

/** A request as the Menu's + Request adds one for a dish, typed as "lasagna" with a note. */
function addTypedRequest(
	db: Database.Database,
	householdId: number,
	userId: number,
	dishId: number
) {
	db.prepare(
		'insert into dish_requests (household_id, user_id, name, note, dish_id, created_at) values (?, ?, ?, ?, ?, ?)'
	).run(householdId, userId, 'lasagna', 'Extra cheese', dishId, Date.now());
}

test('requests a recipe at the servings shown, and a "No recipe" dish, for the Menu', async ({
	page,
	db,
	person
}) => {
	const recipeId = addRecipe(db, person.householdId, scaled);
	const plainId = addRecipe(db, person.householdId, { name: 'Shrimp boil' });

	await open(page, `/recipes/${recipeId}`);
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${recipeId}\\?servings=3$`));
	const recipeTop = async () => (await section(page, 'Ingredients').boundingBox())!.y;
	const shownAt = await recipeTop();
	// Saved on tap, and Requested takes the button's place beside Cook, at the same servings,
	// without moving the page.
	await requestButton(page).click();
	await expect(requested(page)).toBeFocused();
	await expect(requestButton(page)).toHaveCount(0);
	expect(await recipeTop()).toBe(shownAt);
	await expect(page).toHaveURL(new RegExp(`/recipes/${recipeId}\\?servings=3$`));
	await expect(page.getByRole('status')).toHaveText('3 servings');

	await open(page, `/recipes/${plainId}`);
	await expect(page.getByText('No recipe yet.')).toBeVisible();
	await requestButton(page).click();
	await expect(requested(page)).toBeVisible();

	// Asked by the person, named as the recipe is, with no note, and linked on the Menu.
	expect(requestRows(db, person.householdId)).toEqual([
		{ userId: person.userId, name: 'Scaling test', note: null, dishId: recipeId },
		{ userId: person.userId, name: 'Shrimp boil', note: null, dishId: plainId }
	]);
	await open(page, '/menu');
	const requests = page.getByRole('region', { name: 'Requests' });
	await expect(requests.getByRole('link', { name: 'Scaling test' })).toHaveAttribute(
		'href',
		`/recipes/${recipeId}`
	);
	await expect(requests.getByRole('link', { name: 'Shrimp boil' })).toHaveAttribute(
		'href',
		`/recipes/${plainId}`
	);

	// Removing its request on the Menu, from its ⋯, brings the button back.
	await requests.getByRole('button', { name: 'Actions for Scaling test, asked by' }).click();
	await page
		.getByRole('dialog', { name: 'Scaling test' })
		.getByRole('button', { name: 'Remove', exact: true })
		.click();
	await expect(requests.getByRole('listitem')).toHaveText([/^Shrimp boil/]);
	await open(page, `/recipes/${recipeId}`);
	await expect(requestButton(page)).toBeVisible();
	await expect(requested(page)).toHaveCount(0);
});

test('says Requested and adds nothing when the recipe was requested since the page loaded', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Lasagna' });
	await open(page, `/recipes/${dishId}`);
	addTypedRequest(db, person.householdId, person.userId, dishId);
	await requestButton(page).click();
	await expect(requested(page)).toBeVisible();
	expect(requestRows(db, person.householdId)).toEqual([
		{ userId: person.userId, name: 'lasagna', note: 'Extra cheese', dishId }
	]);
});

test('has no Request on an archived recipe, and still says Requested if it has a request', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Lasagna', archived: true });
	await open(page, `/recipes/${dishId}`);
	await expect(page.getByText('Archived', { exact: true })).toBeVisible();
	await expect(requestButton(page)).toHaveCount(0);
	await expect(requested(page)).toHaveCount(0);

	addTypedRequest(db, person.householdId, person.userId, dishId);
	await page.reload();
	await expect(requested(page)).toBeVisible();
	await expect(requestButton(page)).toHaveCount(0);
});

test("keeps the recipe when Tried it, a star, Request or Archive can't reach Meals (MEA-111)", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	const tried = () => db.prepare('select tried from dishes where id = ?').pluck().get(dishId);
	const box = page.getByRole('checkbox', { name: 'Tried it' });
	const fourStars = page.getByRole('button', { name: '4 stars' });
	const alertIn = (action: string) =>
		page.locator(`form[action="?/${action}"]`).getByRole('alert');

	await open(page, `/recipes/${dishId}`);
	await page.getByRole('button', { name: 'More servings' }).click();
	await expectThreeServings(page, dishId);
	const reconnect = await dropActions(page);

	// Each says so beside it and still shows what's saved, so a tap tries again.
	await box.click();
	await expect(alertIn('tried')).toHaveText(UNREACHABLE);
	await expect(box).not.toBeChecked();
	await fourStars.click();
	await expect(alertIn('rate')).toHaveText(UNREACHABLE);
	await expect(fourStars).toHaveAttribute('aria-pressed', 'false');
	await requestButton(page).click();
	await expect(alertIn('request')).toHaveText(UNREACHABLE);
	await expect(requestButton(page)).toBeVisible();
	await page.getByRole('button', { name: 'Archive' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
	await expect(alertIn('archive')).toHaveText(UNREACHABLE);
	await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
	await expectThreeServings(page, dishId);

	// Nothing was saved, and once Meals answers, the same tap goes through.
	expect(tried()).toBe(0);
	expect(requestRows(db, person.householdId)).toEqual([]);
	await reconnect();
	await box.click();
	await expect.poll(tried).toBe(1);
	await expect(box).toBeChecked();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expectThreeServings(page, dishId);
});

test('sorts recipes by rating, kept with the search, tag and archived switch', async ({
	page,
	db,
	person
}) => {
	const rate = db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)'
	);
	const pieId = addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert'] });
	const browniesId = addRecipe(db, person.householdId, { name: 'Brownies', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Chili', tags: ['Dinner'] });
	addRecipe(db, person.householdId, { name: 'Lemon bars', tags: ['Dessert'], archived: true });
	const cherryId = addRecipe(db, person.householdId, {
		name: 'Cherry pie',
		tags: ['Dessert'],
		archived: true
	});
	const pecanId = addRecipe(db, person.householdId, {
		name: 'Pecan pie',
		tags: ['Dessert'],
		archived: true
	});
	rate.run(person.householdId, pieId, person.userId, 3);
	rate.run(person.householdId, browniesId, person.userId, 5);
	rate.run(person.householdId, cherryId, person.userId, 2);
	rate.run(person.householdId, pecanId, person.userId, 4);
	const names = page.locator('.recipes .name');
	const sort = page.getByLabel('Sort');

	await open(page, '/recipes');
	await expect(sort).toHaveValue('name');
	await expect(names).toHaveText(['Apple pie', 'Brownies', 'Chili']);

	// Reorders right away, without tapping Search: highest first, unrated last.
	await sort.selectOption('Rating');
	await expect(page).toHaveURL(/\?q=&sort=rating$/);
	await expect(names).toHaveText(['Brownies', 'Apple pie', 'Chili']);

	// Changing the tag, search or archived switch keeps the others.
	const { button, chip } = tagChips(page);
	await button.click();
	await chip('Dessert').click();
	await expect(page).toHaveURL(/\?tag=Dessert&sort=rating$/);
	await expect(sort).toHaveValue('rating');
	await expect(names).toHaveText(['Brownies', 'Apple pie']);
	const search = page.getByLabel('Search recipes');
	await search.fill('pie');
	await search.press('Enter');
	await expect(page).toHaveURL(/\?tag=Dessert&q=pie&sort=rating$/);
	await expect(names).toHaveText(['Apple pie']);
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&archived=1&sort=rating$/);
	await expect(search).toHaveValue('pie');
	await expect(sort).toHaveValue('rating');
	await expect(names).toHaveText(['Pecan pie', 'Cherry pie']);
	await page.getByRole('link', { name: 'Show active' }).click();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&sort=rating$/);
	await expect(names).toHaveText(['Apple pie']);

	// Back keeps them.
	await page.goBack();
	await expect(sort).toHaveValue('rating');
	await expect(names).toHaveText(['Pecan pie', 'Cherry pie']);
	await page.goForward();
	await expect(names).toHaveText(['Apple pie']);

	// Back to A to Z, keeping the tag.
	await search.fill('');
	await sort.selectOption('Name');
	await expect(page).toHaveURL(/\?tag=Dessert&q=&sort=name$/);
	await expect(names).toHaveText(['Apple pie', 'Brownies']);

	// An unknown sort is by name, and the tab bar starts at Name.
	await page.goto('/recipes?sort=newest');
	await expect(sort).toHaveValue('name');
	await expect(names).toHaveText(['Apple pie', 'Brownies', 'Chili']);
	await open(page, '/recipes?sort=rating');
	await page.getByRole('link', { name: 'Recipes', exact: true }).click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(sort).toHaveValue('name');
	await expect(names).toHaveText(['Apple pie', 'Brownies', 'Chili']);

	// Recipes help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Recipes' })).toContainText(
		'Sort the list by name, or by rating with the highest first.'
	);
});

/** Makes requests that match take a while, as on a slow phone connection. */
async function slow(page: Page, matches: (url: URL) => boolean, ms: number) {
	await page.route(matches, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, ms));
		await route.continue();
	});
}

const STILL_SAVING =
	"The recipe is still saving. Leave anyway? If it doesn't save, what you typed will be lost.";

test('lets someone leave while a save is on its way, and stays where they went', async ({
	page,
	db,
	person
}) => {
	await slow(page, (url) => url.pathname === '/recipes/new' && url.search === '?/save', 800);
	// The page they go to is still loading when the save finishes.
	await slow(page, (url) => url.pathname === '/groceries/__data.json', 2000);
	await open(page, '/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('Ricotta toast');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible();
	page.once('dialog', (dialog) => {
		expect(dialog.message()).toBe(STILL_SAVING);
		void dialog.accept();
	});
	await page.getByRole('navigation', { name: 'Main' }).getByText('Groceries').click();
	await expect
		.poll(() =>
			db.prepare('select name from dishes where household_id = ?').pluck().all(person.householdId)
		)
		.toEqual(['Ricotta toast']);
	await expect(page).toHaveURL(/\/groceries$/);
	// The finished save doesn't take them anywhere else.
	await page.waitForTimeout(500);
	await expect(page).toHaveURL(/\/groceries$/);
});

test('shows the saved recipe after going back to it while it saved', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Omelet/ }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Cheese omelet');
	await slow(page, (url) => url.pathname === `/recipes/${dishId}/edit` && url.search === '?/save', 500);
	// The recipe page is still loading when the save finishes.
	await slow(page, (url) => url.pathname === `/recipes/${dishId}/__data.json`, 1500);
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible();
	page.once('dialog', (dialog) => {
		expect(dialog.message()).toBe(STILL_SAVING);
		void dialog.accept();
	});
	// The phone's Back gesture.
	await page.evaluate(() => history.back());
	await expect(page.getByRole('heading', { name: 'Cheese omelet', level: 1 })).toBeVisible({
		timeout: 10_000
	});
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
	await page.waitForTimeout(500);
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
});

test('goes to the recipe after saving an editor that was reached with Back', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', steps: 'Whisk.' });
	await open(page, `/recipes/${dishId}/edit`);
	await page.getByRole('navigation', { name: 'Main' }).getByText('Recipes').click();
	await page.getByRole('link', { name: /^Omelet/ }).click();
	await expect(page.getByRole('heading', { name: 'Omelet', level: 1 })).toBeVisible();
	// Long-pressing Back on a phone lists the history to jump to. The recipe it jumps from isn't
	// the page before the editor.
	await page.evaluate(() => history.go(-2));
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}/edit$`));
	await page.getByLabel('Name', { exact: true }).fill('Cheese omelet');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Cheese omelet', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
});

test("opens each recipe's own values when history jumps from one editor to another", async ({
	page,
	db,
	person
}) => {
	const waffles = addRecipe(db, person.householdId, { name: 'Waffles', steps: 'Mix.\nBake.' });
	const pancakes = addRecipe(db, person.householdId, { name: 'Pancakes', steps: 'Mix.\nFry.' });
	await open(page, `/recipes/${waffles}`);
	await page.getByRole('link', { name: 'Edit' }).click();
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Waffles');
	await page.getByRole('navigation', { name: 'Main' }).getByText('Recipes').click();
	await page.getByRole('link', { name: /^Pancakes/ }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Pancakes');
	// Long-pressing Back on a phone lists the history to jump to.
	await page.evaluate(() => history.go(-3));
	await expect(page).toHaveURL(new RegExp(`/recipes/${waffles}/edit\\?servings=4$`));
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Waffles');
	await expect(page.getByLabel('Steps')).toHaveValue('Mix.\nBake.');
	await page.getByLabel('Name', { exact: true }).fill('Belgian waffles');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('heading', { name: 'Belgian waffles', level: 1 })).toBeVisible();
	const steps = db.prepare('select name, steps from dishes where id = ?');
	expect(steps.get(waffles)).toEqual({ name: 'Belgian waffles', steps: 'Mix.\nBake.' });
	expect(steps.get(pancakes)).toEqual({ name: 'Pancakes', steps: 'Mix.\nFry.' });
});

test('keeps Save busy until the saved recipe opens', async ({ page, db, person }) => {
	await open(page, '/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('Toast');
	// The recipe page loads slowly after the save has gone through.
	await slow(page, (url) => /^\/recipes\/\d+\/__data\.json$/.test(url.pathname), 2000);
	const saved = page.waitForResponse((response) => response.url().endsWith('/recipes/new?/save'));
	await page.getByRole('button', { name: 'Save' }).click();
	await saved;
	await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
	await expect(page.getByRole('heading', { name: 'Toast', level: 1 })).toBeVisible();
	expect(
		db.prepare('select name from dishes where household_id = ?').pluck().all(person.householdId)
	).toEqual(['Toast']);
});

test('restores once, and leaves someone where they went if they leave meanwhile', async ({
	page,
	db,
	person
}) => {
	const bananaId = addRecipe(db, person.householdId, { name: 'Banana bread', archived: true });
	await slow(page, (url) => url.pathname === `/recipes/${bananaId}` && url.search === '?/restore', 1500);
	await open(page, '/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('banana bread');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('alert')).toHaveText('An archived recipe is called banana bread.');
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await page.getByRole('button', { name: 'Restore it' }).click();
	await expect(page.getByRole('button', { name: 'Restoring…' })).toBeDisabled();
	// They agreed to drop what they typed, so leaving doesn't ask again.
	await page.getByRole('navigation', { name: 'Main' }).getByText('Groceries').click();
	await expect(page).toHaveURL(/\/groceries$/);
	await expect
		.poll(() => db.prepare('select archived_at from dishes where id = ?').pluck().get(bananaId))
		.toBeNull();
	await page.waitForTimeout(500);
	await expect(page).toHaveURL(/\/groceries$/);
	expect(questions).toEqual(['Leave without saving? What you typed will be lost.']);
});

test("doesn't let Save be tapped before the page's script has started", async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, { name: 'Omelet', servings: 2 });
	// The page's script arrives slowly, as on a weak phone connection.
	await slow(page, (url) => url.pathname.startsWith('/_app/'), 1500);
	await page.goto(`/recipes/${dishId}/edit`, { waitUntil: 'commit' });
	await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled({ timeout: 15_000 });
});

test('shows item suggestions above the tab bar', async ({ page, db, person }) => {
	addItem(db, person.householdId, 'Sugar');
	await open(page, '/recipes/new');
	const item = ingredientRow(page, 1).getByRole('combobox', { name: 'Item' });
	await item.fill('S');
	const option = page.getByRole('option', { name: 'Sugar' });
	await expect(option).toBeVisible();
	// Then scrolled so the field ends 20px above the tab bar. Typing scrolls the field clear of the
	// feedback button and the tab bar (MEA-168), so the page is scrolled once it has. The first
	// suggestion starts 9px below the field (a gap, then the list's border and padding), so it
	// crosses the tab bar's top edge.
	const tabBarTop = await page
		.getByRole('navigation', { name: 'Main' })
		.evaluate((bar) => bar.getBoundingClientRect().top);
	await item.evaluate((field, top) => {
		window.scrollBy(0, field.getBoundingClientRect().bottom - (top - 20));
	}, tabBarTop);
	const box = (await option.boundingBox())!;
	expect(box.y).toBeLessThan(tabBarTop);
	expect(box.y + box.height).toBeGreaterThan(tabBarTop);
	const shown = await page.evaluate(
		({ x, y }) => document.elementFromPoint(x, y)?.closest('[role=option]')?.textContent?.trim(),
		{ x: box.x + box.width / 2, y: tabBarTop + 2 }
	);
	expect(shown).toBe('Sugar');
});

test('replaces and removes a photo', async ({ page, db, person }) => {
	const first = await makeJpeg(page, { width: 1000, height: 750, hue: 10 });
	const firstThumb = await makeJpeg(page, { width: 400, height: 300, hue: 10 });
	const firstKey = addPhotoFiles(first, firstThumb);
	const dishId = addRecipe(db, person.householdId, {
		name: 'Shakshuka',
		photoKey: firstKey,
		ingredients: [{ item: 'Eggs', amount: 6 }]
	});
	await open(page, `/recipes/${dishId}`);
	expect(await loadedWidth(page.locator('img.photo'))).toBe(1000);

	await page.getByRole('link', { name: 'Edit' }).click();
	const editorPhoto = page.getByRole('group', { name: 'Photo' }).locator('img');
	await expect(editorPhoto).toHaveAttribute('src', `/photos/${firstKey}-thumb.jpg`);
	expect(await loadedWidth(editorPhoto)).toBe(400);
	// Smaller than 1600 px, so it keeps its size.
	const second = await makeJpeg(page, { width: 1200, height: 1600, hue: 120 });
	await photoInput(page).setInputFiles({ name: 'new.jpg', mimeType: 'image/jpeg', buffer: second });
	await expectPreview(page);
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));

	const photo = page.locator('img.photo');
	const secondKey = photoKeyOf(await photo.getAttribute('src'));
	expect(secondKey).not.toBe(firstKey);
	expect(await loadedWidth(photo)).toBe(1200);
	await expectJpeg(page, `/photos/${secondKey}-thumb.jpg`);
	// The replaced photo is gone.
	expect((await page.request.get(`/photos/${firstKey}.jpg`)).status()).toBe(404);
	expect(existsSync(photoFile(firstKey, 'full'))).toBe(false);
	expect(existsSync(photoFile(firstKey, 'thumb'))).toBe(false);

	await page.getByRole('link', { name: 'Edit' }).click();
	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(page.getByText('The photo is removed when you save.')).toBeVisible();
	// The button that was pressed is gone, so focus moves to the one beside it.
	await expect(page.getByRole('button', { name: 'Add photo' })).toBeFocused();
	// Changing one's mind brings it back.
	await page.getByRole('button', { name: 'Keep the old photo' }).click();
	await expect(editorPhoto).toHaveAttribute('src', `/photos/${secondKey}-thumb.jpg`);
	await expect(page.getByRole('button', { name: 'Change photo' })).toBeFocused();
	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(page.getByRole('button', { name: 'Add photo' })).toBeVisible();
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
	await expect(page.getByRole('heading', { name: 'Shakshuka' })).toBeVisible();
	await expect(page.locator('img.photo')).toHaveCount(0);
	expect(db.prepare('select photo_key from dishes where id = ?').pluck().get(dishId)).toBeNull();
	expect((await page.request.get(`/photos/${secondKey}.jpg`)).status()).toBe(404);
	expect(existsSync(photoFile(secondKey, 'full'))).toBe(false);
	expect(existsSync(photoFile(secondKey, 'thumb'))).toBe(false);
});

// Rows from the table in design 6.6, in a recipe for 2, so each target servings gives one scale.
const scaled = {
	name: 'Scaling test',
	servings: 2,
	steps: 'Whisk 2 eggs with the milk.\nSimmer for 10 to 15 minutes at 350°F.',
	ingredients: [
		{ item: 'Milk', amount: 0.25, unit: 'cup' },
		{ item: 'Vanilla', amount: 1, unit: 'tsp' },
		{ item: 'Oil', amount: 1, unit: 'tbsp' },
		{ item: 'Beef', amount: 1, unit: 'lb' },
		{ item: 'Cheese', amount: 8, unit: 'oz' },
		{ item: 'Stock', amount: 1, unit: 'quart' },
		{ item: 'Garlic', amount: 2, unit: 'cloves' },
		{ item: 'Eggs', amount: 1 },
		{ item: 'Salt' }
	]
};

test('scales the amounts with the servings control and warns on steps with amounts', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	const warnings = page.getByText("Amounts in this step aren't scaled.");
	const servings = page.getByRole('status');

	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Scaling test/ }).click();
	// The recipe's status, once it shows, not the list's, which has two (MEA-172).
	await expect(page.getByRole('heading', { name: 'Scaling test', level: 1 })).toBeVisible();
	await expect(servings).toHaveText('2 servings');
	// As entered at the recipe's own servings, and no warnings.
	await expect(ingredients(page)).toHaveText([
		'1/4 cup Milk',
		'1 tsp Vanilla',
		'1 tbsp Oil',
		'1 lb Beef',
		'8 oz Cheese',
		'1 quart Stock',
		'2 cloves Garlic',
		'1 Egg',
		'Salt'
	]);
	await expect(warnings).toHaveCount(0);
	await expect(page.getByText(/^Scaled from/)).toHaveCount(0);

	// x1/2
	await page.getByRole('button', { name: 'Fewer servings' }).click();
	await expect(servings).toHaveText('1 serving');
	await expect(page.getByRole('button', { name: 'Fewer servings' })).toBeDisabled();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=1$`));
	await expect(page.getByText('Scaled from 2 servings.')).toBeVisible();
	await expect(ingredients(page).nth(0)).toHaveText('2 tbsp Milk');
	await expect(ingredients(page).nth(3)).toHaveText('8 oz Beef');
	// A common word unit matches the number shown (MEA-208).
	await expect(ingredients(page).nth(6)).toHaveText('1 clove Garlic');
	await expect(ingredients(page).nth(8)).toHaveText('Salt');
	// Only the step with an amount is marked.
	await expect(steps(page).nth(0)).toContainText("Amounts in this step aren't scaled.");
	await expect(steps(page).nth(1)).not.toContainText("aren't scaled");
	await expect(warnings).toHaveCount(1);

	// x1 1/2
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(servings).toHaveText('3 servings');
	await expect(ingredients(page).nth(6)).toHaveText('3 cloves Garlic');
	await expect(ingredients(page).nth(7)).toHaveText('1 1/2 Eggs');
	await expect(ingredients(page).nth(8)).toHaveText('Salt');

	// x2
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(ingredients(page).nth(5)).toHaveText('8 cups Stock');

	// x3, tapped quickly.
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(servings).toHaveText('6 servings');
	await expect(ingredients(page).nth(0)).toHaveText('3/4 cup Milk');
	await expect(ingredients(page).nth(4)).toHaveText('1 1/2 lb Cheese');
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=6$`));
	await expect(page.getByRole('link', { name: 'Cook' })).toHaveAttribute(
		'href',
		`/recipes/${dishId}/cook?servings=6`
	);

	// The servings are kept in the address, so a reload shows the same.
	await page.reload();
	await expect(servings).toHaveText('6 servings');
	await expect(ingredients(page).nth(0)).toHaveText('3/4 cup Milk');
	await expect(warnings).toHaveCount(1);

	// x12 and x16, from the address.
	await page.goto(`/recipes/${dishId}?servings=24`);
	await expect(ingredients(page).nth(1)).toHaveText('1/4 cup Vanilla');
	await page.goto(`/recipes/${dishId}?servings=32`);
	await expect(ingredients(page).nth(2)).toHaveText('1 cup Oil');
	// Anything that isn't 1 to 100 means the recipe's own servings.
	await page.goto(`/recipes/${dishId}?servings=0`);
	await expect(servings).toHaveText('2 servings');
	await expect(warnings).toHaveCount(0);
});

// Counts of items with a singular and without one, a measured item and one with no amount, in a
// recipe for 4, so 2 and 1 servings scale by 1/2 and 1/4 (MEA-301).
const counted = {
	name: 'Counting test',
	servings: 4,
	ingredients: [
		{ item: 'Eggs', amount: 2 },
		{ item: 'Yellow Onions', amount: 1 },
		// 15/16 at 2 servings, which is shown as 1.
		{ item: 'Lemons', amount: 1.875 },
		{ item: 'Tomatoes', amount: 1, unit: 'cup' },
		// No singular: 1 Kidney Beans is a can, not one bean.
		{ item: 'Kidney Beans', amount: 2 },
		{ item: 'Limes' }
	]
};

test('says 1 Egg, not 1 Eggs, at the servings shown, printed and in the cooking view too', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, counted);
	const servings = page.getByRole('status');
	await open(page, `/recipes/${dishId}`);
	await expect(servings).toHaveText('4 servings');
	await expect(ingredients(page)).toHaveText([
		'2 Eggs',
		'1 Yellow Onion',
		'1 7/8 Lemons',
		'1 cup Tomatoes',
		'2 Kidney Beans',
		'Limes'
	]);

	// The name follows the amount shown, after rounding.
	await page.getByRole('button', { name: 'Fewer servings' }).click();
	await page.getByRole('button', { name: 'Fewer servings' }).click();
	await expect(servings).toHaveText('2 servings');
	await expect(ingredients(page)).toHaveText([
		'1 Egg',
		'1/2 Yellow Onion',
		'1 Lemon',
		'1/2 cup Tomatoes',
		'1 Kidney Beans',
		'Limes'
	]);

	const forOne = [
		'1/2 Egg',
		'1/4 Yellow Onion',
		'1/2 Lemon',
		'1/4 cup Tomatoes',
		'1/2 Kidney Beans',
		'Limes'
	];
	await page.getByRole('button', { name: 'Fewer servings' }).click();
	await expect(servings).toHaveText('1 serving');
	await expect(ingredients(page)).toHaveText(forOne);

	// The same printed, and in the cooking view, at the same servings.
	await page.emulateMedia({ media: 'print' });
	await expect(page.getByText('Serves 1', { exact: true })).toBeVisible();
	await expect(ingredients(page)).toHaveText(forOne);
	await page.emulateMedia({ media: 'screen' });
	await page.getByRole('link', { name: 'Cook' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Counting test · 1 serving');
	await expect(ingredients(page)).toHaveText(forOne);
	await page.getByRole('link', { name: 'Back to recipe' }).click();
	await expect(servings).toHaveText('1 serving');

	// And back up.
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(servings).toHaveText('2 servings');
	await expect(ingredients(page).first()).toHaveText('1 Egg');
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(ingredients(page).first()).toHaveText('1 1/2 Eggs');
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(servings).toHaveText('4 servings');
	await expect(ingredients(page).first()).toHaveText('2 Eggs');

	// Only shown that way: the items keep their names.
	const names = db
		.prepare(
			"select name from items where household_id = ? and lower(name) in ('eggs', 'yellow onions', 'lemons') order by name"
		)
		.pluck()
		.all(person.householdId);
	expect(names).toEqual(['Eggs', 'Lemons', 'Yellow Onions']);
});

test('leaves the recipe in one step back after changing the servings', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, scaled);
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Scaling test/ }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(page).toHaveURL(/\?servings=4$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(page.getByRole('heading', { name: 'Recipes', level: 1 })).toBeVisible();
});

test('keeps focus on the servings control at its limits', async ({ page, db, person }) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	await open(page, `/recipes/${dishId}`);
	await page.getByRole('button', { name: 'Fewer servings' }).press('Enter');
	await expect(page.getByRole('status')).toHaveText('1 serving');
	await expect(page.getByRole('button', { name: 'Fewer servings' })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'More servings' })).toBeFocused();

	await open(page, `/recipes/${dishId}?servings=99`);
	await page.getByRole('button', { name: 'More servings' }).press('Enter');
	await expect(page.getByRole('status')).toHaveText('100 servings');
	await expect(page.getByRole('button', { name: 'Fewer servings' })).toBeFocused();
});

test('prints the recipe at the servings shown, without navigation, buttons or ratings', async ({
	page,
	db,
	person
}) => {
	// 4:3, as a phone takes one.
	const jpeg = await makeJpeg(page, { width: 800, height: 600 });
	const dishId = addRecipe(db, person.householdId, {
		...scaled,
		tags: ['Dinner'],
		prepMinutes: 10,
		cookMinutes: 20,
		notes: 'Serve warm.',
		photoKey: addPhotoFiles(jpeg, jpeg)
	});
	db.prepare('update dishes set tried = 1, source = ?, calories = 300 where id = ?').run(
		"Grandma's cookbook",
		dishId
	);
	db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, 4)'
	).run(person.householdId, dishId, person.userId);
	await open(page, `/recipes/${dishId}?servings=6`);
	const header = page.getByRole('banner');
	const tabs = page.getByRole('navigation', { name: 'Main' });
	const summary = page.locator('.summary');
	const ratings = page.getByRole('heading', { name: 'Ratings', exact: true });
	const serves = page.getByText('Serves 6', { exact: true });
	const photo = page.locator('img.photo');
	await loadedWidth(photo);
	const photoBox = async () => (await photo.boundingBox())!;

	// On screen, the photo fills the width, cropped to 16:9.
	const shown = await photoBox();
	expect(shown.width).toBe((await section(page, 'Ingredients').boundingBox())!.width);
	expect(shown.width / shown.height).toBeCloseTo(16 / 9, 1);
	await expect(header).toBeVisible();
	await expect(tabs).toBeVisible();
	await expect(summary).toBeVisible();
	await expect(ratings).toBeVisible();
	await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
	await expect(requestButton(page)).toBeVisible();
	await expect(serves).toBeHidden();

	// Printed, the whole photo and the recipe, with "Serves 6" in the servings control's place.
	await page.emulateMedia({ media: 'print' });
	const printed = await photoBox();
	expect(printed.width / printed.height).toBeCloseTo(4 / 3, 1);
	await expect(page.getByRole('heading', { name: 'Scaling test', level: 1 })).toBeVisible();
	await expect(page.getByRole('list', { name: 'Tags' })).toBeVisible();
	await expect(page.locator('.times')).toHaveText(/Prep\s*10 min\s*Cook\s*20 min\s*Total\s*30 min/);
	await expect(serves).toBeVisible();
	await expect(ingredients(page).nth(0)).toHaveText('3/4 cup Milk');
	await expect(steps(page)).toHaveCount(2);
	await expect(section(page, 'Notes')).toContainText('Serve warm.');
	await expect(section(page, 'Details').locator('.source')).toHaveText("Grandma's cookbook");
	await expect(section(page, 'Details').locator('dl > div')).toHaveText([/Calories\s*300/]);
	// Without navigation, buttons, the line under the name, Cook and Request, or Ratings.
	await expect(header).toBeHidden();
	await expect(tabs).toBeHidden();
	await expect(page.getByRole('button')).toHaveCount(0);
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	for (const link of ['‹ Recipes', 'Cook', 'Edit']) {
		await expect(page.getByRole('link', { name: link, exact: true })).toBeHidden();
	}
	await expect(page.getByRole('status')).toBeHidden();
	await expect(summary).toBeHidden();
	await expect(ratings).toBeHidden();

	// Once requested and archived, Requested, Archived and Restore are left out too, at the same
	// servings.
	await page.emulateMedia({ media: 'screen' });
	await requestButton(page).click();
	await expect(requested(page)).toBeVisible();
	db.prepare('update dishes set archived_at = ? where id = ?').run(Date.now(), dishId);
	await page.reload();
	await expect(page.getByText('Archived', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
	await page.emulateMedia({ media: 'print' });
	await expect(requested(page)).toBeHidden();
	await expect(page.getByText('Archived', { exact: true })).toBeHidden();
	await expect(page.getByRole('button')).toHaveCount(0);
	await expect(serves).toBeVisible();
});

test('goes back to the plain Recipes list, however the recipe was opened', async ({
	page,
	db,
	person
}) => {
	const cakeId = addRecipe(db, person.householdId, { name: 'Pound cake', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Dinner'] });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { dishes: [[cakeId, 'dessert']] });
	const back = page.getByRole('link', { name: '‹ Recipes', exact: true });
	const tacos = page.getByRole('link', { name: /Tacos/ });

	// From a searched list, Back opens the list without the search.
	await open(page, '/recipes?q=pound&tag=Dessert');
	await expect(tacos).toHaveCount(0);
	await page.getByRole('link', { name: /Pound cake/ }).click();
	await expect(page.getByRole('heading', { name: 'Pound cake', level: 1 })).toBeVisible();
	await back.click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(tacos).toBeVisible();

	// From a dinner's dish link, Back opens Recipes, not the dinner.
	await open(page, `/menu/${date}`);
	await page.getByRole('link', { name: 'Pound cake' }).click();
	await expect(page.getByRole('heading', { name: 'Pound cake', level: 1 })).toBeVisible();
	await back.click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(tacos).toBeVisible();
});

/** A line in the cooking view that's checked off with a tap: its checkbox, label and text. */
function checkOff(page: Page, name: RegExp) {
	const box = page.getByRole('checkbox', { name });
	const line = page.locator('label', { has: box });
	return { box, line, text: line.locator(':scope > span') };
}

const cookable = {
	name: 'Pound cake',
	servings: 4,
	steps: 'Cream the butter and sugar.\nBeat in 4 eggs.\nBake at 325°F for 1 hour.',
	notes: 'Cool before slicing.',
	ingredients: [
		{ item: 'Butter', amount: 1, unit: 'cup', prepNote: 'softened' },
		{ item: 'Sugar', amount: 1.5, unit: 'cup' },
		{ item: 'Eggs', amount: 4 }
	]
};

test('ingredient headings grow with the cooking text (MEA-211)', async ({ page, db, person }) => {
	const id = addRecipe(db, person.householdId, {
		...cookable,
		ingredients: [{ item: 'Sugar', section: 'For the glaze' }]
	});
	const heading = page.getByRole('heading', { name: 'For the glaze' });
	const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	await open(page, `/recipes/${id}`);
	const recipeSize = await size();
	await page.getByRole('link', { name: 'Cook' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${id}/cook`));
	expect(await size()).toBeGreaterThan(recipeSize);
});

test('checks off ingredients and steps while cooking, and keeps the screen on', async ({
	page,
	db,
	person
}) => {
	// A stand-in for the Screen Wake Lock API that records each lock.
	await page.addInitScript(() => {
		type Lock = EventTarget & { type: string; released: boolean; release: () => Promise<void> };
		const locks: Lock[] = [];
		Object.assign(window, { wakeLocks: locks });
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: {
				request: async (type: string) => {
					const lock = Object.assign(new EventTarget(), {
						type,
						released: false,
						release: async () => {
							if (lock.released) return;
							lock.released = true;
							lock.dispatchEvent(new Event('release'));
						}
					});
					locks.push(lock);
					return lock;
				}
			}
		});
	});
	const locks = () =>
		page.evaluate(() =>
			(window as unknown as { wakeLocks: { type: string; released: boolean }[] }).wakeLocks.map(
				({ type, released }) => ({ type, released })
			)
		);

	const dishId = addRecipe(db, person.householdId, cookable);
	await open(page, `/recipes/${dishId}?servings=8`);
	await page.getByRole('link', { name: 'Cook' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}/cook\\?servings=8$`));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pound cake · 8 servings');
	await expect.poll(locks).toEqual([{ type: 'screen', released: false }]);
	await expect(page.getByText('The screen may turn off')).toHaveCount(0);

	// Scaled, with the warning on the step with an amount only.
	const butter = checkOff(page, /Butter, softened/);
	await expect(butter.line).toHaveText('2 cups Butter, softened');
	const stepTwo = checkOff(page, /^2\. Beat in/);
	await expect(stepTwo.line).toContainText("Amounts in this step aren't scaled.");
	await expect(page.getByText("Amounts in this step aren't scaled.")).toHaveCount(1);

	// A tap on the line checks it off and crosses it out; another tap brings it back.
	await butter.line.tap();
	await expect(butter.box).toBeChecked();
	await expect(butter.text).toHaveCSS('text-decoration-line', 'line-through');
	await stepTwo.line.tap();
	await expect(stepTwo.box).toBeChecked();
	await expect(stepTwo.text).toHaveCSS('text-decoration-line', 'line-through');
	await stepTwo.line.tap();
	await expect(stepTwo.box).not.toBeChecked();
	await expect(stepTwo.text).toHaveCSS('text-decoration-line', 'none');
	await expect(butter.box).toBeChecked();
	await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1);

	// The browser lets go of the lock when the page is hidden; it's asked for again when it's shown.
	await page.evaluate(async () => {
		const [lock] = (window as unknown as { wakeLocks: { release: () => Promise<void> }[] })
			.wakeLocks;
		await lock?.release();
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await expect.poll(locks).toEqual([
		{ type: 'screen', released: true },
		{ type: 'screen', released: false }
	]);

	// Leaving lets go of it, and goes back to the recipe at the same servings.
	await page.getByRole('link', { name: 'Back to recipe' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}\\?servings=8$`));
	await expect(page.getByRole('status')).toHaveText('8 servings');
	await expect.poll(locks).toEqual([
		{ type: 'screen', released: true },
		{ type: 'screen', released: true }
	]);
});

test('cooks without the Wake Lock API, and says the screen may turn off', async ({
	page,
	db,
	person
}) => {
	await page.addInitScript(() => {
		delete (Navigator.prototype as { wakeLock?: unknown }).wakeLock;
	});
	const dishId = addRecipe(db, person.householdId, cookable);
	await open(page, `/recipes/${dishId}/cook`);
	expect(await page.evaluate(() => 'wakeLock' in navigator)).toBe(false);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pound cake · 4 servings');
	await expect(
		page.getByText("The screen may turn off while you cook. This browser couldn't keep it on.")
	).toBeVisible();
	await expect(page.getByText("Amounts in this step aren't scaled.")).toHaveCount(0);
	const sugar = checkOff(page, /^1 1\/2 cups Sugar$/);
	await sugar.line.tap();
	await expect(sugar.box).toBeChecked();
	const bake = checkOff(page, /^3\. Bake at 325°F for 1 hour\.$/);
	await bake.line.tap();
	await expect(bake.box).toBeChecked();
});

test('says so when the browser refuses to keep the screen on', async ({ page, db, person }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: { request: () => Promise.reject(new DOMException('Battery saver', 'NotAllowedError')) }
		});
	});
	const dishId = addRecipe(db, person.householdId, cookable);
	await open(page, `/recipes/${dishId}/cook`);
	await expect(page.getByText('The screen may turn off while you cook.')).toBeVisible();
	const cream = checkOff(page, /^1\. Cream/);
	await cream.line.tap();
	await expect(cream.box).toBeChecked();
});

test('goes back to the recipe from cooking, so Back leaves the recipe in one step', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, cookable);
	const recipe = new RegExp(`/recipes/${dishId}\\?servings=5$`);
	const back = page.getByRole('link', { name: 'Back to recipe' });
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Pound cake/ }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('link', { name: 'Cook' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pound cake · 5 servings');
	// A second tap while the recipe loads doesn't go back past it.
	await slow(page, (url) => url.pathname === `/recipes/${dishId}/__data.json`, 1500);
	await back.click();
	await expect(page).toHaveURL(recipe);
	await back.click();
	await expect(page.getByRole('status')).toHaveText('5 servings');
	await expect(page).toHaveURL(recipe);
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);

	// Opened from its address, the recipe takes its place instead.
	await open(page, `/recipes/${dishId}/cook?servings=6`);
	await back.click();
	await expect(page.getByRole('status')).toHaveText('6 servings');
	await page.goBack();
	await expect(page).toHaveURL(/\/recipes$/);
});

test('finds recipes by name and tag, and archives and restores one', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, {
		name: 'Pound cake',
		tags: ['Dessert', 'Baking'],
		prepMinutes: 15,
		cookMinutes: 60,
		ingredients: [{ item: 'Butter', amount: 1, unit: 'cup' }]
	});
	addRecipe(db, person.householdId, { name: 'Lemon bars', tags: ['Dessert'], steps: 'Mix.' });
	const tacosId = addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Dinner'] });
	addRecipe(db, person.householdId, {
		name: 'Chili',
		tags: ['Dinner'],
		cookMinutes: 45,
		ingredients: [{ item: 'Beans', amount: 2, unit: 'cans' }]
	});
	const names = page.locator('.recipes .name');

	await open(page, '/recipes');
	await expect(names).toHaveText(['Chili', 'Lemon bars', 'Pound cake', 'Tacos']);
	await expect(page.getByRole('link', { name: /^Chili/ })).toContainText('45 min · Dinner');
	// Only the recipes with ingredients or steps say so (2.1.1).
	await expect(page.getByText('Recipe', { exact: true })).toHaveCount(3);
	await expect(page.getByRole('link', { name: /^Tacos/ })).toHaveAccessibleName('Tacos Dinner');
	await expect(page.getByRole('link', { name: /^Tacos/ }).locator('img')).toHaveCount(0);

	const search = page.getByLabel('Search recipes');
	await search.fill('CAKE');
	await search.press('Enter');
	await expect(page).toHaveURL(/\?q=CAKE&sort=name$/);
	await expect(names).toHaveText(['Pound cake']);
	await search.fill('zzz');
	await expect(paragraph(page, 'No recipes matching “zzz”.')).toBeVisible();
	await page.getByRole('link', { name: 'Show all recipes' }).click();
	await expect(names).toHaveCount(4);

	const { button, list, chip } = tagChips(page);
	await button.click();
	await expect(list.getByRole('link')).toHaveText(['Baking', 'Dessert', 'Dinner']);
	await chip('Dinner').click();
	await expect(page).toHaveURL(/\?tag=Dinner$/);
	await expect(names).toHaveText(['Chili', 'Tacos']);
	await expect(chip('Dinner')).toHaveAttribute('aria-current', 'true');
	// Searching keeps the tag, and clearing the tag keeps the search.
	await search.fill('l');
	await search.press('Enter');
	await expect(names).toHaveText(['Chili']);
	await chip('Dinner').click();
	await expect(page).toHaveURL(/\?q=l$/);
	await expect(names).toHaveText(['Chili', 'Lemon bars']);

	// A recipe with nothing in it yet says so, with no button of its own: Edit is beside the name.
	await page.goto(`/recipes/${tacosId}`);
	const noRecipe = page.locator('section', { hasText: 'No recipe yet.' });
	await expect(noRecipe).toBeVisible();
	await expect(noRecipe.getByRole('link')).toHaveCount(0);
	await expect(noRecipe.getByRole('button')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Edit' })).toHaveAttribute(
		'href',
		`/recipes/${tacosId}/edit`
	);
	await expect(page.getByRole('link', { name: 'Cook' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Print' })).toHaveCount(0);

	// Archive asks first, then the recipe leaves the list.
	await open(page, '/recipes');
	await page.getByRole('link', { name: /^Chili/ }).click();
	await page.getByRole('button', { name: 'Archive' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(
		'Archive Chili? It leaves the recipe list, and you can restore it from the archived recipes.'
	);
	await dialog.getByRole('button', { name: 'Archive' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Archived', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Archive' })).toHaveCount(0);

	await page.getByRole('link', { name: 'Recipes', exact: true }).click();
	await expect(names).toHaveText(['Lemon bars', 'Pound cake', 'Tacos']);
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(page.getByRole('heading', { name: 'Archived recipes' })).toBeVisible();
	await expect(names).toHaveText(['Chili']);
	await page.getByRole('link', { name: /^Chili/ }).click();
	await page.getByRole('button', { name: 'Restore' }).click();
	await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Archive' })).toBeVisible();
	await page.getByRole('link', { name: 'Recipes', exact: true }).click();
	await expect(names).toHaveText(['Chili', 'Lemon bars', 'Pound cake', 'Tacos']);
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(paragraph(page, 'No archived recipes.')).toBeVisible();
});

/**
 * The Recipes list's Tags button, its tag chips, one of them by name, and the ones it's filtered
 * by.
 */
function tagChips(page: Page) {
	const list = page.getByRole('list', { name: 'Filter by tag' });
	return {
		button: page.getByRole('button', { name: /^Tags( \(\d+\))?$/ }),
		list,
		chip: (tag: string) => list.getByRole('link', { name: tag, exact: true }),
		selected: list.locator('[aria-current="true"]')
	};
}

// The chips fold behind a Tags button, so a phone opens on the list (section 7, "Recipes";
// MEA-209).
test('folds the tag chips behind a Tags button that counts the selected ones', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert', 'Baking'] });
	addRecipe(db, person.householdId, { name: 'Banana bread', tags: ['Baking'] });
	addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Dinner'] });
	const names = page.locator('.recipes .name');
	const { button, list, chip, selected } = tagChips(page);

	// Recipes opens on its list, with the chips folded away.
	await open(page, '/recipes');
	await expect(button).toHaveText('Tags');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(list).toHaveCount(0);
	await expect(names).toHaveText(['Apple pie', 'Banana bread', 'Tacos']);

	// Tags shows the chips it controls.
	await button.tap();
	await expect(button).toHaveAttribute('aria-expanded', 'true');
	await expect(list.getByRole('link')).toHaveText(['Baking', 'Dessert', 'Dinner']);
	const controls = await button.getAttribute('aria-controls');
	await expect(page.locator(`#${controls}`)).toHaveAccessibleName('Filter by tag');

	// Tapping a chip filters the list, and the chips stay shown while Tags counts the selected ones.
	await chip('Baking').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Baking$/);
	await expect(button).toHaveText('Tags (1)');
	await expect(names).toHaveText(['Apple pie', 'Banana bread']);
	await chip('Dessert').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Baking&tag=Dessert$/);
	await expect(button).toHaveText('Tags (2)');
	await expect(button).toHaveAttribute('aria-expanded', 'true');
	await expect(selected).toHaveText(['Baking', 'Dessert']);
	await expect(names).toHaveText(['Apple pie']);

	// Back keeps them shown, with the tags it goes back to.
	await page.goBack();
	await expect(button).toHaveText('Tags (1)');
	await expect(selected).toHaveText(['Baking']);
	await expect(names).toHaveText(['Apple pie', 'Banana bread']);

	// So does Show all recipes, which clears the tags.
	await chip('Dinner').tap();
	await expect(paragraph(page, 'No recipes tagged Baking and Dinner.')).toBeVisible();
	await expect(selected).toHaveText(['Baking', 'Dinner']);
	await page.getByRole('link', { name: 'Show all recipes' }).click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(button).toHaveText('Tags');
	await expect(list.getByRole('link')).toHaveText(['Baking', 'Dessert', 'Dinner']);
	await expect(selected).toHaveCount(0);

	// Tags again folds them, keeping the tag.
	await chip('Dessert').tap();
	await expect(names).toHaveText(['Apple pie']);
	await button.tap();
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(list).toHaveCount(0);
	await expect(button).toHaveText('Tags (1)');
	await expect(names).toHaveText(['Apple pie']);

	// Opened afresh, as from a recipe's tag, they're folded, and Tags says how many are selected.
	await open(page, '/recipes?tag=Dinner&tag=Baking');
	await expect(button).toHaveText('Tags (2)');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(list).toHaveCount(0);
	await expect(paragraph(page, 'No recipes tagged Dinner and Baking.')).toBeVisible();
});

test('has no Tags button when no active recipe has a tag and none is selected', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Tacos' });
	addRecipe(db, person.householdId, { name: 'Pumpkin pie', tags: ['Holiday'], archived: true });
	const names = page.locator('.recipes .name');
	const { button, chip } = tagChips(page);

	await open(page, '/recipes');
	await expect(names).toHaveText(['Tacos']);
	await expect(button).toHaveCount(0);
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(names).toHaveText(['Pumpkin pie']);
	await expect(button).toHaveCount(0);

	// A selected tag only archived recipes have still gets its chip, so it can be removed.
	await open(page, '/recipes?archived=1&tag=Holiday');
	await expect(button).toHaveText('Tags (1)');
	await button.tap();
	await chip('Holiday').tap();
	await expect(page).toHaveURL(/\/recipes\?archived=1$/);
	await expect(names).toHaveText(['Pumpkin pie']);
	await expect(button).toHaveCount(0);
});

// Several tags at once (section 7, "Recipes"; MEA-42).
test('filters recipes by several tags, each tapped on and off', async ({ page, db, person }) => {
	addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert', 'Baking'] });
	addRecipe(db, person.householdId, { name: 'Banana bread', tags: ['Baking', 'Breakfast'] });
	addRecipe(db, person.householdId, {
		name: 'Brownies',
		tags: ['Dessert', 'Baking', 'Chocolate']
	});
	addRecipe(db, person.householdId, { name: 'Chocolate mousse', tags: ['Dessert', 'Chocolate'] });
	addRecipe(db, person.householdId, { name: 'Hot cocoa', tags: ['Breakfast', 'Chocolate'] });
	addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Dinner'] });
	const names = page.locator('.recipes .name');
	const { button, list, chip, selected } = tagChips(page);

	await open(page, '/recipes');
	await button.tap();
	await expect(list.getByRole('link')).toHaveText([
		'Baking',
		'Breakfast',
		'Chocolate',
		'Dessert',
		'Dinner'
	]);
	await expect(selected).toHaveCount(0);

	// Each tag tapped narrows the list to the recipes with all of them, right away.
	await chip('Dessert').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert$/);
	await expect(names).toHaveText(['Apple pie', 'Brownies', 'Chocolate mousse']);
	await chip('Baking').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking$/);
	await expect(selected).toHaveText(['Baking', 'Dessert']);
	await expect(names).toHaveText(['Apple pie', 'Brownies']);
	await chip('Chocolate').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking&tag=Chocolate$/);
	await expect(selected).toHaveText(['Baking', 'Chocolate', 'Dessert']);
	await expect(names).toHaveText(['Brownies']);

	// Tapping a selected tag removes only that one.
	await chip('Baking').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Chocolate$/);
	await expect(selected).toHaveText(['Chocolate', 'Dessert']);
	await expect(names).toHaveText(['Brownies', 'Chocolate mousse']);

	// Back, Forward and reloading keep every tag.
	await page.goBack();
	await expect(selected).toHaveText(['Baking', 'Chocolate', 'Dessert']);
	await expect(names).toHaveText(['Brownies']);
	await page.goForward();
	await expect(selected).toHaveText(['Chocolate', 'Dessert']);
	await expect(names).toHaveText(['Brownies', 'Chocolate mousse']);
	await page.reload();
	await expect(page.locator('html[data-started]')).toBeAttached();
	await expect(button).toHaveText('Tags (2)');
	await button.tap();
	await expect(selected).toHaveText(['Chocolate', 'Dessert']);
	await expect(names).toHaveText(['Brownies', 'Chocolate mousse']);

	// When no recipe has them all, the list says so and the chips stay, to remove one.
	await chip('Breakfast').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Chocolate&tag=Breakfast$/);
	await expect(paragraph(page, 'No recipes tagged Dessert, Chocolate and Breakfast.')).toBeVisible();
	await expect(names).toHaveCount(0);
	await expect(selected).toHaveText(['Breakfast', 'Chocolate', 'Dessert']);
	await chip('Dessert').tap();
	await expect(names).toHaveText(['Hot cocoa']);

	// Removing the last one shows every recipe.
	await chip('Chocolate').tap();
	await expect(names).toHaveText(['Banana bread', 'Hot cocoa']);
	await chip('Breakfast').tap();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(selected).toHaveCount(0);
	await expect(names).toHaveText([
		'Apple pie',
		'Banana bread',
		'Brownies',
		'Chocolate mousse',
		'Hot cocoa',
		'Tacos'
	]);
});

test('keeps every selected tag with the search, sort and archived switch', async ({
	page,
	db,
	person
}) => {
	const rate = db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)'
	);
	const appleId = addRecipe(db, person.householdId, {
		name: 'Apple pie',
		tags: ['Dessert', 'Baking']
	});
	const pecanId = addRecipe(db, person.householdId, {
		name: 'Pecan pie',
		tags: ['Dessert', 'Baking']
	});
	addRecipe(db, person.householdId, { name: 'Key lime pie', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Banana bread', tags: ['Baking'] });
	addRecipe(db, person.householdId, {
		name: 'Cherry pie',
		tags: ['Dessert', 'Baking'],
		archived: true
	});
	addRecipe(db, person.householdId, {
		name: 'Pumpkin pie',
		tags: ['Dessert', 'Holiday'],
		archived: true
	});
	rate.run(person.householdId, appleId, person.userId, 3);
	rate.run(person.householdId, pecanId, person.userId, 5);
	const names = page.locator('.recipes .name');
	const { button, list, chip, selected } = tagChips(page);
	const search = page.getByLabel('Search recipes');
	const sort = page.getByLabel('Sort');

	// A link with one tag, like a recipe's tags, then a second tag.
	await open(page, '/recipes?tag=Dessert');
	await button.tap();
	await expect(selected).toHaveText(['Dessert']);
	await expect(names).toHaveText(['Apple pie', 'Key lime pie', 'Pecan pie']);
	await chip('Baking').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking$/);
	await expect(names).toHaveText(['Apple pie', 'Pecan pie']);

	// Searching and sorting keep both tags.
	await search.fill('pie');
	await search.press('Enter');
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking&q=pie&sort=name$/);
	await expect(names).toHaveText(['Apple pie', 'Pecan pie']);
	await sort.selectOption('Rating');
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking&q=pie&sort=rating$/);
	await expect(names).toHaveText(['Pecan pie', 'Apple pie']);
	await expect(selected).toHaveText(['Baking', 'Dessert']);

	// So does the archived switch, and tapping a tag keeps the search, sort and archived switch.
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&tag=Baking&archived=1&sort=rating$/);
	await expect(selected).toHaveText(['Baking', 'Dessert']);
	await expect(names).toHaveText(['Cherry pie']);
	await chip('Baking').tap();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&archived=1&sort=rating$/);
	await expect(names).toHaveText(['Cherry pie', 'Pumpkin pie']);
	await page.getByRole('link', { name: 'Show active' }).click();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&sort=rating$/);
	await expect(search).toHaveValue('pie');
	await expect(sort).toHaveValue('rating');
	await expect(names).toHaveText(['Pecan pie', 'Apple pie', 'Key lime pie']);

	// Nothing matching names every tag, and Show all recipes clears the search and the tags.
	await chip('Baking').tap();
	await expect(names).toHaveText(['Pecan pie', 'Apple pie']);
	await search.fill('zzz');
	await search.press('Enter');
	await expect(paragraph(page, 'No recipes matching “zzz” tagged Dessert and Baking.')).toBeVisible();
	await expect(selected).toHaveText(['Baking', 'Dessert']);
	await page.getByRole('link', { name: 'Show all recipes' }).click();
	await expect(page).toHaveURL(/\/recipes\?sort=rating$/);
	await expect(search).toHaveValue('');
	await expect(selected).toHaveCount(0);
	await expect(names).toHaveText(['Pecan pie', 'Apple pie', 'Banana bread', 'Key lime pie']);

	// A shared link has each tag once ignoring case, without blank ones. A tag that only
	// archived recipes have gets a chip, so it can be removed.
	await open(page, '/recipes?archived=1&tag=holiday&tag=%20DESSERT%20&tag=Holiday&tag=');
	await expect(names).toHaveText(['Pumpkin pie']);
	await expect(button).toHaveText('Tags (2)');
	await button.tap();
	await expect(list.getByRole('link')).toHaveText(['Baking', 'Dessert', 'holiday']);
	await expect(selected).toHaveText(['Dessert', 'holiday']);
	await chip('holiday').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=DESSERT&archived=1$/);
	await expect(names).toHaveText(['Cherry pie', 'Pumpkin pie']);
	await expect(list.getByRole('link')).toHaveText(['Baking', 'Dessert']);
});

// The Grouped view (section 7, "Recipes"; MEA-246).

/** The Recipes list's view switch, one of its views by name, and the current one. */
function viewSwitch(page: Page) {
	const list = page.getByRole('list', { name: 'View' });
	return {
		list,
		view: (name: 'List' | 'Grouped') => list.getByRole('link', { name, exact: true }),
		current: list.locator('[aria-current="true"]')
	};
}

/** The names in one of the Grouped view's groups, found by its heading. */
function groupNames(page: Page, heading: string) {
	return page.getByRole('region', { name: heading }).locator('.name');
}

/** How a card says when a recipe was last made, with the year when it isn't this year. */
function lastMade(date: string): string {
	const year = date.slice(0, 4);
	return `Last made ${dayLabel(date)}${year === today().slice(0, 4) ? '' : `, ${year}`}`;
}

test('groups recipes by when they were last on the Menu, saying when on each card', async ({
	page,
	db,
	person
}) => {
	const day = today();
	const tacosId = addRecipe(db, person.householdId, { name: 'Tacos', tags: ['Dinner'] });
	const chiliId = addRecipe(db, person.householdId, {
		name: 'Chili',
		tags: ['Dinner'],
		cookMinutes: 45
	});
	const soupId = addRecipe(db, person.householdId, { name: 'Soup', tags: ['Dinner'] });
	const stewId = addRecipe(db, person.householdId, { name: 'Stew', tags: ['Dinner'] });
	const lasagnaId = addRecipe(db, person.householdId, { name: 'Lasagna', tags: ['Dinner'] });
	const pieId = addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert'] });
	const barsId = addRecipe(db, person.householdId, { name: 'Lemon bars', archived: true });
	const tonight = addDinner(db, person.householdId, day, { dishes: [[tacosId, 'main']] });
	addDinner(db, person.householdId, addDays(day, -100), { dishes: [[tacosId, 'main']] });
	// 60 and 61 days ago.
	addDinner(db, person.householdId, addDays(day, -60), { dishes: [[chiliId, 'main']] });
	addDinner(db, person.householdId, addDays(day, -61), { dishes: [[soupId, 'main']] });
	addDinner(db, person.householdId, addDays(day, -200), { dishes: [[stewId, 'main']] });
	// Planned for tomorrow, so not made yet.
	addDinner(db, person.householdId, addDays(day, 1), { dishes: [[lasagnaId, 'main']] });
	addDinner(db, person.householdId, addDays(day, -1), { dishes: [[barsId, 'dessert']] });
	db.prepare('update dishes set tried = 1 where id = ?').run(tacosId);
	const { view, current } = viewSwitch(page);
	const names = page.locator('.recipes .name');
	const card = (name: string) => page.getByRole('link', { name: new RegExp(`^${name}`) });
	const allNames = ['Apple pie', 'Chili', 'Lasagna', 'Soup', 'Stew', 'Tacos'];

	// The list is the default, as it was.
	await open(page, '/recipes');
	await expect(current).toHaveText(['List']);
	await expect(names).toHaveText(allNames);
	await expect(page.getByLabel('Sort')).toBeVisible();
	await expect(page.getByText(/^Last made/)).toHaveCount(0);

	await view('Grouped').tap();
	await expect(page).toHaveURL(/\/recipes\?view=grouped$/);
	await expect(current).toHaveText(['Grouped']);
	await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
		'Recently made',
		"Haven't made in a long time",
		'Never made'
	]);
	await expect(groupNames(page, 'Recently made')).toHaveText(['Tacos', 'Chili']);
	await expect(groupNames(page, "Haven't made in a long time")).toHaveText(['Stew', 'Soup']);
	await expect(groupNames(page, 'Never made')).toHaveText(['Apple pie', 'Lasagna']);
	await expect(page.getByText('Lemon bars')).toHaveCount(0);
	// Grouped has its own order.
	await expect(page.getByLabel('Sort')).toHaveCount(0);

	// Each card is the list's, with when it was last made.
	await expect(card('Tacos')).toContainText(lastMade(day));
	await expect(card('Tacos')).toContainText('Tried');
	await expect(card('Chili')).toContainText('45 min · Dinner');
	await expect(card('Chili')).toContainText(lastMade(addDays(day, -60)));
	await expect(card('Soup')).toContainText(lastMade(addDays(day, -61)));
	await expect(card('Stew')).toContainText(lastMade(addDays(day, -200)));
	await expect(card('Lasagna')).not.toContainText('Last made');

	// Apple pie on tonight's dinner moves up the next time the page loads.
	db.prepare(
		'insert into dinner_dishes (household_id, dinner_id, dish_id, role) values (?, ?, ?, ?)'
	).run(person.householdId, tonight, pieId, 'dessert');
	await page.reload();
	await expect(groupNames(page, 'Recently made')).toHaveText(['Apple pie', 'Tacos', 'Chili']);
	await expect(groupNames(page, 'Never made')).toHaveText(['Lasagna']);
	await expect(card('Apple pie')).toContainText(lastMade(day));

	// A card opens its recipe, and Back comes back to the groups.
	await card('Soup').click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${soupId}$`));
	await page.goBack();
	await expect(groupNames(page, "Haven't made in a long time")).toHaveText(['Stew', 'Soup']);

	// List goes back to the list, and Back to the groups.
	await view('List').tap();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(current).toHaveText(['List']);
	await expect(names).toHaveText(allNames);
	await page.goBack();
	await expect(current).toHaveText(['Grouped']);
	await expect(groupNames(page, 'Never made')).toHaveText(['Lasagna']);
});

test('keeps the search, tags and sort across views, and only lists archived recipes', async ({
	page,
	db,
	person
}) => {
	const day = today();
	const rate = db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)'
	);
	const appleId = addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert'] });
	const pecanId = addRecipe(db, person.householdId, { name: 'Pecan pie', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Key lime pie', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Brownies', tags: ['Dessert'] });
	addRecipe(db, person.householdId, { name: 'Pot pie', tags: ['Dinner'] });
	addRecipe(db, person.householdId, { name: 'Cherry pie', tags: ['Dessert'], archived: true });
	addDinner(db, person.householdId, addDays(day, -3), { dishes: [[pecanId, 'dessert']] });
	addDinner(db, person.householdId, addDays(day, -90), { dishes: [[appleId, 'dessert']] });
	rate.run(person.householdId, appleId, person.userId, 5);
	rate.run(person.householdId, pecanId, person.userId, 3);
	const { list: switcher, view, current } = viewSwitch(page);
	const { button, chip, selected } = tagChips(page);
	const search = page.getByLabel('Search recipes');
	const sort = page.getByLabel('Sort');
	const names = page.locator('.recipes .name');

	// Filtered and sorted in the list first.
	await open(page, '/recipes');
	await button.tap();
	await chip('Dessert').tap();
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert$/);
	await search.fill('pie');
	await search.press('Enter');
	await sort.selectOption('Rating');
	await expect(page).toHaveURL(/\/recipes\?tag=Dessert&q=pie&sort=rating$/);
	await expect(names).toHaveText(['Apple pie', 'Pecan pie', 'Key lime pie']);

	// Grouped keeps the search and the tag for every group, and the sort for coming back.
	await view('Grouped').tap();
	await expect(page).toHaveURL(/\/recipes\?q=pie&tag=Dessert&view=grouped&sort=rating$/);
	await expect(search).toHaveValue('pie');
	await expect(selected).toHaveText(['Dessert']);
	await expect(groupNames(page, 'Recently made')).toHaveText(['Pecan pie']);
	await expect(groupNames(page, "Haven't made in a long time")).toHaveText(['Apple pie']);
	await expect(groupNames(page, 'Never made')).toHaveText(['Key lime pie']);

	// Tapping a tag and searching there keep the view, and a group with nothing in it goes.
	await chip('Dessert').tap();
	await expect(page).toHaveURL(/\/recipes\?q=pie&view=grouped&sort=rating$/);
	await expect(groupNames(page, 'Never made')).toHaveText(['Key lime pie', 'Pot pie']);
	await search.fill('apple');
	await search.press('Enter');
	await expect(page).toHaveURL(/\/recipes\?view=grouped&q=apple&sort=rating$/);
	await expect(page.getByRole('region')).toHaveCount(1);
	await expect(groupNames(page, "Haven't made in a long time")).toHaveText(['Apple pie']);

	// Nothing matching says so, and Show all recipes keeps the view.
	await search.fill('zzz');
	await search.press('Enter');
	await expect(paragraph(page, 'No recipes matching “zzz”.')).toBeVisible();
	await page.getByRole('link', { name: 'Show all recipes' }).click();
	await expect(page).toHaveURL(/\/recipes\?view=grouped&sort=rating$/);
	await expect(groupNames(page, 'Never made')).toHaveText(['Brownies', 'Key lime pie', 'Pot pie']);

	// The list comes back with its sort.
	await view('List').tap();
	await expect(page).toHaveURL(/\/recipes\?sort=rating$/);
	await expect(sort).toHaveValue('rating');
	await expect(names).toHaveText(['Apple pie', 'Pecan pie', 'Brownies', 'Key lime pie', 'Pot pie']);

	// Archived recipes are only listed, without the switch, and Show active shows the list.
	await view('Grouped').tap();
	await expect(current).toHaveText(['Grouped']);
	await page.getByRole('link', { name: 'Show archived' }).click();
	await expect(page).toHaveURL(/\/recipes\?archived=1&sort=rating$/);
	await expect(switcher).toHaveCount(0);
	await expect(names).toHaveText(['Cherry pie']);
	await page.getByRole('link', { name: 'Show active' }).click();
	await expect(page).toHaveURL(/\/recipes\?sort=rating$/);
	await expect(current).toHaveText(['List']);
	await open(page, '/recipes?archived=1&view=grouped');
	await expect(switcher).toHaveCount(0);
	await expect(names).toHaveText(['Cherry pie']);

	// An unknown view is the list, and the tab bar starts at the list.
	await open(page, '/recipes?view=cards');
	await expect(current).toHaveText(['List']);
	await expect(sort).toBeVisible();
	await view('Grouped').tap();
	await expect(current).toHaveText(['Grouped']);
	await page.getByRole('link', { name: 'Recipes', exact: true }).click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(current).toHaveText(['List']);
});

type Box = { x: number; y: number; width: number; height: number };

/** Whether two boxes on the screen share any of it. */
function overlap(a: Box, b: Box): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// Recipes marks the dishes with ingredients or steps, not the ones with neither (2.1.1; MEA-298).
test('marks recipes with ingredients or steps with a Recipe badge, in both views', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, {
		name: 'Chili',
		tags: ['Dinner'],
		ingredients: [{ item: 'Beans', amount: 2, unit: 'cans' }]
	});
	addRecipe(db, person.householdId, { name: 'Lemon bars', tags: ['Dessert'], steps: 'Mix.' });
	const cakeId = addRecipe(db, person.householdId, {
		name: 'Pound cake',
		tags: ['Dessert'],
		steps: 'Bake.',
		ingredients: [{ item: 'Butter', amount: 1, unit: 'cup' }]
	});
	// A photo, tags, times and notes alone don't count.
	addRecipe(db, person.householdId, {
		name: 'Pot roast',
		tags: ['Dinner'],
		prepMinutes: 20,
		cookMinutes: 40,
		notes: 'Use a chuck roast.',
		photoKey: addPhotoFiles(
			await makeJpeg(page, { width: 800, height: 600 }),
			await makeJpeg(page, { width: 400, height: 300 })
		)
	});
	const tacosId = addRecipe(db, person.householdId, { name: 'Tacos' });
	// Tried, rated and made tonight, so its card shows everything a card can.
	db.prepare('update dishes set tried = 1 where id = ?').run(cakeId);
	db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)'
	).run(person.householdId, cakeId, person.userId, 4);
	addDinner(db, person.householdId, today(), { dishes: [[cakeId, 'dessert']] });
	const card = (name: string) => page.getByRole('link', { name: new RegExp(`^${name}`) });
	const badge = (name: string) => card(name).getByText('Recipe', { exact: true });
	// The names on the cards with the badge, in the order they show.
	const marked = page
		.locator('.recipe', { has: page.getByText('Recipe', { exact: true }) })
		.locator('.name');
	const names = page.locator('.recipes .name');

	await open(page, '/recipes');
	await expect(names).toHaveText(['Chili', 'Lemon bars', 'Pot roast', 'Pound cake', 'Tacos']);
	await expect(marked).toHaveText(['Chili', 'Lemon bars', 'Pound cake']);
	// Once, with both.
	await expect(badge('Pound cake')).toHaveCount(1);
	await expect(page.getByText('No recipe', { exact: true })).toHaveCount(0);
	// Screen readers hear it after the name and details, and before the rating and Tried.
	await expect(card('Pound cake')).toHaveAccessibleName(
		'Pound cake Dessert Recipe Rated 4 by 1 person Tried'
	);
	await expect(card('Lemon bars')).toHaveAccessibleName('Lemon bars Dessert Recipe');
	await expect(card('Pot roast')).toHaveAccessibleName('Pot roast 1 hr · Dinner');
	await expect(card('Tacos')).toHaveAccessibleName('Tacos');

	// The same in Grouped, where it follows when the recipe was last made, and in what a search or
	// a tag finds.
	await page.goto('/recipes?view=grouped');
	await expect(marked).toHaveText(['Pound cake', 'Chili', 'Lemon bars']);
	await expect(card('Pound cake')).toHaveAccessibleName(
		`Pound cake Dessert ${lastMade(today())} Recipe Rated 4 by 1 person Tried`
	);
	await page.goto('/recipes?q=po');
	await expect(names).toHaveText(['Pot roast', 'Pound cake']);
	await expect(marked).toHaveText(['Pound cake']);
	await page.goto('/recipes?tag=Dinner&view=grouped');
	await expect(names).toHaveText(['Chili', 'Pot roast']);
	await expect(marked).toHaveText(['Chili']);

	// Saving steps adds it, and saving without them takes it away, leaving the recipe's own page
	// saying it has none yet.
	await open(page, `/recipes/${tacosId}/edit`);
	await page.getByLabel('Steps').fill('Warm the tortillas.');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('link', { name: 'Cook', exact: true })).toBeVisible();
	await page.goto('/recipes');
	await expect(marked).toHaveText(['Chili', 'Lemon bars', 'Pound cake', 'Tacos']);
	await open(page, `/recipes/${tacosId}/edit`);
	await page.getByLabel('Steps').fill('');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('No recipe yet.')).toBeVisible();
	await page.goto('/recipes');
	await expect(marked).toHaveText(['Chili', 'Lemon bars', 'Pound cake']);

	// The same small label as Tried, under the name and details, and clear of the rating and Tried
	// on the Pixel 7 the tests run as, a 320 px phone and a computer.
	const style = (locator: Locator) =>
		locator.evaluate((element) => {
			const { color, fontSize, fontWeight, borderTopStyle, borderTopWidth, borderRadius } =
				getComputedStyle(element);
			return { color, fontSize, fontWeight, borderTopStyle, borderTopWidth, borderRadius };
		});
	const cake = card('Pound cake');
	expect(await style(badge('Pound cake'))).toEqual(await style(cake.locator('.tried')));
	const box = async (locator: Locator) => (await locator.boundingBox())!;
	for (const size of [null, { width: 320, height: 640 }, { width: 1280, height: 800 }]) {
		if (size) await page.setViewportSize(size);
		const shown = await box(badge('Pound cake'));
		const details = await box(cake.getByText('Dessert', { exact: true }));
		expect(shown.y).toBeGreaterThanOrEqual(details.y + details.height);
		expect(shown.x).toBeCloseTo(details.x, 0);
		for (const corner of [cake.locator('.rating'), cake.locator('.tried')]) {
			expect(overlap(shown, await box(corner))).toBe(false);
		}
	}
});

test.describe('on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

	test('selects and removes tags with a mouse', async ({ page, db, person }) => {
		addRecipe(db, person.householdId, { name: 'Apple pie', tags: ['Dessert', 'Baking'] });
		addRecipe(db, person.householdId, { name: 'Banana bread', tags: ['Baking'] });
		addRecipe(db, person.householdId, { name: 'Lemon bars', tags: ['Dessert'] });
		const names = page.locator('.recipes .name');
		const { button, chip, selected } = tagChips(page);

		await open(page, '/recipes');
		await button.click();
		await chip('Dessert').click();
		await expect(names).toHaveText(['Apple pie', 'Lemon bars']);
		await chip('Baking').click();
		await expect(page).toHaveURL(/\/recipes\?tag=Dessert&tag=Baking$/);
		await expect(selected).toHaveText(['Baking', 'Dessert']);
		await expect(names).toHaveText(['Apple pie']);
		await chip('Dessert').click();
		await expect(page).toHaveURL(/\/recipes\?tag=Baking$/);
		await expect(selected).toHaveText(['Baking']);
		await expect(names).toHaveText(['Apple pie', 'Banana bread']);
	});
});

test("can't see or change another household's recipe or its photo", async ({
	page,
	db,
	context,
	baseURL,
	person
}) => {
	const other = addPerson(db);
	expect(other.householdId).not.toBe(person.householdId);
	const jpeg = await makeJpeg(page, { width: 400, height: 300 });
	const key = addPhotoFiles(jpeg, jpeg);
	const dishId = addRecipe(db, other.householdId, {
		name: 'Secret stew',
		photoKey: key,
		steps: 'Simmer.',
		ingredients: [{ item: 'Beef', amount: 1, unit: 'lb' }]
	});
	db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, 4)'
	).run(other.householdId, dishId, other.userId);
	// Person 2 or the like, named by their first name in their own household (6.1).
	const rater = 'Person';

	for (const path of [`/recipes/${dishId}`, `/recipes/${dishId}/edit`, `/recipes/${dishId}/cook`]) {
		const response = await page.goto(path);
		expect(response?.status(), path).toBe(404);
		await expect(page.getByText('Secret stew')).toHaveCount(0);
		await expect(page.getByText(rater, { exact: true })).toHaveCount(0);
	}
	for (const path of [`/photos/${key}.jpg`, `/photos/${key}-thumb.jpg`]) {
		expect((await page.request.get(path)).status(), path).toBe(404);
	}

	const headers = { origin: baseURL ?? '', 'x-sveltekit-action': 'true' };
	const archive = await page.request.post(`/recipes/${dishId}?/archive`, { form: {}, headers });
	expect(archive.status()).toBe(404);
	const save = await page.request.post(`/recipes/${dishId}/edit?/save`, {
		multipart: { name: 'Mine now', servings: '4', tags: '', ingredients: '[]', removePhoto: '1' },
		headers
	});
	expect(save.status()).toBe(404);
	expect(
		db.prepare('select name, photo_key, archived_at from dishes where id = ?').get(dishId)
	).toEqual({ name: 'Secret stew', photo_key: key, archived_at: null });
	await page.goto('/recipes');
	await expect(page.getByText('Secret stew')).toHaveCount(0);

	// Its own household sees all of it.
	await signInAs(db, context, baseURL, other.userId);
	await page.goto(`/recipes/${dishId}`);
	await expect(page.getByRole('heading', { name: 'Secret stew' })).toBeVisible();
	await expect(page.getByRole('list', { name: 'Who rated' }).getByRole('listitem')).toHaveText([
		`${rater} ★★★★☆`
	]);
	await expectJpeg(page, `/photos/${key}.jpg`);
	await expectJpeg(page, `/photos/${key}-thumb.jpg`);
});

test('fits long names and words on a phone screen without scrolling sideways', async ({
	page,
	db,
	person
}) => {
	// As long as the editor allows, in single words that can't wrap at a space.
	const dishId = addRecipe(db, person.householdId, {
		name: 'N'.repeat(80),
		tags: ['T'.repeat(30)],
		steps: `${'x'.repeat(300)}\nAdd 2 cups.`,
		notes: 'y'.repeat(300),
		ingredients: [
			{ item: 'Z'.repeat(80), amount: 1.5, unit: 'u'.repeat(20), prepNote: 'q'.repeat(80) },
			{ item: 'Eggs', amount: 2, section: 'S'.repeat(60) }
		]
	});
	db.prepare('update dishes set source = ? where id = ?').run(
		`https://example.com/${'a'.repeat(400)}`,
		dishId
	);
	// So the Grouped view says when it was last made.
	addDinner(db, person.householdId, addDays(today(), -400), { dishes: [[dishId, 'main']] });
	const sideways = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);

	for (const path of [
		'/recipes',
		'/recipes?view=grouped',
		`/recipes/${dishId}?servings=7`,
		`/recipes/${dishId}/edit`,
		`/recipes/${dishId}/cook?servings=7`
	]) {
		await page.goto(path);
		expect(await sideways(), path).toBe(0);
	}
});

test('puts Import and New recipe under the title on a phone too narrow for them beside it', async ({
	page,
	person: _
}) => {
	const where = async (locator: Locator) => (await locator.boundingBox())!;
	const title = page.getByRole('heading', { level: 1 });
	const importLink = page.getByRole('link', { name: 'Import', exact: true });
	const newRecipe = page.getByRole('link', { name: 'New recipe', exact: true });
	await open(page, '/recipes');

	// On the Pixel 7 the tests run as, they're beside it, and it shows on one line.
	const beside = await where(title);
	expect((await where(newRecipe)).y).toBeLessThan(beside.y + beside.height);
	expect(await lineCount(title)).toBe(1);

	// Beside them on a 320 px phone, the title would break mid-word, as "Reci" and "pes", so they
	// go under it together, and it shows whole on one line. So does Archived recipes (MEA-159).
	await page.setViewportSize({ width: 320, height: 640 });
	for (const path of ['/recipes', '/recipes?archived=1']) {
		await open(page, path);
		const above = await where(title);
		expect(await lineCount(title), path).toBe(1);
		expect((await where(importLink)).y, path).toBeGreaterThanOrEqual(above.y + above.height);
		expect((await where(newRecipe)).y, path).toBe((await where(importLink)).y);
	}
});

test('puts the prep note under amount and unit on a phone too narrow for it beside them', async ({
	page,
	person: _
}) => {
	await open(page, '/recipes/new');
	const where = async (field: Locator) => (await field.boundingBox())!;
	const row = ingredientRow(page, 1);
	const item = row.getByRole('combobox', { name: 'Item', exact: true });
	const amount = row.getByLabel('Amount', { exact: true });
	const prepNote = row.getByLabel('Prep note', { exact: true });
	await prepNote.fill('finely chopped');

	// On the Pixel 7 the tests run as, it's beside them.
	expect((await where(prepNote)).y).toBe((await where(amount)).y);

	// Beside them on a 320 px phone, it would show about eight letters, so it goes under them,
	// across the row like the item, where "finely chopped" shows whole (MEA-159).
	await page.setViewportSize({ width: 320, height: 640 });
	const below = (await where(amount)).y + (await where(amount)).height;
	expect((await where(prepNote)).y).toBeGreaterThanOrEqual(below);
	const across = await where(item);
	expect(await where(prepNote)).toMatchObject({ x: across.x, width: across.width });
	const hidden = (input: HTMLInputElement) => input.scrollWidth - input.clientWidth;
	expect(await prepNote.evaluate(hidden)).toBe(0);
});

test('lays out the recipe in sections, top to bottom (MEA-285)', async ({ page, db, person }) => {
	const jpeg = await makeJpeg(page, { width: 800, height: 600 });
	const dishId = addRecipe(db, person.householdId, {
		...cookable,
		prepMinutes: 15,
		cookMinutes: 60,
		tags: ['Dessert', 'Baking'],
		photoKey: addPhotoFiles(jpeg, jpeg)
	});
	db.prepare('update dishes set tried = 1, source = ?, calories = 420 where id = ?').run(
		'https://example.com/pound-cake',
		dishId
	);
	db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, 5)'
	).run(person.householdId, dishId, person.userId);
	const where = async (locator: Locator) => (await locator.boundingBox())!;
	/** Checks each part starts under the one before it. */
	async function expectInOrder(parts: Locator[]) {
		let above = 0;
		for (const part of parts) {
			const box = await where(part);
			expect(box.y).toBeGreaterThanOrEqual(above);
			above = box.y + box.height;
		}
	}
	/** Checks the second is at the right of the first, on the same row. */
	async function expectBeside(left: Locator, right: Locator) {
		const first = await where(left);
		const second = await where(right);
		expect(second.x).toBeGreaterThanOrEqual(first.x + first.width);
		expect(second.y).toBeLessThan(first.y + first.height);
		expect(first.y).toBeLessThan(second.y + second.height);
	}
	const name = page.getByRole('heading', { name: 'Pound cake', level: 1 });
	const cook = page.getByRole('link', { name: 'Cook', exact: true });
	const ratings = section(page, 'Ratings');
	await open(page, `/recipes/${dishId}`);

	// In the order it's used: what the dish is, what to do with it, the recipe, details about it,
	// what the household thought of it, and managing it.
	await expectInOrder([
		page.getByRole('link', { name: '‹ Recipes', exact: true }),
		page.locator('img.photo'),
		name,
		page.locator('.summary'),
		page.locator('.times'),
		page.getByRole('list', { name: 'Tags' }),
		cook,
		section(page, 'Ingredients'),
		section(page, 'Steps'),
		section(page, 'Notes'),
		section(page, 'Details'),
		ratings,
		page.getByRole('button', { name: 'Print' })
	]);
	await expectAverage(page, '★ 5 (1)');
	await expect(page.locator('.summary .badge')).toHaveText('Tried');
	await expectBeside(name, page.getByRole('link', { name: 'Edit', exact: true }));
	await expectBeside(
		page.getByRole('button', { name: 'Print' }),
		page.getByRole('button', { name: 'Archive' })
	);

	// Cook fills its row, and Request keeps its own width beside it.
	await expectBeside(cook, requestButton(page));
	const row = await where(section(page, 'Ingredients'));
	const cookBox = await where(cook);
	const requestBox = await where(requestButton(page));
	expect(cookBox.x).toBe(row.x);
	expect(requestBox.x + requestBox.width).toBeCloseTo(row.x + row.width, 0);
	expect(requestBox.x - (cookBox.x + cookBox.width)).toBeLessThanOrEqual(8);
	expect(requestBox.width).toBeLessThan(cookBox.width);

	// Details has the source and the nutrition, each under its label. Ratings has Tried it, then
	// Your rating with the stars, then Everyone.
	await expect(section(page, 'Details').getByRole('heading', { level: 3 })).toHaveText([
		'Source',
		'Nutrition per serving'
	]);
	await expectInOrder([
		ratings.getByRole('checkbox', { name: 'Tried it' }),
		ratings.getByRole('group', { name: 'Your rating' }),
		ratings.locator('.everyone')
	]);
	await expectBeside(
		ratings.getByText('Your rating', { exact: true }),
		ratings.getByRole('group', { name: 'Your rating' })
	);
	await expect(ratings.locator('.everyone')).toContainText('Everyone');

	// Either part of Details is left out when it's empty, and the card when both are.
	const sourceId = addRecipe(db, person.householdId, { name: 'Oatmeal', steps: 'Simmer.' });
	db.prepare("update dishes set source = 'A cookbook' where id = ?").run(sourceId);
	await open(page, `/recipes/${sourceId}`);
	await expect(section(page, 'Details').getByRole('heading', { level: 3 })).toHaveText([
		'Source'
	]);
	const nutritionId = addRecipe(db, person.householdId, { name: 'Toast', steps: 'Toast.' });
	db.prepare('update dishes set calories = 150 where id = ?').run(nutritionId);
	await open(page, `/recipes/${nutritionId}`);
	await expect(section(page, 'Details').getByRole('heading', { level: 3 })).toHaveText([
		'Nutrition per serving'
	]);
	const plainId = addRecipe(db, person.householdId, { name: 'Rice', steps: 'Steam.' });
	await open(page, `/recipes/${plainId}`);
	await expect(section(page, 'Steps')).toBeVisible();
	await expect(section(page, 'Details')).toHaveCount(0);
	// With steps but no ingredients, the servings control is in the Steps heading.
	await expect(section(page, 'Steps').getByRole('button', { name: 'More servings' })).toBeVisible();
});

test('starts the ingredients on the first screen of a 448 × 843 phone (MEA-285)', async ({
	page,
	db,
	person
}) => {
	// The phone MEA-250 was sent from, with a recipe that has a photo, three tags, all three times
	// and the line under its name.
	const jpeg = await makeJpeg(page, { width: 1600, height: 1200 });
	const dishId = addRecipe(db, person.householdId, {
		...cookable,
		prepMinutes: 20,
		cookMinutes: 70,
		tags: ['Comfort food', 'Winter', 'Make ahead'],
		photoKey: addPhotoFiles(jpeg, jpeg)
	});
	db.prepare('update dishes set tried = 1 where id = ?').run(dishId);
	db.prepare(
		'insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, 4)'
	).run(person.householdId, dishId, person.userId);
	await page.setViewportSize({ width: 448, height: 843 });
	await open(page, `/recipes/${dishId}`);
	await loadedWidth(page.locator('img.photo'));
	await expect(page.locator('.times')).toContainText('Total');
	const tabBarTop = await page
		.getByRole('navigation', { name: 'Main' })
		.evaluate((bar) => bar.getBoundingClientRect().top);
	const first = (await ingredients(page).first().boundingBox())!;
	expect(first.y + first.height).toBeLessThanOrEqual(tabBarTop);
});

test('puts the servings control under Ingredients on a phone too narrow for it beside it', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, scaled);
	const where = async (locator: Locator) => (await locator.boundingBox())!;
	const heading = page.getByRole('heading', { name: 'Ingredients', level: 2 });
	const fewer = page.getByRole('button', { name: 'Fewer servings' });
	const more = page.getByRole('button', { name: 'More servings' });
	const yourRating = section(page, 'Ratings').getByText('Your rating', { exact: true });
	const stars = page.getByRole('group', { name: 'Your rating' });
	await open(page, `/recipes/${dishId}?servings=12`);

	// On the Pixel 7 the tests run as, the control is at the right of the heading, and the stars
	// are beside "Your rating".
	const beside = await where(heading);
	expect((await where(fewer)).x).toBeGreaterThan(beside.x + beside.width);
	expect((await where(fewer)).y).toBeLessThan(beside.y + beside.height);
	const label = await where(yourRating);
	expect((await where(stars)).y).toBeLessThan(label.y + label.height);

	// On a 320 px phone the control goes under the heading, still in its card, with "Scaled from"
	// under it, and the stars go under "Your rating". The page doesn't scroll sideways (MEA-159).
	await page.setViewportSize({ width: 320, height: 640 });
	const above = await where(heading);
	const control = await where(fewer);
	expect(control.y).toBeGreaterThanOrEqual(above.y + above.height);
	expect((await where(more)).y).toBe(control.y);
	const card = await where(section(page, 'Ingredients'));
	const right = await where(more);
	expect(right.x + right.width).toBeLessThanOrEqual(card.x + card.width);
	expect((await where(page.getByText('Scaled from 2 servings.'))).y).toBeGreaterThanOrEqual(
		control.y + control.height
	);
	const under = await where(yourRating);
	expect((await where(stars)).y).toBeGreaterThanOrEqual(under.y + under.height);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		)
	).toBe(0);
});

// The editor keeps Save and Cancel on screen, in a bar just above the tab bar, or above a phone's
// keyboard while it's open, with the feedback button at its right end (design 7, Edit recipe;
// MEA-299).

const saveButton = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const cancelLink = (page: Page) => page.getByRole('link', { name: 'Cancel', exact: true });
/** The bar Save and Cancel are in. */
const saveBar = (page: Page) => saveButton(page).locator('..');
const feedbackButton = (page: Page) => page.getByRole('button', { name: 'Send feedback' });
const tabBar = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/** Nine ingredients, which put the editor's Save several screens down a phone without the bar. */
const longRecipe = {
	name: 'Meatballs',
	ingredients: [
		'Ground beef',
		'Onion',
		'Garlic',
		'Bread crumbs',
		'Parmesan cheese',
		'Olive oil',
		'Yellow onions',
		'Crushed tomatoes',
		'Basil'
	].map((item) => ({ item, amount: 1, unit: 'cup' }))
};

/** Where the element is on the screen. */
async function boxOf(locator: Locator): Promise<Box> {
	return (await locator.boundingBox())!;
}

/** Where the element ends on the screen. */
async function bottomOf(locator: Locator): Promise<number> {
	const { y, height } = await boxOf(locator);
	return y + height;
}

/** Whether nothing covers the middle of the element, so a tap there reaches it. */
function uncovered(locator: Locator) {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return top !== null && element.contains(top);
	});
}

/** Scrolls the page `at` of the way down: 0 at its top, 1 at its end. */
async function scrollPart(page: Page, at: number) {
	await page.evaluate((at) => {
		const end = document.documentElement.scrollHeight - window.innerHeight;
		window.scrollTo(0, at * end);
	}, at);
}

/**
 * Save and Cancel show whole in their bar, which ends at `bottom` on the screen, each a tap
 * target, uncovered and clear of the feedback button.
 */
async function expectSaveBar(page: Page, bottom: number) {
	const bar = await boxOf(saveBar(page));
	expect(bar.y + bar.height).toBe(bottom);
	const feedback = await boxOf(feedbackButton(page));
	for (const control of [saveButton(page), cancelLink(page)]) {
		const shown = await boxOf(control);
		expect(shown.y).toBeGreaterThan(bar.y);
		expect(shown.y + shown.height).toBeLessThan(bar.y + bar.height);
		expect(shown.height).toBeGreaterThanOrEqual(44);
		expect(overlap(shown, feedback)).toBe(false);
		expect(await uncovered(control)).toBe(true);
	}
}

/** The end of the editor, its last field included, shows above the bar. */
async function expectEndAboveBar(page: Page) {
	await scrollPart(page, 1);
	const nutrition = await boxOf(section(page, 'Nutrition per serving'));
	expect(nutrition.y + nutrition.height).toBeLessThanOrEqual((await boxOf(saveBar(page))).y);
}

test('keeps Save and Cancel on screen above the tab bar, from the top of a long recipe to its end (MEA-299)', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, longRecipe);
	for (const path of [`/recipes/${dishId}/edit`, '/recipes/new']) {
		await open(page, path);
		// One Save and one Cancel, with Save still the main action.
		await expect(saveButton(page)).toHaveCount(1);
		await expect(cancelLink(page)).toHaveCount(1);
		await expect(saveButton(page)).toHaveClass(/\bprimary\b/);
		await expect(cancelLink(page)).not.toHaveClass(/\bprimary\b/);

		// At the top of the editor, partway down and at its end, the bar is just above the tab
		// bar, with the feedback button beside Cancel, uncovered.
		const tabsTop = (await boxOf(tabBar(page))).y;
		for (const at of [0, 0.5, 1]) {
			await scrollPart(page, at);
			await expectSaveBar(page, tabsTop);
			expect(await uncovered(feedbackButton(page))).toBe(true);
		}
		await expectEndAboveBar(page);
	}

	// Cancel still returns to the recipe, and Save still opens it, from anywhere in the editor.
	await open(page, `/recipes/${dishId}/edit`);
	await scrollPart(page, 0.5);
	await cancelLink(page).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
	await open(page, `/recipes/${dishId}/edit`);
	await scrollPart(page, 0.5);
	await ingredientRow(page, 5).getByLabel('Prep note', { exact: true }).fill('grated');
	await saveButton(page).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${dishId}$`));
	await expect(ingredients(page).nth(4)).toHaveText('1 cup Parmesan cheese, grated');
});

test('keeps Save and Cancel above the tab bar on a 320 px phone, sideways and on a computer (MEA-299)', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, longRecipe);
	for (const size of [
		{ width: 320, height: 640 },
		{ width: 863, height: 360 },
		{ width: 1280, height: 800 }
	]) {
		await page.setViewportSize(size);
		await open(page, `/recipes/${dishId}/edit`);
		const tabsTop = (await boxOf(tabBar(page))).y;
		for (const at of [0, 1]) {
			await scrollPart(page, at);
			await expectSaveBar(page, tabsTop);
		}
		await expectEndAboveBar(page);
		// Wider than a phone, Save and Cancel line up with the cards above them.
		if (size.width === 1280) {
			const card = await boxOf(section(page, 'Ingredients'));
			const save = await boxOf(saveButton(page));
			const cancel = await boxOf(cancelLink(page));
			expect(save.x).toBe(card.x);
			expect(cancel.x + cancel.width).toBe(card.x + card.width);
		}
	}
});

// As on the Grocery list, but clear of the bar rather than the feedback button (design 8; MEA-168).
test('keeps each control tabbed to clear of the header and the bar of Save and Cancel (MEA-299)', async ({
	page,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, {
		...longRecipe,
		ingredients: longRecipe.ingredients.slice(0, 3)
	});
	await open(page, `/recipes/${dishId}/edit`);
	const name = page.getByLabel('Name', { exact: true });
	const last = page.getByLabel('Fat (g)');
	const scrollY = () => page.evaluate(() => window.scrollY);
	const focused = (control: Locator) =>
		control.evaluate((element) => element === document.activeElement);
	const headerBottom = await bottomOf(page.getByRole('banner'));
	const barTop = (await boxOf(saveBar(page))).y;
	// The focus ring's 3 px outline and the 2 px gap inside it (app.css).
	const ring = 5;
	// A field's height for one line. The browser shows where typing goes in a box taller than
	// that, such as Steps, rather than all of it, so only its top, where that starts, has to show.
	const line = 44;

	// Down to the last field with Tab, then back up to Name with Shift+Tab, the page scrolling
	// along the way. Each control shows whole, or a tall box its top, with its focus ring.
	await name.focus();
	for (const [key, end] of [
		['Tab', last],
		['Shift+Tab', name]
	] as const) {
		const before = await scrollY();
		for (let presses = 0; presses < 100 && !(await focused(end)); presses += 1) {
			await page.keyboard.press(key);
			const control = (await page.locator(':focus').boundingBox())!;
			expect(control.y - ring).toBeGreaterThanOrEqual(headerBottom);
			expect(control.y + Math.min(control.height, line) + ring).toBeLessThanOrEqual(barTop);
		}
		await expect(end).toBeFocused();
		expect(await scrollY()).not.toBe(before);
	}

	// From the last field, Tab goes on to Save and then Cancel, in the bar, which leaves the page
	// where it is.
	await last.focus();
	const scrolled = await scrollY();
	await page.keyboard.press('Tab');
	await expect(saveButton(page)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(cancelLink(page)).toBeFocused();
	expect(await scrollY()).toBe(scrolled);
});

test("shows a failed save's problems above the bar, focusing the first (MEA-299)", async ({
	page,
	person: _
}) => {
	await open(page, '/recipes/new');
	const name = page.getByLabel('Name', { exact: true });
	const amount = ingredientRow(page, 6).getByLabel('Amount', { exact: true });
	const headerBottom = await bottomOf(page.getByRole('banner'));
	await name.fill('Meatballs');
	for (let row = 1; row <= 6; row += 1) {
		if (row > 1) await page.getByRole('button', { name: 'Add ingredient' }).click();
		await fillIngredient(ingredientRow(page, row), { amount: '1', unit: 'cup', item: `Item ${row}` });
	}
	// The last row's amount, just above the bar, is a range, which the server refuses with a
	// problem two lines long on this phone, under the row.
	await amount.fill('2-3');
	const barTop = (await boxOf(saveBar(page))).y;
	await amount.evaluate((field, barTop) => {
		window.scrollBy(0, field.getBoundingClientRect().bottom - (barTop - 12));
	}, barTop);
	await saveButton(page).click();

	// The amount has focus, and the page scrolls just far enough to show its problem whole above
	// the bar, with the amount still under the header.
	await expect(amount).toBeFocused();
	const range = 'Ingredient 6: enter one amount, and put a range like 2 to 3 in the prep note';
	await expect(amount).toHaveAccessibleDescription(range);
	const problem = ingredientRow(page, 6).getByText(range);
	const shown = await boxOf(problem);
	expect(shown.height).toBeGreaterThan(40);
	expect(shown.y + shown.height).toBeLessThanOrEqual(barTop);
	expect(barTop - (shown.y + shown.height)).toBeLessThan(16);
	expect(await uncovered(problem)).toBe(true);
	expect((await boxOf(amount)).y).toBeGreaterThanOrEqual(headerBottom);

	// With a problem further up too, a blank name, Save from the end of the editor focuses that
	// first one, with its problem above the bar as well.
	await name.fill('   ');
	await scrollPart(page, 1);
	await saveButton(page).click();
	await expect(name).toBeFocused();
	await expect(name).toHaveAccessibleDescription('Enter a recipe name');
	const nameProblem = page.getByText('Enter a recipe name');
	const nameShown = await boxOf(nameProblem);
	expect(nameShown.y + nameShown.height).toBeLessThanOrEqual(barTop);
	expect((await boxOf(name)).y).toBeGreaterThanOrEqual(headerBottom);
	expect(await uncovered(nameProblem)).toBe(true);
	await expect(page).toHaveURL(/\/recipes\/new$/);
});

test('keeps Save and Cancel above a phone keyboard, and the field typed in above them (MEA-299)', async ({
	page,
	db,
	person
}) => {
	// The Pixel 7's screen, which the tests run as.
	const screenHeight = 839;
	const dishId = addRecipe(db, person.householdId, longRecipe);
	await open(page, `/recipes/${dishId}/edit`);
	const tabsTop = (await boxOf(tabBar(page))).y;
	const headerBottom = await bottomOf(page.getByRole('banner'));
	// A field without suggestions, which would show over the bar under an item field.
	const prepNote = ingredientRow(page, 5).getByLabel('Prep note', { exact: true });
	const scrollY = () => page.evaluate(() => window.scrollY);
	// The field's bottom, with the room for its focus ring, is above the bar, and its top is under
	// the header.
	const expectFieldAboveBar = async () => {
		const field = await boxOf(prepNote);
		expect(field.y + field.height + 5).toBeLessThanOrEqual((await boxOf(saveBar(page))).y);
		expect(field.y).toBeGreaterThanOrEqual(headerBottom);
	};

	// A field just above the bar is tapped to type in it.
	const barTop = (await boxOf(saveBar(page))).y;
	await prepNote.evaluate((field, barTop) => {
		window.scrollBy(0, field.getBoundingClientRect().bottom - (barTop - 12));
		(field as HTMLElement).focus({ preventScroll: true });
	}, barTop);

	// The keyboard opens over the bottom of the screen, so the bar moves up to just above it,
	// and the page scrolls just far enough to show the field above the bar.
	await keyboard(page, 330);
	await expectSaveBar(page, screenHeight - 330);
	await expectFieldAboveBar();

	// A taller keyboard, as on a shorter phone, the same.
	await keyboard(page, 543);
	await expectSaveBar(page, screenHeight - 543);
	await expectFieldAboveBar();

	// Scrolled by hand, the page stays where it's scrolled to, even as the browser moves the visual
	// viewport down the window, and the bar goes with it, still just above the keyboard.
	await page.evaluate(() => window.scrollBy(0, -100));
	const byHand = await scrollY();
	await pan(page, 100);
	await expectSaveBar(page, 100 + screenHeight - 543);
	await pan(page, 0);
	await expectSaveBar(page, screenHeight - 543);
	expect(await scrollY()).toBe(byHand);

	// Once the keyboard closes, the bar is back above the tab bar, and the page stays put.
	await keyboard(page, 0);
	await expectSaveBar(page, tabsTop);
	expect(await scrollY()).toBe(byHand);
	await expect(prepNote).toBeFocused();
});

test("opens sheets over the bar of Save and Cancel, and shows Couldn't refresh above it (MEA-299)", async ({
	page,
	context,
	db,
	person
}) => {
	const dishId = addRecipe(db, person.householdId, longRecipe);
	await open(page, `/recipes/${dishId}/edit`);
	await scrollPart(page, 0.5);

	// Help's sheet goes over the bar, and its own buttons take a tap.
	await page.getByRole('button', { name: 'Help', exact: true }).click();
	const help = page.getByRole('dialog', { name: 'Help: Edit recipe' });
	await expect(help).toBeVisible();
	expect(await uncovered(saveButton(page))).toBe(false);
	expect(await uncovered(help.getByRole('button', { name: 'Close' }))).toBe(true);
	await help.getByRole('button', { name: 'Close' }).click();
	await expect(help).toBeHidden();

	// Coming back without a connection, Couldn't refresh shows above the bar, not over Save
	// (6.11).
	await context.setOffline(true);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	const stale = page.getByRole('status').filter({ hasText: "Couldn't refresh" });
	await expect(stale).toBeVisible();
	const shown = await boxOf(stale);
	expect(shown.y + shown.height).toBeLessThanOrEqual((await boxOf(saveBar(page))).y);
	expect(await uncovered(stale)).toBe(true);
	await expectSaveBar(page, (await boxOf(tabBar(page))).y);
	await context.setOffline(false);
	await expect(stale).toHaveCount(0);
});
