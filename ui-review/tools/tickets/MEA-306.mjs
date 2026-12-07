import { shoot, css, done } from '../harness.mjs';
await shoot({
	ticket: 'MEA-306',
	title: 'UI Review: Drop the household name from the header',
	path: '/groceries',
	before: [{ caption: 'Household name beside Meals, cut off at 412 px' }],
	after: [{
		caption: 'Meals, Help and More only',
		// The span stays as the spacer that pushes Help and More right; only its text goes.
		prepare: (page) => css(page, '.bar .household { visibility: hidden; }')
	}]
});
await done();
