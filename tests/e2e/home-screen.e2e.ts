import type { APIRequestContext } from '@playwright/test';
import sharp from 'sharp';
import { expect, open, test } from './fixtures.ts';

// Added to a phone's home screen, Meals has the tomato icon, and Android's Install app opens it as
// an app (design 8, MEA-223).

/** The format and size of the image at this address. */
async function image(request: APIRequestContext, url: string) {
	const response = await request.get(url);
	expect(response.status(), url).toBe(200);
	const { format, width, height, hasAlpha } = await sharp(await response.body()).metadata();
	return { format, width, height, hasAlpha };
}

test('links the touch icon and the manifest that Android installs from', async ({
	page,
	person: _
}) => {
	// A page below the top, since app.html's links are relative to the page.
	await open(page, '/groceries/items');

	// The manifest as Chrome reads it from the page.
	const cdp = await page.context().newCDPSession(page);
	const { url, errors, data } = await cdp.send('Page.getAppManifest');
	expect(url).toBe(new URL('/manifest.webmanifest', page.url()).href);
	expect(errors).toEqual([]);
	const themeColor = await page
		.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')
		.getAttribute('content');
	const manifest = JSON.parse(data ?? '');
	expect(manifest).toMatchObject({
		name: 'Meals',
		short_name: 'Meals',
		start_url: '/',
		display: 'standalone',
		theme_color: themeColor,
		background_color: themeColor
	});
	// The two sizes Chrome needs before it offers Install app.
	const icons: { src: string; sizes: string }[] = manifest.icons;
	expect(icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512']);
	for (const icon of icons) {
		const size = Number(icon.sizes.split('x')[0]);
		expect(await image(page.request, new URL(icon.src, url).href)).toMatchObject({
			format: 'png',
			width: size,
			height: size
		});
	}

	// iPhone's icon. iOS shows a touch icon's transparent pixels as black, so it has none.
	const touchIcon = await page
		.locator('link[rel="apple-touch-icon"]')
		.evaluate((link: HTMLLinkElement) => link.href);
	expect(await image(page.request, touchIcon)).toEqual({
		format: 'png',
		width: 180,
		height: 180,
		hasAlpha: false
	});
});
