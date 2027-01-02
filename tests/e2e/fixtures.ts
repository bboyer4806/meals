import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import type { Place } from '../../src/lib/places.ts';
import { standardPlace } from '../../src/lib/server/standard-items.ts';

export { expect };

type Person = { userId: number; householdId: number; email: string };

type Fixtures = {
	/** Writes rows straight into the test server's database. */
	db: Database.Database;
	/** A household with one signed-in member, unique to the test. */
	person: Person;
	/**
	 * Whether `person` has already finished the first-time tour, so it doesn't cover the Grocery
	 * list. `test.use({ tourSeen: false })` gives a person who hasn't.
	 */
	tourSeen: boolean;
};

let counter = 0;

export const test = base.extend<Fixtures>({
	tourSeen: [true, { option: true }],

	db: async ({}, use) => {
		const db = new Database('.e2e-data/meals.db');
		db.pragma('busy_timeout = 5000');
		db.pragma('foreign_keys = ON');
		await use(db);
		db.close();
	},

	person: async ({ db, context, baseURL, tourSeen }, use) => {
		const person = addPerson(db, { tourSeen });
		await signInAs(db, context, baseURL, person.userId);
		await use(person);
	}
});

/**
 * Opens a page and waits for its script to start, so what the test does next gets the page's
 * answers (asking before leaving, suggestions) rather than the server's page alone.
 */
export async function open(page: Page, path: string) {
	await page.goto(path);
	await expect(page.locator('html[data-started]')).toBeAttached();
}

/**
 * A dinner's More actions on its date's page, whose dropdown has Add to party list, on a dinner
 * with dishes, then Clear (design 7, Dinner; MEA-303).
 */
export function moreActions(scope: Page | Locator): Locator {
	return scope.locator('summary', { hasText: 'More actions' });
}

/** The dropdown More actions opens, while it's open. */
export function actionsMenu(scope: Page | Locator): Locator {
	return scope.getByRole('group', { name: 'More actions' });
}

/** Opens a dinner's More actions and picks one of its actions, which opens its sheet. */
export async function pickAction(scope: Page | Locator, name: 'Add to party list' | 'Clear') {
	await moreActions(scope).click();
	await actionsMenu(scope).getByRole('button', { name, exact: true }).click();
}

/**
 * Collects what a status says each time a screen reader would announce it: when its words change,
 * and when they're put in again as new text. Returns a function that reads them so far.
 */
export async function announcements(status: Locator): Promise<() => Promise<string[]>> {
	const said = await status.evaluateHandle((element) => {
		const texts: string[] = [];
		new MutationObserver(() => texts.push(element.textContent ?? '')).observe(element, {
			childList: true,
			characterData: true,
			subtree: true
		});
		return texts;
	});
	return () => said.jsonValue();
}

/**
 * The paragraph a page shows with the text, rather than a status that says the same words to
 * screen readers, such as a search box's (MEA-171).
 */
export function paragraph(scope: Page | Locator, text: string): Locator {
	return scope.getByRole('paragraph').filter({ hasText: text });
}

/** What Recipes says an import did, apart from what its search box says (MEA-171). */
export function importSummary(page: Page): Locator {
	return page.getByRole('status').and(page.locator('.imported'));
}

/** How many lines a heading's text is on. */
export function lineCount(heading: Locator) {
	return heading.evaluate((element) => {
		const text = document.createRange();
		text.selectNodeContents(element);
		return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
	});
}

/**
 * Answers the form action `action` of the page at `path` as SvelteKit does when it gives `data`,
 * without the server, such as Import from a link for a page these tests can't reach. SvelteKit
 * sends an action's data as devalue writes it: a list of every value, where objects and lists
 * hold the places of what's in them. A later answer for the same action takes the place of this
 * one.
 */
export async function answerAction(page: Page, path: string, action: string, data: object) {
	const flat: unknown[] = [];
	const place = (value: unknown): number => {
		const index = flat.push(null) - 1;
		flat[index] = Array.isArray(value)
			? value.map(place)
			: typeof value === 'object' && value !== null
				? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, place(inner)]))
				: value;
		return index;
	};
	place(data);
	await page.route(
		(url) => url.pathname === path && url.search === `?/${action}`,
		(route) =>
			route.fulfill({ json: { type: 'success', status: 200, data: JSON.stringify(flat) } })
	);
}

