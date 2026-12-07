import { shoot, css, done } from '../harness.mjs';
// Friday, Dec 11. The date becomes plain text and Move a quiet button with the calendar icon at
// the end of the date's row, as Edit sits beside a party list's name. Add to party list and Clear
// go into one "More actions" button beside Copy a dinner (not "More", which the header already
// has), which opens a dropdown made from the header's More menu (its markup and classes). Clear's
// own row under the actions goes.
const mockup = async (page, open) => {
	await css(page, `
		.title .move { margin-left: auto; }
		.title .move svg { flex: none; width: 1.1em; height: 1.1em; fill: none; stroke: var(--accent);
			stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
		.actions .more { position: relative; display: grid; }
	`);
	await page.evaluate((open) => {
		const title = document.querySelector('.title');
		const h1 = title.querySelector('h1');
		const date = h1.querySelector('button.date');
		const icon = date.querySelector('svg');
		h1.textContent = date.textContent.trim();
		const move = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet move' });
		move.append(icon, 'Move');
		title.append(move);

		const actions = document.querySelector('.actions');
		[...actions.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add to party list').remove();
		const wrap = Object.assign(document.createElement('div'), { className: 'more' });
		wrap.append(Object.assign(document.createElement('button'), { type: 'button', textContent: 'More actions' }));
		const header = document.querySelector('header details.menu');
		const scope = [...header.classList].find((c) => c.startsWith('svelte-'));
		const menu = Object.assign(document.createElement('div'), { className: `menu ${scope}` });
		const nav = header.querySelector('nav').cloneNode(false);
		nav.setAttribute('aria-label', 'More actions');
		for (const [text, color] of [['Add to party list', 'var(--text)'], ['Clear', 'var(--danger)']]) {
			const item = Object.assign(document.createElement('button'), { type: 'button', className: `quiet ${scope}`, textContent: text });
			item.style.color = color;
			nav.append(item);
		}
		// The header's nav shows whenever it's in the page (its details element hides it there),
		// so it goes in only when the menu is open.
		if (open) {
			menu.append(nav);
			wrap.append(menu);
		}
		actions.append(wrap);
		document.querySelector('form.clear').remove();
	}, open);
};

/** The details card just under the header, so the actions show, the same in every frame. */
const toActions = (page) =>
	page.evaluate(() => {
		document.activeElement?.blur();
		const card = document.querySelector('form[action="?/details"]');
		const header = document.querySelector('header').getBoundingClientRect().bottom;
		window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - header - 12);
	});

await shoot({
	ticket: 'MEA-303',
	title: "UI Review: Label Move and group a dinner's less-used actions",
	path: '/menu/2026-12-11',
	before: [
		{ caption: 'Move is the calendar icon after the date' },
		{ caption: 'Add to party list and Clear each take room under the dinner', prepare: toActions }
	],
	after: [
		{ caption: 'Move, with its icon, beside the date', prepare: (page) => mockup(page, false) },
		{
			caption: 'One More actions button beside Copy a dinner; Clear\'s row is gone',
			prepare: async (page) => { await mockup(page, false); await toActions(page); }
		},
		{
			caption: 'More actions opened: Add to party list and Clear',
			prepare: async (page) => { await mockup(page, true); await toActions(page); }
		}
	]
});
await done();
