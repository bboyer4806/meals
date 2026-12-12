import { expect, open, test } from './fixtures.ts';

// An unexpected error's page shows the id the server's log has for it, and nothing about what went
// wrong. Errors Meals expects keep their pages, with no id (design 4.5, MEA-118). In the app, an
// error page keeps the header and tabs, and every error page says in plain words what happened
// (design 7, "Error pages"; MEA-218).

const ERROR_ID = /^Error ID: [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('shows an id for an unexpected error, and nothing about what went wrong', async ({
	page,
	db,
	person
}) => {
	await open(page, '/groceries');
	// A time zone Household never saves, so working out today's date fails on the server.
	db.prepare("update households set time_zone = 'Nowhere/Nothing' where id = ?").run(
		person.householdId
	);

	// From the tabs, the page's script gets Menu's data from the server.
	const tabs = page.getByRole('navigation', { name: 'Main' });
	await tabs.getByRole('link', { name: 'Menu' }).click();
	await expect(page.getByRole('heading', { name: 'Something went wrong. Please try again.' })).toBeVisible();
	await expect(page.getByText(ERROR_ID)).toBeVisible();
	await expect(tabs).toBeVisible();

	// Opened directly, the server sends the page. The header's What's new dot needs the time zone
	// too, so this is the page without the header and tabs.
	const response = await page.goto('/menu');
	expect(response?.status()).toBe(500);
	await expect(page.getByRole('heading', { name: 'Something went wrong. Please try again.' })).toBeVisible();
	await expect(page.getByText('Internal Error')).toHaveCount(0);
	const errorId = page.getByText(ERROR_ID);
	await expect(errorId).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to Meals' })).toBeVisible();
	// Nothing about the error, even in what the page sends for its script.
	const html = await response!.text();
	expect(html).not.toContain('RangeError');
	expect(html).not.toContain('Nowhere/Nothing');

	// Each error gets its own.
	const first = await errorId.textContent();
	await page.reload();
	await expect(errorId).toBeVisible();
	expect(await errorId.textContent()).not.toBe(first);
});

test('shows no id for errors Meals expects', async ({ page, request, person: _ }) => {
	// A 404 from Meals, for a recipe that isn't there, and from SvelteKit, for an address that
	// matches no page.
	for (const path of ['/recipes/999999', '/nope']) {
		expect((await page.goto(path))?.status(), path).toBe(404);
		await expect(page.getByRole('heading', { name: "That page isn't here." })).toBeVisible();
		await expect(page.getByText('Error ID')).toHaveCount(0);
	}

	// A 400, for an assistant's connection request that isn't valid (6.17). Its message, which Meals
	// wrote for people, is still shown.
	expect((await page.goto('/oauth/authorize'))?.status()).toBe(400);
	await expect(page.getByRole('heading', { name: 'Something went wrong. Please try again.' })).toBeVisible();
	await expect(page.getByText(/^This connection request isn't valid\./)).toBeVisible();
	await expect(page.getByText('Error ID')).toHaveCount(0);

	// A 403, for a form from another site (4.5), as a page's script gets it.
	const refused = await request.post('/groceries?/add', {
		form: { name: 'Milk' },
		headers: { origin: 'https://evil.example', accept: 'application/json' }
	});
	expect(refused.status()).toBe(403);
	expect(await refused.json()).toEqual({
		status: 403,
		message: 'Cross-site POST form submissions are forbidden'
	});
});

test("keeps the app's header and tabs on an error in the app, saying once what happened", async ({
	page,
	person: _
}) => {
	// A recipe that isn't there, as when a link from another household is opened.
	expect((await page.goto('/recipes/999999'))?.status()).toBe(404);
	await expect(page.getByRole('heading', { name: "That page isn't here." })).toBeVisible();
	// Without SvelteKit's "Not found" below it.
	await expect(page.getByRole('main')).toHaveText("That page isn't here.");
	await expect(page.getByRole('banner').getByText('More')).toBeVisible();
	// The tabs lead on, so it has no Back to Meals.
	await expect(page.getByRole('link', { name: 'Back to Meals' })).toHaveCount(0);
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Recipes' }).click();
	await expect(page.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();

	// An address that matches no page keeps the plain page, which leads back on its own.
	expect((await page.goto('/nope'))?.status()).toBe(404);
	await expect(page.getByRole('heading', { name: "That page isn't here." })).toBeVisible();
	await expect(page.getByRole('banner')).toHaveCount(0);
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Back to Meals' }).click();
	await expect(page).toHaveURL(/\/groceries$/);
});
