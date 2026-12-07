import { shoot, css, settle, done } from '../harness.mjs';

// Scrolled as far as the after page goes (it's 184 px shorter), so the Requests card, 1,207 px
// down, is at the same place in every frame: 184 px from the top of the screen.
const toRequests = (page) => page.evaluate(() => scrollTo(0, 1023));

// After: each request's Edit, Complete and Remove go behind one button, named for the request,
// that opens them as a menu. It's the header's More menu, cloned so it brings that menu's own
// styles, with a quiet "⋯" button like the editor's ↑ ↓ ✕ in place of the More button, at the
// top right of the request, beside its name. An open menu stays above the requests after it, whose
// buttons would otherwise show through it. The two request buttons become one Request button.
const simplify = async (page) => {
	await page.evaluate(() => {
		const more = document.querySelector('header details.menu');
		for (const request of document.querySelectorAll('.requests li.request')) {
			const actions = request.querySelector('.request-actions');
			const name = actions.querySelector('button').getAttribute('aria-label').replace(/^Edit /, '');
			const menu = more.cloneNode(true);
			menu.open = false;
			const summary = menu.querySelector('summary');
			summary.removeAttribute('data-tour');
			summary.setAttribute('aria-label', `Actions for ${name}`);
			summary.textContent = '⋯';
			const nav = menu.querySelector('nav');
			nav.setAttribute('aria-label', `Actions for ${name}`);
			const button = nav.querySelector('button');
			nav.replaceChildren(
				...['Edit', 'Complete', 'Remove'].map((label) => {
					const item = button.cloneNode(false);
					item.type = 'button';
					item.textContent = label;
					return item;
				})
			);
			actions.replaceChildren(menu);
		}
		const [requestButton, restaurantButton] = document.querySelectorAll('.request-buttons button');
		requestButton.textContent = 'Request';
		restaurantButton.remove();
	});
	await css(
		page,
		`main .requests .request-actions { align-self: flex-start; }
		main .requests details.menu[open] { z-index: 1; }
		main .requests details.menu > summary { width: var(--tap); padding: 0; justify-content: center;
			border-color: transparent; background: none; color: var(--accent); font-size: 1.4rem; }`
	);
	await settle(page);
};

// After: Request opens one sheet, the Request a dish sheet retitled "Request", that first asks
// whether it's a dish or a restaurant with two buttons styled as the Dinner page's type buttons.
// Once one is picked it's filled in and that request's fields show below it as now.
const openRequestSheet = async (page, picked) => {
	await page.getByRole('button', { name: 'Request', exact: true }).click();
	const dialog = page.locator('dialog[open]');
	await dialog.locator('#request-name').waitFor();
	await dialog.evaluate((sheet, picked) => {
		sheet.querySelector('h2').textContent = 'Request';
		const question = document.createElement('p');
		question.textContent = 'Is it a dish or a restaurant?';
		const kinds = document.createElement('div');
		kinds.className = 'kinds';
		kinds.setAttribute('role', 'group');
		kinds.setAttribute('aria-label', 'Dish or restaurant');
		for (const label of ['Dish', 'Restaurant']) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = label;
			button.setAttribute('aria-pressed', String(label === picked));
			kinds.append(button);
		}
		const form = sheet.querySelector('form');
		form.before(question, kinds);
		if (!picked) form.hidden = true;
	}, picked);
	await css(
		page,
		`dialog .kinds { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
			gap: 0.5rem; margin-bottom: 1rem; }
		dialog .kinds button { padding-inline: 0.5rem; }
		dialog .kinds button[aria-pressed='true'] { background: var(--accent); border-color: var(--accent);
			color: var(--on-accent); }`
	);
	await settle(page);
};

await shoot({
	ticket: 'MEA-302',
	title: "UI Review: Simplify the Menu's Requests",
	path: '/menu',
	before: [
		{ caption: 'Edit, Complete and Remove on their own line; two Request buttons wrap', prepare: toRequests },
		{
			caption: 'Request a dish sheet',
			prepare: async (page) => {
				await toRequests(page);
				await page.getByRole('button', { name: 'Request a dish' }).click();
				await page.locator('dialog[open] #request-name').waitFor();
			}
		}
	],
	after: [
		{
			caption: 'One actions button per request, one Request button',
			prepare: async (page) => {
				await toRequests(page);
				await simplify(page);
			}
		},
		{
			caption: 'Request asks dish or restaurant first',
			prepare: async (page) => {
				await toRequests(page);
				await simplify(page);
				await openRequestSheet(page, null);
			}
		},
		{
			caption: 'Dish picked: its fields as now',
			prepare: async (page) => {
				await toRequests(page);
				await simplify(page);
				await openRequestSheet(page, 'Dish');
			}
		},
		{
			caption: 'Actions for Beef Stroganoff opened',
			prepare: async (page) => {
				await toRequests(page);
				await simplify(page);
				await page.locator('.requests details.menu').first().evaluate((menu) => (menu.open = true));
				await settle(page);
			}
		}
	]
});
await done();
