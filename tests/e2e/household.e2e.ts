import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import {
	UNREACHABLE,
	addDays,
	addInvite,
	addNewcomer,
	addPerson,
	addStore,
	adminId,
	answerAction,
	dayLabel,
	dropActions,
	expect,
	open,
	signInAs,
	test,
	today
} from './fixtures.ts';

/** Coming back to the tab or app, which reloads the page's data (Q11). */
async function comeBack(page: Page) {
	const reloaded = page.waitForResponse((response) => response.url().includes('/__data.json'));
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await reloaded;
}

/** How far the page scrolls sideways, which on a phone means it doesn't fit the screen. */
function sideways(page: Page) {
	return page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
}

/** A card on Household or Admin, found by its heading. */
function card(page: Page, heading: string) {
	return page
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: heading, level: 2 }) });
}

/**
 * Collects the words put into a status as new text, which a screen reader announces even when
 * they're the words it had (MEA-172). Returns a function that reads them so far.
 */
async function newTexts(status: Locator): Promise<() => Promise<string[]>> {
	const added = await status.evaluateHandle((element) => {
		const texts: string[] = [];
		new MutationObserver((records) => {
			for (const record of records) {
				for (const node of record.addedNodes) if (node.textContent) texts.push(node.textContent);
			}
		}).observe(element, { childList: true, subtree: true });
		return texts;
	});
	return () => added.jsonValue();
}

/** Checks that the time zone picker shows `label` and sends `id` (design 6.1, MEA-308). */
async function expectTimeZone(page: Page, id: string, label: string) {
	const timeZone = page.getByLabel('Time zone');
	await expect(timeZone).toHaveValue(id);
	await expect(timeZone.locator('option:checked')).toHaveText(label);
}

/**
 * An email address longer than a small phone is wide, unique to the test, in one word that can't
 * wrap at a space or a hyphen.
 */
function longEmail(name: string) {
	return `${name}${'m'.repeat(30)}${test.info().workerIndex}x${Date.now()}@example.com`;
}

test('sends signed-out people to the sign-in page', async ({ page }) => {
	await page.goto('/groceries');
	await expect(page).toHaveURL(/\/login\?next=%2Fgroceries$/);
	await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
});

test('shows the setup account, explains invites and lets it sign out (MEA-213)', async ({
	page, db, context, baseURL
}) => {
	const { userId, email } = addNewcomer(db, { startInvite: true });
	await signInAs(db, context, baseURL, userId);
	await open(page, '/setup');
	await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
	await expect(page.getByText(`Ask a member to invite ${email}`)).toBeVisible();
	await page.getByRole('button', { name: 'Sign out' }).click();
	await expect(page).toHaveURL(/\/login$/);
});

