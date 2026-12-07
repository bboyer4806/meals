import { shoot, done } from '../harness.mjs';

// Mid-list on Recipes, where cards with and without a recipe sit together: Baked Salmon and
// Beef Stroganoff have ingredients and steps; the rest are names only.
// Thumbnails load lazily, so after scrolling, wait for the ones on screen to load.
const scroll = async (page) => {
	await page.evaluate(() => window.scrollTo(0, 1100));
	await page.waitForFunction(() =>
		[...document.images]
			.filter((img) => { const box = img.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; })
			.every((img) => img.complete && img.naturalWidth > 0)
	);
};

// A "Recipe" badge in the "No recipe" label's place, with its classes, on cards for dishes with
// ingredients or steps (the cards that have no "No recipe" now); no badge on the others.
const mark = (page) =>
	page.evaluate(() => {
		const template = document.querySelector('a.recipe .text .badge').cloneNode();
		template.textContent = 'Recipe';
		for (const card of document.querySelectorAll('a.recipe')) {
			const label = card.querySelector('.text .badge');
			if (label) label.remove();
			else card.querySelector('.text').append(template.cloneNode(true));
		}
	});

await shoot({
	ticket: 'MEA-298',
	title: "UI Review: Mark recipes that have details instead of those that don't",
	path: '/recipes',
	before: [{ caption: 'No recipe on 76 of 85 cards; the 2 recipes here have no label', prepare: scroll }],
	after: [
		{
			caption: 'Recipe on Baked Salmon and Beef Stroganoff, no badge on the rest',
			prepare: async (page) => {
				await mark(page);
				await scroll(page);
			}
		}
	]
});
await done();
