import type { Locator, Page } from '@playwright/test';
import { expect, open, test } from './fixtures.ts';

// Skip to tabs (design 7; MEA-219): the tab bar comes last in the page, so a keyboard's first Tab
// reaches a link to it, shown only while it has focus.

const skip = (page: Page) => page.getByRole('link', { name: 'Skip to tabs' });
const tab = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });

/** Whether the link shows on the screen, over what's there, rather than only to screen readers. */
function shown(link: Locator): Promise<boolean> {
	return link.evaluate((element) => {
		const box = element.getBoundingClientRect();
		const middle = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return box.width > 1 && box.height > 1 && middle === element;
	});
}

test('the first Tab reaches it, and Enter on it goes to Groceries', async ({ page, person: _ }) => {
	await open(page, '/recipes');
	expect(await shown(skip(page))).toBe(false);

	await page.keyboard.press('Tab');
	await expect(skip(page)).toBeFocused();
	expect(await shown(skip(page))).toBe(true);

	// The rest of the page's order is as it was, starting with the header.
	await page.keyboard.press('Tab');
	await expect(page.getByRole('banner').getByRole('link', { name: 'Meals' })).toBeFocused();
	expect(await shown(skip(page))).toBe(false);

	await page.keyboard.press('Shift+Tab');
	await expect(skip(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(tab(page, 'Groceries')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(tab(page, 'Menu')).toBeFocused();

	// A page a tab opens starts the order again.
	await page.keyboard.press('Enter');
	await expect(tab(page, 'Menu')).toHaveAttribute('aria-current', 'page');
	await page.keyboard.press('Tab');
	await expect(skip(page)).toBeFocused();
});

test("doesn't print", async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await page.keyboard.press('Tab');
	await expect(skip(page)).toBeFocused();
	await page.emulateMedia({ media: 'print' });
	await expect(skip(page)).toBeHidden();
});