test('sets up a household on first sign-in', async ({ page, db, context, baseURL }) => {
	const { userId } = addNewcomer(db, { startInvite: true });
	await signInAs(db, context, baseURL, userId);

	await open(page, '/groceries');
	await expect(page).toHaveURL(/\/setup$/);
	await page.getByLabel('Household name').fill('The Robins');
	// Servings start at 4, and can be changed (6.1, MEA-308).
	const servings = page.getByLabel('Usual number of servings');
	await expect(servings).toHaveValue('4');
	await servings.fill('3');
	await page.getByLabel('Time zone').selectOption('Denver (Mountain Time)');
	await page.getByRole('button', { name: 'Create household' }).click();

	await expect(page).toHaveURL(/\/groceries$/);
	// Household shows the name, and the header leaves it out (design 7; MEA-306). It shows the
	// servings and time zone saved, the time zone by its city and zone name (MEA-308).
	await open(page, '/household');
	await expect(page.getByLabel('Household name')).toHaveValue('The Robins');
	await expect(page.getByRole('banner')).not.toContainText('The Robins');
	await expect(page.getByLabel('Usual number of servings')).toHaveValue('3');
	await expectTimeZone(page, 'America/Denver', 'Denver (Mountain Time)');
	const household = db
		.prepare('select h.* from households h join users u on u.household_id = h.id where u.id = ?')
		.get(userId) as { id: number };
	expect(household).toMatchObject({ default_servings: 3, time_zone: 'America/Denver' });

	// Its catalog starts with the standard items, ready to pick, and the list is empty (6.13),
	// each with a copy of its image of its own (6.14).
	const items = db.prepare('select count(*) from items where household_id = ?').pluck();
	expect(items.get(household.id)).toBe(288);
	const images = db
		.prepare('select count(distinct photo_key) from items where household_id = ?')
		.pluck();
	expect(images.get(household.id)).toBe(288);
	// Past the first-time tour, which would cover the list, as the person fixture is.
	db.prepare('update users set tour_seen = 0 where id = ?').run(userId);
	await open(page, '/groceries');
	await expect(page.getByText('Nothing on the list. Add something above.')).toBeVisible();
	const add = page.getByRole('form', { name: 'Add to the list' });
	await add.getByRole('combobox', { name: 'Item' }).fill('bananas');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Bananas']);
	await page.getByRole('option', { name: 'Bananas' }).click();
	await add.getByRole('button', { name: 'Add' }).click();
	await expect(page.getByRole('button', { name: /^Bananas/ })).toBeVisible();
	await page.goto('/groceries/items');
	// Bananas is on the list, so the rest wait under More items (design 7, Items).
	await expect(page.locator('main > ul .name')).toHaveText(['Bananas']);
	await page.locator('main > details > summary').click();
	const zucchini = page.getByRole('button', { name: /^Zucchini/ });
	await expect(zucchini).toBeVisible();
	await expect(zucchini.locator('img')).toHaveAttribute('src', /^\/photos\/[0-9a-f]{32}-thumb\.jpg$/);
	// Images load as they scroll into view, and Zucchini is last.
	await zucchini.scrollIntoViewIfNeeded();
	await expect
		.poll(() => zucchini.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBe(400);

	// Its Recipes start with the default dishes (6.18), each but Sloppy Joes with a copy of its photo
	// of its own (6.19), shown like any recipe's photo.
	const photos = db
		.prepare('select count(distinct photo_key) from dishes where household_id = ?')
		.pluck();
	expect(photos.get(household.id)).toBe(79);
	await page.goto('/recipes');
	const pie = page.getByRole('link', { name: /^Apple Pie/ });
	await expect(pie.locator('img')).toHaveAttribute('src', /^\/photos\/[0-9a-f]{32}-thumb\.jpg$/);
	await expect
		.poll(() => pie.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBe(400);
});

test.describe('on a phone whose time zone has another name', () => {
	// Chromium calls it Asia/Calcutta, as Node's list does.
	test.use({ timezoneId: 'Asia/Kolkata' });

	test("sets up a household with 4 servings in the phone's time zone (MEA-308)", async ({
		page,
		db,
		context,
		baseURL
	}) => {
		const { userId } = addNewcomer(db, { startInvite: true });
		await signInAs(db, context, baseURL, userId);
		await open(page, '/setup');
		await page.getByLabel('Household name').fill('The Wrens');
		await expect(page.getByLabel('Usual number of servings')).toHaveValue('4');
		// Labeled Kolkata, the city's name now, though Node names the zone Asia/Calcutta.
		await expectTimeZone(page, 'Asia/Calcutta', 'Kolkata (India Time)');
		await page.getByRole('button', { name: 'Create household' }).click();
		await expect(page).toHaveURL(/\/groceries$/);

		const household = db.prepare(
			'select default_servings, time_zone from households h join users u on u.household_id = h.id where u.id = ?'
		);
		expect(household.get(userId)).toEqual({ default_servings: 4, time_zone: 'Asia/Calcutta' });
		await open(page, '/household');
		await expect(page.getByLabel('Usual number of servings')).toHaveValue('4');
		await expectTimeZone(page, 'Asia/Calcutta', 'Kolkata (India Time)');
	});
});

test('keeps the servings and time zone picked on setup when it says what to fix (MEA-308)', async ({
	page,
	db,
	context,
	baseURL
}) => {
	const { userId } = addNewcomer(db, { startInvite: true });
	await signInAs(db, context, baseURL, userId);
	await open(page, '/setup');
	const servings = page.getByLabel('Usual number of servings');
	await servings.fill('6');
	await page.getByLabel('Time zone').selectOption('Denver (Mountain Time)');

	// A name of only spaces is refused once it's sent, and the page's data reloads (6.1).
	await page.getByLabel('Household name').fill('   ');
	const reloaded = page.waitForResponse((response) => response.url().includes('/__data.json'));
	await page.getByRole('button', { name: 'Create household' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter a household name');
	await reloaded;
	await expect(servings).toHaveValue('6');
	await expectTimeZone(page, 'America/Denver', 'Denver (Mountain Time)');
});

test('asks someone invited by more than one household which to join (MEA-112)', async ({
	page,
	db,
	context,
	baseURL
}) => {
	const tag = `${test.info().workerIndex}-${Date.now()}`;
	const rename = db.prepare('update households set name = ? where id = ?');
	const smiths = addPerson(db).householdId;
	const joneses = addPerson(db).householdId;
	rename.run(`Smiths ${tag}`, smiths);
	rename.run(`Joneses ${tag}`, joneses);
	// Signing in with invites from both gave them an account without a household (6.1).
	const { userId, email } = addNewcomer(db, { startInvite: false });
	const invite = db.prepare('insert into invites (email, household_id, created_at) values (?, ?, 0)');
	invite.run(email, smiths);
	invite.run(email, joneses);
	db.prepare('update users set tour_seen = 0 where id = ?').run(userId);
	await signInAs(db, context, baseURL, userId);

	await open(page, '/groceries');
	await expect(page).toHaveURL(/\/setup$/);
	await expect(page.getByText('These households invited you.', { exact: false })).toBeVisible();
	const choice = (name: string) => page.getByRole('listitem').filter({ hasText: name });
	await expect(choice(`Smiths ${tag}`)).toBeVisible();
	// Only the admin, or someone invited to start a household, can set one up.
	await expect(page.getByLabel('Household name')).toHaveCount(0);

	// The Smiths cancel their invite meanwhile, so it can't be used, and it leaves the list.
	db.prepare('delete from invites where email = ? and household_id = ?').run(email, smiths);
	await choice(`Smiths ${tag}`).getByRole('button', { name: 'Join' }).click();
	await expect(page.getByRole('alert')).toHaveText('That invite was cancelled.');
	await expect(choice(`Smiths ${tag}`)).toHaveCount(0);
	await expect(page.getByText('This household invited you to join it.')).toBeVisible();

	await choice(`Joneses ${tag}`).getByRole('button', { name: 'Join' }).click();
	await expect(page).toHaveURL(/\/groceries$/);
	await open(page, '/household');
	await expect(page.getByLabel('Household name')).toHaveValue(`Joneses ${tag}`);
	await expect(page.getByRole('banner')).not.toContainText(`Joneses ${tag}`);
	const householdOf = db.prepare('select household_id from users where id = ?').pluck();
	expect(householdOf.get(userId)).toBe(joneses);
	expect(db.prepare('select count(*) from invites where email = ?').pluck().get(email)).toBe(0);
});

test('keeps typed settings through the page reloading until Save (MEA-130)', async ({
	page,
	db,
	person
}) => {
	await open(page, '/household');
	const name = page.getByLabel('Household name');
	const servings = page.getByLabel('Usual number of servings');
	const timeZone = page.getByLabel('Time zone');
	await name.fill('The Robins');
	await servings.fill('6');
	await timeZone.selectOption('America/Denver');

	// Checking a spelling in another app and coming back reloads the page's data.
	await comeBack(page);
	await expect(name).toHaveValue('The Robins');
	await expect(servings).toHaveValue('6');
	await expect(timeZone).toHaveValue('America/Denver');

	// So does adding a store, also after someone else saved other settings meanwhile.
	db.prepare(
		'update households set name = ?, default_servings = 2, time_zone = ? where id = ?'
	).run('The Jays', 'America/New_York', person.householdId);
	await page.getByLabel('Store name').fill('Costco');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Costco', { exact: true })).toBeVisible();
	await expect(name).toHaveValue('The Robins');
	await expect(servings).toHaveValue('6');
	await expect(timeZone).toHaveValue('America/Denver');

	// Save keeps what was typed, the last save winning (6.11), and the fields show what was saved.
	await name.fill('  The   Robins ');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(card(page, 'Settings').getByRole('status')).toHaveText('Saved.');
	const settings = db.prepare(
		'select name, default_servings, time_zone from households where id = ?'
	);
	expect(settings.get(person.householdId)).toEqual({
		name: 'The Robins',
		default_servings: 6,
		time_zone: 'America/Denver'
	});
	await expect(name).toHaveValue('The Robins');
});

test('lists time zones by city and zone name, west to east, with the one saved picked (MEA-308)', async ({
	page,
	db,
	person
}) => {
	await open(page, '/household');
	// The person fixture's household is in America/Chicago.
	await expectTimeZone(page, 'America/Chicago', 'Chicago (Central Time)');
	const timeZone = page.getByLabel('Time zone');
	const across = [
		'Honolulu (Hawaii-Aleutian Time)',
		'Anchorage (Alaska Time)',
		'Los Angeles (Pacific Time)',
		'Denver (Mountain Time)',
		'Phoenix (Mountain Time)',
		'Chicago (Central Time)',
		'New York (Eastern Time)',
		'London (United Kingdom Time)',
		'Paris (Central European Time)'
	];
	const labels = await timeZone.locator('option').allTextContents();
	expect(labels.filter((label) => across.includes(label))).toEqual(across);

	// UTC, which isn't in that list, shows as UTC, in its place. It stays there after another time
	// zone is picked, so it can be picked again, and saves as it is.
	db.prepare("update households set time_zone = 'UTC' where id = ?").run(person.householdId);
	await open(page, '/household');
	await expectTimeZone(page, 'UTC', 'UTC');
	await timeZone.selectOption('Paris (Central European Time)');
	const around = ['London (United Kingdom Time)', 'UTC', 'Paris (Central European Time)'];
	const withUtc = await timeZone.locator('option').allTextContents();
	expect(withUtc.filter((label) => around.includes(label))).toEqual(around);
	await timeZone.selectOption('UTC');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(card(page, 'Settings').getByRole('status')).toHaveText('Saved.');
	const saved = db.prepare('select time_zone from households where id = ?').pluck();
	expect(saved.get(person.householdId)).toBe('UTC');
});

// Its status came with "Saved." as focus went back to the start of the page, which screen readers
// often didn't announce (MEA-172).
test('says Saved in a status that is already there, and again for each Save (MEA-172)', async ({
	page,
	person: _
}) => {
	await open(page, '/household');
	const status = card(page, 'Settings').getByRole('status');
	await expect(status).toHaveText('');
	const said = await newTexts(status);

	const save = page.getByRole('button', { name: 'Save', exact: true });
	await save.click();
	await expect(status).toHaveText('Saved.');
	// The same words for the next Save go in as new text, so a screen reader announces them too.
	await save.click();
	await expect.poll(said).toEqual(['Saved.', 'Saved.']);
	await expect(status).toHaveText('Saved.');
});

test('manages stores and invites', async ({ page, db, person }) => {
	await open(page, '/household');

	await page.getByLabel('Store name').fill('Costco');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Costco', { exact: true })).toBeVisible();

	await page.getByLabel('Store name').fill('costco');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('You already have a store called costco.');

	const dialog = page.getByRole('dialog');
	// Edits abandoned with the close button don't come back.
	await page.getByRole('button', { name: 'Edit' }).click();
	await dialog.getByLabel('Name').fill('Sams Club');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await page.getByRole('button', { name: 'Edit' }).click();
	await expect(dialog.getByLabel('Name')).toHaveValue('Costco');

	await dialog.getByLabel('Name').fill('Costco Wholesale');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Costco Wholesale', { exact: true })).toBeVisible();

	await page.getByRole('button', { name: 'Edit' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
	await page.getByRole('dialog').last().getByRole('button', { name: 'Archive' }).click();
	await expect(page.getByRole('heading', { name: 'Archived' })).toBeVisible();
	await page.getByRole('button', { name: 'Restore' }).click();
	await expect(page.getByRole('heading', { name: 'Archived' })).toHaveCount(0);

	// Answered here, so nothing goes to Resend (the server's side is in page.server.spec.ts), with
	// the invite saved as the action saves it. Each household's invites stand on their own, so other
	// tests' don't get in the way (MEA-112).
	const friend = 'friend@example.com';
	const sent = `Invited ${friend}. An invite email was sent to them.`;
	await answerAction(page, '/household', 'invite', { action: 'invite', message: sent });
	await page.getByLabel('Email').fill(friend);
	addInvite(db, friend, person.householdId);
	// The status is there before the invite, so a screen reader announces what it says (MEA-172).
	const invited = card(page, 'Members').getByRole('status');
	await expect(invited).toHaveText('');
	const said = await newTexts(invited);
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(invited).toHaveText(sent);
	await expect.poll(said).toEqual([sent]);
	await expect(page.getByLabel('Email')).toHaveValue('');
	await expect(page.getByText(friend, { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByText(friend, { exact: true })).toHaveCount(0);
});

// Adding a store used to leave focus at the top of the page, so adding the next one started with
// finding the store field again (MEA-167).
test('keeps focus in the store form to add one store after another', async ({
	page,
	person: _
}) => {
	await open(page, '/household');
	const field = page.getByLabel('Store name');
	const add = page.getByRole('button', { name: 'Add', exact: true });

	await field.fill('Aldi');
	await field.press('Enter');
	await expect(page.getByText('Aldi', { exact: true })).toBeVisible();
	await expect(field).toHaveValue('');
	await expect(field).toBeFocused();
	await page.keyboard.type('Costco');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Costco', { exact: true })).toBeVisible();
	await expect(field).toBeFocused();

	// Add keeps it the same way.
	await field.fill('Walmart');
	await add.press('Enter');
	await expect(page.getByText('Walmart', { exact: true })).toBeVisible();
	await expect(add).toBeFocused();
});

test("shows an invite whose email couldn't be sent as saved, and says so (MEA-26)", async ({
	page,
	db,
	person
}) => {
	await open(page, '/household');

	// Answered as the server answers when Resend refuses the email, once the invite is saved.
	const friend = 'friend@example.com';
	const notSent = `Invited ${friend}, but the invite email couldn't be sent. Tell them to sign in with that Google account.`;
	await answerAction(page, '/household', 'invite', { action: 'invite', error: notSent });
	await page.getByLabel('Email').fill(friend);
	addInvite(db, friend, person.householdId);
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText(notSent);
	await expect(card(page, 'Members').getByRole('status')).toHaveText('');
	await expect(page.getByLabel('Email')).toHaveValue('');
	await expect(page.getByText(friend, { exact: true })).toBeVisible();
});

test('keeps a household to 20 invites waiting (MEA-112)', async ({ page, db, person }) => {
	const invite = db.prepare('insert into invites (email, household_id, created_at) values (?, ?, 0)');
	for (let i = 0; i < 20; i += 1) invite.run(`guest-${i}@example.com`, person.householdId);
	await open(page, '/household');

	await page.getByLabel('Email').fill('one-more@example.com');
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText(
		'Your household can have 20 invites waiting at a time. Cancel one to invite someone else.'
	);
	await expect(page.getByText('one-more@example.com', { exact: true })).toHaveCount(0);
});

test('keeps the Household page for a member or invite that is already gone (6.1)', async ({
	page,
	db,
	person
}) => {
	const tag = `${test.info().workerIndex}-${Date.now()}`;
	const sam = `sam-${tag}@example.com`;
	const addMember = db.prepare(
		'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
	);
	const kim = addMember.run(person.householdId, `kim-${tag}`, `kim-${tag}@example.com`, 'Kim');
	db.prepare('insert into invites (email, household_id, created_at) values (?, ?, 0)').run(
		sam,
		person.householdId
	);
	await open(page, '/household');

	// Someone else removes Kim meanwhile.
	db.prepare('delete from users where id = ?').run(kim.lastInsertRowid);
	await page.getByRole('button', { name: 'Remove' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByText('Kim', { exact: true })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();

	// Sam signs in meanwhile, which uses the invite.
	addMember.run(person.householdId, `sam-${tag}`, sam, 'Sam');
	db.prepare('delete from invites where email = ?').run(sam);
	const invite = page.getByRole('listitem').filter({ hasText: sam });
	await invite.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByText('Sam', { exact: true })).toBeVisible();
	await expect(page.getByText('Waiting for them to join:')).toHaveCount(0);
});

test("keeps the Household page and what was typed when an action can't reach Meals (MEA-111)", async ({
	page,
	db,
	person
}) => {
	addStore(db, person.householdId, 'Costco');
	await open(page, '/household');
	const reconnect = await dropActions(page);

	// The invite says so under it, with the address still typed.
	await page.getByLabel('Email').fill('friend@example.com');
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(page.getByLabel('Email')).toHaveValue('friend@example.com');

	// A store's sheet stays open with the name typed in it.
	await page.getByRole('button', { name: 'Edit' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill('Costco Wholesale');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(dialog.getByLabel('Name')).toHaveValue('Costco Wholesale');

	// Once Meals answers, the same Save goes through.
	await reconnect();
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Costco Wholesale', { exact: true })).toBeVisible();
	expect(
		db.prepare('select count(*) from invites where household_id = ?').pluck().get(person.householdId)
	).toBe(0);
});

test('names members by first name, or whole name while another has it (6.1)', async ({
	page,
	db,
	person
}) => {
	const tag = `${test.info().workerIndex}-${Date.now()}`;
	const addMember = db.prepare(
		'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
	);
	addMember.run(person.householdId, `robin-${tag}`, `robin-${tag}@example.com`, 'Robin Lee');
	await open(page, '/household');
	await expect(page.getByText('Person', { exact: true })).toBeVisible();
	await expect(page.getByText('Robin', { exact: true })).toBeVisible();
	await expect(page.getByText('Robin Lee')).toHaveCount(0);

	// Someone else in the household is a Person, ignoring case.
	addMember.run(person.householdId, `park-${tag}`, `park-${tag}@example.com`, 'person Park');
	await open(page, '/household');
	await expect(page.getByText(/^Person \d+$/)).toBeVisible();
	await expect(page.getByText('Robin', { exact: true })).toBeVisible();
	const park = page.getByRole('listitem').filter({ hasText: 'person Park' });
	await park.getByRole('button', { name: 'Remove' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(
		"Remove person Park? They won't be able to sign in until someone invites them again. Their dish and restaurant requests will be removed, but not completed ones."
	);
	await dialog.getByRole('button', { name: 'Remove' }).click();

	// Once they're gone, first names are enough again.
	await expect(page.getByText('Person', { exact: true })).toBeVisible();
	await expect(page.getByText('person Park')).toHaveCount(0);
	// Names are kept whole.
	const names = db.prepare('select name from users where household_id = ? order by id').pluck();
	expect(names.all(person.householdId)).toEqual([
		expect.stringMatching(/^Person \d+$/),
		'Robin Lee'
	]);
});

test('wraps long email addresses on Household to fit a small phone (MEA-140)', async ({
	page,
	db,
	person
}) => {
	const member = longEmail('member');
	db.prepare(
		'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
	).run(person.householdId, `sub-${member}`, member, 'Robin Lee');
	const invited = longEmail('invited');
	addInvite(db, invited, person.householdId);
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, '/household');

	// Beside Remove and Cancel, they show whole, and the page doesn't scroll sideways.
	await expect(page.getByText(member, { exact: true })).toBeVisible();
	await expect(page.getByText(invited, { exact: true })).toBeVisible();
	expect(await sideways(page)).toBe(0);
});

test('keeps the admin page from everyone but the admin', async ({ page, person: _ }) => {
	const response = await page.goto('/admin');
	expect(response?.status()).toBe(404);
});

test('shows accounts awaiting setup and explains a repeat invite (MEA-214)', async ({
	page, db, context, baseURL
}) => {
	const { email } = addNewcomer(db, { startInvite: true });
	await signInAs(db, context, baseURL, adminId(db));
	await open(page, '/admin');
	await expect(card(page, 'Households').getByText('Signed in, not set up yet')).toContainText(email);
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(card(page, 'Invite a household').getByRole('alert')).toHaveText(
		`${email} has signed in but hasn't set up a household yet. Tell them to sign in again to finish.`
	);
});

test('lets the admin invite a household', async ({ page, db, context, baseURL }) => {
	const userId = adminId(db);
	await signInAs(db, context, baseURL, userId);

	await open(page, '/admin');
	await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
	// Answered here, so nothing goes to Resend (the server's side is in page.server.spec.ts), with
	// the invite saved as the action saves it.
	const email = `household-${test.info().workerIndex}-${Date.now()}@example.com`;
	const sent = `Invited ${email} to start a household. An invite email was sent to them.`;
	await answerAction(page, '/admin', 'invite', { action: 'invite', message: sent });
	await page.getByLabel('Email').fill(email);
	addInvite(db, email, null);
	// The status is there before the invite, so a screen reader announces what it says (MEA-172).
	const invited = card(page, 'Invite a household').getByRole('status');
	await expect(invited).toHaveText('');
	const said = await newTexts(invited);
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(invited).toHaveText(sent);
	await expect.poll(said).toEqual([sent]);
	await expect(page.getByLabel('Email')).toHaveValue('');
	await expect(page.getByText(email, { exact: true })).toBeVisible();
});

// Every test's Admin shows the backups, so this is the only test that makes any, and it starts
// with none.
test("shows the last backup's age on Admin, and warns once backups stop (MEA-217)", async ({
	page,
	db,
	context,
	baseURL
}) => {
	await signInAs(db, context, baseURL, adminId(db));
	const backups = '.e2e-data/backups';
	rmSync(backups, { recursive: true, force: true });
	// A complete backup, in a folder named by its date in UTC as scripts/backup.js names them.
	const utcToday = today('UTC');
	const backUp = (date: string) => {
		mkdirSync(`${backups}/${date}`, { recursive: true });
		writeFileSync(`${backups}/${date}/meals.db`, '');
	};
	// With the year when it isn't this year.
	const label = (date: string) =>
		date.slice(0, 4) === utcToday.slice(0, 4)
			? dayLabel(date)
			: `${dayLabel(date)}, ${date.slice(0, 4)}`;
	const line = card(page, 'Backups').getByRole('paragraph');

	await open(page, '/admin');
	await expect(line).toHaveText('No backups yet. The first one runs tonight at 03:00 server time.');
	await expect(line).toHaveClass(/\berror\b/);

	// Older than yesterday, so a night's backup was missed.
	const twoDaysAgo = addDays(utcToday, -2);
	backUp(twoDaysAgo);
	await open(page, '/admin');
	await expect(line).toHaveText(
		`Last nightly backup: ${label(twoDaysAgo)} (2 days ago). Backups may have stopped.`
	);
	await expect(line).toHaveClass(/\berror\b/);

	const yesterday = addDays(utcToday, -1);
	backUp(yesterday);
	await open(page, '/admin');
	await expect(line).toHaveText(`Last nightly backup: ${label(yesterday)} (yesterday)`);
	await expect(line).not.toHaveClass(/\berror\b/);

	backUp(utcToday);
	await open(page, '/admin');
	await expect(line).toHaveText(`Last nightly backup: ${label(utcToday)} (today)`);
	await expect(line).not.toHaveClass(/\berror\b/);
});

test("lists each household's invites waiting on Admin (MEA-112)", async ({
	page,
	db,
	context,
	baseURL
}) => {
	await signInAs(db, context, baseURL, adminId(db));
	const household = addPerson(db);
	const invite = db.prepare('insert into invites (email, household_id, created_at) values (?, ?, 0)');
	invite.run('sam@example.com', household.householdId);
	invite.run('pat@example.com', household.householdId);
	await open(page, '/admin');

	const listed = page.getByRole('listitem').filter({ hasText: household.email });
	await expect(listed).toContainText('Invited: pat@example.com, sam@example.com');
});

test('wraps long email addresses on Admin to fit a small phone (MEA-140)', async ({
	page,
	db,
	context,
	baseURL
}) => {
	await signInAs(db, context, baseURL, adminId(db));
	const household = addPerson(db);
	const member = longEmail('member');
	db.prepare('update users set email = ? where id = ?').run(member, household.userId);
	const invited = longEmail('invited');
	addInvite(db, invited, household.householdId);
	const starting = longEmail('starting');
	addInvite(db, starting, null);
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, '/admin');

	// Beside Cancel, and in the household's entry, they show whole, and the page doesn't scroll
	// sideways.
	await expect(page.getByText(starting, { exact: true })).toBeVisible();
	const listed = page.getByRole('listitem').filter({ hasText: member });
	await expect(listed).toContainText(`Invited: ${invited}`);
	expect(await sideways(page)).toBe(0);
});

test('keeps the Admin page for an invite that is already gone (6.1)', async ({
	page,
	db,
	context,
	baseURL
}) => {
	await signInAs(db, context, baseURL, adminId(db));
	const email = `gone-${test.info().workerIndex}-${Date.now()}@example.com`;
	db.prepare('insert into invites (email, created_at) values (?, 0)').run(email);
	await open(page, '/admin');

	// The admin cancels it in another tab meanwhile.
	db.prepare('delete from invites where email = ?').run(email);
	const invite = page.getByRole('listitem').filter({ hasText: email });
	await invite.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByText(email, { exact: true })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
});

test('says where the admin test email went, and stays on Admin', async ({
	page,
	db,
	context,
	baseURL
}) => {
	await signInAs(db, context, baseURL, adminId(db));
	await open(page, '/admin');
	const section = page.locator('section').filter({
		has: page.getByRole('heading', { name: 'Email', level: 2 })
	});
	// It goes to the admin's own Google email, so there's no field for another.
	await expect(section.getByRole('textbox')).toHaveCount(0);

	// Answered here, so nothing goes to Resend (the server's side is in page.server.spec.ts).
	const sent = 'Test email sent to admin@example.com. Check your inbox.';
	await answerAction(page, '/admin', 'testEmail', { action: 'testEmail', message: sent });
	await section.getByRole('button', { name: 'Send test email' }).click();
	await expect(section.getByRole('status')).toHaveText(sent);
	// Only in the Email section.
	await expect(page.getByRole('status').filter({ hasText: sent })).toHaveCount(1);
	await expect(page).toHaveURL(/\/admin$/);
	await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
});

test('shows the privacy page to anyone, linked from the sign-in page', async ({ page }) => {
	await open(page, '/login');
	await page.getByRole('link', { name: 'Privacy' }).click();
	await expect(page).toHaveURL(/\/privacy$/);
	await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
});
