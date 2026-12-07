import { shoot, css, settle, done } from '../harness.mjs';

// The week's days, not the weeks a swipe shows beside them.
const DAYS = 'ol.days:not(.beside) a.day';

// After: each day before today is one dimmed line, "Sun, Dec 6 · Baked Chicken", with no line
// through it. What it was is the restaurant for Eating out, else the first role's dishes (Main
// when it has one), else the type, as for Leftovers, else "Not planned". Today and later days
// lose only "Cooking at home"; Eating out, Bringing a dish and Leftovers stay.
const shorten = async (page) => {
	await page.evaluate((selector) => {
		for (const day of document.querySelectorAll(selector)) {
			if (!day.classList.contains('past')) {
				for (const type of day.querySelectorAll('.type')) {
					if (type.textContent.trim() === 'Cooking at home') type.remove();
				}
				continue;
			}
			const what =
				day.querySelector('.restaurant-name')?.textContent ??
				day.querySelector('.dishes .names')?.textContent ??
				day.querySelector('.type')?.textContent ??
				day.querySelector('.muted')?.textContent ??
				'';
			// The date line stays as it is (its .when and .date spans); the rest of the day goes.
			const when = day.querySelector('.when');
			for (const child of [...day.children]) if (child !== when) child.remove();
			const dot = document.createElement('span');
			dot.textContent = '·';
			dot.setAttribute('aria-hidden', 'true');
			const summary = document.createElement('span');
			summary.className = 'past-what';
			summary.textContent = what.trim();
			when.querySelector('.date').after(dot, summary);
		}
	}, DAYS);
	await css(
		page,
		`main a.day.card.past { text-decoration: none; color: var(--muted); }
		main a.day.card.past .when { align-items: baseline; min-width: 0; }
		main a.day.card.past .past-what { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`
	);
	await settle(page);
};

// The page from the top to just past Saturday's row as it is now (1,191 px down), so both show
// the whole week. A full-page capture leaves the fixed tab bar and feedback button where the first
// screen has them, across the middle of the page, so this view leaves them out.
const WEEK_CLIP = { x: 0, y: 0, width: 412, height: 1200 };
const withoutTabs = (page) => css(page, 'nav.tabs, button.feedback { visibility: hidden; }');

await shoot({
	ticket: 'MEA-284',
	title: "UI Review: Shorten the Menu's day rows",
	path: '/menu',
	before: [
		{ caption: 'Friday: crossed-off days fill the screen, tonight needs a scroll' },
		{
			caption: 'Whole week as one page, tab bar left out',
			prepare: withoutTabs,
			fullPage: true,
			clip: WEEK_CLIP
		}
	],
	after: [
		{ caption: 'Past days one dimmed line, tonight on the first screen', prepare: shorten },
		{
			caption: 'Whole week in the same page height',
			prepare: async (page) => {
				await shorten(page);
				await withoutTabs(page);
			},
			fullPage: true,
			clip: WEEK_CLIP
		},
		{
			// Review suggestion: the same one-line rows, still crossed off as MEA-278 asked.
			caption: 'Alternative: the same one-line rows, still crossed off (MEA-278)',
			prepare: async (page) => {
				await shorten(page);
				await css(page, 'main a.day.card.past { text-decoration: line-through; color: var(--text); } main a.day.card.past .when > [aria-hidden="true"] { display: inline-block; }');
			}
		}
	]
});
await done();
