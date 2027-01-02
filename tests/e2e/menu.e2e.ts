import type { Dialog, Locator, Page, Request, Route } from '@playwright/test';
import {
	UNREACHABLE,
	actionsMenu,
	addDays,
	addDinner,
	addItem,
	addPerson,
	addPhotoFiles,
	addRecipe,
	announcements,
	dayLabel,
	dropActions,
	expect,
	keyboard,
	makeJpeg,
	monthDay,
	moreActions,
	open,
	pan,
	paragraph,
	pickAction,
	sundayOf,
	test,
	today,
	weekday
} from './fixtures.ts';
import type Database from 'better-sqlite3';

// The menu (design 6.9 and 7, Menu and Dinner). Dates are worked out from today in the test
// household's time zone, so the tests pass on any day of the week.

/** A day's row in the week view. */
function day(page: Page, date: string) {
	return page.locator(`a.day[href="/menu/${date}"]`);
}

/**
 * "Oct 4 to Oct 10", with the year once, after the last date, when it isn't this year's or the
 * week crosses into a new one ("Dec 27 to Jan 2, 2027"; MEA-324).
 */
function weekRange(start: string): string {
	const end = addDays(start, 6);
	const year = (date: string) => date.slice(0, 4);
	const range = `${monthDay(start)} to ${monthDay(end)}`;
	const inThisYear = year(start) === year(today()) && year(end) === year(today());
	return inThisYear ? range : `${range}, ${year(end)}`;
}

function types(page: Page) {
	return page.getByRole('form', { name: 'Type' });
}

function typeButton(page: Page, label: string) {
	return types(page).getByRole('button', { name: label, exact: true });
}

function dishSection(page: Page) {
	return page.getByRole('region', { name: 'Dishes' });
}

/** The dinner's dishes, in the order the page lists them. */
function dishLinks(page: Page) {
	return dishSection(page).getByRole('list').getByRole('link');
}

/** Move, beside a planned date at the top of its page, which opens Move to another date (MEA-303). */
const moveButton = (page: Page) =>
	page.getByRole('button', { name: 'Move to another date', exact: true });
const dishField = (page: Page) => page.getByRole('combobox', { name: 'Add a dish' });
const newRole = (page: Page) => page.getByLabel('Role', { exact: true });
const addButton = (page: Page) => page.getByRole('button', { name: 'Add', exact: true });

/**
 * Adds a dish the way a person would: picks its role when it isn't the one shown, types, then
 * taps a suggestion, which adds it, or taps "new dish" and then Add (MEA-56). Waits for the field
 * to be ready for the next dish.
 */
async function addDish(
	page: Page,
	typed: string,
	pick: { suggestion: string } | 'new',
	role?: 'main' | 'side' | 'dessert' | 'other'
) {
	if (role) await newRole(page).selectOption(role);
	await dishField(page).fill(typed);
	if (pick === 'new') {
		await page.getByRole('option', { name: `Add “${typed}” as a new dish` }).click();

	} else {
		await page.getByRole('option', { name: pick.suggestion, exact: true }).click();
	}
	await expect(dishField(page)).toHaveValue('');
}

/** Counts the requests that add a dish, which a tap, a click or a key can send. */
function countAdds(page: Page): () => number {
	let count = 0;
	page.on('request', (request) => {
		if (new URL(request.url()).search === '?/addDish') count += 1;
	});
	return () => count;
}

/** Counts the requests that find out where dinners gone from a day went (MEA-256). */
function countFinds(page: Page): () => number {
	let count = 0;
	page.on('request', (request) => {
		if (new URL(request.url()).search === '?/find') count += 1;
	});
	return () => count;
}

/** Whether nothing covers the middle of the element, so a tap there reaches it. */
function uncovered(locator: Locator) {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return top !== null && element.contains(top);
	});
}

/** Whether the dish suggestions reach the middle of the element, over it or under it. */
function suggestionsAt(locator: Locator) {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		return document
			.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
			.some((found) => found.matches('[role=listbox]'));
	});
}

/** Where the element's top and bottom edges are on the screen. */
function edges(locator: Locator) {
	return locator.evaluate((element) => {
		const { top, bottom } = element.getBoundingClientRect();
		return { top, bottom };
	});
}

/** How far down the page is scrolled. */
function scrolled(page: Page) {
	return page.evaluate(() => window.scrollY);
}

/** Whether the page is scrolled as far down as it goes. */
function atBottom(page: Page) {
	return page.evaluate(
		() => Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight
	);
}

/**
 * The dish field is clear of the header, and its suggestions end just above `limit` on the screen,
 * with the role and Add between them, in place and uncovered (MEA-238, MEA-265).
 */
async function expectDishesShownAbove(page: Page, limit: number) {
	const shown = await edges(page.getByRole('listbox'));
	expect(limit - shown.bottom).toBeGreaterThan(0);
	expect(limit - shown.bottom).toBeLessThan(16);
	const field = await edges(dishField(page));
	expect(field.top).toBeGreaterThan((await edges(page.getByRole('banner'))).bottom);
	for (const control of [newRole(page), addButton(page)]) {
		const { top, bottom } = await edges(control);
		expect(top).toBeGreaterThan(field.bottom);
		expect(bottom).toBeLessThan(shown.top);
		expect(await uncovered(control)).toBe(true);
	}
}

/** How tall the dish suggestions are on the screen. */
async function suggestionsHeight(page: Page): Promise<number> {
	const { top, bottom } = await edges(page.getByRole('listbox'));
	return bottom - top;
}

/**
 * Plans a dinner three days from today with four dishes, which put its dish field low enough on a
 * phone that, with the keyboard closed and the page at its top, the six suggestions for "Cr" (five
 * dishes and "new dish") would reach the feedback button and the tab bar. Returns its date.
 */
function addLowDishField(db: Database.Database, householdId: number): string {
	const date = addDays(today(), 3);
	addDinner(db, householdId, date, {
		dishes: [
			[addRecipe(db, householdId, { name: 'Roast chicken' }), 'main'],
			[addRecipe(db, householdId, { name: 'Green salad' }), 'side'],
			[addRecipe(db, householdId, { name: 'Mashed potatoes' }), 'side'],
			[addRecipe(db, householdId, { name: 'Apple pie' }), 'dessert']
		]
	});
	for (const name of ['Cranberry sauce', 'Creamed corn', 'Crispy potatoes', 'Croissants', 'Croutons']) {
		addRecipe(db, householdId, { name });
	}
	return date;
}

/**
 * "Tue, Oct 7", with the year when it isn't this year's ("Tue, Jan 5, 2027"), as a day's page and
 * Copy a dinner show a date.
 */
function dateLabel(date: string): string {
	const year = date.slice(0, 4);
	return year === today().slice(0, 4) ? dayLabel(date) : `${dayLabel(date)}, ${year}`;
}

function dinnerRow(db: Database.Database, householdId: number, date: string) {
	return db
		.prepare('select id, type, note, servings from dinners where household_id = ? and date = ?')
		.get(householdId, date) as
		| { id: number; type: string; note: string | null; servings: number }
		| undefined;
}

/** The date's dinners, with their restaurants, in the order they were added. */
function dinnerRows(db: Database.Database, householdId: number, date: string) {
	return db
		.prepare(
			'select id, label, type, restaurant_name as restaurant, note from dinners where household_id = ? and date = ? order by id'
		)
		.all(householdId, date) as {
		id: number;
		label: string | null;
		type: string;
		restaurant: string | null;
		note: string | null;
	}[];
}

function dinnerDishes(db: Database.Database, dinnerId: number) {
	return db
		.prepare(
			'select dishes.name, dinner_dishes.role from dinner_dishes join dishes on dishes.id = dinner_dishes.dish_id where dinner_id = ? order by dinner_dishes.id'
		)
		.all(dinnerId);
}

/**
 * Someone else in the household moves one dinner onto the other's date, so the two swap, as
 * Move to another date does.
 */
function swap(db: Database.Database, dinnerId: number, otherId: number) {
	const dateOf = (id: number) =>
		db.prepare('select date from dinners where id = ?').pluck().get(id) as string;
	const [date, otherDate] = [dateOf(dinnerId), dateOf(otherId)];
	db.transaction(() => {
		db.prepare("update dinners set date = 'moving' where id = ?").run(dinnerId);
		db.prepare('update dinners set date = ? where id = ?').run(date, otherId);
		db.prepare('update dinners set date = ? where id = ?').run(otherDate, dinnerId);
	})();
}

/** Coming back to the app, which reloads the page's data (Q11). */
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

/** The week's notes as they read there, line breaks included, and whether any is cut off. */
function weekNotes(page: Page) {
	return page.locator('a.day .note').evaluateAll((notes: HTMLElement[]) =>
		notes.map((note) => ({
			text: note.innerText,
			cutOff: note.scrollHeight > note.clientHeight || note.scrollWidth > note.clientWidth
		}))
	);
}

/**
 * How each of the days shows (design 7, Menu; MEA-284): "line", one line with no card around it,
 * as each day before today shows, or "card", as today and each day after show. Nothing in a day is
 * crossed off anymore (MEA-270 and MEA-278 did), or it shows as "crossed off".
 */
function looks(days: Locator) {
	return days.evaluateAll((rows) =>
		rows.map((row) => {
			const crossed = [row, ...row.querySelectorAll('*')].some((element) =>
				getComputedStyle(element).textDecorationLine.includes('line-through')
			);
			if (crossed) return 'crossed off';
			// A card has a border all round, and a line at most one between it and the line above.
			return getComputedStyle(row).borderLeftStyle === 'none' ? 'line' : 'card';
		})
	);
}

/** What `looks` gives for the week from `sunday` when today is `now`: a line before today. */
function pastLines(sunday: string, now = today()) {
	return Array.from({ length: 7 }, (_, index) => (addDays(sunday, index) < now ? 'line' : 'card'));
}

/**
 * What the week's name says (MEA-284): "This week · Oct 4 to Oct 10", "Next week · …" or "Last
 * week · …" for the weeks around today's, or the dates alone for any other.
 */
function weekName(start: string): string {
	const weeks = Math.round((Date.parse(start) - Date.parse(sundayOf(today()))) / (7 * 86_400_000));
	const relative = RELATIVE_WEEKS[weeks];
	return relative ? `${relative} · ${weekRange(start)}` : weekRange(start);
}

const RELATIVE_WEEKS: Record<number, string> = { [-1]: 'Last week', 0: 'This week', 1: 'Next week' };

/** The week's name, between its arrows. */
function weekLabel(page: Page) {
	return page.getByRole('navigation', { name: 'Weeks' }).locator('.week-label');
}

/** An arrow beside the week's name, which opens the week before or after (MEA-284). */
function arrow(page: Page, name: 'Previous week' | 'Next week') {
	return page.getByRole('navigation', { name: 'Weeks' }).getByRole('link', { name, exact: true });
}

/** This week, beside the heading only on another week (MEA-284). */
function thisWeek(page: Page) {
	return page.getByRole('link', { name: 'This week', exact: true });
}

/** The week shows these dates' days in order: each one's weekday and date's number, and link. */
async function expectDays(page: Page, dates: string[]) {
	await expect(page.locator('a.day .weekday')).toHaveText(dates.map(weekday));
	await expect(page.locator('a.day .number')).toHaveText(dates.map((date) => `${+date.slice(8)}`));
	await expect
		.poll(() =>
			page.locator('a.day').evaluateAll((days) => days.map((day) => day.getAttribute('href')))
		)
		.toEqual(dates.map((date) => `/menu/${date}`));
}

/**
 * Has the week's data say today is `date` whenever the app opens a week without reloading the
 * page, as the server's would on that day, so a test can show a week as it looks on any day, such
 * as a Friday. The page's first load comes from the server as it is.
 */
async function asIfToday(page: Page, date: string) {
	await page.route('**/menu/__data.json*', async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		// Each node's data is flattened by devalue: its first value is what the load returned,
		// with the index of each field's value.
		for (const node of body.nodes) {
			const values = node?.data;
			if (Array.isArray(values) && 'today' in values[0]) values[0].today = values.push(date) - 1;
		}
		await route.fulfill({ response, json: body });
	});
}

/** Makes requests that match take a while, as on a slow phone connection. */
async function slow(page: Page, matches: (url: URL) => boolean, ms: number) {
	await page.route(matches, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, ms));
		await route.continue();
	});
}

/**
 * Holds back the answers to requests that match until the function it returns is called, as on
 * a slow phone connection. The server gets each request right away and makes the change.
 */
async function holdAnswers(page: Page, matches: (url: URL) => boolean): Promise<() => void> {
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(matches, async (route) => {
		const response = await route.fetch();
		await released;
		await route.fulfill({ response });
	});
	return release;
}

/** Saves the servings and note, which goes to the date's week with "Saved" on its row. */
async function saveToWeek(page: Page, date: string) {
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	await expect(day(page, date).getByRole('status')).toHaveText('Saved');
}

const LEAVE = 'Leave without saving? What you typed may be lost.';
const CHANGED = 'Someone changed this dinner since you opened it.';
/** What Add a dinner's sheet and a request's Add sheet say in place of CHANGED (MEA-146). */
const DAY_CHANGED = "This day's dinners changed. Check the labels and try again.";
/** What a day says when someone cleared a dinner while something typed for it isn't saved. */
const CLEARED = 'Someone cleared this dinner. Save to plan it again with what you typed.';

/**
 * What a day says when someone moved a dinner to `date` while something typed for it isn't saved,
 * with Open to take it there (MEA-256).
 */
function movedTo(date: string, dinners = 1): string {
	const them = dinners > 1;
	return `Someone moved ${them ? 'these dinners' : 'this dinner'} to ${dateLabel(date)}. What you typed goes with ${them ? 'them' : 'it'}. Open ${dateLabel(date)}`;
}

/** Open on a day's notice, which goes to the date a dinner was moved to with what was typed. */
function openMoved(page: Page, date: string) {
	return page.getByRole('alert').getByRole('button', { name: `Open ${dayLabel(date)}` });
}

/** What leaving asks with a dish name typed and not added, which Save doesn't add (MEA-127). */
function leaveDish(name: string): string {
	return `Leave without adding ${name}? What you typed may be lost.`;
}

test('plans a week with all four dinner types, with dishes and roles', async ({
	page,
	db,
	person
}) => {
	const tacosId = addRecipe(db, person.householdId, {
		name: 'Chicken tacos',
		ingredients: [{ item: 'Tortillas', amount: 8 }]
	});
	addRecipe(db, person.householdId, { name: 'Rice' });
	const now = today();
	const thisSunday = sundayOf(now);
	const thisWeekDates = Array.from({ length: 7 }, (_, index) => addDays(thisSunday, index));
	// Next week's days are all still to come, so each shows as a card whatever day today is.
	const sunday = addDays(thisSunday, 7);
	const week = Array.from({ length: 7 }, (_, index) => addDays(sunday, index));
	const [sun, mon, tue, wed] = week as [string, string, string, string];

	// The Menu tab opens this week, with nothing planned yet and today highlighted.
	await open(page, '/groceries');
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Menu' }).click();
	await expect(page).toHaveURL(/\/menu$/);
	await expect(page.getByRole('heading', { name: 'Menu', level: 1 })).toBeVisible();
	await expect(weekLabel(page)).toHaveText(weekName(thisSunday));
	await expect(thisWeek(page)).toHaveCount(0);
	await expectDays(page, thisWeekDates);
	for (const date of thisWeekDates) await expect(day(page, date)).toContainText('Not planned');
	await expect(page.locator('a.day[aria-current="date"]')).toHaveAttribute('href', `/menu/${now}`);
	await expect(day(page, now).locator('.tonight')).toHaveText('Tonight');
	await expect(page.getByText('Tonight', { exact: true })).toHaveCount(1);

	// Next week, where Sunday is Cooking at home, with dishes found by searching and typed as new
	// names.
	await arrow(page, 'Next week').click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
	await expect(weekLabel(page)).toHaveText(weekName(sunday));
	await day(page, sun).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${sun}$`));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		new RegExp(`^Sunday, ${monthDay(sun)}`)
	);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	// It shows Cooking at home at the household's usual servings, unsaved (6.9).
	await expect(types(page).getByRole('button', { pressed: true })).toHaveText(['Cooking at home']);
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('4');
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('');
	await expect(dishSection(page).getByText('No dishes yet.')).toBeVisible();
	// The first dish is a Main.
	await expect(newRole(page)).toHaveValue('main');
	await addDish(page, 'taco', { suggestion: 'Chicken tacos' });
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	// Adding it planned the date as Cooking at home, at the household's usual servings.
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('4');
	await expect(page.getByLabel('Role for Chicken tacos')).toHaveValue('main');
	await expect(page.getByText('Not planned yet.', { exact: false })).toHaveCount(0);
	// The field is ready for the next dish, which starts as a Side.
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	await expect(newRole(page)).toHaveValue('side');

	await addDish(page, 'Garlic bread', 'new');
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Garlic bread']);
	await expect(page.getByLabel('Role for Garlic bread')).toHaveValue('side');
	// A dish made by name has the usual servings and no recipe yet.
	expect(
		db
			.prepare(
				"select servings, (select count(*) from dish_ingredients where dish_id = dishes.id) as ingredients from dishes where household_id = ? and name = 'Garlic bread'"
			)
			.get(person.householdId)
	).toEqual({ servings: 4, ingredients: 0 });

	// Suggestions exclude this dinner's dishes, including the exact-name new option.
	await dishField(page).fill('chicken');
	await expect(page.getByRole('option', { name: 'Chicken tacos', exact: true })).toHaveCount(0);
	await dishField(page).fill('Chicken tacos');
	await expect(page.getByRole('listbox')).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Garlic bread']);

	// A role picked before adding, then the default again.
	await addDish(page, 'Apple pie', 'new', 'dessert');
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Garlic bread', 'Apple pie']);
	await expect(newRole(page)).toHaveValue('side');
	await addDish(page, 'ric', { suggestion: 'Rice' });
	await addDish(page, 'Sweet corn', 'new');
	// Listed Main, Side, Dessert, Other, each role in the order added.
	await expect(dishLinks(page)).toHaveText([
		'Chicken tacos',
		'Garlic bread',
		'Rice',
		'Sweet corn',
		'Apple pie'
	]);

	// A sequence of role changes saves only the last choice.
	let rolePosts = 0;
	page.on('request', (request) => {
		if (request.method() === 'POST' && new URL(request.url()).search === '?/role') rolePosts++;
	});
	const role = page.getByLabel('Role for Sweet corn');
	await role.selectOption('dessert');
	await role.selectOption('other');
	await expect(dishLinks(page)).toHaveText([
		'Chicken tacos',
		'Garlic bread',
		'Rice',
		'Apple pie',
		'Sweet corn'
	]);
	await expect(role).toHaveValue('other');
	expect(rolePosts).toBe(1);

	// Removing a dish takes it off the dinner, not out of the recipes.
	await page.getByRole('button', { name: 'Remove Sweet corn' }).click();
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Garlic bread', 'Rice', 'Apple pie']);
	expect(
		db
			.prepare("select count(*) from dishes where household_id = ? and name = 'Sweet corn'")
			.pluck()
			.get(person.householdId)
	).toBe(1);

	// Servings and a note.
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('6');
	await page.getByLabel('Note', { exact: true }).fill('Birthday dinner');
	await saveToWeek(page, sun);
	await expect(day(page, sun).locator('.note')).toHaveText('Birthday dinner');
	await expect(weekLabel(page)).toHaveText(weekName(sunday));
	const sunDinner = dinnerRow(db, person.householdId, sun);
	expect(sunDinner).toMatchObject({ type: 'cook', note: 'Birthday dinner', servings: 6 });
	expect(dinnerDishes(db, sunDinner?.id ?? 0)).toEqual([
		{ name: 'Chicken tacos', role: 'main' },
		{ name: 'Garlic bread', role: 'side' },
		{ name: 'Apple pie', role: 'dessert' },
		{ name: 'Rice', role: 'side' }
	]);
	// Its dishes open their recipes at the servings saved.
	await day(page, sun).click();
	await expect(dishLinks(page).first()).toHaveAttribute('href', `/recipes/${tacosId}?servings=6`);

	// Monday: Eating out, which has a restaurant and a note but no dishes or servings.
	const backToWeek = page.getByRole('link', { name: `‹ Week of ${monthDay(sunday)}` });
	await backToWeek.click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
	await day(page, mon).click();
	await typeButton(page, 'Eating out').click();
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await expect(page.getByLabel('Servings', { exact: true })).toHaveCount(0);
	await expect(page.getByLabel('Note', { exact: true })).toHaveAttribute(
		'placeholder',
		'Anything to remember'
	);
	await page.getByLabel('Note', { exact: true }).fill('Pizza at Mario’s');
	await saveToWeek(page, mon);

	// Tuesday: Bringing a dish, with the dish to bring.
	await day(page, tue).click();
	await typeButton(page, 'Bringing a dish').click();
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	// It fills in at once, and is saved once it's no longer busy (MEA-145).
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-busy', 'false');
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('4');
	await addDish(page, 'Potato salad', 'new');
	await expect(dishLinks(page)).toHaveText(['Potato salad']);
	await expect(page.getByLabel('Role for Potato salad')).toHaveValue('main');
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await page.getByLabel('Note', { exact: true }).fill('Picnic at the lake');
	await saveToWeek(page, tue);

	// Wednesday: Leftovers.
	await day(page, wed).click();
	await typeButton(page, 'Leftovers').click();
	await expect(typeButton(page, 'Leftovers')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await page.getByLabel('Note', { exact: true }).fill('Tacos from Sunday');
	await saveToWeek(page, wed);

	// The week shows what leads each day's dinner, its type when it isn't Cooking at home, its
	// other dishes by role and its note (MEA-284).
	await expect(day(page, sun).locator('.lead')).toHaveText('Chicken tacos');
	await expect(day(page, sun).locator('.more')).toHaveText([
		'with Garlic bread, Rice',
		'Dessert: Apple pie'
	]);
	await expect(day(page, sun)).not.toContainText('Cooking at home');
	await expect(day(page, sun).locator('.note')).toHaveText('Birthday dinner');
	await expect(day(page, mon).locator('.lead')).toHaveText('Eating out');
	await expect(day(page, mon).locator('.more')).toHaveCount(0);
	await expect(day(page, mon).locator('.note')).toHaveText('Pizza at Mario’s');
	await expect(day(page, tue).locator('.lead')).toHaveText('Potato salad');
	await expect(day(page, tue).locator('.more')).toHaveText(['Bringing a dish']);
	await expect(day(page, tue).locator('.note')).toHaveText('Picnic at the lake');
	await expect(day(page, wed).locator('.lead')).toHaveText('Leftovers');
	await expect(day(page, wed).locator('.more')).toHaveCount(0);
	await expect(day(page, wed).locator('.note')).toHaveText('Tacos from Sunday');
	for (const date of week.slice(4)) {
		await expect(day(page, date)).toContainText('Not planned');
		await expect(day(page, date).locator('.dinner')).toHaveCount(0);
	}
	await expect(page.getByText('Tonight', { exact: true })).toHaveCount(0);

	// The arrows, and This week beside the heading.
	const nextSunday = addDays(sunday, 7);
	await arrow(page, 'Next week').click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${nextSunday}$`));
	await expect(weekLabel(page)).toHaveText(weekName(nextSunday));
	await expectDays(page, Array.from({ length: 7 }, (_, index) => addDays(nextSunday, index)));
	await expect(page.locator('a.day', { hasText: 'Not planned' })).toHaveCount(7);
	await thisWeek(page).click();
	await expect(page).toHaveURL(/\/menu$/);
	await expect(weekLabel(page)).toHaveText(weekName(thisSunday));
	await expect(thisWeek(page)).toHaveCount(0);
	await expect(day(page, now).locator('.tonight')).toHaveText('Tonight');
	await arrow(page, 'Next week').click();
	await expect(day(page, sun).locator('.note')).toHaveText('Birthday dinner');
	const lastSunday = addDays(thisSunday, -7);
	await arrow(page, 'Previous week').click();
	await expect(weekLabel(page)).toHaveText(weekName(thisSunday));
	await arrow(page, 'Previous week').click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${lastSunday}$`));
	await expect(weekLabel(page)).toHaveText(weekName(lastSunday));
	await expectDays(page, Array.from({ length: 7 }, (_, index) => addDays(lastSunday, index)));
	await expect(page.locator('a.day', { hasText: 'Not planned' })).toHaveCount(7);
});

test('shows the week of any date, and turns away dates that do not exist', async ({
	page,
	person: _
}) => {
	const sunday = sundayOf(today());
	const week = (start: string) => Array.from({ length: 7 }, (_, index) => addDays(start, index));
	// Any day of a week shows that week, starting on its Sunday.
	await page.goto(`/menu?week=${addDays(sunday, 10)}`);
	await expectDays(page, week(addDays(sunday, 7)));

	await page.goto('/menu?week=someday');
	await expect(page).toHaveURL(/\/menu$/);
	await expectDays(page, week(sunday));

	for (const path of ['/menu/2026-02-30', '/menu/someday']) {
		const response = await page.goto(path);
		expect(response?.status(), path).toBe(404);
	}
});

/** A day's line, as each day before today shows (MEA-284). */
function line(page: Page, date: string) {
	return day(page, date).locator('.summary');
}

/** Whether what's in the element runs past it, so its end is cut off. */
function cutOff(locator: Locator) {
	return locator.evaluate((element) => element.scrollWidth > element.clientWidth);
}

/** The light theme's --muted, the color of each day before today's line. */
const MUTED = 'rgb(107, 88, 71)';

// Each day before today, in the household's time zone, is one dimmed line on every week, with
// what leads each of its dinners in bold and the rest after it, cut off with an ellipsis when it
// doesn't fit, and nothing crossed off (design 7, Menu; MEA-284, replacing MEA-270 and MEA-278).
test("shows each day before today as one dimmed line, each dinner's lead in bold, never crossed off, on every week", async ({
	page,
	db,
	person
}) => {
	const dish = (name: string) => addRecipe(db, person.householdId, { name });
	const [tacos, rice, pie, chips, salad, pasta] = [
		'Chicken tacos',
		'Rice',
		'Apple pie',
		'Chips',
		'Potato salad',
		'Pasta'
	].map(dish) as [number, number, number, number, number, number];
	const now = today();
	const sunday = sundayOf(now);
	const lastWeek = addDays(sunday, -7);
	const [lastSun, lastMon, lastTue, lastWed, lastThu, lastFri, lastSat] = Array.from(
		{ length: 7 },
		(_, index) => addDays(lastWeek, index)
	) as [string, string, string, string, string, string, string];
	// Last week has a dinner of each type, a day with two, one with no dishes and a day with none.
	addDinner(db, person.householdId, lastSun, {
		note: 'Grandma visits',
		dishes: [
			[pie, 'dessert'],
			[rice, 'side'],
			[tacos, 'main'],
			[chips, 'other']
		]
	});
	addDinner(db, person.householdId, lastMon, {
		type: 'eat_out',
		restaurantName: 'Noodle Bar',
		note: 'Table for 4'
	});
	addDinner(db, person.householdId, lastTue, { type: 'leftovers', note: 'Soup\nand bread' });
	addDinner(db, person.householdId, lastWed, {
		type: 'going',
		note: 'Potluck',
		dishes: [
			[salad, 'main'],
			[chips, 'side']
		]
	});
	labelDinner(
		db,
		addDinner(db, person.householdId, lastThu, { dishes: [[pasta, 'main']] }),
		'Kids'
	);
	labelDinner(db, addDinner(db, person.householdId, lastThu, { type: 'eat_out' }), 'Adults');
	addDinner(db, person.householdId, lastFri, { note: 'Something easy' });
	addDinner(db, person.householdId, now, { type: 'leftovers', note: 'Tacos again' });
	addDinner(db, person.householdId, addDays(now, 1), {
		type: 'eat_out',
		restaurantName: 'Pizza Palace'
	});
	const days = page.locator('a.day');

	// This week, the days before today are lines, and today, which says Tonight, and the days
	// after it are cards.
	await page.goto('/menu');
	await expect.poll(() => looks(days)).toEqual(pastLines(sunday));
	await expect(day(page, now).locator('.tonight')).toHaveText('Tonight');

	// Every day the week before is a line, and none the week after.
	await arrow(page, 'Previous week').click();
	await expect(weekLabel(page)).toHaveText(weekName(lastWeek));
	await expect.poll(() => looks(days)).toEqual(pastLines(lastWeek));
	// What leads each dinner, then its other dishes, its type for Eating out or Bringing a dish,
	// or a Leftovers dinner's note, with a semicolon between a day's dinners. Other notes and
	// Cooking at home don't show.
	await expect(days.locator('.summary')).toHaveText([
		'Chicken tacos, Rice, Apple pie, Chips',
		'Noodle Bar · Eating out',
		'Leftovers · Soup and bread',
		'Potato salad, Chips · Bringing a dish',
		'Pasta; Eating out',
		'No dishes yet',
		'Not planned'
	]);
	await expect(days.locator('.summary b')).toHaveText([
		'Chicken tacos',
		'Noodle Bar',
		'Leftovers',
		'Potato salad',
		'Pasta',
		'Eating out'
	]);
	for (const date of [lastSun, lastMon, lastSat]) {
		// Dimmed, its weekday and date's number beside the dinners, on one line.
		await expect(day(page, date)).toHaveCSS('color', MUTED);
		await expect(day(page, date).locator('.weekday')).toHaveText(weekday(date));
		expect((await day(page, date).boundingBox())?.height).toBeLessThan(50);
	}
	// The longest is cut off with an ellipsis on a phone, and the page doesn't scroll sideways.
	expect(await cutOff(line(page, lastSun))).toBe(true);
	await expect(line(page, lastSun)).toHaveCSS('text-overflow', 'ellipsis');
	expect(await cutOff(line(page, lastMon))).toBe(false);
	expect(await sideways(page)).toBe(0);
	// Each still opens its day.
	await day(page, lastThu).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${lastThu}$`));
	await page.goBack();
	await expect.poll(() => looks(days)).toEqual(pastLines(lastWeek));

	await thisWeek(page).click();
	await expect.poll(() => looks(days)).toEqual(pastLines(sunday));
	await arrow(page, 'Next week').click();
	await expect(weekLabel(page)).toHaveText(weekName(addDays(sunday, 7)));
	await expect.poll(() => looks(days)).toEqual(pastLines(addDays(sunday, 7)));

	// Yesterday's dinner is a line, and opens to be changed as before, with Saved on its line.
	const yesterday = addDays(now, -1);
	addDinner(db, person.householdId, yesterday, { note: 'Taco night', dishes: [[tacos, 'main']] });
	await page.goto(`/menu?week=${yesterday}`);
	await expect(line(page, yesterday)).toHaveText('Chicken tacos');
	await expect(day(page, yesterday)).not.toContainText('Taco night');
	await day(page, yesterday).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${yesterday}$`));
	await page.getByLabel('Note', { exact: true }).fill('Taco night with friends');
	await saveToWeek(page, yesterday);
	expect(dinnerRow(db, person.householdId, yesterday)?.note).toBe('Taco night with friends');
	await expect.poll(() => looks(days)).toEqual(pastLines(sundayOf(yesterday)));

	// The same days are lines on a computer as on a phone, and neither scrolls sideways.
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect.poll(() => looks(days)).toEqual(pastLines(sundayOf(yesterday)));
	expect(await sideways(page)).toBe(0);
	await page.goto(`/menu?week=${lastWeek}`);
	expect(await cutOff(line(page, lastSun))).toBe(false);
});

test.describe('on a phone a day behind the household', () => {
	// Pago Pago is 25 hours behind Kiritimati, so its date is always a day or two before the date
	// there, whatever the time.
	test.use({ timezoneId: 'Pacific/Pago_Pago' });

	test("shows the days before today in the household's time zone as lines, not the phone's", async ({
		page,
		db,
		person
	}) => {
		db.prepare("update households set time_zone = 'Pacific/Kiritimati' where id = ?").run(
			person.householdId
		);
		const now = today('Pacific/Kiritimati');
		const phoneDate = today('Pacific/Pago_Pago');
		addDinner(db, person.householdId, phoneDate, { type: 'leftovers', note: 'Taco night' });
		const days = page.locator('a.day');

		// The phone's date has passed where the household is, so its day is a line, as the server
		// shows its week and as the phone shows it after going there within the app.
		await page.goto(`/menu?week=${phoneDate}`);
		await expect(line(page, phoneDate)).toHaveText('Leftovers · Taco night');
		await expect.poll(() => looks(days)).toEqual(pastLines(sundayOf(phoneDate), now));
		await arrow(page, 'Previous week').click();
		await expect
			.poll(() => looks(days))
			.toEqual(pastLines(addDays(sundayOf(phoneDate), -7), now));
		await arrow(page, 'Next week').click();
		await expect.poll(() => looks(days)).toEqual(pastLines(sundayOf(phoneDate), now));

		// Today where the household is is a card, and says Tonight.
		await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Menu' }).click();
		await expect(page).toHaveURL(/\/menu$/);
		await expect(day(page, now).locator('.tonight')).toHaveText('Tonight');
		await expect.poll(() => looks(days)).toEqual(pastLines(sundayOf(now), now));
	});
});

/** The light theme's --accent, the color of today's border and its date's circle. */
const ACCENT = 'rgb(178, 58, 34)';

/** How large the element is on the screen, in whole pixels. */
async function size(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error('Nothing there');
	return { width: Math.round(box.width), height: Math.round(box.height) };
}

/**
 * The image each of a day's dinners shows (MEA-284): its photo's address, "fork and knife" for
 * Eating out, "container" for Leftovers, or "empty" for the recipes' empty square.
 */
function images(row: Locator) {
	return row.locator('.image').evaluateAll((shown) =>
		shown.map((image) => {
			if (image instanceof HTMLImageElement) return image.getAttribute('src');
			if (image.classList.contains('fork-and-knife')) return 'fork and knife';
			if (image.classList.contains('food-container')) return 'container';
			return image.childElementCount === 0 ? 'empty' : 'unknown';
		})
	);
}

// The week's heading and arrows (design 7, Menu; MEA-284): "Menu", with This week beside it only on
// another week, and the arrows either side of the week's name.
test("names the weeks around today's This week, Next week and Last week between its arrows, with This week beside Menu on another week", async ({
	page,
	person: _
}) => {
	const sunday = sundayOf(today());
	const weeks = page.getByRole('navigation', { name: 'Weeks' });
	const heading = page.getByRole('heading', { name: 'Menu', level: 1 });
	await open(page, '/menu');
	await expect(weekLabel(page)).toHaveText(`This week · ${weekRange(sunday)}`);
	await expect(thisWeek(page)).toHaveCount(0);
	// The arrows, either side of the name, are named for screen readers and open the weeks
	// before and after.
	await expect(weeks.getByRole('link')).toHaveCount(2);
	await expect(arrow(page, 'Previous week')).toHaveAttribute(
		'href',
		`/menu?week=${addDays(sunday, -7)}`
	);
	await expect(arrow(page, 'Next week')).toHaveAttribute('href', `/menu?week=${addDays(sunday, 7)}`);
	const label = (await weekLabel(page).boundingBox())!;
	const previous = (await arrow(page, 'Previous week').boundingBox())!;
	const next = (await arrow(page, 'Next week').boundingBox())!;
	expect(previous.x + previous.width).toBeLessThanOrEqual(label.x);
	expect(next.x).toBeGreaterThanOrEqual(label.x + label.width);
	for (const box of [previous, next]) {
		expect(box.y + box.height / 2).toBeGreaterThan(label.y);
		expect(box.y + box.height / 2).toBeLessThan(label.y + label.height);
	}
	const days = (await edges(page.locator('ol.days'))).top;

	// Next week has This week beside the heading, and the days don't move for it.
	await arrow(page, 'Next week').click();
	await expect(weekLabel(page)).toHaveText(`Next week · ${weekRange(addDays(sunday, 7))}`);
	await expect(thisWeek(page)).toBeVisible();
	const button = await edges(thisWeek(page));
	const title = await edges(heading);
	expect(button.top).toBeLessThan(title.bottom);
	expect(button.bottom).toBeGreaterThan(title.top);
	expect((await edges(page.locator('ol.days'))).top).toBe(days);

	// A week further off has its dates alone.
	await arrow(page, 'Next week').click();
	await expect(weekLabel(page)).toHaveText(weekRange(addDays(sunday, 14)));
	await thisWeek(page).click();
	await expect(page).toHaveURL(/\/menu$/);
	await expect(thisWeek(page)).toHaveCount(0);
	await arrow(page, 'Previous week').click();
	await expect(weekLabel(page)).toHaveText(`Last week · ${weekRange(addDays(sunday, -7))}`);
	await expect(thisWeek(page)).toBeVisible();
	// A week in another year names it, as before.
	const farOff = addDays(sunday, 104 * 7);
	await page.goto(`/menu?week=${farOff}`);
	await expect(weekLabel(page)).toHaveText(weekRange(farOff));
	await expect(weekLabel(page)).toContainText(`, ${addDays(farOff, 6).slice(0, 4)}`);

	// On a 320 px phone, the dates go on a line of their own rather than break up.
	await page.goto('/menu');
	await page.setViewportSize({ width: 320, height: 640 });
	const dates = await size(weekLabel(page).locator('.dates'));
	expect(dates.height).toBeLessThan(35);
	expect(await sideways(page)).toBe(0);
});

// Today and each day after are cards (design 7, Menu; MEA-284): each dinner with its image, what
// leads it, its type, its other dishes by role and its whole note.
test("shows each day from today on as a card, each dinner with its image, what leads it, its type, its other dishes by role and its note", async ({
	page,
	db,
	person
}) => {
	const [roastPhoto, saladPhoto, breadPhoto, macPhoto] = [
		await addDishPhoto(page, 20),
		await addDishPhoto(page, 100),
		await addDishPhoto(page, 40),
		await addDishPhoto(page, 60)
	];
	const dish = (name: string, photoKey: string | null = null) =>
		addRecipe(db, person.householdId, { name, photoKey });
	const roast = dish('Roast chicken', roastPhoto);
	const salad = dish('Green salad', saladPhoto);
	const rolls = dish('Dinner rolls');
	const cake = dish('Lemon cake');
	const chips = dish('Chips');
	const stew = dish('Beef stew');
	const bread = dish('Garlic bread', breadPhoto);
	const corn = dish('Sweet corn');
	const beans = dish('Green beans');
	const pie = dish('Apple pie');
	const potatoSalad = dish('Potato salad');
	const mac = dish('Macaroni and cheese', macPhoto);
	// Next week's days are all still to come, so each is a card.
	const sunday = addDays(sundayOf(today()), 7);
	const [sun, mon, tue, wed, thu, fri, sat] = Array.from({ length: 7 }, (_, index) =>
		addDays(sunday, index)
	) as [string, string, string, string, string, string, string];
	addDinner(db, person.householdId, sun, {
		note: 'Grandma visits',
		dishes: [
			[cake, 'dessert'],
			[salad, 'side'],
			[roast, 'main'],
			[chips, 'other'],
			[rolls, 'side']
		]
	});
	// The Main has no photo, so the first dish with one, a Side, shows.
	addDinner(db, person.householdId, mon, {
		dishes: [
			[stew, 'main'],
			[bread, 'side']
		]
	});
	// No Main, so the first Side leads, and no photo.
	addDinner(db, person.householdId, tue, {
		dishes: [
			[pie, 'dessert'],
			[corn, 'side'],
			[beans, 'side']
		]
	});
	addDinner(db, person.householdId, wed, {
		type: 'eat_out',
		restaurantName: 'Thai Garden',
		note: 'Table for 4 at 7'
	});
	addDinner(db, person.householdId, thu, { type: 'leftovers', note: 'Roast from Sunday' });
	addDinner(db, person.householdId, fri, { type: 'going', dishes: [[potatoSalad, 'main']] });
	labelDinner(
		db,
		addDinner(db, person.householdId, sat, { dishes: [[mac, 'main']] }),
		'Kids'
	);
	labelDinner(db, addDinner(db, person.householdId, sat, { type: 'eat_out' }), 'Adults');
	labelDinner(db, addDinner(db, person.householdId, sat, { note: 'Bring a dish?' }), 'Guests');

	await open(page, `/menu?week=${sunday}`);
	const days = page.locator('a.day');
	expect(await looks(days)).toEqual(Array(7).fill('card'));
	// Each card's weekday is over its date's number.
	const sunWeekday = await edges(day(page, sun).locator('.weekday'));
	expect((await edges(day(page, sun).locator('.number'))).top).toBeGreaterThanOrEqual(
		sunWeekday.bottom - 1
	);
	await expect(day(page, sun).locator('.weekday')).toHaveText(weekday(sun));

	// Main dishes lead, then Sides after "with", Desserts after "Dessert:" and Others after
	// "Also:", and the note. Cooking at home isn't named.
	await expect(day(page, sun).locator('.lead')).toHaveText('Roast chicken');
	await expect(day(page, sun).locator('.more')).toHaveText([
		'with Green salad, Dinner rolls',
		'Dessert: Lemon cake',
		'Also: Chips'
	]);
	await expect(day(page, sun).locator('.note')).toHaveText('Grandma visits');
	await expect(page.locator('ol.days')).not.toContainText('Cooking at home');
	await expect(day(page, mon).locator('.lead')).toHaveText('Beef stew');
	await expect(day(page, mon).locator('.more')).toHaveText(['with Garlic bread']);
	await expect(day(page, tue).locator('.lead')).toHaveText('Sweet corn');
	await expect(day(page, tue).locator('.more')).toHaveText(['with Green beans', 'Dessert: Apple pie']);
	// Eating out and Bringing a dish say so after what leads them.
	await expect(day(page, wed).locator('.lead')).toHaveText('Thai Garden');
	await expect(day(page, wed).locator('.more')).toHaveText(['Eating out']);
	await expect(day(page, wed).locator('.note')).toHaveText('Table for 4 at 7');
	await expect(day(page, thu).locator('.lead')).toHaveText('Leftovers');
	await expect(day(page, thu).locator('.more')).toHaveCount(0);
	await expect(day(page, thu).locator('.note')).toHaveText('Roast from Sunday');
	await expect(day(page, fri).locator('.lead')).toHaveText('Potato salad');
	await expect(day(page, fri).locator('.more')).toHaveText(['Bringing a dish']);

	// Each dinner's image: the first dish's photo, Main dishes first, the recipes' empty square
	// with none, a fork and knife for Eating out and a container for Leftovers.
	expect(await images(day(page, sun))).toEqual([thumb(roastPhoto)]);
	expect(await images(day(page, mon))).toEqual([thumb(breadPhoto)]);
	expect(await images(day(page, tue))).toEqual(['empty']);
	expect(await images(day(page, wed))).toEqual(['fork and knife']);
	expect(await images(day(page, thu))).toEqual(['container']);
	expect(await images(day(page, fri))).toEqual(['empty']);
	expect(await images(day(page, sat))).toEqual([thumb(macPhoto), 'fork and knife', 'empty']);
	// Squares of one size, a photo's before it loads too, which loads as it nears the screen.
	const photo = day(page, sun).locator('img.image');
	await expect(photo).toHaveAttribute('loading', 'lazy');
	await expect(photo).toHaveAttribute('alt', '');
	await expect(photo).toHaveAttribute('width', '56');
	await expect(photo).toHaveAttribute('height', '56');
	await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(400);
	for (const image of await page.locator('a.day .image').all()) {
		expect(await size(image)).toEqual({ width: 56, height: 56 });
	}

	// A day's dinners in the order they were added, each under its label.
	const dinners = day(page, sat).locator('.dinner');
	await expect(dinners.locator('.dinner-label')).toHaveText(['Kids', 'Adults', 'Guests']);
	await expect(dinners.locator('.lead')).toHaveText(['Macaroni and cheese', 'Eating out']);
	await expect(dinners.nth(2)).toContainText('No dishes yet');
	await expect(dinners.nth(2).locator('.note')).toHaveText('Bring a dish?');
	for (const index of [0, 1, 2]) {
		const label = await edges(dinners.nth(index).locator('.dinner-label'));
		expect((await edges(dinners.nth(index).locator('.head'))).top).toBeGreaterThanOrEqual(
			label.bottom - 1
		);
	}
	expect(await sideways(page)).toBe(0);
});

// Today stands out by more than its color, planned or not (design 7, Menu; MEA-284).
test("makes today's card stand out with a thicker border, its date in a circle, a larger image and Tonight, planned or not", async ({
	page,
	db,
	person
}) => {
	const now = today();
	const pizza = addRecipe(db, person.householdId, {
		name: 'Pizza',
		photoKey: await addDishPhoto(page, 40)
	});
	const salad = addRecipe(db, person.householdId, { name: 'Green salad' });
	const tonight = addDinner(db, person.householdId, now, {
		dishes: [
			[pizza, 'main'],
			[salad, 'side']
		]
	});
	// Next week's Monday, a card like any other.
	const later = addDays(sundayOf(now), 8);
	addDinner(db, person.householdId, later, { dishes: [[pizza, 'main']] });

	await open(page, '/menu');
	const card = day(page, now);
	await expect(card).toHaveAttribute('aria-current', 'date');
	await expect(card).toHaveCSS('border-top-width', '2px');
	await expect(card).toHaveCSS('border-top-style', 'solid');
	await expect(card).toHaveCSS('border-top-color', ACCENT);
	await expect(card.locator('.number')).toHaveCSS('border-radius', '50%');
	await expect(card.locator('.number')).toHaveCSS('background-color', ACCENT);
	expect(await size(card.locator('.image'))).toEqual({ width: 72, height: 72 });
	await expect(card.locator('.tonight')).toHaveText('Tonight');
	expect((await edges(card.locator('.head'))).top).toBeGreaterThanOrEqual(
		(await edges(card.locator('.tonight'))).bottom - 1
	);
	await expect(card.locator('.lead')).toHaveText('Pizza');
	await expect(card.locator('.more')).toHaveText(['with Green salad']);
	// Screen readers hear its date, then Tonight and its dinner.
	await expect(card).toHaveAccessibleName(
		new RegExp(`^${dayLabel(now)}\\s+Tonight\\s+Pizza\\s+with Green salad$`)
	);

	// Another day has none of it.
	await page.goto(`/menu?week=${later}`);
	const other = day(page, later);
	await expect(other).not.toHaveAttribute('aria-current');
	await expect(other).toHaveCSS('border-top-width', '1px');
	await expect(other.locator('.number')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	expect(await size(other.locator('.image'))).toEqual({ width: 56, height: 56 });
	await expect(other.locator('.tonight')).toHaveCount(0);

	// With nothing planned, today keeps it all, with a dashed border, Not planned and + Plan.
	db.prepare('delete from dinner_dishes where dinner_id = ?').run(tonight);
	db.prepare('delete from dinners where id = ?').run(tonight);
	await page.goto('/menu');
	await expect(card).toHaveCSS('border-top-width', '2px');
	await expect(card).toHaveCSS('border-top-style', 'dashed');
	await expect(card).toHaveCSS('border-top-color', ACCENT);
	await expect(card.locator('.number')).toHaveCSS('background-color', ACCENT);
	await expect(card.locator('.tonight')).toHaveText('Tonight');
	await expect(card.locator('.not-planned')).toHaveText('Not planned');
	await expect(card.locator('.plan')).toHaveText('+ Plan');
});

// A day not planned yet (design 7, Menu; MEA-284).
test('shows a day from today on with nothing planned as a dashed card saying Not planned and + Plan, which opens the day from anywhere on it', async ({
	page,
	person: _
}) => {
	const sunday = addDays(sundayOf(today()), 7);
	const mon = addDays(sunday, 1);
	await open(page, `/menu?week=${sunday}`);
	const card = day(page, mon);
	await expect(card).toHaveCSS('border-top-style', 'dashed');
	await expect(card).toHaveCSS('border-top-width', '1px');
	await expect(card.locator('.not-planned')).toHaveText('Not planned');
	await expect(card.locator('.plan')).toHaveText('+ Plan');
	await expect(card.locator('.image')).toHaveCount(0);
	// + Plan is no button of its own: the whole day is one link, read as its date and Not planned.
	await expect(card.getByRole('button')).toHaveCount(0);
	await expect(card.getByRole('link')).toHaveCount(0);
	await expect(card).toHaveAccessibleName(
		new RegExp(`^${dayLabel(mon)}\\s+Not planned\\s+Plan$`)
	);

	// It opens the day from + Plan, and from anywhere else on it.
	await card.locator('.plan').click();
	await expect(page).toHaveURL(new RegExp(`/menu/${mon}$`));
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await page.goBack();
	await card.click({ position: { x: 8, y: 8 } });
	await expect(page).toHaveURL(new RegExp(`/menu/${mon}$`));
});

// On a phone, the whole week, tonight's dinner included, fits on the first screen on a Friday,
// with an ordinary dinner each day (design 7, Menu; MEA-284). The server says what today is, so
// the week's data, as the app opens the Menu, says it's this week's Friday.
test("fits the whole week and tonight's dinner on a 412 x 915 phone's first screen on a Friday", async ({
	page,
	db,
	person
}) => {
	const dish = async (name: string, hue: number | null = null) =>
		addRecipe(db, person.householdId, {
			name,
			photoKey: hue === null ? null : await addDishPhoto(page, hue)
		});
	const chicken = await dish('Baked chicken', 30);
	const potatoes = await dish('Mashed potatoes');
	const beans = await dish('Green beans');
	const tacos = await dish('Tacos', 10);
	const rice = await dish('Rice');
	const potatoSalad = await dish('Potato salad');
	const pizza = await dish('Pizza', 40);
	const salad = await dish('Salad', 100);
	const lasagna = await dish('Lasagna', 5);
	const bread = await dish('Garlic bread');
	const brownies = await dish('Brownies');
	const sunday = sundayOf(today());
	const week = Array.from({ length: 7 }, (_, index) => addDays(sunday, index));
	const [sun, mon, tue, wed, thu, fri, sat] = week as [
		string,
		string,
		string,
		string,
		string,
		string,
		string
	];
	addDinner(db, person.householdId, sun, {
		note: 'Grandparents over',
		dishes: [
			[chicken, 'main'],
			[potatoes, 'side'],
			[beans, 'side']
		]
	});
	addDinner(db, person.householdId, mon, { type: 'leftovers', note: 'Baked chicken' });
	addDinner(db, person.householdId, tue, {
		dishes: [
			[tacos, 'main'],
			[rice, 'side']
		]
	});
	addDinner(db, person.householdId, wed, {
		type: 'eat_out',
		restaurantName: 'Thai Garden',
		note: 'Table for 4 at 7'
	});
	addDinner(db, person.householdId, thu, {
		type: 'going',
		note: 'Potluck at the Smiths',
		dishes: [[potatoSalad, 'main']]
	});
	addDinner(db, person.householdId, fri, {
		dishes: [
			[pizza, 'main'],
			[salad, 'side']
		]
	});
	addDinner(db, person.householdId, sat, {
		note: 'Movie night',
		dishes: [
			[lasagna, 'main'],
			[salad, 'side'],
			[bread, 'side'],
			[brownies, 'dessert']
		]
	});
	await page.setViewportSize({ width: 412, height: 915 });
	await asIfToday(page, fri);
	await open(page, '/groceries');
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Menu' }).click();
	await expect(page).toHaveURL(/\/menu$/);

	await expect(day(page, fri).locator('.tonight')).toHaveText('Tonight');
	await expect(day(page, fri)).toHaveAttribute('aria-current', 'date');
	expect(await looks(page.locator('a.day'))).toEqual([
		'line',
		'line',
		'line',
		'line',
		'line',
		'card',
		'card'
	]);
	// Without scrolling, every day is whole on the screen, below the header and above the
	// feedback button and the tab bar.
	expect(await scrolled(page)).toBe(0);
	const header = await edges(page.getByRole('banner'));
	const feedback = await edges(page.getByRole('button', { name: 'Send feedback' }));
	const tabs = await edges(page.getByRole('navigation', { name: 'Main' }));
	for (const date of week) {
		const { top, bottom } = await edges(day(page, date));
		expect(top, date).toBeGreaterThanOrEqual(header.bottom);
		expect(bottom, date).toBeLessThanOrEqual(Math.min(feedback.top, tabs.top));
	}
});

// Dragging works on a day before today's line as on a card (2.2.2; MEA-284).
test.describe('dragging the days before today', () => {
	test.use({ isMobile: false, hasTouch: false });

	test("swaps two days' dinners by their lines, and keeps the week open", async ({
		page,
		db,
		person
	}) => {
		// Last week's days have all passed, so each is a line.
		const sunday = addDays(sundayOf(today()), -7);
		const [mon, wed] = [addDays(sunday, 1), addDays(sunday, 3)];
		const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
		const tacosId = addDinner(db, person.householdId, mon, { dishes: [[tacos, 'main']] });
		const noodlesId = addDinner(db, person.householdId, wed, {
			type: 'eat_out',
			restaurantName: 'Noodle Bar'
		});
		await open(page, `/menu?week=${sunday}`);
		expect(await looks(page.locator('a.day'))).toEqual(Array(7).fill('line'));

		const center = async (date: string) => {
			const box = await day(page, date).boundingBox();
			if (!box) throw new Error(`No line for ${date}`);
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		const from = await center(mon);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		const to = await center(wed);
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await expect(day(page, wed)).toHaveClass(/\btarget\b/);
		await page.mouse.up();
		await expect(line(page, mon)).toHaveText('Noodle Bar · Eating out');
		await expect(line(page, wed)).toHaveText('Chicken tacos');
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
		expect(dinnerRow(db, person.householdId, mon)?.id).toBe(noodlesId);
		expect(dinnerRow(db, person.householdId, wed)?.id).toBe(tacosId);
	});
});

/**
 * Where each of a week's days sits (design 7, Menu; MEA-317): its row, counted from the top, and
 * its column, counted from the left, or "across" for one as wide as the week.
 */
function placed(week: Locator) {
	return week.evaluate((list) => {
		const whole = list.getBoundingClientRect();
		const boxes = [...list.querySelectorAll(':scope > li > .day')].map((row) =>
			row.getBoundingClientRect()
		);
		const tops = [...new Set(boxes.map((box) => Math.round(box.top)))].sort((a, b) => a - b);
		const lefts = [...new Set(boxes.map((box) => Math.round(box.left)))].sort((a, b) => a - b);
		return boxes.map((box) => [
			tops.indexOf(Math.round(box.top)) + 1,
			Math.abs(box.width - whole.width) < 1 ? 'across' : lefts.indexOf(Math.round(box.left)) + 1
		]);
	});
}

/** The week the days show, not one beside them while a swipe moves them. */
function shownWeek(page: Page) {
	return page.locator('ol.days:not(.beside)');
}

/** Where a week's days sit on every screen: one under another (MEA-317). */
const ONE_UNDER_ANOTHER = Array.from({ length: 7 }, (_, index) => [index + 1, 'across']);

// On a computer too, the days run one under another, the days before today's lines and the cards
// alike (design 7, Menu; MEA-317).
test.describe('on a computer', () => {
	// The window MEA-317's feedback came from.
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1920, height: 855 } });

	test('lays the days out one under another, Sunday to Saturday, as on a phone (MEA-317)', async ({
		page,
		person: _signedIn
	}) => {
		// This week, with a line for each day before today, and next week, all cards.
		const sunday = sundayOf(today());
		for (const week of [sunday, addDays(sunday, 7)]) {
			await open(page, `/menu?week=${week}`);
			await expect.poll(() => placed(shownWeek(page))).toEqual(ONE_UNDER_ANOTHER);
		}
	});
});

// The week shows each dinner's whole note (design 7, Menu; MEA-59).
test("shows each dinner's whole note on the week, with its line breaks, on a phone and a computer", async ({
	page,
	db,
	person
}) => {
	// Each is longer than two lines, and one has a link longer than a line on a phone, with
	// nowhere to break.
	const long = [
		'Grandma and Grandpa visit at 6, so set the big table with the good plates.',
		`Recipe: https://example.com/${'lasagna'.repeat(12)}`,
		'Pick up flowers on the way home.',
		'Dessert after the walk.'
	].join('\n');
	const kids = 'Early, before bath time.\nNo peas.\nApple slices after.';
	const adults = 'After bedtime.\nOpen the red wine.\nCandles on the table.';
	// Next week, whose days are all cards, which show notes whole (MEA-284).
	const sunday = addDays(sundayOf(today()), 7);
	const [mon, tue] = [addDays(sunday, 1), addDays(sunday, 2)];
	addDinner(db, person.householdId, mon, { type: 'leftovers', note: long });
	labelDinner(db, addDinner(db, person.householdId, tue, { note: kids }), 'Kids');
	labelDinner(db, addDinner(db, person.householdId, tue, { note: adults }), 'Adults');
	const whole = [long, kids, adults].map((text) => ({ text, cutOff: false }));

	await page.goto(`/menu?week=${sunday}`);
	await expect(day(page, tue).locator('.dinner')).toHaveCount(2);
	expect(await weekNotes(page)).toEqual(whole);
	expect(await sideways(page)).toBe(0);

	await page.setViewportSize({ width: 1280, height: 800 });
	expect(await weekNotes(page)).toEqual(whole);
	expect(await sideways(page)).toBe(0);
});

test('asks before switching a dinner with dishes to Eating out or Leftovers', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const rice = addRecipe(db, person.householdId, { name: 'Rice' });
	const date = addDays(today(), 2);
	const dinnerId = addDinner(db, person.householdId, date, {
		note: 'Taco night',
		servings: 5,
		dishes: [
			[tacos, 'main'],
			[rice, 'side']
		]
	});
	await open(page, `/menu/${date}`);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);

	// Bringing a dish has dishes too, so nothing to ask.
	await typeButton(page, 'Bringing a dish').click();
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);

	// Leftovers would take the dishes off, so it asks, and Cancel keeps them.
	await typeButton(page, 'Leftovers').click();
	const dialog = page.getByRole('dialog', { name: 'Switch to Leftovers?' });
	await expect(dialog).toContainText(
		'Leftovers has no dishes, so this takes Chicken tacos and Rice off this dinner. They stay in your recipes.'
	);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);
	expect(dinnerDishes(db, dinnerId)).toHaveLength(2);

	await typeButton(page, 'Eating out').click();
	const eatingOut = page.getByRole('dialog', { name: 'Switch to Eating out?' });
	await expect(eatingOut).toContainText('Eating out has no dishes, so this takes Chicken tacos');
	await eatingOut.getByRole('button', { name: 'Switch to Eating out' }).click();
	await expect(eatingOut).toHaveCount(0);
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Taco night');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		type: 'eat_out',
		note: 'Taco night',
		servings: 5
	});
	expect(dinnerDishes(db, dinnerId)).toEqual([]);
	expect(
		db.prepare('select count(*) from dishes where household_id = ?').pluck().get(person.householdId)
	).toBe(2);

	// Back to Cooking at home asks nothing, with no dishes, and the servings come back.
	await typeButton(page, 'Cooking at home').click();
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(dishSection(page).getByText('No dishes yet.')).toBeVisible();
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('5');
});

// On a slow connection, a type tapped while another was on its way was dropped without a word,
// and the dinner kept the first (MEA-145).
test('fills in a type as soon as it is tapped, and the other types wait until it is saved (MEA-145)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 2);
	const dinnerId = addDinner(db, person.householdId, date);
	const otherId = addDinner(db, person.householdId, addDays(today(), 3), { type: 'leftovers' });
	let sent = 0;
	page.on('request', (request) => {
		if (new URL(request.url()).search === '?/type') sent += 1;
	});
	await open(page, `/menu/${date}`);
	const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');

	const eatingOut = typeButton(page, 'Eating out');
	const others = ['Cooking at home', 'Bringing a dish', 'Leftovers'].map((label) =>
		typeButton(page, label)
	);
	await eatingOut.click();
	await expect(eatingOut).toHaveAttribute('aria-pressed', 'true');
	await expect(eatingOut).toHaveAttribute('aria-busy', 'true');
	await expect(eatingOut).toBeFocused();
	for (const other of others) {
		await expect(other).toHaveAttribute('aria-pressed', 'false');
		await expect(other).toBeDisabled();
	}
	// Tapped again meanwhile, it sends nothing more.
	await eatingOut.click();

	typeAnswered();
	await expect(eatingOut).toHaveAttribute('aria-busy', 'false');
	await expect(eatingOut).toHaveAttribute('aria-pressed', 'true');
	await expect(eatingOut).toBeFocused();
	for (const other of others) await expect(other).toBeEnabled();
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(sent).toBe(1);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ id: dinnerId, type: 'eat_out' });

	// Refused, as when someone moved another dinner onto the date meanwhile: the page says why
	// and shows that dinner, with each type ready to tap.
	swap(db, otherId, dinnerId);
	await typeButton(page, 'Bringing a dish').click();
	await expect(page.getByRole('alert')).toHaveText(CHANGED);
	await expect(typeButton(page, 'Leftovers')).toHaveAttribute('aria-pressed', 'true');
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'false');
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-busy', 'false');
	for (const type of [eatingOut, ...others]) await expect(type).toBeEnabled();
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ id: otherId, type: 'leftovers' });
});

test("opens each dish's recipe at the servings shown, and asks before leaving with changes", async ({
	page,
	db,
	person
}) => {
	const cakeId = addRecipe(db, person.householdId, {
		name: 'Pound cake',
		servings: 8,
		ingredients: [{ item: 'Flour', amount: 2, unit: 'cup' }]
	});
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { servings: 4, dishes: [[cakeId, 'dessert']] });

	await open(page, `/menu/${date}`);
	const cake = dishSection(page).getByRole('link', { name: 'Pound cake' });
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=4`);
	await cake.click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${cakeId}\\?servings=4$`));
	await expect(page.getByRole('status')).toHaveText('4 servings');
	await expect(page.getByText('Scaled from 8 servings.')).toBeVisible();
	await expect(
		page.locator('section', { hasText: 'Ingredients' }).getByRole('listitem')
	).toHaveText(['1 cup Flour']);
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));

	// Servings changed but not saved: the recipe opens at what the page shows, unless it can't be
	// saved.
	const servings = page.getByLabel('Servings', { exact: true });
	await page.getByRole('button', { name: 'More servings' }).click();
	await page.getByRole('button', { name: 'More servings' }).click();
	await expect(servings).toHaveValue('6');
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=6`);
	await servings.fill('');
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=4`);
	await servings.fill('0');
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=4`);
	await servings.fill('12');
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=12`);

	// Opening the recipe can drop the unsaved servings, so it asks first. Back brings them back,
	// still not saved (MEA-240).
	const questions: string[] = [];
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await cake.click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${cakeId}\\?servings=12$`));
	await expect(page.getByRole('status')).toHaveText('12 servings');
	expect(questions).toEqual([LEAVE]);
	await page.goBack();
	await expect(servings).toHaveValue('12');
	await expect(cake).toHaveAttribute('href', `/recipes/${cakeId}?servings=12`);
	expect(dinnerRow(db, person.householdId, date)?.servings).toBe(4);
	// Back to what's saved, so leaving has nothing to ask about.
	await servings.fill('4');

	// An unsaved note keeps the person on the page when they say so, however they leave.
	await open(page, `/menu?week=${date}`);
	await day(page, date).click();
	const note = page.getByLabel('Note', { exact: true });
	await note.fill('Use the good butter');
	const stay = (dialog: Dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	};
	page.on('dialog', stay);
	await page.goBack();
	await expect.poll(() => questions).toEqual([LEAVE, LEAVE]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect.poll(() => questions).toEqual([LEAVE, LEAVE, LEAVE]);
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Recipes' })
		.click();
	await expect.poll(() => questions).toEqual([LEAVE, LEAVE, LEAVE, LEAVE]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(note).toHaveValue('Use the good butter');
	page.off('dialog', stay);

	// Saving goes to the week without asking.
	await saveToWeek(page, date);
	await expect(day(page, date).locator('.note')).toHaveText('Use the good butter');
	expect(questions).toHaveLength(4);
});

// A dish's recipe photo beside it on its dinner (MEA-269; design 7, Dinner).

/**
 * A recipe photo and its thumbnail, stored as the recipe editor stores them, and their key. A tall
 * photo's thumbnail is 300 x 400 px, and a wide one's 400 x 300 px.
 */
async function addDishPhoto(page: Page, hue: number, shape: 'wide' | 'tall' = 'wide') {
	const [width, height] = shape === 'wide' ? [400, 300] : [300, 400];
	return addPhotoFiles(
		await makeJpeg(page, { width: width * 3, height: height * 3, hue }),
		await makeJpeg(page, { width, height, hue })
	);
}

/** A thumbnail's address. */
function thumb(key: string): string {
	return `/photos/${key}-thumb.jpg`;
}

/** The photo beside a dish, which is part of its recipe link. */
function dishPhoto(dishes: Locator, name: string) {
	return dishes.getByRole('link', { name, exact: true }).locator('img');
}

/** The addresses of the photos the dishes show, in the order they're listed. */
function dishPhotos(dishes: Locator) {
	return dishes
		.getByRole('list')
		.locator('img')
		.evaluateAll((images) => images.map((image) => image.getAttribute('src')));
}

/** Checks the image has loaded, and returns its width. */
async function loadedWidth(image: Locator): Promise<number> {
	await image.scrollIntoViewIfNeeded();
	await expect
		.poll(() =>
			image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
		)
		.toBeGreaterThan(0);
	return image.evaluate((element: HTMLImageElement) => element.naturalWidth);
}

type Box = { x: number; y: number; width: number; height: number };

/** Where the element is on the screen. */
async function box(locator: Locator): Promise<Box> {
	const found = await locator.boundingBox();
	if (!found) throw new Error('Not shown');
	return found;
}

/** Where a dish's name is on the screen: its link's text, after the photo. */
function nameBox(link: Locator): Promise<Box> {
	return link.evaluate((element) => {
		const text = document.createRange();
		text.selectNodeContents(element);
		const photo = element.querySelector('img');
		if (photo) text.setStartAfter(photo);
		const { x, y, width, height } = text.getBoundingClientRect();
		return { x, y, width, height };
	});
}

function overlap(a: Box, b: Box): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test("shows each dish's recipe photo beside its name on each dinner, and none for a dish without one (MEA-269)", async ({
	page,
	db,
	person
}) => {
	const lasagnaPhoto = await addDishPhoto(page, 10);
	const macPhoto = await addDishPhoto(page, 45);
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna', photoKey: lasagnaPhoto });
	const salad = addRecipe(db, person.householdId, { name: 'Caesar salad' });
	const mac = addRecipe(db, person.householdId, { name: 'Mac and cheese', photoKey: macPhoto });
	const date = addDays(today(), 1);
	const label = db.prepare('update dinners set label = ? where id = ?');
	label.run(
		'Adults',
		addDinner(db, person.householdId, date, {
			dishes: [
				[lasagna, 'main'],
				[salad, 'side']
			]
		})
	);
	label.run(
		'Kids',
		addDinner(db, person.householdId, date, {
			dishes: [
				[mac, 'main'],
				[lasagna, 'side']
			]
		})
	);
	// Another household's dinner that day, with a photo of its own.
	const other = addPerson(db);
	const theirPhoto = await addDishPhoto(page, 200);
	const stew = addRecipe(db, other.householdId, { name: 'Stew', photoKey: theirPhoto });
	addDinner(db, other.householdId, date, { dishes: [[stew, 'main']] });

	await open(page, `/menu/${date}`);
	const dishes = (dinner: string) =>
		page.getByRole('region', { name: dinner }).getByRole('region', { name: 'Dishes' });
	// The photos add nothing to the links' names, since each dish's name is beside its photo.
	await expect(dishes('Adults').getByRole('link')).toHaveText(['Lasagna', 'Caesar salad']);
	await expect(dishes('Kids').getByRole('link')).toHaveText(['Mac and cheese', 'Lasagna']);
	// Caesar salad has no photo, so its row has no image.
	expect(await dishPhotos(dishes('Adults'))).toEqual([thumb(lasagnaPhoto)]);
	expect(await dishPhotos(dishes('Kids'))).toEqual([thumb(macPhoto), thumb(lasagnaPhoto)]);
	await expect(page.locator(`img[src="${thumb(theirPhoto)}"]`)).toHaveCount(0);

	// Each has loaded, as a 40 px square left of its dish's name and level with it.
	for (const [dinner, name] of [
		['Adults', 'Lasagna'],
		['Kids', 'Mac and cheese'],
		['Kids', 'Lasagna']
	] as const) {
		const photo = dishPhoto(dishes(dinner), name);
		await expect(photo).toHaveAttribute('alt', '');
		expect(await loadedWidth(photo)).toBe(400);
		const picture = await box(photo);
		const text = await nameBox(dishes(dinner).getByRole('link', { name, exact: true }));
		expect(picture).toMatchObject({ width: 40, height: 40 });
		expect(picture.x + picture.width).toBeLessThan(text.x);
		expect(text.y + text.height / 2).toBeGreaterThan(picture.y);
		expect(text.y + text.height / 2).toBeLessThan(picture.y + picture.height);
	}
	// A dish without a photo keeps no space for one, and has no empty square, as an item without
	// an image does (MEA-313): its name starts where the photos do.
	const saladLink = dishes('Adults').getByRole('link', { name: 'Caesar salad' });
	await expect(saladLink.locator('.empty')).toHaveCount(0);
	const saladName = await nameBox(saladLink);
	expect(saladName.x).toBeCloseTo((await box(dishPhoto(dishes('Adults'), 'Lasagna'))).x, 0);
});

test('fits dish photos beside the names, roles and Remove on a phone and a computer (MEA-269)', async ({
	page,
	db,
	person
}) => {
	const stewName = 'Beef stew with root vegetables';
	// 80 characters without a space, the longest a dish name can be.
	const long = 'Grandmas'.repeat(10);
	const names = [stewName, long, 'Pie'];
	const stew = addRecipe(db, person.householdId, {
		name: stewName,
		photoKey: await addDishPhoto(page, 25)
	});
	const grandmas = addRecipe(db, person.householdId, {
		name: long,
		photoKey: await addDishPhoto(page, 100)
	});
	// A tall photo gets the same square as the wide ones.
	const pie = addRecipe(db, person.householdId, {
		name: 'Pie',
		photoKey: await addDishPhoto(page, 50, 'tall')
	});
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, {
		dishes: [
			[stew, 'main'],
			[grandmas, 'side'],
			[pie, 'dessert']
		]
	});

	await open(page, `/menu/${date}`);
	await expect(dishLinks(page)).toHaveText(names);
	for (const size of [null, { width: 360, height: 740 }, { width: 1280, height: 800 }]) {
		if (size) await page.setViewportSize(size);
		for (const name of names) {
			const link = dishSection(page).getByRole('link', { name, exact: true });
			const photo = link.locator('img');
			expect(await loadedWidth(photo)).toBe(name === 'Pie' ? 300 : 400);
			const picture = await box(photo);
			const text = await nameBox(link);
			expect(picture).toMatchObject({ width: 40, height: 40 });
			expect(overlap(picture, text)).toBe(false);
			// Nothing covers or crowds the dish's role and Remove.
			for (const control of [
				dishSection(page).getByLabel(`Role for ${name}`),
				dishSection(page).getByRole('button', { name: `Remove ${name}` })
			]) {
				const shown = await box(control);
				expect(shown.height).toBeGreaterThanOrEqual(44);
				expect(overlap(shown, picture)).toBe(false);
				expect(overlap(shown, text)).toBe(false);
			}
		}
		expect(await sideways(page)).toBe(0);
	}
});

/** The type buttons' labels, row by row as they show. */
function typeRows(page: Page): Promise<string[][]> {
	return types(page)
		.getByRole('button')
		.evaluateAll((buttons) => {
			const rows = new Map<number, string[]>();
			for (const button of buttons) {
				const top = Math.round(button.getBoundingClientRect().top);
				rows.set(top, [...(rows.get(top) ?? []), button.textContent?.trim() ?? '']);
			}
			return [...rows.values()];
		});
}

/**
 * For each dish, whether its role and Remove are beside its name or under it, whether they're side
 * by side at the end of the row, and the words of its name split across lines.
 */
function dishRows(page: Page) {
	return dishSection(page)
		.getByRole('list')
		.getByRole('listitem')
		.evaluateAll((rows) =>
			rows.map((row) => {
				const link = row.querySelector('a');
				const role = row.querySelector('select');
				const remove = row.querySelector('button');
				if (!link || !role || !remove) throw new Error('Not a dish');
				const name = link.getBoundingClientRect();
				const roleBox = role.getBoundingClientRect();
				const removeBox = remove.getBoundingClientRect();
				const split: string[] = [];
				const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
				while (walker.nextNode()) {
					const text = walker.currentNode as Text;
					for (const word of text.data.matchAll(/\S+/g)) {
						const range = document.createRange();
						range.setStart(text, word.index);
						range.setEnd(text, word.index + word[0].length);
						const tops = [...range.getClientRects()].map((line) => Math.round(line.top));
						if (new Set(tops).size > 1) split.push(word[0]);
					}
				}
				return {
					name: link.textContent?.trim(),
					controls: roleBox.top >= name.bottom - 1 ? 'under' : 'beside',
					together:
						Math.abs(roleBox.top - removeBox.top) < 1 &&
						roleBox.right <= removeBox.left &&
						Math.abs(removeBox.right - row.getBoundingClientRect().right) < 1,
					split
				};
			})
		);
}

test("keeps each dish's role and Remove together at its row's end, beside its name or under it with its words whole, and the types two by two (MEA-152)", async ({
	page,
	db,
	person
}) => {
	const potatoes = addRecipe(db, person.householdId, {
		name: 'Mashed potatoes',
		photoKey: await addDishPhoto(page, 200)
	});
	const salad = addRecipe(db, person.householdId, { name: 'Caesar salad' });
	const pie = addRecipe(db, person.householdId, {
		name: 'Pie',
		photoKey: await addDishPhoto(page, 50)
	});
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, {
		dishes: [
			[potatoes, 'main'],
			[salad, 'side'],
			[pie, 'dessert']
		]
	});
	const twoByTwo = [
		['Cooking at home', 'Eating out'],
		['Bringing a dish', 'Leftovers']
	];
	const placed = (potatoesControls: 'beside' | 'under') => [
		{ name: 'Mashed potatoes', controls: potatoesControls, together: true, split: [] },
		{ name: 'Caesar salad', controls: 'beside', together: true, split: [] },
		{ name: 'Pie', controls: 'beside', together: true, split: [] }
	];

	// On the Pixel 7 the tests run as, each dish's role and Remove are beside its name.
	await open(page, `/menu/${date}`);
	expect(await typeRows(page)).toEqual(twoByTwo);
	expect(await dishRows(page)).toEqual(placed('beside'));

	// On a 320 px phone, Mashed potatoes' photo and "potatoes" don't fit beside them, so they go
	// under it together, at the end of its row, rather than breaking its words. The others still
	// fit beside them. The types are two by two rather than one under another (MEA-152).
	await page.setViewportSize({ width: 320, height: 640 });
	expect(await typeRows(page)).toEqual(twoByTwo);
	expect(await dishRows(page)).toEqual(placed('under'));
	expect(await sideways(page)).toBe(0);

	// The widest phones keep the types two by two too, rather than three in a row and one under
	// them, and a computer shows them in one row.
	await page.setViewportSize({ width: 440, height: 956 });
	expect(await typeRows(page)).toEqual(twoByTwo);
	expect(await dishRows(page)).toEqual(placed('beside'));
	await page.setViewportSize({ width: 1280, height: 800 });
	expect(await typeRows(page)).toEqual([
		['Cooking at home', 'Eating out', 'Bringing a dish', 'Leftovers']
	]);
	expect(await dishRows(page)).toEqual(placed('beside'));
});

test("keeps each dish's photo with it as dishes are added, moved and removed, and shows a changed photo once the day reloads (MEA-269)", async ({
	page,
	db,
	person
}) => {
	const tacosPhoto = await addDishPhoto(page, 15);
	const ricePhoto = await addDishPhoto(page, 60);
	const tacos = addRecipe(db, person.householdId, { name: 'Tacos', photoKey: tacosPhoto });
	addRecipe(db, person.householdId, { name: 'Rice', photoKey: ricePhoto });
	addRecipe(db, person.householdId, { name: 'Beans' });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { servings: 6, dishes: [[tacos, 'main']] });

	await open(page, `/menu/${date}`);
	// A dish added with a photo shows it straight away, and one without shows none.
	await addDish(page, 'Ri', { suggestion: 'Rice' });
	await addDish(page, 'Be', { suggestion: 'Beans' });
	await expect(dishLinks(page)).toHaveText(['Tacos', 'Rice', 'Beans']);
	const photos = () => dishPhotos(dishSection(page));
	await expect.poll(photos).toEqual([thumb(tacosPhoto), thumb(ricePhoto)]);

	// A new role moves the dish with its photo.
	await dishSection(page).getByLabel('Role for Tacos').selectOption('dessert');
	await expect(dishLinks(page)).toHaveText(['Rice', 'Beans', 'Tacos']);
	await expect.poll(photos).toEqual([thumb(ricePhoto), thumb(tacosPhoto)]);

	// The photo opens the dish's recipe at the servings shown, as its name does.
	await dishPhoto(dishSection(page), 'Tacos').click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${tacos}\\?servings=6$`));
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));

	// Removing a dish takes its photo with it.
	await dishSection(page).getByRole('button', { name: 'Remove Rice' }).click();
	await expect(dishLinks(page)).toHaveText(['Beans', 'Tacos']);
	await expect.poll(photos).toEqual([thumb(tacosPhoto)]);

	// Someone replaces the recipe's photo, then removes it: the day shows the photo it has now once
	// its data reloads (6.11).
	const newPhoto = await addDishPhoto(page, 300);
	db.prepare('update dishes set photo_key = ? where id = ?').run(newPhoto, tacos);
	await comeBack(page);
	await expect.poll(photos).toEqual([thumb(newPhoto)]);
	expect(await loadedWidth(dishPhoto(dishSection(page), 'Tacos'))).toBe(400);
	db.prepare('update dishes set photo_key = null where id = ?').run(tacos);
	await page.reload();
	await expect(dishLinks(page)).toHaveText(['Beans', 'Tacos']);
	await expect(dishSection(page).locator('img')).toHaveCount(0);
});

test('goes to the week after a save, which says Saved on that day for a moment', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night' });
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	const saved = page.getByRole('status').filter({ hasText: 'Saved' });

	await open(page, `/menu/${date}`);
	await page.getByLabel('Note', { exact: true }).fill('Taco night with the neighbors');
	await saveToWeek(page, date);
	expect(questions).toEqual([]);
	await expect(day(page, date).locator('.note')).toHaveText('Taco night with the neighbors');
	await expect(saved).toHaveCount(1);
	await expect(day(page, date).getByRole('status')).toHaveText('', { timeout: 6000 });

	// Coming back to the week, reloading it or opening it from the tab says nothing.
	await day(page, date).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	await expect(day(page, date).locator('.note')).toHaveText('Taco night with the neighbors');
	expect(await saved.count()).toBe(0);
	await page.reload();
	await expect(day(page, date).locator('.note')).toHaveText('Taco night with the neighbors');
	expect(await saved.count()).toBe(0);
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Menu' }).click();
	await expect(page).toHaveURL(/\/menu$/);
	expect(await saved.count()).toBe(0);
	expect(questions).toEqual([]);
});

// After a save, the week opens at the saved dinner's line, so its Saved is on screen, on a phone
// and on a computer (design 7, Dinner; MEA-192, MEA-243). A dinner with a long note on every other
// day puts the saved day below the screen as the week opens.

/** A note eight lines long, which with one on each day puts Thursday below the screen. */
const EIGHT_LINES = [
	'Shop on the way home',
	'Set the table early',
	'Call Grandma after',
	'Walk the dog',
	'Water the plants',
	'Lock the back door',
	'Feed the cat',
	'Take out the bins'
].join('\n');
/** A recipe pasted in as a note, which runs its day on the week past the screen. */
const RECIPE = Array.from({ length: 40 }, (_, step) => `Step ${step + 1}`).join('\n');

/** Whether the element is taller than the screen. */
async function tallerThanScreen(page: Page, locator: Locator) {
	const { top, bottom } = await edges(locator);
	return bottom - top > page.viewportSize()!.height;
}

const SCREENS = [
	{ name: 'a phone', use: {} },
	{
		name: 'a computer',
		use: { isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } }
	}
];

for (const screen of SCREENS) {
	test.describe(`the week after a save on ${screen.name}`, () => {
		test.use(screen.use);

		test('opens at the saved day, so its Saved is on screen', async ({ page, db, person }) => {
			const sunday = addDays(sundayOf(today()), 7);
			for (let days = 0; days < 7; days += 1) {
				addDinner(db, person.householdId, addDays(sunday, days), { note: EIGHT_LINES });
			}
			const thursday = addDays(sunday, 4);
			const row = day(page, thursday);
			await open(page, `/menu?week=${sunday}`);
			await expect(row).not.toBeInViewport();

			await open(page, `/menu/${thursday}`);
			await page.getByLabel('Note', { exact: true }).fill('Pizza night');
			await saveToWeek(page, thursday);
			await expect(row).toBeInViewport({ ratio: 1 });
			// Its Saved line is clear of the header and the tabs.
			expect(await uncovered(row.locator('.head'))).toBe(true);
		});

		test('opens at the top of a saved day taller than the screen, so its Saved is on screen', async ({
			page,
			db,
			person
		}) => {
			const sunday = addDays(sundayOf(today()), 7);
			const thursday = addDays(sunday, 4);
			for (let days = 0; days < 7; days += 1) {
				const date = addDays(sunday, days);
				addDinner(db, person.householdId, date, { note: date === thursday ? RECIPE : EIGHT_LINES });
			}
			const row = day(page, thursday);
			await open(page, `/menu?week=${sunday}`);
			await expect(row).not.toBeInViewport();

			await open(page, `/menu/${thursday}`);
			await page.getByRole('button', { name: 'More servings' }).click();
			await saveToWeek(page, thursday);
			expect(await tallerThanScreen(page, row)).toBe(true);
			// Its top, with its Saved line, shows just under the header (MEA-243).
			const header = await edges(page.getByRole('banner'));
			expect((await edges(row)).top).toBeGreaterThan(header.bottom);
			expect(await uncovered(row.locator('.head'))).toBe(true);
		});

		test("opens at the saved dinner's own line on a day with several, so its Saved is on screen", async ({
			page,
			db,
			person
		}) => {
			// Thursday has three dinners, and the middle one's note runs the day past the screen, so
			// the first and last dinners' lines are far from the day's middle (MEA-243).
			const sunday = addDays(sundayOf(today()), 7);
			const thursday = addDays(sunday, 4);
			for (let days = 0; days < 7; days += 1) {
				const date = addDays(sunday, days);
				if (date !== thursday) addDinner(db, person.householdId, date, { note: EIGHT_LINES });
			}
			const notes = { Kids: 'Early', Adults: RECIPE, Guests: 'Bring dessert' };
			for (const [label, note] of Object.entries(notes)) {
				labelDinner(db, addDinner(db, person.householdId, thursday, { note }), label);
			}
			const region = (label: string) => page.getByRole('region', { name: label });
			const row = day(page, thursday);
			await open(page, `/menu?week=${sunday}`);
			await expect(row).not.toBeInViewport();

			// A save that fails stays on the day with its error, so the week doesn't open.
			await open(page, `/menu/${thursday}`);
			await region('Guests').getByLabel('Label', { exact: true }).fill('kids');
			await region('Guests').getByRole('button', { name: 'Save' }).click();
			const problem = region('Guests').getByRole('alert');
			await expect(problem).toHaveText('Give each dinner on this day a different label');
			await expect(problem).toBeInViewport();
			await expect(page).toHaveURL(new RegExp(`/menu/${thursday}$`));
			await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toHaveCount(0);
			await region('Guests').getByLabel('Label', { exact: true }).fill('Guests');

			/** Saves the dinner's servings, which opens the week with Saved on that dinner's line. */
			async function saveAndSee(label: string, statuses: string[]) {
				await open(page, `/menu/${thursday}`);
				await region(label).getByRole('button', { name: 'More servings' }).click();
				await region(label).getByRole('button', { name: 'Save' }).click();
				await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
				await expect(row.getByRole('status')).toHaveText(statuses);
				expect(await tallerThanScreen(page, row)).toBe(true);
				// That line is on screen, clear of the header and the tabs.
				const saved = row
					.locator('.dinner')
					.filter({ has: page.locator('.dinner-label', { hasText: label }) })
					.getByRole('status');
				await expect(saved).toBeInViewport({ ratio: 1 });
				expect(await uncovered(saved)).toBe(true);
			}

			// The last dinner, then the first.
			await saveAndSee('Guests', ['', '', 'Saved']);
			await saveAndSee('Kids', ['Saved', '', '']);
		});
	});
}

test('lets someone leave while a save is on its way, and stays where they went', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night' });
	await slow(page, (url) => url.pathname === `/menu/${date}` && url.search === '?/details', 800);
	// The page they go to is still loading when the save finishes.
	await slow(page, (url) => url.pathname === '/recipes/__data.json', 2000);

	await open(page, `/menu/${date}`);
	await page.getByLabel('Note', { exact: true }).fill('Taco night with the neighbors');
	page.on('dialog', (dialog) => void dialog.accept());
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Recipes' }).click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(page.getByRole('heading', { name: 'Recipes', level: 1 })).toBeVisible();
	expect(dinnerRow(db, person.householdId, date)?.note).toBe('Taco night with the neighbors');
});

test('says Saved and stays when more was typed during a save and the person keeps it', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night' });
	await slow(page, (url) => url.pathname === `/menu/${date}` && url.search === '?/details', 800);
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	const note = page.getByLabel('Note', { exact: true });

	await open(page, `/menu/${date}`);
	await note.fill('Taco night at 6');
	await page.getByRole('button', { name: 'Save' }).click();
	await note.fill('Taco night at 6, bring salsa');
	await expect.poll(() => questions).toEqual([LEAVE]);
	await expect(page.getByRole('status')).toHaveText('Saved');
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(note).toHaveValue('Taco night at 6, bring salsa');
	expect(dinnerRow(db, person.householdId, date)?.note).toBe('Taco night at 6');
});

test('asks before leaving to sign in when the session ended, and saves nothing', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night' });
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	const note = page.getByLabel('Note', { exact: true });

	await open(page, `/menu/${date}`);
	await note.fill('Taco night with the neighbors');
	// Signed out on another device, so the save is sent to sign in instead.
	db.prepare('delete from sessions where user_id = ?').run(person.userId);
	await page.getByRole('button', { name: 'Save' }).click();
	await expect.poll(() => questions).toEqual([LEAVE]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(note).toHaveValue('Taco night with the neighbors');
	expect(dinnerRow(db, person.householdId, date)?.note).toBe('Taco night');
});

test('stays on the day with the error when a save fails, keeping what was typed', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { servings: 4 });
	const servings = page.getByLabel('Servings', { exact: true });
	const note = page.getByLabel('Note', { exact: true });

	await open(page, `/menu/${date}`);
	// The field's own minimum stops the browser sending 0, so it's taken off to reach the server.
	await servings.evaluate((input) => input.removeAttribute('min'));
	await servings.fill('0');
	await note.fill('Bring candles');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter at least 1 serving');
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(servings).toHaveValue('0');
	await expect(note).toHaveValue('Bring candles');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ servings: 4, note: null });
});

test('offers to restore an archived dish typed by name, and keeps archived dishes on dinners', async ({
	page,
	db,
	person
}) => {
	const breadId = addRecipe(db, person.householdId, { name: 'Banana bread', archived: true });
	addRecipe(db, person.householdId, { name: 'Banana pudding' });
	const salsaId = addRecipe(db, person.householdId, { name: 'Old salsa', archived: true });
	const date = addDays(today(), 3);
	const other = addDays(today(), 4);
	addDinner(db, person.householdId, other, { dishes: [[salsaId, 'side']] });

	await open(page, `/menu/${date}`);
	// Archived dishes aren't suggested.
	await dishField(page).fill('banana');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
		'Banana pudding',
		'Add “banana” as a new dish'
	]);

	// Its name is still taken, so adding it offers to restore it, and Cancel changes nothing.
	await newRole(page).selectOption('dessert');
	await dishField(page).fill('banana bread');
	await page.getByRole('option', { name: 'Add “banana bread” as a new dish' }).click();

	const dialog = page.getByRole('dialog', { name: 'Banana bread' });
	await expect(dialog).toContainText(
		'Banana bread is archived. Restore it and add it to this dinner?'
	);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeVisible();
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();
	const breadRows = () =>
		db
			.prepare(
				"select id, archived_at is not null as archived from dishes where household_id = ? and lower(name) = 'banana bread'"
			)
			.all(person.householdId);
	expect(breadRows()).toEqual([{ id: breadId, archived: 1 }]);

	await addButton(page).click();
	await dialog.getByRole('button', { name: 'Restore it and add' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Banana bread']);
	await expect(page.getByLabel('Role for Banana bread')).toHaveValue('dessert');
	await expect(dishSection(page).getByText('Archived', { exact: true })).toHaveCount(0);
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	expect(breadRows()).toEqual([{ id: breadId, archived: 0 }]);

	// A dish archived after it was planned stays on its dinner and on the week.
	await open(page, `/menu/${other}`);
	await expect(dishLinks(page)).toHaveText(['Old salsa']);
	await expect(dishSection(page).getByText('Archived', { exact: true })).toBeVisible();
	await page.goto(`/menu?week=${other}`);
	await expect(day(page, other).locator('.lead')).toHaveText('Old salsa');
});

test("suggests a dish typed before the page's script started", async ({ page, db, person }) => {
	addRecipe(db, person.householdId, { name: 'Banana pudding' });
	// Holds the script back, as a slow phone might, while the dish is typed.
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		await released;
		await route.continue();
	});

	await page.goto(`/menu/${addDays(today(), 3)}`, { waitUntil: 'domcontentloaded' });
	await dishField(page).fill('banana');
	release();
	await expect(page.locator('html[data-started]')).toBeAttached();
	await expect(dishField(page)).toHaveValue('banana');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
		'Banana pudding',
		'Add “banana” as a new dish'
	]);
});

test('adds a suggested dish as soon as it is tapped, clicked or chosen with the keys, with the role shown', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	addRecipe(db, person.householdId, { name: 'Rice pudding' });
	addRecipe(db, person.householdId, { name: 'Corn bread' });
	addRecipe(db, person.householdId, { name: 'Corn salad' });
	const date = addDays(today(), 3);
	const adds = countAdds(page);
	await open(page, `/menu/${date}`);

	// A tap adds it without Add (MEA-56), as a Main, the first dish's role, and plans the day.
	await dishField(page).fill('taco');
	await page.getByRole('option', { name: 'Chicken tacos', exact: true }).tap();
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(page.getByLabel('Role for Chicken tacos')).toHaveValue('main');
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	// The field is ready for the next dish, which starts as a Side.
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	await expect(newRole(page)).toHaveValue('side');

	// A click adds one with the role picked before it.
	await newRole(page).selectOption('dessert');
	await dishField(page).fill('pud');
	await page.getByRole('option', { name: 'Rice pudding', exact: true }).click();
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice pudding']);
	await expect(page.getByLabel('Role for Rice pudding')).toHaveValue('dessert');
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	await expect(newRole(page)).toHaveValue('side');

	// So does Enter on one reached with the arrow keys.
	await dishField(page).fill('corn');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
		'Corn bread',
		'Corn salad',
		'Add “corn” as a new dish'
	]);
	await dishField(page).press('ArrowDown');
	await dishField(page).press('ArrowDown');
	await dishField(page).press('Enter');
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Corn salad', 'Rice pudding']);
	await expect(page.getByLabel('Role for Corn salad')).toHaveValue('side');
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();

	// Each was sent once.
	expect(adds()).toBe(3);
	expect(dinnerDishes(db, dinnerRow(db, person.householdId, date)?.id ?? 0)).toEqual([
		{ name: 'Chicken tacos', role: 'main' },
		{ name: 'Rice pudding', role: 'dessert' },
		{ name: 'Corn salad', role: 'side' }
	]);
});

test('keeps Add under the dish field on a phone, never covered or moved by the suggestions', async ({
	page,
	db,
	person
}) => {
	// The width of the phone in the feedback (MEA-56).
	await page.setViewportSize({ width: 411, height: 839 });
	for (const name of [
		'Rice',
		'Rice and beans',
		'Rice noodles',
		'Rice pudding',
		'Rice salad',
		'Brown rice',
		'Fried rice',
		'Wild rice'
	]) {
		addRecipe(db, person.householdId, { name });
	}
	const date = addDays(today(), 3);
	const adds = countAdds(page);
	await open(page, `/menu/${date}`);
	const before = await addButton(page).boundingBox();

	// The suggestions show under Add, in the page, about four at a time, and the rest scroll.
	await dishField(page).fill('ric');
	const list = page.getByRole('listbox');
	await expect(list.getByRole('option')).toHaveCount(9);
	expect(await addButton(page).boundingBox()).toEqual(before);
	expect(await uncovered(addButton(page))).toBe(true);
	const listBox = await list.boundingBox();
	expect(listBox?.y).toBeGreaterThan((before?.y ?? 0) + (before?.height ?? 0));
	expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	const wildRice = list.getByRole('option', { name: 'Wild rice', exact: true });
	await expect(wildRice).not.toBeInViewport();
	expect(await sideways(page)).toBe(0);

	// One further down the list is scrolled to, and a tap adds it.
	await wildRice.tap();
	await expect(dishLinks(page)).toHaveText(['Wild rice']);
	await expect(dishField(page)).toHaveValue('');

	// A new name is added with Add, tapped while the suggestions still show.
	await dishField(page).fill('Garlic bread');
	await expect(
		page.getByRole('option', { name: 'Add “Garlic bread” as a new dish' })
	).toBeVisible();
	expect(await uncovered(addButton(page))).toBe(true);
	await addButton(page).tap();
	await expect(dishLinks(page)).toHaveText(['Wild rice', 'Garlic bread']);
	await expect(page.getByLabel('Role for Garlic bread')).toHaveValue('side');
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();

	// Tapping the new option adds the dish immediately.
	await dishField(page).fill('Sweet corn');
	await dishField(page).press('Escape');
	await expect(list).toHaveCount(0);
	await dishField(page).press('ArrowDown');
	await expect(page.getByRole('listbox', { name: 'Dish suggestions' })).toBeVisible();
	await dishField(page).press('Enter');
	await expect(dishSection(page).getByText('Added Sweet corn.', { exact: true })).toBeAttached();
	await expect(list).toHaveCount(0);

	await expect(dishLinks(page)).toHaveText(['Wild rice', 'Garlic bread', 'Sweet corn']);
	await expect(dishField(page)).toHaveValue('');
	expect(adds()).toBe(3);
});

test('keeps the dish suggestions under the header, tab bar and feedback button, so tapping those does what it says (MEA-143)', async ({
	page,
	db,
	person
}) => {
	const date = addLowDishField(db, person.householdId);
	const adds = countAdds(page);
	const help = page.getByRole('banner').getByRole('button', { name: 'Help', exact: true });
	const more = page.getByRole('banner').getByText('More', { exact: true });
	const feedback = page.getByRole('button', { name: 'Send feedback' });
	const recipesTab = page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Recipes' });
	await open(page, `/menu/${date}`);
	await dishField(page).fill('Cr');
	const list = page.getByRole('listbox');
	await expect(list.getByRole('option')).toHaveCount(6);
	// They open above the tab bar (MEA-238).
	expect(await suggestionsAt(recipesTab)).toBe(false);

	// Scrolled up, the suggestions pass under Help and More, which stay on top.
	await list.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top));
	for (const control of [help, more]) {
		expect(await suggestionsAt(control)).toBe(true);
		expect(await uncovered(control)).toBe(true);
	}

	// Scrolled back to the top while they show, they pass under the feedback button and the tab
	// bar.
	await page.evaluate(() => window.scrollTo(0, 0));
	for (const control of [feedback, recipesTab]) {
		expect(await suggestionsAt(control)).toBe(true);
		expect(await uncovered(control)).toBe(true);
	}

	// Tapping Recipes goes there, asking first about the name typed (MEA-127), and adds nothing.
	const questions: string[] = [];
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await recipesTab.tap();
	await expect(page).toHaveURL(/\/recipes$/);
	expect(questions).toEqual([leaveDish('Cr')]);
	expect(adds()).toBe(0);
});

test('scrolls the dish suggestions above the tab bar as they open, only when and as far as they need (MEA-238)', async ({
	page,
	db,
	person
}) => {
	const date = addLowDishField(db, person.householdId);
	const adds = countAdds(page);
	const tabs = page.getByRole('navigation', { name: 'Main' });
	const recipesTab = tabs.getByRole('link', { name: 'Recipes' });
	const list = page.getByRole('listbox');
	await open(page, `/menu/${date}`);
	const tabsTop = (await edges(tabs)).top;

	// At the top of the page they'd reach the tab bar, so it scrolls just far enough to show them
	// above it. The field, the role and Add stay in their places over them, clear of the header.
	await dishField(page).fill('Cr');
	await expect(list.getByRole('option')).toHaveCount(6);
	expect(await scrolled(page)).toBeGreaterThan(0);
	const shown = await edges(list);
	expect(tabsTop - shown.bottom).toBeGreaterThan(0);
	expect(tabsTop - shown.bottom).toBeLessThan(16);
	const field = await edges(dishField(page));
	expect(field.top).toBeGreaterThan((await edges(page.getByRole('banner'))).bottom);
	for (const control of [newRole(page), addButton(page)]) {
		const { top, bottom } = await edges(control);
		expect(top).toBeGreaterThan(field.bottom);
		expect(bottom).toBeLessThan(shown.top);
		expect(await uncovered(control)).toBe(true);
	}
	expect(await suggestionsAt(recipesTab)).toBe(false);
	expect(await uncovered(recipesTab)).toBe(true);

	// They scroll on their own, leaving the page where it is, and the one at their end is tapped
	// and added.
	const pageScroll = await scrolled(page);
	expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
	expect(await scrolled(page)).toBe(pageScroll);
	await list.getByRole('option', { name: 'Croissants', exact: true }).tap();
	await expect(dishLinks(page)).toHaveText([
		'Roast chicken',
		'Green salad',
		'Mashed potatoes',
		'Croissants',
		'Apple pie'
	]);
	await expect(dishField(page)).toHaveValue('');
	expect(adds()).toBe(1);

	// With the field further up, they fit above the tab bar as they open, and the page stays put.
	await dishField(page).evaluate((element) =>
		window.scrollBy(0, element.getBoundingClientRect().top - 200)
	);
	const before = await scrolled(page);
	await dishField(page).fill('Cr');
	await expect(list.getByRole('option')).toHaveCount(5);
	expect(await scrolled(page)).toBe(before);
	expect(await suggestionsAt(recipesTab)).toBe(false);
});

// On a phone held sideways the header scrolls away with the page (design 7; MEA-220), so the field
// goes up into its room, leaving more for the suggestions.
test('gives the dish suggestions the room the header leaves on a short screen (MEA-220)', async ({
	page,
	db,
	person
}) => {
	await page.setViewportSize({ width: 863, height: 360 });
	const date = addLowDishField(db, person.householdId);
	await open(page, `/menu/${date}`);
	const headerBottom = (await edges(page.getByRole('banner'))).bottom;
	const tabsTop = (await edges(page.getByRole('navigation', { name: 'Main' }))).top;

	await dishField(page).fill('Cr');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(6);
	await expectDishesShownAbove(page, tabsTop);
	const field = await edges(dishField(page));
	expect(field.top).toBeGreaterThan(0);
	expect(field.top).toBeLessThan(headerBottom);
});

test.describe('the dish suggestions on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 720 } });

	test('scrolls them above the tab bar as they open, and adds one reached with the keys (MEA-238)', async ({
		page,
		db,
		person
	}) => {
		for (const name of ['Rice', 'Rice and beans', 'Rice noodles', 'Rice pudding', 'Rice salad']) {
			addRecipe(db, person.householdId, { name });
		}
		const date = addDays(today(), 3);
		const tabs = page.getByRole('navigation', { name: 'Main' });
		const list = page.getByRole('listbox');
		await open(page, `/menu/${date}`);
		const tabsTop = (await edges(tabs)).top;

		// The window is short enough that they'd reach the tab bar, so the page scrolls just far
		// enough to show them above it.
		await dishField(page).fill('ric');
		await expect(list.getByRole('option')).toHaveCount(6);
		expect(await scrolled(page)).toBeGreaterThan(0);
		const shown = await edges(list);
		expect(tabsTop - shown.bottom).toBeGreaterThan(0);
		expect(tabsTop - shown.bottom).toBeLessThan(16);

		// The arrow keys still move through them, and Enter adds the one reached.
		await dishField(page).press('ArrowDown');
		await dishField(page).press('ArrowDown');
		await dishField(page).press('Enter');
		await expect(dishLinks(page)).toHaveText(['Rice and beans']);
		await expect(dishField(page)).toHaveValue('');
		await expect(dishField(page)).toBeFocused();

		// The tab bar takes a click.
		await tabs.getByRole('link', { name: 'Recipes' }).click();
		await expect(page).toHaveURL(/\/recipes$/);
	});
});

test('keeps the dish field and its suggestions above a phone keyboard as it opens, changes size and closes (MEA-265)', async ({
	page,
	db,
	person
}) => {
	// The size of the phone in the feedback.
	const screenHeight = 843;
	await page.setViewportSize({ width: 448, height: screenHeight });
	const date = addLowDishField(db, person.householdId);
	const adds = countAdds(page);
	const list = page.getByRole('listbox');
	const options = list.getByRole('option');
	await open(page, `/menu/${date}`);
	const tabsTop = (await edges(page.getByRole('navigation', { name: 'Main' }))).top;
	await dishField(page).fill('Cr');
	await expect(options).toHaveCount(6);
	await expectDishesShownAbove(page, tabsTop);
	const usual = await suggestionsHeight(page);

	// The keyboard opens over them, so the page scrolls just far enough to show the field and
	// them above it, about four at a time as usual.
	await keyboard(page, 330);
	await expectDishesShownAbove(page, screenHeight - 330);
	expect(await suggestionsHeight(page)).toBe(usual);

	// A taller keyboard, as on a shorter phone, leaves room for fewer. They take only that room,
	// and the rest scroll into it, without moving the page, so the one at their end is tapped
	// with the keyboard still open and added.
	const keyboardTop = screenHeight - 543;
	await keyboard(page, 543);
	await expectDishesShownAbove(page, keyboardTop);
	expect(await suggestionsHeight(page)).toBeLessThan(usual);
	const pageScroll = await scrolled(page);
	await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
	expect(await scrolled(page)).toBe(pageScroll);
	expect((await edges(options.last())).bottom).toBeLessThan(keyboardTop);
	await list.getByRole('option', { name: 'Croissants', exact: true }).tap();
	await expect(dishLinks(page)).toHaveText([
		'Roast chicken',
		'Green salad',
		'Mashed potatoes',
		'Croissants',
		'Apple pie'
	]);
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	expect(adds()).toBe(1);

	// Typing with the keyboard open shows them above it too.
	await dishField(page).fill('Cr');
	await expect(options).toHaveCount(5);
	await expectDishesShownAbove(page, keyboardTop);

	// Scrolled by hand while they show, the page stays where it's scrolled to.
	await page.evaluate(() => window.scrollBy(0, -200));
	const byHand = await scrolled(page);
	await page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
	);
	expect(await scrolled(page)).toBe(byHand);

	// With even less room, they stay tall enough for one suggestion, under the field, which stays
	// clear of the header.
	await keyboard(page, 643);
	const first = await edges(options.first());
	expect(await suggestionsHeight(page)).toBeGreaterThan(first.bottom - first.top);
	expect((await edges(dishField(page))).top).toBeGreaterThan(
		(await edges(page.getByRole('banner'))).bottom
	);

	// Once the keyboard closes, they have their usual room again, which fits above the tab bar,
	// so the page stays put.
	const shut = await scrolled(page);
	await keyboard(page, 0);
	expect(await suggestionsHeight(page)).toBe(usual);
	expect((await edges(list)).bottom).toBeLessThan(tabsTop);
	expect(await scrolled(page)).toBe(shut);
	expect(adds()).toBe(1);
});

test('sends a picked dish once while it is on its way', async ({ page, db, person }) => {
	addRecipe(db, person.householdId, { name: 'Rice' });
	const date = addDays(today(), 3);
	const adds = countAdds(page);
	await open(page, `/menu/${date}`);
	// Holds the add back, as a slow connection might.
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(
		(url) => url.search === '?/addDish',
		async (route) => {
			await released;
			await route.continue();
		}
	);

	await dishField(page).fill('ric');
	await page.getByRole('option', { name: 'Rice', exact: true }).tap();
	await expect.poll(adds).toBe(1);
	// Picking it again, Enter and Add send nothing more meanwhile.
	await dishField(page).fill('ric');
	await page.getByRole('option', { name: 'Rice', exact: true }).tap();
	await dishField(page).press('Enter');
	await addButton(page).tap();
	release();
	await expect(dishLinks(page)).toHaveText(['Rice']);
	await expect(dishField(page)).toHaveValue('');
	await expect(dishSection(page).getByRole('alert')).toHaveCount(0);
	expect(adds()).toBe(1);
	expect(dinnerDishes(db, dinnerRow(db, person.householdId, date)?.id ?? 0)).toEqual([
		{ name: 'Rice', role: 'main' }
	]);
});

test('offers to restore a suggested dish someone archived after the page opened', async ({
	page,
	db,
	person
}) => {
	const bread = addRecipe(db, person.householdId, { name: 'Banana bread' });
	const date = addDays(today(), 3);
	await open(page, `/menu/${date}`);
	db.prepare('update dishes set archived_at = ? where id = ?').run(Date.now(), bread);

	await newRole(page).selectOption('dessert');
	await dishField(page).fill('banana');
	await page.getByRole('option', { name: 'Banana bread', exact: true }).tap();
	const dialog = page.getByRole('dialog', { name: 'Banana bread' });
	await expect(dialog).toContainText(
		'Banana bread is archived. Restore it and add it to this dinner?'
	);
	await dialog.getByRole('button', { name: 'Restore it and add' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Banana bread']);
	await expect(page.getByLabel('Role for Banana bread')).toHaveValue('dessert');
	await expect(dishField(page)).toHaveValue('');
	await expect(dishField(page)).toBeFocused();
	expect(db.prepare('select archived_at from dishes where id = ?').pluck().get(bread)).toBeNull();
});

test('asks before Save leaves a dish name typed and not added, naming it (MEA-127)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night' });
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});

	// A name typed without adding it stays unsaved, so going to the
	// week asks, naming the dish. Staying keeps it, with the note saved.
	await open(page, `/menu/${date}`);
	await page.getByLabel('Note', { exact: true }).fill('Taco night at 6');
	await dishField(page).fill('Garlic bread');
	await dishField(page).press('Escape');
	await expect(dishField(page)).toHaveValue('Garlic bread');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect.poll(() => questions).toEqual([leaveDish('Garlic bread')]);
	await expect(page.getByRole('status')).toHaveText('Saved');
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(dishField(page)).toHaveValue('Garlic bread');
	expect(dinnerRow(db, person.householdId, date)?.note).toBe('Taco night at 6');
	expect(dinnerDishes(db, dinnerId)).toEqual([]);

	// Once it's added, leaving asks nothing.
	await addButton(page).click();
	await expect(dishLinks(page)).toHaveText(['Garlic bread']);
	await expect(dishField(page)).toHaveValue('');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(day(page, date).locator('.lead')).toHaveText('Garlic bread');
	expect(questions).toHaveLength(1);
});

test('asks before leaving or moving with a dish name typed, and drops it when told to (MEA-127)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date);
	const questions: string[] = [];
	const stay = (dialog: Dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	};
	page.on('dialog', stay);
	const weekLink = page.getByRole('link', { name: /^‹ Week of/ });

	// The week link, a tab and Move each ask, naming the dish as it would be added.
	await open(page, `/menu/${date}`);
	await dishField(page).fill('  Garlic   bread ');
	await weekLink.click();
	await expect.poll(() => questions).toEqual([leaveDish('Garlic bread')]);
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Recipes' }).click();
	await expect.poll(() => questions).toHaveLength(2);
	await moveButton(page).click();
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	await sheet.getByRole('button', { name: /^Move to / }).click();
	await expect.poll(() => questions).toHaveLength(3);
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(dishField(page)).toHaveValue('  Garlic   bread ');
	expect(questions).toEqual(Array(3).fill(leaveDish('Garlic bread')));

	// Told to go, it goes without the dish.
	page.off('dialog', stay);
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await weekLink.click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	expect(questions).toHaveLength(4);
	expect(dinnerDishes(db, dinnerId)).toEqual([]);

	// Spaces alone aren't a name, so leaving asks nothing.
	page.on('dialog', stay);
	await day(page, date).click();
	await dishField(page).fill('   ');
	await weekLink.click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	expect(questions).toHaveLength(4);
});

test('has the browser ask before closing the tab with a dish name typed (MEA-127)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date);
	const dialogs: string[] = [];
	page.on('dialog', (dialog) => {
		dialogs.push(dialog.type());
		void dialog.dismiss();
	});

	await open(page, `/menu/${date}`);
	// A tap first, since the browser only asks on a page someone used.
	await dishField(page).click();
	await dishField(page).fill('Garlic bread');
	await page.close({ runBeforeUnload: true });
	await expect.poll(() => dialogs).toEqual(['beforeunload']);
	expect(page.isClosed()).toBe(false);
});

test('goes to the week without asking about a picked dish still on its way at Save (MEA-127)', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Rice' });
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night' });
	const adds = countAdds(page);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	// Holds the add back, as a slow connection might.
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(
		(url) => url.search === '?/addDish',
		async (route) => {
			await released;
			await route.continue();
		}
	);

	await open(page, `/menu/${date}`);
	await page.getByLabel('Note', { exact: true }).fill('Taco night at 6');
	await dishField(page).fill('ric');
	await page.getByRole('option', { name: 'Rice', exact: true }).tap();
	await expect.poll(adds).toBe(1);
	await saveToWeek(page, date);
	release();
	await expect.poll(() => dinnerDishes(db, dinnerId)).toEqual([{ name: 'Rice', role: 'main' }]);
	expect(dinnerRow(db, person.householdId, date)?.note).toBe('Taco night at 6');
	expect(questions).toEqual([]);
	// Once the add has finished, the page stays on the week, which shows the dish, and throws
	// nothing (MEA-231).
	await expect(day(page, date)).toContainText('Rice');
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	expect(errors).toEqual([]);
});

test('stays on the week when Back leaves a restored dish still on its way (MEA-231)', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Banana bread', archived: true });
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date);
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	// Holds the restore back, as a slow connection might.
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(
		(url) => url.search === '?/restoreDish',
		async (route) => {
			await released;
			await route.continue();
		}
	);

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	await dishField(page).fill('banana bread');
	await page.getByRole('option', { name: 'Add “banana bread” as a new dish' }).click();
	const restoring = page.waitForRequest(
		(request) => new URL(request.url()).search === '?/restoreDish'
	);
	await page
		.getByRole('dialog', { name: 'Banana bread' })
		.getByRole('button', { name: 'Restore it and add' })
		.click();
	await restoring;
	await page.goBack();
	await expect(day(page, date)).toContainText('No dishes yet');
	release();
	await expect
		.poll(() => dinnerDishes(db, dinnerId))
		.toEqual([{ name: 'Banana bread', role: 'main' }]);
	// Once the restore has finished, the page stays on the week, which shows the dish, and throws
	// nothing.
	await expect(day(page, date)).toContainText('Banana bread');
	await expect(page).toHaveURL(week);
	expect(errors).toEqual([]);
});

// The date page's other changes that finish after the person left the page leave them where they
// went too, which shows the change once it's made (design 7, Dinner; MEA-315).

/**
 * Makes a change on a date's page with its request held back, as on a slow connection, then
 * leaves the page and, once where the person went shows, lets the request through, or gives it
 * `answer` instead, such as an error. The server makes the change only when the request gets
 * through. Gives the request, whose response() comes once it's answered or has failed.
 */
async function changeThenLeave(
	page: Page,
	action: string,
	change: () => Promise<unknown>,
	leave: () => Promise<unknown>,
	answer: (route: Route) => Promise<void> = (route) => route.continue()
): Promise<Request> {
	const held = (url: URL) => url.search === `?/${action}`;
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(held, async (route) => {
		await released;
		await answer(route);
	});
	const sent = page.waitForRequest((request) => held(new URL(request.url())));
	await change();
	const request = await sent;
	await leave();
	release();
	return request;
}

/** Leaves a date's page by ‹ Week of, and waits for the week to show the date with `shows`. */
async function toWeek(page: Page, date: string, shows: string): Promise<void> {
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(day(page, date)).toContainText(shows);
}

test("stays on the week when a dish's role or Remove finishes after leaving (MEA-315)", async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Tacos' });
	const rice = addRecipe(db, person.householdId, { name: 'Rice' });
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, {
		dishes: [
			[tacos, 'main'],
			[rice, 'side']
		]
	});
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	await changeThenLeave(
		page,
		'role',
		() => page.getByLabel('Role for Rice').selectOption('dessert'),
		() => toWeek(page, date, 'with Rice')
	);
	await expect(day(page, date)).toContainText('Dessert: Rice');
	await expect(page).toHaveURL(week);
	expect(dinnerDishes(db, dinnerId)).toEqual([
		{ name: 'Tacos', role: 'main' },
		{ name: 'Rice', role: 'dessert' }
	]);

	await day(page, date).click();
	await changeThenLeave(
		page,
		'removeDish',
		() => page.getByRole('button', { name: 'Remove Tacos' }).click(),
		() => toWeek(page, date, 'Tacos')
	);
	// Rice leads the dinner once Tacos is off it.
	await expect(day(page, date).locator('.lead')).toHaveText('Rice');
	await expect(page).toHaveURL(week);
	expect(dinnerDishes(db, dinnerId)).toEqual([{ name: 'Rice', role: 'dessert' }]);
	expect(errors).toEqual([]);
});

test('stays on the week when the type or Clear finishes after leaving (MEA-315)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date);
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	await changeThenLeave(
		page,
		'type',
		() => typeButton(page, 'Leftovers').click(),
		() => toWeek(page, date, 'No dishes yet')
	);
	await expect(day(page, date)).toContainText('Leftovers');
	await expect(page).toHaveURL(week);
	expect(dinnerRow(db, person.householdId, date)?.type).toBe('leftovers');

	await day(page, date).click();
	await changeThenLeave(
		page,
		'clear',
		async () => {
			await pickAction(page, 'Clear');
			await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
		},
		() => toWeek(page, date, 'Leftovers')
	);
	await expect(day(page, date)).toContainText('Not planned');
	await expect(page).toHaveURL(week);
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();
	expect(errors).toEqual([]);
});

test('stays on the week when Copy a dinner or Add a dinner finishes after Back (MEA-315)', async ({
	page,
	db,
	person
}) => {
	const rice = addRecipe(db, person.householdId, { name: 'Rice' });
	addDinner(db, person.householdId, addDays(today(), -1), { dishes: [[rice, 'main']] });
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date);
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	// Each sheet stays open until its change is made, so Back leaves the page.
	const back = async (shows: string) => {
		await page.goBack();
		await expect(day(page, date)).toContainText(shows);
	};

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	await changeThenLeave(
		page,
		'copy',
		async () => {
			await page.getByRole('button', { name: 'Copy a dinner' }).click();
			await page
				.getByRole('dialog', { name: 'Copy a dinner' })
				.getByRole('button', { name: /^Rice/ })
				.click();
		},
		() => back('No dishes yet')
	);
	await expect(day(page, date)).toContainText('Rice');
	await expect(page).toHaveURL(week);
	expect(dinnerDishes(db, dinnerId)).toEqual([{ name: 'Rice', role: 'main' }]);

	await day(page, date).click();
	await changeThenLeave(
		page,
		'addDinner',
		async () => {
			await page.getByRole('button', { name: 'Add a dinner' }).click();
			const sheet = page.getByRole('dialog', { name: 'Add a dinner' });
			await sheet.getByLabel('Label for the dinner already planned').fill('Adults');
			await sheet.getByLabel('Label for the new dinner').fill('Kids');
			await sheet.getByRole('button', { name: 'Add dinner' }).click();
		},
		() => back('Rice')
	);
	await expect(day(page, date)).toContainText('Kids');
	await expect(page).toHaveURL(week);
	expect(dinnerRows(db, person.householdId, date).map((dinner) => dinner.label)).toEqual([
		'Adults',
		'Kids'
	]);
	expect(errors).toEqual([]);
});

test('stays on Party lists when Add to party list finishes after leaving (MEA-315)', async ({
	page,
	db,
	person
}) => {
	const burgers = addRecipe(db, person.householdId, {
		name: 'Burgers',
		ingredients: [{ item: 'Buns', amount: 4 }]
	});
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { dishes: [[burgers, 'main']] });
	const name = `Party ${weekday(date)} ${monthDay(date)}`;
	const sheet = page.getByRole('dialog', { name: 'Add to party list' });
	const tabs = page.getByRole('navigation', { name: 'Main' });
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await open(page, `/menu/${date}`);
	await changeThenLeave(
		page,
		'addToNewPartyList',
		async () => {
			await pickAction(page, 'Add to party list');
			await sheet.getByRole('button', { name: 'Add to new list' }).click();
		},
		// The sheet stays open until the list is made, so the person closes it first.
		async () => {
			await sheet.getByRole('button', { name: 'Close' }).click();
			await tabs.getByRole('link', { name: 'Groceries' }).click();
			await page.getByRole('link', { name: 'Party lists' }).click();
			await expect(page.getByText('No party lists yet.')).toBeVisible();
		}
	);
	await expect(page.getByRole('link', { name })).toBeVisible();
	await expect(page).toHaveURL(/\/groceries\/parties$/);
	expect(errors).toEqual([]);
});

test("stays on the week when a request's Add or Remove request finishes after leaving (MEA-315)", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { dishes: [[lasagna, 'main']] });
	askFor(db, person, 'Gumbo', { dishId: gumbo, at: 1 });
	askFor(db, person, 'Lasagna', { dishId: lasagna, at: 2 });
	const section = requestsSection(page);
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	await changeThenLeave(
		page,
		'promoteDishRequest',
		() => section.getByRole('button', { name: 'Add Gumbo' }).click(),
		() => toWeek(page, date, 'Lasagna')
	);
	await expect(day(page, date)).toContainText('Gumbo');
	await expect(section.getByRole('listitem')).toHaveText([/^Lasagna/]);
	await expect(page).toHaveURL(week);

	// Remove request, which Add offers when the dish is already on the dinner (MEA-198).
	await day(page, date).click();
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(section.getByRole('alert')).toHaveText('Lasagna is already on this dinner');
	await changeThenLeave(
		page,
		'removeRequest',
		() => section.getByRole('button', { name: 'Remove request' }).click(),
		() => toWeek(page, date, 'Gumbo')
	);
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await expect(page).toHaveURL(week);
	expect(requestIds(db, person.householdId)).toEqual([]);
	expect(errors).toEqual([]);
});

// Save and Move go to another page when they save or move, and their other answers that finish
// after the person left leave them where they went too (design 7, Dinner; MEA-320).

/** What SvelteKit answers when the date's action breaks on the server (design 6.11, MEA-111). */
function brokeOn(date: string) {
	return (route: Route) =>
		route.fulfill({
			status: 500,
			json: {
				type: 'error',
				location: `/menu/${date}`,
				error: { status: 500, message: 'Internal Error' }
			}
		});
}

/** No answer from Meals, as when the connection drops (design 6.11, MEA-111). */
const dropped = (route: Route) => route.abort('internetdisconnected');

/**
 * What SvelteKit answers when the date's action refuses the change with `error`, as when someone
 * else changed the dinner meanwhile. Its data is as devalue writes it (fixtures.ts, answerAction).
 */
function refusedWith(date: string, error: string) {
	return (route: Route) =>
		route.fulfill({
			status: 400,
			json: {
				type: 'failure',
				status: 400,
				location: `/menu/${date}`,
				data: JSON.stringify([{ error: 1 }, error])
			}
		});
}

test('stays on the week, which shows the date planned again, when Save finishes after leaving (MEA-320)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Chili' });
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await open(page, `/menu?week=${sundayOf(date)}`);
	await day(page, date).click();
	const note = page.getByLabel('Note', { exact: true });
	await expect(note).toHaveValue('Chili');
	// Someone else clears the dinner after its page opened.
	db.prepare('delete from dinners where id = ?').run(dinnerId);
	await note.fill('Chili and cornbread');
	await changeThenLeave(
		page,
		'details',
		() => page.getByRole('button', { name: 'Save' }).click(),
		() => toWeek(page, date, 'Not planned')
	);
	// Save planned the date again with the note, which the week shows once it reloads.
	await expect(day(page, date)).toContainText('Chili and cornbread');
	await expect(page).toHaveURL(week);
	expect(questions).toEqual([LEAVE]);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		type: 'leftovers',
		note: 'Chili and cornbread'
	});
	expect(errors).toEqual([]);
});

test('stays on the week, with no error page, when Save or Move gets an error or no answer after Back, and a move still opens its new date (MEA-320)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const next = addDays(date, 1);
	const dinnerId = addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Chili' });
	const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	// Leaving asks about the note typed for Save, and goes.
	page.on('dialog', (dialog) => void dialog.accept());
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	// Move to the next date, which the sheet fills in.
	const move = async () => {
		await moveButton(page).click();
		await sheet.getByRole('button', { name: /^Move to / }).click();
	};
	const back = async () => {
		await page.goBack();
		await expect(day(page, date)).toContainText('Chili');
	};
	/** Once the held request is answered, or has failed, the week stays as it was. */
	const staysOnWeek = async (held: Request) => {
		await held.response();
		// Time for the page to show anything it would.
		await page.waitForTimeout(500);
		await expect(
			page.getByRole('heading', { name: 'Something went wrong. Please try again.' })
		).toHaveCount(0);
		await expect(page).toHaveURL(week);
		await expect(day(page, date)).toContainText('Chili');
	};

	await open(page, `/menu?week=${sundayOf(date)}`);
	for (const answer of [brokeOn(date), dropped]) {
		await day(page, date).click();
		await page.getByLabel('Note', { exact: true }).fill('Chili and cornbread');
		await staysOnWeek(
			await changeThenLeave(
				page,
				'details',
				() => page.getByRole('button', { name: 'Save' }).click(),
				back,
				answer
			)
		);

		await day(page, date).click();
		await staysOnWeek(await changeThenLeave(page, 'move', move, back, answer));
	}
	// Nothing was saved or moved.
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ id: dinnerId, note: 'Chili' });

	// A move that goes through opens the new date.
	await day(page, date).click();
	await changeThenLeave(page, 'move', move, back);
	await expect(page).toHaveURL(new RegExp(`/menu/${next}$`));
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Chili');
	expect(dinnerRow(db, person.householdId, next)).toMatchObject({ id: dinnerId });
	expect(errors).toEqual([]);
});

// While the date's page still shows, an error from Meals, or no answer, for one of its changes
// shows the error page there, as before (design 7, Dinner; MEA-323).
test('shows the error page on the date when a change there gets an error or no answer while it shows (MEA-323)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Pizza' });
	const wentWrong = page.getByRole('heading', {
		name: 'Something went wrong. Please try again.'
	});

	await open(page, `/menu/${date}`);
	await page.route((url) => url.search === '?/type', brokeOn(date));
	await typeButton(page, 'Leftovers').click();
	await expect(wentWrong).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));

	await open(page, `/menu/${date}`);
	await page.route((url) => url.search === '?/addDish', dropped);
	await dishField(page).fill('Rice');
	await addButton(page).click();
	await expect(wentWrong).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	expect(dinnerRow(db, person.householdId, date)?.type).toBe('cook');
});

test('asks once before leaving a day with several dinners, naming each with something typed (MEA-126)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const kidsId = addDinner(db, person.householdId, date, { note: 'Early' });
	const adultsId = addDinner(db, person.householdId, date, { note: 'After bedtime' });
	labelDinner(db, kidsId, 'Kids');
	labelDinner(db, adultsId, 'Adults');
	const kids = page.getByRole('region', { name: 'Kids' });
	const adults = page.getByRole('region', { name: 'Adults' });
	const notes = () => dinnerRows(db, person.householdId, date).map((dinner) => dinner.note);
	const questions: string[] = [];
	const stay = (dialog: Dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	};
	page.on('dialog', stay);
	const weekLink = page.getByRole('link', { name: /^‹ Week of/ });

	// The week link asks once, naming both dinners.
	await open(page, `/menu/${date}`);
	await kids.getByLabel('Note', { exact: true }).fill('Early, with mac and cheese');
	await adults.getByLabel('Note', { exact: true }).fill('After bedtime, table at 8');
	await weekLink.click();
	const both =
		"Kids has a note you haven't saved. Adults has a note you haven't saved. Leave anyway?";
	await expect.poll(() => questions).toEqual([both]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));

	// Save under Kids saves its note, and going to the week asks about Adults alone, by name, so
	// the question isn't taken for one about the save. Staying keeps the Adults note, unsaved.
	await kids.getByRole('button', { name: 'Save' }).click();
	const adultsNote = "Adults has a note you haven't saved. Leave anyway?";
	await expect.poll(() => questions).toEqual([both, adultsNote]);
	await expect(kids.getByRole('status')).toHaveText('Saved');
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(adults.getByLabel('Note', { exact: true })).toHaveValue('After bedtime, table at 8');
	expect(notes()).toEqual(['Early, with mac and cheese', 'After bedtime']);

	// More than the note is "changes", and a dish typed and not added is named. Move asks once too.
	await adults.getByRole('button', { name: 'More servings' }).click();
	await adults.getByRole('combobox', { name: 'Add a dish' }).fill('Garlic bread');
	await moveButton(page).click();
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	await sheet.getByRole('button', { name: /^Move to / }).click();
	const adultsAll =
		"Adults has changes you haven't saved and Garlic bread you haven't added. Leave anyway?";
	await expect.poll(() => questions).toEqual([both, adultsNote, adultsAll]);
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button', { name: 'Cancel' }).click();

	// Told to go, it goes without asking again, and without what was typed for Adults.
	page.off('dialog', stay);
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await weekLink.click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	expect(questions).toEqual([both, adultsNote, adultsAll, adultsAll]);
	expect(notes()).toEqual(['Early, with mac and cheese', 'After bedtime']);
	expect(dinnerDishes(db, adultsId)).toEqual([]);
});

test('keeps a dish name typed, with nothing to save, when someone else clears the dinner (MEA-127)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night' });

	// Save doesn't add a dish, so a name alone holds no form for Save, and stays for Add.
	await open(page, `/menu/${date}`);
	await dishField(page).fill('Garlic bread');
	db.prepare('delete from dinners where id = ?').run(dinnerId);
	await comeBack(page);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('');
	await expect(dishField(page)).toHaveValue('Garlic bread');
	await addButton(page).click();
	await expect(dishLinks(page)).toHaveText(['Garlic bread']);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ type: 'cook', note: null });
});

test('copies a past dinner from the most-made list or by searching a dish name', async ({
	page,
	db,
	person
}) => {
	const dish = (name: string, archived = false) =>
		addRecipe(db, person.householdId, { name, archived });
	const tacos = dish('Chicken tacos');
	const rice = dish('Rice');
	const lasagna = dish('Lasagna');
	const salad = dish('Caesar salad');
	const pancakes = dish('Pancakes');
	const friedRice = dish('Fried rice');
	const fish = dish('Fish');
	const soup = dish('Soup');
	const salsa = dish('Old salsa', true);
	const now = today();
	const ago = (days: number) => addDays(now, -days);
	const plan = (date: string, seed: Parameters<typeof addDinner>[3]) =>
		addDinner(db, person.householdId, date, seed);

	// Tacos and rice three times: an archived dish doesn't set a dinner apart, the order added
	// doesn't either, and the roles come from the latest one.
	plan(ago(20), {
		dishes: [
			[tacos, 'main'],
			[rice, 'side'],
			[salsa, 'side']
		]
	});
	plan(ago(13), {
		dishes: [
			[rice, 'main'],
			[tacos, 'side']
		]
	});
	plan(ago(6), {
		dishes: [
			[tacos, 'main'],
			[rice, 'side']
		]
	});
	// Lasagna and salad twice, most recently taken somewhere.
	plan(ago(9), {
		dishes: [
			[lasagna, 'main'],
			[salad, 'side']
		]
	});
	plan(ago(2), {
		type: 'going',
		dishes: [
			[salad, 'side'],
			[lasagna, 'main']
		]
	});
	plan(now, { dishes: [[pancakes, 'main']] });
	plan(ago(1), { dishes: [[friedRice, 'main']] });
	// Not offered: a dinner without dishes, and one that hasn't happened yet.
	plan(ago(4), { type: 'eat_out', note: 'Pizza' });
	plan(addDays(now, 5), { dishes: [[fish, 'main']] });

	// Onto a date with nothing planned: it copies straight away, at the usual servings.
	const empty = addDays(now, 1);
	await open(page, `/menu/${empty}`);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	const groups = sheet.getByRole('listitem');
	await expect(groups.locator('.names')).toHaveText([
		'Chicken tacos, Rice',
		'Lasagna, Caesar salad',
		'Pancakes',
		'Fried rice'
	]);
	// A group whose copy sets a type other than Cooking at home names it first (MEA-199).
	await expect(groups.locator('.made')).toHaveText([
		`Made 3 times, last ${dateLabel(ago(6))}`,
		`Bringing a dish · Made 2 times, last ${dateLabel(ago(2))}`,
		'Made today',
		`Made ${dateLabel(ago(1))}`
	]);

	// Searching by a dish name lists the most recent first.
	const search = sheet.getByRole('searchbox', { name: 'Search by dish' });
	await search.fill('RICE');
	await expect(groups.locator('.names')).toHaveText(['Fried rice', 'Chicken tacos, Rice']);
	await search.fill('fish');
	await expect(groups).toHaveCount(0);
	await expect(paragraph(sheet, 'No past dinners with “fish”.')).toBeVisible();
	// It takes up to 80 characters, as a dish name does (6.9).
	await search.fill('x'.repeat(81));
	await expect(search).toHaveValue('x'.repeat(80));
	await search.fill('rice');
	await sheet.getByRole('button', { name: /^Chicken tacos, Rice/ }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Copy a dinner' })).toBeFocused();
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);
	await expect(page.getByLabel('Role for Chicken tacos')).toHaveValue('main');
	await expect(page.getByLabel('Role for Rice')).toHaveValue('side');
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('4');

	// Onto a date with dishes: it asks first, and keeps the date's note and servings.
	const planned = addDays(now, 2);
	const plannedId = plan(planned, {
		note: 'Grandma visits',
		servings: 6,
		dishes: [[soup, 'main']]
	});
	await open(page, `/menu/${planned}`);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await sheet.getByRole('button', { name: /^Lasagna, Caesar salad/ }).click();
	await expect(sheet).toContainText('Replace the dish on this dinner with Lasagna, Caesar salad?');
	await expect(sheet.getByRole('button', { name: 'Replace dishes' })).toBeFocused();
	await sheet.getByRole('button', { name: 'Back' }).click();
	await expect(groups).toHaveCount(4);
	expect(dinnerDishes(db, plannedId)).toEqual([{ name: 'Soup', role: 'main' }]);
	await sheet.getByRole('button', { name: /^Lasagna, Caesar salad/ }).click();
	await sheet.getByRole('button', { name: 'Replace dishes' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Lasagna', 'Caesar salad']);
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('6');
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Grandma visits');
	expect(dinnerRow(db, person.householdId, planned)).toMatchObject({
		id: plannedId,
		type: 'going',
		note: 'Grandma visits',
		servings: 6
	});
	expect(dinnerDishes(db, plannedId)).toEqual([
		{ name: 'Lasagna', role: 'main' },
		{ name: 'Caesar salad', role: 'side' }
	]);

	// Today's own dinner isn't offered to itself.
	await open(page, `/menu/${now}`);
	await expect(page.locator('.title').getByText('Today', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await expect(groups.locator('.names')).toHaveText([
		'Chicken tacos, Rice',
		'Lasagna, Caesar salad',
		'Fried rice'
	]);
});

test('copies the dishes a past dinner showed, or says to pick again, after it changed (MEA-85)', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const rice = addRecipe(db, person.householdId, { name: 'Rice' });
	const pancakes = addRecipe(db, person.householdId, { name: 'Pancakes' });
	const now = today();
	addDinner(db, person.householdId, addDays(now, -7), {
		dishes: [
			[tacos, 'main'],
			[rice, 'side']
		]
	});
	// The latest, so the picker shows its roles.
	const tonight = addDinner(db, person.householdId, now, {
		type: 'going',
		dishes: [
			[rice, 'main'],
			[tacos, 'side']
		]
	});
	const yesterday = addDinner(db, person.householdId, addDays(now, -1), {
		dishes: [[pancakes, 'main']]
	});
	const date = addDays(now, 1);

	await open(page, `/menu/${date}`);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	const groups = sheet.getByRole('listitem');
	await expect(groups.locator('.names')).toHaveText(['Rice, Chicken tacos', 'Pancakes']);

	// Someone goes out tonight instead, after the picker showed tonight's dinner. The copy has the
	// dishes shown, from the latest dinner that still has just those: the week before.
	db.prepare("update dinners set type = 'eat_out' where id = ?").run(tonight);
	db.prepare('delete from dinner_dishes where dinner_id = ?').run(tonight);
	await sheet.getByRole('button', { name: /^Rice, Chicken tacos/ }).click();
	await expect(sheet).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);
	const copied = dinnerRow(db, person.householdId, date);
	expect(copied).toMatchObject({ type: 'cook' });
	expect(dinnerDishes(db, copied?.id ?? 0)).toEqual([
		{ name: 'Chicken tacos', role: 'main' },
		{ name: 'Rice', role: 'side' }
	]);

	// Someone adds rice to yesterday's pancakes, the only time they were made, while the picker
	// asks before replacing dishes. Nothing is copied, and the picker lists the dinners as they
	// are now, to pick again.
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await sheet.getByRole('button', { name: /^Pancakes/ }).click();
	await expect(sheet).toContainText('Replace the 2 dishes on this dinner with Pancakes?');
	db.prepare(
		"insert into dinner_dishes (household_id, dinner_id, dish_id, role) values (?, ?, ?, 'side')"
	).run(person.householdId, yesterday, rice);
	await sheet.getByRole('button', { name: 'Replace dishes' }).click();
	await expect(sheet.getByRole('alert')).toHaveText(
		'That dinner has changed. Pick one to copy again.'
	);
	await expect(groups.locator('.names')).toHaveText(['Pancakes, Rice', 'Chicken tacos, Rice']);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Rice']);
	await sheet.getByRole('button', { name: /^Pancakes, Rice/ }).click();
	await sheet.getByRole('button', { name: 'Replace dishes' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Pancakes', 'Rice']);
});

test("asks for the past dinners each time Copy a dinner opens, and says when they don't come (MEA-102)", async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const pancakes = addRecipe(db, person.householdId, { name: 'Pancakes' });
	const now = today();
	addDinner(db, person.householdId, addDays(now, -1), { dishes: [[tacos, 'main']] });
	await open(page, `/menu/${addDays(now, 1)}`);
	const copy = page.getByRole('button', { name: 'Copy a dinner' });
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	const close = sheet.getByRole('button', { name: 'Close' });
	const groups = sheet.getByRole('listitem');
	const asked = (url: URL) => url.search === '?/copyGroups';

	// The sheet says so until they come.
	const release = await holdAnswers(page, asked);
	await copy.click();
	await expect(sheet.getByRole('status')).toHaveText('Loading past dinners…');
	await expect(groups).toHaveCount(0);
	release();
	await expect(groups.locator('.names')).toHaveText(['Chicken tacos']);
	// What the search box leaves takes its place (MEA-171).
	await expect(sheet.getByRole('status')).toHaveText('1 past dinner');
	await close.click();

	// Without an answer from Meals, or with an error from it, the sheet says so (6.11).
	const reconnect = await dropActions(page);
	await copy.click();
	await expect(sheet.getByRole('alert')).toHaveText(UNREACHABLE);
	await expect(sheet.getByRole('status')).toHaveCount(0);
	await expect(groups).toHaveCount(0);
	await close.click();
	await reconnect();
	await page.route(asked, (route) =>
		route.fulfill({ status: 500, json: { type: 'error', error: { message: 'Internal Error' } } })
	);
	await copy.click();
	await expect(sheet.getByRole('alert')).toHaveText('Something went wrong. Please try again.');
	await expect(groups).toHaveCount(0);
	await close.click();
	await page.unroute(asked);

	// Opening it again asks again, and lists a dinner made since the page opened.
	addDinner(db, person.householdId, now, { dishes: [[pancakes, 'main']] });
	await copy.click();
	await expect(groups.locator('.names')).toHaveText(['Pancakes', 'Chicken tacos']);
	await expect(sheet.getByRole('alert')).toHaveCount(0);
});

test('keeps the past dinners in the page only while Copy a dinner is open (MEA-144)', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const now = today();
	addDinner(db, person.householdId, addDays(now, -1), { dishes: [[tacos, 'main']] });
	await open(page, `/menu/${addDays(now, 1)}`);
	// Hidden ones too, since a closed sheet is hidden.
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner', includeHidden: true });
	const groups = sheet.getByRole('listitem', { includeHidden: true });

	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await expect(groups.locator('.names')).toHaveText(['Chicken tacos']);
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toBeHidden();
	await expect(groups).toHaveCount(0);
});

test('says what each change to the Copy a dinner search leaves (MEA-171)', async ({
	page,
	db,
	person
}) => {
	const now = today();
	for (const [days, name] of [
		[1, 'Chicken tacos'],
		[2, 'Fried rice'],
		[3, 'Rice soup']
	] as const) {
		const dish = addRecipe(db, person.householdId, { name });
		addDinner(db, person.householdId, addDays(now, -days), { dishes: [[dish, 'main']] });
	}
	await open(page, `/menu/${addDays(now, 1)}`);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	const search = sheet.getByRole('searchbox', { name: 'Search by dish' });
	// There with the search box, so a screen reader announces each change to it.
	const status = sheet.getByRole('status');
	await expect(status).toHaveText('3 past dinners');
	const said = await announcements(status);

	// Each letter says what's left, even when it's what the last one left.
	await search.pressSequentially('ri');
	await expect.poll(said).toEqual(['2 past dinners', '2 past dinners']);
	await search.fill('rice soup');
	await expect(status).toHaveText('1 past dinner');
	await search.fill('fish');
	await expect(status).toHaveText('No past dinners with “fish”.');
	// Clearing the box says how many there are to copy.
	await search.fill('');
	await expect.poll(said).toEqual([
		'2 past dinners',
		'2 past dinners',
		'1 past dinner',
		'No past dinners with “fish”.',
		'3 past dinners'
	]);
});

test('puts focus in the Copy a dinner search once the past dinners come (MEA-201)', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const pancakes = addRecipe(db, person.householdId, { name: 'Pancakes' });
	const now = today();
	addDinner(db, person.householdId, addDays(now, -1), { dishes: [[tacos, 'main']] });
	addDinner(db, person.householdId, addDays(now, -2), { dishes: [[pancakes, 'main']] });
	await open(page, `/menu/${addDays(now, 1)}`);
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	const search = sheet.getByRole('searchbox', { name: 'Search by dish' });

	// Until they come, there's no search, and focus is on ✕, where opening put it.
	const release = await holdAnswers(page, (url) => url.search === '?/copyGroups');
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await expect(sheet.getByRole('status')).toHaveText('Loading past dinners…');
	await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused();
	release();
	await expect(search).toBeFocused();
	await page.keyboard.type('taco');
	await expect(sheet.getByRole('listitem').locator('.names')).toHaveText(['Chicken tacos']);
});

test('moves a dinner to an empty date, and swaps it with a planned one', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	// Monday to Wednesday next week, so all three show in one week.
	const sunday = addDays(sundayOf(today()), 7);
	const [mon, tue, wed] = [1, 2, 3].map((days) => addDays(sunday, days)) as [
		string,
		string,
		string
	];
	const tacosId = addDinner(db, person.householdId, mon, {
		note: 'Taco night',
		servings: 5,
		dishes: [[tacos, 'main']]
	});
	const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });

	// The next day is filled in, which has nothing planned.
	await open(page, `/menu/${mon}`);
	await moveButton(page).click();
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	await expect(sheet.getByLabel('New date')).toHaveValue(tue);
	await expect(sheet).toContainText('If that date already has a dinner, the two swap places.');
	// Not to the same date.
	await sheet.getByLabel('New date').fill(mon);
	await sheet.getByRole('button', { name: `Move to ${dayLabel(mon)}` }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Pick a different date');
	await sheet.getByLabel('New date').fill(tue);
	await sheet.getByRole('button', { name: `Move to ${dayLabel(tue)}` }).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${tue}$`));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		new RegExp(`^Tuesday, ${monthDay(tue)}`)
	);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Taco night');
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('5');
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// Onto a planned date, the two swap. Moving opens the new date, so an unsaved note is asked
	// about first, once.
	await page.getByLabel('Note', { exact: true }).fill('Bring napkins');
	const questions: string[] = [];
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	await moveButton(page).click();
	await sheet.getByLabel('New date').fill(wed);
	await sheet.getByRole('button', { name: `Move to ${dayLabel(wed)}` }).click();
	await expect.poll(() => questions).toEqual([LEAVE]);
	await expect(sheet).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/menu/${tue}$`));
	expect(dinnerRow(db, person.householdId, tue)?.id).toBe(tacosId);
	page.once('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.accept();
	});
	await sheet.getByRole('button', { name: `Move to ${dayLabel(wed)}` }).click();
	await expect(sheet).toContainText('Swap them?');
	await sheet.getByRole('button', { name: 'Swap' }).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${wed}\\?swapped=${tue}$`));
	// From Dec 27 to 31, Tuesday is in the next year, so the message says its year (MEA-325).
	await expect(page.getByText(`Eating out moved to ${dateLabel(tue)}.`)).toBeVisible();
	expect(questions).toEqual([LEAVE, LEAVE]);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Taco night');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(day(page, mon)).toContainText('Not planned');
	await expect(day(page, tue).locator('.lead')).toHaveText('Eating out');
	await expect(day(page, tue).locator('.note')).toHaveText('Pizza');
	await expect(day(page, wed).locator('.lead')).toHaveText('Chicken tacos');
	await expect(day(page, wed).locator('.note')).toHaveText('Taco night');
	expect(dinnerRow(db, person.householdId, mon)).toBeUndefined();
	expect(dinnerRow(db, person.householdId, tue)?.id).toBe(pizzaId);
	expect(dinnerRow(db, person.householdId, wed)?.id).toBe(tacosId);
});

test('says the year on Move when the new date is in another year', async ({
	page,
	db,
	person
}) => {
	// This year's New Year's Eve, whose next day is in the next year (MEA-150).
	const year = Number(today().slice(0, 4));
	const eve = `${year}-12-31`;
	const newYearsDay = `${year + 1}-01-01`;
	const dayBefore = `${year}-12-30`;
	const nextEve = `${year + 1}-12-31`;
	addDinner(db, person.householdId, eve, { note: "New Year's Eve" });

	await open(page, `/menu/${eve}`);
	await moveButton(page).click();
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	const newDate = sheet.getByLabel('New date');
	const move = sheet.getByRole('button', { name: /^Move/ });
	await expect(newDate).toHaveValue(newYearsDay);
	await expect(move).toHaveText(`Move to ${dayLabel(newYearsDay)}, ${year + 1}`);
	// A date this year doesn't say its year.
	await newDate.fill(dayBefore);
	await expect(move).toHaveText(`Move to ${dayLabel(dayBefore)}`);
	// A slip in the year field, so the date isn't taken for this year's.
	await newDate.fill(nextEve);
	await expect(move).toHaveText(`Move to ${dayLabel(nextEve)}, ${year + 1}`);
});

test("says the year in a date's tab title when it isn't this year", async ({
	page,
	person: _
}) => {
	// As the date's heading does (MEA-232).
	const now = today();
	await open(page, `/menu/${now}`);
	await expect(page).toHaveTitle(`${dayLabel(now)} · Meals`);
	const lastYear = String(Number(now.slice(0, 4)) - 1);
	const eve = `${lastYear}-12-31`;
	await open(page, `/menu/${eve}`);
	await expect(page).toHaveTitle(`${dayLabel(eve)}, ${lastYear} · Meals`);
});

test('clears a dinner after asking, and shows the date as not planned', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night', dishes: [[tacos, 'main']] });

	await open(page, `/menu/${date}`);
	// Clear is under More actions, which it closes, and its sheet asks first (MEA-303).
	await pickAction(page, 'Clear');
	const dialog = page.getByRole('dialog', { name: 'Clear' });
	await expect(dialog).toContainText(
		'Clear this dinner? The date goes back to not planned. Its dishes stay in your recipes.'
	);
	await expect(page.getByRole('button', { name: 'Add to party list' })).toBeHidden();
	// Cancel changes nothing, and focus goes back to More actions, which stays closed.
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(moreActions(page)).toBeFocused();
	await expect(page.getByRole('button', { name: 'Add to party list' })).toBeHidden();
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ note: 'Taco night' });

	await pickAction(page, 'Clear');
	await dialog.getByRole('button', { name: 'Clear' }).click();
	const unplanned = page.getByText('Not planned yet.');
	await expect(unplanned).toBeVisible();
	await expect(unplanned).toBeFocused();
	await expect(types(page).getByRole('button', { pressed: true })).toHaveText(['Cooking at home']);
	await expect(dishSection(page).getByText('No dishes yet.')).toBeVisible();
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('');
	// The date is plain text, with nothing to move.
	await expect(moveButton(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		new RegExp(`^[A-Z][a-z]+day, ${monthDay(date)}`)
	);
	await expect(moreActions(page)).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();
	expect(db.prepare('select count(*) from dishes where id = ?').pluck().get(tacos)).toBe(1);

	await page.goto(`/menu?week=${date}`);
	await expect(day(page, date)).toContainText('Not planned');
});

/** Two dinners on a day after today: a cookout with a dish, and Family, eating out without dishes. */
function cookoutAndFamily(db: Database.Database, householdId: number) {
	const burgers = addRecipe(db, householdId, { name: 'Burgers' });
	const date = addDays(today(), 1);
	const cookout = addDinner(db, householdId, date, { dishes: [[burgers, 'main']] });
	const family = addDinner(db, householdId, date, { type: 'eat_out', note: 'Pizza' });
	const label = db.prepare('update dinners set label = ? where id = ?');
	label.run('Cookout', cookout);
	label.run('Family', family);
	return { date, cookout, family };
}

test('shows Move after the date and Today, on a phone and a computer, and no Move with no dinner (MEA-303)', async ({
	page,
	db,
	person
}) => {
	const date = today();
	addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
	const heading = page.getByRole('heading', { level: 1 });
	const title = page.locator('.title');
	const todayBadge = title.getByText('Today', { exact: true });
	const move = moveButton(page);

	await open(page, `/menu/${date}`);
	// The date is plain text, and Move, with its calendar icon, is a button of its own.
	await expect(heading).toHaveText(new RegExp(`^${weekday(date)}[a-z]*, ${monthDay(date)}$`));
	await expect(heading.getByRole('button')).toHaveCount(0);
	await expect(move).toHaveText('Move');
	await expect(move.locator('svg')).toBeVisible();
	// On a phone it ends the date's row after Today: beside them, or under them when a long date
	// leaves no room.
	const boxes = () => Promise.all([box(title), box(heading), box(todayBadge), box(move)]);
	let [row, shown, badge, button] = await boxes();
	expect(button.x + button.width).toBeCloseTo(row.x + row.width, 0);
	expect(button.x >= badge.x + badge.width || button.y >= shown.y + shown.height).toBe(true);

	// On a computer, beside them, on the date's line.
	await page.setViewportSize({ width: 1280, height: 800 });
	[row, shown, badge, button] = await boxes();
	expect(badge.x).toBeGreaterThan(shown.x + shown.width);
	expect(button.x).toBeGreaterThan(badge.x + badge.width);
	expect(button.x + button.width).toBeCloseTo(row.x + row.width, 0);
	expect(button.y + button.height / 2).toBeCloseTo(shown.y + shown.height / 2, 0);
	await move.click();
	await expect(page.getByRole('dialog', { name: 'Move to another date' })).toBeVisible();

	// A date with no dinner has nothing to move.
	await open(page, `/menu/${addDays(date, 1)}`);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await expect(move).toHaveCount(0);
	await expect(heading.getByRole('button')).toHaveCount(0);
});

test('puts Copy a dinner and More actions in one row, with Add to party list and Clear in its dropdown (MEA-303)', async ({
	page,
	db,
	person
}) => {
	// The narrowest phone (design 7, Dinner).
	await page.setViewportSize({ width: 320, height: 640 });
	const { date } = cookoutAndFamily(db, person.householdId);
	await open(page, `/menu/${date}`);
	const cookout = page.getByRole('region', { name: 'Cookout' });
	const family = page.getByRole('region', { name: 'Family' });
	const across = await box(types(page).first());

	// Copy a dinner on the left and More actions on the right, in one row across the page, and
	// no row for Clear.
	for (const dinner of [cookout, family]) {
		const copy = await box(dinner.getByRole('button', { name: 'Copy a dinner' }));
		const more = await box(moreActions(dinner));
		expect(copy.x).toBeCloseTo(across.x, 0);
		expect(more.x).toBeGreaterThan(copy.x + copy.width);
		expect(more.x + more.width).toBeCloseTo(across.x + across.width, 0);
		expect(more.y).toBeCloseTo(copy.y, 0);
		expect(copy.height).toBeCloseTo(44, 0);
		expect(more.height).toBeCloseTo(44, 0);
		await expect(dinner.getByRole('button', { name: /^(Add to party list|Clear)$/ })).toHaveCount(0);
	}

	// More actions opens a dropdown under it that ends at its right edge, with Add to party list,
	// then Clear in red, over what's below.
	const cookoutActions = actionsMenu(cookout);
	await moreActions(cookout).tap();
	await expect(cookoutActions.getByRole('button')).toHaveText(['Add to party list', 'Clear']);
	const more = await box(moreActions(cookout));
	const menu = await box(cookoutActions);
	expect(menu.x + menu.width).toBeCloseTo(more.x + more.width, 0);
	expect(menu.y).toBeGreaterThan(more.y + more.height);
	await expect(cookoutActions.getByRole('button', { name: 'Clear' })).toHaveCSS(
		'color',
		'rgb(163, 43, 28)'
	);
	for (const action of await cookoutActions.getByRole('button').all()) {
		expect(await uncovered(action)).toBe(true);
	}

	// A dinner without dishes has Clear alone, and opening its dropdown closes the other.
	const familyActions = actionsMenu(family);
	await moreActions(family).tap();
	await expect(familyActions.getByRole('button')).toHaveText(['Clear']);
	await expect(cookoutActions).toBeHidden();
	// More actions again closes it.
	await moreActions(family).tap();
	await expect(familyActions).toBeHidden();

	// A tap outside it closes it.
	await moreActions(cookout).tap();
	await expect(cookoutActions).toBeVisible();
	await page.getByRole('heading', { level: 1 }).tap();
	await expect(cookoutActions).toBeHidden();
	// So does opening the header's More.
	await moreActions(cookout).tap();
	await page.getByRole('banner').locator('summary').tap();
	await expect(page.getByRole('navigation', { name: 'More' })).toBeVisible();
	await expect(cookoutActions).toBeHidden();

	// A date with no dinner has Copy a dinner alone, across the row.
	await open(page, `/menu/${addDays(date, 1)}`);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await expect(moreActions(page)).toHaveCount(0);
	const alone = await box(page.getByRole('button', { name: 'Copy a dinner' }));
	expect(alone.x).toBeCloseTo(across.x, 0);
	expect(alone.width).toBeCloseTo(across.width, 0);
});

test('works More actions with a keyboard, giving focus back to it (MEA-303)', async ({
	page,
	db,
	person
}) => {
	const { date } = cookoutAndFamily(db, person.householdId);
	await open(page, `/menu/${date}`);
	const cookout = page.getByRole('region', { name: 'Cookout' });
	const family = page.getByRole('region', { name: 'Family' });
	const cookoutMore = moreActions(cookout);
	const cookoutActions = actionsMenu(cookout);

	// Enter opens it, Tab goes through its actions, and Escape closes it, with focus back on More
	// actions.
	await cookoutMore.focus();
	await page.keyboard.press('Enter');
	await expect(cookoutActions).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(cookoutActions.getByRole('button', { name: 'Add to party list' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(cookoutActions.getByRole('button', { name: 'Clear' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cookoutActions).toBeHidden();
	await expect(cookoutMore).toBeFocused();

	// Space opens it too. An action closes it and opens its sheet, and closing the sheet gives
	// focus back to More actions.
	await page.keyboard.press(' ');
	await expect(cookoutActions).toBeVisible();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', { name: 'Add to party list' });
	await expect(sheet).toBeVisible();
	await expect(cookoutActions).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	await expect(cookoutMore).toBeFocused();
	await expect(cookoutActions).toBeHidden();

	// Opening another dinner's More actions from the keyboard closes this one.
	await page.keyboard.press('Enter');
	await expect(cookoutActions).toBeVisible();
	await moreActions(family).focus();
	await page.keyboard.press('Enter');
	await expect(actionsMenu(family)).toBeVisible();
	await expect(cookoutActions).toBeHidden();
});

test("clears only the dinner whose More actions has the Clear, after asking (MEA-303)", async ({
	page,
	db,
	person
}) => {
	const { date, cookout } = cookoutAndFamily(db, person.householdId);
	await open(page, `/menu/${date}`);
	const family = page.getByRole('region', { name: 'Family' });
	const sheet = page.getByRole('dialog', { name: 'Clear Family?', exact: true });

	// Cancel leaves both dinners as they are.
	await pickAction(family, 'Clear');
	await expect(sheet).toContainText('Clear Family? Its dishes stay in your recipes.');
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(sheet).toBeHidden();
	await expect(moreActions(family)).toBeFocused();
	expect(dinnerRows(db, person.householdId, date).map((dinner) => dinner.label)).toEqual([
		'Cookout',
		'Family'
	]);

	// Clear takes that one off, and the cookout stays, with its dish.
	await pickAction(family, 'Clear');
	await sheet.getByRole('button', { name: 'Clear' }).click();
	await expect(family).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Burgers']);
	expect(dinnerRows(db, person.householdId, date)).toEqual([
		expect.objectContaining({ id: cookout, label: null })
	]);
});

test('scrolls just far enough to show the More actions dropdown above the tab bar (MEA-303)', async ({
	page,
	db,
	person
}) => {
	// A screen short enough for the page to scroll, though not so short that the header scrolls
	// away (MEA-220).
	await page.setViewportSize({ width: 412, height: 560 });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
	await open(page, `/menu/${date}`);
	const more = moreActions(page);
	// More actions just above the feedback button, with no room under it for the dropdown.
	await more.evaluate((summary) => {
		window.scrollBy(0, summary.getBoundingClientRect().bottom - (window.innerHeight - 140));
	});
	const from = await scrolled(page);

	await more.tap();
	const clear = actionsMenu(page).getByRole('button', { name: 'Clear' });
	await expect(clear).toBeVisible();
	await expect.poll(() => uncovered(clear)).toBe(true);
	expect(await scrolled(page)).toBeGreaterThan(from);
	expect(await uncovered(more)).toBe(true);
});

test("can't see or change another household's dinners", async ({ page, db, baseURL, person }) => {
	const other = addPerson(db);
	expect(other.householdId).not.toBe(person.householdId);
	const stew = addRecipe(db, other.householdId, { name: 'Secret stew' });
	const date = addDays(today(), 1);
	const later = addDays(today(), 2);
	const theirs = addDinner(db, other.householdId, date, {
		note: 'Secret plans',
		dishes: [[stew, 'main']]
	});
	const theirsLater = addDinner(db, other.householdId, later, {
		type: 'eat_out',
		note: 'Secret trip'
	});
	addDinner(db, other.householdId, addDays(today(), -1), { dishes: [[stew, 'main']] });
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const ourPlans = addDinner(db, person.householdId, date, {
		note: 'Our plans',
		dishes: [[tacos, 'main']]
	});

	// The page shows this household's dinner on that date, or none.
	await open(page, `/menu/${date}`);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(page.getByText(/Secret/)).toHaveCount(0);
	await open(page, `/menu/${later}`);
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeVisible();
	await expect(page.getByText(/Secret/)).toHaveCount(0);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	await expect(page.getByRole('dialog')).toContainText('No past dinners to copy yet.');
	await page.goto(`/menu?week=${later}`);
	await expect(page.getByText(/Secret/)).toHaveCount(0);
	await expect(day(page, later)).toContainText('Not planned');

	const headers = { origin: baseURL ?? '', 'x-sveltekit-action': 'true' };
	const post = (path: string, form: Record<string, string>) =>
		page.request.post(path, { form, headers }).then((response) => response.status());
	const dinnerId = String(theirs);
	expect(await post(`/menu/${date}?/role`, { dishId: String(stew), role: 'side', dinnerId })).toBe(
		404
	);
	expect(await post(`/menu/${date}?/removeDish`, { dishId: String(stew), dinnerId })).toBe(404);
	expect(await post(`/menu/${date}?/restoreDish`, { dishId: String(stew), role: 'side' })).toBe(
		404
	);
	// No past dinner here has their dish, so there's nothing to copy (6.9).
	const copied = await page.request.post(`/menu/${later}?/copy`, {
		form: { dishIds: String(stew) },
		headers
	});
	expect(await copied.json()).toMatchObject({ type: 'failure', status: 400 });
	expect(dinnerRow(db, person.householdId, later)).toBeUndefined();
	expect(await post(`/menu/${later}?/move`, { to: addDays(today(), 5) })).toBe(404);
	// Their dish's name is free in this household, so it's a new dish here, not theirs.
	expect(await post(`/menu/${later}?/addDish`, { name: 'Secret stew', role: 'main' })).toBe(200);
	const ours = dinnerRow(db, person.householdId, later);
	expect(ours).toMatchObject({ type: 'cook' });
	const ourStew = db
		.prepare('select dish_id from dinner_dishes where dinner_id = ?')
		.pluck()
		.get(ours?.id) as number;
	expect(ourStew).not.toBe(stew);
	expect(
		db.prepare('select household_id, name from dishes where id = ?').get(ourStew)
	).toEqual({ household_id: person.householdId, name: 'Secret stew' });
	// Clearing a date clears only this household's dinner.
	expect(await post(`/menu/${later}?/clear`, { dinnerId: String(ours?.id) })).toBe(200);
	expect(await post(`/menu/${date}?/clear`, { dinnerId: String(ourPlans) })).toBe(200);
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

	expect(dinnerRow(db, other.householdId, date)).toEqual({
		id: theirs,
		type: 'cook',
		note: 'Secret plans',
		servings: 4
	});
	expect(dinnerDishes(db, theirs)).toEqual([{ name: 'Secret stew', role: 'main' }]);
	expect(dinnerRow(db, other.householdId, later)).toEqual({
		id: theirsLater,
		type: 'eat_out',
		note: 'Secret trip',
		servings: 4
	});
	expect(
		db
			.prepare('select count(*) from dinners where household_id = ?')
			.pluck()
			.get(person.householdId)
	).toBe(0);
});

test("says the year a past dinner was last made when it isn't this year", async ({
	page,
	db,
	person
}) => {
	const soup = addRecipe(db, person.householdId, { name: 'Soup' });
	const stew = addRecipe(db, person.householdId, { name: 'Stew' });
	const now = today();
	// More than a year ago, so in an earlier year whatever the date today.
	const longAgo = addDays(now, -400);
	addDinner(db, person.householdId, longAgo, { dishes: [[soup, 'main']] });
	addDinner(db, person.householdId, addDays(longAgo, -30), { dishes: [[stew, 'main']] });
	addDinner(db, person.householdId, addDays(now, -3), { dishes: [[stew, 'main']] });

	await open(page, `/menu/${addDays(now, 1)}`);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const groups = page.getByRole('dialog', { name: 'Copy a dinner' }).getByRole('listitem');
	await expect(groups.locator('.names')).toHaveText(['Stew', 'Soup']);
	await expect(groups.locator('.made')).toHaveText([
		`Made 2 times, last ${dateLabel(addDays(now, -3))}`,
		`Made ${dayLabel(longAgo)}, ${longAgo.slice(0, 4)}`
	]);

	// As that dinner's own page says.
	await open(page, `/menu/${longAgo}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		new RegExp(`^[A-Z][a-z]+day, ${monthDay(longAgo)}, ${longAgo.slice(0, 4)}$`)
	);
});

test('fits long dish and item names from an earlier menu pantry check on the grocery list', async ({
	page,
	db,
	person
}) => {
	// The pantry check is gone (design 6.8), but the lines its Need added stay on the list, as
	// Need left them. As long as the recipe editor allows, in single words that can't wrap at a
	// space.
	const longDish = 'N'.repeat(80);
	const longItem = 'Z'.repeat(80);
	const date = addDays(today(), 1);
	const needLine = (item: string, note: string) =>
		db
			.prepare(
				"insert into grocery_needs (household_id, item_id, quantity, status, note, created_at) values (?, ?, 1, 'to_order', ?, ?)"
			)
			.run(person.householdId, addItem(db, person.householdId, item), note, Date.now());
	needLine('Chicken', `1 lb for ${longDish} (${weekday(date)})`);
	needLine(longItem, `1 for Salad (${weekday(date)})`);

	// The note names the dish, and the other line is the long item.
	await page.goto('/groceries');
	await expect(page.getByText(`1 lb for ${longDish} (${weekday(date)})`)).toBeVisible();
	await expect(page.getByText(longItem, { exact: true })).toBeVisible();
	await expect(page.getByText(`1 for Salad (${weekday(date)})`)).toBeVisible();
	expect(await sideways(page), '/groceries').toBe(0);
});

test('refuses to clear or move a dinner someone moved onto the date after the page opened', async ({
	page,
	db,
	person
}) => {
	const salad = addRecipe(db, person.householdId, { name: 'Salad' });
	const roast = addRecipe(db, person.householdId, { name: 'Roast' });
	const date = addDays(today(), 1);
	const later = addDays(today(), 2);
	const saladId = addDinner(db, person.householdId, date, { dishes: [[salad, 'main']] });
	const roastId = addDinner(db, person.householdId, later, {
		note: "Grandma's birthday",
		servings: 6,
		dishes: [[roast, 'main']]
	});
	const note = page.getByLabel('Note', { exact: true });
	const onDate = () => dinnerRow(db, person.householdId, date)?.id;

	// Clear, after someone moved the birthday dinner onto this date.
	await open(page, `/menu/${date}`);
	await expect(dishLinks(page)).toHaveText(['Salad']);
	swap(db, roastId, saladId);
	await pickAction(page, 'Clear');
	await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
	await expect(page.getByRole('alert')).toHaveText(CHANGED);
	await expect(page.getByRole('alert')).toBeFocused();
	// The page shows the dinner that's there now.
	await expect(dishLinks(page)).toHaveText(['Roast']);
	await expect(note).toHaveValue("Grandma's birthday");
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('6');
	expect(onDate()).toBe(roastId);
	expect(dinnerRow(db, person.householdId, later)?.id).toBe(saladId);

	// Move, after someone moved the salad back.
	swap(db, saladId, roastId);
	const away = addDays(today(), 5);
	await moveButton(page).click();
	const sheet = page.getByRole('dialog', { name: 'Move to another date' });
	await sheet.getByLabel('New date').fill(away);
	await sheet.getByRole('button', { name: `Move to ${dayLabel(away)}` }).click();
	await expect(sheet.getByRole('alert')).toHaveText(CHANGED);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(dishLinks(page)).toHaveText(['Salad']);
	await expect(note).toHaveValue('');
	expect(onDate()).toBe(saladId);
	expect(dinnerRow(db, person.householdId, away)).toBeUndefined();

	// Now that the page shows the dinner on the date, Clear clears it.
	await pickAction(page, 'Clear');
	await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeFocused();
	expect(onDate()).toBeUndefined();
	expect(dinnerRow(db, person.householdId, later)?.id).toBe(roastId);
});

test("refuses to switch, copy onto or save a dinner the page didn't show", async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const salad = addRecipe(db, person.householdId, { name: 'Salad' });
	const roast = addRecipe(db, person.householdId, { name: 'Roast' });
	addDinner(db, person.householdId, addDays(today(), -1), { dishes: [[tacos, 'main']] });
	const date = addDays(today(), 1);
	const later = addDays(today(), 2);
	const empty = addDays(today(), 3);
	const saladId = addDinner(db, person.householdId, date, { dishes: [[salad, 'main']] });
	const roastId = addDinner(db, person.householdId, later, {
		note: "Grandma's birthday",
		servings: 6,
		dishes: [[roast, 'main']]
	});
	const note = page.getByLabel('Note', { exact: true });

	// A type picked on a page showing the date as not planned, after someone planned it.
	await open(page, `/menu/${empty}`);
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeVisible();
	addDinner(db, person.householdId, empty, { type: 'eat_out', note: 'Pizza' });
	await typeButton(page, 'Bringing a dish').click();
	await expect(page.getByRole('alert')).toHaveText(CHANGED);
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(note).toHaveValue('Pizza');
	expect(dinnerRow(db, person.householdId, empty)).toMatchObject({ type: 'eat_out' });

	// Switching to Eating out, after someone moved the birthday dinner onto this date.
	await open(page, `/menu/${date}`);
	await expect(dishLinks(page)).toHaveText(['Salad']);
	swap(db, roastId, saladId);
	await typeButton(page, 'Eating out').click();
	await page
		.getByRole('dialog', { name: 'Switch to Eating out?' })
		.getByRole('button', { name: 'Switch to Eating out' })
		.click();
	await expect(page.getByRole('alert')).toHaveText(CHANGED);
	await expect(dishLinks(page)).toHaveText(['Roast']);
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ id: roastId, type: 'cook' });
	expect(dinnerDishes(db, roastId)).toEqual([{ name: 'Roast', role: 'main' }]);

	// Copying over its dishes, after someone moved the salad back.
	swap(db, saladId, roastId);
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	await sheet.getByRole('button', { name: /^Chicken tacos/ }).click();
	await expect(sheet).toContainText('Replace the dish on this dinner with Chicken tacos?');
	await sheet.getByRole('button', { name: 'Replace dishes' }).click();
	await expect(sheet.getByRole('alert')).toHaveText(CHANGED);
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(dishLinks(page)).toHaveText(['Salad']);
	expect(dinnerDishes(db, saladId)).toEqual([{ name: 'Salad', role: 'main' }]);
	expect(dinnerDishes(db, roastId)).toEqual([{ name: 'Roast', role: 'main' }]);

	// Saving a note, after someone moved the birthday dinner on again. The form then shows that
	// dinner's own note, so it isn't replaced unseen, and the notice says where the salad went,
	// with the note typed for it (MEA-256).
	swap(db, roastId, saladId);
	await note.fill('Bring candles');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('alert')).toHaveText(movedTo(later));
	await expect(dishLinks(page)).toHaveText(['Roast']);
	await expect(note).toHaveValue("Grandma's birthday");
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		id: roastId,
		note: "Grandma's birthday"
	});
	expect(dinnerRow(db, person.householdId, later)).toMatchObject({ id: saladId, note: null });
	// Typed again and saved, it goes to the dinner the page shows now.
	await note.fill('Bring candles');
	await saveToWeek(page, date);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		id: roastId,
		note: 'Bring candles',
		servings: 6
	});
});

test('keeps what was typed when coming back to the app finds the dinner cleared or switched', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { type: 'going', servings: 5 });
	const note = page.getByLabel('Note', { exact: true });

	// Someone else clears the dinner while a note is half typed and the app is in the background.
	await open(page, `/menu/${date}`);
	await note.fill("Grandma's house, bring dessert");
	db.prepare('delete from dinners where id = ?').run(dinnerId);
	await comeBack(page);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveText(CLEARED);
	await expect(note).toHaveValue("Grandma's house, bring dessert");
	await expect(page.getByLabel('Servings', { exact: true })).toHaveValue('5');
	// It stays on the day to say so (MEA-15 decides where it goes), with focus back on Save
	// (MEA-320).
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('status')).toHaveText(
		'Someone had cleared or moved this dinner, so it was planned again with what you saved.'
	);
	await expect(page.getByRole('button', { name: 'Save' })).toBeFocused();
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		type: 'going',
		note: "Grandma's house, bring dessert",
		servings: 5
	});

	// Someone else switches it to Eating out while a dish name is half typed.
	await dishField(page).fill('Grilled corn with lime butter');
	db.prepare("update dinners set type = 'eat_out' where household_id = ? and date = ?").run(
		person.householdId,
		date
	);
	await comeBack(page);
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveText(
		"Grilled corn with lime butter wasn't added. Switch to Cooking at home or Bringing a dish to add dishes."
	);
});

test('shows a dinner swapped onto the date, and takes what was typed to where the other went (MEA-256)', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const next = addDays(today(), 2);
	const salad = addDinner(db, person.householdId, date, { note: 'Salad night', servings: 2 });
	const birthday = addDinner(db, person.householdId, next, {
		note: "Grandma's birthday",
		servings: 6
	});
	const note = page.getByLabel('Note', { exact: true });
	const servings = page.getByLabel('Servings', { exact: true });

	await open(page, `/menu/${date}`);
	await note.fill('Salad needs dressing');
	// Someone else moves the birthday dinner onto this date while the app is in the background.
	swap(db, birthday, salad);
	await comeBack(page);

	// The form shows the birthday dinner, so its note isn't replaced unseen.
	await expect(page.getByRole('alert')).toHaveText(movedTo(next));
	await expect(note).toHaveValue("Grandma's birthday");
	await expect(servings).toHaveValue('6');

	// Open takes what was typed to the salad, on its new date, unsaved.
	await openMoved(page, next).click();
	await expect(page).toHaveURL(new RegExp(`/menu/${next}$`));
	await expect(note).toHaveValue('Salad needs dressing');
	await expect(servings).toHaveValue('2');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		id: birthday,
		note: "Grandma's birthday"
	});
	expect(dinnerRow(db, person.householdId, next)).toMatchObject({ id: salad, note: 'Salad night' });
	await saveToWeek(page, next);
	expect(dinnerRow(db, person.householdId, next)).toMatchObject({
		id: salad,
		note: 'Salad needs dressing'
	});
});

test('drops the "save to plan it again" notice once another dinner is planned, or nothing is left to save', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const note = page.getByLabel('Note', { exact: true });

	// Cleared, then planned again by someone else before the held note is saved.
	let thai = addDinner(db, person.householdId, date, { type: 'eat_out', note: 'Thai place' });
	await open(page, `/menu/${date}`);
	await note.fill('Thai place, table at 7');
	db.prepare('delete from dinners where id = ?').run(thai);
	await comeBack(page);
	await expect(page.getByRole('alert')).toHaveText(CLEARED);
	addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Chili from Sunday' });
	await comeBack(page);
	await expect(page.getByRole('alert')).toHaveText(
		'Someone put another dinner on this date, so your note wasn\'t saved: "Thai place, table at 7"'
	);
	await expect(typeButton(page, 'Leftovers')).toHaveAttribute('aria-pressed', 'true');
	await expect(note).toHaveValue('Chili from Sunday');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ note: 'Chili from Sunday' });

	// Cleared, then the note put back as it was saved: nothing is left to save, so the held
	// form and its notice go at the next reload.
	db.prepare('delete from dinners where household_id = ? and date = ?').run(
		person.householdId,
		date
	);
	thai = addDinner(db, person.householdId, date, { type: 'eat_out', note: 'Thai place' });
	await open(page, `/menu/${date}`);
	await note.fill('Thai place, table at 7');
	db.prepare('delete from dinners where id = ?').run(thai);
	await comeBack(page);
	await expect(page.getByRole('alert')).toHaveText(CLEARED);
	await note.fill('Thai place');
	await comeBack(page);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
});

test("lets what was typed go after the page's own Clear or switch to Eating out", async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Taco night' });
	const note = page.getByLabel('Note', { exact: true });

	await open(page, `/menu/${date}`);
	await note.fill('Taco night with the neighbors');
	await pickAction(page, 'Clear');
	await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeFocused();
	await expect(note).toHaveValue('');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

	await dishField(page).fill('Grilled corn');
	await typeButton(page, 'Eating out').click();
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ type: 'eat_out', note: null });
});

test('saves an unplanned day as Cooking at home, only when Save is tapped', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const note = page.getByLabel('Note', { exact: true });

	// Opening it, and leaving it untouched, saves nothing.
	await open(page, `/menu/${date}`);
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(day(page, date)).toContainText('Not planned');
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

	await day(page, date).click();
	await note.fill('Grill outside');
	await page.getByRole('button', { name: 'More servings' }).click();
	await saveToWeek(page, date);
	await expect(day(page, date).locator('.note')).toHaveText('Grill outside');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		type: 'cook',
		note: 'Grill outside',
		servings: 5
	});
});

test('asks before leaving an unplanned day with something typed', async ({ page, db, person }) => {
	const date = addDays(today(), 1);
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});

	await open(page, `/menu/${date}`);
	await page.getByLabel('Note', { exact: true }).fill('Grill outside');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect.poll(() => questions).toEqual([LEAVE]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
	expect(dinnerRow(db, person.householdId, date)).toBeUndefined();
});

test("names an Eating out dinner's restaurant, shown on the week and kept after a reload", async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const restaurant = page.getByLabel('Restaurant', { exact: true });
	const note = page.getByLabel('Note', { exact: true });
	// On the week, the restaurant leads the dinner, or Eating out when it has none (MEA-284).
	const restaurantOnWeek = day(page, date).locator('.lead');

	// Only Eating out has one.
	await open(page, `/menu/${date}`);
	await expect(restaurant).toHaveCount(0);
	await typeButton(page, 'Eating out').click();
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(restaurant).toHaveValue('');
	await expect(restaurant).toHaveAttribute('placeholder', 'Where to go');
	await expect(restaurant).toHaveAttribute('maxlength', '80');
	await restaurant.fill('  Thai   Garden ');
	await note.fill('Table for 4 at 7');
	await saveToWeek(page, date);
	await expect(day(page, date).locator('.more')).toHaveText(['Eating out']);
	await expect(restaurantOnWeek).toHaveText('Thai Garden');
	await expect(day(page, date).locator('.note')).toHaveText('Table for 4 at 7');
	expect(dinnerRows(db, person.householdId, date)).toMatchObject([
		{ type: 'eat_out', restaurant: 'Thai Garden', note: 'Table for 4 at 7' }
	]);

	// It's on the dinner's page, after a reload too, and changes with Save.
	await day(page, date).click();
	await expect(restaurant).toHaveValue('Thai Garden');
	await page.reload();
	await expect(page.locator('html[data-started]')).toBeAttached();
	await expect(restaurant).toHaveValue('Thai Garden');
	await restaurant.fill('Olive Garden');
	await saveToWeek(page, date);
	await expect(restaurantOnWeek).toHaveText('Olive Garden');

	// Leaving with it changed and not saved asks first.
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		void dialog.dismiss();
	});
	await day(page, date).click();
	await restaurant.fill('Taco Bar');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect.poll(() => questions).toEqual([LEAVE]);
	await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));

	// Another type takes it off the dinner, keeping the note.
	await restaurant.fill('Olive Garden');
	await typeButton(page, 'Cooking at home').click();
	await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
	await expect(restaurant).toHaveCount(0);
	await expect
		.poll(() => dinnerRows(db, person.householdId, date))
		.toMatchObject([{ type: 'cook', restaurant: null, note: 'Table for 4 at 7' }]);
	await typeButton(page, 'Eating out').click();
	await expect(restaurant).toHaveValue('');
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(restaurantOnWeek).toHaveText('Eating out');
	await expect(day(page, date).locator('.more')).toHaveCount(0);
	expect(questions).toEqual([LEAVE]);
});

test('keeps what was typed on an unplanned day when a dish or a copy plans it', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	addDinner(db, person.householdId, addDays(today(), -1), { dishes: [[tacos, 'main']] });
	const note = page.getByLabel('Note', { exact: true });
	const servings = page.getByLabel('Servings', { exact: true });

	// Adding a dish plans the day with the dish alone; the note and servings wait for Save.
	const dished = addDays(today(), 1);
	await open(page, `/menu/${dished}`);
	await note.fill('Grill outside');
	await servings.fill('6');
	await addDish(page, 'Grilled corn', 'new');
	await expect(dishLinks(page)).toHaveText(['Grilled corn']);
	await expect(note).toHaveValue('Grill outside');
	await expect(servings).toHaveValue('6');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, dished)).toMatchObject({ note: null, servings: 4 });
	await saveToWeek(page, dished);
	expect(dinnerRow(db, person.householdId, dished)).toMatchObject({
		type: 'cook',
		note: 'Grill outside',
		servings: 6
	});

	// Copying a dinner does the same.
	const copied = addDays(today(), 2);
	await open(page, `/menu/${copied}`);
	await note.fill('Taco night');
	await page.getByRole('button', { name: 'Copy a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Copy a dinner' });
	await sheet.getByRole('button', { name: /^Chicken tacos/ }).click();
	await expect(sheet).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(note).toHaveValue('Taco night');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, copied)).toMatchObject({ note: null });
	await saveToWeek(page, copied);
	expect(dinnerRow(db, person.householdId, copied)).toMatchObject({ note: 'Taco night' });
});

// On a slow connection, the change that plans an unplanned day can still be on its way when the
// next one is made (MEA-128).

test('adds a dish picked while the type planning the day is on its way, and asks before a switch would take one off', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Potato salad' });
	const note = page.getByLabel('Note', { exact: true });
	const adds = countAdds(page);

	// The type planned the day, and its answer hasn't come when the dish is picked.
	const date = addDays(today(), 1);
	await open(page, `/menu/${date}`);
	const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
	await note.fill('Bring the big bowl');
	await typeButton(page, 'Bringing a dish').click();
	await expect.poll(() => dinnerRow(db, person.householdId, date)?.type).toBe('going');
	await dishField(page).fill('pot');
	await page.getByRole('option', { name: 'Potato salad', exact: true }).tap();
	typeAnswered();
	await expect(dishLinks(page)).toHaveText(['Potato salad']);
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishField(page)).toHaveValue('');
	await expect(note).toHaveValue('Bring the big bowl');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(adds()).toBe(1);
	const going = dinnerRow(db, person.householdId, date);
	expect(dinnerRows(db, person.householdId, date)).toHaveLength(1);
	expect(going).toMatchObject({ type: 'going', note: null });
	expect(dinnerDishes(db, going?.id ?? 0)).toEqual([{ name: 'Potato salad', role: 'main' }]);
	await saveToWeek(page, date);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({ note: 'Bring the big bowl' });

	// Eating out, tapped while the dish planning the day is on its way, asks first once the dish
	// shows, as it would have if tapped then.
	const dished = addDays(today(), 2);
	await open(page, `/menu/${dished}`);
	const dishAnswered = await holdAnswers(page, (url) => url.search === '?/addDish');
	await dishField(page).fill('pot');
	await page.getByRole('option', { name: 'Potato salad', exact: true }).tap();
	await expect.poll(() => dinnerRow(db, person.householdId, dished)?.type).toBe('cook');
	await typeButton(page, 'Eating out').click();
	dishAnswered();
	const sheet = page.getByRole('dialog', { name: 'Switch to Eating out?' });
	await expect(sheet).toContainText('this takes Potato salad off this dinner');
	await sheet.getByRole('button', { name: 'Switch to Eating out' }).click();
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(dishSection(page)).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
	const eatingOut = dinnerRow(db, person.householdId, dished);
	expect(dinnerRows(db, person.householdId, dished)).toHaveLength(1);
	expect(eatingOut).toMatchObject({ type: 'eat_out' });
	expect(dinnerDishes(db, eatingOut?.id ?? 0)).toEqual([]);
});

test('saves to the dinner that a type tapped just before Save planned, and saves nothing when the type is refused', async ({
	page,
	db,
	person
}) => {
	const note = page.getByLabel('Note', { exact: true });
	const date = addDays(today(), 1);
	await open(page, `/menu/${date}`);
	const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
	await note.fill('Bring the big bowl');
	await typeButton(page, 'Bringing a dish').click();
	await expect.poll(() => dinnerRow(db, person.householdId, date)?.type).toBe('going');
	await page.getByRole('button', { name: 'Save' }).click();
	typeAnswered();

	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	await expect(day(page, date).getByRole('status')).toHaveText('Saved');
	expect(dinnerRows(db, person.householdId, date)).toEqual([
		expect.objectContaining({ type: 'going', note: 'Bring the big bowl' })
	]);

	// Someone planned the day after the page opened, so the type is refused. Save, tapped while
	// it was on its way, isn't sent, and the page says why, with the note typed to copy.
	const taken = addDays(today(), 2);
	await open(page, `/menu/${taken}`);
	addDinner(db, person.householdId, taken, { type: 'eat_out', note: 'Pizza' });
	const refusalAnswered = await holdAnswers(page, (url) => url.search === '?/type');
	await note.fill('Bring the big bowl');
	await typeButton(page, 'Bringing a dish').click();
	await page.getByRole('button', { name: 'Save' }).click();
	refusalAnswered();

	await expect(page.getByRole('alert')).toHaveText([
		'Someone put another dinner on this date, so your note wasn\'t saved: "Bring the big bowl"',
		CHANGED
	]);
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(note).toHaveValue('Pizza');
	await expect(page).toHaveURL(new RegExp(`/menu/${taken}$`));
	expect(dinnerRows(db, person.householdId, taken)).toEqual([
		expect.objectContaining({ type: 'eat_out', note: 'Pizza' })
	]);
});

test('keeps what was typed when the page reloads while its own change is on its way', async ({
	page,
	db,
	person
}) => {
	const date = addDays(today(), 1);
	const note = page.getByLabel('Note', { exact: true });
	await open(page, `/menu/${date}`);
	const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
	await note.fill('Chili from Sunday');
	await typeButton(page, 'Leftovers').click();
	await expect.poll(() => dinnerRow(db, person.householdId, date)?.type).toBe('leftovers');

	// Coming back to the app reloads the page, which shows the day planned, before the answer.
	// Leftovers is filled in from the tap (MEA-145), so the date's Move button shows the reload.
	await comeBack(page);
	await expect(moveButton(page)).toBeVisible();
	await expect(typeButton(page, 'Leftovers')).toHaveAttribute('aria-pressed', 'true');
	await expect(note).toHaveValue('Chili from Sunday');
	await expect(page.getByRole('alert')).toHaveCount(0);

	const reloaded = page.waitForResponse((response) => response.url().includes('/__data.json'));
	typeAnswered();
	await reloaded;
	await expect(note).toHaveValue('Chili from Sunday');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await saveToWeek(page, date);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		type: 'leftovers',
		note: 'Chili from Sunday'
	});
});

// A phone can drop the app in the background to free memory, and coming back loads the page
// again. What was typed in a dinner's details and dish field and not saved comes back, and also
// when Back or Forward returns to the page (design 7, Dinner; MEA-202, MEA-240).
test.describe('keeping what was typed when the page loads again or is returned to', () => {
	// A dropped app hears nothing more once it's hidden, so a page marked dropped isn't told it's
	// hidden again or being left as it reloads. Added before the page's own scripts, so it comes
	// before their listeners.
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			for (const type of ['visibilitychange', 'beforeunload']) {
				addEventListener(
					type,
					(event) => {
						if ('dropped' in document.documentElement.dataset) event.stopImmediatePropagation();
					},
					{ capture: true }
				);
			}
		});
	});

	/**
	 * The phone drops the app in the background, after telling the page it's hidden as when
	 * switching apps, and coming back loads the page again in the same tab, with the tab's history
	 * and session storage.
	 */
	async function dropAndComeBack(page: Page) {
		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
			document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
			document.documentElement.dataset.dropped = '';
		});
		await page.reload();
		await expect(page.locator('html[data-started]')).toBeAttached();
	}

	test("brings back each dinner's typed fields when the phone drops the app (MEA-202)", async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const kidsId = addDinner(db, person.householdId, date, { note: 'Early', servings: 4 });
		const adultsId = addDinner(db, person.householdId, date, {
			type: 'eat_out',
			restaurantName: 'Thai Garden',
			note: 'After bedtime'
		});
		labelDinner(db, kidsId, 'Kids');
		labelDinner(db, adultsId, 'Adults');
		const kids = page.getByRole('region', { name: 'Kids' });
		const adults = page.getByRole('region', { name: 'Adults' });

		await open(page, `/menu/${date}`);
		await kids.getByLabel('Servings', { exact: true }).fill('3');
		await kids.getByLabel('Note', { exact: true }).fill('Early, with mac and cheese');
		await adults.getByLabel('Label', { exact: true }).fill('Grown-ups');
		await adults.getByLabel('Restaurant', { exact: true }).fill('Olive Garden');
		await adults.getByLabel('Note', { exact: true }).fill('After bedtime, table at 8');
		await dropAndComeBack(page);

		await expect(kids.getByLabel('Servings', { exact: true })).toHaveValue('3');
		await expect(kids.getByLabel('Note', { exact: true })).toHaveValue(
			'Early, with mac and cheese'
		);
		await expect(kids.getByLabel('Label', { exact: true })).toHaveValue('Kids');
		await expect(adults.getByLabel('Label', { exact: true })).toHaveValue('Grown-ups');
		await expect(adults.getByLabel('Restaurant', { exact: true })).toHaveValue('Olive Garden');
		await expect(adults.getByLabel('Note', { exact: true })).toHaveValue(
			'After bedtime, table at 8'
		);
		expect(dinnerRows(db, person.householdId, date)).toEqual([
			{ id: kidsId, label: 'Kids', type: 'cook', restaurant: null, note: 'Early' },
			{
				id: adultsId,
				label: 'Adults',
				type: 'eat_out',
				restaurant: 'Thai Garden',
				note: 'After bedtime'
			}
		]);
	});

	test('shows a field saved before the app was dropped as saved, and still asks about the rest (MEA-202)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		addDinner(db, person.householdId, date, { note: 'Taco night', servings: 4 });
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.dismiss();
		});
		const note = page.getByLabel('Note', { exact: true });
		const servings = page.getByLabel('Servings', { exact: true });

		// The note is saved, and the servings typed while the save is on its way stay, unsaved.
		await open(page, `/menu/${date}`);
		const saveAnswered = await holdAnswers(page, (url) => url.search === '?/details');
		await note.fill('Taco night at 6');
		await page.getByRole('button', { name: 'Save' }).click();
		await expect.poll(() => dinnerRow(db, person.householdId, date)?.note).toBe('Taco night at 6');
		await servings.fill('6');
		saveAnswered();
		await expect.poll(() => questions).toEqual([LEAVE]);
		await expect(page.getByRole('status')).toHaveText('Saved');

		// Someone else changes the note before the app is dropped.
		db.prepare('update dinners set note = ? where household_id = ? and date = ?').run(
			'Taco night at 7',
			person.householdId,
			date
		);
		await dropAndComeBack(page);
		await expect(servings).toHaveValue('6');
		await expect(note).toHaveValue('Taco night at 7');
		await page.getByRole('link', { name: /^‹ Week of/ }).click();
		await expect.poll(() => questions).toEqual([LEAVE, LEAVE]);
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({
			note: 'Taco night at 7',
			servings: 4
		});
	});

	test('brings back what was typed on a day with no dinner, also once a dish plans it (MEA-202)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.dismiss();
		});
		const note = page.getByLabel('Note', { exact: true });
		const servings = page.getByLabel('Servings', { exact: true });

		await open(page, `/menu/${date}`);
		await note.fill('Grill outside');
		await dropAndComeBack(page);
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(note).toHaveValue('Grill outside');

		// The dish plans the day, so the form, with what's typed in it, is now for that dinner.
		await addDish(page, 'Grilled corn', 'new');
		await servings.fill('6');
		await dropAndComeBack(page);
		await expect(dishLinks(page)).toHaveText(['Grilled corn']);
		await expect(note).toHaveValue('Grill outside');
		await expect(servings).toHaveValue('6');
		await page.getByRole('link', { name: /^‹ Week of/ }).click();
		await expect.poll(() => questions).toEqual([LEAVE]);
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({ note: null, servings: 4 });
	});

	test('brings back a dish name typed and not added, but not one on its way (MEA-240)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night' });
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.dismiss();
		});

		await open(page, `/menu/${date}`);
		await dishField(page).fill('Guacamole');
		await dropAndComeBack(page);
		await expect(dishField(page)).toHaveValue('Guacamole');
		// Still not added, so leaving asks about it.
		await page.getByRole('link', { name: /^‹ Week of/ }).click();
		await expect.poll(() => questions).toEqual([leaveDish('Guacamole')]);
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		expect(dinnerDishes(db, dinnerId)).toEqual([]);

		// A dish on its way to the dinner when the app is dropped is on the dinner after, not back
		// in the field.
		const addAnswered = await holdAnswers(page, (url) => url.search === '?/addDish');
		await addButton(page).click();
		await expect
			.poll(() => dinnerDishes(db, dinnerId))
			.toEqual([{ name: 'Guacamole', role: 'main' }]);
		await dropAndComeBack(page);
		// The reload dropped the request, so its held answer goes nowhere.
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		addAnswered();
		await expect(dishLinks(page)).toHaveText(['Guacamole']);
		await expect(dishField(page)).toHaveValue('');
	});

	test('brings back a dish name typed on a day with no dinner, also once a type plans it (MEA-240)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const bringing = typeButton(page, 'Bringing a dish');

		await open(page, `/menu/${date}`);
		await dishField(page).fill('Corn salad');
		await dropAndComeBack(page);
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(dishField(page)).toHaveValue('Corn salad');

		// The type plans the day, so the dish field, with the name in it, is now that dinner's.
		await bringing.click();
		await expect(bringing).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByText('Not planned yet.')).toHaveCount(0);
		await dropAndComeBack(page);
		await expect(bringing).toHaveAttribute('aria-pressed', 'true');
		await expect(dishField(page)).toHaveValue('Corn salad');
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({ type: 'going' });
	});

	test('brings back what was typed when Back or Forward returns, and still asks before leaving (MEA-240)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night' });
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.accept();
		});
		const note = page.getByLabel('Note', { exact: true });
		const week = new RegExp(`/menu\\?week=${sundayOf(date)}$`);
		const asked = leaveDish('Guacamole');

		await open(page, `/menu?week=${sundayOf(date)}`);
		await day(page, date).click();
		await note.fill('Taco night at 6');
		await dishField(page).fill('Guacamole');
		await page.goBack();
		await expect.poll(() => questions).toEqual([asked]);
		// The week shows, so the day's page is gone.
		await expect(day(page, date)).toBeVisible();
		await page.goForward();
		await expect(note).toHaveValue('Taco night at 6');
		await expect(dishField(page)).toHaveValue('Guacamole');

		// Still not saved, so leaving asks again.
		await page.getByRole('link', { name: /^‹ Week of/ }).click();
		await expect.poll(() => questions).toEqual([asked, asked]);
		await expect(page).toHaveURL(week);

		// Opened again from the week, the day shows what's saved, so leaving doesn't ask.
		await day(page, date).click();
		await expect(note).toHaveValue('Taco night');
		await expect(dishField(page)).toHaveValue('');
		await page.getByRole('link', { name: /^‹ Week of/ }).click();
		await expect(page).toHaveURL(week);
		expect(questions).toEqual([asked, asked]);
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({ note: 'Taco night' });
		expect(dinnerDishes(db, dinnerId)).toEqual([]);
	});

	// Someone else changed the dinner while the app was dropped (MEA-256).

	test('keeps what was typed for a dinner someone cleared, for Save to plan it again (MEA-256)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const dinnerId = addDinner(db, person.householdId, date, {
			type: 'going',
			note: 'Potluck',
			servings: 5
		});
		const note = page.getByLabel('Note', { exact: true });
		const servings = page.getByLabel('Servings', { exact: true });

		await open(page, `/menu/${date}`);
		await note.fill('Potluck, bring the big bowl');
		await servings.fill('6');
		await dishField(page).fill('Corn salad');
		db.prepare('delete from dinners where id = ?').run(dinnerId);
		await dropAndComeBack(page);

		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(page.getByRole('alert')).toHaveText(CLEARED);
		await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
		await expect(note).toHaveValue('Potluck, bring the big bowl');
		await expect(servings).toHaveValue('6');
		await expect(dishField(page)).toHaveValue('Corn salad');
		expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

		// Coming back again plans nothing, and still keeps it.
		await dropAndComeBack(page);
		await expect(page.getByRole('alert')).toHaveText(CLEARED);
		await expect(note).toHaveValue('Potluck, bring the big bowl');
		await expect(dishField(page)).toHaveValue('Corn salad');
		expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

		// Save plans it again with what was typed, and stays to say so.
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('status')).toHaveText(
			'Someone had cleared or moved this dinner, so it was planned again with what you saved.'
		);
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({
			type: 'going',
			note: 'Potluck, bring the big bowl',
			servings: 6
		});
	});

	test('takes what was typed for a dinner someone moved to its new date with Open, saving nothing until Save (MEA-256)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const later = addDays(today(), 3);
		const dinnerId = addDinner(db, person.householdId, date, { note: 'Taco night', servings: 4 });
		const note = page.getByLabel('Note', { exact: true });
		const servings = page.getByLabel('Servings', { exact: true });
		const finds = countFinds(page);

		await open(page, `/menu/${date}`);
		await note.fill('Taco night at 6');
		await servings.fill('5');
		await dishField(page).fill('Guacamole');
		db.prepare('update dinners set date = ? where id = ?').run(later, dinnerId);
		await dropAndComeBack(page);

		// The day it was on has nothing typed in its form, which would plan it again.
		await expect(page.getByRole('alert')).toHaveText(movedTo(later));
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(note).toHaveValue('');
		await expect(dishField(page)).toHaveValue('');
		expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

		// Coming back again still says where it went.
		await dropAndComeBack(page);
		await expect(page.getByRole('alert')).toHaveText(movedTo(later));

		await openMoved(page, later).click();
		await expect(page).toHaveURL(new RegExp(`/menu/${later}$`));
		await expect(note).toHaveValue('Taco night at 6');
		await expect(servings).toHaveValue('5');
		await expect(dishField(page)).toHaveValue('Guacamole');
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(dinnerRow(db, person.householdId, later)).toMatchObject({
			id: dinnerId,
			note: 'Taco night',
			servings: 4
		});
		expect(dinnerDishes(db, dinnerId)).toEqual([]);

		// It's that dinner's typing now: kept when the app is dropped again, and added and saved.
		await dropAndComeBack(page);
		await expect(note).toHaveValue('Taco night at 6');
		await expect(dishField(page)).toHaveValue('Guacamole');
		await addButton(page).click();
		await expect(dishLinks(page)).toHaveText(['Guacamole']);
		await saveToWeek(page, later);
		expect(dinnerRow(db, person.householdId, later)).toMatchObject({
			id: dinnerId,
			note: 'Taco night at 6',
			servings: 5
		});
		expect(dinnerRow(db, person.householdId, date)).toBeUndefined();

		// Back to each day after the save brings nothing older back over what's saved.
		const found = finds();
		await page.goBack();
		await expect(page).toHaveURL(new RegExp(`/menu/${later}$`));
		await expect(note).toHaveValue('Taco night at 6');
		await expect(dishField(page)).toHaveValue('');
		await page.goBack();
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await comeBack(page);
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(finds()).toBe(found);
	});

	test('names a dish typed for a dinner someone switched to Eating out, to copy (MEA-256)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const dinnerId = addDinner(db, person.householdId, date, { note: 'Grill night' });
		const note = page.getByLabel('Note', { exact: true });

		await open(page, `/menu/${date}`);
		await note.fill('Grill night at 7');
		await dishField(page).fill('Grilled corn with lime butter');
		db.prepare("update dinners set type = 'eat_out' where id = ?").run(dinnerId);
		await dropAndComeBack(page);

		await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
		await expect(dishSection(page)).toHaveCount(0);
		await expect(page.getByRole('alert')).toHaveText(
			"Grilled corn with lime butter wasn't added. Switch to Cooking at home or Bringing a dish to add dishes."
		);
		await expect(note).toHaveValue('Grill night at 7');
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({
			type: 'eat_out',
			note: 'Grill night'
		});
		expect(dinnerDishes(db, dinnerId)).toEqual([]);
	});

	test("keeps each dinner's typing with it, never another dinner's, when someone clears or moves them (MEA-256)", async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const later = addDays(today(), 3);
		const kidsId = addDinner(db, person.householdId, date, { note: 'Early' });
		const adultsId = addDinner(db, person.householdId, date, { note: 'Late' });
		labelDinner(db, kidsId, 'Kids');
		labelDinner(db, adultsId, 'Adults');
		const birthdayId = addDinner(db, person.householdId, later, { note: "Grandma's birthday" });
		const kids = page.getByRole('region', { name: 'Kids' });
		const adults = page.getByRole('region', { name: 'Adults' });
		const kidsNote = kids.getByLabel('Note', { exact: true });
		const adultsNote = adults.getByLabel('Note', { exact: true });
		const note = page.getByLabel('Note', { exact: true });
		page.on('dialog', (dialog) => void dialog.accept());

		// Both are moved, swapping with the birthday dinner, before Back goes to the week (so
		// hovering the day there loads it as it is now). Forward finds the birthday dinner on the
		// day, as it's saved, and Open takes each dinner's typing to it.
		await open(page, `/menu?week=${sundayOf(date)}`);
		await day(page, date).click();
		await kidsNote.fill('Early, mac and cheese');
		await adultsNote.fill('Late, steak');
		const setDate = db.prepare('update dinners set date = ? where id = ?');
		setDate.run(later, kidsId);
		setDate.run(later, adultsId);
		setDate.run(date, birthdayId);
		await page.goBack();
		await expect(day(page, date)).toBeVisible();
		await page.goForward();
		await expect(page.getByRole('alert')).toHaveText(movedTo(later, 2));
		await expect(note).toHaveValue("Grandma's birthday");
		await openMoved(page, later).click();
		await expect(page).toHaveURL(new RegExp(`/menu/${later}$`));
		await expect(kidsNote).toHaveValue('Early, mac and cheese');
		await expect(adultsNote).toHaveValue('Late, steak');
		expect(dinnerRows(db, person.householdId, later).map((row) => row.note)).toEqual([
			'Early',
			'Late'
		]);

		// Someone clears the kids' dinner while the app is dropped. Its note is in the notice,
		// and the adults' stays with theirs, the date's only dinner now.
		db.prepare('delete from dinners where id = ?').run(kidsId);
		db.prepare('update dinners set label = null where id = ?').run(adultsId);
		await dropAndComeBack(page);
		await expect(page.getByRole('alert')).toHaveText(
			'Someone cleared this dinner, so your note wasn\'t saved: "Early, mac and cheese"'
		);
		await expect(note).toHaveValue('Late, steak');
		expect(dinnerRows(db, person.householdId, later)).toEqual([
			{ id: adultsId, label: null, type: 'cook', restaurant: null, note: 'Late' }
		]);
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({
			id: birthdayId,
			note: "Grandma's birthday"
		});
	});

	test("says nothing of the page's own Clear or Move, also when the app was dropped meanwhile (MEA-256)", async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const later = addDays(today(), 3);
		addDinner(db, person.householdId, date, { note: 'Taco night' });
		const note = page.getByLabel('Note', { exact: true });
		const finds = countFinds(page);
		page.on('dialog', (dialog) => void dialog.accept());

		// Clear, on its way when the phone drops the app.
		await open(page, `/menu/${date}`);
		await note.fill('Taco night with the neighbors');
		const clearAnswered = await holdAnswers(page, (url) => url.search === '?/clear');
		await pickAction(page, 'Clear');
		await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
		await expect.poll(() => dinnerRow(db, person.householdId, date)).toBeUndefined();
		await dropAndComeBack(page);
		// The reload dropped the request, so its held answer goes nowhere.
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		clearAnswered();
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(note).toHaveValue('');
		await comeBack(page);
		await expect(page.getByRole('alert')).toHaveCount(0);

		// Move, then Back to the day it left: it's the person's own move, and they agreed to
		// leave what was typed.
		addDinner(db, person.householdId, date, { note: 'Pizza night' });
		await open(page, `/menu/${date}`);
		await note.fill('Pizza night at 7');
		await moveButton(page).click();
		const sheet = page.getByRole('dialog', { name: 'Move to another date' });
		await sheet.getByLabel('New date').fill(later);
		await sheet.getByRole('button', { name: `Move to ${dayLabel(later)}` }).click();
		await expect(page).toHaveURL(new RegExp(`/menu/${later}$`));
		await page.goBack();
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		await expect(page.getByText('Not planned yet.')).toBeVisible();
		await expect(note).toHaveValue('');
		await comeBack(page);
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(finds()).toBe(0);
		expect(dinnerRow(db, person.householdId, later)).toMatchObject({ note: 'Pizza night' });
	});
});

// Requests (design 6.12), under the week.

function requestsSection(page: Page) {
	return page.getByRole('region', { name: 'Requests' });
}

/** The shorter side of the element's box, which on a tap target is at least 44 px (design 8). */
async function tapSize(locator: Locator): Promise<number> {
	const box = await locator.boundingBox();
	if (!box) throw new Error('Nothing there to tap');
	return Math.min(box.width, box.height);
}

/** + Request, beside the Requests heading (MEA-302). */
function plusRequest(page: Page) {
	return requestsSection(page).getByRole('button', { name: 'Request', exact: true });
}

/** The sheet + Request opens, which asks whether it's for a dish or a restaurant (MEA-302). */
function requestSheet(page: Page) {
	return page.getByRole('dialog', { name: 'Request', exact: true });
}

/** Dish or Restaurant in + Request's sheet. */
function kindButton(page: Page, kind: 'Dish' | 'Restaurant') {
	return requestSheet(page).getByRole('button', { name: kind, exact: true });
}

/** Opens + Request's sheet and picks Dish, which shows a dish request's fields. */
async function openRequestSheet(page: Page) {
	await plusRequest(page).click();
	await kindButton(page, 'Dish').click();
	await expect(requestSheet(page).getByRole('combobox', { name: 'Dish' })).toBeVisible();
}

/** Opens + Request's sheet and picks Restaurant, which shows a restaurant request's fields. */
async function openRestaurantSheet(page: Page) {
	await plusRequest(page).click();
	await kindButton(page, 'Restaurant').click();
	await expect(restaurantField(page)).toBeVisible();
}

const restaurantField = (page: Page) =>
	requestSheet(page).getByRole('textbox', { name: 'Restaurant', exact: true });

/** A link to a recipe online, for a dish request to send (MEA-339). */
const RECIPE_LINK = 'https://example.com/tacos';

/** A request's ⋯, named with the request and who asked (MEA-302). */
function actions(page: Page, name: string) {
	return requestsSection(page).getByRole('button', { name: `Actions for ${name}, asked by` });
}

/** The sheet a request's ⋯ opens, titled with its name. */
function actionsSheet(page: Page, name: string) {
	return page.getByRole('dialog', { name, exact: true });
}

/** Taps Edit, Complete or Remove in the request's actions, from its ⋯. */
async function act(page: Page, name: string, action: 'Edit' | 'Complete' | 'Remove') {
	await actions(page, name).click();
	await actionsSheet(page, name).getByRole('button', { name: action, exact: true }).click();
}

/** The light theme's --danger, the color of Remove in a request's actions. */
const DANGER = 'rgb(163, 43, 28)';

function dishCount(db: Database.Database, householdId: number): number {
	return db
		.prepare('select count(*) from dishes where household_id = ?')
		.pluck()
		.get(householdId) as number;
}

test('says when there are no requests, on every week', async ({ page, person: _ }) => {
	await page.goto('/menu');
	await expect(requestsSection(page).getByText('No requests yet.')).toBeVisible();
	await page.goto(`/menu?week=${addDays(today(), 21)}`);
	await expect(requestsSection(page).getByText('No requests yet.')).toBeVisible();
});

// The Requests section's redesign for phones (design 7, Menu; MEA-302).

test('asks whether a request is for a dish or a restaurant, from one + Request beside the heading, and closing it requests nothing (MEA-302)', async ({
	page,
	db,
	person
}) => {
	await open(page, '/menu');
	const section = requestsSection(page);
	const sheet = requestSheet(page);
	const dish = kindButton(page, 'Dish');
	const restaurant = kindButton(page, 'Restaurant');
	const dishName = sheet.getByRole('combobox', { name: 'Dish' });
	const recipeLink = sheet.getByLabel('Recipe link (optional)');
	const note = sheet.getByLabel('Note (optional)');

	// One + Request, beside the heading, in place of Request a dish and Request a restaurant.
	await expect(section.getByRole('button')).toHaveText(['+ Request']);
	const heading = await edges(section.getByRole('heading', { name: 'Requests' }));
	const button = await edges(plusRequest(page));
	expect(button.top).toBeLessThan(heading.bottom);
	expect(button.bottom).toBeGreaterThan(heading.top);

	// It asks first, with neither picked and no fields yet.
	await plusRequest(page).click();
	await expect(
		sheet.getByRole('group', { name: 'Is it a dish or a restaurant?' }).getByRole('button')
	).toHaveText(['Dish', 'Restaurant']);
	await expect(dish).toHaveAttribute('aria-pressed', 'false');
	await expect(restaurant).toHaveAttribute('aria-pressed', 'false');
	await expect(sheet.getByRole('combobox')).toHaveCount(0);
	await expect(sheet.getByRole('textbox')).toHaveCount(0);
	await expect(sheet.getByRole('button', { name: 'Request', exact: true })).toHaveCount(0);

	// The one picked is filled in, so it doesn't rely on color alone, and shows its own fields,
	// each keeping what's typed in it. Only a dish's have a link to its recipe (MEA-339).
	await dish.click();
	await expect(dish).toHaveAttribute('aria-pressed', 'true');
	await expect(dish).toHaveCSS('background-color', ACCENT);
	await expect(sheet.locator('label')).toHaveText([
		'Dish',
		'Recipe link (optional)',
		'Note (optional)'
	]);
	await dishName.fill('Lasagna');
	await recipeLink.fill(RECIPE_LINK);
	await note.fill('For Sunday');
	await restaurant.click();
	await expect(restaurant).toHaveAttribute('aria-pressed', 'true');
	await expect(dish).toHaveAttribute('aria-pressed', 'false');
	await expect(sheet.locator('label')).toHaveText(['Restaurant', 'Note (optional)']);
	await expect(note).toHaveValue('');
	await restaurantField(page).fill('Olive Garden');
	await dish.click();
	await expect(dishName).toHaveValue('Lasagna');
	await expect(recipeLink).toHaveValue(RECIPE_LINK);
	await expect(note).toHaveValue('For Sunday');

	// Closing it requests nothing, and focus goes back to + Request, which asks again.
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(plusRequest(page)).toBeFocused();
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await plusRequest(page).click();
	await expect(dish).toHaveAttribute('aria-pressed', 'false');
	await expect(sheet.getByRole('textbox')).toHaveCount(0);
	await restaurant.click();
	await expect(restaurantField(page)).toHaveValue('Olive Garden');
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	expect(requestIds(db, person.householdId)).toEqual([]);
});

test('puts focus in the name of the kind picked in + Request, ready to type (MEA-201)', async ({
	page,
	person: _
}) => {
	await open(page, '/menu');
	const dishName = requestSheet(page).getByRole('combobox', { name: 'Dish' });

	await plusRequest(page).click();
	await kindButton(page, 'Dish').click();
	await expect(dishName).toBeFocused();
	await page.keyboard.type('Lasagna');
	await expect(dishName).toHaveValue('Lasagna');
	await kindButton(page, 'Restaurant').click();
	await expect(restaurantField(page)).toBeFocused();
	await page.keyboard.type('Olive Garden');
	await expect(restaurantField(page)).toHaveValue('Olive Garden');

	// Picked from the keyboard too, keeping what was typed.
	await kindButton(page, 'Dish').press('Enter');
	await expect(dishName).toBeFocused();
	await expect(dishName).toHaveValue('Lasagna');
});

test('shows each request as one compact row, oldest first: its image, what it asks for, its note and who asked on one line, and ⋯ (MEA-302)', async ({
	page,
	db,
	person
}) => {
	const parmPhoto = await addDishPhoto(page, 20);
	const parm = addRecipe(db, person.householdId, { name: 'Chicken Parmesan', photoKey: parmPhoto });
	const bread = addRecipe(db, person.householdId, { name: 'Banana Bread' });
	const long = `Ellie asked for it. ${'Extra cheese, please. '.repeat(8)}`.trim();
	askFor(db, person, 'Banana Bread', { dishId: bread, at: 3 });
	askFor(db, person, 'Olive Garden', { note: 'Breadsticks!', at: 1 });
	askFor(db, person, 'Chicken Parmesan', { dishId: parm, note: long, at: 2 });
	await open(page, '/menu');
	const rows = requestsSection(page).getByRole('listitem');

	// Oldest first, dish and restaurant requests together.
	await expect(rows).toHaveText([/^Eating out\s*Olive Garden/, /^Chicken Parmesan/, /^Banana Bread/]);

	// The image a dinner would have on the week (MEA-284): the recipe's photo, the recipes' empty
	// square without one, or a fork and knife for a restaurant, each smaller than a dinner's.
	expect(await images(rows.nth(0))).toEqual(['fork and knife']);
	expect(await images(rows.nth(1))).toEqual([thumb(parmPhoto)]);
	expect(await images(rows.nth(2))).toEqual(['empty']);
	await expect(rows.nth(1).locator('img')).toHaveAttribute('loading', 'lazy');
	await expect(rows.nth(1).locator('img')).toHaveAttribute('alt', '');
	for (const row of await rows.all()) {
		expect(await size(row.locator('.image'))).toEqual({ width: 44, height: 44 });
	}

	// A dish links to its recipe, a full-size tap target (MEA-170). A restaurant says Eating out
	// over its name, which is no link.
	const link = rows.nth(1).getByRole('link', { name: 'Chicken Parmesan' });
	await expect(link).toHaveAttribute('href', `/recipes/${parm}`);
	expect(await tapSize(link)).toBeGreaterThanOrEqual(44);
	await expect(rows.nth(0).getByRole('link')).toHaveCount(0);
	expect(
		(await edges(rows.nth(0).getByText('Olive Garden', { exact: true }))).top
	).toBeGreaterThanOrEqual((await edges(rows.nth(0).getByText('Eating out', { exact: true }))).bottom - 1);

	// The note and who asked on one line, with a middle dot between them, or who asked alone. A
	// note too long for the line ends in an ellipsis, and who asked still shows whole.
	const asked = (row: Locator) => row.locator('.asked');
	await expect(asked(rows.nth(0))).toHaveText('Breadsticks! · Asked by Person');
	await expect(asked(rows.nth(1))).toHaveText(`${long} · Asked by Person`);
	await expect(asked(rows.nth(2))).toHaveText('Asked by Person');
	const notes = rows.locator('.request-note');
	expect(await cutOff(notes.nth(0))).toBe(false);
	expect(await cutOff(notes.nth(1))).toBe(true);
	await expect(notes.nth(1)).toHaveCSS('text-overflow', 'ellipsis');
	for (const row of await rows.all()) {
		// One line, as tall as who asked, which never wraps.
		expect((await size(asked(row))).height).toBe((await size(row.locator('.asker'))).height);
		expect(await askerShown(row)).toBe(true);
	}

	// Each has one button, its ⋯, a full-size tap target named with the request and who asked.
	for (const [index, name] of ['Olive Garden', 'Chicken Parmesan', 'Banana Bread'].entries()) {
		const button = rows.nth(index).getByRole('button');
		await expect(button).toHaveAccessibleName(`Actions for ${name}, asked by Person`);
		expect(await tapSize(button)).toBeGreaterThanOrEqual(44);
	}
	expect(await sideways(page)).toBe(0);
});

test("opens a request's actions from its ⋯, with its whole note, Edit, Complete and Remove, and closing them changes nothing (MEA-302)", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const long = `Ellie asked for it. ${'Extra cheese, please. '.repeat(8)}`.trim();
	askFor(db, person, 'Lasagna', { dishId: lasagna, note: long, at: 1 });
	askFor(db, person, 'Olive Garden', { at: 2 });
	const stored = () =>
		db
			.prepare('select * from dish_requests where household_id = ? order by id')
			.all(person.householdId);
	const before = stored();
	await open(page, '/menu');
	const sheet = actionsSheet(page, 'Lasagna');

	// Titled with its name, then the whole note the row cuts off, and who asked.
	await actions(page, 'Lasagna').click();
	await expect(sheet.locator('.asked-in-full')).toHaveText(`${long} · Asked by Person`);
	await expect(sheet.getByText(long)).toBeVisible();
	await expect(sheet.getByRole('button')).toHaveText(['✕', 'Edit', 'Complete', 'Remove']);
	await expect(sheet.getByRole('button', { name: 'Remove', exact: true })).toHaveCSS(
		'color',
		DANGER
	);
	await expect(sheet.getByRole('button', { name: 'Complete', exact: true })).not.toHaveCSS(
		'color',
		DANGER
	);

	// Closing them, with ✕ or Escape, changes nothing, and focus goes back to the request's ⋯.
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(actions(page, 'Lasagna')).toBeFocused();
	await actions(page, 'Olive Garden').click();
	const olive = actionsSheet(page, 'Olive Garden');
	await expect(olive.locator('.asked-in-full')).toHaveText('Asked by Person');
	await page.keyboard.press('Escape');
	await expect(olive).toHaveCount(0);
	await expect(actions(page, 'Olive Garden')).toBeFocused();
	await expect(requestsSection(page).getByRole('listitem')).toHaveText([/^Lasagna/, /^Eating out/]);
	expect(stored()).toEqual(before);
});

test('requests a dish from Recipes, linked, with who asked and the note', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('las');
	await sheet.getByRole('option', { name: 'Lasagna' }).click();
	await sheet.getByLabel('Note (optional)').fill('For Sunday, please');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet).toHaveCount(0);

	const section = requestsSection(page);
	const link = section.getByRole('link', { name: 'Lasagna' });
	await expect(link).toHaveAttribute('href', `/recipes/${lasagna}`);
	// A full-size tap target, so a tap meant for it doesn't land on the note (MEA-170).
	expect(await tapSize(link)).toBeGreaterThanOrEqual(44);
	await expect(section.getByText('For Sunday, please')).toBeVisible();
	await expect(section.getByText(/^Asked by Person$/)).toBeVisible();
	await expect(section.getByText('No requests yet.')).toHaveCount(0);
	expect(dishCount(db, person.householdId)).toBe(1);
});

test('requests a new name, adding it to Recipes and linking to it', async ({
	page,
	db,
	person
}) => {
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Shrimp boil');
	await sheet.getByRole('option', { name: 'Add “Shrimp boil” as a new dish' }).click();
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet).toHaveCount(0);

	const dish = db
		.prepare('select id, servings from dishes where household_id = ? and name = ?')
		.get(person.householdId, 'Shrimp boil') as { id: number; servings: number };
	expect(dish.servings).toBe(4);
	const link = requestsSection(page).getByRole('link', { name: 'Shrimp boil' });
	await expect(link).toHaveAttribute('href', `/recipes/${dish.id}`);
	await link.click();
	await expect(page.getByRole('heading', { name: 'Shrimp boil' })).toBeVisible();
	// With no recipe yet, its card on Recipes has no Recipe badge (2.1.1).
	await page.goto('/recipes');
	await expect(page.getByRole('link', { name: /Shrimp boil/ })).toHaveAccessibleName('Shrimp boil');
});

test('offers to restore an archived dish typed in a request', async ({ page, db, person }) => {
	const chili = addRecipe(db, person.householdId, { name: 'Chili', archived: true });
	const archived = () =>
		db.prepare('select archived_at is not null from dishes where id = ?').pluck().get(chili);
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dishField = sheet.getByRole('combobox', { name: 'Dish' });
	await dishField.fill('chili');
	await sheet.getByLabel('Note (optional)').fill('Extra beans');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();

	// Cancel adds nothing and goes back to the request.
	const dialog = page.getByRole('dialog', { name: 'Chili' });
	await expect(dialog).toContainText('Chili is archived. Restore it and request it?');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(dishField).toHaveValue('chili');
	await expect(requestsSection(page).getByText('No requests yet.')).toBeVisible();
	expect(archived()).toBe(1);

	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await dialog.getByRole('button', { name: 'Restore it and request' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	const section = requestsSection(page);
	await expect(section.getByRole('link', { name: 'chili' })).toHaveAttribute(
		'href',
		`/recipes/${chili}`
	);
	await expect(section.getByText('Extra beans')).toBeVisible();
	expect(archived()).toBe(0);
	expect(dishCount(db, person.householdId)).toBe(1);
});

// A link to the dish's recipe online, sent with the request and kept as the recipe's source (6.12,
// MEA-339).

/** The request's Recipe link, on the Menu or a date's page, named with its dish. */
function linkOf(page: Page, name: string) {
	return requestsSection(page).getByRole('link', { name: `Recipe link for ${name}`, exact: true });
}

/** A recipe's source. */
function sourceOf(db: Database.Database, householdId: number, name: string) {
	return db
		.prepare('select source from dishes where household_id = ? and name = ?')
		.pluck()
		.get(householdId, name);
}

test("requests a dish with a link to its recipe, kept as its source and shown under its name on the Menu and a day until it's completed (MEA-339)", async ({
	page,
	context,
	db,
	person
}) => {
	// Another recipe's source is a book, so its request has no link, like a restaurant's.
	const stew = addRecipe(db, person.householdId, { name: 'Stew', source: 'The Stew Book, page 12' });
	askFor(db, person, 'Stew', { dishId: stew, at: 1 });
	askFor(db, person, 'Olive Garden', { at: 2 });
	await open(page, '/menu');

	// Menu help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	const help = page.getByRole('dialog', { name: 'Help: Menu' });
	await expect(help).toContainText('A dish request can include a link to its recipe.');
	await help.getByRole('button', { name: 'Close' }).click();

	await openRequestSheet(page);
	const sheet = requestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Tacos');
	await sheet.getByLabel('Recipe link (optional)').fill(RECIPE_LINK);
	await sheet.getByLabel('Note (optional)').fill('Fish ones');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	expect(sourceOf(db, person.householdId, 'Tacos')).toBe(RECIPE_LINK);

	/** Tacos has its link on a line of its own, and no other request has one. */
	async function expectLinkShown() {
		const rows = requestsSection(page).getByRole('listitem');
		await expect(rows).toHaveText([/^Stew/, /^Eating out/, /^Tacos/]);
		await expect(requestsSection(page).getByText('Recipe link')).toHaveCount(1);
		const link = linkOf(page, 'Tacos');
		await expect(link).toHaveText('Recipe link');
		await expect(link).toHaveAttribute('href', RECIPE_LINK);
		await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		const { top, bottom } = await edges(link);
		const name = await edges(rows.nth(2).getByRole('link', { name: 'Tacos', exact: true }));
		const note = await edges(rows.nth(2).getByText('Fish ones'));
		expect(top).toBeGreaterThanOrEqual(name.bottom);
		expect(bottom).toBeLessThanOrEqual(note.top);
		expect(await tapSize(link)).toBeGreaterThanOrEqual(44);
	}
	await expectLinkShown();

	// It opens in a new tab, over the Menu.
	await context.route(`${RECIPE_LINK}**`, (route) => route.fulfill({ body: 'Fish tacos' }));
	const opening = context.waitForEvent('page');
	await linkOf(page, 'Tacos').click();
	const opened = await opening;
	await expect(opened).toHaveURL(RECIPE_LINK);
	await opened.close();
	await expect(page).toHaveURL(/\/menu$/);

	await open(page, `/menu/${addDays(today(), 1)}`);
	await expectLinkShown();

	// Completed, its name opens its recipe, which has the link as its Source.
	await open(page, '/menu');
	await act(page, 'Tacos', 'Complete');
	await expect(linkOf(page, 'Tacos')).toHaveCount(0);
	await openCompleted(page);
	const done = completedPage(page).getByRole('listitem');
	await expect(done).toHaveText([/^Tacos/]);
	await expect(done.getByRole('link')).toHaveText(['Tacos']);
	await done.getByRole('link').click();
	await expect(page.getByRole('link', { name: RECIPE_LINK, exact: true })).toBeVisible();
});

test('refuses a recipe link for a dish with a different source, keeping what was typed, until the link is left out (MEA-339)', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Tacos', source: 'The Taco Book' });
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const recipeLink = sheet.getByLabel('Recipe link (optional)');
	const note = sheet.getByLabel('Note (optional)');
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await dish.fill('tacos');
	await recipeLink.fill(RECIPE_LINK);
	await note.fill('Fish ones');
	await request.click();
	await expect(sheet.getByRole('alert')).toHaveText(
		'Tacos already has a different source. Leave out the link, or give this dish another name.'
	);
	await expect(dish).toHaveValue('tacos');
	await expect(recipeLink).toHaveValue(RECIPE_LINK);
	await expect(note).toHaveValue('Fish ones');
	expect(requestIds(db, person.householdId)).toEqual([]);

	await recipeLink.fill('');
	await request.click();
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByRole('listitem')).toHaveText([/^tacos/]);
	expect(sourceOf(db, person.householdId, 'Tacos')).toBe('The Taco Book');
});

test('needs a recipe link to start with http:// or https:// (MEA-339)', async ({
	page,
	db,
	person
}) => {
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const recipeLink = sheet.getByLabel('Recipe link (optional)');
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Tacos');

	// The browser takes any address, as in Import from a link, and the server only these.
	await recipeLink.fill('www.example.com/tacos');
	await request.click();
	await expect(recipeLink).toBeFocused();
	expect(
		await recipeLink.evaluate((field: HTMLInputElement) => field.validity.typeMismatch)
	).toBe(true);
	await recipeLink.fill('ftp://example.com/tacos');
	await request.click();
	await expect(sheet.getByRole('alert')).toHaveText(
		'Enter a link that starts with http:// or https://'
	);
	await expect(recipeLink).toHaveValue('ftp://example.com/tacos');
	expect(requestIds(db, person.householdId)).toEqual([]);
	expect(dishCount(db, person.householdId)).toBe(0);
});

test('restores an archived dish with the recipe link typed for it, unless it has a different source (MEA-339)', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Chili', archived: true });
	addRecipe(db, person.householdId, { name: 'Stew', source: 'The Stew Book', archived: true });
	const archived = () =>
		db
			.prepare('select name from dishes where household_id = ? and archived_at is not null')
			.pluck()
			.all(person.householdId);
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const recipeLink = sheet.getByLabel('Recipe link (optional)');
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await dish.fill('stew');
	await recipeLink.fill(RECIPE_LINK);
	await request.click();
	const stew = page.getByRole('dialog', { name: 'Stew' });
	await stew.getByRole('button', { name: 'Restore it and request' }).click();
	await expect(stew.getByRole('alert')).toHaveText(
		'Stew already has a different source. Leave out the link, or give this dish another name.'
	);
	expect(archived()).toEqual(['Chili', 'Stew']);

	// Cancel goes back to what was typed, to give the dish another name.
	await stew.getByRole('button', { name: 'Cancel' }).click();
	await expect(stew).toHaveCount(0);
	await expect(dish).toHaveValue('stew');
	await expect(recipeLink).toHaveValue(RECIPE_LINK);
	await dish.fill('chili');
	await request.click();
	const chili = page.getByRole('dialog', { name: 'Chili' });
	await chili.getByRole('button', { name: 'Restore it and request' }).click();
	await expect(chili).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect(linkOf(page, 'chili')).toHaveAttribute('href', RECIPE_LINK);
	expect(archived()).toEqual(['Stew']);
	expect(sourceOf(db, person.householdId, 'Chili')).toBe(RECIPE_LINK);

	// The next request starts empty.
	await openRequestSheet(page);
	await expect(dish).toHaveValue('');
	await expect(recipeLink).toHaveValue('');
});

test('stops the dish at 80 characters, the recipe link at 500 and the note at 200, typed or pasted', async ({
	page,
	person: _
}) => {
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const recipeLink = sheet.getByLabel('Recipe link (optional)');
	const note = sheet.getByLabel('Note (optional)');
	const dishFull = sheet.getByText("You've reached the 80-character limit.");
	const linkFull = sheet.getByText("You've reached the 500-character limit.");
	const noteFull = sheet.getByText("You've reached the 200-character limit.");

	await dish.click();
	await page.keyboard.insertText('a'.repeat(79));
	await expect(dishFull).toHaveCount(0);
	await page.keyboard.type('bcd');
	await expect(dish).toHaveValue(`${'a'.repeat(79)}b`);
	await expect(dishFull).toBeVisible();
	await page.keyboard.press('Backspace');
	await expect(dishFull).toHaveCount(0);
	await page.keyboard.insertText('x'.repeat(30));
	await expect(dish).toHaveValue(`${'a'.repeat(79)}x`);
	await expect(dishFull).toBeVisible();
	// It shows between the field and the new-dish option, which never covers it (MEA-151).
	await expect(sheet.getByRole('option', { name: /as a new dish$/ })).toBeVisible();
	expect(await uncovered(dishFull)).toBe(true);

	// Tab goes to the recipe link, then the note, as when typing.
	await page.keyboard.press('Tab');
	await expect(recipeLink).toBeFocused();
	await page.keyboard.insertText(`${RECIPE_LINK}/`.padEnd(499, 'a'));
	await expect(linkFull).toHaveCount(0);
	await page.keyboard.type('bcd');
	await expect(recipeLink).toHaveValue(`${`${RECIPE_LINK}/`.padEnd(499, 'a')}b`);
	await expect(linkFull).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(note).toBeFocused();
	await page.keyboard.insertText('n'.repeat(250));
	await expect(note).toHaveValue('n'.repeat(200));
	await expect(noteFull).toBeVisible();
	await page.keyboard.type('more');
	await expect(note).toHaveValue('n'.repeat(200));
});

test('needs a dish name', async ({ page, person: _ }) => {
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	// Past the browser's own check, so the server's message shows.
	await dish.fill('   ');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter a dish name');
});

/** Eight dishes with "rice" in their names, one of them Rice itself, whose id it returns. */
function addRiceDishes(db: Database.Database, householdId: number): number {
	const rice = addRecipe(db, householdId, { name: 'Rice' });
	for (const name of [
		'Rice and beans',
		'Rice noodles',
		'Rice pudding',
		'Rice salad',
		'Brown rice',
		'Fried rice',
		'Wild rice'
	]) {
		addRecipe(db, householdId, { name });
	}
	return rice;
}

/** Waits for a sheet to finish sliding up, so what's in it stays where it is. */
async function slidUp(sheet: Locator) {
	await sheet.evaluate(async (element) => {
		await Promise.all(element.getAnimations().map((animation) => animation.finished));
	});
}

test('shows the dish suggestions in the request sheet under the field, with Note and Request uncovered and in place (MEA-151)', async ({
	page,
	db,
	person
}) => {
	const rice = addRiceDishes(db, person.householdId);
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const note = sheet.getByLabel('Note (optional)');
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await slidUp(sheet);
	const noteBefore = await note.boundingBox();
	const requestBefore = await request.boundingBox();

	// They show in the sheet under the field, about four at a time with the rest scrolling. On a
	// phone the sheet grows upward to fit them, so Note and Request stay where they were.
	await dish.fill('ric');
	const list = sheet.getByRole('listbox');
	await expect(list.getByRole('option')).toHaveCount(9);
	const field = await dish.boundingBox();
	const shown = await list.boundingBox();
	expect(shown?.y).toBeGreaterThan((field?.y ?? 0) + (field?.height ?? 0));
	expect((shown?.y ?? 0) + (shown?.height ?? 0)).toBeLessThan(noteBefore?.y ?? 0);
	expect(shown?.y).toBeGreaterThan((await sheet.boundingBox())?.y ?? 0);
	expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	expect(await note.boundingBox()).toEqual(noteBefore);
	expect(await request.boundingBox()).toEqual(requestBefore);
	expect(await uncovered(note)).toBe(true);
	expect(await uncovered(request)).toBe(true);

	// A tap on Note goes there.
	await note.tap();
	await expect(note).toBeFocused();
	await expect(list).toHaveCount(0);
	await note.fill('For Sunday, please');

	// A tap on Request asks for the dish typed, not a suggestion where Request is.
	await dish.fill('Rice');
	await expect(list.getByRole('option')).toHaveCount(8);
	expect(await request.boundingBox()).toEqual(requestBefore);
	await request.tap();
	await expect(sheet).toHaveCount(0);
	const section = requestsSection(page);
	await expect(section.getByRole('listitem')).toHaveCount(1);
	await expect(section.getByRole('link', { name: 'Rice', exact: true })).toHaveAttribute(
		'href',
		`/recipes/${rice}`
	);
	await expect(section.getByText('For Sunday, please')).toBeVisible();
});

test('keeps the dish request sheet above a phone keyboard as it opens, moves, changes size and closes, so Request is tapped with it open (MEA-277)', async ({
	page,
	db,
	person
}) => {
	// The size of the phone in the feedback.
	const screenHeight = 843;
	await page.setViewportSize({ width: 448, height: screenHeight });
	await open(page, '/menu');
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const note = sheet.getByLabel('Note (optional)');
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await slidUp(sheet);
	const usual = await edges(sheet);
	expect(usual.bottom).toBe(screenHeight);
	await dish.fill('Shrimp boil');
	await sheet.getByRole('option', { name: 'Add “Shrimp boil” as a new dish' }).tap();
	await expect(sheet.getByRole('listbox')).toHaveCount(0);

	/** The sheet is open, with what was typed, and Request shows above `limit`, uncovered. */
	async function expectRequestShownAbove(limit: number, typedNote: string) {
		await expect(sheet).toBeVisible();
		await expect(dish).toHaveValue('Shrimp boil');
		await expect(note).toHaveValue(typedNote);
		expect((await edges(request)).bottom).toBeLessThan(limit);
		expect(await uncovered(request)).toBe(true);
	}

	// The keyboard opens over the bottom of the screen, so the sheet moves up to just above it. It
	// takes most of the room there, under a gap at the top of the screen, and what doesn't fit
	// scrolls under Request, which stays in view (MEA-339). Note is tapped and typed in with the
	// keyboard still open.
	await keyboard(page, 330);
	const raised = await edges(sheet);
	expect(raised.bottom).toBe(screenHeight - 330);
	expect(raised.top).toBeGreaterThan(0);
	await expectRequestShownAbove(screenHeight - 330, '');
	await note.tap();
	await note.fill('For Sunday, please');
	await expectRequestShownAbove(screenHeight - 330, 'For Sunday, please');

	// The browser moves the part of the window on screen down, as it can to show a focused field,
	// and the sheet goes with it, still just above the keyboard. It comes back as that does.
	await pan(page, 100);
	expect(await edges(sheet)).toEqual({ top: raised.top + 100, bottom: raised.bottom + 100 });
	await expectRequestShownAbove(screenHeight - 230, 'For Sunday, please');
	await pan(page, 0);
	expect(await edges(sheet)).toEqual(raised);

	// With even less room, Note, being typed in, would be under Request in the shorter sheet, so
	// the sheet scrolls to show it just above.
	await keyboard(page, 643);
	await expectRequestShownAbove(screenHeight - 643, 'For Sunday, please');
	const shown = await edges(note);
	const room = (await edges(request)).top - shown.bottom;
	expect(room).toBeGreaterThan(0);
	expect(room).toBeLessThan(24);
	expect(shown.top).toBeGreaterThan((await edges(sheet)).top);
	expect(await uncovered(note)).toBe(true);
	await expect(note).toBeFocused();
	await expect(note).toHaveValue('For Sunday, please');

	// Once the keyboard closes, the sheet is back at the bottom of the screen, as it was.
	await keyboard(page, 0);
	expect(await edges(sheet)).toEqual(usual);
	await expectRequestShownAbove(screenHeight, 'For Sunday, please');

	// A taller keyboard, as on a shorter phone, leaves it less room still, and Request is tapped with
	// the keyboard open, without scrolling to it.
	const keyboardTop = screenHeight - 543;
	await keyboard(page, 543);
	const tight = await edges(sheet);
	expect(tight.bottom).toBe(keyboardTop);
	expect(tight.top).toBeGreaterThan(0);
	await expectRequestShownAbove(keyboardTop, 'For Sunday, please');
	await request.tap();
	await expect(sheet).toHaveCount(0);
	const section = requestsSection(page);
	await expect(section.getByRole('link', { name: 'Shrimp boil' })).toBeVisible();
	await expect(section.getByText('For Sunday, please')).toBeVisible();
	expect(dishCount(db, person.householdId)).toBe(1);
});

/** The field being typed in shows whole, with the sheet's Request under it, above the keyboard. */
async function expectClearOfRequest(page: Page, field: Locator, keyboardTop: number) {
	const sheet = requestSheet(page);
	const request = sheet.getByRole('button', { name: 'Request', exact: true });
	await expect(field).toBeFocused();
	// The sheet scrolls in the frame after what's in it changes height.
	await expect(async () => {
		const typedIn = await edges(field);
		const button = await edges(request);
		expect(typedIn.top).toBeGreaterThanOrEqual((await edges(sheet)).top);
		expect(typedIn.bottom).toBeLessThanOrEqual(button.top);
		expect(button.bottom).toBeLessThanOrEqual(keyboardTop);
		expect(await uncovered(field)).toBe(true);
		expect(await uncovered(request)).toBe(true);
	}).toPass({ timeout: 2000 });
}

// The size of the phone in the feedback MEA-277 fixed, and a shorter one, with as many dish
// suggestions as showed above the keyboard on each before Recipe link made the form taller.
for (const { width, height, suggestions } of [
	{ width: 448, height: 843, suggestions: 4 },
	{ width: 411, height: 753, suggestions: 3 }
]) {
	const keyboardTop = height - 330;

	test(`keeps Request in view above a phone keyboard, clear of the field being typed in, at ${width} by ${height} (MEA-339)`, async ({
		page,
		person: _
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, '/menu');
		await openRequestSheet(page);
		const sheet = requestSheet(page);
		const dish = sheet.getByRole('combobox', { name: 'Dish' });
		const recipeLink = sheet.getByLabel('Recipe link (optional)');
		const note = sheet.getByLabel('Note (optional)');
		await slidUp(sheet);
		await keyboard(page, 330);
		await expectClearOfRequest(page, dish, keyboardTop);

		// On the shorter phone only the top of Recipe link shows above Request, and a touch there
		// still gets to it. Not tap(), which scrolls the field clear of Request first.
		const { x, y } = (await recipeLink.boundingBox())!;
		await page.touchscreen.tap(x + 20, y + 6);
		await page.keyboard.type(RECIPE_LINK);
		await expectClearOfRequest(page, recipeLink, keyboardTop);

		// Next on the keyboard goes on to Note, as Tab does.
		await page.keyboard.press('Tab');
		await page.keyboard.type('For Sunday');
		await expectClearOfRequest(page, note, keyboardTop);
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('End');
		await page.keyboard.type('/fish');
		await expectClearOfRequest(page, recipeLink, keyboardTop);
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.type('Tacos');
		await page.keyboard.press('Escape');
		await expectClearOfRequest(page, dish, keyboardTop);

		await sheet.getByRole('button', { name: 'Request', exact: true }).tap();
		await expect(sheet).toHaveCount(0);
		await expect(linkOf(page, 'Tacos')).toHaveAttribute('href', `${RECIPE_LINK}/fish`);
	});

	test(`gives the dish suggestions Request's room above a phone keyboard while they show, at ${width} by ${height} (MEA-339)`, async ({
		page,
		db,
		person
	}) => {
		addRiceDishes(db, person.householdId);
		await page.setViewportSize({ width, height });
		await open(page, '/menu');
		await openRequestSheet(page);
		const sheet = requestSheet(page);
		const options = sheet.getByRole('listbox').getByRole('option');
		await slidUp(sheet);
		await keyboard(page, 330);
		await page.keyboard.type('ric');
		await expect(options).toHaveCount(9);
		const shown = await Promise.all((await options.all()).map(uncovered));
		expect(shown.filter(Boolean)).toHaveLength(suggestions);

		await options.filter({ hasText: 'Rice noodles' }).tap();
		await expect(options).toHaveCount(0);
		const dish = sheet.getByRole('combobox', { name: 'Dish' });
		await expect(dish).toHaveValue('Rice noodles');
		await expectClearOfRequest(page, dish, keyboardTop);
	});

	test(`shows a full field's warning and why a link is refused above a phone keyboard, still clear of Request, at ${width} by ${height} (MEA-339)`, async ({
		page,
		db,
		person
	}) => {
		addRecipe(db, person.householdId, { name: 'Tacos', source: 'The Taco Book' });
		await page.setViewportSize({ width, height });
		await open(page, '/menu');
		await openRequestSheet(page);
		const sheet = requestSheet(page);
		const recipeLink = sheet.getByLabel('Recipe link (optional)');
		const note = sheet.getByLabel('Note (optional)');
		await slidUp(sheet);
		await keyboard(page, 330);
		await sheet.getByRole('combobox', { name: 'Dish' }).fill('Tacos');
		await recipeLink.fill(RECIPE_LINK);
		await page.keyboard.press('Enter');
		const refused = sheet.getByRole('alert');
		await expect(refused).toContainText('Tacos already has a different source.');
		await expectClearOfRequest(page, recipeLink, keyboardTop);
		expect(await uncovered(refused)).toBe(true);

		await page.keyboard.press('Tab');
		await page.keyboard.insertText('n'.repeat(200));
		const full = sheet.getByText("You've reached the 200-character limit.");
		await expect(full).toBeVisible();
		await expectClearOfRequest(page, note, keyboardTop);
		await expect.poll(() => uncovered(full)).toBe(true);
	});
}

test("keeps a restaurant's Request in view above a phone keyboard too (MEA-339)", async ({
	page,
	person: _
}) => {
	await page.setViewportSize({ width: 411, height: 753 });
	await open(page, '/menu');
	await openRestaurantSheet(page);
	await slidUp(requestSheet(page));
	await keyboard(page, 330);
	await page.keyboard.type('Olive Garden');
	await expectClearOfRequest(page, restaurantField(page), 753 - 330);
	await page.keyboard.press('Tab');
	await page.keyboard.type('For Sunday');
	await expectClearOfRequest(page, requestSheet(page).getByLabel('Note (optional)'), 753 - 330);
});

test.describe('the dish request sheet on a computer', () => {
	test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

	test('takes a click on Note, Close or Request while the dish suggestions show, though the centered sheet shrinks as they close (MEA-151)', async ({
		page,
		db,
		person
	}) => {
		const rice = addRiceDishes(db, person.householdId);
		await open(page, '/menu');
		await openRequestSheet(page);
		const sheet = requestSheet(page);
		const dish = sheet.getByRole('combobox', { name: 'Dish' });
		const note = sheet.getByLabel('Note (optional)');
		const list = sheet.getByRole('listbox');

		// Leaving the field closes them once the click is done, so it lands on Note rather than
		// on the backdrop, which would close the sheet.
		await dish.fill('ric');
		await expect(list.getByRole('option')).toHaveCount(9);
		await note.click();
		await expect(note).toBeFocused();
		await expect(list).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await page.keyboard.type('For Sunday, please');

		// Tab closes them straight away, going to the next field.
		await dish.fill('ric');
		await expect(list.getByRole('option')).toHaveCount(9);
		await page.keyboard.press('Tab');
		await expect(sheet.getByLabel('Recipe link (optional)')).toBeFocused();
		await expect(list).toHaveCount(0);

		// Close lands too, with only the new-dish option showing.
		await dish.fill('Rice bowl');
		await expect(list.getByRole('option')).toHaveText(['Add “Rice bowl” as a new dish']);
		await sheet.getByRole('button', { name: 'Close' }).click();
		await expect(sheet).toHaveCount(0);

		// So does Request, which asks for the dish typed.
		await openRequestSheet(page);
		await dish.fill('Rice');
		await expect(list.getByRole('option')).toHaveCount(8);
		await sheet.getByRole('button', { name: 'Request', exact: true }).click();
		await expect(sheet).toHaveCount(0);
		const section = requestsSection(page);
		await expect(section.getByRole('link', { name: 'Rice', exact: true })).toHaveAttribute(
			'href',
			`/recipes/${rice}`
		);
		await expect(section.getByText('For Sunday, please')).toBeVisible();
	});

	test('closes only the dish suggestions with Escape, keeping the sheet and what was typed, and the sheet with the next Escape (MEA-141)', async ({
		page,
		db,
		person
	}) => {
		addRiceDishes(db, person.householdId);
		await open(page, '/menu');
		await openRequestSheet(page);
		const sheet = requestSheet(page);
		const dish = sheet.getByRole('combobox', { name: 'Dish' });
		const note = sheet.getByLabel('Note (optional)');
		const list = sheet.getByRole('listbox');
		await note.fill('For Sunday, please');
		await dish.fill('ric');
		await expect(list.getByRole('option')).toHaveCount(9);

		await page.keyboard.press('Escape');
		await expect(list).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await expect(dish).toBeFocused();
		await expect(dish).toHaveValue('ric');
		await expect(note).toHaveValue('For Sunday, please');

		// With no suggestions showing, Escape closes the sheet as usual.
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
	});

	test('centers the sheet in the window, or in the room above a keyboard on the screen (MEA-277)', async ({
		page,
		person: _
	}) => {
		await open(page, '/menu');
		await openRequestSheet(page);
		const middle = async () => {
			const { top, bottom } = await edges(requestSheet(page));
			return (top + bottom) / 2;
		};
		expect(await middle()).toBeCloseTo(400, 0);
		await keyboard(page, 300);
		expect(await middle()).toBeCloseTo(250, 0);
		await keyboard(page, 0);
		expect(await middle()).toBeCloseTo(400, 0);
	});
});

test('removes a request for everyone, keeping its recipe', async ({ page, db, person }) => {
	const insert = db.prepare(
		'insert into dish_requests (household_id, user_id, name, note, dish_id, created_at) values (?, ?, ?, null, ?, ?)'
	);
	for (const [name, at] of [['Gumbo', 1], ['Chili', 2]] as const) {
		const dishId = addRecipe(db, person.householdId, { name });
		insert.run(person.householdId, person.userId, name, dishId, at);
	}
	await open(page, '/menu');
	const section = requestsSection(page);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/, /^Chili/]);
	// It says so, and focus goes to the next request's ⋯, or to the heading when none are left
	// (MEA-178, MEA-302).
	await act(page, 'Gumbo', 'Remove');
	await expect(actionsSheet(page, 'Gumbo')).toHaveCount(0);
	await expect(section.getByText('Removed Gumbo.')).toBeAttached();
	await expect(actions(page, 'Chili')).toBeFocused();
	await expect(section.getByRole('listitem')).toHaveText([/^Chili/]);
	await act(page, 'Chili', 'Remove');
	await expect(section.getByText('Removed Chili.')).toBeAttached();
	await expect(section.getByRole('heading', { name: 'Requests' })).toBeFocused();
	await expect(section.getByText('No requests yet.')).toBeVisible();
	expect(
		db
			.prepare('select count(*) from dish_requests where household_id = ?')
			.pluck()
			.get(person.householdId)
	).toBe(0);
	expect(dishCount(db, person.householdId)).toBe(2);
	// Gone for good, not completed.
	await openCompleted(page);
	await expect(completedPage(page).getByText('No completed requests yet.')).toBeVisible();
});

// Completed requests (design 6.12, MEA-245), a page of its own linked under Requests (MEA-316).

/** What the Completed requests page shows. */
function completedPage(page: Page) {
	return page.getByRole('main');
}

/** Opens Completed requests from the Menu, by its link under Requests. */
async function openCompleted(page: Page) {
	await page
		.getByRole('main')
		.getByRole('link', { name: 'Completed requests', exact: true })
		.click();
	await expect(page).toHaveURL(/\/menu\/completed$/);
	await expect(page.getByRole('heading', { name: 'Completed requests', level: 1 })).toBeVisible();
}

test('completes a request for everyone, into Completed requests, a page of its own', async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const gumboRequest = askFor(db, person, 'Gumbo', { dishId: gumbo, note: 'Extra okra', at: 1 });
	askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 2 });
	// Completed last year, and asked for by someone removed since.
	db.prepare(
		"insert into dish_requests (household_id, kind, name, created_at, completed_at, asked_by) values (?, 'restaurant', 'Taco Bar', 0, ?, 'Sam')"
	).run(person.householdId, Date.UTC(2025, 5, 7, 18));
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	const section = requestsSection(page);
	const done = completedPage(page).getByRole('listitem');
	// The Menu lists no completed request, so it doesn't grow as more are completed (MEA-316).
	await expect(page.getByText('Taco Bar')).toHaveCount(0);

	await act(page, 'Gumbo', 'Complete');
	await expect(actionsSheet(page, 'Gumbo')).toHaveCount(0);
	await expect(section.getByRole('listitem')).toHaveText([/^Eating out/]);
	await expect(plusRequest(page)).toBeFocused();
	// The week shown stays open.
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
	await act(page, 'Olive Garden', 'Complete');
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await expect(page.getByText('Taco Bar')).toHaveCount(0);

	// Newest first, each as it was asked for, with who asked and when, and nothing to change it.
	await openCompleted(page);
	await expect(page).toHaveTitle('Completed requests · Meals');
	await expect(done).toHaveText([/Olive Garden/, /Gumbo/, /Taco Bar/]);
	await expect(done.nth(0).getByText('Eating out', { exact: true })).toBeVisible();
	await expect(done.nth(0).getByText('For her birthday')).toBeVisible();
	await expect(done.nth(1).getByRole('link', { name: 'Gumbo' })).toHaveAttribute(
		'href',
		`/recipes/${gumbo}`
	);
	await expect(done.nth(1).getByText('Extra okra')).toBeVisible();
	await expect(done.nth(1).getByText(/^Asked by Person$/)).toBeVisible();
	await expect(done.nth(1).getByText(`Completed ${dayLabel(today())}`)).toBeVisible();
	await expect(done.nth(2).getByText('Asked by Sam')).toBeVisible();
	await expect(done.nth(2).getByText('Completed Sat, Jun 7, 2025')).toBeVisible();
	await expect(done.getByRole('button')).toHaveCount(0);
	expect(
		db
			.prepare(
				'select completed_at is not null as completed, asked_by as askedBy from dish_requests where id = ?'
			)
			.get(gumboRequest)
	).toEqual({ completed: 1, askedBy: expect.stringMatching(/^Person \d+$/) });

	// Under the Menu tab, with its own help, and ‹ Menu goes back to this week.
	const tabs = page.getByRole('navigation', { name: 'Main' });
	await expect(tabs.getByRole('link', { name: 'Menu' })).toHaveAttribute('aria-current', 'page');
	const help = page.getByRole('banner').getByRole('button', { name: 'Help', exact: true });
	await help.click();
	await expect(page.getByRole('dialog', { name: 'Help: Completed requests' })).toContainText(
		'A request comes here when someone taps Complete on it on the Menu, or adds it to a day.'
	);
	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: '‹ Menu', exact: true }).click();
	await expect(page).toHaveURL(/\/menu$/);
	await expect(page.getByRole('heading', { name: 'Menu', level: 1 })).toBeVisible();

	// Menu help tells people about it.
	await help.click();
	await expect(page.getByRole('dialog', { name: 'Help: Menu' })).toContainText(
		'tap Complete, or add it to a day, and it moves to Completed requests'
	);
});

test("keeps a removed member's completed requests, naming them, and removes their others", async ({
	page,
	db,
	person
}) => {
	const tag = `${test.info().workerIndex}-${Date.now()}`;
	const sam = {
		householdId: person.householdId,
		userId: Number(
			db
				.prepare(
					'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
				)
				.run(person.householdId, `sam-${tag}`, `sam-${tag}@example.com`, 'Sam').lastInsertRowid
		)
	};
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	askFor(db, sam, 'Gumbo', { dishId: gumbo, at: 1 });
	askFor(db, sam, 'Olive Garden', { at: 2 });
	await open(page, '/menu');
	const section = requestsSection(page);
	await act(page, 'Gumbo', 'Complete');
	await expect(section.getByRole('listitem')).toHaveText([/^Eating out/]);

	await open(page, '/household');
	await page.getByRole('button', { name: 'Remove' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByText('Sam', { exact: true })).toHaveCount(0);

	await open(page, '/menu');
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await openCompleted(page);
	await expect(completedPage(page).getByRole('listitem')).toHaveText([/^Gumbo/]);
	await expect(completedPage(page).getByText('Asked by Sam')).toBeVisible();
	expect(
		db
			.prepare(
				'select name, user_id as userId, asked_by as askedBy from dish_requests where household_id = ?'
			)
			.all(person.householdId)
	).toEqual([{ name: 'Gumbo', userId: null, askedBy: 'Sam' }]);
});

test('names who asked by first name, or whole name while another member has it (6.1)', async ({
	page,
	db,
	person
}) => {
	const tag = `${test.info().workerIndex}-${Date.now()}`;
	const addMember = db.prepare(
		'insert into users (household_id, google_sub, email, name, created_at) values (?, ?, ?, ?, 0)'
	);
	function member(key: string, name: string): number {
		const sub = `${key}-${tag}`;
		return Number(
			addMember.run(person.householdId, sub, `${sub}@example.com`, name).lastInsertRowid
		);
	}
	askFor(db, person, 'Olive Garden', { at: 1 });
	askFor(db, { ...person, userId: member('robin', 'Robin Lee') }, 'Taco Bar', { at: 2 });
	// Completed, and asked for by someone removed since.
	db.prepare(
		"insert into dish_requests (household_id, kind, name, created_at, completed_at, asked_by) values (?, 'restaurant', 'Diner', 0, ?, 'Sam Lee')"
	).run(person.householdId, Date.now());
	const askers = requestsSection(page).getByText(/^Asked by/);
	const completedAsker = completedPage(page).getByText(/^Asked by/);
	const date = addDays(today(), 1);

	await open(page, '/menu');
	await expect(askers).toHaveText(['Asked by Person', 'Asked by Robin']);
	await openCompleted(page);
	await expect(completedAsker).toHaveText('Asked by Sam');
	await open(page, `/menu/${date}`);
	await expect(askers).toHaveText(['Asked by Person', 'Asked by Robin']);

	// Someone else in the household is a Person, ignoring case, and someone else a Sam.
	const others = [member('park', 'person Park'), member('sam', 'Sam Wu')];
	await open(page, `/menu/${date}`);
	await expect(askers).toHaveText([/^Asked by Person \d+$/, 'Asked by Robin']);
	await open(page, '/menu');
	await expect(askers).toHaveText([/^Asked by Person \d+$/, 'Asked by Robin']);
	await openCompleted(page);
	await expect(completedAsker).toHaveText('Asked by Sam Lee');

	// Once they're gone, first names are enough again.
	db.prepare('delete from users where id in (?, ?)').run(...others);
	await open(page, '/menu');
	await expect(askers).toHaveText(['Asked by Person', 'Asked by Robin']);
	await openCompleted(page);
	await expect(completedAsker).toHaveText('Asked by Sam');
	// Who asked is still kept whole (6.12).
	expect(
		db
			.prepare('select asked_by from dish_requests where household_id = ? and asked_by is not null')
			.pluck()
			.all(person.householdId)
	).toEqual(['Sam Lee']);
});

/** Whether who asked shows whole on a request's row, its note cut off before it if need be. */
function askerShown(row: Locator) {
	return row.locator('.asked').evaluate((line) => {
		const asker = line.querySelector('.asker')!.getBoundingClientRect();
		const shown = line.getBoundingClientRect();
		return asker.left >= shown.left && asker.right <= shown.right + 0.5;
	});
}

test('fits long requests, their ⋯ and Completed requests on a phone and a computer', async ({
	page,
	db,
	person
}) => {
	const long = 'Grandmas'.repeat(10);
	const dishId = addRecipe(db, person.householdId, { name: long });
	askFor(db, person, long, { dishId, note: 'n'.repeat(200), at: 1 });
	// 80 characters without a space, the longest a restaurant can be.
	const restaurant = `${'Trattoria'.repeat(8)}Romanaaa`;
	const completedId = askFor(db, person, restaurant, { note: 'n'.repeat(200), at: 2 });
	db.prepare("update dish_requests set completed_at = ?, asked_by = 'Sam' where id = ?").run(
		Date.now(),
		completedId
	);
	const sizes = [page.viewportSize()!, { width: 320, height: 640 }, { width: 1280, height: 800 }];
	await open(page, '/menu');
	const section = requestsSection(page);
	const row = section.getByRole('listitem');
	for (const size of sizes) {
		await page.setViewportSize(size);
		await expect(section.getByRole('link', { name: long })).toBeVisible();
		await expect(actions(page, long)).toBeVisible();
		// The note is cut off on its one line, and who asked shows whole (MEA-302).
		expect(await cutOff(row.locator('.request-note'))).toBe(true);
		expect(await askerShown(row)).toBe(true);
		expect(await sideways(page)).toBe(0);
	}
	// On its own page, a completed request's name and note show whole (MEA-316).
	await openCompleted(page);
	for (const size of sizes) {
		await page.setViewportSize(size);
		await expect(completedPage(page).getByText(restaurant, { exact: true })).toBeVisible();
		await expect(completedPage(page).getByText('n'.repeat(200), { exact: true })).toBeVisible();
		expect(await sideways(page)).toBe(0);
	}
});

test('requests a restaurant by name, listed after an older dish request, and removes it', async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	db.prepare(
		'insert into dish_requests (household_id, user_id, name, note, dish_id, created_at) values (?, ?, ?, null, ?, 1)'
	).run(person.householdId, person.userId, 'Gumbo', gumbo);
	await open(page, '/menu');
	await openRestaurantSheet(page);
	await restaurantField(page).fill('Olive Garden');
	await requestSheet(page).getByLabel('Note (optional)').fill('For her birthday');
	await requestSheet(page).getByRole('button', { name: 'Request', exact: true }).click();
	await expect(requestSheet(page)).toHaveCount(0);

	const section = requestsSection(page);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/, /^Eating out/]);
	const restaurant = section.getByRole('listitem').nth(1);
	await expect(restaurant.getByText('Olive Garden', { exact: true })).toBeVisible();
	await expect(restaurant.getByRole('link')).toHaveCount(0);
	await expect(restaurant.getByText('For her birthday')).toBeVisible();
	await expect(restaurant.getByText(/^Asked by Person$/)).toBeVisible();
	await expect(plusRequest(page)).toBeFocused();
	// It looks up and makes no dish.
	expect(dishCount(db, person.householdId)).toBe(1);

	await act(page, 'Olive Garden', 'Remove');
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
	expect(
		db
			.prepare('select name from dish_requests where household_id = ?')
			.pluck()
			.all(person.householdId)
	).toEqual(['Gumbo']);

	// Menu help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Menu' })).toContainText(
		'Tap + Request, then Dish or Restaurant, to add one'
	);
});

test('stops the restaurant at 80 characters and the note at 200, and needs a name', async ({
	page,
	person: _
}) => {
	await open(page, '/menu');
	await openRestaurantSheet(page);
	const sheet = requestSheet(page);
	const name = restaurantField(page);
	const note = sheet.getByLabel('Note (optional)');
	const nameFull = sheet.getByText("You've reached the 80-character limit.");
	const noteFull = sheet.getByText("You've reached the 200-character limit.");

	await name.click();
	await page.keyboard.insertText('a'.repeat(79));
	await expect(nameFull).toHaveCount(0);
	await page.keyboard.type('bcd');
	await expect(name).toHaveValue(`${'a'.repeat(79)}b`);
	await expect(nameFull).toBeVisible();
	await page.keyboard.press('Backspace');
	await expect(nameFull).toHaveCount(0);
	await page.keyboard.insertText('x'.repeat(30));
	await expect(name).toHaveValue(`${'a'.repeat(79)}x`);
	await expect(nameFull).toBeVisible();

	await note.click();
	await page.keyboard.insertText('n'.repeat(250));
	await expect(note).toHaveValue('n'.repeat(200));
	await expect(noteFull).toBeVisible();
	await page.keyboard.type('more');
	await expect(note).toHaveValue('n'.repeat(200));

	// Past the browser's own check, so the server's message shows.
	await name.fill('   ');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter a restaurant name');
	await expect(requestsSection(page).getByText('No requests yet.')).toBeVisible();
});

/** The week starting on `sunday` shows, at its own address. */
async function expectWeekShown(page: Page, sunday: string) {
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
	await expect(weekLabel(page)).toHaveText(weekName(sunday));
	await expect(day(page, sunday)).toBeVisible();
}

test('stays on the week shown after requesting a restaurant', async ({ page, person: _ }) => {
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	await openRestaurantSheet(page);
	await restaurantField(page).fill('Olive Garden');
	await requestSheet(page).getByRole('button', { name: 'Request', exact: true }).click();
	await expect(requestSheet(page)).toHaveCount(0);
	await expect(requestsSection(page).getByText('Olive Garden', { exact: true })).toBeVisible();
	await expectWeekShown(page, sunday);
});

test('stays on the week shown after requesting a dish (MEA-141)', async ({ page, db, person }) => {
	addRecipe(db, person.householdId, { name: 'Lasagna' });
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Lasagna');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByRole('link', { name: 'Lasagna' })).toBeVisible();
	await expectWeekShown(page, sunday);
});

test('stays on the week shown after restoring an archived dish and requesting it (MEA-141)', async ({
	page,
	db,
	person
}) => {
	addRecipe(db, person.householdId, { name: 'Chili', archived: true });
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	await openRequestSheet(page);
	const sheet = requestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Chili');
	await sheet.getByRole('button', { name: 'Request', exact: true }).click();
	const restore = page.getByRole('dialog', { name: 'Chili' });
	await restore.getByRole('button', { name: 'Restore it and request' }).click();
	await expect(restore).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByRole('link', { name: 'Chili' })).toBeVisible();
	await expectWeekShown(page, sunday);
});

// On a slow connection, Request showed nothing while the request was on its way, so it looked as
// if it had failed, and people closed the sheet or tapped again (MEA-200).
test('says Requesting… or Restoring… while a request is on its way, and sends it once (MEA-200)', async ({
	page,
	db,
	person
}) => {
	const chili = addRecipe(db, person.householdId, { name: 'Chili', archived: true });
	const sent: string[] = [];
	page.on('request', (request) => {
		const url = new URL(request.url());
		if (request.method() === 'POST' && url.pathname === '/menu') sent.push(url.search);
	});
	await open(page, '/menu');
	const sheet = requestSheet(page);
	const request = sheet.getByRole('button', { name: /^(Request|Requesting…)$/ });

	// A dish.
	await openRequestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Lasagna');
	let answer = await holdAnswers(page, (url) => url.search === '?/request');
	await request.click();
	await expect(request).toHaveText('Requesting…');
	await expect(request).toBeDisabled();
	// Tapped again meanwhile, it sends nothing more.
	await request.click({ force: true });
	answer();
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByRole('link', { name: 'Lasagna' })).toBeVisible();
	await expect(plusRequest(page)).toBeFocused();

	// A restaurant.
	await openRestaurantSheet(page);
	await restaurantField(page).fill('Olive Garden');
	answer = await holdAnswers(page, (url) => url.search === '?/requestRestaurant');
	await request.click();
	await expect(request).toHaveText('Requesting…');
	await expect(request).toBeDisabled();
	await request.click({ force: true });
	answer();
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByText('Olive Garden', { exact: true })).toBeVisible();
	await expect(plusRequest(page)).toBeFocused();

	// An archived dish, restored and requested.
	await openRequestSheet(page);
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('Chili');
	await request.click();
	const restoreSheet = page.getByRole('dialog', { name: 'Chili' });
	const restore = restoreSheet.getByRole('button', {
		name: /^(Restore it and request|Restoring…)$/
	});
	answer = await holdAnswers(page, (url) => url.search === '?/restoreRequest');
	await restore.click();
	await expect(restore).toHaveText('Restoring…');
	await expect(restore).toBeDisabled();
	await restore.click({ force: true });
	answer();
	await expect(restoreSheet).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect(requestsSection(page).getByRole('link', { name: 'Chili' })).toHaveAttribute(
		'href',
		`/recipes/${chili}`
	);
	await expect(plusRequest(page)).toBeFocused();

	expect(sent).toEqual(['?/request', '?/requestRestaurant', '?/request', '?/restoreRequest']);
});

test('stays on the week shown after removing a request (MEA-141)', async ({ page, db, person }) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	askFor(db, person, 'Gumbo', { dishId: gumbo });
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	const section = requestsSection(page);
	await act(page, 'Gumbo', 'Remove');
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await expectWeekShown(page, sunday);
});

test('drops the message under Requests when another week opens (MEA-147)', async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	askFor(db, person, 'Gumbo', { dishId: gumbo });
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	const section = requestsSection(page);

	// Meals refuses a request id it can't read, and Requests says so once its actions close.
	await actions(page, 'Gumbo').click();
	const sheet = actionsSheet(page, 'Gumbo');
	await sheet
		.locator('form[action="?/completeRequest"] input[name="id"]')
		.evaluate((input: HTMLInputElement) => (input.value = 'gumbo'));
	await sheet.getByRole('button', { name: 'Complete', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(section.getByRole('alert')).toBeVisible();

	await arrow(page, 'Previous week').click();
	await expectWeekShown(page, addDays(sunday, -7));
	await expect(section.getByRole('alert')).toHaveCount(0);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
});

// Requests on a date's page (design 6.12; 7, Dinner), under its dinners.

/** A request from the person, written straight to the database, and its id. */
function askFor(
	db: Database.Database,
	person: { userId: number; householdId: number },
	name: string,
	fields: { dishId?: number; note?: string; at?: number } = {}
): number {
	return Number(
		db
			.prepare(
				'insert into dish_requests (household_id, user_id, kind, name, note, dish_id, created_at) values (?, ?, ?, ?, ?, ?, ?)'
			)
			.run(
				person.householdId,
				person.userId,
				fields.dishId === undefined ? 'restaurant' : 'dish',
				name,
				fields.note ?? null,
				fields.dishId ?? null,
				fields.at ?? 1
			).lastInsertRowid
	);
}

/** The ids of the household's active requests: the ones not completed or removed. */
function requestIds(db: Database.Database, householdId: number) {
	return db
		.prepare(
			'select id from dish_requests where household_id = ? and completed_at is null order by id'
		)
		.pluck()
		.all(householdId);
}

function labelDinner(db: Database.Database, dinnerId: number, label: string) {
	db.prepare('update dinners set label = ? where id = ?').run(label, dinnerId);
}

test("lists the requests under a day's dinners, and adds one to the dinner that can have it", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, {
		note: 'Grandma visits',
		dishes: [[tacos, 'main']]
	});
	askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese', at: 1 });
	askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 2 });
	askFor(db, person, 'Gumbo', { dishId: gumbo, at: 3 });
	await open(page, `/menu/${date}`);

	const section = requestsSection(page);
	await expect(section.getByRole('listitem')).toHaveText([/^Lasagna/, /^Eating out/, /^Gumbo/]);
	const first = section.getByRole('listitem').first();
	const link = first.getByRole('link', { name: 'Lasagna' });
	await expect(link).toHaveAttribute('href', `/recipes/${lasagna}`);
	// A full-size tap target, as on the week (MEA-170).
	expect(await tapSize(link)).toBeGreaterThanOrEqual(44);
	await expect(first.getByText('Extra cheese')).toBeVisible();
	await expect(first.getByText(/^Asked by Person$/)).toBeVisible();
	// A restaurant request shows too, with its own Edit and Add.
	const restaurant = section.getByRole('listitem').nth(1);
	await expect(restaurant.getByText('Olive Garden', { exact: true })).toBeVisible();
	await expect(restaurant.getByText('For her birthday')).toBeVisible();
	await expect(restaurant.getByRole('link')).toHaveCount(0);
	await expect(restaurant.getByRole('button')).toHaveText(['Edit', 'Add']);
	await expect(restaurant.getByRole('button', { name: 'Edit Olive Garden' })).toBeVisible();
	await expect(restaurant.getByRole('button', { name: 'Add Olive Garden' })).toBeVisible();
	// Under the dinner.
	const dishesBox = await dishSection(page).boundingBox();
	const requestsBox = await section.boundingBox();
	expect(requestsBox!.y).toBeGreaterThan(dishesBox!.y + dishesBox!.height);

	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	// It says so where the request was, and reads it out.
	await expect(section.getByText('Added Lasagna.', { exact: true })).toBeFocused();
	await expect(section.getByRole('listitem')).toHaveText([/^Eating out/, /^Gumbo/]);
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Lasagna']);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue(
		'Grandma visits\nExtra cheese'
	);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		id: dinnerId,
		note: 'Grandma visits\nExtra cheese'
	});

	// The second dish is a Side, and its role can change.
	const role = page.getByLabel('Role for Lasagna');
	await expect(role).toHaveValue('side');
	await role.selectOption('dessert');
	await expect
		.poll(() => dinnerDishes(db, dinnerId))
		.toEqual([
			{ name: 'Chicken tacos', role: 'main' },
			{ name: 'Lasagna', role: 'dessert' }
		]);

	// Dinner help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Dinner' })).toContainText(
		'Add puts a requested dish or restaurant on this day'
	);
	await page.keyboard.press('Escape');

	// Its recipe stays, and the week's list no longer has it: it's completed.
	expect(dishCount(db, person.householdId)).toBe(3);
	await open(page, '/menu');
	await expect(requestsSection(page).getByRole('listitem')).toHaveText([/^Eating out/, /^Gumbo/]);
	await openCompleted(page);
	const done = completedPage(page).getByRole('listitem');
	await expect(done).toHaveText([/^Lasagna/]);
	await expect(done.getByText('Extra cheese')).toBeVisible();
	await expect(done.getByText(`Completed ${dayLabel(today())}`)).toBeVisible();
});

test('asks which dinner when several can have dishes, and labels a new one when none can', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	askFor(db, person, 'Lasagna', { dishId: lasagna, at: 1 });
	askFor(db, person, 'Gumbo', { dishId: gumbo, note: 'Mild', at: 2 });
	const section = requestsSection(page);

	// Two dinners that can have dishes: the person picks one.
	const two = addDays(today(), 1);
	const adults = addDinner(db, person.householdId, two, { type: 'going' });
	const kids = addDinner(db, person.householdId, two);
	labelDinner(db, adults, 'Adults');
	labelDinner(db, kids, 'Kids');
	await open(page, `/menu/${two}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	const pick = page.getByRole('dialog', { name: 'Add Lasagna' });
	await expect(pick).toContainText('Which dinner should it go on?');
	await expect(pick.getByRole('button', { name: 'Adults' })).toBeVisible();
	await pick.getByRole('button', { name: 'Kids' }).click();
	await expect(pick).toBeHidden();
	await expect(section.getByText('Added Lasagna to Kids.', { exact: true })).toBeFocused();
	await expect(
		page
			.getByRole('region', { name: 'Kids' })
			.getByRole('region', { name: 'Dishes' })
			.getByRole('link')
	).toHaveText(['Lasagna']);
	expect(dinnerDishes(db, kids)).toEqual([{ name: 'Lasagna', role: 'main' }]);
	expect(dinnerDishes(db, adults)).toEqual([]);

	// One dinner that can't have dishes: a new Cooking at home dinner, asking for both labels.
	const one = addDays(today(), 2);
	addDinner(db, person.householdId, one, { type: 'eat_out', note: 'Pizza' });
	await open(page, `/menu/${one}`);
	await section.getByRole('button', { name: 'Add Gumbo' }).click();
	const labels = page.getByRole('dialog', { name: 'Add Gumbo' });
	await expect(labels).toContainText(
		"This day's dinner can't have dishes, so Gumbo goes on a new Cooking at home dinner."
	);
	await labels.getByLabel('Label for the dinner already planned').fill('Adults');
	await labels.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(labels.getByRole('alert')).toHaveText('Enter a label for each dinner');
	expect(requestIds(db, person.householdId)).toHaveLength(1);
	await labels.getByLabel('Label for the new dinner').fill('Kids');
	await labels.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(labels).toBeHidden();
	await expect(section.getByText('Added Gumbo to Kids.', { exact: true })).toBeFocused();
	const newKids = page.getByRole('region', { name: 'Kids' });
	await expect(
		newKids.getByRole('button', { name: 'Cooking at home', exact: true })
	).toHaveAttribute('aria-pressed', 'true');
	await expect(newKids.getByRole('region', { name: 'Dishes' }).getByRole('link')).toHaveText([
		'Gumbo'
	]);
	await expect(newKids.getByLabel('Note', { exact: true })).toHaveValue('Mild');
	await expect(
		page.getByRole('region', { name: 'Adults' }).getByLabel('Note', { exact: true })
	).toHaveValue('Pizza');
	await expect(section.getByText('No requests yet.')).toBeVisible();
});

test("asks again where a requested dish goes when someone else changed the day's dinners (MEA-146)", async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	askFor(db, person, 'Gumbo', { dishId: gumbo, at: 1 });
	askFor(db, person, 'Lasagna', { dishId: lasagna, at: 2 });
	const section = requestsSection(page);

	// The day's dinner can't have dishes, so the sheet asks for labels for a new one. Someone else
	// adds a dinner meanwhile, Cooking at home, which can.
	const one = addDays(today(), 1);
	const out = addDinner(db, person.householdId, one, { type: 'eat_out', note: 'Pizza' });
	await open(page, `/menu/${one}`);
	await section.getByRole('button', { name: 'Add Gumbo' }).click();
	const labels = page.getByRole('dialog', { name: 'Add Gumbo' });
	await labels.getByLabel('Label for the dinner already planned').fill('Adults');
	await labels.getByLabel('Label for the new dinner').fill('Kids');
	labelDinner(db, out, 'Adults');
	const kids = addDinner(db, person.householdId, one);
	labelDinner(db, kids, 'Kids');
	await labels.getByRole('button', { name: 'Add', exact: true }).click();
	// Add asks nothing now, so the sheet closes and the requests say why.
	await expect(labels).toBeHidden();
	await expect(section.getByRole('alert')).toHaveText(DAY_CHANGED);
	await expect(page.getByRole('region', { name: 'Kids' })).toBeVisible();
	expect(dinnerDishes(db, kids)).toEqual([]);
	expect(requestIds(db, person.householdId)).toHaveLength(2);
	// Add then puts it on the one dinner that can have it.
	await section.getByRole('button', { name: 'Add Gumbo' }).click();
	await expect(section.getByText('Added Gumbo to Kids.', { exact: true })).toBeFocused();
	expect(dinnerDishes(db, kids)).toEqual([{ name: 'Gumbo', role: 'main' }]);
	expect(dinnerRows(db, person.householdId, one)).toHaveLength(2);

	// Two dinners can have it, so the sheet asks which. Someone else clears one and adds another
	// meanwhile.
	const two = addDays(today(), 2);
	const adults = addDinner(db, person.householdId, two);
	const teens = addDinner(db, person.householdId, two, { type: 'going' });
	labelDinner(db, adults, 'Adults');
	labelDinner(db, teens, 'Teens');
	await open(page, `/menu/${two}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	const pick = page.getByRole('dialog', { name: 'Add Lasagna' });
	await expect(pick.getByRole('button', { name: 'Teens' })).toBeVisible();
	db.prepare('delete from dinners where id = ?').run(teens);
	const guests = addDinner(db, person.householdId, two);
	labelDinner(db, guests, 'Guests');
	await pick.getByRole('button', { name: 'Teens' }).click();
	await expect(pick.getByRole('alert')).toHaveText(DAY_CHANGED);
	await expect(pick.getByRole('button', { name: 'Remove request' })).toHaveCount(0);
	// It asks again from the dinners as they are now.
	await expect(pick.getByRole('button', { name: 'Teens' })).toHaveCount(0);
	await expect(pick.getByRole('button', { name: 'Adults' })).toBeVisible();
	await pick.getByRole('button', { name: 'Guests' }).click();
	await expect(pick).toBeHidden();
	await expect(section.getByText('Added Lasagna to Guests.', { exact: true })).toBeFocused();
	expect(dinnerDishes(db, guests)).toEqual([{ name: 'Lasagna', role: 'main' }]);
	expect(dinnerDishes(db, adults)).toEqual([]);
	await expect(section.getByText('No requests yet.')).toBeVisible();
});

test("plans a day with no dinner, and changes nothing when a request can't go on the day", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const request = askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese' });
	const section = requestsSection(page);

	// Five dinners, none of which can have dishes.
	const full = addDays(today(), 1);
	for (const label of ['A', 'B', 'C', 'D', 'E']) {
		labelDinner(db, addDinner(db, person.householdId, full, { type: 'eat_out' }), label);
	}
	await open(page, `/menu/${full}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(section.getByRole('alert')).toHaveText(
		'This day already has 5 dinners, and none can have dishes. Switch one to Cooking at home or Bringing a dish to add dishes.'
	);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	// Only a dish already on the dinner offers to remove the request (MEA-198).
	await expect(section.getByRole('button', { name: 'Remove request' })).toHaveCount(0);

	// The dish is already on the day's dinner.
	const twice = addDays(today(), 2);
	addDinner(db, person.householdId, twice, { dishes: [[lasagna, 'main']] });
	await open(page, `/menu/${twice}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(section.getByRole('alert')).toHaveText('Lasagna is already on this dinner');
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	expect(requestIds(db, person.householdId)).toEqual([request]);

	// A day with no dinner is planned as Cooking at home, at the usual servings.
	const empty = addDays(today(), 3);
	await open(page, `/menu/${empty}`);
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(section.getByText('Added Lasagna.', { exact: true })).toBeFocused();
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	await expect(page.getByText('Not planned yet.')).toHaveCount(0);
	await expect(moveButton(page)).toBeVisible();
	expect(dinnerRow(db, person.householdId, empty)).toMatchObject({
		type: 'cook',
		note: 'Extra cheese',
		servings: 4
	});
	await expect(section.getByText('No requests yet.')).toBeVisible();
});

test('offers to remove a request whose dish is already on the dinner, beside the message or in the sheet (MEA-198)', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const first = askFor(db, person, 'Lasagna', { dishId: lasagna, at: 1 });
	const other = askFor(db, person, 'Gumbo', { dishId: gumbo, at: 2 });
	const section = requestsSection(page);
	const remove = section.getByRole('button', { name: 'Remove request' });
	const removed = section.getByText('Removed the Lasagna request.', { exact: true });
	const countRequests = db.prepare('select count(*) from dish_requests where id = ?').pluck();

	// The day's only dinner has it: Remove request shows beside the message, and only there.
	const date = addDays(today(), 1);
	const dinnerId = addDinner(db, person.householdId, date, { dishes: [[lasagna, 'main']] });
	await open(page, `/menu/${date}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	const message = section.getByRole('alert');
	await expect(message).toHaveText('Lasagna is already on this dinner');
	await expect(remove).toBeVisible();
	const said = (await message.boundingBox())!;
	const button = (await remove.boundingBox())!;
	expect(button.x).toBeGreaterThanOrEqual(said.x + said.width);
	expect(button.y).toBeLessThan(said.y + said.height);
	expect(button.y + button.height).toBeGreaterThan(said.y);
	const gumboRow = section.getByRole('listitem').filter({ hasText: 'Gumbo' });
	await expect(gumboRow.getByRole('button')).toHaveText(['Edit', 'Add']);
	await remove.click();
	await expect(removed).toBeFocused();
	await expect(section.getByRole('alert')).toHaveCount(0);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
	// Gone for good, not completed, and the dinner stays as it was.
	expect(countRequests.get(first)).toBe(0);
	expect(dinnerDishes(db, dinnerId)).toEqual([{ name: 'Lasagna', role: 'main' }]);
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	await open(page, '/menu');
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
	await openCompleted(page);
	await expect(completedPage(page).getByText('No completed requests yet.')).toBeVisible();

	// Picked in the sheet: it shows there, and the other dinner can still have it.
	const two = addDays(today(), 2);
	const adults = addDinner(db, person.householdId, two, { dishes: [[lasagna, 'main']] });
	const kids = addDinner(db, person.householdId, two);
	labelDinner(db, adults, 'Adults');
	labelDinner(db, kids, 'Kids');
	const second = askFor(db, person, 'Lasagna', { dishId: lasagna, at: 3 });
	await open(page, `/menu/${two}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	const pick = page.getByRole('dialog', { name: 'Add Lasagna' });
	await pick.getByRole('button', { name: 'Adults' }).click();
	await expect(pick.getByRole('alert')).toHaveText('Lasagna is already on this dinner');
	await expect(pick.getByRole('button', { name: 'Kids' })).toBeVisible();
	await pick.getByRole('button', { name: 'Remove request' }).click();
	await expect(pick).toBeHidden();
	await expect(removed).toBeFocused();
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
	expect(countRequests.get(second)).toBe(0);
	expect(dinnerDishes(db, adults)).toEqual([{ name: 'Lasagna', role: 'main' }]);
	expect(dinnerDishes(db, kids)).toEqual([]);

	// Someone completed it meanwhile: it stays completed, and the page shows the requests as they
	// are now (6.11).
	const third = askFor(db, person, 'Lasagna', { dishId: lasagna, at: 4 });
	await open(page, `/menu/${date}`);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(message).toHaveText('Lasagna is already on this dinner');
	db.prepare("update dish_requests set completed_at = ?, asked_by = 'Sam' where id = ?").run(
		Date.now(),
		third
	);
	await remove.click();
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/]);
	await expect(section.getByRole('alert')).toHaveCount(0);
	await expect(removed).toHaveCount(0);
	expect(requestIds(db, person.householdId)).toEqual([other]);
	expect(countRequests.get(third)).toBe(1);
});

test('adds a request tapped while the type planning the day is on its way to the dinner it planned', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese' });
	const section = requestsSection(page);
	const date = addDays(today(), 1);
	await open(page, `/menu/${date}`);
	const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
	await typeButton(page, 'Bringing a dish').click();
	await expect.poll(() => dinnerRow(db, person.householdId, date)?.type).toBe('going');
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	typeAnswered();

	await expect(section.getByText('Added Lasagna.', { exact: true })).toBeFocused();
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRows(db, person.householdId, date)).toEqual([
		expect.objectContaining({ type: 'going', note: 'Extra cheese' })
	]);
	await expect(section.getByText('No requests yet.')).toBeVisible();
});

test("keeps what was typed, with the request's note on the end of a typed note", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese', at: 1 });
	const gumboRequest = askFor(db, person, 'Gumbo', { dishId: gumbo, at: 2 });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { note: 'Grandma visits' });
	await open(page, `/menu/${date}`);
	const note = page.getByLabel('Note', { exact: true });
	const servings = page.getByLabel('Servings', { exact: true });
	await note.fill('Grandma and Grandpa visit');
	await servings.fill('6');
	const section = requestsSection(page);
	await section.getByRole('button', { name: 'Add Lasagna' }).click();
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	await expect(note).toHaveValue('Grandma and Grandpa visit\nExtra cheese');
	await expect(servings).toHaveValue('6');
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		note: 'Grandma visits\nExtra cheese',
		servings: 4
	});

	// Someone else removed the other request meanwhile.
	db.prepare('delete from dish_requests where id = ?').run(gumboRequest);
	await section.getByRole('button', { name: 'Add Gumbo' }).click();
	await expect(section.getByRole('alert')).toHaveText(
		'Someone completed or removed that request, so nothing was added.'
	);
	await expect(section.getByText('No requests yet.')).toBeVisible();
	await expect(dishLinks(page)).toHaveText(['Lasagna']);
	await expect(note).toHaveValue('Grandma and Grandpa visit\nExtra cheese');

	await saveToWeek(page, date);
	expect(dinnerRow(db, person.householdId, date)).toMatchObject({
		note: 'Grandma and Grandpa visit\nExtra cheese',
		servings: 6
	});
});

test("fits a day's requests on a phone, and shows them on a computer", async ({
	page,
	db,
	person
}) => {
	const long = 'Grandmas'.repeat(10);
	const dishId = addRecipe(db, person.householdId, { name: long });
	askFor(db, person, long, { dishId, note: 'n'.repeat(200) });
	await open(page, `/menu/${addDays(today(), 1)}`);
	await expect(requestsSection(page).getByRole('link', { name: long })).toBeVisible();
	await expect(requestsSection(page).getByRole('button', { name: `Edit ${long}` })).toBeVisible();
	expect(await sideways(page)).toBe(0);

	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(requestsSection(page).getByRole('button', { name: `Edit ${long}` })).toBeVisible();
	await expect(requestsSection(page).getByRole('button', { name: `Add ${long}` })).toBeVisible();
	expect(await sideways(page)).toBe(0);
});

test('adds a requested restaurant to a day with no dinner, as Eating out there with its note', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	askFor(db, person, 'Lasagna', { dishId: lasagna, at: 1 });
	askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 2 });
	const date = addDays(today(), 1);
	await open(page, `/menu/${date}`);
	const section = requestsSection(page);
	const note = page.getByLabel('Note', { exact: true });
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	// Typed and not saved, so it waits for Save, with the request's note on its end.
	await note.fill('Dress up');

	await section.getByRole('button', { name: 'Add Olive Garden' }).click();
	await expect(section.getByText('Added Olive Garden.', { exact: true })).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.getByText('Not planned yet.')).toHaveCount(0);
	await expect(moveButton(page)).toBeVisible();
	await expect(typeButton(page, 'Eating out')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Restaurant', { exact: true })).toHaveValue('Olive Garden');
	await expect(note).toHaveValue('Dress up\nFor her birthday');
	await expect(section.getByRole('listitem')).toHaveText([/^Lasagna/]);
	expect(dinnerRows(db, person.householdId, date)).toEqual([
		{
			id: expect.any(Number),
			label: null,
			type: 'eat_out',
			restaurant: 'Olive Garden',
			note: 'For her birthday'
		}
	]);

	// Save keeps both notes, and the week shows the restaurant, without the request.
	await saveToWeek(page, date);
	await expect(day(page, date).locator('.lead')).toHaveText('Olive Garden');
	await expect(day(page, date).locator('.note')).toHaveText('Dress up\nFor her birthday');
	expect(dinnerRows(db, person.householdId, date)).toMatchObject([
		{ restaurant: 'Olive Garden', note: 'Dress up\nFor her birthday' }
	]);
	await expect(requestsSection(page).getByRole('listitem')).toHaveText([/^Lasagna/]);
});

test("asks for labels to add a requested restaurant beside a day's dinners, up to 5", async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 1 });
	askFor(db, person, 'Taco Bar', { at: 2 });
	const section = requestsSection(page);

	// One dinner: it keeps its type, dishes and note, and both dinners get labels.
	const one = addDays(today(), 1);
	const home = addDinner(db, person.householdId, one, {
		note: 'Grandma visits',
		dishes: [[tacos, 'main']]
	});
	await open(page, `/menu/${one}`);
	await section.getByRole('button', { name: 'Add Olive Garden' }).click();
	const labels = page.getByRole('dialog', { name: 'Add Olive Garden' });
	await expect(labels).toContainText(
		'Olive Garden goes on a new Eating out dinner. Give each dinner a label, such as Kids or Adults.'
	);
	await labels.getByLabel('Label for the dinner already planned').fill('Kids');
	await labels.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(labels.getByRole('alert')).toHaveText('Enter a label for each dinner');
	expect(requestIds(db, person.householdId)).toHaveLength(2);
	await labels.getByLabel('Label for the new dinner').fill('Adults');
	await labels.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(labels).toBeHidden();
	await expect(section.getByText('Added Olive Garden to Adults.', { exact: true })).toBeFocused();
	const adults = page.getByRole('region', { name: 'Adults' });
	await expect(
		adults.getByRole('button', { name: 'Eating out', exact: true })
	).toHaveAttribute('aria-pressed', 'true');
	await expect(adults.getByLabel('Restaurant', { exact: true })).toHaveValue('Olive Garden');
	await expect(adults.getByLabel('Note', { exact: true })).toHaveValue('For her birthday');
	const kids = page.getByRole('region', { name: 'Kids' });
	await expect(
		kids.getByRole('button', { name: 'Cooking at home', exact: true })
	).toHaveAttribute('aria-pressed', 'true');
	await expect(kids.getByRole('region', { name: 'Dishes' }).getByRole('link')).toHaveText([
		'Chicken tacos'
	]);
	await expect(kids.getByLabel('Note', { exact: true })).toHaveValue('Grandma visits');
	expect(dinnerRows(db, person.householdId, one)).toEqual([
		{ id: home, label: 'Kids', type: 'cook', restaurant: null, note: 'Grandma visits' },
		{
			id: expect.any(Number),
			label: 'Adults',
			type: 'eat_out',
			restaurant: 'Olive Garden',
			note: 'For her birthday'
		}
	]);
	expect(dinnerDishes(db, home)).toEqual([{ name: 'Chicken tacos', role: 'main' }]);

	// Four dinners: only the new one needs a label, and it's the day's fifth.
	const four = addDays(today(), 2);
	for (const label of ['A', 'B', 'C', 'D']) {
		labelDinner(db, addDinner(db, person.householdId, four, { type: 'leftovers' }), label);
	}
	await open(page, `/menu/${four}`);
	await section.getByRole('button', { name: 'Add Taco Bar' }).click();
	const fifth = page.getByRole('dialog', { name: 'Add Taco Bar' });
	await expect(fifth).toContainText(
		'Taco Bar goes on a new Eating out dinner. Give it a label, such as Kids or Adults.'
	);
	await expect(fifth.getByLabel('Label for the dinner already planned')).toHaveCount(0);
	await fifth.getByLabel('Label for the new dinner').fill('E');
	await fifth.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(section.getByText('Added Taco Bar to E.', { exact: true })).toBeFocused();
	const fiveDinners = dinnerRows(db, person.householdId, four);
	expect(fiveDinners.map(({ label, type, restaurant }) => [label, type, restaurant])).toEqual([
		['A', 'leftovers', null],
		['B', 'leftovers', null],
		['C', 'leftovers', null],
		['D', 'leftovers', null],
		['E', 'eat_out', 'Taco Bar']
	]);
	await expect(page.getByRole('button', { name: 'Add a dinner' })).toHaveCount(0);
	await expect(page.getByText('This day already has 5 dinners. Clear one to add another.', { exact: true })).toBeVisible();
	await expect(section.getByText('No requests yet.')).toBeVisible();
});

test("changes nothing when a requested restaurant can't go on the day", async ({
	page,
	db,
	person
}) => {
	const kept = askFor(db, person, 'Olive Garden', { at: 1 });
	const removed = askFor(db, person, 'Taco Bar', { at: 2 });
	const section = requestsSection(page);

	// Five dinners, the most a day can have.
	const full = addDays(today(), 1);
	for (const label of ['A', 'B', 'C', 'D', 'E']) {
		labelDinner(db, addDinner(db, person.householdId, full, { type: 'eat_out' }), label);
	}
	const before = dinnerRows(db, person.householdId, full);
	await open(page, `/menu/${full}`);
	await section.getByRole('button', { name: 'Add Olive Garden' }).click();
	await expect(section.getByRole('alert')).toHaveText(
		'This day already has 5 dinners. Clear one to add another.'
	);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(dinnerRows(db, person.householdId, full)).toEqual(before);
	expect(requestIds(db, person.householdId)).toEqual([kept, removed]);

	// Someone else removed it after the page opened.
	const empty = addDays(today(), 2);
	await open(page, `/menu/${empty}`);
	db.prepare('delete from dish_requests where id = ?').run(removed);
	await section.getByRole('button', { name: 'Add Taco Bar' }).click();
	await expect(section.getByRole('alert')).toHaveText(
		'Someone completed or removed that request, so nothing was added.'
	);
	await expect(section.getByRole('listitem')).toHaveText([/^Eating out/]);
	await expect(section.getByRole('button', { name: 'Add Olive Garden' })).toBeVisible();
	await expect(page.getByText('Not planned yet.')).toBeVisible();
	expect(dinnerRows(db, person.householdId, empty)).toEqual([]);
	expect(requestIds(db, person.householdId)).toEqual([kept]);
});

test("asks again for a requested restaurant's labels when someone else changed the day's dinners (MEA-146)", async ({
	page,
	db,
	person
}) => {
	askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 1 });
	const tacoBar = askFor(db, person, 'Taco Bar', { at: 2 });
	const section = requestsSection(page);

	// The day has one dinner, so the sheet asks for both labels. Someone else adds a second
	// meanwhile, labeling both.
	const date = addDays(today(), 1);
	const home = addDinner(db, person.householdId, date, { note: 'Grandma visits' });
	await open(page, `/menu/${date}`);
	await section.getByRole('button', { name: 'Add Olive Garden' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add Olive Garden' });
	const firstLabel = sheet.getByLabel('Label for the dinner already planned');
	const newLabel = sheet.getByLabel('Label for the new dinner');
	await firstLabel.fill('Kids');
	await newLabel.fill('Adults');
	labelDinner(db, home, 'Family');
	const lunch = addDinner(db, person.householdId, date, { type: 'leftovers' });
	labelDinner(db, lunch, 'Lunch');
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText(DAY_CHANGED);
	// It asks again, now only for the new dinner's label, as typed.
	await expect(sheet).toContainText(
		'Olive Garden goes on a new Eating out dinner. Give it a label, such as Kids or Adults.'
	);
	await expect(firstLabel).toHaveCount(0);
	await expect(newLabel).toHaveValue('Adults');
	expect(dinnerRows(db, person.householdId, date)).toHaveLength(2);
	expect(requestIds(db, person.householdId)).toHaveLength(2);
	// So trying again adds it.
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(sheet).toBeHidden();
	await expect(section.getByText('Added Olive Garden to Adults.', { exact: true })).toBeFocused();
	expect(dinnerRows(db, person.householdId, date)).toEqual([
		{ id: home, label: 'Family', type: 'cook', restaurant: null, note: 'Grandma visits' },
		{ id: lunch, label: 'Lunch', type: 'leftovers', restaurant: null, note: null },
		{
			id: expect.any(Number),
			label: 'Adults',
			type: 'eat_out',
			restaurant: 'Olive Garden',
			note: 'For her birthday'
		}
	]);
	expect(requestIds(db, person.householdId)).toEqual([tacoBar]);

	// The day has four dinners, so the sheet asks for the new one's label. Someone else adds a fifth
	// meanwhile, so it can't go on the day: Add asks nothing now, and the requests say why.
	const four = addDays(today(), 2);
	for (const label of ['A', 'B', 'C', 'D']) {
		labelDinner(db, addDinner(db, person.householdId, four, { type: 'leftovers' }), label);
	}
	await open(page, `/menu/${four}`);
	await section.getByRole('button', { name: 'Add Taco Bar' }).click();
	const fifth = page.getByRole('dialog', { name: 'Add Taco Bar' });
	await fifth.getByLabel('Label for the new dinner').fill('F');
	labelDinner(db, addDinner(db, person.householdId, four, { type: 'leftovers' }), 'E');
	await fifth.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(fifth).toBeHidden();
	await expect(section.getByRole('alert')).toHaveText(
		'This day already has 5 dinners. Clear one to add another.'
	);
	expect(dinnerRows(db, person.householdId, four).map(({ label }) => label)).toEqual([
		'A',
		'B',
		'C',
		'D',
		'E'
	]);
	expect(requestIds(db, person.householdId)).toEqual([tacoBar]);
});

test('fits a long requested restaurant on a phone and a computer, on the day and the week', async ({
	page,
	db,
	person
}) => {
	// 80 characters without a space, the longest a restaurant can be.
	const long = `${'Trattoria'.repeat(8)}Romanaaa`;
	askFor(db, person, long, { note: 'n'.repeat(200) });
	const date = addDays(today(), 1);
	const restaurant = page.getByLabel('Restaurant', { exact: true });
	await open(page, `/menu/${date}`);
	await requestsSection(page).getByRole('button', { name: `Add ${long}` }).click();
	await expect(restaurant).toHaveValue(long);
	expect(await sideways(page)).toBe(0);
	await page.getByRole('link', { name: /^‹ Week of/ }).click();
	await expect(day(page, date).locator('.lead')).toHaveText(long);
	expect(await sideways(page)).toBe(0);

	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(day(page, date).locator('.lead')).toBeVisible();
	expect(await sideways(page)).toBe(0);
	await day(page, date).click();
	await expect(restaurant).toHaveValue(long);
	expect(await sideways(page)).toBe(0);
});

// Editing a request (design 6.12, MEA-251), on the Menu and on a date's page.

function editSheet(page: Page) {
	return page.getByRole('dialog', { name: 'Edit request' });
}

/** What a request has as stored, which Edit changes only the name, note and recipe of. */
function requestRow(db: Database.Database, requestId: number) {
	return db
		.prepare(
			'select user_id as userId, kind, name, note, dish_id as dishId, created_at as createdAt, completed_at as completedAt from dish_requests where id = ?'
		)
		.get(requestId) as {
		userId: number | null;
		kind: string;
		name: string;
		note: string | null;
		dishId: number | null;
		createdAt: number;
		completedAt: number | null;
	};
}

function archivedNow(db: Database.Database, dishId: number) {
	return db.prepare('select archived_at is not null from dishes where id = ?').pluck().get(dishId);
}

test('edits a dish request on the Menu, its note alone or its name too, and Cancel changes nothing', async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const request = askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese', at: 1 });
	askFor(db, person, 'Olive Garden', { at: 2 });
	const before = requestRow(db, request);
	const sunday = sundayOf(addDays(today(), 21));
	await open(page, `/menu?week=${sunday}`);
	const section = requestsSection(page);
	const sheet = editSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const note = sheet.getByLabel('Note (optional)');
	const save = sheet.getByRole('button', { name: 'Save', exact: true });

	// Edit is in the actions of the request's ⋯, its only button, and opens in their place
	// (MEA-302). The sheet shows the request as it is. Cancel changes nothing, focus goes back to
	// ⋯, and the next Edit starts again from the request.
	await expect(section.getByRole('listitem').first().getByRole('button')).toHaveAccessibleName(
		'Actions for Lasagna, asked by Person'
	);
	await act(page, 'Lasagna', 'Edit');
	await expect(actionsSheet(page, 'Lasagna')).toHaveCount(0);
	await expect(dish).toHaveValue('Lasagna');
	await expect(note).toHaveValue('Extra cheese');
	await dish.fill('');
	await page.keyboard.insertText('a'.repeat(90));
	await expect(dish).toHaveValue('a'.repeat(80));
	await expect(sheet.getByText("You've reached the 80-character limit.")).toBeVisible();
	await note.fill('Extra sauce');
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(actions(page, 'Lasagna')).toBeFocused();
	await expect(section.getByText('Extra cheese')).toBeVisible();
	expect(requestRow(db, request)).toEqual(before);
	await act(page, 'Lasagna', 'Edit');
	await expect(dish).toHaveValue('Lasagna');
	await expect(note).toHaveValue('Extra cheese');

	// The note alone keeps the name, the link, who asked and when.
	await note.fill('Extra sauce');
	await save.click();
	await expect(sheet).toHaveCount(0);
	await expect(section.getByText('Extra sauce')).toBeVisible();
	await expect(section.getByRole('link', { name: 'Lasagna' })).toHaveAttribute(
		'href',
		`/recipes/${lasagna}`
	);
	await expect(actions(page, 'Lasagna')).toBeFocused();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
	expect(requestRow(db, request)).toEqual({ ...before, note: 'Extra sauce' });

	// A recipe's name links to it, and the recipe it linked to stays as it is.
	await act(page, 'Lasagna', 'Edit');
	await dish.fill('gum');
	await sheet.getByRole('option', { name: 'Gumbo' }).click();
	await save.click();
	await expect(sheet).toHaveCount(0);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/, /^Eating out/]);
	await expect(section.getByRole('link', { name: 'Gumbo' })).toHaveAttribute(
		'href',
		`/recipes/${gumbo}`
	);
	await expect(section.getByText('Extra sauce')).toBeVisible();
	expect(requestRow(db, request)).toEqual({
		...before,
		name: 'Gumbo',
		note: 'Extra sauce',
		dishId: gumbo
	});

	// A new name with a new note adds the name to Recipes and links to it.
	await act(page, 'Gumbo', 'Edit');
	await dish.fill('Shrimp boil');
	await note.fill('With corn');
	await save.click();
	await expect(sheet).toHaveCount(0);
	const boil = db
		.prepare('select id, servings from dishes where household_id = ? and name = ?')
		.get(person.householdId, 'Shrimp boil') as { id: number; servings: number };
	expect(boil.servings).toBe(4);
	const first = section.getByRole('listitem').first();
	await expect(first.getByRole('link', { name: 'Shrimp boil' })).toHaveAttribute(
		'href',
		`/recipes/${boil.id}`
	);
	await expect(first.getByText('With corn')).toBeVisible();
	await expect(first.getByText(/^Asked by Person$/)).toBeVisible();
	expect(requestRow(db, request)).toEqual({
		...before,
		name: 'Shrimp boil',
		note: 'With corn',
		dishId: boil.id
	});
	expect(archivedNow(db, lasagna)).toBe(0);
	expect(dishCount(db, person.householdId)).toBe(3);

	// Menu help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Menu' })).toContainText(
		"Edit changes a request's name or note."
	);
});

test('offers to restore an archived recipe a request is renamed to, and Cancel leaves the request as it was', async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const chili = addRecipe(db, person.householdId, { name: 'Chili', archived: true });
	const request = askFor(db, person, 'Gumbo', { dishId: gumbo, note: 'Extra okra' });
	const before = requestRow(db, request);
	await open(page, '/menu');
	const section = requestsSection(page);
	const sheet = editSheet(page);
	const dish = sheet.getByRole('combobox', { name: 'Dish' });
	const save = sheet.getByRole('button', { name: 'Save', exact: true });
	await act(page, 'Gumbo', 'Edit');
	await dish.fill('chili');
	await sheet.getByLabel('Note (optional)').fill('Extra beans');
	await save.click();

	// Cancel changes nothing and goes back to the sheet, with what was typed.
	const dialog = page.getByRole('dialog', { name: 'Chili' });
	await expect(dialog).toContainText('Chili is archived. Restore it and save the request?');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(dish).toHaveValue('chili');
	expect(requestRow(db, request)).toEqual(before);
	expect(archivedNow(db, chili)).toBe(1);

	await save.click();
	await dialog.getByRole('button', { name: 'Restore it and save' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect(section.getByRole('link', { name: 'chili' })).toHaveAttribute(
		'href',
		`/recipes/${chili}`
	);
	await expect(section.getByText('Extra beans')).toBeVisible();
	await expect(actions(page, 'chili')).toBeFocused();
	expect(requestRow(db, request)).toEqual({
		...before,
		name: 'chili',
		note: 'Extra beans',
		dishId: chili
	});
	expect(archivedNow(db, chili)).toBe(0);
	// Gumbo stays in Recipes as it was.
	expect(archivedNow(db, gumbo)).toBe(0);
	expect(dishCount(db, person.householdId)).toBe(2);
});

test('edits a restaurant request, stops its fields at their limits, and changes nothing when the save is refused', async ({
	page,
	db,
	person
}) => {
	const request = askFor(db, person, 'Olive Garden', { note: 'For her birthday' });
	const before = requestRow(db, request);
	await open(page, '/menu');
	const section = requestsSection(page);
	const sheet = editSheet(page);
	const name = sheet.getByRole('textbox', { name: 'Restaurant', exact: true });
	const note = sheet.getByLabel('Note (optional)');
	const nameFull = sheet.getByText("You've reached the 80-character limit.");
	const noteFull = sheet.getByText("You've reached the 200-character limit.");
	await act(page, 'Olive Garden', 'Edit');
	await expect(name).toHaveValue('Olive Garden');
	await expect(note).toHaveValue('For her birthday');
	await expect(sheet.getByRole('combobox')).toHaveCount(0);

	await name.fill('');
	await page.keyboard.insertText('a'.repeat(79));
	await expect(nameFull).toHaveCount(0);
	await page.keyboard.type('bcd');
	await expect(name).toHaveValue(`${'a'.repeat(79)}b`);
	await expect(nameFull).toBeVisible();
	await note.fill('');
	await page.keyboard.insertText('n'.repeat(250));
	await expect(note).toHaveValue('n'.repeat(200));
	await expect(noteFull).toBeVisible();

	// Past the browser's own check, so the server's message shows.
	await name.fill('   ');
	await sheet.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter a restaurant name');
	expect(requestRow(db, request)).toEqual(before);

	await name.fill('Taco Bar');
	await note.fill('Downtown');
	await sheet.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	const row = section.getByRole('listitem');
	await expect(row).toHaveText([/^Eating out/]);
	await expect(row.getByText('Taco Bar', { exact: true })).toBeVisible();
	await expect(row.getByText('Downtown')).toBeVisible();
	await expect(row.getByRole('link')).toHaveCount(0);
	await expect(row.getByText(/^Asked by Person$/)).toBeVisible();
	expect(requestRow(db, request)).toEqual({ ...before, name: 'Taco Bar', note: 'Downtown' });
	expect(dishCount(db, person.householdId)).toBe(0);
});

test("edits requests on a day's page, keeping what's typed for its dinner, and Add uses what was saved", async ({
	page,
	db,
	person
}) => {
	const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date, { dishes: [[tacos, 'main']] });
	const dishRequest = askFor(db, person, 'Lasagna', { dishId: lasagna, note: 'Extra cheese', at: 1 });
	const restaurantRequest = askFor(db, person, 'Olive Garden', { note: 'For her birthday', at: 2 });
	const restaurantBefore = requestRow(db, restaurantRequest);
	await open(page, `/menu/${date}`);
	const dinnerNote = page.getByLabel('Note', { exact: true });
	await dinnerNote.fill('Grandma visits');
	const section = requestsSection(page);
	const sheet = editSheet(page);
	const save = sheet.getByRole('button', { name: 'Save', exact: true });

	// A recipe's name and a new note for a dish request.
	await expect(section.getByRole('listitem').first().getByRole('button')).toHaveText([
		'Edit',
		'Add'
	]);
	await section.getByRole('button', { name: 'Edit Lasagna' }).click();
	await expect(sheet.getByRole('combobox', { name: 'Dish' })).toHaveValue('Lasagna');
	await sheet.getByRole('combobox', { name: 'Dish' }).fill('gum');
	await sheet.getByRole('option', { name: 'Gumbo' }).click();
	await sheet.getByLabel('Note (optional)').fill('Mild');
	await save.click();
	await expect(sheet).toHaveCount(0);
	await expect(section.getByRole('listitem')).toHaveText([/^Gumbo/, /^Eating out/]);
	await expect(section.getByRole('link', { name: 'Gumbo' })).toHaveAttribute(
		'href',
		`/recipes/${gumbo}`
	);
	await expect(section.getByText('Mild')).toBeVisible();
	await expect(section.getByRole('button', { name: 'Edit Gumbo' })).toBeFocused();
	// The dinner stays as it is, with what's typed for it.
	await expect(dinnerNote).toHaveValue('Grandma visits');
	await expect(dishLinks(page)).toHaveText(['Chicken tacos']);
	await expect(page.getByRole('alert')).toHaveCount(0);
	expect(dinnerRow(db, person.householdId, date)?.note).toBeNull();

	// A restaurant request's name and note, after a Cancel that changes nothing.
	const restaurant = sheet.getByRole('textbox', { name: 'Restaurant', exact: true });
	await section.getByRole('button', { name: 'Edit Olive Garden' }).click();
	await expect(restaurant).toHaveValue('Olive Garden');
	await restaurant.fill('Taco Bar');
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(sheet).toHaveCount(0);
	expect(requestRow(db, restaurantRequest)).toEqual(restaurantBefore);
	await section.getByRole('button', { name: 'Edit Olive Garden' }).click();
	await expect(restaurant).toHaveValue('Olive Garden');
	await restaurant.fill('Taco Bar');
	await sheet.getByLabel('Note (optional)').fill('Late');
	await save.click();
	await expect(sheet).toHaveCount(0);
	const second = section.getByRole('listitem').nth(1);
	await expect(second.getByText('Taco Bar', { exact: true })).toBeVisible();
	await expect(second.getByText('Late')).toBeVisible();
	expect(requestRow(db, restaurantRequest)).toEqual({
		...restaurantBefore,
		name: 'Taco Bar',
		note: 'Late'
	});

	// Add puts the recipe the request links to now on the dinner, with its note.
	await section.getByRole('button', { name: 'Add Gumbo' }).click();
	await expect(section.getByText('Added Gumbo.', { exact: true })).toBeFocused();
	await expect(dishLinks(page)).toHaveText(['Chicken tacos', 'Gumbo']);
	await expect(dinnerNote).toHaveValue('Grandma visits\nMild');
	expect(requestRow(db, dishRequest)).toMatchObject({
		name: 'Gumbo',
		note: 'Mild',
		dishId: gumbo,
		completedAt: expect.any(Number)
	});

	// Dinner help tells people about it.
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Dinner' })).toContainText(
		"Edit changes a request's name or note."
	);
});

test('says when someone completed or removed the request being edited, and shows the requests as they are now', async ({
	page,
	db,
	person
}) => {
	const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
	const removed = askFor(db, person, 'Gumbo', { dishId: gumbo, at: 1 });
	const completed = askFor(db, person, 'Olive Garden', { at: 2 });
	askFor(db, person, 'Taco Bar', { at: 3 });
	const section = requestsSection(page);
	const sheet = editSheet(page);
	const gone = 'Someone completed or removed that request, so nothing was saved.';

	// Removed, on the Menu.
	await open(page, '/menu');
	await act(page, 'Gumbo', 'Edit');
	await sheet.getByLabel('Note (optional)').fill('Extra okra');
	db.prepare('delete from dish_requests where id = ?').run(removed);
	await sheet.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText(gone);
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(section.getByRole('listitem')).toHaveText([/Olive Garden/, /Taco Bar/]);

	// Completed, on a date's page.
	await open(page, `/menu/${addDays(today(), 1)}`);
	await section.getByRole('button', { name: 'Edit Olive Garden' }).click();
	await sheet.getByRole('textbox', { name: 'Restaurant', exact: true }).fill('Diner');
	db.prepare("update dish_requests set completed_at = ?, asked_by = 'Sam' where id = ?").run(
		Date.now(),
		completed
	);
	await sheet.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(sheet.getByRole('alert')).toHaveText(gone);
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await expect(section.getByRole('listitem')).toHaveText([/Taco Bar/]);
	expect(requestRow(db, completed)).toMatchObject({ name: 'Olive Garden', note: null });
});

test('plans two dinners on a day, each with its own label, dishes, Save and Clear (6.9)', async ({
	page,
	db,
	person
}) => {
	const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
	const date = addDays(today(), 1);
	const adultsId = addDinner(db, person.householdId, date, {
		note: 'After bedtime',
		dishes: [[tacos, 'main']]
	});
	const labels = () =>
		db
			.prepare('select label from dinners where household_id = ? and date = ? order by id')
			.pluck()
			.all(person.householdId, date);

	// Not offered on a date that isn't planned.
	await open(page, `/menu/${addDays(today(), 2)}`);
	await expect(page.getByText('Not planned yet.', { exact: false })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add a dinner' })).toHaveCount(0);

	// The second dinner asks for both labels at once.
	await open(page, `/menu/${date}`);
	await expect(page.getByLabel('Label', { exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: 'Add a dinner' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add a dinner' });
	await sheet.getByLabel('Label for the dinner already planned').fill('Adults');
	await sheet.getByRole('button', { name: 'Add dinner' }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter a label for each dinner');
	await sheet.getByLabel('Label for the new dinner').fill('Kids');
	await sheet.getByRole('button', { name: 'Add dinner' }).click();
	await expect(sheet).toBeHidden();

	const adults = page.getByRole('region', { name: 'Adults' });
	const kids = page.getByRole('region', { name: 'Kids' });
	await expect(kids.getByRole('heading', { name: 'Kids' })).toBeFocused();
	// A line above the second dinner sets it apart from the first.
	await expect(kids).toHaveCSS('border-top-style', 'solid');
	await expect(adults.getByRole('region', { name: 'Dishes' }).getByRole('link')).toHaveText([
		'Chicken tacos'
	]);
	// A new dinner starts as Cooking at home with the usual servings, no note and no dishes.
	await expect(
		kids.getByRole('button', { name: 'Cooking at home', exact: true })
	).toHaveAttribute('aria-pressed', 'true');
	await expect(kids.getByLabel('Servings', { exact: true })).toHaveValue('4');
	await expect(kids.getByLabel('Note', { exact: true })).toHaveValue('');
	await expect(kids).toContainText('No dishes yet.');
	expect(labels()).toEqual(['Adults', 'Kids']);
	await expect(kids.getByRole('heading', { name: 'Dishes', level: 3 })).toBeVisible();

	// A dish added to one dinner goes on that one only.
	await kids.getByRole('combobox', { name: 'Add a dish' }).fill('Mac and cheese');
	await page.getByRole('option', { name: 'Add “Mac and cheese” as a new dish' }).click();

	await expect(kids.getByRole('region', { name: 'Dishes' }).getByRole('link')).toHaveText([
		'Mac and cheese'
	]);
	await expect(adults.getByRole('region', { name: 'Dishes' }).getByRole('link')).toHaveText([
		'Chicken tacos'
	]);

	// A label is needed on each dinner, and unlike the others.
	await kids.getByLabel('Label', { exact: true }).fill('adults');
	await kids.getByRole('button', { name: 'Save' }).click();
	await expect(kids.getByRole('alert')).toHaveText(
		'Give each dinner on this day a different label'
	);

	// Save goes to the week, where only that dinner's line says Saved.
	await kids.getByLabel('Label', { exact: true }).fill('Kids');
	await kids.getByLabel('Note', { exact: true }).fill('Early');
	await kids.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
	const row = day(page, date);
	await expect(row.locator('.dinner')).toHaveCount(2);
	await expect(row.locator('.dinner').nth(0)).toContainText('Adults');
	await expect(row.locator('.dinner').nth(0)).toContainText('Chicken tacos');
	await expect(row.locator('.dinner').nth(0)).toContainText('After bedtime');
	await expect(row.locator('.dinner').nth(1)).toContainText('Kids');
	await expect(row.locator('.dinner').nth(1)).toContainText('Mac and cheese');
	await expect(row.locator('.dinner').nth(1)).toContainText('Early');
	await expect(row.getByRole('status')).toHaveText(['', 'Saved']);
	await expect(row.getByRole('status')).toHaveText(['', ''], { timeout: 6000 });

	// Clearing one leaves the other as the day's only dinner, without a label.
	await open(page, `/menu/${date}`);
	await pickAction(adults, 'Clear');
	const clear = page.getByRole('dialog', { name: 'Clear Adults?', exact: true });
	await expect(clear).toContainText('Clear Adults? Its dishes stay in your recipes.');
	await clear.getByRole('button', { name: 'Clear' }).click();
	await expect(page.getByRole('region', { name: 'Adults' })).toHaveCount(0);
	// Focus goes to the date's heading, since a dinner is left.
	await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
	await expect(page.getByRole('heading', { name: 'Kids' })).toHaveCount(0);
	await expect(page.getByLabel('Label', { exact: true })).toHaveCount(0);
	await expect(dishLinks(page)).toHaveText(['Mac and cheese']);
	await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Early');
	expect(labels()).toEqual([null]);
	expect(dinnerRow(db, person.householdId, date)?.id).not.toBe(adultsId);

	// Dinner help tells people about it, and that Move moves them all (MEA-203, MEA-303).
	await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Help: Dinner' })).toContainText(
		"Add a dinner plans another for this day, up to 5, and asks for labels such as Kids and Adults. Tap Move at the top to move all of this day's dinners to another day. If that day has a dinner, the two days swap."
	);
});

test("asks again for Add a dinner's labels when someone else changed the day's dinners (MEA-146)", async ({
	page,
	db,
	person
}) => {
	const labels = (date: string) =>
		db
			.prepare('select label from dinners where household_id = ? and date = ? order by id')
			.pluck()
			.all(person.householdId, date);
	const sheet = page.getByRole('dialog', { name: 'Add a dinner' });
	const firstLabel = sheet.getByLabel('Label for the dinner already planned');
	const newLabel = sheet.getByLabel('Label for the new dinner');
	const addIt = sheet.getByRole('button', { name: 'Add dinner' });

	// The day has one dinner, so the sheet asks for both labels. Someone else adds a second
	// meanwhile, labeling both.
	const one = addDays(today(), 1);
	const first = addDinner(db, person.householdId, one, { note: 'After bedtime' });
	await open(page, `/menu/${one}`);
	await page.getByRole('button', { name: 'Add a dinner' }).click();
	await firstLabel.fill('Adults');
	await newLabel.fill('Teens');
	labelDinner(db, first, 'Grown-ups');
	labelDinner(db, addDinner(db, person.householdId, one), 'Kids');
	await addIt.click();
	await expect(sheet.getByRole('alert')).toHaveText(DAY_CHANGED);
	// It asks again, now only for the new dinner's label, as typed.
	await expect(firstLabel).toHaveCount(0);
	await expect(newLabel).toHaveValue('Teens');
	expect(labels(one)).toEqual(['Grown-ups', 'Kids']);
	// So trying again adds it.
	await addIt.click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('heading', { name: 'Teens' })).toBeFocused();
	await expect(page.getByRole('region', { name: 'Kids' })).toBeVisible();
	expect(labels(one)).toEqual(['Grown-ups', 'Kids', 'Teens']);

	// The day has three dinners, so the sheet asks only for the new one's label. Someone else
	// clears two meanwhile, which takes the label off the one left (6.9).
	const three = addDays(today(), 2);
	const [kept, ...cleared] = ['Adults', 'Kids', 'Teens'].map((label) => {
		const dinnerId = addDinner(db, person.householdId, three);
		labelDinner(db, dinnerId, label);
		return dinnerId;
	});
	await open(page, `/menu/${three}`);
	await page.getByRole('button', { name: 'Add a dinner' }).click();
	await expect(firstLabel).toHaveCount(0);
	await newLabel.fill('Guests');
	for (const dinnerId of cleared) db.prepare('delete from dinners where id = ?').run(dinnerId);
	db.prepare('update dinners set label = null where id = ?').run(kept);
	await addIt.click();
	await expect(sheet.getByRole('alert')).toHaveText(DAY_CHANGED);
	// It asks again, now for both labels, keeping the new dinner's.
	await expect(firstLabel).toHaveValue('');
	await expect(newLabel).toHaveValue('Guests');
	expect(labels(three)).toEqual([null]);
	await firstLabel.fill('Adults');
	await addIt.click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('heading', { name: 'Guests' })).toBeFocused();
	expect(labels(three)).toEqual(['Adults', 'Guests']);
});

test("opens Add a dinner, and a request's Add that asks for labels, with focus in the first label (MEA-201)", async ({
	page,
	db,
	person
}) => {
	const sheet = page.getByRole('dialog', { name: 'Add a dinner' });
	const firstLabel = sheet.getByLabel('Label for the dinner already planned');
	const newLabel = sheet.getByLabel('Label for the new dinner');

	// The day has one dinner, so the sheet asks for both labels, and the first is ready to type in.
	const date = addDays(today(), 1);
	addDinner(db, person.householdId, date);
	await open(page, `/menu/${date}`);
	await page.getByRole('button', { name: 'Add a dinner' }).click();
	await expect(firstLabel).toBeFocused();
	await page.keyboard.type('Adults');
	await expect(firstLabel).toHaveValue('Adults');
	await newLabel.fill('Kids');
	await sheet.getByRole('button', { name: 'Add dinner' }).click();
	await expect(sheet).toBeHidden();

	// With two, it asks only for the new dinner's label, which is then first.
	await page.getByRole('button', { name: 'Add a dinner' }).click();
	await expect(firstLabel).toHaveCount(0);
	await expect(newLabel).toBeFocused();
	await sheet.getByRole('button', { name: 'Cancel' }).click();

	// A request's Add asks for labels as Add a dinner does (6.12).
	askFor(db, person, 'Olive Garden', { at: 1 });
	const one = addDays(today(), 2);
	addDinner(db, person.householdId, one);
	await open(page, `/menu/${one}`);
	await requestsSection(page).getByRole('button', { name: 'Add Olive Garden' }).click();
	const labels = page.getByRole('dialog', { name: 'Add Olive Garden' });
	await expect(labels.getByLabel('Label for the dinner already planned')).toBeFocused();
});

/** The middle of a day's row on the screen. */
async function center(page: Page, date: string) {
	const box = await day(page, date).boundingBox();
	if (!box) throw new Error(`No row for ${date}`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Next week's Sunday to Saturday, so every day shows in one week. */
function nextWeek() {
	const sunday = addDays(sundayOf(today()), 7);
	return [0, 1, 2, 3, 4, 5, 6].map((days) => addDays(sunday, days)) as [
		string,
		string,
		string,
		string,
		string,
		string,
		string
	];
}

/** The ids of a date's dinners, in the order they were added. */
const ids = (db: Database.Database, householdId: number, date: string) =>
	db
		.prepare('select id from dinners where household_id = ? and date = ? order by id')
		.pluck()
		.all(householdId, date);

// Dragging a day onto another in the week (design 7, Menu; 2.2.2) with a mouse or trackpad, so
// these run without touch. The tests after them drag with a finger (MEA-309).
test.describe('dragging days in the week', () => {
	test.use({ isMobile: false, hasTouch: false });

	/** Presses on one day, moves over another in steps, and lets go there. */
	async function drag(page: Page, from: string, to: { x: number; y: number } | string) {
		const source = await day(page, from).boundingBox();
		if (!source) throw new Error(`No row for ${from}`);
		await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
		await page.mouse.down();
		const end = typeof to === 'string' ? await center(page, to) : to;
		await page.mouse.move(end.x, end.y, { steps: 8 });
		await page.mouse.up();
	}

	test('swaps two days, moves onto a day not planned, and keeps the week open', async ({
		page,
		db,
		person
	}) => {
		const tacos = addRecipe(db, person.householdId, { name: 'Chicken tacos' });
		const [sun, mon, tue, wed] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { dishes: [[tacos, 'main']] });
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });

		await open(page, `/menu?week=${sun}`);
		const url = page.url();
		await drag(page, mon, wed);
		await expect(day(page, mon).locator('.lead')).toHaveText('Eating out');
		await expect(day(page, mon).locator('.note')).toHaveText('Pizza');
		await expect(day(page, wed).locator('.lead')).toHaveText('Chicken tacos');
		expect(page.url()).toBe(url);
		expect(ids(db, person.householdId, mon)).toEqual([pizzaId]);
		expect(ids(db, person.householdId, wed)).toEqual([tacosId]);

		await drag(page, wed, tue);
		await expect(day(page, tue).locator('.lead')).toHaveText('Chicken tacos');
		await expect(day(page, wed)).toContainText('Not planned');
		expect(page.url()).toBe(url);
		expect(ids(db, person.householdId, tue)).toEqual([tacosId]);
		expect(ids(db, person.householdId, wed)).toEqual([]);

		// Menu help tells people about it.
		await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Help: Menu' })).toContainText(
			'Drag a day onto another day to swap their dinners. On a phone, hold the day for a moment first.'
		);
	});

	test('moves all of a day’s dinners together, with their labels', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, tue] = nextWeek();
		const adults = addDinner(db, person.householdId, mon, { note: 'After bedtime' });
		const kids = addDinner(db, person.householdId, mon, { type: 'leftovers' });
		db.prepare('update dinners set label = ? where id = ?').run('Adults', adults);
		db.prepare('update dinners set label = ? where id = ?').run('Kids', kids);

		await open(page, `/menu?week=${sun}`);
		await drag(page, mon, tue);
		const row = day(page, tue);
		await expect(row.locator('.dinner .dinner-label')).toHaveText(['Adults', 'Kids']);
		await expect(row.locator('.dinner').nth(0)).toContainText('After bedtime');
		await expect(row.locator('.dinner').nth(1)).toContainText('Leftovers');
		await expect(day(page, mon)).toContainText('Not planned');
		expect(ids(db, person.householdId, tue)).toEqual([adults, kids]);
	});

	test('outlines the day under the pointer, and only a planned day drags', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, tue, wed] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon);
		await open(page, `/menu?week=${sun}`);

		const source = await center(page, mon);
		await page.mouse.move(source.x, source.y);
		await page.mouse.down();
		const target = await center(page, wed);
		await page.mouse.move(target.x, target.y, { steps: 8 });
		await expect(day(page, wed)).toHaveClass(/\btarget\b/);
		await expect(day(page, tue)).not.toHaveClass(/\btarget\b/);
		await expect(page.locator('a.day.target')).toHaveCount(1);
		await page.mouse.up();
		await expect(day(page, wed)).not.toContainText('Not planned');
		await expect(page.locator('a.day.target')).toHaveCount(0);

		// Dragging a day that isn't planned does nothing and opens nothing.
		await drag(page, tue, wed);
		await expect(page.locator('a.day.target')).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));
		await expect(day(page, tue)).toContainText('Not planned');
		expect(ids(db, person.householdId, wed)).toEqual([tacosId]);
	});

	test('changes nothing when let go on the same day or outside the days', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		await open(page, `/menu?week=${sun}`);

		// Out and back onto the same day.
		const source = await center(page, mon);
		await page.mouse.move(source.x, source.y);
		await page.mouse.down();
		await page.mouse.move(source.x, source.y + 80, { steps: 4 });
		await page.mouse.move(source.x, source.y, { steps: 4 });
		await page.mouse.up();
		// Onto the page heading, outside any day.
		const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
		if (!heading) throw new Error('No heading');
		await drag(page, mon, { x: heading.x + 5, y: heading.y + heading.height / 2 });

		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));
		await expect(day(page, mon).locator('.note')).toHaveText('Taco night');
		expect(ids(db, person.householdId, mon)).toEqual([tacosId]);
		await expect(page.getByRole('alert')).toHaveCount(0);
	});

	test('still opens a day when it is clicked without dragging', async ({ page, db, person }) => {
		const [sun, mon] = nextWeek();
		addDinner(db, person.householdId, mon);
		await open(page, `/menu?week=${sun}`);
		await day(page, mon).click();
		await expect(page).toHaveURL(new RegExp(`/menu/${mon}$`));
	});

	test("moves nothing when someone cleared or moved the day's dinners since the week loaded", async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, tue, wed, thu] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });
		await open(page, `/menu?week=${sun}`);

		// Someone else moves Monday's dinner to Thursday.
		db.prepare('update dinners set date = ? where id = ?').run(thu, tacosId);
		await drag(page, mon, wed);
		await expect(page.getByRole('alert')).toHaveText(
			"Someone cleared or moved that day's dinners, so nothing moved."
		);
		await expect(day(page, mon)).toContainText('Not planned');
		await expect(day(page, thu).locator('.note')).toHaveText('Taco night');
		await expect(day(page, wed).locator('.note')).toHaveText('Pizza');
		expect(ids(db, person.householdId, wed)).toEqual([pizzaId]);

		// Someone else swaps another dinner onto Wednesday before it's dragged.
		db.prepare('update dinners set date = ? where id = ?').run(tue, pizzaId);
		db.prepare('update dinners set date = ? where id = ?').run(wed, tacosId);
		await page.reload();
		await expect(page.locator('html[data-started]')).toBeAttached();
		db.prepare('update dinners set date = ? where id = ?').run(wed, pizzaId);
		db.prepare('update dinners set date = ? where id = ?').run(tue, tacosId);
		await drag(page, wed, thu);
		await expect(page.getByRole('alert')).toHaveText(
			"Someone cleared or moved that day's dinners, so nothing moved."
		);
		await expect(day(page, wed).locator('.note')).toHaveText('Pizza');
		await expect(day(page, tue).locator('.note')).toHaveText('Taco night');
		expect(ids(db, person.householdId, thu)).toEqual([]);

		// The message is about this week, so it goes when another opens (MEA-147).
		await arrow(page, 'Next week').click();
		await expectWeekShown(page, addDays(sun, 7));
		await expect(page.getByRole('alert')).toHaveCount(0);
	});

	// On a slow connection, a day dragged again before its move was in was refused, as if someone
	// else had moved it (MEA-148).
	test('dims both days until their move is in, and no day drags until then (MEA-148)', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, tue, wed, thu] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });
		addDinner(db, person.householdId, thu, { note: 'Curry' });
		let sent = 0;
		page.on('request', (request) => {
			if (new URL(request.url()).search === '?/move') sent += 1;
		});
		await open(page, `/menu?week=${sun}`);
		const moveAnswered = await holdAnswers(page, (url) => url.search === '?/move');
		const week = page.locator('ol.days');
		const opacity = (date: string, value: string) =>
			expect(day(page, date)).toHaveCSS('opacity', value);

		await drag(page, mon, wed);
		await expect(week).toHaveAttribute('aria-busy', 'true');
		for (const date of [mon, wed]) await opacity(date, '0.6');
		for (const date of [sun, tue, thu]) await opacity(date, '1');
		await expect(day(page, mon).locator('.note')).toHaveText('Taco night');

		// Dragged again meanwhile, the same day or another outlines nothing and sends nothing.
		for (const [from, to] of [
			[mon, wed],
			[thu, tue]
		] as const) {
			const start = await center(page, from);
			await page.mouse.move(start.x, start.y);
			await page.mouse.down();
			const end = await center(page, to);
			await page.mouse.move(end.x, end.y, { steps: 8 });
			await expect(page.locator('a.day.target')).toHaveCount(0);
			await page.mouse.up();
		}
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));

		moveAnswered();
		await expect(week).toHaveAttribute('aria-busy', 'false');
		await expect(day(page, mon).locator('.note')).toHaveText('Pizza');
		await expect(day(page, wed).locator('.note')).toHaveText('Taco night');
		for (const date of [mon, wed]) await opacity(date, '1');
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(sent).toBe(1);
		expect(ids(db, person.householdId, mon)).toEqual([pizzaId]);
		expect(ids(db, person.householdId, wed)).toEqual([tacosId]);

		// Days drag again once it's in, and a refused move ends the same way, as when someone else
		// moved the day's dinner meanwhile.
		db.prepare('update dinners set date = ? where id = ?').run(tue, tacosId);
		await drag(page, wed, thu);
		await expect(page.getByRole('alert')).toHaveText(
			"Someone cleared or moved that day's dinners, so nothing moved."
		);
		await expect(week).toHaveAttribute('aria-busy', 'false');
		for (const date of [wed, thu]) await opacity(date, '1');
		await expect(day(page, tue).locator('.note')).toHaveText('Taco night');
		expect(sent).toBe(2);
	});

	test('scrolls the page while a day is dragged near the tab bar or the header, to a day off the screen (MEA-221)', async ({
		page,
		db,
		person
	}) => {
		const week = nextWeek();
		const [sun, , , , , , sat] = week;
		// Long notes on every day, so the week is a few screens long.
		const note = (date: string) => [date, ...Array.from({ length: 7 }, () => 'More')].join('\n');
		const dinners = week.map((date) =>
			addDinner(db, person.householdId, date, { type: 'leftovers', note: note(date) })
		);
		await open(page, `/menu?week=${sun}`);
		await expect(day(page, sat)).not.toBeInViewport();
		const header = await page.locator('header').boundingBox();
		const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
		if (!header || !tabs) throw new Error('No header or tab bar');

		// Down to just above the tab bar, where the page scrolls to its end, then onto Saturday.
		const start = await center(page, sun);
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(start.x, tabs.y - 10, { steps: 8 });
		await expect.poll(() => atBottom(page)).toBe(true);
		const end = await center(page, sat);
		await page.mouse.move(end.x, end.y, { steps: 4 });
		await expect(day(page, sat)).toHaveClass(/\btarget\b/);
		await page.mouse.up();
		await expect(day(page, sat).locator('.note')).toContainText(sun);
		expect(ids(db, person.householdId, sat)).toEqual([dinners[0]]);
		expect(ids(db, person.householdId, sun)).toEqual([dinners[6]]);

		// Up to just under the header, where the page scrolls back to its top, then onto Sunday.
		const from = await center(page, sat);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, header.y + header.height + 10, { steps: 8 });
		await expect.poll(() => scrolled(page)).toBe(0);
		const back = await center(page, sun);
		await page.mouse.move(back.x, back.y, { steps: 4 });
		await expect(day(page, sun)).toHaveClass(/\btarget\b/);
		await page.mouse.up();
		await expect(day(page, sun).locator('.note')).toContainText(sun);
		expect(ids(db, person.householdId, sun)).toEqual([dinners[0]]);
		expect(ids(db, person.householdId, sat)).toEqual([dinners[6]]);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));
	});

	// On a short screen the header scrolls away with the page (design 7; MEA-220).
	test('scrolls the page while a day is dragged near the top of a short screen, once the header has scrolled away (MEA-220)', async ({
		page,
		db,
		person
	}) => {
		// A computer's 1280 by 800 window zoomed to 200%.
		await page.setViewportSize({ width: 640, height: 400 });
		const week = nextWeek();
		const [sun, , , , , , sat] = week;
		const dinners = week.map((date) =>
			addDinner(db, person.householdId, date, { type: 'leftovers', note: date })
		);
		await open(page, `/menu?week=${sun}`);
		await day(page, sat).scrollIntoViewIfNeeded();
		await expect(day(page, sun)).not.toBeInViewport();
		// The header is well above the screen, and so is the room under it where a drag scrolls.
		expect((await page.locator('header').boundingBox())!.y).toBeLessThan(-200);

		// Up to just under the top of the screen, where the page scrolls back to its top, then onto
		// Sunday.
		const from = await center(page, sat);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, 10, { steps: 8 });
		await expect.poll(() => scrolled(page)).toBe(0);
		const back = await center(page, sun);
		await page.mouse.move(back.x, back.y, { steps: 4 });
		await expect(day(page, sun)).toHaveClass(/\btarget\b/);
		await page.mouse.up();
		await expect(day(page, sun).locator('.note')).toContainText(sat);
		expect(ids(db, person.householdId, sun)).toEqual([dinners[6]]);
		expect(ids(db, person.householdId, sat)).toEqual([dinners[0]]);
	});
});

// Dragging a day with a finger, held still on it for a moment first, swaps or moves its dinners as
// a mouse does (design 7, Menu; MEA-309). These send real touch input, as a phone does; page.mouse
// would send a mouse pointer even on the Pixel 7.
test.describe('dragging days in the week with a finger', () => {
	type Point = { x: number; y: number };

	/** The middle of what's there, on the screen. */
	async function middleOf(on: Locator): Promise<Point> {
		const box = await on.boundingBox();
		if (!box) throw new Error('Nothing there to press');
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	}

	/** The page has taken in what the finger did, which it does with its next frames. */
	function nextFrames(page: Page) {
		return page.evaluate(
			() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
		);
	}

	/**
	 * A finger pressed on the middle of what's there, which the test holds still, moves and lifts,
	 * or the browser cancels, as when it takes the touch for itself.
	 */
	async function press(on: Locator) {
		const page = on.page();
		const cdp = await page.context().newCDPSession(page);
		let finger = await middleOf(on);
		let second: Point | null = null;
		const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel') =>
			cdp.send('Input.dispatchTouchEvent', {
				type,
				touchPoints:
					type === 'touchEnd' || type === 'touchCancel'
						? []
						: [{ id: 0, ...finger }, ...(second ? [{ id: 1, ...second }] : [])]
			});
		await send('touchStart');
		return {
			/** Holds it still for longer than a drag takes to start. */
			hold: () => page.waitForTimeout(800),
			/** Moves it in steps to the middle of what's there, or to a point on the screen. */
			async moveTo(to: Locator | Point) {
				const from = finger;
				const end = 'x' in to ? to : await middleOf(to);
				for (let step = 1; step <= 8; step += 1) {
					finger = {
						x: from.x + ((end.x - from.x) * step) / 8,
						y: from.y + ((end.y - from.y) * step) / 8
					};
					await send('touchMove');
				}
				await nextFrames(page);
			},
			/** A second finger lands on what's there, as a pinch starts. */
			async addFinger(at: Locator) {
				second = await middleOf(at);
				await send('touchStart');
				await nextFrames(page);
			},
			async lift() {
				await send('touchEnd');
				await cdp.detach();
				await nextFrames(page);
			},
			async cancel() {
				await send('touchCancel');
				await cdp.detach();
				await nextFrames(page);
			}
		};
	}

	/** Holds a finger on one day, drags it onto another and lifts it there. */
	async function drag(page: Page, from: string, to: string) {
		const finger = await press(day(page, from));
		await finger.hold();
		await finger.moveTo(day(page, to));
		await finger.lift();
	}

	/** What shows a drag: the day dragged, the day under the finger, and the week as it drags. */
	function dragShown(page: Page) {
		return page.locator('a.day.source, a.day.target, ol.days.dragging');
	}

	/**
	 * Notes each day outlined from now on, in turn. The function it returns gives the days noted
	 * so far.
	 */
	async function noteOutlined(page: Page) {
		const outlined = await shownWeek(page).evaluateHandle((week) => {
			const dates: string[] = [];
			new MutationObserver(() => {
				const date = week.querySelector<HTMLElement>('a.day.target')?.dataset.date;
				if (date && date !== dates.at(-1)) dates.push(date);
			}).observe(week, { attributes: true, attributeFilter: ['class'], subtree: true });
			return dates;
		});
		return () => outlined.jsonValue();
	}

	test('swaps two days held for a moment, all their dinners with their labels, moves one onto a day with nothing planned, and keeps the week open', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, tue, wed] = nextWeek();
		const adults = addDinner(db, person.householdId, mon, { note: 'After bedtime' });
		const kids = addDinner(db, person.householdId, mon, { type: 'leftovers' });
		labelDinner(db, adults, 'Adults');
		labelDinner(db, kids, 'Kids');
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });
		await open(page, `/menu?week=${sun}`);
		const url = page.url();
		const week = page.locator('ol.days');

		// A phone would select a held day's text, or open a menu for its link, without this; the
		// browser the tests run in does neither.
		await expect(day(page, mon)).toHaveCSS('user-select', 'none');

		// Held for a moment, Monday dims, as a day a mouse drags does, and the day under the finger
		// is outlined.
		const finger = await press(day(page, mon));
		await finger.hold();
		await expect(day(page, mon)).toHaveClass(/\bsource\b/);
		await expect(day(page, mon)).toHaveCSS('opacity', '0.6');
		await expect(week).toHaveClass(/\bdragging\b/);
		await finger.moveTo(day(page, wed));
		await expect(day(page, wed)).toHaveClass(/\btarget\b/);
		await expect(page.locator('a.day.target')).toHaveCount(1);

		// Lifted there, both days dim until the move is in, and then they've swapped all their
		// dinners, Monday's with their labels.
		const moveAnswered = await holdAnswers(page, (url) => url.search === '?/move');
		await finger.lift();
		await expect(week).toHaveAttribute('aria-busy', 'true');
		for (const date of [mon, wed]) await expect(day(page, date)).toHaveCSS('opacity', '0.6');
		await expect(dragShown(page)).toHaveCount(0);
		moveAnswered();
		await expect(week).toHaveAttribute('aria-busy', 'false');
		await expect(day(page, mon).locator('.lead')).toHaveText('Eating out');
		await expect(day(page, mon).locator('.note')).toHaveText('Pizza');
		await expect(day(page, wed).locator('.dinner-label')).toHaveText(['Adults', 'Kids']);
		await expect(day(page, wed).locator('.dinner').nth(0)).toContainText('After bedtime');
		await expect(day(page, wed).locator('.dinner').nth(1)).toContainText('Leftovers');
		for (const date of [mon, wed]) await expect(day(page, date)).toHaveCSS('opacity', '1');
		expect(page.url()).toBe(url);
		expect(ids(db, person.householdId, mon)).toEqual([pizzaId]);
		expect(ids(db, person.householdId, wed)).toEqual([adults, kids]);

		// Onto Tuesday, with nothing planned, Wednesday's dinners move there.
		await drag(page, wed, tue);
		await expect(day(page, tue).locator('.dinner-label')).toHaveText(['Adults', 'Kids']);
		await expect(day(page, wed)).toContainText('Not planned');
		await expect(dragShown(page)).toHaveCount(0);
		expect(page.url()).toBe(url);
		expect(ids(db, person.householdId, tue)).toEqual([adults, kids]);
		expect(ids(db, person.householdId, wed)).toEqual([]);
	});

	test('drags the days before today, today and the days after, but not a day with nothing planned', async ({
		page,
		db,
		person
	}) => {
		const sunday = sundayOf(today());
		const [mon, tue, wed, thu, fri] = [1, 2, 3, 4, 5].map((days) => addDays(sunday, days)) as [
			string,
			string,
			string,
			string,
			string
		];
		const tacosId = addDinner(db, person.householdId, mon, { type: 'leftovers', note: 'Tacos' });
		const soupId = addDinner(db, person.householdId, wed, { type: 'leftovers', note: 'Soup' });
		const pizzaId = addDinner(db, person.householdId, fri, { type: 'leftovers', note: 'Pizza' });
		// This week as it shows on its Wednesday: the days before are lines, and the rest cards.
		await asIfToday(page, wed);
		await open(page, '/groceries');
		await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Menu' }).click();
		await expect(day(page, wed).locator('.tonight')).toHaveText('Tonight');
		expect(await looks(page.locator('a.day'))).toEqual(pastLines(sunday, wed));

		// Monday's line onto Friday's card, swapping them.
		await drag(page, mon, fri);
		await expect(line(page, mon)).toHaveText('Leftovers · Pizza');
		await expect(day(page, fri).locator('.note')).toHaveText('Tacos');
		// Today onto Tuesday's line, with nothing planned.
		await drag(page, wed, tue);
		await expect(line(page, tue)).toHaveText('Leftovers · Soup');
		await expect(day(page, wed)).toContainText('Not planned');
		// Friday's card onto today.
		await drag(page, fri, wed);
		await expect(day(page, wed).locator('.note')).toHaveText('Tacos');
		await expect(day(page, fri)).toContainText('Not planned');
		expect(ids(db, person.householdId, mon)).toEqual([pizzaId]);
		expect(ids(db, person.householdId, tue)).toEqual([soupId]);
		expect(ids(db, person.householdId, wed)).toEqual([tacosId]);

		// Thursday has nothing planned, so held and moved onto Monday, it doesn't drag.
		const finger = await press(day(page, thu));
		await finger.hold();
		await expect(dragShown(page)).toHaveCount(0);
		await finger.moveTo(day(page, mon));
		await expect(dragShown(page)).toHaveCount(0);
		await finger.lift();
		await expect(page).toHaveURL(/\/menu$/);
		await expect(day(page, thu)).toContainText('Not planned');
		expect(ids(db, person.householdId, mon)).toEqual([pizzaId]);
	});

	test('drags a day only once the finger holds still on it: moved more than 10 pixels sooner, it scrolls the page or swipes the week, and a tap opens the day', async ({
		page,
		db,
		person
	}) => {
		const week = nextWeek();
		const [sun, mon, , wed] = week;
		// A few lines on every day, so the week goes past the bottom of the screen.
		const dinners = week.map((date) =>
			addDinner(db, person.householdId, date, { type: 'leftovers', note: 'One\nTwo\nThree' })
		);
		await open(page, `/menu?week=${sun}`);
		const { x, y } = await middleOf(day(page, wed));

		// Drifting 5 pixels as it holds, the finger still drags the day.
		let finger = await press(day(page, wed));
		await finger.moveTo({ x, y: y + 5 });
		await finger.hold();
		await expect(day(page, wed)).toHaveClass(/\bsource\b/);
		await finger.cancel();
		// Moved 15 pixels before the hold, it drags nothing, however long it then holds. (Lifted, it
		// would tap the day here, as no long press ever ends a touch in the browser the tests run
		// in.)
		finger = await press(day(page, wed));
		await finger.moveTo({ x, y: y + 15 });
		await finger.hold();
		await expect(dragShown(page)).toHaveCount(0);
		await finger.cancel();
		// Moved up the screen before the hold, it scrolls the page, and drags nothing.
		finger = await press(day(page, wed));
		await finger.moveTo({ x, y: y - 100 });
		await finger.hold();
		await expect(dragShown(page)).toHaveCount(0);
		await finger.lift();
		await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
		await expect(dragShown(page)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));

		// Moved across the days before the hold, it swipes the week.
		finger = await press(day(page, wed));
		const across = await middleOf(day(page, wed));
		await finger.moveTo({ x: across.x - 150, y: across.y });
		await finger.lift();
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${addDays(sun, 7)}$`));
		await expect(weekLabel(page)).toHaveText(weekName(addDays(sun, 7)));

		// A tap opens the day.
		await day(page, addDays(mon, 7)).tap();
		await expect(page).toHaveURL(new RegExp(`/menu/${addDays(mon, 7)}$`));
		week.forEach((date, index) =>
			expect(ids(db, person.householdId, date)).toEqual([dinners[index]])
		);
	});

	test('neither scrolls the page nor swipes the week while a finger drags a day', async ({
		page,
		db,
		person
	}) => {
		const week = nextWeek();
		const [sun, , , wed] = week;
		// A few lines on every day, so the week goes past the bottom of the screen.
		const dinners = week.map((date) =>
			addDinner(db, person.householdId, date, { type: 'leftovers', note: `${date}\nTwo\nThree` })
		);
		await open(page, `/menu?week=${sun}`);
		const url = page.url();
		const left = async () => (await page.locator('ol.days').boundingBox())?.x;
		const start = await left();

		// Up the screen, as a scroll would go, and then across, as far as a swipe, the page stays
		// where it is and the days don't follow the finger.
		const finger = await press(day(page, wed));
		await finger.hold();
		const { x, y } = await middleOf(day(page, wed));
		await finger.moveTo({ x, y: y - 150 });
		expect(await scrolled(page)).toBe(0);
		await finger.moveTo({ x: x - 150, y: y - 150 });
		expect(await left()).toBe(start);
		await expect(page.locator('.beside')).toHaveCount(0);
		// Back onto Wednesday and lifted, nothing changes.
		await finger.moveTo(day(page, wed));
		await finger.lift();
		expect(await scrolled(page)).toBe(0);
		await expect(dragShown(page)).toHaveCount(0);
		expect(page.url()).toBe(url);
		await expect(weekLabel(page)).toHaveText(weekName(sun));
		week.forEach((date, index) => expect(ids(db, person.householdId, date)).toEqual([dinners[index]]));
	});

	test('changes nothing let go where it started or outside the days, with a second finger, or when the touch is canceled, and opens no day', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, , wed] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });
		await open(page, `/menu?week=${sun}`);
		const url = page.url();
		const heading = page.getByRole('heading', { name: 'Menu', level: 1 });

		/** Holds Monday and drags it onto Wednesday, which is outlined. */
		async function ontoWednesday() {
			const finger = await press(day(page, mon));
			await finger.hold();
			await finger.moveTo(day(page, wed));
			await expect(day(page, wed)).toHaveClass(/\btarget\b/);
			return finger;
		}

		// Held, then lifted where it started.
		let finger = await press(day(page, mon));
		await finger.hold();
		await expect(day(page, mon)).toHaveClass(/\bsource\b/);
		await finger.lift();
		await expect(dragShown(page)).toHaveCount(0);
		// Onto Wednesday and back.
		finger = await ontoWednesday();
		await finger.moveTo(day(page, mon));
		await expect(page.locator('a.day.target')).toHaveCount(0);
		await finger.lift();
		await expect(dragShown(page)).toHaveCount(0);
		// Onto the page's heading, outside the days.
		finger = await ontoWednesday();
		await finger.moveTo(heading);
		await expect(page.locator('a.day.target')).toHaveCount(0);
		await finger.lift();
		await expect(dragShown(page)).toHaveCount(0);
		// Interrupted, as when the browser takes the touch for itself.
		finger = await ontoWednesday();
		await finger.cancel();
		await expect(dragShown(page)).toHaveCount(0);
		// A second finger landing, as a pinch starts. It goes last, as full Chrome then holds that
		// finger down for the rest of the page (MEA-79).
		finger = await ontoWednesday();
		await finger.addFinger(heading);
		await expect(dragShown(page)).toHaveCount(0);
		await finger.lift();

		expect(page.url()).toBe(url);
		await expect(dragShown(page)).toHaveCount(0);
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(day(page, mon).locator('.note')).toHaveText('Taco night');
		await expect(day(page, wed).locator('.note')).toHaveText('Pizza');
		expect(ids(db, person.householdId, mon)).toEqual([tacosId]);
		expect(ids(db, person.householdId, wed)).toEqual([pizzaId]);
	});

	test('scrolls the page while a finger drags a day near the tab bar or the header, to a day off the screen (MEA-221)', async ({
		page,
		db,
		person
	}) => {
		const week = nextWeek();
		const [sun, , , , , , sat] = week;
		// Long notes on every day, so the week is a few screens long.
		const note = (date: string) => [date, ...Array.from({ length: 7 }, () => 'More')].join('\n');
		const dinners = week.map((date) =>
			addDinner(db, person.householdId, date, { type: 'leftovers', note: note(date) })
		);
		await open(page, `/menu?week=${sun}`);
		await expect(day(page, sat)).not.toBeInViewport();
		const header = await page.locator('header').boundingBox();
		const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
		if (!header || !tabs) throw new Error('No header or tab bar');
		const { x } = await middleOf(day(page, sun));
		const nearTabs = { x, y: tabs.y - 10 };
		const nearHeader = { x, y: header.y + header.height + 10 };

		// Taken down to just above the tab bar, the finger scrolls the page down, and taken away
		// from it, the page stops.
		let finger = await press(day(page, sun));
		await finger.hold();
		await finger.moveTo(nearTabs);
		await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
		await finger.moveTo({ x, y: (header.y + tabs.y) / 2 });
		const stopped = await scrolled(page);
		await page.waitForTimeout(300);
		expect(await scrolled(page)).toBe(stopped);

		// Back near the tab bar and held still there, the page scrolls on to its end, outlining
		// each day as it comes under the finger.
		await finger.moveTo(nearTabs);
		const outlined = await noteOutlined(page);
		await expect.poll(() => atBottom(page)).toBe(true);
		const passed = await outlined();
		expect(passed.length, `outlined: ${passed.join(', ')}`).toBeGreaterThan(1);
		expect(passed).toEqual(passed.toSorted());
		// Up onto Saturday, now on the screen, and lifted there.
		await finger.moveTo(day(page, sat));
		await expect(day(page, sat)).toHaveClass(/\btarget\b/);
		await finger.lift();
		await expect(day(page, sat).locator('.note')).toContainText(sun);
		expect(ids(db, person.householdId, sat)).toEqual([dinners[0]]);
		expect(ids(db, person.householdId, sun)).toEqual([dinners[6]]);

		// Saturday, taken up to just under the header, scrolls the page back up to Sunday.
		finger = await press(day(page, sat));
		await finger.hold();
		await finger.moveTo(nearHeader);
		await expect.poll(() => scrolled(page)).toBe(0);
		await finger.moveTo(day(page, sun));
		await expect(day(page, sun)).toHaveClass(/\btarget\b/);
		await finger.lift();
		await expect(day(page, sun).locator('.note')).toContainText(sun);
		expect(ids(db, person.householdId, sun)).toEqual([dinners[0]]);
		expect(ids(db, person.householdId, sat)).toEqual([dinners[6]]);

		// A drag that ends near the tab bar stops the page scrolling.
		finger = await press(day(page, sun));
		await finger.hold();
		await finger.moveTo(nearTabs);
		await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
		await finger.cancel();
		const ended = await scrolled(page);
		await page.waitForTimeout(300);
		expect(await scrolled(page)).toBe(ended);
		await expect(dragShown(page)).toHaveCount(0);
		week.forEach((date, index) =>
			expect(ids(db, person.householdId, date)).toEqual([dinners[index]])
		);
	});

	test("moves nothing when someone cleared or moved the day's dinners since the week loaded", async ({
		page,
		db,
		person
	}) => {
		const [sun, mon, , wed, thu] = nextWeek();
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		const pizzaId = addDinner(db, person.householdId, wed, { type: 'eat_out', note: 'Pizza' });
		await open(page, `/menu?week=${sun}`);

		// Someone else moves Monday's dinner to Thursday.
		db.prepare('update dinners set date = ? where id = ?').run(thu, tacosId);
		await drag(page, mon, wed);
		await expect(page.getByRole('alert')).toHaveText(
			"Someone cleared or moved that day's dinners, so nothing moved."
		);
		await expect(day(page, mon)).toContainText('Not planned');
		await expect(day(page, thu).locator('.note')).toHaveText('Taco night');
		await expect(day(page, wed).locator('.note')).toHaveText('Pizza');
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sun}$`));
		expect(ids(db, person.householdId, wed)).toEqual([pizzaId]);
		expect(ids(db, person.householdId, thu)).toEqual([tacosId]);
	});

	test('stops dragging a day held while another week opens, so it never goes to that week', async ({
		page,
		db,
		person
	}) => {
		const [sun, mon] = nextWeek();
		const after = addDays(sun, 7);
		const tacosId = addDinner(db, person.householdId, mon, { note: 'Taco night' });
		await open(page, `/menu?week=${sun}`);
		// The week after waits to load, so a day is held while it does.
		const release = await holdAnswers(
			page,
			(url) => url.pathname === '/menu/__data.json' && url.searchParams.get('week') === after
		);
		await arrow(page, 'Next week').tap();
		const finger = await press(day(page, mon));
		await finger.hold();
		await expect(day(page, mon)).toHaveClass(/\bsource\b/);

		release();
		await expect(weekLabel(page)).toHaveText(weekName(after));
		await expect(dragShown(page)).toHaveCount(0);
		await finger.moveTo(day(page, addDays(after, 3)));
		await expect(dragShown(page)).toHaveCount(0);
		await finger.lift();
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${after}$`));
		expect(ids(db, person.householdId, mon)).toEqual([tacosId]);
		expect(ids(db, person.householdId, addDays(after, 3))).toEqual([]);
	});
});

/** A finger's way, from where it presses to where it lifts. */
type Stroke = { from: { x: number; y: number }; to: { x: number; y: number } };

/** Fingers pressed at their starts, moved to their ends together in steps, then lifted. */
async function touch(page: Page, ...fingers: Stroke[]) {
	const at = (step: number) =>
		fingers.map(({ from, to }, id) => ({
			id,
			x: from.x + ((to.x - from.x) * step) / 8,
			y: from.y + ((to.y - from.y) * step) / 8
		}));
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
	for (let step = 1; step <= 8; step += 1) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(step) });
	}
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await cdp.detach();
}

/**
 * A finger's way across the middle of what's there: `across` pixels to the right (negative
 * is to the left) and `down` pixels down (negative is up).
 */
async function stroke(on: Locator, across: number, down = 0): Promise<Stroke> {
	const box = await on.boundingBox();
	if (!box) throw new Error('Nothing there to swipe');
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	return {
		from: { x: x - across / 2, y: y - down / 2 },
		to: { x: x + across / 2, y: y + down / 2 }
	};
}

/** One finger across the middle of what's there, as `stroke` describes. */
async function swipe(on: Locator, across: number, down = 0) {
	await touch(on.page(), await stroke(on, across, down));
}

/**
 * A finger pressed on the middle of what's there, which the test moves in steps and then lifts,
 * or the browser cancels, as when it takes the touch for itself (MEA-249).
 */
async function press(on: Locator) {
	const page = on.page();
	const cdp = await page.context().newCDPSession(page);
	let finger = await middle(on);
	let second: { x: number; y: number } | null = null;
	const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel') =>
		cdp.send('Input.dispatchTouchEvent', {
			type,
			touchPoints:
				type === 'touchEnd' || type === 'touchCancel'
					? []
					: [{ id: 0, ...finger }, ...(second ? [{ id: 1, ...second }] : [])]
		});
	await send('touchStart');
	return {
		/** `across` pixels to the right (negative is to the left) and `down` pixels down. */
		async move(across: number, down = 0) {
			const from = finger;
			for (let step = 1; step <= 8; step += 1) {
				finger = { x: from.x + (across * step) / 8, y: from.y + (down * step) / 8 };
				await send('touchMove');
			}
			// The page gets a moving finger's touches with its next frame.
			await page.evaluate(
				() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
			);
		},
		/** A second finger lands on what's there, as a pinch starts. */
		async addFinger(at: Locator) {
			second = await middle(at);
			await send('touchStart');
		},
		async lift() {
			await send('touchEnd');
			await cdp.detach();
		},
		async cancel() {
			await send('touchCancel');
			await cdp.detach();
		}
	};
}

/** The middle of what's there, on the screen. */
async function middle(on: Locator) {
	const box = await on.boundingBox();
	if (!box) throw new Error('Nothing there to press');
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Where the left edge of what's there is, in pixels from the screen's left edge. */
async function left(on: Locator) {
	const box = await on.boundingBox();
	if (!box) throw new Error('Nothing there');
	return box.x;
}

/**
 * Notes where the left edge of what's there is on each frame from now, for as long as it's on the
 * page. The function it returns gives what it noted so far.
 */
async function noteLefts(on: Locator) {
	const lefts = await on.evaluateHandle((element) => {
		const noted: number[] = [];
		const until = performance.now() + 3000;
		const note = () => {
			noted.push(element.getBoundingClientRect().x);
			if (element.isConnected && performance.now() < until) requestAnimationFrame(note);
		};
		note();
		return noted;
	});
	return () => lefts.jsonValue();
}

/** The left edges noted went from `from` to `to` all one way, through some in between. */
function expectSlide(lefts: number[], from: number, to: number) {
	const between = lefts.filter((x) => Math.min(from, to) + 1 < x && x < Math.max(from, to) - 1);
	expect(between, `left edges: ${lefts.join(', ')}`).not.toEqual([]);
	expect(lefts, 'all one way').toEqual(lefts.toSorted((a, b) => (to > from ? a - b : b - a)));
}

/** The left edges noted went straight from `from` to `to`, with none in between. */
function expectJump(lefts: number[], from: number, to: number) {
	const between = lefts.filter((x) => Math.min(from, to) + 1 < x && x < Math.max(from, to) - 1);
	expect(between, `left edges: ${lefts.join(', ')}`).toEqual([]);
}

/** How far what's there is from `start`, to the nearest pixel. */
async function offset(on: Locator, start: number) {
	return Math.round((await left(on)) - start);
}

// Swiping the week's days sideways changes the week, like the arrows (design 7, Menu; MEA-45).
// These send real touch input, as a phone does; page.mouse would send a mouse pointer even on the
// Pixel 7. Their dinners are Leftovers, whose notes show on a day before today's line as on a card
// (MEA-284).
test.describe('swiping between weeks', () => {
	/**
	 * The week from that Sunday is showing: its address, name and days, and on each day the note
	 * of its dinner, or "Not planned".
	 */
	async function showsWeek(page: Page, sunday: string, notes: Record<string, string> = {}) {
		const dates = Array.from({ length: 7 }, (_, index) => addDays(sunday, index));
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
		await expect(weekLabel(page)).toHaveText(weekName(sunday));
		await expectDays(page, dates);
		await expect(page.locator('a.day')).toHaveText(
			dates.map((date) => new RegExp(notes[date] ?? 'Not planned'))
		);
	}

	/** The weeks the page loads, by their ?week=. */
	function weekLoads(page: Page) {
		const loads: (string | null)[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.pathname === '/menu/__data.json') loads.push(url.searchParams.get('week'));
		});
		return loads;
	}

	/** Holds back the week from that Sunday until the function it returns is called. */
	function holdWeek(page: Page, sunday: string) {
		return holdAnswers(
			page,
			(url) => url.pathname === '/menu/__data.json' && url.searchParams.get('week') === sunday
		);
	}

	/** The week's seven days, each with the note of its dinner or "Not planned". */
	function weekDays(sunday: string, notes: Record<string, string> = {}) {
		return Array.from({ length: 7 }, (_, index) => {
			const date = addDays(sunday, index);
			return new RegExp(`^${dayLabel(date)}.*${notes[date] ?? 'Not planned'}`);
		});
	}

	test('goes a week on for each swipe left, and a week back for each swipe right', async ({
		page,
		db,
		person
	}) => {
		const sunday = sundayOf(today());
		const next = addDays(sunday, 7);
		const after = addDays(sunday, 14);
		const [mon, nextTue, afterThu] = [addDays(sunday, 1), addDays(next, 2), addDays(after, 4)];
		addDinner(db, person.householdId, mon, { type: 'leftovers', note: 'Taco night' });
		addDinner(db, person.householdId, nextTue, { type: 'leftovers', note: 'Pizza' });
		addDinner(db, person.householdId, afterThu, { type: 'leftovers', note: 'Soup' });
		await open(page, '/menu');

		// One week however far the swipe goes, without opening the day it crossed.
		await swipe(day(page, addDays(sunday, 3)), -300);
		await showsWeek(page, next, { [nextTue]: 'Pizza' });
		await swipe(day(page, addDays(next, 3)), -80);
		await showsWeek(page, after, { [afterThu]: 'Soup' });
		await swipe(day(page, addDays(after, 3)), 300);
		await showsWeek(page, next, { [nextTue]: 'Pizza' });
		await swipe(day(page, addDays(next, 3)), 80);
		await showsWeek(page, sunday, { [mon]: 'Taco night' });
		await expect(thisWeek(page)).toHaveCount(0);
		await expect(day(page, today()).locator('.tonight')).toHaveText('Tonight');

		// The arrows go on from a week swiped to, and swiping from theirs.
		await arrow(page, 'Next week').tap();
		await showsWeek(page, next, { [nextTue]: 'Pizza' });
		await swipe(day(page, addDays(next, 3)), 200);
		await showsWeek(page, sunday, { [mon]: 'Taco night' });

		// Menu help tells people about it.
		await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).tap();
		const help = page.getByRole('dialog', { name: 'Help: Menu' });
		await expect(help).toContainText(
			'The arrows beside the dates change the week, or swipe the days left or right.'
		);
		await help.getByRole('button', { name: 'Close' }).tap();
		await expect(help).toBeHidden();

		// Tapping a day still opens it.
		await day(page, mon).tap();
		await expect(page).toHaveURL(new RegExp(`/menu/${mon}$`));
		await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Taco night');
	});

	test('swipes from December into January of the next year, and back', async ({
		page,
		db,
		person
	}) => {
		addDinner(db, person.householdId, '2026-12-31', { type: 'leftovers', note: "New Year's Eve" });
		addDinner(db, person.householdId, '2027-01-01', { type: 'leftovers', note: "New Year's Day" });
		const newYear = { '2026-12-31': "New Year's Eve", '2027-01-01': "New Year's Day" };
		await open(page, '/menu?week=2026-12-20');

		await swipe(day(page, '2026-12-23'), -200);
		await showsWeek(page, '2026-12-27', newYear);
		await swipe(day(page, '2026-12-30'), -200);
		await showsWeek(page, '2027-01-03');
		await swipe(day(page, '2027-01-06'), 200);
		await showsWeek(page, '2026-12-27', newYear);
		await swipe(day(page, '2026-12-30'), 200);
		await showsWeek(page, '2026-12-20');
	});

	test('keeps the week for scrolling, short, slanted and two-finger swipes, and swipes off the days', async ({
		page,
		person: _
	}) => {
		const sunday = sundayOf(today());
		await open(page, '/menu');
		// The weeks the page loads, to show that only the real swipe loaded one.
		const loads: (string | null)[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.pathname === '/menu/__data.json') loads.push(url.searchParams.get('week'));
		});
		// Wednesday in whichever week shows, so a wrong week change fails at the end, not here.
		const wednesday = page.locator('a.day').nth(3);
		const heading = weekLabel(page);

		// Less than 60 pixels across.
		await swipe(wednesday, -50);
		// More than half as far down as across.
		await swipe(wednesday, -160, 100);
		// Across the week's heading rather than its days.
		await swipe(heading, -200);
		// Up the screen, which scrolls the page as before, even straying 70 pixels sideways.
		await swipe(wednesday, 70, -300);
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

		// Once the page stops moving, and the days the short swipe moved are back in place
		// (MEA-249), a real swipe still goes a week on from the week shown, and that's the only
		// week loaded. (A tap would leave a mouse pointer over a link, which loads its page ahead
		// of time.)
		await expect(page.locator('.beside')).toHaveCount(0);
		await wednesday.scrollIntoViewIfNeeded();
		await swipe(wednesday, -200);
		await showsWeek(page, addDays(sunday, 7));
		expect(loads).toEqual([addDays(sunday, 7)]);

		// With a second finger, off the days, as in a pinch. It goes last because full Chrome's
		// touch emulation, unlike the headless shell CI runs, then holds the second finger down
		// for the rest of the page, so every later swipe would be a pinch too (MEA-79).
		await touch(page, await stroke(wednesday, -200), await stroke(heading, -200));
		await showsWeek(page, addDays(sunday, 7));
		expect(loads).toEqual([addDays(sunday, 7)]);
	});

	test('moves the days with the finger, with the week before or after beside them (MEA-249)', async ({
		page,
		db,
		person
	}) => {
		const sunday = sundayOf(today());
		const [previous, next] = [addDays(sunday, -7), addDays(sunday, 7)];
		const [mon, previousThu, nextTue] = [addDays(sunday, 1), addDays(previous, 4), addDays(next, 2)];
		addDinner(db, person.householdId, mon, { type: 'leftovers', note: 'Taco night' });
		addDinner(db, person.householdId, previousThu, { type: 'leftovers', note: 'Soup' });
		addDinner(db, person.householdId, nextTue, { type: 'leftovers', note: 'Pizza' });
		// Another household's dinner, which no week shows.
		addDinner(db, addPerson(db).householdId, addDays(next, 3), { type: 'leftovers', note: 'Secret' });
		await open(page, `/menu?week=${sunday}`);
		const wednesday = day(page, addDays(sunday, 3));
		const start = await left(wednesday);
		const unmoved = [
			page.getByRole('heading', { name: 'Menu', level: 1 }),
			page.getByRole('navigation', { name: 'Weeks' }),
			page.getByRole('region', { name: 'Requests' })
		];
		const boxes = await Promise.all(unmoved.map((section) => section.boundingBox()));
		const nextWeek = page.locator('.next-week .day');
		const previousWeek = page.locator('.previous-week .day');
		// The weeks either side wait off the page until a swipe moves the days.
		await expect(page.locator('.beside')).toHaveCount(0);

		// To the left, next week comes in from the right, with its days and dinners.
		const finger = await press(wednesday);
		await finger.move(-100);
		await expect.poll(() => offset(wednesday, start)).toBe(-100);
		await expect(nextWeek).toHaveText(weekDays(next, { [nextTue]: 'Pizza' }));
		// None of its days has come yet, so each is a card, as on its own week (MEA-284).
		expect(await looks(nextWeek)).toEqual(pastLines(next));
		await expect(nextWeek.first()).toBeInViewport();
		await expect(previousWeek.first()).not.toBeInViewport();
		// Only the days move, and the page doesn't scroll sideways.
		expect(await Promise.all(unmoved.map((section) => section.boundingBox()))).toEqual(boxes);
		expect(await sideways(page)).toBe(0);

		// Back past where it started, to the right, last week comes in from the left.
		await finger.move(200);
		await expect.poll(() => offset(wednesday, start)).toBe(100);
		await expect(previousWeek).toHaveText(weekDays(previous, { [previousThu]: 'Soup' }));
		// Each of its days has passed, so each is a line, Thursday's dinner included (MEA-284).
		expect(await looks(previousWeek)).toEqual(pastLines(previous));
		await expect(previousWeek.first()).toBeInViewport();
		await expect(nextWeek.first()).not.toBeInViewport();
		expect(await Promise.all(unmoved.map((section) => section.boundingBox()))).toEqual(boxes);
		expect(await sideways(page)).toBe(0);

		// Let go 40 pixels from where it started, too short a swipe: the days slide back.
		await finger.move(-60);
		await finger.lift();
		await expect.poll(() => offset(wednesday, start)).toBe(0);
		await expect(page.locator('.beside')).toHaveCount(0);
		await showsWeek(page, sunday, { [mon]: 'Taco night' });
	});

	test('slides the days on into the week a swipe opens, from the side it comes in from', async ({
		page,
		db,
		person
	}) => {
		const sunday = sundayOf(today());
		const next = addDays(sunday, 7);
		const nextTue = addDays(next, 2);
		addDinner(db, person.householdId, nextTue, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu?week=${sunday}`);
		const start = await left(day(page, addDays(sunday, 3)));

		// Each week waits to load, so the test sees where the days stop before it shows.
		let release = await holdWeek(page, next);
		let finger = await press(day(page, addDays(sunday, 3)));
		await finger.move(-100);
		const incoming = page.locator('.next-week .day').nth(3);
		let from = await left(incoming);
		let lefts = await noteLefts(incoming);
		await finger.lift();
		// Next week's Wednesday slides left, from beside the days into Wednesday's place.
		await expect.poll(() => offset(incoming, start)).toBe(0);
		expectSlide(await lefts(), from, start);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
		release();
		await showsWeek(page, next, { [nextTue]: 'Pizza' });
		await expect(page.locator('.beside')).toHaveCount(0);
		expect(await offset(day(page, addDays(next, 3)), start)).toBe(0);

		// To the right, this week's Wednesday slides back in from the left.
		release = await holdWeek(page, sunday);
		finger = await press(day(page, addDays(next, 3)));
		await finger.move(100);
		const returning = page.locator('.previous-week .day').nth(3);
		from = await left(returning);
		lefts = await noteLefts(returning);
		await finger.lift();
		await expect.poll(() => offset(returning, start)).toBe(0);
		expectSlide(await lefts(), from, start);
		release();
		await showsWeek(page, sunday);
		expect(await offset(day(page, addDays(sunday, 3)), start)).toBe(0);
	});

	test("slides the days back into place when a swipe doesn't change the week", async ({
		page,
		person: _
	}) => {
		const sunday = sundayOf(today());
		await open(page, `/menu?week=${sunday}`);
		const loads = weekLoads(page);
		const wednesday = day(page, addDays(sunday, 3));
		const start = await left(wednesday);

		/** What `end` does to the swipe makes the days slide back from where the finger left them. */
		async function slidesBack(end: () => Promise<void>) {
			const from = await left(wednesday);
			const lefts = await noteLefts(wednesday);
			await end();
			await expect.poll(() => offset(wednesday, start)).toBe(0);
			expectSlide(await lefts(), from, start);
			await expect(page.locator('.beside')).toHaveCount(0);
		}

		// Less than 60 pixels across.
		let finger = await press(wednesday);
		await finger.move(-50);
		await slidesBack(finger.lift);
		// Across, then down: more than half as far down as across.
		finger = await press(wednesday);
		await finger.move(-120);
		await finger.move(0, 80);
		await slidesBack(finger.lift);
		// Interrupted, as when the browser takes the touch for itself, however far it went.
		finger = await press(wednesday);
		await finger.move(-200);
		await slidesBack(finger.cancel);
		// A second finger landing off the days, as a pinch starts. It goes last, as full Chrome
		// then holds that finger down for the rest of the page (MEA-79).
		finger = await press(wednesday);
		await finger.move(-120);
		await slidesBack(async () => {
			await finger.addFinger(page.getByRole('heading', { name: 'Menu', level: 1 }));
			await finger.move(-20);
		});
		await finger.lift();

		await showsWeek(page, sunday);
		expect(loads).toEqual([]);
	});

	// On a slow connection, a second swipe made while the first's week loaded did nothing, so
	// swiping twice went one week (MEA-149).
	test('counts each swipe made while a week opens, and slides on from it once it shows (MEA-149)', async ({
		page,
		db,
		person
	}) => {
		const sunday = sundayOf(today());
		const [next, after] = [addDays(sunday, 7), addDays(sunday, 14)];
		const afterTue = addDays(after, 2);
		addDinner(db, person.householdId, afterTue, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu?week=${sunday}`);
		const loads = weekLoads(page);
		const track = page.locator('.track');
		const wednesday = day(page, addDays(sunday, 3));
		const start = await left(wednesday);
		// Swipes across Wednesday's place, where this week's days still are as they set off
		// after a short first swipe.
		const { x, y } = await middle(wednesday);
		const short = { from: { x: x + 40, y }, to: { x: x - 40, y } };
		const toLeft = { from: { x: x + 40, y }, to: { x: x - 160, y } };
		const toRight = { from: { x: x - 160, y }, to: { x: x + 40, y } };
		// In slow motion, so the swipes after the first start on this week's days as they slide.
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Animation.enable');
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.02 });

		// Each week waits to load, so the test sees what shows meanwhile.
		const releaseNext = await holdWeek(page, next);
		const releaseAfter = await holdWeek(page, after);
		await touch(page, short);
		// While this week's days slide away, swipes on them count, either way: one on, so far.
		await touch(page, toLeft);
		await touch(page, toRight);
		await touch(page, toLeft);
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });

		// Once next week's days are in place, while it loads, they're dimmed, and swipes on them
		// count too, though the days don't follow the finger: one on and one back.
		const incoming = page.locator('.next-week .day').nth(3);
		await expect.poll(() => offset(incoming, start)).toBe(0);
		await expect(track).toHaveCSS('opacity', '0.6');
		const finger = await press(incoming);
		await finger.move(-100);
		expect(await offset(incoming, start)).toBe(0);
		await finger.lift();
		await touch(page, toRight);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sunday}$`));
		expect(loads).toEqual([next]);

		// Next week shows, then its days slide on into the week after, with its dinners, for the
		// swipe still waiting, and stay dimmed while that week loads.
		releaseNext();
		await showsWeek(page, next);
		const following = page.locator('.next-week .day');
		await expect(following).toHaveText(weekDays(after, { [afterTue]: 'Pizza' }));
		await expect.poll(() => offset(following.nth(3), start)).toBe(0);
		await expect(track).toHaveCSS('opacity', '0.6');
		releaseAfter();
		await showsWeek(page, after, { [afterTue]: 'Pizza' });
		await expect(track).toHaveCSS('opacity', '1');
		await expect(page.locator('.beside')).toHaveCount(0);
		// A week for each swipe, each loaded once.
		expect(loads).toEqual([next, after]);
	});

	test("counts a swipe made while the days slide back, and slides on once they're in place (MEA-149)", async ({
		page,
		person: _
	}) => {
		const sunday = sundayOf(today());
		const next = addDays(sunday, 7);
		await open(page, `/menu?week=${sunday}`);
		const loads = weekLoads(page);
		const wednesday = day(page, addDays(sunday, 3));
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Animation.enable');

		// Too short a swipe, so the days slide back, in slow motion, and a swipe while they do
		// waits its turn.
		const finger = await press(wednesday);
		await finger.move(-50);
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.02 });
		await finger.lift();
		await swipe(wednesday, -200);
		expect(loads).toEqual([]);
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });

		await showsWeek(page, next);
		expect(loads).toEqual([next]);
	});

	test('drops the swipes waiting their turn when a button opens a week first (MEA-149)', async ({
		page,
		person: _
	}) => {
		const sunday = sundayOf(today());
		const [next, after] = [addDays(sunday, 7), addDays(sunday, 14)];
		await open(page, `/menu?week=${next}`);
		const start = await left(day(page, addDays(next, 3)));
		const release = await holdWeek(page, after);
		const answered = page.waitForResponse(
			(response) => new URL(response.url()).searchParams.get('week') === after
		);

		// A swipe, and another once the week after's days are in place, while it loads.
		await swipe(day(page, addDays(next, 3)), -200);
		const incoming = page.locator('.next-week .day').nth(3);
		await expect.poll(() => offset(incoming, start)).toBe(0);
		await swipe(incoming, -200);
		// The previous week's arrow opens this week first.
		await arrow(page, 'Previous week').tap();
		await showsWeek(page, sunday);

		// Once the week after answers, this week stays: the swipe waiting was dropped. Had it
		// gone on, next week would have opened by now. (The tap leaves a mouse pointer over the
		// arrow, which loads its week ahead of time, so the test doesn't count the weeks loaded.)
		release();
		await answered;
		await page.waitForTimeout(500);
		await showsWeek(page, sunday);
	});

	test('opens the week with the page still scrolled where it was', async ({ page, db, person }) => {
		// Next week and the week after, whose days are all cards, which show notes whole.
		const sunday = addDays(sundayOf(today()), 7);
		const next = addDays(sunday, 7);
		// A few lines on every day of both weeks, so the days go past the bottom of the screen.
		const note = 'Line one\nLine two\nLine three';
		for (let index = 0; index < 14; index += 1) {
			addDinner(db, person.householdId, addDays(sunday, index), { note });
		}
		await open(page, `/menu?week=${sunday}`);
		const thursday = day(page, addDays(sunday, 4));
		await thursday.evaluate((row) => row.scrollIntoView({ block: 'center' }));
		const scrolled = await page.evaluate(() => window.scrollY);
		expect(scrolled).toBeGreaterThan(0);

		await swipe(thursday, -200);
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${next}$`));
		await expectDays(page, Array.from({ length: 7 }, (_, index) => addDays(next, index)));
		expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
	});

	test.describe('with reduced motion', () => {
		test.use({ reducedMotion: 'reduce' });

		test('puts the days straight into place when the finger lifts', async ({
			page,
			person: _
		}) => {
			const sunday = sundayOf(today());
			const next = addDays(sunday, 7);
			await open(page, `/menu?week=${sunday}`);
			const wednesday = day(page, addDays(sunday, 3));
			const start = await left(wednesday);

			// Back from a swipe too short to change the week.
			let finger = await press(wednesday);
			await finger.move(-50);
			let lefts = await noteLefts(wednesday);
			await finger.lift();
			await expect.poll(() => offset(wednesday, start)).toBe(0);
			expectJump(await lefts(), start - 50, start);

			// On into the week a swipe opens.
			const release = await holdWeek(page, next);
			finger = await press(wednesday);
			await finger.move(-100);
			const incoming = page.locator('.next-week .day').nth(3);
			const from = await left(incoming);
			lefts = await noteLefts(incoming);
			await finger.lift();
			await expect.poll(() => offset(incoming, start)).toBe(0);
			expectJump(await lefts(), from, start);
			release();
			await showsWeek(page, next);
		});
	});
});

// Swiping a date's page sideways opens the next or previous date, as swiping the week's days
// changes the week (design 7, Dinner; MEA-314). These send real touch input too.
test.describe('swiping between dates', () => {
	const heading = (page: Page) => page.getByRole('heading', { level: 1 });
	const note = (page: Page) => page.getByLabel('Note', { exact: true });

	/** A date as the top of its page says it, its weekday spelled out: "Sunday, Dec 20". */
	function dateHeading(date: string): RegExp {
		return new RegExp(`^${weekday(date)}[a-z]*, ${monthDay(date)}(, \\d{4})?$`);
	}

	/** "‹ Week of Dec 20", for the week a date is in. */
	function weekOf(date: string): string {
		return `‹ Week of ${monthDay(sundayOf(date))}`;
	}

	/**
	 * The date's page is showing: its address, its date at the top and its week, and the note of
	 * its dinner, or "Not planned yet." with none.
	 */
	async function showsDate(page: Page, date: string, dinnerNote?: string) {
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		await expect(heading(page)).toHaveText(dateHeading(date));
		await expect(page.getByRole('link', { name: weekOf(date) })).toBeVisible();
		if (dinnerNote === undefined) await expect(page.getByText('Not planned yet.')).toBeVisible();
		else await expect(note(page)).toHaveValue(dinnerNote);
	}

	/** A finger's way from the middle of what's there, `across` pixels to the right. */
	async function strokeFrom(on: Locator, across: number): Promise<Stroke> {
		const box = await on.boundingBox();
		if (!box) throw new Error('Nothing there to swipe');
		const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		return { from: start, to: { x: start.x + across, y: start.y } };
	}

	/** The dates whose dinners the page loads. */
	function dateLoads(page: Page) {
		const loads: string[] = [];
		page.on('request', (request) => {
			const date = /^\/menu\/([^/]+)\/__data\.json$/.exec(new URL(request.url()).pathname)?.[1];
			if (date) loads.push(date);
		});
		return loads;
	}

	/** Holds back that date's dinners until the function it returns is called. */
	function holdDate(page: Page, date: string) {
		return holdAnswers(page, (url) => url.pathname === `/menu/${date}/__data.json`);
	}

	/** The top of the date before or after, beside the page while a swipe moves it (MEA-318). */
	function beside(page: Page, side: 'previous' | 'next') {
		return page.locator(`.${side}-date`);
	}

	/** The date at the top of the date beside, where it is on the screen. */
	function besideHeading(page: Page, side: 'previous' | 'next') {
		return beside(page, side).locator('h1');
	}

	test('opens the next date for each swipe left and the previous one for each swipe right, each with a Back step', async ({
		page,
		db,
		person
	}) => {
		const saturday = addDays(sundayOf(today()), 6);
		const [friday, sunday] = [addDays(saturday, -1), addDays(saturday, 1)];
		addDinner(db, person.householdId, saturday, { type: 'leftovers', note: 'Pizza' });
		addDinner(db, person.householdId, sunday, { type: 'leftovers', note: 'Soup' });
		await open(page, `/menu/${saturday}`);

		// One date however far the swipe goes, into the next week.
		await swipe(note(page), -300);
		await showsDate(page, sunday, 'Soup');
		// From ‹ Week of, which it doesn't tap, so the week doesn't open.
		await touch(page, await strokeFrom(page.getByRole('link', { name: /^‹ Week of/ }), 80));
		await showsDate(page, saturday, 'Pizza');
		await swipe(types(page), 200);
		await showsDate(page, friday);

		await page.goBack();
		await showsDate(page, saturday, 'Pizza');
		await page.goBack();
		await showsDate(page, sunday, 'Soup');
		await page.goBack();
		await showsDate(page, saturday, 'Pizza');

		// Dinner help tells people about it.
		await page.getByRole('banner').getByRole('button', { name: 'Help', exact: true }).tap();
		await expect(page.getByRole('dialog', { name: 'Help: Dinner' })).toContainText(
			'Swipe left or right for the next or previous day.'
		);
	});

	test('opens the date at the top of the page', async ({ page, person: _ }) => {
		// A screen short enough for the page to scroll, though not so short that the header
		// scrolls away (MEA-220).
		await page.setViewportSize({ width: 412, height: 560 });
		const date = addDays(today(), 1);
		await open(page, `/menu/${date}`);
		const requests = page.getByRole('heading', { name: 'Requests', exact: true });
		await requests.scrollIntoViewIfNeeded();
		await expect.poll(() => scrolled(page)).toBeGreaterThan(0);

		await swipe(requests, -200);
		await showsDate(page, addDays(date, 1));
		await expect.poll(() => scrolled(page)).toBe(0);
	});

	test('keeps the date for short, slanted and two-finger swipes, scrolling, and swipes off the page or in a sheet', async ({
		page,
		db,
		person
	}) => {
		await page.setViewportSize({ width: 412, height: 560 });
		const date = addDays(today(), 1);
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu/${date}`);
		// The dates the page loads, to show that none was.
		const loads = dateLoads(page);

		// Less than 60 pixels across.
		await swipe(note(page), -50);
		// More than half as far down as across.
		await swipe(note(page), -160, 100);
		// Up the screen, which scrolls the page as before, even straying 70 pixels sideways.
		await swipe(types(page), 70, -300);
		await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
		// Across the header and the tab bar.
		await swipe(page.getByRole('banner'), -200);
		await swipe(page.getByRole('navigation', { name: 'Main' }), -200);
		// In a sheet, which stays open.
		await moveButton(page).tap();
		const sheet = page.getByRole('dialog', { name: 'Move to another date' });
		await slidUp(sheet);
		await swipe(sheet, -200);
		await expect(sheet).toBeVisible();
		await sheet.getByRole('button', { name: 'Cancel' }).tap();
		await expect(sheet).toBeHidden();
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		expect(loads).toEqual([]);

		// With a second finger, off the page, as in a pinch. It goes last because full Chrome's
		// touch emulation, unlike the headless shell CI runs, then holds the second finger down for
		// the rest of the page (MEA-79).
		await touch(
			page,
			await stroke(note(page), -200),
			await stroke(page.getByRole('banner'), -200)
		);
		await showsDate(page, date, 'Pizza');
		expect(loads).toEqual([]);
	});

	test('moves the page with the finger, with the top of the date before or after beside it (MEA-318)', async ({
		page,
		db,
		person
	}) => {
		// Tomorrow, so the date before is today.
		const date = addDays(today(), 1);
		const [before, after] = [today(), addDays(date, 1)];
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		// Another date's dinner, which the date beside doesn't show.
		addDinner(db, person.householdId, after, { type: 'leftovers', note: 'Soup' });
		await open(page, `/menu/${date}`);
		const start = await left(heading(page));
		const unmoved = [
			page.getByRole('banner'),
			page.getByRole('navigation', { name: 'Main' }),
			page.getByRole('button', { name: 'Send feedback' })
		];
		const boxes = await Promise.all(unmoved.map((part) => part.boundingBox()));
		// The dates either side wait off the page until a swipe moves it.
		await expect(page.locator('.beside')).toHaveCount(0);

		// To the left, the next date comes in from the right: the top of its page, its week and
		// its date, and nothing else.
		const finger = await press(note(page));
		await finger.move(-100);
		await expect.poll(() => offset(heading(page), start)).toBe(-100);
		const next = beside(page, 'next');
		await expect(next.locator('.week')).toHaveText(weekOf(after));
		await expect(besideHeading(page, 'next')).toHaveText(dateHeading(after));
		await expect(next).toHaveText(new RegExp(`^${weekOf(after)}\\s*${weekday(after)}`));
		await expect(next).not.toContainText('Today');
		await expect(next).not.toContainText('Soup');
		await expect(next).toBeInViewport();
		await expect(beside(page, 'previous')).not.toBeInViewport();
		// Only the page moves, and the page doesn't scroll sideways.
		expect(await Promise.all(unmoved.map((part) => part.boundingBox()))).toEqual(boxes);
		expect(await sideways(page)).toBe(0);

		// Back past where it started, to the right, the date before comes in from the left:
		// today, which says so.
		await finger.move(200);
		await expect.poll(() => offset(heading(page), start)).toBe(100);
		const previous = beside(page, 'previous');
		await expect(previous.locator('.week')).toHaveText(weekOf(before));
		await expect(besideHeading(page, 'previous')).toHaveText(dateHeading(before));
		await expect(previous.locator('.today')).toHaveText('Today');
		await expect(previous).toBeInViewport();
		await expect(next).not.toBeInViewport();
		expect(await Promise.all(unmoved.map((part) => part.boundingBox()))).toEqual(boxes);
		expect(await sideways(page)).toBe(0);

		// The dates beside have no links or buttons, and screen readers skip them: they find the
		// page's own week and heading alone.
		for (const side of [previous, next]) {
			await expect(side).toHaveAttribute('aria-hidden', 'true');
			await expect(side.locator('a, button')).toHaveCount(0);
		}
		await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
		await expect(page.getByRole('link', { name: /^‹ Week of/ })).toHaveCount(1);

		// Let go 40 pixels from where it started, too short a swipe: the page slides back.
		await finger.move(-60);
		await finger.lift();
		await expect.poll(() => offset(heading(page), start)).toBe(0);
		await expect(page.locator('.beside')).toHaveCount(0);
		await showsDate(page, date, 'Pizza');
	});

	test('moves nothing for a finger on the header, the tab bar or the feedback button, or in a sheet', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu/${date}`);
		const start = await left(heading(page));

		/** A finger on what's there moves 100 pixels to the left, and the page stays put. */
		async function staysPut(on: Locator) {
			const finger = await press(on);
			await finger.move(-100);
			expect(await offset(heading(page), start)).toBe(0);
			await expect(page.locator('.beside')).toHaveCount(0);
			await finger.lift();
		}

		await staysPut(page.getByRole('banner'));
		await staysPut(page.getByRole('navigation', { name: 'Main' }));
		await staysPut(page.getByRole('button', { name: 'Send feedback' }));
		await moveButton(page).tap();
		const sheet = page.getByRole('dialog', { name: 'Move to another date' });
		await slidUp(sheet);
		await staysPut(sheet.getByText('If that date already has a dinner'));
		await expect(sheet).toBeVisible();
	});

	test('slides the page on until the date beside is in its place, dimmed until that date shows', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		await open(page, `/menu/${date}`);
		const track = page.locator('.track');
		const start = await left(heading(page));

		// Each date waits to load, so the test sees where the page stops before it shows.
		let release = await holdDate(page, next);
		let finger = await press(types(page));
		await finger.move(-100);
		const incoming = besideHeading(page, 'next');
		let from = await left(incoming);
		let lefts = await noteLefts(incoming);
		await finger.lift();
		// The next date slides left, from beside the page into its place, and dims there while it
		// loads.
		await expect.poll(() => offset(incoming, start)).toBe(0);
		expectSlide(await lefts(), from, start);
		await expect(track).toHaveCSS('opacity', '0.6');
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		release();
		await showsDate(page, next, 'Soup');
		await expect(track).toHaveCSS('opacity', '1');
		await expect(page.locator('.beside')).toHaveCount(0);
		expect(await offset(heading(page), start)).toBe(0);

		// To the right, the date before slides back in from the left.
		release = await holdDate(page, date);
		finger = await press(note(page));
		await finger.move(100);
		const returning = besideHeading(page, 'previous');
		from = await left(returning);
		lefts = await noteLefts(returning);
		await finger.lift();
		await expect.poll(() => offset(returning, start)).toBe(0);
		expectSlide(await lefts(), from, start);
		await expect(track).toHaveCSS('opacity', '0.6');
		release();
		await showsDate(page, date);
		await expect(track).toHaveCSS('opacity', '1');
		expect(await offset(heading(page), start)).toBe(0);
	});

	test('shows the date beside at the top of the screen when scrolled down, where its heading is once it opens', async ({
		page,
		person: _
	}) => {
		// A screen short enough for the page to scroll, though not so short that the header
		// scrolls away (MEA-220).
		await page.setViewportSize({ width: 412, height: 560 });
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		await open(page, `/menu/${date}`);
		const start = await left(heading(page));
		const requests = page.getByRole('heading', { name: 'Requests', exact: true });
		await requests.scrollIntoViewIfNeeded();
		await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
		await expect(heading(page)).not.toBeInViewport();

		const release = await holdDate(page, next);
		const finger = await press(requests);
		await finger.move(-100);
		const incoming = besideHeading(page, 'next');
		// On the screen, just under the header.
		const header = (await page.getByRole('banner').boundingBox())!;
		const week = (await beside(page, 'next').locator('.week').boundingBox())!;
		expect(week.y).toBeGreaterThan(header.y + header.height);
		expect(week.y).toBeLessThan(header.y + header.height + 40);
		await finger.lift();
		await expect.poll(() => offset(incoming, start)).toBe(0);
		const stopped = (await incoming.boundingBox())!;

		// The date opens at the top of its page, with its heading where the date beside stopped.
		release();
		await showsDate(page, next);
		await expect.poll(() => scrolled(page)).toBe(0);
		const opened = (await heading(page).boundingBox())!;
		expect(opened.x).toBeCloseTo(stopped.x, 0);
		expect(opened.y).toBeCloseTo(stopped.y, 0);
	});

	test('opens a planned date with its heading where the date beside stopped, Move beside it or under it (MEA-303)', async ({
		page,
		db,
		person
	}) => {
		const date = today();
		const [before, after] = [addDays(date, -1), addDays(date, 1)];
		addDinner(db, person.householdId, before, { type: 'leftovers', note: 'Soup' });
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		addDinner(db, person.householdId, after, { type: 'leftovers', note: 'Salad' });

		/** Swipes from the date shown to today, which has Today and Move, beside or under it. */
		async function swipesToToday(across: number, side: 'previous' | 'next', moveBeside: boolean) {
			const start = await left(heading(page));
			const release = await holdDate(page, date);
			const finger = await press(types(page));
			await finger.move(across);
			// The date beside has no Move or other buttons, though its page has.
			await expect(beside(page, side).locator('a, button')).toHaveCount(0);
			await finger.lift();
			const incoming = besideHeading(page, side);
			await expect.poll(() => offset(incoming, start)).toBe(0);
			const stopped = await box(incoming);

			release();
			await showsDate(page, date, 'Pizza');
			const opened = await box(heading(page));
			const move = await box(moveButton(page));
			if (moveBeside) expect(move.y + move.height / 2).toBeCloseTo(opened.y + opened.height / 2, 0);
			else expect(move.y).toBeGreaterThanOrEqual(opened.y + opened.height);
			expect(opened.x).toBeCloseTo(stopped.x, 0);
			expect(opened.y).toBeCloseTo(stopped.y, 0);
			expect(opened.width).toBeCloseTo(stopped.width, 0);
			expect(opened.height).toBeCloseTo(stopped.height, 0);
		}

		// Move beside the date and Today on a wide screen, and under them on the narrowest phone,
		// each way: to the left from the date before, and to the right from the date after.
		for (const [width, moveBeside] of [
			[800, true],
			[320, false]
		] as const) {
			await page.setViewportSize({ width, height: 640 });
			await open(page, `/menu/${before}`);
			await swipesToToday(-100, 'next', moveBeside);
			await open(page, `/menu/${after}`);
			await swipesToToday(100, 'previous', moveBeside);
		}
	});

	test("slides the page back into place, and opens no date, when a swipe doesn't change the date", async ({
		page,
		person: _
	}) => {
		const date = addDays(today(), 1);
		await open(page, `/menu/${date}`);
		const loads = dateLoads(page);
		const start = await left(heading(page));

		/** What `end` does to the swipe makes the page slide back from where the finger left it. */
		async function slidesBack(end: () => Promise<void>) {
			const from = await left(heading(page));
			const lefts = await noteLefts(heading(page));
			await end();
			await expect.poll(() => offset(heading(page), start)).toBe(0);
			expectSlide(await lefts(), from, start);
			await expect(page.locator('.beside')).toHaveCount(0);
		}

		// Less than 60 pixels across.
		let finger = await press(types(page));
		await finger.move(-50);
		await slidesBack(finger.lift);
		// Across, then down: more than half as far down as across.
		finger = await press(types(page));
		await finger.move(-120);
		await finger.move(0, 80);
		await slidesBack(finger.lift);
		// Interrupted, as when the browser takes the touch for itself, however far it went.
		finger = await press(types(page));
		await finger.move(-200);
		await slidesBack(finger.cancel);
		// A second finger landing off the page, as a pinch starts. It goes last, as full Chrome
		// then holds that finger down for the rest of the page (MEA-79).
		finger = await press(types(page));
		await finger.move(-120);
		await slidesBack(async () => {
			await finger.addFinger(page.getByRole('banner'));
			await finger.move(-20);
		});
		await finger.lift();

		await showsDate(page, date);
		expect(loads).toEqual([]);
	});

	test('shows nothing beside the page past the ends of the calendar, and slides it back', async ({
		page,
		person: _
	}) => {
		// The last date, which has none after it, and the first, which has none before it.
		for (const [date, across] of [
			['9999-12-31', -200],
			['0000-01-01', 200]
		] as const) {
			await open(page, `/menu/${date}`);
			const loads = dateLoads(page);
			const start = await left(heading(page));
			const finger = await press(types(page));
			await finger.move(across);
			await expect.poll(() => offset(heading(page), start)).toBe(across);
			// Only the date on the other side is there, off the screen.
			await expect(beside(page, across < 0 ? 'next' : 'previous')).toHaveCount(0);
			await expect(beside(page, across < 0 ? 'previous' : 'next')).not.toBeInViewport();
			await finger.lift();
			await expect.poll(() => offset(heading(page), start)).toBe(0);
			await expect(page.locator('.beside')).toHaveCount(0);
			await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
			expect(loads).toEqual([]);
		}
	});

	test('asks before sliding on with something typed, and slides back when told to stay', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu/${date}`);
		await note(page).fill('Pizza and salad');
		const loads = dateLoads(page);
		const start = await left(heading(page));
		const questions: string[] = [];
		const stay = (dialog: Dialog) => {
			questions.push(dialog.message());
			void dialog.dismiss();
		};
		page.on('dialog', stay);

		// Cancel slides the page back from where the finger left it, with what was typed.
		let finger = await press(types(page));
		await finger.move(-200);
		const lefts = await noteLefts(heading(page));
		await finger.lift();
		await expect.poll(() => questions).toEqual([LEAVE]);
		await expect.poll(() => offset(heading(page), start)).toBe(0);
		expectSlide(await lefts(), start - 200, start);
		await expect(page.locator('.beside')).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`/menu/${date}$`));
		await expect(note(page)).toHaveValue('Pizza and salad');
		expect(loads).toEqual([]);

		// OK slides it on to the next date, which opens without asking again.
		page.off('dialog', stay);
		page.once('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.accept();
		});
		const release = await holdDate(page, next);
		finger = await press(types(page));
		await finger.move(-100);
		await finger.lift();
		await expect.poll(() => offset(besideHeading(page, 'next'), start)).toBe(0);
		release();
		await showsDate(page, next);
		expect(questions).toEqual([LEAVE, LEAVE]);
	});

	test('goes two dates on for two swipes, the second made while the first date loads (MEA-149)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const [next, after] = [addDays(date, 1), addDays(date, 2)];
		addDinner(db, person.householdId, after, { type: 'leftovers', note: 'Soup' });
		await open(page, `/menu/${date}`);
		const release = await holdDate(page, next);
		const loads = dateLoads(page);
		const start = await left(heading(page));

		await swipe(types(page), -200);
		await expect.poll(() => loads).toEqual([next]);
		// Once the next date is in place, while it loads, a swipe on it counts from it, though
		// the page doesn't follow it (MEA-318).
		const incoming = besideHeading(page, 'next');
		await expect.poll(() => offset(incoming, start)).toBe(0);
		const finger = await press(incoming);
		await finger.move(-100);
		expect(await offset(incoming, start)).toBe(0);
		await finger.lift();
		await showsDate(page, after, 'Soup');
		release();

		// The date between never showed, so Back goes to the date swiped from.
		await page.goBack();
		await showsDate(page, date);
	});

	test('counts a swipe made while the page slides back, and opens the date once the page is in place (MEA-149)', async ({
		page,
		person: _
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		await open(page, `/menu/${date}`);
		const start = await left(heading(page));
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Animation.enable');

		// Too short a swipe, so the page slides back, in slow motion, and a swipe made while it
		// does counts, though the page doesn't follow it.
		const finger = await press(types(page));
		await finger.move(-50);
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.02 });
		await finger.lift();
		const second = await press(types(page));
		await second.move(-100);
		expect(await offset(heading(page), start)).toBeGreaterThanOrEqual(-50);
		await second.lift();
		await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });

		await showsDate(page, next);
		expect(await offset(heading(page), start)).toBe(0);
	});

	// A change still on its way as the person swipes, or goes Back or Forward, to another date
	// finishes without a message or focus on that date's page (design 7, Dinner; MEA-319).

	/** Taps Clear and confirms it. */
	async function clear(page: Page) {
		await pickAction(page, 'Clear');
		await page.getByRole('dialog', { name: 'Clear' }).getByRole('button', { name: 'Clear' }).click();
	}

	/**
	 * Makes a change on the date's page with its request held back, then leaves for `to` and
	 * focuses its Note. Lets the request through, and waits until the answer has been handled:
	 * the page has reloaded after it.
	 */
	async function changeThenGoTo(
		page: Page,
		action: string,
		change: () => Promise<unknown>,
		to: string,
		leave: () => Promise<unknown>
	): Promise<void> {
		let reloaded!: Promise<unknown>;
		await changeThenLeave(page, action, change, async () => {
			await leave();
			await note(page).focus();
			reloaded = page.waitForResponse(
				(response) => new URL(response.url()).pathname === `/menu/${to}/__data.json`
			);
		});
		await reloaded;
	}

	test("keeps a refused Clear's message off the next date (MEA-319)", async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		const pizza = addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		const roast = addDinner(db, person.householdId, addDays(date, 3), {
			type: 'leftovers',
			note: 'Roast'
		});
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		await open(page, `/menu/${date}`);
		await showsDate(page, date, 'Pizza');

		// Someone moves the roast onto the date after the page opened, so Clear is refused.
		swap(db, roast, pizza);
		await changeThenGoTo(page, 'clear', () => clear(page), next, async () => {
			await swipe(types(page), -200);
			await showsDate(page, next, 'Soup');
		});
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(note(page)).toBeFocused();
		expect(dinnerRow(db, person.householdId, date)?.id).toBe(roast);

		// Back on the date, the roast shows, with no message.
		await swipe(types(page), 200);
		await showsDate(page, date, 'Roast');
		await expect(page.getByRole('alert')).toHaveCount(0);
	});

	test('keeps focus on the next date when Clear goes through after the swipe (MEA-319)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		await open(page, `/menu/${date}`);

		await changeThenGoTo(page, 'clear', () => clear(page), next, async () => {
			await swipe(types(page), -200);
			await showsDate(page, next);
		});
		expect(dinnerRow(db, person.householdId, date)).toBeUndefined();
		await expect(note(page)).toBeFocused();
	});

	test("keeps a refused dish add's message off the date Back goes to (MEA-319)", async ({
		page,
		db,
		person
	}) => {
		const before = addDays(today(), 1);
		const date = addDays(before, 1);
		addDinner(db, person.householdId, before, { type: 'leftovers', note: 'Soup' });
		const tacos = addDinner(db, person.householdId, date, { note: 'Tacos' });
		await open(page, `/menu/${before}`);
		await swipe(types(page), -200);
		await showsDate(page, date, 'Tacos');

		// Someone switches the dinner to Eating out after the page opened, so Rice isn't added.
		db.prepare("update dinners set type = 'eat_out' where id = ?").run(tacos);
		await changeThenGoTo(
			page,
			'addDish',
			async () => {
				await dishField(page).fill('Rice');
				await addButton(page).click();
			},
			before,
			async () => {
				await page.goBack();
				await showsDate(page, before, 'Soup');
			}
		);
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(note(page)).toBeFocused();
		expect(dinnerDishes(db, tacos)).toEqual([]);
	});

	test('keeps the next date when Save plans the date again after the swipe (MEA-320)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		const pizza = addDinner(db, person.householdId, date, { type: 'leftovers', note: 'Pizza' });
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.accept();
		});
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		await open(page, `/menu/${date}`);
		await showsDate(page, date, 'Pizza');

		// Someone else clears the dinner after the page opened.
		db.prepare('delete from dinners where id = ?').run(pizza);
		await note(page).fill('Pizza and salad');
		await changeThenGoTo(
			page,
			'details',
			() => page.getByRole('button', { name: 'Save' }).click(),
			next,
			async () => {
				await swipe(types(page), -200);
				await showsDate(page, next, 'Soup');
			}
		);
		await showsDate(page, next, 'Soup');
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(page.getByRole('status')).toHaveText('');
		await expect(note(page)).toBeFocused();
		expect(questions).toEqual([LEAVE]);
		expect(dinnerRow(db, person.householdId, date)).toMatchObject({
			type: 'leftovers',
			note: 'Pizza and salad'
		});
		expect(errors).toEqual([]);
	});

	// What's done on the date a swipe, Back or Forward opens goes at once, also while a change
	// planning the date before is still on its way. That change's answer, whether it went through
	// or not, never holds, sends again or drops it, and what waited for it on the date before goes
	// with that date's page (design 7, Dinner; MEA-322).

	/** The pages the details form's saves were sent from, as they're sent. */
	function savesFrom(page: Page): string[] {
		const sent: string[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.search === '?/details') sent.push(url.pathname);
		});
		return sent;
	}

	test('saves on the next date while a type planning the date is on its way, and keeps it when the type is refused (MEA-322)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		const saves = savesFrom(page);
		await open(page, `/menu/${date}`);
		await showsDate(page, date);

		// Someone plans the date after the page opened, so the type is refused. Its answer is held
		// back while the person swipes to the next date and saves there.
		const pizza = addDinner(db, person.householdId, date, { type: 'eat_out', note: 'Pizza' });
		const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
		const typeSent = page.waitForRequest((request) => new URL(request.url()).search === '?/type');
		await typeButton(page, 'Bringing a dish').click();
		await typeSent;
		await swipe(note(page), -200);
		await showsDate(page, next, 'Soup');
		await note(page).fill('Soup and bread');
		await saveToWeek(page, next);
		expect(saves).toEqual([`/menu/${next}`]);

		// The refusal comes once the week shows, which reloads, and changes nothing there.
		const reloaded = page.waitForResponse(
			(response) => new URL(response.url()).pathname === '/menu/__data.json'
		);
		typeAnswered();
		await reloaded;
		await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(next)}$`));
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(saves).toEqual([`/menu/${next}`]);
		expect(dinnerRows(db, person.householdId, next)).toEqual([
			expect.objectContaining({ type: 'leftovers', note: 'Soup and bread' })
		]);
		expect(dinnerRows(db, person.householdId, date)).toEqual([
			expect.objectContaining({ id: pizza, type: 'eat_out', note: 'Pizza' })
		]);
	});

	test('changes the date Back goes to at once while a type planning the date is on its way, and sends nothing that waited there (MEA-322)', async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		const saves = savesFrom(page);
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			void dialog.accept();
		});
		// Chromium's warning when a form no longer on the page is sent again, which it refuses.
		const unsendable: string[] = [];
		page.on('console', (message) => {
			if (message.text().includes('the form is not connected')) unsendable.push(message.text());
		});
		await open(page, `/menu/${next}`);
		await swipe(note(page), 200);
		await showsDate(page, date);

		// The type plans the date, and its answer is held back. Save, tapped meanwhile, waits for
		// it (MEA-128), and the person goes Back to the next date, leaving what was typed.
		const typeAnswered = await holdAnswers(
			page,
			(url) => url.pathname === `/menu/${date}` && url.search === '?/type'
		);
		await note(page).fill('Bring the big bowl');
		await typeButton(page, 'Bringing a dish').click();
		await expect.poll(() => dinnerRow(db, person.householdId, date)?.type).toBe('going');
		await page.getByRole('button', { name: 'Save' }).click();
		await page.goBack();
		await showsDate(page, next, 'Soup');

		// A type tapped there goes through at once.
		await typeButton(page, 'Cooking at home').click();
		await expect.poll(() => dinnerRow(db, person.householdId, next)?.type).toBe('cook');
		await expect(typeButton(page, 'Leftovers')).toBeEnabled();
		await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');

		// What's typed after it stays as the first date's type goes through, which reloads.
		await note(page).fill('Soup and bread');
		const reloaded = page.waitForResponse(
			(response) => new URL(response.url()).pathname === `/menu/${next}/__data.json`
		);
		typeAnswered();
		await reloaded;
		await expect(note(page)).toHaveValue('Soup and bread');
		await expect(typeButton(page, 'Cooking at home')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('alert')).toHaveCount(0);

		// Forward to the date shows the dinner the type planned, with what was typed back in its
		// form and not saved: the Save that waited went with that date's page.
		await page.goForward();
		await showsDate(page, date, 'Bring the big bowl');
		await expect(typeButton(page, 'Bringing a dish')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(dinnerRows(db, person.householdId, date)).toEqual([
			expect.objectContaining({ type: 'going', note: null })
		]);
		expect(dinnerRows(db, person.householdId, next)).toEqual([
			expect.objectContaining({ type: 'cook', note: 'Soup' })
		]);
		expect(saves).toEqual([]);
		expect(questions).toEqual([LEAVE, LEAVE]);
		expect(unsendable).toEqual([]);
	});

	test("shows a refusal on the date Forward goes to while a type planning the date is on its way, and nothing from the type's refusal (MEA-322)", async ({
		page,
		db,
		person
	}) => {
		const date = addDays(today(), 1);
		const next = addDays(date, 1);
		const tacos = addDinner(db, person.householdId, next, { note: 'Tacos' });
		await open(page, `/menu/${date}`);
		await swipe(note(page), -200);
		await showsDate(page, next, 'Tacos');
		await page.goBack();
		await showsDate(page, date);

		// Someone plans the date after the page opened, so the type is refused. Its answer is held
		// back while the person goes Forward.
		const pizza = addDinner(db, person.householdId, date, { type: 'eat_out', note: 'Pizza' });
		const typeAnswered = await holdAnswers(page, (url) => url.search === '?/type');
		const typeSent = page.waitForRequest((request) => new URL(request.url()).search === '?/type');
		await typeButton(page, 'Bringing a dish').click();
		await typeSent;
		await page.goForward();
		await showsDate(page, next, 'Tacos');

		// Someone switches the dinner to Eating out after it opened, so Rice isn't added, and the
		// page says so straight away, as it would with nothing else on its way.
		db.prepare("update dinners set type = 'eat_out' where id = ?").run(tacos);
		await dishField(page).fill('Rice');
		await addButton(page).click();
		const refused =
			"Rice wasn't added. Switch to Cooking at home or Bringing a dish to add dishes.";
		await expect(page.getByRole('alert')).toHaveText([refused]);
		await expect(page.getByRole('alert')).toBeFocused();

		// The type's refusal, once it comes, leaves the message, what's typed and focus as they are.
		await note(page).fill("Tacos at Rosa's");
		const reloaded = page.waitForResponse(
			(response) => new URL(response.url()).pathname === `/menu/${next}/__data.json`
		);
		typeAnswered();
		await reloaded;
		await expect(page.getByRole('alert')).toHaveText([refused]);
		await expect(note(page)).toBeFocused();
		await expect(note(page)).toHaveValue("Tacos at Rosa's");
		expect(dinnerRows(db, person.householdId, date)).toEqual([
			expect.objectContaining({ id: pizza, type: 'eat_out', note: 'Pizza' })
		]);
		expect(dinnerRows(db, person.householdId, next)).toEqual([
			expect.objectContaining({ id: tacos, type: 'eat_out', note: 'Tacos' })
		]);
		expect(dinnerDishes(db, tacos)).toEqual([]);
	});

	// Each change on a date's page that finishes once the person went to another date, by a swipe,
	// Back or Forward, or left for the week, leaves where they went as they have it: what they
	// typed and focus stay, with no message and no error page. One that went through shows back on
	// its date (design 7, Dinner; MEA-323).

	/** A change made on a date's page. */
	type LateChange = {
		/** What the person does, as the tests' titles say it. */
		name: string;
		/** The form action it sends, as in ?/type. */
		action: string;
		/**
		 * Puts what the change needs on `date`, which has nothing planned, and gives what the change
		 * changes, as stored.
		 */
		seed: (db: Database.Database, person: Person, date: string) => () => unknown;
		/** Makes the change on the date's page. */
		make: (page: Page) => Promise<unknown>;
		/** Checks that `date`'s page shows the change. */
		shows: (page: Page, date: string) => Promise<void>;
	};
	type Person = { userId: number; householdId: number };

	const lateChanges: LateChange[] = [
		{
			name: 'the type',
			action: 'type',
			seed: (db, { householdId }, date) => {
				addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerRow(db, householdId, date)?.type;
			},
			make: (page) => typeButton(page, 'Leftovers').click(),
			shows: (page) =>
				expect(typeButton(page, 'Leftovers')).toHaveAttribute('aria-pressed', 'true')
		},
		{
			name: 'Copy a dinner',
			action: 'copy',
			seed: (db, { householdId }, date) => {
				const rice = addRecipe(db, householdId, { name: 'Rice' });
				addDinner(db, householdId, addDays(today(), -1), { dishes: [[rice, 'main']] });
				const dinnerId = addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerDishes(db, dinnerId);
			},
			make: async (page) => {
				await page.getByRole('button', { name: 'Copy a dinner' }).click();
				await page
					.getByRole('dialog', { name: 'Copy a dinner' })
					.getByRole('button', { name: /^Rice/ })
					.click();
			},
			shows: (page) => expect(dishLinks(page)).toHaveText(['Rice'])
		},
		{
			name: 'Add a dinner',
			action: 'addDinner',
			seed: (db, { householdId }, date) => {
				addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerRows(db, householdId, date).map((dinner) => dinner.label);
			},
			make: async (page) => {
				await page.getByRole('button', { name: 'Add a dinner' }).click();
				const sheet = page.getByRole('dialog', { name: 'Add a dinner' });
				await sheet.getByLabel('Label for the dinner already planned').fill('Early');
				await sheet.getByLabel('Label for the new dinner').fill('Late');
				await sheet.getByRole('button', { name: 'Add dinner' }).click();
			},
			shows: async (page) => {
				await expect(page.getByRole('heading', { name: 'Early', exact: true })).toBeVisible();
				await expect(page.getByRole('heading', { name: 'Late', exact: true })).toBeVisible();
			}
		},
		{
			name: 'adding a dish',
			action: 'addDish',
			seed: (db, { householdId }, date) => {
				const dinnerId = addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerDishes(db, dinnerId);
			},
			make: async (page) => {
				await dishField(page).fill('Rice');
				await addButton(page).click();
			},
			shows: (page) => expect(dishLinks(page)).toHaveText(['Rice'])
		},
		{
			name: 'restoring an archived dish',
			action: 'restoreDish',
			seed: (db, { householdId }, date) => {
				addRecipe(db, householdId, { name: 'Banana bread', archived: true });
				const dinnerId = addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerDishes(db, dinnerId);
			},
			make: async (page) => {
				await dishField(page).fill('banana bread');
				await page.getByRole('option', { name: 'Add “banana bread” as a new dish' }).click();
				await page
					.getByRole('dialog', { name: 'Banana bread' })
					.getByRole('button', { name: 'Restore it and add' })
					.click();
			},
			shows: (page) => expect(dishLinks(page)).toHaveText(['Banana bread'])
		},
		{
			name: "a dish's role",
			action: 'role',
			seed: (db, { householdId }, date) => {
				const tacos = addRecipe(db, householdId, { name: 'Tacos' });
				const rice = addRecipe(db, householdId, { name: 'Rice' });
				const dinnerId = addDinner(db, householdId, date, {
					dishes: [
						[tacos, 'main'],
						[rice, 'side']
					]
				});
				return () => dinnerDishes(db, dinnerId);
			},
			make: (page) => page.getByLabel('Role for Rice').selectOption('dessert'),
			shows: (page) => expect(page.getByLabel('Role for Rice')).toHaveValue('dessert')
		},
		{
			name: "a dish's Remove",
			action: 'removeDish',
			seed: (db, { householdId }, date) => {
				const tacos = addRecipe(db, householdId, { name: 'Tacos' });
				const rice = addRecipe(db, householdId, { name: 'Rice' });
				const dinnerId = addDinner(db, householdId, date, {
					dishes: [
						[tacos, 'main'],
						[rice, 'side']
					]
				});
				return () => dinnerDishes(db, dinnerId);
			},
			make: (page) => page.getByRole('button', { name: 'Remove Rice' }).click(),
			shows: (page) => expect(dishLinks(page)).toHaveText(['Tacos'])
		},
		{
			name: "a request's Add",
			action: 'promoteDishRequest',
			seed: (db, person, date) => {
				const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
				askFor(db, person, 'Gumbo', { dishId: gumbo });
				addDinner(db, person.householdId, date, { note: 'Pizza' });
				return () => requestIds(db, person.householdId);
			},
			make: (page) => requestsSection(page).getByRole('button', { name: 'Add Gumbo' }).click(),
			shows: (page) => expect(dishLinks(page)).toHaveText(['Gumbo'])
		},
		{
			name: 'Remove request',
			action: 'removeRequest',
			seed: (db, person, date) => {
				const lasagna = addRecipe(db, person.householdId, { name: 'Lasagna' });
				askFor(db, person, 'Lasagna', { dishId: lasagna });
				addDinner(db, person.householdId, date, { dishes: [[lasagna, 'main']] });
				return () => requestIds(db, person.householdId);
			},
			// Add offers Remove request, since the dish is already on the dinner (MEA-198).
			make: async (page) => {
				await requestsSection(page).getByRole('button', { name: 'Add Lasagna' }).click();
				await requestsSection(page).getByRole('button', { name: 'Remove request' }).click();
			},
			shows: (page) => expect(requestsSection(page).getByText('No requests yet.')).toBeVisible()
		},
		{
			name: "a request's Edit",
			action: 'editRequest',
			seed: (db, person, date) => {
				const gumbo = addRecipe(db, person.householdId, { name: 'Gumbo' });
				const requestId = askFor(db, person, 'Gumbo', { dishId: gumbo, note: 'Spicy' });
				addDinner(db, person.householdId, date, { note: 'Pizza' });
				return () => requestRow(db, requestId).note;
			},
			make: async (page) => {
				await requestsSection(page).getByRole('button', { name: 'Edit Gumbo' }).click();
				await editSheet(page).getByLabel('Note (optional)').fill('Extra spicy');
				await editSheet(page).getByRole('button', { name: 'Save', exact: true }).click();
			},
			shows: (page) => expect(requestsSection(page).getByText('Extra spicy')).toBeVisible()
		},
		{
			name: 'Add to party list',
			action: 'addToNewPartyList',
			seed: (db, { householdId }, date) => {
				const burgers = addRecipe(db, householdId, {
					name: 'Burgers',
					ingredients: [{ item: 'Buns', amount: 4 }]
				});
				addDinner(db, householdId, date, { dishes: [[burgers, 'main']] });
				return () =>
					db.prepare('select name from party_lists where household_id = ?').all(householdId);
			},
			make: async (page) => {
				await pickAction(page, 'Add to party list');
				await page
					.getByRole('dialog', { name: 'Add to party list' })
					.getByRole('button', { name: 'Add to new list' })
					.click();
			},
			// The sheet offers the list it made.
			shows: async (page, date) => {
				await pickAction(page, 'Add to party list');
				await expect(
					page
						.getByRole('dialog', { name: 'Add to party list' })
						.getByRole('button', { name: `Party ${weekday(date)} ${monthDay(date)}` })
				).toBeVisible();
			}
		},
		{
			name: 'Clear',
			action: 'clear',
			seed: (db, { householdId }, date) => {
				addDinner(db, householdId, date, { note: 'Pizza' });
				return () => dinnerRow(db, householdId, date);
			},
			make: (page) => clear(page),
			shows: (page) => expect(page.getByText('Not planned yet.')).toBeVisible()
		}
	];

	/** Two dinners on the date, Kids and Adults, so its last dinner has a heading to focus. */
	function kidsAndAdults(db: Database.Database, householdId: number, date: string) {
		const kids = addDinner(db, householdId, date, { type: 'leftovers', note: 'Soup' });
		const adults = addDinner(db, householdId, date, { type: 'leftovers', note: 'Stew' });
		labelDinner(db, kids, 'Kids');
		labelDinner(db, adults, 'Adults');
	}

	/** The Kids dinner's note, on a date kidsAndAdults planned. */
	function kidsNote(page: Page) {
		return page
			.getByRole('region', { name: 'Kids', exact: true })
			.getByLabel('Note', { exact: true });
	}

	/** Closes the sheet the change was made in, if it's open, so the person can swipe or go on. */
	async function closeSheet(page: Page) {
		const sheet = page.locator('dialog[open]');
		if ((await sheet.count()) > 0) await sheet.getByRole('button', { name: 'Close' }).click();
	}

	/**
	 * Swipes the date's page across its heading, at the top of the page, which a change made
	 * further down, such as a request's Add, scrolled away.
	 */
	async function swipeFromTop(page: Page, across: number) {
		await page.evaluate(() => window.scrollTo(0, 0));
		await swipe(heading(page), across);
	}

	/** Collects what the page throws. */
	function thrown(page: Page): string[] {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		return errors;
	}

	/**
	 * Makes the change on the date's page with its request held back, then goes to `to` with
	 * `leave` and types in its Kids note, which keeps focus. Lets the request through, or gives it
	 * `answer`, and once the page has had time to deal with the answer, checks that `to` is as the
	 * person has it: what they typed, focus where they put it, no message and no error page.
	 */
	async function finishesOn(
		page: Page,
		change: LateChange,
		to: string,
		leave: () => Promise<unknown>,
		answer?: (route: Route) => Promise<void>
	): Promise<void> {
		const typed = `Soup, with ${change.action} on its way`;
		const held = await changeThenLeave(
			page,
			change.action,
			() => change.make(page),
			async () => {
				await leave();
				await expect(heading(page)).toHaveText(dateHeading(to));
				await kidsNote(page).fill(typed);
			},
			answer
		);
		await held.response();
		// Time for the page to show anything it would (MEA-320).
		await page.waitForTimeout(500);
		await expect(page).toHaveURL(new RegExp(`/menu/${to}$`));
		await expect(heading(page)).toHaveText(dateHeading(to));
		await expect(kidsNote(page)).toHaveValue(typed);
		await expect(kidsNote(page)).toBeFocused();
		await expect(page.getByRole('alert')).toHaveCount(0);
	}

	for (const change of lateChanges) {
		test(`leaves the date Back or a swipe opens as the person has it when ${change.name}, still on its way, is refused or goes through, and shows it back on its date (MEA-323)`, async ({
			page,
			db,
			person
		}) => {
			const date = addDays(today(), 1);
			const next = addDays(date, 1);
			const stored = change.seed(db, person, date);
			const before = stored();
			kidsAndAdults(db, person.householdId, next);
			// Leaving the next date with its note typed asks, and goes.
			page.on('dialog', (dialog) => void dialog.accept());
			const errors = thrown(page);
			await open(page, `/menu/${next}`);
			await swipeFromTop(page, 200);
			await expect(heading(page)).toHaveText(dateHeading(date));

			// Refused after Back: nothing changed, and Forward shows the date with no message.
			await finishesOn(page, change, next, () => page.goBack(), refusedWith(date, CHANGED));
			expect(stored()).toEqual(before);
			await page.goForward();
			await expect(heading(page)).toHaveText(dateHeading(date));
			await expect(page.getByRole('alert')).toHaveCount(0);

			// Goes through after a swipe, and shows once the person swipes back to its date.
			await finishesOn(page, change, next, async () => {
				await closeSheet(page);
				await swipeFromTop(page, -200);
			});
			expect(stored()).not.toEqual(before);
			await swipeFromTop(page, 200);
			await expect(heading(page)).toHaveText(dateHeading(date));
			await change.shows(page, date);
			expect(errors).toEqual([]);
		});

		test(`shows no error page on the date Forward opens or on the week when ${change.name}, still on its way, gets an error or no answer (MEA-323)`, async ({
			page,
			db,
			person
		}) => {
			const date = addDays(today(), 1);
			const next = addDays(date, 1);
			const stored = change.seed(db, person, date);
			const before = stored();
			kidsAndAdults(db, person.householdId, next);
			page.on('dialog', (dialog) => void dialog.accept());
			const errors = thrown(page);
			await open(page, `/menu/${date}`);
			await swipeFromTop(page, -200);
			await expect(heading(page)).toHaveText(dateHeading(next));
			await page.goBack();
			await expect(heading(page)).toHaveText(dateHeading(date));

			// An error from Meals after Forward.
			await finishesOn(page, change, next, () => page.goForward(), brokeOn(date));
			await page.goBack();
			await expect(heading(page)).toHaveText(dateHeading(date));

			// No answer after leaving for the week, where focus stays on the day the person picked.
			const held = await changeThenLeave(
				page,
				change.action,
				() => change.make(page),
				async () => {
					await closeSheet(page);
					await page.getByRole('link', { name: weekOf(date) }).click();
					await day(page, date).focus();
				},
				dropped
			);
			await held.response();
			await page.waitForTimeout(500);
			await expect(page).toHaveURL(new RegExp(`/menu\\?week=${sundayOf(date)}$`));
			await expect(day(page, date)).toBeFocused();
			await expect(
				page.getByRole('heading', { name: 'Something went wrong. Please try again.' })
			).toHaveCount(0);
			expect(stored()).toEqual(before);
			expect(errors).toEqual([]);
		});
	}

	test('keeps the date two swipes on as the person has it when Add a dinner, still on its way, goes through, and shows it back on its date (MEA-323)', async ({
		page,
		db,
		person
	}) => {
		const addingDinner = lateChanges.find((change) => change.action === 'addDinner')!;
		const date = addDays(today(), 1);
		const [next, after] = [addDays(date, 1), addDays(date, 2)];
		addingDinner.seed(db, person, date);
		addDinner(db, person.householdId, next, { type: 'leftovers', note: 'Soup' });
		kidsAndAdults(db, person.householdId, after);
		page.on('dialog', (dialog) => void dialog.accept());
		const errors = thrown(page);
		await open(page, `/menu/${date}`);

		// Focus stays in the Kids note, not on the last dinner of the date it's on.
		await finishesOn(page, addingDinner, after, async () => {
			await closeSheet(page);
			await swipeFromTop(page, -200);
			await showsDate(page, next, 'Soup');
			await swipeFromTop(page, -200);
		});
		expect(dinnerRows(db, person.householdId, date).map((dinner) => dinner.label)).toEqual([
			'Early',
			'Late'
		]);

		// The date between, and then the first date, which shows the new dinner.
		await page.goBack();
		await showsDate(page, next, 'Soup');
		await expect(page.getByRole('alert')).toHaveCount(0);
		await page.goBack();
		await expect(heading(page)).toHaveText(dateHeading(date));
		await addingDinner.shows(page, date);
		expect(errors).toEqual([]);
	});

	test.describe('with reduced motion', () => {
		test.use({ reducedMotion: 'reduce' });

		test('puts the page straight into place, or the date beside in its place, when the finger lifts', async ({
			page,
			person: _
		}) => {
			const date = addDays(today(), 1);
			const next = addDays(date, 1);
			await open(page, `/menu/${date}`);
			const start = await left(heading(page));

			// Back from a swipe too short to change the date, still following the finger.
			let finger = await press(types(page));
			await finger.move(-50);
			expect(await offset(heading(page), start)).toBe(-50);
			let lefts = await noteLefts(heading(page));
			await finger.lift();
			await expect.poll(() => offset(heading(page), start)).toBe(0);
			expectJump(await lefts(), start - 50, start);

			// On to the date a swipe opens.
			const release = await holdDate(page, next);
			finger = await press(types(page));
			await finger.move(-100);
			const incoming = besideHeading(page, 'next');
			const from = await left(incoming);
			lefts = await noteLefts(incoming);
			await finger.lift();
			await expect.poll(() => offset(incoming, start)).toBe(0);
			expectJump(await lefts(), from, start);
			release();
			await showsDate(page, next);
		});
	});
});
