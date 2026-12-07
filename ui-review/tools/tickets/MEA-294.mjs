import { shoot, css, settle, done } from '../harness.mjs';

// The placeholder ItemThumb would show for an item without an image: the item's first letter on a
// square tinted as an image's own background (--surface-sunk), with an image's 8px corners, at the
// size the image would be, hidden from screen readers.
const placeholderCss = `
	.thumb-placeholder {
		flex: none;
		display: grid;
		place-items: center;
		border-radius: 8px;
		background: var(--surface-sunk);
		color: var(--muted);
		font-weight: 700;
		line-height: 1;
	}
`;

/** Puts a placeholder where each item without an image would have it, in the list and suggestions. */
async function placeholders(page) {
	await css(page, placeholderCss);
	await page.evaluate(() => {
		const make = (name, size) => {
			const span = document.createElement('span');
			span.className = 'thumb-placeholder';
			span.setAttribute('aria-hidden', 'true');
			span.style.width = span.style.height = `${size}px`;
			span.style.fontSize = `${Math.round(size * 0.45)}px`;
			span.textContent = name.trim().charAt(0).toUpperCase();
			return span;
		};
		// Grocery list lines: 40 px, before the line's text.
		for (const body of document.querySelectorAll('li.line .body')) {
			if (body.querySelector('img')) continue;
			body.insertBefore(make(body.querySelector('.name').textContent, 40), body.querySelector('.text'));
		}
		// The add bar's suggestions: 32 px, before the item's name. Not "Add … as a new item".
		for (const option of document.querySelectorAll('[role="option"]:not(.new)')) {
			if (option.querySelector('img')) continue;
			option.prepend(make(option.textContent, 32));
		}
	});
	await settle(page);
}

/** Types "Bread" in the add bar, which suggests Bread Crumbs (no image) and four breads with one. */
async function suggest(page) {
	await page.locator('#itemName').click();
	await page.keyboard.type('Bread', { delay: 30 });
	await page.getByRole('option', { name: 'White Bread' }).waitFor();
	await page.waitForLoadState('networkidle');
	await page.waitForFunction(() =>
		[...document.querySelectorAll('[role="listbox"] img')].every((img) => img.complete && img.naturalWidth > 0)
	);
}

await shoot({
	ticket: 'MEA-294',
	title: 'UI Review: Line up item names when an item has no image',
	path: '/groceries',
	before: [
		{ caption: 'Birthday Candles and Thai Basil start left of Sparkling Water' },
		{ caption: 'Suggestions for "Bread": Bread Crumbs starts left of the rest', prepare: suggest }
	],
	after: [
		{ caption: 'First-letter placeholders, 40 px: names line up', prepare: placeholders },
		{
			caption: 'Suggestions: 32 px placeholder for Bread Crumbs',
			prepare: async (page) => {
				await suggest(page);
				await placeholders(page);
			}
		}
	]
});
await done();
