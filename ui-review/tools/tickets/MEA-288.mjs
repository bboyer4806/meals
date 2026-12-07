import { shoot, done } from '../harness.mjs';
// The dinner's details card: servings, note and Save. + is pressed twice, which only changes the
// field (nothing is saved without Save). The "after" frames take Save away and show the card's
// own status line (the muted span beside Save that says "Saved" today), or a failure under the
// field in the app's field-problem style (MEA-207): the server's own message for 150 servings.
const DETAILS = 'form[action="?/details"]';

/** Scrolls the details card to just under the header, the same in every frame. */
const toDetails = (page) =>
	page.evaluate((selector) => {
		document.activeElement?.blur();
		const card = document.querySelector(selector);
		const header = document.querySelector('header').getBoundingClientRect().bottom;
		window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - header - 12);
	}, DETAILS);

const sixServings = async (page) => {
	const more = page.locator(DETAILS).getByRole('button', { name: 'More servings' });
	await more.click();
	await more.click();
};

const withoutSave = (page, failed) =>
	page.evaluate(({ selector, failed }) => {
		const form = document.querySelector(selector);
		[...form.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save').remove();
		const status = form.querySelector('[role="status"]');
		if (!failed) {
			status.textContent = 'Saved';
			return;
		}
		status.closest('.row').remove();
		const input = form.querySelector('input[name="servings"]');
		input.setAttribute('aria-invalid', 'true');
		const problem = Object.assign(document.createElement('p'), {
			className: 'error field-problem',
			textContent: 'Enter 100 servings or fewer'
		});
		input.closest('.field').append(problem);
	}, { selector: DETAILS, failed });

await shoot({
	ticket: 'MEA-288',
	title: "UI Review: Save a dinner's servings and note without a Save button",
	path: '/menu/2026-12-11',
	before: [{
		caption: 'Servings changed to 6 wait for Save, which goes back to the week',
		prepare: async (page) => {
			await sixServings(page);
			await toDetails(page);
		}
	}],
	after: [
		{
			caption: 'No Save: the change saves where it is, and the card says Saved',
			prepare: async (page) => {
				await sixServings(page);
				await withoutSave(page, false);
				await toDetails(page);
			}
		},
		{
			caption: 'A save that fails says why under the field and keeps the 150 typed',
			prepare: async (page) => {
				await page.locator(DETAILS).getByRole('spinbutton', { name: 'Servings' }).fill('150');
				await withoutSave(page, true);
				await toDetails(page);
			}
		}
	]
});
await done();
