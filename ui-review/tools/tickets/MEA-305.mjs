import { shoot, css, settle, done, dishId } from '../harness.mjs';

const recipe = `/recipes/${dishId('Chicken Parmesan')}`;

// Without the round button: no button, and the page end and html's scroll padding keep room for
// the tab bar only (the room above it was the button's 3rem and its 0.75rem gap).
const NO_ROUND_BUTTON = `
	button.feedback { display: none !important; }
	main.page { padding-bottom: calc(var(--tabs-height) + 2rem + env(safe-area-inset-bottom)) !important; }
	html { scroll-padding: var(--below-header) 0 calc(var(--tabs-height) + 0.75rem + env(safe-area-inset-bottom)) !important; }
	.help-feedback { width: 100%; margin-top: 1rem; }
`;

// The same place in every recipe frame: Print level with where the round button sits.
async function printUnderButton(page) {
	await page.evaluate(() => {
		const print = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Print');
		const round = document.querySelector('button.feedback').getBoundingClientRect();
		const box = print.getBoundingClientRect();
		scrollTo(0, scrollY + box.top + box.height / 2 - (round.top + round.height / 2));
	});
	await settle(page);
}

async function openHelp(page) {
	await page.getByRole('button', { name: 'Help', exact: true }).click();
	await page.getByRole('dialog', { name: /^Help/ }).waitFor();
	await page.waitForTimeout(400); // the sheet's slide-up
}

// The Help sheet's points, then Send feedback, a plain full-width button like the Close that
// ends the Send feedback sheet once it's sent.
async function addSendFeedback(page) {
	await page.getByRole('dialog', { name: /^Help/ }).locator('ul').evaluate((list) => {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'help-feedback';
		button.textContent = 'Send feedback';
		list.after(button);
	});
}

// Alex hasn't seen the tour. Next only moves between steps in the page; nothing is saved until
// Done or Skip, which this never presses.
async function toHelpStep(page) {
	const dialog = page.getByRole('dialog');
	for (let i = 0; i < 4; i++) await dialog.getByRole('button', { name: 'Next' }).click();
	await dialog.getByText("Explains the screen you're on and how to use it.").waitFor();
}

await shoot({
	ticket: 'MEA-305',
	title: 'UI Review: Move Send feedback into the Help sheet',
	before: [
		{
			caption: 'Mid-scroll, the round button covers Print',
			path: recipe,
			prepare: printUnderButton
		},
		{
			caption: 'Help on a recipe',
			path: recipe,
			prepare: async (page) => {
				await printUnderButton(page);
				await openHelp(page);
			}
		},
		{
			caption: "Tour step 5 of 6, Help, with a Send feedback step after it",
			path: '/groceries',
			user: 'alex',
			prepare: toHelpStep
		}
	],
	after: [
		{
			caption: 'No round button, so Print is clear',
			path: recipe,
			prepare: async (page) => {
				await printUnderButton(page);
				await css(page, NO_ROUND_BUTTON);
			}
		},
		{
			caption: 'Help ends with Send feedback, which opens the Send feedback sheet',
			path: recipe,
			prepare: async (page) => {
				await printUnderButton(page);
				await css(page, NO_ROUND_BUTTON);
				await openHelp(page);
				await addSendFeedback(page);
			}
		},
		{
			caption: 'Help is the last step, 5 of 5, and says feedback is sent from Help',
			path: '/groceries',
			user: 'alex',
			prepare: async (page) => {
				await css(page, NO_ROUND_BUTTON);
				await toHelpStep(page);
				await page.getByRole('dialog').evaluate((dialog) => {
					const [count, , text] = dialog.querySelectorAll('[aria-live] > *');
					count.textContent = '5 of 5';
					text.textContent = "Explains the screen you're on and how to use it. Send feedback from here too.";
					// The last step's button reads Done. Only its text changes; it isn't pressed.
					[...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Next').textContent = 'Done';
				});
			}
		}
	]
});
await done();
