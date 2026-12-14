// Renders the boards in mockups.html to PNGs beside it. Served over local HTTP, since Chromium
// won't load fonts into a file:// page.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const TYPES = {
	'.html': 'text/html',
	'.css': 'text/css',
	'.woff2': 'font/woff2',
	'.jpg': 'image/jpeg',
	'.png': 'image/png'
};

const server = http.createServer((request, response) => {
	const file = path.join(ROOT, decodeURIComponent(new URL(request.url, 'http://x').pathname));
	if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
		response.writeHead(404).end();
		return;
	}
	response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
	fs.createReadStream(file).pipe(response);
});

server.listen(0, '127.0.0.1', async () => {
	const { port } = server.address();
	const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
	const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
	await page.goto(`http://127.0.0.1:${port}/.superpowers/recipe-page/mockups.html`);
	await page.waitForLoadState('networkidle');
	// Headless Chromium only fetches a font once it lays out text in it, so load them up front.
	await page.evaluate(() =>
		Promise.all([
			document.fonts.load('400 17px "Nunito Variable"', 'Beef'),
			document.fonts.load('600 20px "Fraunces Variable"', 'Beef')
		])
	);
	const fonts = await page.evaluate(() => ({
		heading: document.fonts.check('600 20px "Fraunces Variable"'),
		body: document.fonts.check('400 17px "Nunito Variable"')
	}));
	if (!fonts.heading || !fonts.body) throw new Error(`Fonts not loaded: ${JSON.stringify(fonts)}`);
	for (const id of process.argv.slice(2)) {
		await page.locator('#' + id).screenshot({ path: path.join(__dirname, `${id}.png`) });
	}
	await browser.close();
	server.close();
});
