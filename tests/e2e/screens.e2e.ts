import { standardPlace } from '../../src/lib/server/standard-items.ts';
import {
	addDays,
	addDinner,
	addItem,
	addPartyList,
	addPhotoFiles,
	addRecipe,
	addStore,
	expect,
	makeJpeg,
	open,
	sundayOf,
	test,
	today,
	type DinnerSeed
} from './fixtures.ts';

// Saves screenshots of the main screens for a visual review. Not a check.
test('screens', async ({ page, db, person }) => {
	const walmart = addStore(db, person.householdId, 'Walmart');
	addStore(db, person.householdId, 'Aldi');
	const now = Date.now();
	const add = db.prepare(
		'insert into items (household_id, name, place, notes, default_store_id, created_at) values (?, ?, ?, ?, ?, ?)'
	);
	const line = db.prepare(
		'insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, created_at, ordered_at, received_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)'
	);
	const rows: [string, string | null, number, string | null, number | null, string][] = [
		['Milk', null, 2, 'gal', walmart, 'to_order'],
		['Dog food', 'Purina Pro Plan, 30 lb', 1, 'bag', walmart, 'to_order'],
		['Bananas', null, 1, 'bunch', walmart, 'ordered'],
		['Paper towels', null, 6, 'rolls', null, 'to_order'],
		['Eggs', null, 1, 'dozen', walmart, 'received']
	];
	for (const [name, notes, quantity, unit, store, status] of rows) {
		const itemId = add.run(
			person.householdId,
			name,
			standardPlace(name),
			notes,
			store,
			now
		).lastInsertRowid;
		line.run(
			person.householdId,
			itemId,
			quantity,
			unit,
			store,
			status,
			now,
			status === 'to_order' ? null : now,
			status === 'received' ? now : null
		);
	}

	// Some items have an image, and the rest show an empty square in its place (MEA-294).
	const setImage = db.prepare('update items set photo_key = ? where household_id = ? and name = ?');
	for (const [name, hue] of [
		['Milk', 210],
		['Dog food', 30],
		['Eggs', 45]
	] as const) {
		const key = addPhotoFiles(
			await makeJpeg(page, { width: 1600, height: 1200, hue }),
			await makeJpeg(page, { width: 400, height: 300, hue })
		);
		setImage.run(key, person.householdId, name);
	}

	// Some are counted, and the household always has one (design 6.20).
	const setStock = db.prepare(
		'update items set stock_quantity = ?, stock_unit = ?, always_have = ? where household_id = ? and name = ?'
	);
	setStock.run(1.5, 'gal', 0, person.householdId, 'Milk');
	setStock.run(6, null, 0, person.householdId, 'Eggs');
	setStock.run(null, null, 1, person.householdId, 'Paper towels');

	// Two have a minimum, and there's less coffee than that (design 6.20, MEA-334).
	db.prepare(
		"update items set minimum_quantity = 1, minimum_unit = 'gal' where household_id = ? and name = 'Milk'"
	).run(person.householdId);
	addItem(db, person.householdId, 'Coffee', {
		stock: { quantity: 0, unit: 'bag' },
		minimum: { quantity: 1, unit: 'bag' }
	});

	// A planned dinner needs more eggs, and Meals asks about the rest (design 6.8, MEA-333).
	addItem(db, person.householdId, 'Bacon', { stock: { quantity: 1, unit: 'pack' } });
	const frittata = addRecipe(db, person.householdId, {
		name: 'Frittata',
		ingredients: [
			{ item: 'Eggs', amount: 8 },
			{ item: 'Bacon', amount: 0.5, unit: 'lb' },
			{ item: 'Butter', amount: 2, unit: 'tbsp' }
		]
	});
	addDinner(db, person.householdId, today(), { dishes: [[frittata, 'main']] });

	const shot = (name: string) =>
		page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });

	await open(page, '/groceries');
	await shot('groceries');
	await page.emulateMedia({ colorScheme: 'dark' });
	await shot('groceries-dark');
	await page.emulateMedia({ colorScheme: 'light' });
	await page.getByRole('combobox', { name: 'Item' }).fill('Mi');
	await shot('suggestions');
	await page.getByRole('combobox', { name: 'Item' }).fill('');
	// A store's Mark all, from its ⋯ (MEA-290).
	await page.getByRole('button', { name: 'Actions for Walmart' }).click();
	await shot('store-actions');
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: /^Dog food/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Got fewer' }).click();
	await shot('edit-sheet');
	await page.keyboard.press('Escape');
	await page.getByText('More', { exact: true }).click();
	await shot('more');
	await open(page, '/groceries/items');
	await shot('items');
	await page.getByRole('button', { name: /^Milk/ }).click();
	await shot('item-sheet');
	await page.goto('/groceries/history');
	await shot('history');

	// A party list with a thing on the grocery list, one bought and the rest still to add.
	const party = addPartyList(db, person.householdId, 'Birthday party', [
		{ item: 'Milk', quantity: 1, unit: 'gal' },
		{ item: 'Balloons', quantity: 12 },
		{ item: 'Paper plates', quantity: 2, unit: 'packs' },
		{ item: 'Ice cream', quantity: 2, unit: 'quarts' }
	]);
	addPartyList(db, person.householdId, 'Game night');
	await open(page, `/groceries/parties/${party}`);
	await page.getByRole('button', { name: 'Add to Groceries: Milk' }).click();
	await page.getByRole('button', { name: 'Mark bought: Balloons' }).click();
	await expect(page.getByRole('button', { name: 'Undo bought: Balloons' })).toBeVisible();
	await expect(page.getByRole('listitem').filter({ hasText: 'Milk' })).toContainText('On Groceries');
	await shot('party-list');
	await page.emulateMedia({ colorScheme: 'dark' });
	await shot('party-list-dark');
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/groceries/parties');
	await shot('party-lists');
	await page.goto('/household');
	await shot('household');
	await page.context().clearCookies();
	await page.goto('/login');
	await shot('login');
});

