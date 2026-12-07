import { shoot, css, done } from '../harness.mjs';

// Mockup of the recipe page in the ticket's order: photo, name with Edit beside it (as on a party
// list), tags, times, servings, Cook, ingredients, steps, notes, source, nutrition, then one block
// with Tried it, the stars and average, the ratings list and Request, then Print and Archive.
const reorder = async (page) => {
	await page.evaluate(() => {
		const main = document.querySelector('main');
		const h1 = main.querySelector('h1');
		// The page's scoped style class, for the new title row.
		const scope = [...h1.classList].find((c) => c.startsWith('svelte-'));

		// Edit beside the name: the party list's <div class="title row"><h1 class="grow"> with a
		// quiet Edit. Edit stays the page's link, with the servings for the editor's Cancel.
		const title = document.createElement('div');
		title.className = `title row ${scope}`;
		h1.before(title);
		h1.classList.add('grow');
		const edit = main.querySelector('.actions a[href*="/edit"]');
		edit.classList.add('quiet');
		title.append(h1, edit);

		// One block for the household's parts, after nutrition, printed as before (none of it).
		const block = document.createElement('section');
		block.className = 'card no-print household';
		const parts = [
			main.querySelector('form[action="?/tried"]'),
			main.querySelector('form.rating'),
			main.querySelector('ul.ratings'),
			main.querySelector('form.request')
		].filter(Boolean);
		block.append(...parts);
		const archive = main.querySelector('form.archive');
		archive.before(block);

		// Print and Archive together at the end, in the actions' two even columns; Cook stays.
		archive.prepend(main.querySelector('.actions button'));
	});
	await css(
		page,
		`main .title h1 { margin: 0; }
		/* As button.quiet in app.css, which only styles buttons; Edit is a link. */
		main .title .button.quiet { background: none; border-color: transparent; color: var(--accent); padding-inline: 0.5rem; }
		main .household > :last-child { margin-bottom: 0; }
		main form.archive { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.5rem; }`
	);
};

// In a full-page capture the fixed tab bar and feedback button would stay where the first screen
// has them, over the ingredients. Pinned to the page's end instead, where scrolling down finds them.
const pinToEnd = (page) => css(page, 'body { position: relative; } nav.tabs, button.feedback { position: absolute !important; }');

await shoot({
	ticket: 'MEA-285',
	title: 'UI Review: Put cooking first on the recipe page',
	path: '/recipes/17',
	before: [
		{ caption: 'First screen: Tried it, ratings and Request; Cook and ingredients below it' },
		{ caption: 'Whole page (2,366 px)', prepare: pinToEnd, fullPage: true }
	],
	after: [
		{ caption: 'First screen: Edit beside the name, times, servings, Cook, Ingredients', prepare: reorder },
		{
			caption: 'Whole page: recipe first, then the household block, Print and Archive',
			prepare: async (page) => {
				await reorder(page);
				await pinToEnd(page);
			},
			fullPage: true
		}
	]
});
await done();
