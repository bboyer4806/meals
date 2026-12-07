import { shoot, css, settle, done } from '../harness.mjs';

// The add bar is a grid (.add). The mockup puts Add beside the item field on the first row and
// Quantity, Unit and Store under them across the bar, and hides that second row until a name is
// typed. Nothing is sent: Add is never pressed.
const oneRowGrid = `
	form.add { grid-template-columns: minmax(0, 1fr) auto; }
	form.add > div:first-child { grid-column: 1; grid-row: 1; }
	form.add > button.primary { grid-column: 2; grid-row: 1; }
	form.add > .row.wrap { grid-column: 1 / -1; grid-row: 2; }
	form.add > p.error { grid-column: 1 / -1; }
`;

await shoot({
	ticket: 'MEA-289',
	title: "UI Review: Show the grocery add bar's amount, unit and store once an item is typed",
	path: '/groceries',
	before: [{ caption: 'Add bar of three rows, about four list lines on screen' }],
	after: [
		{
			caption: 'One row until something is typed: item field with Add beside it',
			prepare: (page) => css(page, `${oneRowGrid} form.add > .row.wrap { display: none; }`)
		},
		{
			caption: 'Milk typed: Quantity, Unit and Store show, filled in as now',
			prepare: async (page) => {
				await css(page, oneRowGrid);
				// Typed with the keyboard, so the page's own logic fills the unit and store.
				await page.locator('#itemName').click();
				await page.keyboard.type('Milk', { delay: 30 });
				await page.waitForFunction(() => document.querySelector('#unit').value === 'gallon');
				// Escape closes only the suggestions, so the filled-in fields show.
				await page.keyboard.press('Escape');
				await settle(page);
			}
		}
	]
});
await done();
