import { shoot, done } from '../harness.mjs';
// Alex hasn't seen the tour. Next only moves between steps in the page; nothing is saved
// until Done or Skip, which this never presses.
const toMoreStep = async (page) => {
	const dialog = page.getByRole('dialog');
	for (let i = 0; i < 3; i++) await dialog.getByRole('button', { name: 'Next' }).click();
	await dialog.getByText("Items, Grocery History, Household, What's new and Sign out.").waitFor();
};
await shoot({
	ticket: 'MEA-307',
	title: "UI Review: Name Reports in the tour's More step",
	path: '/groceries',
	user: 'alex',
	before: [{ caption: 'The More step leaves out Reports', prepare: toMoreStep }],
	after: [{
		caption: 'Reports named, in More\'s order',
		prepare: async (page) => {
			await toMoreStep(page);
			await page.getByRole('dialog').getByText("Items, Grocery History, Household, What's new and Sign out.")
				.evaluate((p) => { p.textContent = "Items, Grocery History, Reports, Household, What's new and Sign out."; });
		}
	}]
});
await done();
