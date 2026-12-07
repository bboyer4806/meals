import { shoot, css, done } from '../harness.mjs';

// Mockup of the Recipes page with List and Grouped gone, Last made added to Sort, Import out of
// the title row, and Show archived plus "Import from a CSV file" after the list. The tag chips
// stay as they are (MEA-209 covers them).
const trim = async (page, { lastMade = false } = {}) => {
	await page.evaluate((lastMade) => {
		const main = document.querySelector('main');
		// The component's scoped style class, so a new element gets the page's own styles.
		const scope = [...document.querySelector('.title').classList].find((c) => c.startsWith('svelte-'));

		// New recipe stays beside the title; Import leaves it.
		document.querySelector('.title a[href="/recipes/import"]').remove();

		// No view switch.
		document.querySelector('ul.views').remove();

		// Sort: Name, Rating and Last made. Grouped's page has no select, so it gets the list's.
		const form = document.querySelector('form.search');
		let select = form.querySelector('select#sort');
		if (!select) {
			form.querySelector('input[name="view"]')?.remove();
			form.insertAdjacentHTML(
				'beforeend',
				`<label class="visually-hidden" for="sort">Sort</label>` +
					`<select class="sort ${scope}" id="sort" name="sort">` +
					`<option value="name">Name</option><option value="rating">Rating</option></select>`
			);
			select = form.querySelector('select#sort');
		}
		select.insertAdjacentHTML('beforeend', '<option value="lastMade">Last made</option>');
		select.value = lastMade ? 'lastMade' : 'name';

		// Show archived and the CSV import go after the list, as two links like the Groceries
		// title's Items, Grocery History and Party lists.
		const archived = [...main.querySelectorAll(':scope > p')].find((p) => p.textContent.trim() === 'Show archived');
		archived.classList.add('row', 'end-links');
		archived.insertAdjacentHTML('beforeend', '<a class="link-tap" href="/recipes/import">Import from a CSV file</a>');
		main.append(archived);
	}, lastMade);
	await css(page, 'main > p.end-links { flex-wrap: wrap; }');
};

// Thumbnails load lazily, so after scrolling, wait for the ones on screen to load.
const toEnd = async (page) => {
	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
	await page.waitForFunction(() =>
		[...document.images]
			.filter((img) => { const box = img.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; })
			.every((img) => img.complete && img.naturalWidth > 0)
	);
};

await shoot({
	ticket: 'MEA-286',
	title: 'UI Review: Trim the controls above the Recipes list',
	path: '/recipes',
	before: [
		{ caption: 'First recipe at 662 px, under the controls and 7 rows of tags' },
		{ caption: 'Grouped, picked with the List and Grouped buttons', path: '/recipes?view=grouped' },
		{ caption: 'End of the list: nothing after the last recipe', prepare: toEnd }
	],
	after: [
		{ caption: 'New recipe beside the title; first recipe up 112 px, at 550 px', prepare: (page) => trim(page) },
		{
			caption: 'Sort set to Last made shows the Grouped groups',
			path: '/recipes?view=grouped',
			prepare: (page) => trim(page, { lastMade: true })
		},
		{
			caption: 'Show archived and Import from a CSV file at the end',
			prepare: async (page) => {
				await trim(page);
				await toEnd(page);
			}
		}
	]
});
await done();
