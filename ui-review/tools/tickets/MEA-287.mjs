import { shoot, css, done } from '../harness.mjs';
// Friday, Dec 11's page: the day before is Thu, Dec 10 and the day after Sat, Dec 12. The links
// look like "‹ Week of Dec 6" (link-tap, bold), "‹ Thu" before the date and "Sat ›" at the end of
// its row. The row's gap goes from 0.75rem to 0.5rem, the only way both fit beside the date, its
// Move icon and Today at 412 px. The date keeps its Move icon: MEA-303 is mocked on its own.
const dayLinks = async (page) => {
	await css(page, `
		main .title.title { column-gap: 0.5rem; }
		.title .day { font-weight: 700; }
		.title .day.next { margin-left: auto; }
	`);
	await page.evaluate(() => {
		const title = document.querySelector('.title');
		const link = (text, href, extra = '') =>
			Object.assign(document.createElement('a'), { className: `link-tap day${extra}`, href, textContent: text });
		title.prepend(link('‹ Thu', '/menu/2026-12-10'));
		title.append(link('Sat ›', '/menu/2026-12-12', ' next'));
	});
};
// Review suggestion: the previous and next days on the line that holds "‹ Week of Dec 6" today,
// with the week link between them, so the date's row is unchanged.
const weekLine = async (page) => {
	await css(page, `
		.daynav { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
		.daynav a { font-weight: 700; }
	`);
	await page.evaluate(() => {
		const week = document.querySelector('a.link-tap.week');
		const nav = Object.assign(document.createElement('nav'), { className: 'daynav' });
		nav.setAttribute('aria-label', 'Days');
		const link = (text, href) => Object.assign(document.createElement('a'), { className: 'link-tap', href, textContent: text });
		week.replaceWith(nav);
		week.textContent = 'Week of Dec 6';
		nav.append(link('‹ Thu', '/menu/2026-12-10'), week, link('Sat ›', '/menu/2026-12-12'));
	});
};
await shoot({
	ticket: 'MEA-287',
	title: "UI Review: Add previous and next day buttons to a dinner's page",
	path: '/menu/2026-12-11',
	before: [{ caption: 'Only ‹ Week of Dec 6 leads to other days' }],
	after: [
		{ caption: '‹ Thu and Sat › beside the date open those days', prepare: dayLinks },
		{ caption: 'Alternative: the day links share the Week of line, so the date row keeps room (for MEA-303\'s Move)', prepare: weekLine }
	]
});
await done();
