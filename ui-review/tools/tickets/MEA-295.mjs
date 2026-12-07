import { shoot, settle, done } from '../harness.mjs';

/**
 * Gives each history line an "Add again" button at its end, after the store, in the quiet style of
 * a party list thing's Add to Groceries, the other button that puts one item on Groceries. With
 * `added`, that line shows "Added" where its button was, in the bold green of the Menu's inline
 * "Saved" and the requests' "Added …" status, taking the button's room so nothing moves. Nothing
 * is pressed or sent.
 */
function addAgain(added = null) {
	return async (page) => {
		await page.evaluate((added) => {
			for (const li of document.querySelectorAll('section.card li.row')) {
				const name = li.querySelector('strong').textContent;
				const button = document.createElement('button');
				button.type = 'button';
				button.textContent = 'Add again';
				button.setAttribute('aria-label', `Add again: ${name}`);
				button.className = 'quiet';
				button.style.flex = 'none';
				li.append(button);
				if (name !== added) continue;
				const status = document.createElement('span');
				status.setAttribute('role', 'status');
				status.textContent = 'Added';
				status.style.cssText = `flex: none; display: inline-flex; align-items: center;
					justify-content: center; min-height: var(--tap); font-weight: 700;
					color: var(--received); width: ${button.getBoundingClientRect().width}px;`;
				button.replaceWith(status);
			}
		}, added);
		await settle(page);
	};
}

await shoot({
	ticket: 'MEA-295',
	title: 'UI Review: Add again from Grocery History',
	path: '/groceries/history',
	before: [{ caption: 'Received lines with no actions' }],
	after: [
		{ caption: 'Add again at the end of each line', prepare: addAgain() },
		{ caption: 'Tortillas added: its line says Added, the list stays put', prepare: addAgain('Tortillas') }
	]
});
await done();
