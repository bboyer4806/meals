import { shoot, done } from '../harness.mjs';

// Ingredient lists with a count of 1 or less shown with the item's singular name. Only counts
// (an amount with no unit, design 6.5) change: "1 cup Bread Crumbs" keeps its plural. The rule
// goes by the amount shown, so scaled amounts change too. Singulars are a known list, as the
// ticket's technical plan says, here just the names these frames show.
const SINGULAR = { Eggs: 'Egg', 'Yellow Onions': 'Yellow Onion', Lemons: 'Lemon' };
const singular = (page) =>
	page.evaluate((names) => {
		for (const strong of document.querySelectorAll('main li strong')) {
			// "1", "1/2", "2/3": a count of 1 or less. "1 cup" or "1 1/2" isn't one.
			if (!/^(1|\d+\/\d+)$/.test(strong.textContent.trim())) continue;
			for (let node = strong.nextSibling; node; node = node.nextSibling) {
				if (node.nodeType !== Node.TEXT_NODE) continue;
				const name = node.textContent.trim();
				if (names[name]) {
					node.textContent = node.textContent.replace(name, names[name]);
					break;
				}
			}
		}
	}, SINGULAR);

// The Ingredients card at the top of the screen, under the header.
const toIngredients = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('main section.card')]
			.find((card) => card.querySelector('h2')?.textContent === 'Ingredients')
			.scrollIntoView({ block: 'start' })
	);

const after = (prepare) => async (page) => {
	await singular(page);
	if (prepare) await prepare(page);
};

await shoot({
	ticket: 'MEA-301',
	title: 'UI Review: Say 1 Egg, not 1 Eggs, in recipe amounts',
	before: [
		{ caption: 'Chicken Parmesan: 1 Eggs, 1 Yellow Onions', path: '/recipes/17', prepare: toIngredients },
		{ caption: 'Baked Salmon: 1/2 Lemons', path: '/recipes/28', prepare: toIngredients },
		{ caption: 'Cooking view: 1 Eggs, 1 Yellow Onions', path: '/recipes/17/cook' },
		{
			caption: "Spaghetti at 4 of its 6 servings, as Thursday's dinner opens it: 2/3 Yellow Onions",
			path: '/recipes/3?servings=4',
			prepare: toIngredients
		}
	],
	after: [
		{ caption: '1 Egg, 1 Yellow Onion; 1 cup Bread Crumbs stays', path: '/recipes/17', prepare: after(toIngredients) },
		{ caption: '1/2 Lemon', path: '/recipes/28', prepare: after(toIngredients) },
		{ caption: 'Cooking view: 1 Egg, 1 Yellow Onion', path: '/recipes/17/cook', prepare: after() },
		{ caption: 'Scaled amounts too: 2/3 Yellow Onion', path: '/recipes/3?servings=4', prepare: after(toIngredients) }
	]
});
await done();