/** What a page says by a form whose action got no answer from Meals (design 6.11, MEA-111). */
export const UNREACHABLE = "Couldn't reach Meals. Check your connection and try again.";

/**
 * Makes the page's form actions fail on the way, as with one bar of signal, until the function it
 * returns is called.
 */
export async function dropActions(page: Page): Promise<() => Promise<void>> {
	const actions = (url: URL) => url.search.startsWith('?/');
	await page.route(actions, (route) => route.abort('internetdisconnected'));
	return () => page.unroute(actions);
}

/**
 * Opens a phone's keyboard `height` pixels tall, or closes it with 0, as Chrome on Android does:
 * it covers the bottom of the screen, shortening the visual viewport, the part of the page on
 * screen, and leaves the page and its tab bar where they were, under it (MEA-265).
 */
export async function keyboard(page: Page, height: number) {
	await page.evaluate((height) => {
		const viewport = window.visualViewport!;
		Reflect.deleteProperty(viewport, 'height');
		const shortened = viewport.height - height;
		if (height > 0) {
			Object.defineProperty(viewport, 'height', { configurable: true, value: shortened });
		}
		viewport.dispatchEvent(new Event('resize'));
	}, height);
}

/**
 * Moves the visual viewport `down` pixels down the window, or back to its top with 0, as a phone's
 * browser can while the keyboard is open, to show a focused field it would cover (MEA-277).
 */
export async function pan(page: Page, down: number) {
	await page.evaluate((down) => {
		const viewport = window.visualViewport!;
		Reflect.deleteProperty(viewport, 'offsetTop');
		if (down > 0) {
			Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: down });
		}
		viewport.dispatchEvent(new Event('scroll'));
	}, down);
}

/**
 * A household with one member, not signed in. Usual servings 4. The member has finished the
 * first-time tour unless `tourSeen` is false.
 */
export function addPerson(db: Database.Database, { tourSeen = true } = {}): Person {
	counter += 1;
	const tag = `${test.info().workerIndex}-${counter}-${Date.now()}`;
	const now = Date.now();
	const householdId = Number(
		db
			.prepare(
				'insert into households (name, default_servings, time_zone, created_at) values (?, 4, ?, ?)'
			)
			.run(`Household ${tag}`, 'America/Chicago', now).lastInsertRowid
	);
	const email = `person-${tag}@example.com`;
	const userId = Number(
		db
			.prepare(
				'insert into users (household_id, google_sub, email, name, created_at, tour_seen) values (?, ?, ?, ?, ?, ?)'
			)
			.run(householdId, `sub-${tag}`, email, `Person ${counter}`, now, tourSeen ? now : null)
			.lastInsertRowid
	);
	return { userId, householdId, email };
}

/**
 * Someone who signed in but hasn't joined or set up a household, named Robin, not signed in here.
 * Setup lets them set one up only with an invite to start one, which `startInvite` gives them
 * (design 6.1).
 */
export function addNewcomer(
	db: Database.Database,
	{ startInvite }: { startInvite: boolean }
): { userId: number; email: string } {
	counter += 1;
	const tag = `${test.info().workerIndex}-${counter}-${Date.now()}`;
	const email = `newcomer-${tag}@example.com`;
	if (startInvite) db.prepare('insert into invites (email, created_at) values (?, 0)').run(email);
	const userId = Number(
		db
			.prepare("insert into users (google_sub, email, name, created_at) values (?, ?, 'Robin', 0)")
			.run(`sub-${tag}`, email).lastInsertRowid
	);
	return { userId, email };
}

/**
 * The ADMIN_EMAIL account, made by whichever test needs it first, in a household of its own.
 * It has finished the first-time tour.
 */
export function adminId(db: Database.Database): number {
	const find = db.prepare("select id from users where email = 'admin@example.com'");
	db.transaction(() => {
		if (find.get()) return;
		const householdId = db
			.prepare(
				"insert into households (name, default_servings, time_zone, created_at) values ('Admin home', 2, 'UTC', 0)"
			)
			.run().lastInsertRowid;
		db.prepare(
			"insert into users (household_id, google_sub, email, name, created_at, tour_seen) values (?, 'admin-sub', 'admin@example.com', 'Admin', 0, 0)"
		).run(householdId);
	}).immediate();
	return (find.get() as { id: number }).id;
}

