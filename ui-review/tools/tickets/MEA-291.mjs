import { shoot, css, done } from '../harness.mjs';

// Mockup of the cooking view without the app's header, tab bar and feedback button. Its own top
// line has Back to recipe on the left and the header's Help button, moved here, on the right.
// The line scrolls with the page, so nothing is fixed on screen: html's scroll padding keeps only
// room for a focus ring (design 8, MEA-168), and the page's end needs no room for the tab bar and
// feedback button, only the .page padding every page has.
const ownTopLine = async (page) => {
	await page.evaluate(() => {
		const cook = document.querySelector('.cook');
		const back = cook.querySelector(':scope > a.link-tap');
		const line = document.createElement('div');
		line.className = 'row top-line';
		back.before(line);
		line.append(back, document.querySelector('header button.help'));
	});
	await css(
		page,
		`header, nav.tabs, button.feedback { display: none !important; }
		.cook .top-line { justify-content: space-between; }
		html { scroll-padding: 0.75rem 0; }
		main.page { padding-bottom: calc(2rem + env(safe-area-inset-bottom)) !important; }`
	);
};

// Partway through cooking: the Sauce ingredients at the top, where scrolling stops (under the
// header now, at the top of the screen in the mockup).
const toSauce = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('.cook h3')].find((h3) => h3.textContent === 'Sauce').scrollIntoView({ block: 'start' })
	);

await shoot({
	ticket: 'MEA-291',
	title: 'UI Review: Hide the header, tabs and feedback button in the cooking view',
	path: '/recipes/17/cook',
	before: [
		{ caption: 'Header, tab bar and feedback button around the recipe' },
		{ caption: 'Scrolled to the sauce: they stay on screen', prepare: toSauce }
	],
	after: [
		{ caption: 'Own top line with Back to recipe and Help, nothing else', prepare: ownTopLine },
		{
			caption: 'Scrolled to the sauce: the whole screen is the recipe',
			prepare: async (page) => {
				await ownTopLine(page);
				await toSauce(page);
			}
		}
	]
});
await done();
