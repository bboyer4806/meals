// Seeds a realistic household for the UI review screenshots. "Today" is Fri 2026-12-11 (Chicago).
import { readFileSync, writeFileSync } from 'node:fs';
import { open, newSession } from './db.mjs';
const db = open();
const H = 1;
const users = JSON.parse(readFileSync('/tmp/uitools/users.json', 'utf8'));
const NOW = Date.parse('2026-12-11T23:30:00Z');
const at = (date, hour = 18) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00-06:00`);

db.transaction(() => {
	// Members: Jordan (set up the household), Casey, and Alex, who hasn't seen the tour.
	db.prepare('update users set tour_seen = ?, whats_new_seen = ? where id = ?').run(NOW, '1.22', users.jordan.id);
	const addMember = (name, tourSeen) => Number(db.prepare('insert into users (household_id, google_sub, email, name, created_at, tour_seen, whats_new_seen) values (?, ?, ?, ?, ?, ?, ?)').run(H, `sub-${name}`, `${name.toLowerCase()}@example.com`, name, NOW, tourSeen, '1.22').lastInsertRowid);
	const casey = addMember('Casey', NOW);
	const alex = addMember('Alex', null);
	users.casey = { id: casey, token: newSession(db, casey) };
	users.alex = { id: alex, token: newSession(db, alex) };

	const store = (name) => Number(db.prepare('insert into stores (household_id, name) values (?, ?)').run(H, name).lastInsertRowid);
	const S = { costco: store('Costco'), kroger: store('Kroger'), tj: store("Trader Joe's") };

	const item = (name) => {
		const found = db.prepare('select id from items where household_id = ? and lower(name) = lower(?)').pluck().get(H, name);
		if (found !== undefined) return found;
		return Number(db.prepare('insert into items (household_id, name, created_at, standard_image_checked_at) values (?, ?, ?, ?)').run(H, name, NOW, NOW).lastInsertRowid);
	};
	const dish = (name) => {
		const found = db.prepare('select id from dishes where household_id = ? and lower(name) = lower(?)').pluck().get(H, name);
		if (found !== undefined) return found;
		return Number(db.prepare('insert into dishes (household_id, name, servings, created_at, updated_at) values (?, ?, 4, ?, ?)').run(H, name, NOW, NOW).lastInsertRowid);
	};
	const recipe = (name, r) => {
		const id = dish(name);
		db.prepare(`update dishes set servings = ?, prep_minutes = ?, cook_minutes = ?, steps = ?, notes = ?, source = ?, calories = ?, protein_g = ?, carbs_g = ?, fat_g = ?, tried = ?, updated_at = ? where id = ?`)
			.run(r.servings ?? 4, r.prep ?? null, r.cook ?? null, r.steps ?? null, r.notes ?? null, r.source ?? null, r.calories ?? null, r.protein ?? null, r.carbs ?? null, r.fat ?? null, r.tried ? 1 : 0, NOW, id);
		for (const tag of r.tags ?? []) db.prepare('insert into dish_tags (household_id, dish_id, tag) values (?, ?, ?)').run(H, id, tag);
		(r.ingredients ?? []).forEach(([section, amount, unit, itemName, prep], position) =>
			db.prepare('insert into dish_ingredients (household_id, dish_id, position, section, amount, unit, item_id, prep_note) values (?, ?, ?, ?, ?, ?, ?, ?)')
				.run(H, id, position, section, amount, unit, item(itemName), prep));
		for (const [userId, stars] of r.ratings ?? []) db.prepare('insert into dish_ratings (household_id, dish_id, user_id, stars) values (?, ?, ?, ?)').run(H, id, userId, stars);
		return id;
	};
	const J = users.jordan.id;

	recipe('Chicken Parmesan', {
		servings: 4, prep: 20, cook: 35, tried: true, tags: ['Italian', 'Family favorite', 'Weeknight'],
		calories: 520, protein: 42, carbs: 28, fat: 26, source: "Grandma Rosa's recipe card",
		notes: 'Serve over spaghetti. The kids like extra mozzarella on theirs.',
		steps: 'Heat the oven to 425°F.\nDip each piece of chicken in the egg, then press it into the bread crumbs mixed with the Parmesan.\nBrown the chicken in the olive oil, 3 minutes a side, and move it to a baking dish.\nCook the onion and garlic until soft, add the tomatoes and simmer for 10 minutes.\nSpoon the sauce over the chicken, top with the mozzarella and bake for 15 to 20 minutes.',
		ingredients: [
			['Chicken', 2, null, 'Chicken Breasts', 'halved lengthwise'],
			['Chicken', 1, null, 'Eggs', 'beaten'],
			['Chicken', 1, 'cup', 'Bread Crumbs', null],
			['Chicken', 0.5, 'cup', 'Parmesan Cheese', 'grated'],
			['Chicken', 2, 'tbsp', 'Olive Oil', null],
			['Sauce', 1, null, 'Yellow Onions', 'finely chopped'],
			['Sauce', 3, 'clove', 'Garlic', 'minced'],
			['Sauce', 28, 'oz', 'Crushed Tomatoes', null],
			['Sauce', 1.5, 'cup', 'Mozzarella Cheese', 'shredded']
		],
		ratings: [[J, 5], [casey, 4]]
	});
	recipe('Tacos', {
		servings: 4, prep: 10, cook: 15, tried: true, tags: ['Mexican', 'Kid favorite', 'Weeknight', 'Quick'],
		steps: 'Brown the beef and drain.\nStir in the taco seasoning and water and simmer 5 minutes.\nWarm the tortillas and set out the toppings.',
		ingredients: [[null, 1, 'lb', 'Ground Beef', null], [null, 1, 'packet', 'Taco Seasoning', null], [null, 8, null, 'Tortillas', null], [null, 1, 'cup', 'Shredded Cheese', null], [null, 1, null, 'Avocados', 'sliced'], [null, 0.5, 'cup', 'Salsa', null]],
		ratings: [[J, 5], [casey, 5]]
	});
	recipe('Spaghetti', {
		servings: 6, prep: 10, cook: 30, tried: true, tags: ['Italian', 'Kid favorite', 'Freezer friendly'],
		steps: 'Brown the sausage with the onion.\nAdd the sauce and simmer 20 minutes.\nCook the spaghetti and toss with the sauce.',
		ingredients: [[null, 1, 'lb', 'Spaghetti', null], [null, 1, 'lb', 'Italian Sausage', null], [null, 1, null, 'Yellow Onions', 'diced'], [null, 24, 'oz', 'Pasta Sauce', null]],
		ratings: [[J, 4], [casey, 3]]
	});
	recipe('Baked Salmon', {
		servings: 4, prep: 5, cook: 15, tried: true, tags: ['Seafood', 'Healthy', 'Quick'],
		steps: 'Heat the oven to 400°F.\nLay the salmon on a sheet pan, brush with butter and season.\nTop with lemon slices and bake 12 to 15 minutes.',
		ingredients: [[null, 1.5, 'lb', 'Salmon', null], [null, 2, 'tbsp', 'Butter', 'melted'], [null, 0.5, null, 'Lemons', 'sliced'], [null, 1, 'clove', 'Garlic', 'minced']],
		ratings: [[J, 4]]
	});
	recipe('Chili', { servings: 8, prep: 15, cook: 60, tried: true, tags: ['Slow cooker', 'Comfort food', 'Freezer friendly'],
		ingredients: [[null, 2, 'lb', 'Ground Beef', null], [null, 2, null, 'Kidney Beans', 'drained'], [null, 28, 'oz', 'Diced Tomatoes', null], [null, 1, null, 'Yellow Onions', 'chopped'], [null, 3, 'tbsp', 'Chili Powder', null]],
		steps: 'Brown the beef with the onion.\nAdd everything else and simmer for an hour.', ratings: [[J, 4], [casey, 5]] });
	recipe('Lasagna', { servings: 8, prep: 30, cook: 60, tried: true, tags: ['Italian', 'Comfort food', 'Holiday'], ratings: [[J, 5], [casey, 5]],
		ingredients: [[null, 1, 'box', 'Lasagna Noodles', null], [null, 1, 'lb', 'Italian Sausage', null], [null, 24, 'oz', 'Pasta Sauce', null], [null, 2, 'cup', 'Mozzarella Cheese', 'shredded']],
		steps: 'Brown the sausage and stir in the sauce.\nLayer noodles, sauce and cheese three times.\nBake covered for 45 minutes, then uncovered for 15.' });
	recipe('Beef Stew', { servings: 6, prep: 20, cook: 120, tags: ['Slow cooker', 'Comfort food', 'Soup'], ratings: [[casey, 4]] });
	recipe('Pancakes', { servings: 4, prep: 5, cook: 15, tags: ['Breakfast', 'Kid favorite'], ingredients: [[null, 2, 'cup', 'Pancake Mix', null], [null, 1, null, 'Eggs', null], [null, 1, 'cup', 'Milk', null]], steps: 'Whisk everything together.\nCook on a hot griddle until bubbles form, then flip.' });
	recipe('Beef Stroganoff', { servings: 4, prep: 15, cook: 25, tags: ['Comfort food', 'Weeknight'], ingredients: [[null, 1, 'lb', 'Stew Meat', 'thinly sliced'], [null, 8, 'oz', 'Mushrooms', 'sliced'], [null, 12, 'oz', 'Egg Noodles', null], [null, 1, 'cup', 'Sour Cream', null]], steps: 'Sear the beef and set aside.\nCook the mushrooms, add broth and simmer.\nStir in the sour cream and beef, and serve over noodles.' });
	recipe('Thai Basil Chicken', { servings: 4, prep: 15, cook: 10, tags: ['Asian', 'Spicy', 'Quick'], ingredients: [[null, 1, 'lb', 'Chicken Thighs', 'chopped'], [null, 3, 'clove', 'Garlic', null], [null, 2, 'tbsp', 'Soy Sauce', null], [null, 1, 'cup', 'Thai Basil', null]], steps: 'Stir-fry the garlic and chicken.\nAdd the sauces, then the basil.' });
	recipe("Grandma's Meatballs", { servings: 6, prep: 25, cook: 30, tried: true, tags: ['Italian', 'Holiday', 'Freezer friendly'], ratings: [[J, 5], [casey, 5]] });
	recipe('Shrimp Scampi', { servings: 4, prep: 10, cook: 10, tags: ['Seafood', 'Date night', 'Quick'] });
	recipe('Vegetable Curry', { servings: 4, prep: 15, cook: 25, tags: ['Vegetarian', 'Spicy', 'Asian'] });
	recipe('Grilled Chicken', { tags: ['Grill', 'Healthy'], tried: true, ratings: [[J, 3]] });
	recipe('Hamburgers', { tags: ['Grill', 'Kid favorite'], tried: true, ratings: [[J, 4], [casey, 4]] });
	recipe('Chicken Noodle Soup', { tags: ['Soup', 'Comfort food'], tried: true });
	recipe('Tomato Soup', { tags: ['Soup', 'Vegetarian'] });
	recipe('Pizza', { tags: ['Kid favorite', 'Italian'] });
	recipe('Macaroni and Cheese', { tags: ['Kid favorite', 'Vegetarian'] });
	recipe('Salad', { tags: ['Healthy', 'Vegetarian'] });
	recipe('Banana Bread', { tags: ['Breakfast', 'Baking'] });
	recipe('Chocolate Cake', { tags: ['Baking', 'Holiday'] });

	// Dinners. History back to April gives most-made dinners and Forgotten Favorites (3+ times,
	// last more than 90 days ago).
	const dinner = (date, type, dishes = [], extra = {}) => {
		const id = Number(db.prepare('insert into dinners (household_id, date, label, type, restaurant_name, note, servings, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
			.run(H, date, extra.label ?? null, type, extra.restaurant ?? null, extra.note ?? null, extra.servings ?? 4, at(date, 9), at(date, 9)).lastInsertRowid);
		dishes.forEach(([name, role]) => db.prepare('insert into dinner_dishes (household_id, dinner_id, dish_id, role) values (?, ?, ?, ?)').run(H, id, dish(name), role));
		return id;
	};
	const addDays = (date, days) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
	const rotation = [
		[['Tacos', 'main'], ['Mixed Fruit', 'side']],
		[['Spaghetti', 'main'], ['Garlic Bread', 'side'], ['Salad', 'side']],
		[['Baked Chicken', 'main'], ['Mashed Potatoes', 'side'], ['Green Beans', 'side']],
		[['Hamburgers', 'main'], ['French Fries', 'side']],
		[['Chicken Parmesan', 'main'], ['Salad', 'side']],
		[['Pizza', 'main']]
	];
	const forgotten = [
		[['Lasagna', 'main'], ['Garlic Bread', 'side']],
		[['BBQ Pulled Pork', 'main'], ['Coleslaw', 'side']],
		[['Beef Stew', 'main'], ['Dinner Rolls', 'side']],
		[['Chicken Noodle Soup', 'main']],
		[["Grandma's Meatballs", 'main'], ['Spaghetti', 'side']]
	];
	let n = 0;
	for (let date = '2026-04-05'; date < '2026-12-06'; date = addDays(date, 2)) {
		n += 1;
		const summer = date < '2026-09-01';
		if (summer && n % 4 === 0) dinner(date, 'cook', forgotten[(n / 4) % forgotten.length]);
		else if (n % 9 === 0) dinner(date, 'eat_out', [], { restaurant: ['Thai Garden', 'Pho Saigon', "Lou Malnati's"][n % 3] });
		else dinner(date, 'cook', rotation[n % rotation.length]);
	}
	// This week, Sun Dec 6 to Sat Dec 12; today is Friday.
	dinner('2026-12-06', 'cook', [['Baked Chicken', 'main'], ['Mashed Potatoes', 'side'], ['Green Beans', 'side']]);
	dinner('2026-12-07', 'cook', [['Tacos', 'main'], ['Mixed Fruit', 'side']]);
	dinner('2026-12-08', 'leftovers', [], { note: 'Finish the tacos' });
	dinner('2026-12-09', 'eat_out', [], { restaurant: 'Thai Garden', note: "Casey's birthday" });
	dinner('2026-12-10', 'cook', [['Spaghetti', 'main'], ['Garlic Bread', 'side'], ['Salad', 'side']]);
	dinner('2026-12-11', 'cook', [['Chicken Parmesan', 'main'], ['Salad', 'side'], ['Garlic Bread', 'side']], { note: 'Casey has practice until 6:30, so eat at 7.' });
	dinner('2026-12-12', 'going', [['Brownies', 'dessert']], { note: "Potluck at the Nguyens'", servings: 12 });
	// Next week, partly planned.
	dinner('2026-12-14', 'cook', [['Chili', 'main'], ['Corn on the Cob', 'side']]);
	dinner('2026-12-16', 'cook', [['Baked Salmon', 'main'], ['Rice', 'side'], ['Steamed Broccoli', 'side']]);

	// Requests.
	const request = (userId, kind, name, note, dishName, daysAgo) => db.prepare('insert into dish_requests (household_id, user_id, kind, name, note, dish_id, created_at) values (?, ?, ?, ?, ?, ?, ?)')
		.run(H, userId, kind, name, note, dishName ? dish(dishName) : null, NOW - daysAgo * 864e5);
	request(casey, 'dish', 'Beef Stroganoff', 'The one with mushrooms, please!', 'Beef Stroganoff', 6);
	request(J, 'restaurant', 'Pho Saigon', 'Maybe next Friday?', null, 3);
	request(alex, 'dish', 'Lasagna', null, 'Lasagna', 1);

	// Grocery list.
	const need = (itemName, quantity, unit, storeId, status, extra = {}) => {
		const created = extra.created ?? NOW - 2 * 864e5;
		const ordered = status === 'to_order' ? null : (extra.ordered ?? NOW - 864e5);
		const received = status === 'received' ? (extra.received ?? NOW) : null;
		return Number(db.prepare('insert into grocery_needs (household_id, item_id, quantity, unit, store_id, status, note, created_at, ordered_at, received_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
			.run(H, item(itemName), quantity, unit, storeId, status, extra.note ?? null, created, ordered, received).lastInsertRowid);
	};
	const setStore = (itemName, storeId) => db.prepare('update items set default_store_id = ? where id = ?').run(storeId, item(itemName));
	// To Order
	need('Milk', 2, 'gallon', S.costco, 'to_order');
	need('Eggs', 2, 'dozen', S.costco, 'to_order');
	need('Chicken Breasts', 3, 'lb', S.costco, 'to_order', { note: 'For Chicken Parmesan' });
	need('Paper Towels', 1, null, S.costco, 'to_order');
	need('Bananas', 1, 'bunch', S.kroger, 'to_order');
	need('Yellow Onions', 3, null, S.kroger, 'to_order');
	need("Kids' Yogurt Tubes", 2, 'box', S.kroger, 'to_order');
	need('Mozzarella Cheese', 1, null, S.kroger, 'to_order');
	need('Everything Bagel Seasoning', 1, null, S.tj, 'to_order');
	need('Birthday Candles', 1, 'pack', null, 'to_order');
	need('Sparkling Water', 1, 'case', null, 'to_order');
	need('Thai Basil', 1, 'bunch', null, 'to_order');
	// Ordered
	need('Coffee', 2, 'bag', S.costco, 'ordered');
	need('Toilet Paper', 1, null, S.costco, 'ordered');
	need('Garlic Bread', 1, null, S.kroger, 'ordered');
	for (const [name, storeId] of [['Milk', S.costco], ['Eggs', S.costco], ['Chicken Breasts', S.costco], ['Paper Towels', S.costco], ['Coffee', S.costco], ['Toilet Paper', S.costco], ['Bananas', S.kroger], ['Yellow Onions', S.kroger], ["Kids' Yogurt Tubes", S.kroger], ['Mozzarella Cheese', S.kroger], ['Garlic Bread', S.kroger], ['Everything Bagel Seasoning', S.tj]]) setStore(name, storeId);
	// History: received over the last weeks.
	const history = [
		['Milk', 2, 'gallon', S.costco], ['Eggs', 2, 'dozen', S.costco], ['Bananas', 1, 'bunch', S.kroger], ['Ground Beef', 2, 'lb', S.costco],
		['Tortillas', 1, 'pack', S.kroger], ['Shredded Cheese', 1, 'bag', S.costco], ['Apples', 3, 'lb', S.kroger], ['Spaghetti', 2, 'box', S.kroger],
		['Pasta Sauce', 2, 'jar', S.tj], ['Salmon', 1.5, 'lb', S.costco], ['Lemons', 3, null, S.kroger], ['Strawberries', 2, 'lb', S.costco],
		['Greek Yogurt', 1, 'tub', S.tj], ['Coffee', 1, 'bag', S.tj], ['Dish Soap', 1, null, S.costco], ['Avocados', 4, null, S.tj],
		['Hamburger Buns', 1, 'pack', S.kroger], ['Orange Juice', 1, null, S.costco]
	];
	history.forEach(([name, quantity, unit, storeId], i) => {
		const day = addDays('2026-12-10', -Math.floor(i / 3) * 3);
		need(name, quantity, unit, storeId, 'received', { created: at(day, 8) - 864e5, ordered: at(day, 8), received: at(day, 17) });
		if (db.prepare('select default_store_id from items where id = ?').pluck().get(item(name)) === null) setStore(name, storeId);
	});

	// Party list: two things already on Groceries.
	const listId = Number(db.prepare('insert into party_lists (household_id, name, created_at) values (?, ?, ?)').run(H, 'Holiday Open House', NOW - 3 * 864e5).lastInsertRowid);
	const thing = (name, quantity, unit) => Number(db.prepare('insert into party_items (household_id, party_list_id, item_id, quantity, unit, created_at) values (?, ?, ?, ?, ?, ?)').run(H, listId, item(name), quantity, unit, NOW).lastInsertRowid);
	const onList = (partyItemId, needId, quantity) => db.prepare('insert into party_allocations (household_id, party_item_id, need_id, quantity) values (?, ?, ?, ?)').run(H, partyItemId, needId, quantity);
	thing('Tortilla Chips', 3, 'bag');
	thing('Salsa', 2, 'jar');
	const soda = thing('Soda', 4, 'case');
	onList(soda, need('Soda', 4, 'case', S.costco, 'to_order'), 4);
	thing('Hummus', 2, 'tub');
	thing('Baby Carrots', 2, 'bag');
	thing('Napkins', 2, 'pack');
	thing('Paper Plates', 1, 'pack');
	thing('Ice', 4, 'bag');
	thing('Sparkling Cider', 6, 'bottle');
})();
writeFileSync('/tmp/uitools/users.json', JSON.stringify(users, null, 2));
console.log(db.prepare('select (select count(*) from dinners) d, (select count(*) from grocery_needs) g, (select count(*) from items) i, (select count(*) from dishes) dishes').get());
