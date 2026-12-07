import { shoot, settle, done } from '../harness.mjs';

const INTRO =
	"Every item you can add, common groceries included. An item's store is the one it was last ordered or bought from.";

// MEA-297: an item with no usual store and nothing bought shows its name alone. Its store line
// reads just "No store yet" now; an item with a store, or bought, keeps its line as it is.
async function proposed(page) {
	await page.evaluate((intro) => {
		document.querySelector('main h1 + p.muted').textContent = intro;
		for (const row of document.querySelectorAll('ul.list > li')) {
			const lines = row.querySelectorAll('.text > .muted.small');
			const store = lines[lines.length - 1];
			if (store.textContent.trim() === 'No store yet') store.remove();
		}
	}, INTRO);
	await settle(page);
}

/** The page's height and the rows on screen between the header and the tab bar. */
async function measure(page, label) {
	const m = await page.evaluate(() => {
		const top = document.querySelector('header').getBoundingClientRect().bottom;
		const bottom = document.querySelector('nav.tabs').getBoundingClientRect().top;
		const rows = [...document.querySelectorAll('ul.list > li')].map((li) => li.getBoundingClientRect());
		const heights = rows.map((r) => Math.round(r.height));
		const count = (h) => heights.filter((x) => x === h).length;
		return {
			pageHeight: document.documentElement.scrollHeight,
			rows: rows.length,
			wholeOnScreen: rows.filter((r) => r.top >= top && r.bottom <= bottom).length,
			partlyOnScreen: rows.filter((r) => r.bottom > top && r.top < bottom).length,
			commonRowHeights: [...new Set(heights)].sort((a, b) => count(b) - count(a)).slice(0, 4).map((h) => `${h}px x${count(h)}`)
		};
	});
	console.log(label, JSON.stringify(m));
}

// The same place in both frames of the second pair: Apple Juice at the top, under the header.
async function toApples(page) {
	await page.evaluate(() => {
		const row = [...document.querySelectorAll('ul.list > li')].find((li) => li.querySelector('.name').textContent === 'Apple Juice');
		const header = document.querySelector('header').getBoundingClientRect().bottom;
		scrollTo(0, scrollY + row.getBoundingClientRect().top - header - 8);
	});
	await settle(page);
}

await shoot({
	ticket: 'MEA-297',
	title: 'UI Review: Shorten the Items list',
	path: '/groceries/items',
	before: [
		{
			caption: 'Intro says "Everything you\'ve added"; nearly every row says No store yet (22,320 px page)',
			prepare: (page) => measure(page, 'before')
		},
		{
			caption: 'Further down: Apples and Avocados show their store; the rest say No store yet',
			prepare: toApples
		}
	],
	after: [
		{
			caption: 'New intro; no store and nothing bought shows the name alone, same row height (22,231 px)',
			prepare: async (page) => {
				await proposed(page);
				await measure(page, 'after');
			}
		},
		{
			caption: 'Apples and Avocados keep their line; Baby Carrots, with no image, is one line',
			prepare: async (page) => {
				await proposed(page);
				await toApples(page);
			}
		}
	]
});
await done();