// The same for the recipe screens, in the light theme.
test('recipe screens', async ({ page, db, person }) => {
	const photo = (hue: number) =>
		Promise.all([
			makeJpeg(page, { width: 1600, height: 1200, hue }),
			makeJpeg(page, { width: 400, height: 300, hue })
		]).then(([full, thumb]) => addPhotoFiles(full, thumb));

	const cakeId = addRecipe(db, person.householdId, {
		name: 'Pound cake',
		servings: 8,
		prepMinutes: 20,
		cookMinutes: 70,
		tags: ['Dessert', 'Baking'],
		photoKey: await photo(30),
		steps: [
			'Heat the oven to 325°F and butter a loaf pan.',
			'Cream the butter and sugar until light, about 5 minutes.',
			'Beat in the eggs one at a time, then 1 tsp of vanilla.',
			'Fold in the flour and salt.',
			'Bake for 60 to 70 minutes, until a skewer comes out clean.',
			'Whisk the glaze and pour it over the warm cake.'
		].join('\n'),
		notes: 'Keeps for a week, wrapped.\nFreezes well.',
		ingredients: [
			{ item: 'Butter', amount: 1, unit: 'cup', prepNote: 'softened' },
			{ item: 'Sugar', amount: 1.5, unit: 'cup' },
			{ item: 'Eggs', amount: 4, prepNote: 'room temperature' },
			{ item: 'Vanilla', amount: 1, unit: 'tsp' },
			{ item: 'Flour', amount: 2, unit: 'cup', prepNote: 'sifted' },
			{ item: 'Salt' },
			{ item: 'Powdered sugar', amount: 1, unit: 'cup', section: 'For the glaze' },
			{ item: 'Lemon juice', amount: 2, unit: 'tbsp', section: 'For the glaze' }
		]
	});
	db.prepare(
		'update dishes set source = ?, calories = 420, protein_g = 5, carbs_g = 52, fat_g = 21 where id = ?'
	).run('https://example.com/pound-cake', cakeId);
	const tacosId = addRecipe(db, person.householdId, {
		name: 'Chicken tacos',
		cookMinutes: 30,
		tags: ['Dinner', 'Quick'],
		photoKey: await photo(100),
		ingredients: [
			{ item: 'Chicken thighs', amount: 1.5, unit: 'lb' },
			{ item: 'Tortillas', amount: 8 }
		]
	});
	addRecipe(db, person.householdId, { name: 'Grandma’s chili', tags: ['Dinner'] });
	addRecipe(db, person.householdId, {
		name: 'Lemon bars',
		prepMinutes: 15,
		cookMinutes: 45,
		tags: ['Dessert'],
		steps: 'Mix.\nBake.'
	});
	addDinner(db, person.householdId, addDays(today(), -3), { dishes: [[tacosId, 'main']] });
	addDinner(db, person.householdId, addDays(today(), -90), { dishes: [[cakeId, 'dessert']] });
	const shot = (name: string) =>
		page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });

	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/recipes');
	await shot('recipes');
	await page.goto('/recipes?view=grouped');
	await shot('recipes-grouped');
	await page.goto(`/recipes/${cakeId}?servings=12`);
	await shot('recipe');
	await page.goto(`/recipes/${cakeId}/edit`);
	await shot('recipe-editor');
	await open(page, `/recipes/${cakeId}/cook?servings=12`);
	await page.getByRole('checkbox', { name: /Butter, softened/ }).tap();
	await page.getByRole('checkbox', { name: /^1\. Heat the oven/ }).tap();
	await shot('cooking');
});

