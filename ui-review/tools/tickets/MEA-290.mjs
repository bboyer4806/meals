import { shoot, settle, done } from '../harness.mjs';

/**
 * Puts one compact button in each store group's heading, styled as Help and More are in the
 * header (a button with 0.75rem side padding), and hides the row of two full buttons. With
 * `openStore`, that store's button shows its menu, cloned from the header's More menu, holding the
 * two actions the group offers now. Nothing is pressed or sent.
 */
function mockHeadings(openStore = null) {
	return (page) =>
		page.evaluate((openStore) => {
			const more = document.querySelector('header details.menu');
			const scope = [...more.classList].find((c) => c.startsWith('svelte-'));
			for (const group of document.querySelectorAll('details.group')) {
				const actions = group.querySelector('.group-actions');
				if (!actions) continue; // "No store" has none, as now.
				const summary = group.querySelector('summary');
				const name = summary.querySelector('h2').textContent;
				const labels = [...actions.querySelectorAll(':scope > form > button')].map((b) => b.textContent);
				actions.style.display = 'none';

				const menu = document.createElement('span');
				menu.className = `menu ${scope}`;
				const button = document.createElement('button');
				button.type = 'button';
				button.textContent = 'Mark all';
				button.setAttribute('aria-label', `Mark all ${name} items`);
				button.setAttribute('aria-haspopup', 'menu');
				button.setAttribute('aria-expanded', String(name === openStore));
				// As Help: "Matches More beside it."
				button.style.padding = '0 0.75rem';
				menu.append(button);
				if (name === openStore) {
					const nav = more.querySelector('nav').cloneNode(false);
					nav.setAttribute('aria-label', `Mark all ${name} items`);
					nav.style.zIndex = '1';
					for (const label of labels) {
						const item = document.createElement('button');
						item.type = 'button';
						item.className = `quiet ${scope}`;
						item.textContent = label;
						nav.append(item);
					}
					menu.append(nav);
				}
				// Between the store's name and its count, so every group's count stays at the right.
				summary.insertBefore(menu, summary.querySelector('.muted'));
			}
		}, openStore);
}

/**
 * Makes the window as tall as the page, so the whole list shows with the tab bar at its end
 * rather than across the middle, as a full-page screenshot leaves the fixed tab bar.
 */
async function wholePage(page) {
	const height = await page.evaluate(() => document.documentElement.scrollHeight);
	await page.setViewportSize({ width: 412, height });
	await settle(page);
}

/** Scrolls Costco's group to just under the header. */
const toCostco = (page) =>
	page.evaluate(() => {
		const costco = [...document.querySelectorAll('details.group')].find(
			(g) => g.querySelector('h2').textContent === 'Costco'
		);
		const header = document.querySelector('header').getBoundingClientRect().height;
		window.scrollTo(0, costco.getBoundingClientRect().top + window.scrollY - header - 12);
	});

await shoot({
	ticket: 'MEA-290',
	title: "UI Review: Move Mark all ordered and Mark all received into each store's heading",
	path: '/groceries',
	before: [
		{ caption: 'Whole list: a row of Mark all buttons opens each store group', prepare: wholePage },
		{ caption: 'Costco group: its two buttons before its lines', prepare: toCostco }
	],
	after: [
		{
			caption: 'Whole list: one Mark all button in each store heading, none for No store',
			prepare: async (page) => {
				await mockHeadings()(page);
				await wholePage(page);
			}
		},
		{
			caption: "Costco's Mark all opened: Mark all ordered and Mark all received",
			prepare: async (page) => {
				await mockHeadings('Costco')(page);
				await toCostco(page);
			}
		}
	]
});
await done();