/** Creates a session the same way the app does and puts its cookie in the browser. */
export async function signInAs(
	db: Database.Database,
	context: import('@playwright/test').BrowserContext,
	baseURL: string | undefined,
	userId: number
) {
	const token = randomBytes(20).toString('base64url');
	const id = createHash('sha256').update(token).digest('hex');
	db.prepare('insert into sessions (id, user_id, expires_at) values (?, ?, ?)').run(
		id,
		userId,
		Date.now() + 24 * 60 * 60 * 1000
	);
	await context.addCookies([{ name: 'session', value: token, url: baseURL }]);
}

export function addStore(db: Database.Database, householdId: number, name: string): number {
	return Number(
		db.prepare('insert into stores (household_id, name) values (?, ?)').run(householdId, name)
			.lastInsertRowid
	);
}

/** An invite from the household, or for null the admin's to start one, as Invite saves it. */
export function addInvite(db: Database.Database, email: string, householdId: number | null): void {
	db.prepare('insert into invites (email, household_id, created_at) values (?, ?, 0)').run(
		email,
		householdId
	);
}

/**
 * The household's item with this name (ignoring case), added if it's new. A new one has been
 * checked for a standard image and has none (design 6.14), so a save that checks the household's
 * items leaves it as it is.
 */
export function addItem(
	db: Database.Database,
	householdId: number,
	name: string,
	fields: {
		place?: Place;
		defaultStoreId?: number | null;
		alwaysHave?: boolean;
		stock?: { quantity: number; unit: string | null };
		minimum?: { quantity: number; unit: string | null };
	} = {}
): number {
	const existing = db
		.prepare('select id from items where household_id = ? and lower(name) = lower(?)')
		.pluck()
		.get(householdId, name) as number | undefined;
	if (existing !== undefined) return existing;
	const now = Date.now();
	return Number(
		db
			.prepare(
				'insert into items (household_id, name, place, default_store_id, always_have, stock_quantity, stock_unit, minimum_quantity, minimum_unit, created_at, standard_image_checked_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
			)
			.run(
				householdId,
				name,
				fields.place ?? null,
				fields.defaultStoreId ?? null,
				fields.alwaysHave ? 1 : 0,
				fields.stock?.quantity ?? null,
				fields.stock?.unit ?? null,
				fields.minimum?.quantity ?? null,
				fields.minimum?.unit ?? null,
				now,
				now
			)
			.lastInsertRowid
	);
}

/**
 * Gives the household these standard items, which it doesn't have yet, as the app gives a
 * household them (design 6.13): with nothing filled in but where they're kept (6.21), made when it
 * got them, and not yet checked for their standard images (6.14), so its next save that checks its
 * items gives them their photos. They came a minute ago, so items a test adds later are the
 * household's own.
 */
export function addStandardItems(
	db: Database.Database,
	householdId: number,
	names: string[]
): void {
	const at = Date.now() - 60_000;
	db.transaction(() => {
		db.prepare('update households set standard_items_added_at = ? where id = ?').run(
			at,
			householdId
		);
		const add = db.prepare(
			'insert into items (household_id, name, place, created_at) values (?, ?, ?, ?)'
		);
		for (const name of names) add.run(householdId, name, standardPlace(name), at);
	})();
}

/**
 * Writes a party list straight into the database, adding its items, and returns its id. Nothing
 * on it is on the grocery list or bought yet.
 */
export function addPartyList(
	db: Database.Database,
	householdId: number,
	name: string,
	things: { item: string; quantity: number; unit?: string | null }[] = []
): number {
	const now = Date.now();
	const listId = Number(
		db
			.prepare('insert into party_lists (household_id, name, created_at) values (?, ?, ?)')
			.run(householdId, name, now).lastInsertRowid
	);
	const addThing = db.prepare(
		'insert into party_items (household_id, party_list_id, item_id, quantity, unit, created_at) values (?, ?, ?, ?, ?, ?)'
	);
	for (const thing of things) {
		const itemId = addItem(db, householdId, thing.item);
		addThing.run(householdId, listId, itemId, thing.quantity, thing.unit ?? null, now);
	}
	return listId;
}

