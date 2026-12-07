import { shoot, css, done } from '../harness.mjs';
// Sunday, Dec 13 has no dinner. "After" builds Ideas from the household's real lists:
// - the active requests: DayRequests' own rows, with Edit and Add, moved up from the end;
// - the five most-made dinners: the first five of Copy a dinner's list, cloned from its sheet
//   (opening it asks the page's copyGroups action, which changes nothing, as tapping it does);
// - up to five Forgotten Favorites: the first five Reports lists (read from /reports), shown as
//   Copy a dinner shows a past dinner, with Reports' own "Last planned" line.
// The rest of the page stays as it is, under Ideas.
const ideas = async (page) => {
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.locator('dialog[open]');
	await sheet.locator('.group').first().waitFor();
	await page.evaluate(() => {
		const list = document.querySelector('dialog[open] ul.groups');
		window.__copy = { list: list.cloneNode(false), items: [...list.children].slice(0, 5).map((li) => li.cloneNode(true)) };
	});
	await sheet.getByRole('button', { name: 'Close' }).click();
	await page.locator('dialog[open]').waitFor({ state: 'detached' });
	const favorites = await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(await (await fetch('/reports')).text(), 'text/html');
		return [...doc.querySelectorAll('section[aria-labelledby="forgotten"] li')].slice(0, 5).map((li) => ({
			name: li.querySelector('.name').textContent.trim(),
			detail: li.querySelector('.detail').textContent.trim()
		}));
	});
	await css(page, `
		.ideas h3 { margin: 1rem 0 0.25rem; }
		.ideas .groups { margin-top: 0.5rem; }
	`);
	await page.evaluate((favorites) => {
		const main = document.querySelector('main');
		const requests = main.querySelector('section.requests');
		const heading = (text) => Object.assign(document.createElement('h3'), { textContent: text });
		const ideas = document.createElement('section');
		ideas.className = 'card ideas';
		ideas.innerHTML = '<h2>Ideas</h2>';
		ideas.append(heading('Requests'), requests.querySelector('ul.list'));
		const { list, items } = window.__copy;
		for (const li of items) li.querySelector('button').type = 'button';
		list.append(...items);
		ideas.append(heading('Most made'), list);
		const forgotten = list.cloneNode(false);
		for (const { name, detail } of favorites) {
			const li = items[0].cloneNode(true);
			li.querySelector('.names').textContent = name;
			li.querySelector('.made').textContent = detail;
			forgotten.append(li);
		}
		ideas.append(heading('Forgotten Favorites'), forgotten);
		main.querySelector('p.unplanned').after(ideas);
		requests.remove();
	}, favorites);
};

/** Scrolls so the heading with this text sits just under the header, or to the top or bottom. */
const scrollTo = (page, where) =>
	page.evaluate((where) => {
		document.activeElement?.blur();
		if (where === 'top') return window.scrollTo(0, 0);
		if (where === 'bottom') return window.scrollTo(0, document.documentElement.scrollHeight);
		const target = [...document.querySelectorAll('main h3')].find((h) => h.textContent === where);
		const header = document.querySelector('header').getBoundingClientRect().bottom;
		window.scrollTo(0, target.getBoundingClientRect().top + window.scrollY - header - 12);
	}, where);

await shoot({
	ticket: 'MEA-292',
	title: 'UI Review: Suggest dinners on an unplanned day',
	path: '/menu/2026-12-13',
	before: [
		{ caption: 'First screen: type, dishes and servings, no suggestions' },
		{ caption: 'End of the page: Copy a dinner, then the requests', prepare: (page) => scrollTo(page, 'bottom') }
	],
	after: [
		{
			caption: 'Ideas leads: the active requests with Add',
			prepare: async (page) => { await ideas(page); await scrollTo(page, 'top'); }
		},
		{
			caption: "The five most-made dinners from Copy a dinner's list",
			prepare: async (page) => { await ideas(page); await scrollTo(page, 'Most made'); }
		},
		{
			caption: 'Five Forgotten Favorites, then the page as now',
			prepare: async (page) => { await ideas(page); await scrollTo(page, 'Forgotten Favorites'); }
		}
	]
});
await done();
