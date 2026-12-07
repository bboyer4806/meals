import { shoot, css, settle, done } from '../harness.mjs';

// Older releases fold the way the grocery list's store groups and the Menu's Completed requests
// do: a details card whose summary has the arrow that turns as it opens, then the heading. The
// summary holds the version and the release's "Released" line; the newest release stays as now.
const FOLD_CSS = `
	details.release { padding-block: 0.25rem; }
	details.release summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		cursor: pointer;
		list-style: none;
	}
	details.release summary::-webkit-details-marker { display: none; }
	details.release summary::before {
		content: '▸';
		color: var(--muted);
		transition: transform 0.15s;
	}
	details.release[open] > summary::before { transform: rotate(90deg); }
	details.release summary h2 { margin: 0; flex: 1; }
	details.release ul { margin-top: 0.5rem; }
`;

/** Folds every release but the newest, keeping the page's own heading, date and lines. */
async function fold(page) {
	await css(page, FOLD_CSS);
	await page.evaluate(() => {
		for (const card of [...document.querySelectorAll('main > section.card')].slice(1)) {
			const details = document.createElement('details');
			details.className = 'card release';
			const summary = document.createElement('summary');
			const released = document.createElement('span');
			released.className = 'muted';
			released.textContent = card.querySelector('p.muted').textContent;
			summary.append(card.querySelector('h2'), released);
			details.append(summary, card.querySelector('ul'));
			card.replaceWith(details);
		}
	});
}

// The same place in every frame: the end of 1.22 under the header, then what follows it.
async function toEndOfNewest(page) {
	await page.evaluate(() => {
		const newest = document.querySelector('main > section.card');
		const header = document.querySelector('header').getBoundingClientRect().height;
		scrollTo(0, newest.getBoundingClientRect().bottom + scrollY - header - 190);
	});
	await settle(page);
}

const height = (page) => page.evaluate(() => document.documentElement.scrollHeight);

await shoot({
	ticket: 'MEA-304',
	title: "UI Review: Fold older releases on What's new",
	path: '/whats-new',
	before: [
		{
			caption: 'End of 1.22, then 1.21 and every older release in full (20,725 px page)',
			prepare: async (page) => {
				console.log('before height', await height(page));
				await toEndOfNewest(page);
			}
		}
	],
	after: [
		{
			caption: '1.22 in full, then each older release folded under its version and date',
			prepare: async (page) => {
				await fold(page);
				console.log('after height', await height(page));
				await toEndOfNewest(page);
			}
		},
		{
			caption: '1.21 opened with a tap',
			prepare: async (page) => {
				await fold(page);
				await page.locator('details.release summary', { hasText: '1.21' }).click();
				console.log('after height, 1.21 open', await height(page));
				await toEndOfNewest(page);
			}
		}
	]
});
await done();
