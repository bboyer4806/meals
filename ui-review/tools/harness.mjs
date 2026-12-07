// Before/after screenshot harness for the UI Review tickets.
// Each frame loads its page fresh as a signed-in member on a Pixel 7 (412 x 915), with the clock
// at Fri 2026-12-11 5:30 PM Chicago, runs its `prepare` (interactions for "before", interactions
// plus DOM/CSS mockups for "after") and screenshots the viewport (or the full page with fullPage).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium, devices } from './pw.mjs';
import { open } from './db.mjs';

export const BASE = 'http://localhost:4173';
export const OUT = '/home/user/meals/ui-review';
export const NOW = new Date('2026-12-11T23:30:00Z');
const users = JSON.parse(readFileSync('/tmp/uitools/users.json', 'utf8'));

/** Read-only lookups, such as a dish's id by name. Never write with it. */
export const db = open();
export const dishId = (name) => db.prepare('select id from dishes where name = ?').pluck().get(name);
export const partyListId = () => db.prepare('select id from party_lists').pluck().get();

let browser;
async function newPage(user) {
	browser ??= await chromium.launch();
	const context = await browser.newContext({ ...devices['Pixel 7'] });
	await context.clock.setFixedTime(NOW);
	await context.addCookies([{ name: 'session', value: users[user].token, url: BASE }]);
	return { context, page: await context.newPage() };
}

/** Opens a path and waits for the page's script, its requests and its fonts. */
export async function go(page, path) {
	await page.goto(BASE + path);
	await page.locator('html[data-started]').waitFor({ state: 'attached' });
	await page.waitForLoadState('networkidle');
	await page.evaluate(() => document.fonts.ready);
}

/** Adds a style sheet to the page. */
export const css = (page, text) => page.addStyleTag({ content: text });

/** Waits two frames so DOM changes are painted. */
export const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function frame(ticket, name, f, defaults) {
	const user = f.user ?? defaults.user ?? 'jordan';
	const { context, page } = await newPage(user);
	try {
		const path = f.path ?? defaults.path;
		if (path) await go(page, path);
		if (f.prepare) await f.prepare(page);
		await settle(page);
		const file = `${OUT}/${ticket}/${name}.png`;
		await page.screenshot({ path: file, fullPage: !!f.fullPage, clip: f.clip, animations: 'disabled' });
		return { file, caption: f.caption };
	} finally {
		await context.close();
	}
}

/**
 * Shoots a ticket: { ticket, title, path?, user?, before: [frame], after: [frame] }, where a frame
 * is { caption, path?, user?, prepare?(page), fullPage?, clip? }. Writes ui-review/<ticket>/before-N.png,
 * after-N.png and the side-by-side ui-review/<ticket>.png.
 */
export async function shoot(spec) {
	const { ticket, title } = spec;
	mkdirSync(`${OUT}/${ticket}`, { recursive: true });
	const before = [];
	for (const [i, f] of spec.before.entries()) before.push(await frame(ticket, `before-${i + 1}`, f, spec));
	const after = [];
	for (const [i, f] of spec.after.entries()) after.push(await frame(ticket, `after-${i + 1}`, f, spec));
	await compose(ticket, title, before, after);
	writeFileSync(`${OUT}/${ticket}/frames.json`, JSON.stringify({ ticket, title, before, after }, null, 2));
	console.log(`${ticket}: ${before.length} before, ${after.length} after -> ${OUT}/${ticket}.png`);
}

export async function compose(ticket, title, before, after) {
	browser ??= await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 400, height: 400 }, deviceScaleFactor: 2 });
	const img = (f) => `data:image/png;base64,${readFileSync(f.file).toString('base64')}`;
	const cell = (f, kind) => `<figure class="${kind}"><figcaption><b>${kind === 'before' ? 'Before' : 'After (mockup)'}</b>${f.caption ? ` · ${f.caption}` : ''}</figcaption><img src="${img(f)}"></figure>`;
	await page.setContent(`<!doctype html><meta charset="utf-8"><style>
		body { margin: 0; padding: 24px; font: 15px/1.35 system-ui, sans-serif; background: #e9e5df; color: #222; width: max-content; }
		h1 { font-size: 20px; margin: 0 0 16px; } h1 span { color: #8a2c1c; }
		.row { display: flex; gap: 20px; align-items: flex-start; }
		.sep { width: 3px; align-self: stretch; background: #b9b2a8; border-radius: 2px; }
		.hsep { height: 3px; margin: 20px 0; background: #b9b2a8; border-radius: 2px; }
		figure { margin: 0; width: 412px; }
		figcaption { min-height: 40px; margin-bottom: 8px; font-size: 14px; }
		.before b { color: #555; } .after b { color: #1d6b38; }
		img { width: 412px; display: block; border-radius: 14px; box-shadow: 0 2px 10px rgb(0 0 0 / 0.25); }
		.after img { outline: 3px solid #2f8f4e; }
	</style><h1><span>${ticket}</span> ${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h1>
	${before.length + after.length > 4
		? // Five or more frames: the before frames in a row above the after frames, so it stays readable.
			`<div class="row">${before.map((f) => cell(f, 'before')).join('')}</div><div class="hsep"></div><div class="row">${after.map((f) => cell(f, 'after')).join('')}</div>`
		: `<div class="row">${before.map((f) => cell(f, 'before')).join('')}<div class="sep"></div>${after.map((f) => cell(f, 'after')).join('')}</div>`}`);
	await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
	await page.locator('body').screenshot({ path: `${OUT}/${ticket}.png` });
	await page.close();
}

export async function done() {
	await browser?.close();
}
