import { shoot, css, settle, partyListId, done } from '../harness.mjs';

const path = `/groceries/parties/${partyListId()}`;

/**
 * Moves each thing's Add to Groceries from the line under it to the end of its row, keeping its
 * quiet style but reading "Add", so it fits beside a short name. Its accessible name stays
 * "Add to Groceries: <thing>". Nothing is pressed or sent.
 */
async function compact(page) {
	// Undoes .to-groceries' own line: full width, indented under the text, pulled up 0.5rem.
	await css(page, `li.line form.to-groceries { flex: none; padding-left: 0; margin-top: 0; }`);
	await page.evaluate(() => {
		for (const button of document.querySelectorAll('.to-groceries button')) button.textContent = 'Add';
	});
	await settle(page);
}

/** A 320 px wide window, the narrowest phone the app supports. */
async function narrow(page) {
	await page.setViewportSize({ width: 320, height: 839 });
	await settle(page);
}

await shoot({
	ticket: 'MEA-296',
	title: 'UI Review: Put Add to Groceries beside each party list thing',
	path,
	before: [
		{ caption: 'Add to Groceries on a second line under each thing' },
		{ caption: 'At 320 px wide', prepare: narrow }
	],
	after: [
		{ caption: 'Compact Add at the end of each row, no second line', prepare: compact },
		{
			caption: 'At 320 px wide: names wrap beside Add, nothing overlaps',
			prepare: async (page) => {
				await narrow(page);
				await compact(page);
			}
		}
	]
});
await done();