export type RecipeSeed = {
	name: string;
	servings?: number;
	prepMinutes?: number | null;
	cookMinutes?: number | null;
	steps?: string | null;
	notes?: string | null;
	source?: string | null;
	tags?: string[];
	ingredients?: {
		item: string;
		amount?: number | null;
		unit?: string | null;
		prepNote?: string | null;
		section?: string | null;
	}[];
	photoKey?: string | null;
	archived?: boolean;
};

/** Writes a recipe straight into the database, adding its items, and returns its id. */
export function addRecipe(db: Database.Database, householdId: number, recipe: RecipeSeed): number {
	const now = Date.now();
	const dishId = Number(
		db
			.prepare(
				`insert into dishes (household_id, name, servings, prep_minutes, cook_minutes, steps, notes,
					source, photo_key, archived_at, created_at, updated_at)
				values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				householdId,
				recipe.name,
				recipe.servings ?? 4,
				recipe.prepMinutes ?? null,
				recipe.cookMinutes ?? null,
				recipe.steps ?? null,
				recipe.notes ?? null,
				recipe.source ?? null,
				recipe.photoKey ?? null,
				recipe.archived ? now : null,
				now,
				now
			).lastInsertRowid
	);
	for (const tag of recipe.tags ?? []) {
		db.prepare('insert into dish_tags (household_id, dish_id, tag) values (?, ?, ?)').run(
			householdId,
			dishId,
			tag
		);
	}
	const addIngredient = db.prepare(
		`insert into dish_ingredients (household_id, dish_id, position, section, amount, unit, item_id, prep_note)
		values (?, ?, ?, ?, ?, ?, ?, ?)`
	);
	(recipe.ingredients ?? []).forEach((row, position) => {
		addIngredient.run(
			householdId,
			dishId,
			position,
			row.section ?? null,
			row.amount ?? null,
			row.unit ?? null,
			addItem(db, householdId, row.item),
			row.prepNote ?? null
		);
	});
	return dishId;
}

// The menu's dates. Test households are in Chicago (addPerson), so "today" is the date there.
// Worked out here rather than with the app's own date code, so the tests check it.

/** Today's date in the test households' time zone, or in `timeZone`, as YYYY-MM-DD. */
export function today(timeZone = 'America/Chicago'): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone }).format(Date.now());
}

/** The date some days later, or earlier for a negative number. */
export function addDays(date: string, days: number): string {
	const day = new Date(`${date}T00:00:00Z`);
	day.setUTCDate(day.getUTCDate() + days);
	return day.toISOString().slice(0, 10);
}

/** The Sunday that starts the date's week. */
export function sundayOf(date: string): string {
	return addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
}

function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
	return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(
		new Date(`${date}T00:00:00Z`)
	);
}

/** "Tue, Oct 7", as the menu shows a date. */
export function dayLabel(date: string): string {
	return formatDate(date, { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Tue". */
export function weekday(date: string): string {
	return formatDate(date, { weekday: 'short' });
}

/** "Oct 7". */
export function monthDay(date: string): string {
	return formatDate(date, { month: 'short', day: 'numeric' });
}

export type DinnerSeed = {
	type?: 'cook' | 'eat_out' | 'going' | 'leftovers';
	/** Only on an Eating out dinner. */
	restaurantName?: string | null;
	note?: string | null;
	servings?: number;
	/** In the order they were added. */
	dishes?: [dishId: number, role: 'main' | 'side' | 'dessert' | 'other'][];
};

/** Writes a dinner straight into the database, and returns its id. */
export function addDinner(
	db: Database.Database,
	householdId: number,
	date: string,
	dinner: DinnerSeed = {}
): number {
	const now = Date.now();
	const dinnerId = Number(
		db
			.prepare(
				'insert into dinners (household_id, date, type, restaurant_name, note, servings, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)'
			)
			.run(
				householdId,
				date,
				dinner.type ?? 'cook',
				dinner.restaurantName ?? null,
				dinner.note ?? null,
				dinner.servings ?? 4,
				now,
				now
			).lastInsertRowid
	);
	const addDish = db.prepare(
		'insert into dinner_dishes (household_id, dinner_id, dish_id, role) values (?, ?, ?, ?)'
	);
	for (const [dishId, role] of dinner.dishes ?? [])
		addDish.run(householdId, dinnerId, dishId, role);
	return dinnerId;
}

/**
 * A real JPEG, drawn on a canvas in the browser: a warm background with a plate on it. Works on
 * any page, including about:blank.
 */
export function makeJpeg(
	page: Page,
	size: { width: number; height: number; hue?: number }
): Promise<Buffer> {
	return makeImage(page, size, 'image/jpeg');
}

/** The same picture as a real PNG, such as a screenshot a phone takes. */
export function makePng(
	page: Page,
	size: { width: number; height: number; hue?: number }
): Promise<Buffer> {
	return makeImage(page, size, 'image/png');
}

async function makeImage(
	page: Page,
	size: { width: number; height: number; hue?: number },
	type: 'image/jpeg' | 'image/png'
): Promise<Buffer> {
	const base64 = await page.evaluate(({ width, height, hue, type }) => {
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('No canvas');
		const background = context.createLinearGradient(0, 0, width, height);
		background.addColorStop(0, `hsl(${hue} 70% 62%)`);
		background.addColorStop(1, `hsl(${hue + 25} 55% 32%)`);
		context.fillStyle = background;
		context.fillRect(0, 0, width, height);
		const radius = Math.min(width, height) * 0.36;
		context.fillStyle = '#fbf3e4';
		context.beginPath();
		context.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
		context.fill();
		context.fillStyle = `hsl(${hue + 10} 65% 45%)`;
		context.beginPath();
		context.arc(width / 2, height / 2, radius * 0.6, 0, Math.PI * 2);
		context.fill();
		return canvas.toDataURL(type, 0.9).split(',')[1] ?? '';
	}, { hue: 20, ...size, type });
	const bytes = Buffer.from(base64, 'base64');
	// Every JPEG starts with the first bytes, and every PNG with the second.
	const start = type === 'image/jpeg' ? [0xff, 0xd8, 0xff] : [0x89, 0x50, 0x4e, 0x47];
	if (!start.every((byte, i) => bytes[i] === byte)) throw new Error(`Not a ${type}`);
	return bytes;
}

/** Stores a photo and its thumbnail where the server keeps them, and returns the new key. */
export function addPhotoFiles(photo: Buffer, thumb: Buffer): string {
	const key = randomBytes(16).toString('hex');
	mkdirSync('.e2e-data/photos', { recursive: true });
	writeFileSync(photoFile(key, 'full'), photo);
	writeFileSync(photoFile(key, 'thumb'), thumb);
	return key;
}

export function photoFile(key: string, size: 'full' | 'thumb'): string {
	return `.e2e-data/photos/${key}${size === 'thumb' ? '-thumb' : ''}.jpg`;
}

// The stand-in Jira that feedback goes to (tests/e2e/jira-stub.ts), on the port
// playwright.config.ts gives it.
const JIRA_STUB = 'http://localhost:4174';

export type JiraTicket = {
	key: string;
	authorization: string | undefined;
	fields: {
		project: { key: string };
		issuetype: { name: string };
		labels: string[];
		summary: string;
		description: unknown;
	};
	attachments: {
		authorization: string | undefined;
		atlassianToken: string | undefined;
		name: string;
		type: string;
		size: number;
		/** The SHA-256 of the file's bytes, in hex. */
		sha256: string;
	}[];
};

/** The tickets the stand-in Jira received whose request contains the text. */
export async function jiraTickets(containing: string): Promise<JiraTicket[]> {
	const response = await fetch(`${JIRA_STUB}/tickets`);
	const tickets = (await response.json()) as JiraTicket[];
	return tickets.filter((ticket) => JSON.stringify(ticket).includes(containing));
}

/** Makes the stand-in Jira fail the next ticket whose request contains the text. */
export async function failNextJiraTicket(containing: string): Promise<void> {
	await fetch(`${JIRA_STUB}/fail?match=${encodeURIComponent(containing)}`, { method: 'POST' });
}

/** Makes the stand-in Jira fail the next file attached to a ticket whose request has the text. */
export async function failNextJiraAttachment(containing: string): Promise<void> {
	const match = encodeURIComponent(containing);
	await fetch(`${JIRA_STUB}/fail-attachment?match=${match}`, { method: 'POST' });
}