// The menu screens, in the light theme: the week, a dinner and Copy a dinner.
test('menu screens', async ({ page, db, person }) => {
	const recipe = (
		name: string,
		servings: number,
		ingredients: Parameters<typeof addRecipe>[2]['ingredients'] = []
	) => addRecipe(db, person.householdId, { name, servings, ingredients });
	const chicken = recipe('Roast chicken', 4, [
		{ item: 'Whole chicken', amount: 1 },
		{ item: 'Butter', amount: 2, unit: 'tbsp' },
		{ item: 'Lemons', amount: 1 },
		{ item: 'Salt' }
	]);
	const mash = recipe('Mashed potatoes', 4, [
		{ item: 'Potatoes', amount: 2, unit: 'lb' },
		{ item: 'Butter', amount: 4, unit: 'tbsp' },
		{ item: 'Milk', amount: 0.5, unit: 'cup' }
	]);
	const beans = recipe('Green beans', 4, [{ item: 'Green beans', amount: 1, unit: 'lb' }]);
	const tacos = recipe('Chicken tacos', 4, [
		{ item: 'Chicken thighs', amount: 1.5, unit: 'lb' },
		{ item: 'Tortillas', amount: 8 },
		{ item: 'Salsa', amount: 1, unit: 'cup' }
	]);
	const rice = recipe('Rice', 4);
	const potatoSalad = recipe('Potato salad', 8, [
		{ item: 'Potatoes', amount: 3, unit: 'lb' },
		{ item: 'Eggs', amount: 4 },
		{ item: 'Mayonnaise', amount: 1, unit: 'cup' }
	]);
	const lasagna = recipe('Lasagna', 8, [
		{ item: 'Lasagna noodles', amount: 1, unit: 'box' },
		{ item: 'Ricotta', amount: 15, unit: 'oz' },
		{ item: 'Mozzarella', amount: 1, unit: 'lb' },
		{ item: 'Marinara', amount: 3, unit: 'cup' }
	]);
	const caesar = recipe('Caesar salad', 4, [{ item: 'Romaine', amount: 2, unit: 'heads' }]);
	const bread = recipe('Garlic bread', 6, [
		{ item: 'Baguette', amount: 1 },
		{ item: 'Butter', amount: 4, unit: 'tbsp' }
	]);
	const cake = recipe('Pound cake', 8, [
		{ item: 'Flour', amount: 2, unit: 'cup' },
		{ item: 'Butter', amount: 1, unit: 'cup' },
		{ item: 'Sugar', amount: 1.5, unit: 'cup' },
		{ item: 'Eggs', amount: 4 }
	]);
	// Some dishes have a recipe photo, which the dinner shows beside them (MEA-269), and the rest
	// show as they did before.
	const setPhoto = db.prepare('update dishes set photo_key = ? where id = ?');
	for (const [dishId, hue] of [
		[lasagna, 10],
		[bread, 35],
		[cake, 45]
	] as const) {
		const key = addPhotoFiles(
			await makeJpeg(page, { width: 1200, height: 900, hue }),
			await makeJpeg(page, { width: 400, height: 300, hue })
		);
		setPhoto.run(key, dishId);
	}

	// A dinner for each weekday but Saturday, from this week's Sunday through the next 7 days.
	const byWeekday: (DinnerSeed | null)[] = [
		{
			servings: 6,
			note: 'Grandparents over',
			dishes: [
				[chicken, 'main'],
				[mash, 'side'],
				[beans, 'side']
			]
		},
		{ type: 'leftovers', note: 'Roast chicken' },
		{
			dishes: [
				[tacos, 'main'],
				[rice, 'side']
			]
		},
		{ type: 'eat_out', restaurantName: 'Thai Garden', note: 'Table for 4 at 7' },
		{ type: 'going', servings: 8, note: 'Potluck at the Smiths', dishes: [[potatoSalad, 'main']] },
		{
			servings: 6,
			note: 'Movie night',
			dishes: [
				[lasagna, 'main'],
				[caesar, 'side'],
				[bread, 'side'],
				[cake, 'dessert']
			]
		},
		null
	];
	const sunday = sundayOf(today());
	for (let date = sunday; date <= addDays(today(), 6); date = addDays(date, 1)) {
		const seed = byWeekday[new Date(`${date}T00:00:00Z`).getUTCDay()];
		if (seed) addDinner(db, person.householdId, date, seed);
	}
	// Past dinners to copy.
	for (const weeksAgo of [1, 2, 3]) {
		addDinner(db, person.householdId, addDays(sunday, -7 * weeksAgo + 2), {
			dishes: [
				[tacos, 'main'],
				[rice, 'side']
			]
		});
	}
	addDinner(db, person.householdId, addDays(sunday, -9), {
		dishes: [
			[lasagna, 'main'],
			[caesar, 'side']
		]
	});

	// A full-page shot draws the fixed tab bar over the middle of a long page, where it hides the
	// dinner's servings. A viewport as tall as the page puts it at the foot instead.
	const shot = async (name: string) => {
		const phone = page.viewportSize();
		const height = await page.evaluate(() => document.documentElement.scrollHeight);
		if (phone) await page.setViewportSize({ width: phone.width, height });
		await page.screenshot({ path: `test-results/screens/${name}.png` });
		if (phone) await page.setViewportSize(phone);
	};

	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/menu');
	await shot('menu');
	await open(page, `/menu/${addDays(sunday, 5)}`);
	await shot('dinner');
	// A sheet as a phone shows it, over the screen, once it has slid up.
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await page.getByRole('dialog', { name: 'Copy a dinner' }).getByRole('listitem').first().waitFor();
	await page.screenshot({ path: 'test-results/screens/copy-dinner.png', animations: 'disabled' });
});

