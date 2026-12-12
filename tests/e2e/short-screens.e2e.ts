import type { Locator, Page } from '@playwright/test';
import type Database from 'better-sqlite3';
import { expect, open, test } from './fixtures.ts';

// On a short screen, such as a phone held sideways or a computer zoomed to 400%, the header
// scrolls away with the page, so the page gets most of the screen, while the tab bar and the
// feedback button above it stay (design 7; MEA-220).

const header = (page: Page) => page.getByRole('banner');
const more = (page: Page) => header(page).getByText('More', { exact: true });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const feedback = (page: Page) => page.getByRole('button', { name: 'Send feedback' });

/** Puts 30 lines to order on the Grocery list straight into the database, a few screens' worth. */
function addLines(db: Database.Database, householdId: number) {
	const addItem = db.prepare('insert into items (household_id, name, created_at) values (?, ?, 0)');
	const addLine = db.prepare(
		"insert into grocery_needs (household_id, item_id, quantity, status, created_at) values (?, ?, 1, 'to_order', 0)"
	);
	for (let number = 10; number < 40; number += 1) {
		addLine.run(householdId, addItem.run(householdId, `Item ${number}`).lastInsertRowid);
	}
}

/** Where the element's top and bottom edges are on the screen. */
function edges(locator: Locator) {
	return locator.evaluate((element) => {
		const { top, bottom } = element.getBoundingClientRect();
		return { top, bottom };
	});
}

/** Whether nothing covers the middle of the element, so a tap or a click there reaches it. */
function uncovered(locator: Locator) {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return top !== null && element.contains(top);
	});
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

// A phone held sideways, and a computer's 1280 by 1024 window zoomed to 400%, which shows a
// quarter as many pixels each way, at four times the size.
const screens = [
	{ name: 'a phone held sideways', use: { viewport: { width: 863, height: 360 } } },
	{
		name: 'a computer zoomed to 400%',
		use: {
			viewport: { width: 320, height: 256 },
			deviceScaleFactor: 4,
			isMobile: false,
			hasTouch: false
		}
	}
];

for (const screen of screens) {
	test.describe(`on ${screen.name}`, () => {
		test.use(screen.use);

		test('the header scrolls away with the page, and the tab bar and the feedback button stay', async ({
			page,
			db,
			person
		}) => {
			addLines(db, person.householdId);
			await open(page, '/groceries');
			const tabsAt = await edges(tabs(page));
			const feedbackAt = await edges(feedback(page));
			await page.evaluate(() => window.scrollBy(0, 300));
			expect((await edges(header(page))).bottom).toBeLessThan(0);
			expect(await edges(tabs(page))).toEqual(tabsAt);
			expect(await edges(feedback(page))).toEqual(feedbackAt);
		});

		// What's focused stops clear of the tab bar and the feedback button, as on a taller screen,
		// but at the top only clear of the screen's edge, where the header no longer is (design 8;
		// MEA-168).
		test('keeps each control tabbed to clear of the top of the screen and the feedback button', async ({
			page,
			db,
			person
		}) => {
			addLines(db, person.householdId);
			await open(page, '/groceries');
			const first = page.getByRole('button', { name: 'Mark received: Item 10' });
			const last = page.getByRole('button', { name: 'Mark received: Item 39' });
			const focused = (control: Locator) =>
				control.evaluate((element) => element === document.activeElement);
			const headerBottom = (await edges(header(page))).bottom;
			const feedbackTop = (await edges(feedback(page))).top;
			// The focus ring's 3 px outline and the 2 px gap inside it (app.css).
			const ring = 5;

			// Down to the last line with Tab, then back up to the first with Shift+Tab, the page
			// scrolling along the way. Going up, each control stops near the top of the screen, in
			// the room the header had.
			let highest = Infinity;
			await first.focus();
			for (const [key, end] of [
				['Tab', last],
				['Shift+Tab', first]
			] as const) {
				for (let presses = 0; presses < 100 && !(await focused(end)); presses += 1) {
					await page.keyboard.press(key);
					const control = (await page.locator(':focus').boundingBox())!;
					expect(control.y - ring).toBeGreaterThanOrEqual(0);
					expect(control.y + control.height + ring).toBeLessThanOrEqual(feedbackTop);
					highest = Math.min(highest, control.y);
				}
				await expect(end).toBeFocused();
			}
			expect(highest).toBeLessThan(headerBottom);

			// With the header partly scrolled away, Shift+Tab from the page's first link up to More
			// takes the page back to its top, so More shows whole, with its focus ring.
			await page.evaluate(() => window.scrollTo(0, 20));
			await page
				.getByRole('main')
				.getByRole('link', { name: 'Items' })
				.evaluate((element: HTMLElement) => element.focus({ preventScroll: true }));
			await page.keyboard.press('Shift+Tab');
			await expect(more(page)).toBeFocused();
			expect(await scrollY(page)).toBe(0);
		});

		// Its links take a tap or a click rather than what's under them, such as the Item field.
		test('opens the More menu over the page', async ({ page, person: _ }) => {
			await open(page, '/groceries');
			await more(page).click();
			const menu = page.getByRole('navigation', { name: 'More' });
			for (const name of ['Items', 'Grocery History', 'Reports']) {
				expect(await uncovered(menu.getByRole('link', { name }))).toBe(true);
			}
			await menu.getByRole('link', { name: 'Reports' }).click();
			await expect(page).toHaveURL(/\/reports$/);
		});
	});
}

test('on a taller screen, such as a phone held upright, the header stays at the top', async ({
	page,
	db,
	person
}) => {
	addLines(db, person.householdId);
	await open(page, '/groceries');
	await page.evaluate(() => window.scrollBy(0, 300));
	expect(await scrollY(page)).toBe(300);
	expect((await edges(header(page))).top).toBe(0);
});
