import { shoot, settle, done } from '../harness.mjs';

// Run with TZ=America/Chicago, so the harness's browser is in the household's time zone and the
// setup form preselects it, as it would for a person there: TimeZoneSelect shows the browser's
// zone until one is picked.
if (process.env.TZ !== 'America/Chicago') throw new Error('Run with TZ=America/Chicago');

const ROWS = 14;

// A native select's open list can't be screenshotted, so these frames show its options by
// making the select a listbox (the size attribute) with the chosen zone a few rows down. Without
// its vertical padding it shows whole rows only.
async function asListbox(page) {
	await page.locator('#timeZone').evaluate((select, rows) => {
		select.style.paddingBlock = '0';
		select.setAttribute('size', String(rows));
		const row = select.options[1].getBoundingClientRect().top - select.options[0].getBoundingClientRect().top;
		select.scrollTop = (select.selectedIndex - 3) * row;
	}, ROWS);
	await settle(page);
}

// MEA-308: usual servings starts at 4, and each zone reads as its city and zone name, made with
// Intl in the browser: the IANA name's last part, then Intl's long generic name. Only the labels
// change: the options keep the server's order and their IANA values.
async function proposed(page) {
	await page.locator('#defaultServings').evaluate((input) => {
		input.value = '4';
	});
	await page.locator('#timeZone').evaluate((select) => {
		const label = (timeZone) => {
			const city = timeZone.split('/').pop().replaceAll('_', ' ');
			const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' })
				.formatToParts()
				.find((part) => part.type === 'timeZoneName').value;
			return `${city} (${name})`;
		};
		for (const option of select.options) option.textContent = label(option.value);
	});
	await settle(page);
}

await shoot({
	ticket: 'MEA-308',
	title: 'UI Review: Prefill servings and show readable time zones on setup',
	path: '/setup',
	user: 'robin',
	before: [
		{ caption: 'Servings starts empty; time zone shows America/Chicago' },
		{
			caption: 'The time zone list, opened as a listbox for the screenshot: raw IANA names',
			prepare: asListbox
		}
	],
	after: [
		{ caption: 'Servings starts at 4; time zone reads Chicago (Central Time)', prepare: proposed },
		{
			caption: 'The list as a listbox for the screenshot: city and zone name, from Intl',
			prepare: async (page) => {
				await proposed(page);
				await asListbox(page);
			}
		}
	]
});
await done();