// Reports with a few months of dinners and groceries, in both themes (design 7, Reports).
test('report screens', async ({ page, db, person }) => {
	const { householdId } = person;
	const dish = (name: string) => addRecipe(db, householdId, { name });
	const chicken = dish('Roast chicken');
	const mash = dish('Mashed potatoes');
	const beans = dish('Green beans');
	const caesar = dish('Caesar salad');
	const mains = [
		dish('Chicken tacos'),
		dish('Spaghetti and meatballs'),
		chicken,
		dish('Lasagna'),
		dish('Grilled cheese and tomato soup'),
		dish('Pancakes'),
		dish('Fried rice'),
		dish('Turkey chili')
	];
	const plan = (daysAgo: number, seed: DinnerSeed) =>
		addDinner(db, householdId, addDays(today(), -daysAgo), seed);
	for (let day = 1; day <= 85; day += 1) {
		if (day % 7 === 0) {
			const restaurantName = ['Thai Garden', 'Olive Garden', 'Pho 99'][day % 3];
			plan(day, { type: 'eat_out', restaurantName });
		} else if (day % 5 === 0) {
			plan(day, { type: 'leftovers' });
		} else if (day % 11 === 0) {
			plan(day, { type: 'going', dishes: [[caesar, 'main']] });
		} else {
			const main = mains[day % mains.length]!;
			plan(day, {
				dishes:
					main === chicken
						? [
								[chicken, 'main'],
								[mash, 'side'],
								[beans, 'side']
							]
						: [[main, 'main']]
			});
		}
	}
	const stew = dish('Beef stew');
	for (const daysAgo of [120, 180, 240, 300]) plan(daysAgo, { dishes: [[stew, 'main']] });
	const roast = dish('Pot roast');
	for (const daysAgo of [150, 210, 330]) plan(daysAgo, { dishes: [[roast, 'main']] });

	const walmart = addStore(db, householdId, 'Walmart');
	const received = db.prepare(
		`insert into grocery_needs (household_id, item_id, quantity, store_id, status, created_at, received_at)
		values (?, ?, 1, ?, 'received', ?, ?)`
	);
	const bought: [string, number][] = [
		['Milk', 12],
		['Bananas', 10],
		['Eggs', 8],
		['Bread', 7],
		['Apples', 5],
		['Coffee', 4],
		['Chicken thighs', 4],
		['Tortillas', 3],
		['Cheddar cheese', 3],
		['Spinach', 2],
		['Paper towels', 1]
	];
	for (const [name, times] of bought) {
		const itemId = addItem(db, householdId, name);
		for (let week = 0; week < times; week += 1) {
			const at = Date.now() - (week * 7 + 1) * 24 * 60 * 60 * 1000;
			received.run(householdId, itemId, walmart, at - 60_000, at);
		}
	}

	const shot = (name: string) =>
		page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, '/reports');
	await shot('reports');
	await page.emulateMedia({ colorScheme: 'dark' });
	await shot('reports-dark');
});
