import { shoot, css, done } from '../harness.mjs';

// Halfway down the 3,973 px editor: Ingredient 3 just under the header, Save 3,793 px down.
const midway = (page) => page.evaluate(() => scrollTo(0, 1580));

// After: the editor's own Save and Cancel row stays at the bottom of the screen, just above the
// tab bar, on the page's background with a line above it, as the header has a line below it. The
// feedback button keeps its place at the bar's right end, so the bar leaves room for it. (Focused
// fields and a failed Save's problems stopping above the bar need more scroll padding, which a
// still can't show; the report gives the numbers.)
const pin = (page) =>
	css(
		page,
		`form#recipe-form > .actions {
			position: sticky;
			bottom: calc(var(--tabs-height) + env(safe-area-inset-bottom));
			z-index: 10;
			margin: 0 -1rem;
			padding: 0.75rem calc(1rem + var(--feedback-size) + 0.5rem) 0.75rem 1rem;
			background: var(--bg);
			border-top: 1px solid var(--border);
		}`
	);

await shoot({
	ticket: 'MEA-299',
	title: 'UI Review: Keep Save and Cancel on screen in the recipe editor',
	path: '/recipes/17/edit',
	before: [{ caption: 'Midway down the editor, Save is 1,374 px below the screen', prepare: midway }],
	after: [
		{
			caption: 'Save and Cancel pinned above the tab bar',
			prepare: async (page) => {
				await pin(page);
				await midway(page);
			}
		}
	]
});
await done();
