import type { Locator, Page } from '@playwright/test';
import { expect, open, signInAs, test } from './fixtures.ts';

// What's new (design 7). 2.0 was released on 2026-12-29, eight days after 1.30.

function setCreatedAt(db: import('better-sqlite3').Database, userId: number, ms: number) {
	db.prepare('update users set created_at = ? where id = ?').run(ms, userId);
}

/** The version of the newest release the person has seen. */
function seen(db: import('better-sqlite3').Database, userId: number) {
	return db.prepare('select whats_new_seen from users where id = ?').pluck().get(userId);
}

const more = (page: Page) => page.getByRole('banner').locator('summary');
const link = (page: Page) =>
	page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: /^What's new/ });

/** Each release's card, newest first: the three newest in full, then each older one's fold. */
const releases = (page: Page) => page.locator('main > :is(section, details)');
/** The older releases' folds, and those of them that are open. */
const folds = (page: Page) => page.locator('main > details');
const openFolds = (page: Page) => page.locator('main > details[open]');
/** A release's card, by its version. */
const release = (page: Page, version: string) =>
	releases(page).filter({
		has: page.getByRole('heading', { name: version, exact: true, level: 2 })
	});

/** How far an older release's arrow is turned, in degrees, or null when it shows none. */
function arrowTurn(fold: Locator) {
	return fold.locator('summary').evaluate((summary) => {
		const arrow = getComputedStyle(summary, '::before');
		if (arrow.content === 'none') return null;
		const turn = new DOMMatrix(arrow.transform);
		return Math.round((Math.atan2(turn.b, turn.a) * 180) / Math.PI);
	});
}

/**
 * Checks that an older release is open or folded: its fold's open state, which browsers give
 * screen readers as its header's, its arrow, down or pointing at the version, and its notes.
 */
async function expectOpen(fold: Locator, open: boolean) {
	if (open) await expect(fold).toHaveAttribute('open');
	else await expect(fold).not.toHaveAttribute('open');
	await expect.poll(() => arrowTurn(fold)).toBe(open ? 90 : 0);
	await expect(fold.locator('li').first()).toBeVisible({ visible: open });
}

test('lists the releases from More, newest first', async ({ page, person: _ }) => {
	await open(page, '/groceries');
	await more(page).click();
	await expect(page.getByRole('navigation', { name: 'More' }).getByRole('link')).toHaveText([
		'Items',
		'Grocery History',
		'Reports',
		'Household',
		"What's new"
	]);
	await link(page).click();

	await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
	await expect(page.getByRole('heading', { level: 2 })).toHaveText(['2.0', '1.30', '1.29', '1.28', '1.27', '1.26', '1.25', '1.24', '1.23', '1.22', '1.21', '1.20', '1.19', '1.18', '1.17', '1.16', '1.15', '1.14', '1.13', '1.12', '1.11', '1.10', '1.9', '1.8', '1.7', '1.6', '1.5', '1.4', '1.3', '1.2', '1.1']);
	// Each release older than the three newest starts folded, so its notes show once it's opened
	// (MEA-304).
	await expect(folds(page)).toHaveCount(28);
	for (const fold of await folds(page).all()) await fold.locator('summary').click();
	const cards = releases(page);
	const [v20, v130, v129, v128, v127, v126, v125, v124, v123, v122, v121, v120, v119, v118, v117, v116, v115, v114, v113, v112, v111, v110, v19, v18, v17, v16, v15, v14, v13, v12, v11] = [
		cards.nth(0),
		cards.nth(1),
		cards.nth(2),
		cards.nth(3),
		cards.nth(4),
		cards.nth(5),
		cards.nth(6),
		cards.nth(7),
		cards.nth(8),
		cards.nth(9),
		cards.nth(10),
		cards.nth(11),
		cards.nth(12),
		cards.nth(13),
		cards.nth(14),
		cards.nth(15),
		cards.nth(16),
		cards.nth(17),
		cards.nth(18),
		cards.nth(19),
		cards.nth(20),
		cards.nth(21),
		cards.nth(22),
		cards.nth(23),
		cards.nth(24),
		cards.nth(25),
		cards.nth(26),
		cards.nth(27),
		cards.nth(28),
		cards.nth(29),
		cards.nth(30)
	];
	await expect(v20.getByText('Released December 29, 2026')).toBeVisible();
	await expect(v20.getByRole('listitem')).toHaveText([
		"Meals now keeps track of what you have on hand, so it can tell you what to buy. Items shows the amount beside each of your household's items, such as 1.5 gal on hand. Each starts as Not counted. Tap it to enter how much you have, or to check Always have for something you never want counted, such as salt.",
		"Groceries you check off as received are now added to what's on hand, so you don't have to count everything first. An item that's Not counted starts with what you got. What's for a party list isn't added, and undoing a check-off takes the amount back off.",
		"The day after a dinner, Meals now takes what its recipes use off what's on hand, at the dinner's servings. If you had something else, change or clear the dinner, and what's on hand changes to match.",
		"The grocery list now shows What you'll need, below your stores: what to buy for the next 7 days' dinners, beyond what's on hand and already on the list. Tap Add all to the list to put it there. Nothing goes on the list by itself. For an item that's Not counted, it asks how much is on hand: tap None or Always have, or enter the amount.",
		"On Items, you can now set a Minimum for an item, the least to keep on hand, such as 1 gal of milk or 1 bag of coffee. When there's less, What you'll need says how much to buy, even if no planned dinner uses it, so you don't run out.",
		"When Meals can't convert between the units you buy and use something in, such as pounds and cups of flour, it now asks how they convert, on Items or in What you'll need. Answer once, such as 1 cup = 4.25 oz, and it remembers. Until you do, the amount waits to be added or taken off.",
		"A connected AI assistant, ChatGPT or Claude, can now propose taking food used outside dinners, such as snacks, lunches and spills, off what's on hand, or setting an item to 0 when it's all gone. The admin sees what's on hand and what would come off before approving, and nothing changes unless they approve."
	]);
	await expect(v130.getByText('Released December 21, 2026')).toBeVisible();
	await expect(v130.getByRole('listitem')).toHaveText([
		'In the recipe editor, ingredients are now one box with a line for each, such as 1 1/2 cups flour, sifted, so you can type or paste a whole list at once. Start a line with # for a heading, such as # For the sauce. Put other units in brackets, such as 2 [bags] spinach, and an item in quotes to keep a comma in it, such as "Cheese, shredded".',
		'In the recipe editor, Save and Cancel now stay at the bottom of the screen, above the tabs, as you scroll, so you can save a long recipe without scrolling to its end.',
		"Items now lists the items your household has added, used or changed first. The common groceries you haven't used yet are folded under More items, at the end, and a search still finds them. Items no longer says No store yet.",
		"In Grocery History, Add again puts something you got before back on the grocery list, with the same amount and, unless it's archived, the same store. It then says Added, and you keep your place in the history.",
		'On Recipes, dishes with ingredients or steps now have a Recipe badge, instead of No recipe on the ones without.',
		"On Recipes, the tags are now behind a Tags button under the search box, so the list comes first on a phone. Tap it to show them. It says how many you've picked, such as Tags (2).",
		"In the recipe editor, the tags you could add now show only while you're in Tags, so the ingredients aren't a screen away on a phone.",
		"On a party list, Add to Groceries is now a short Add button at the end of each thing's row, so the list takes less room.",
		"When you change a recipe's servings, units such as clove, can and slice now match the amount, such as 2 cloves or 1 can instead of 2 clove or 1 cans, also in the cooking view and when you print it.",
		'In Import recipes, Replace all and Skip all, above the recipes already in Recipes, now set them all at once. You can still change any one, including to Rename, before you tap Import.',
		"On a day's page, if you swipe to another day or leave while a change is still on its way, such as Copy a dinner, a dish or a request, where you went now keeps the cursor and what you've typed, and shows no error page if the change fails. An Add a dinner that finishes after you've left no longer puts the cursor on that day's last dinner.",
		"With a Windows contrast theme on, the Recipes view and Reports period you picked now show as picked, and the dot for something new beside More and What's new shows too."
	]);
	await expect(v129.getByText('Released December 20, 2026')).toBeVisible();
	await expect(v129.getByRole('listitem')).toHaveText([
		"The header no longer shows your household's name, just Meals, Help and More. The name is still on Household.",
		"On a day's page, tap Move, beside the date at the top, to move the day's dinners to another date, instead of tapping the date. Under each dinner, Add to party list and Clear are now in More actions, beside Copy a dinner.",
		"What's new now shows the three newest releases in full and folds older ones, so the page is shorter. Tap an older release to see what it changed, and again to fold it.",
		'A recipe now says 1 Egg or 1/2 Lemon instead of 1 Eggs or 1/2 Lemons, also when you change its servings, in the cooking view and when you print it.',
		'On the Menu, a week that runs into the new year now has its year once, after the last date, such as Dec 27 to Jan 2, 2027, so its dates stay on one line, even on a small phone.',
		'Send feedback and Add a dinner now open with the cursor in their first field, and Copy a dinner puts it in its search once past dinners show. In + Request, picking Dish or Restaurant puts the cursor in that field.',
		"When you request a dish or restaurant on the Menu, Request now says Requesting… until Meals has it, and Restore it and request says Restoring…, so you can see it's on its way.",
		'In Copy a dinner, a past dinner that was Bringing a dish now says so, such as Bringing a dish · Made Fri, Oct 23, since copying it makes this dinner Bringing a dish too.',
		"On a day's page, if you swipe to another day, or go Back or Forward to one, while a change that plans the day you left is still on its way, such as picking its type, what you do on the new day now goes at once, instead of waiting for that change or being lost when Meals refuses it.",
		"In Import recipes, Replace now changes only what your file has columns for, so a file with just Recipe and Ingredients changes the ingredients and keeps the recipe's servings, times, tags, steps, notes, source and nutrition.",
		"Help on a day's page now explains Add a dinner, which plans another dinner for the day, such as Kids and Adults, and that Move takes all of the day's dinners. Help on Import recipes now says to save your file as CSV UTF-8.",
		'On Household, the time zone list now shows each zone by its city and name, such as New York (Eastern Time), from west to east, instead of names like America/New York.'
	]);
	await expect(v128.getByText('Released December 19, 2026')).toBeVisible();
	await expect(v128.getByRole('listitem')).toHaveText([
		'On a computer or other wide screen, the Menu now shows the days one under another, as on a phone, instead of today and the days after in two columns.',
		"On a day's page, swiping now slides the page with your finger, as on the Menu, with the next or previous day's date coming in beside it. If that day takes a moment to load, it's dimmed until it's ready.",
		"On a day's page, if you swipe to another day, or go Back or Forward to one, while a change is still on its way, that day no longer shows the change's message when Meals refuses it, such as Clear after someone else changed the dinner. A Clear that goes through keeps your place there too.",
		"On a day's page, leaving while Save or Move to another date is still on its way now keeps you where you went, such as the week, instead of taking you back to the day's page or showing an error page. A move that goes through still opens the new date.",
		'Add to party list now rounds the amounts it puts on a party list, so opening an ingredient there no longer shows amounts like 3.3000000000000003 cups.'
	]);
	await expect(v127.getByText('Released December 18, 2026')).toBeVisible();
	await expect(v127.getByRole('listitem')).toHaveText([
		"The recipe page has a new look, with the ingredients higher up. Edit is now beside the recipe's name, Request beside Cook, and the servings beside Ingredients. Tried it and your stars are now in Ratings, after the recipe, and Print and Archive are at the end.",
		"Completed requests are now on a page of their own, so the Menu doesn't get longer as more requests are completed. Tap Completed requests, under Requests on the Menu, to see them.",
		"On a day's page, swipe left for the next day or right for the previous one, as swiping the days on the Menu changes the week.",
		"On a day's page, leaving while a change is still on its way, such as a dish's role, Clear, Copy a dinner, Add to party list or a request's Add, now keeps you where you went, such as the week, instead of taking you back to the day's page.",
		'Grocery lines that a party list adds to or takes from, such as with Add to Groceries or checking something off, no longer show amounts like 3.3000000000000003 when you open them.'
	]);
	await expect(v126.getByText('Released December 14, 2026')).toBeVisible();
	await expect(v126.getByRole('listitem')).toHaveText([
		'Opening a Meals link while signed out, such as a recipe someone sent you, now takes you to that page once you sign in, instead of the grocery list.',
		"On a scaled recipe, a step such as Preheat oven to 350 or Bake at 350 for 25 to 30 minutes no longer says amounts in this step aren't scaled when the degree sign is left out.",
		"In the cooking view, ingredient section headings such as For the glaze now grow with the larger text, so it's easier to see which ingredients go together.",
		'The Welcome page you see before joining or setting up a household now shows the Google account you signed in with and has Sign out. It also says that to join a household that already uses Meals, you can ask a member to invite that address.',
		"On Admin, Households now lists people who signed in but haven't set up a household yet, by email address. Inviting one of them again says to have them sign in again to finish."
	]);
	await expect(v125.getByText('Released December 13, 2026')).toBeVisible();
	await expect(v125.getByRole('listitem')).toHaveText([
		"The grocery list has a new look, so on a phone more of what's left to get fits on the first screen. The add bar is one row, the item and Add, until you type or pick an item, and then quantity, unit and store show under it. Items, Grocery History and Party lists are now at the end of the list, and Items and Grocery History are in More too.",
		"On the grocery list, a store's Mark all is now under the ⋯ beside its name. Tap ⋯, then the button that says how many items it marks, such as Mark 5 items ordered or Mark 2 ordered items received.",
		"An item without a photo now shows an empty square where its photo would be, on the grocery list, Items, Grocery History, party lists and the add bar's suggestions, so the names line up. On the grocery list, lines received today are dimmed and show no photo, so they take less room.",
		"On a day's page, leaving while a dish is still being added now keeps you where you went, such as the week, with the dish added, instead of taking you back to the day's page.",
		'On Household, removing a member now says first that their dish and restaurant requests will be removed too, except completed ones.',
		'On Household, Remove on a member someone else already removed no longer removes a person who joined since. The page shows the members as they are now.',
		"When a page isn't there, such as an old link to a recipe that's been removed, or something goes wrong, Meals now keeps the header and tabs so you can go on from there, and says what happened in plain words: That page isn't here, or Something went wrong. Please try again.",
		'On a short screen, such as a phone held sideways or a computer zoomed to 400%, the header now scrolls away with the page, so the page gets most of the screen. The tabs and the Send feedback button stay.',
		'With a keyboard, the first Tab on a screen now reaches Skip to tabs, and Enter on it goes straight to the Groceries tab, instead of tabbing through the whole page.',
		"On Admin, the last nightly backup now says how old it is, such as 4 days ago, with its year when it isn't this year, and says backups may have stopped once it's older than yesterday."
	]);
	await expect(v124.getByText('Released December 11, 2026')).toBeVisible();
	await expect(v124.getByRole('listitem')).toHaveText([
		"The Menu has a new look. Days that have passed are now one short line each, and today and the days after are cards with each dinner's dishes and recipe photo, so on a phone, tonight's dinner is on the first screen even late in the week. Today says Tonight, and a day with nothing planned says + Plan.",
		"On the Menu, the arrows now sit on either side of the week's name, such as This week, Next week or Last week, with its dates. This week shows beside Menu only when you're looking at another week.",
		'On a computer or other wide screen, the Menu now shows today and the days after in two columns, so more of the week fits on the screen and dragging a dinner to another day takes less scrolling. Days that have passed stay one line each, across the top.',
		"On the Menu, Requests now has one + Request button, which asks whether it's a dish or a restaurant. Each request is one short row with its photo, note and who asked, and its ⋯ button opens Edit, Complete and Remove.",
		'On the Menu on a phone, you can now drag a day onto another day to swap their dinners. Hold the day for a moment first, as on the grocery list. With a finger or a mouse, dragging a day near the top or bottom of the screen now scrolls the page.',
		"On a day's page, when a request's Add says the dish is already on this dinner, the message now has a Remove request button, so you can remove the request right there instead of on the Menu.",
		"On the grocery list, a line's sheet now has a Name field, so you can fix an item's name without removing the line and adding it again. A new name renames the item everywhere, in recipes and party lists too, and can't be a name another item already has.",
		"On the grocery list, undoing the part Got fewer checked off now adds it back to the line still to get, so Yogurt is one line of 3 cups again instead of lines of 1 and 2 cups. When you add an item that's already on the list, Meals now gives the total of all its lines, such as Already on the list: 3 cups at Walmart, and Update leaves one line.",
		"Adding Meals to your phone's home screen now gives it the Meals tomato as its icon. On Android, Meals then opens on its own, like an app, instead of in a Chrome tab.",
		"In Windows contrast themes, a dinner's chosen type, the tags you filter Recipes by, the current tab and the highlighted suggestion now show as selected instead of looking like the rest."
	]);
	await expect(v123.getByText('Released December 8, 2026')).toBeVisible();
	await expect(v123.getByRole('listitem')).toHaveText([
		"On the grocery list, when a line has no store, Where did you get it? now has a New store field, so you can add the store you're in and check the line off at it in one step, even before your household has any stores. The Store choice in a line's sheet can add a new store too.",
		"Printing the grocery list now gives a clean list to shop from: every store's lines, even stores you've collapsed, each with a box to tick, and no add bar or buttons.",
		"Grocery History now shows each line's note, such as Got 2% instead of whole, so you can see what you actually got.",
		'On Items, an archived usual store now shows as archived, such as Aldi (archived), which explains why adding the item fills in no store.',
		'Suggestions and searches now ignore accents, so typing jalapeno suggests Jalapeño, and searching Recipes for creme brulee finds Crème brûlée.',
		"On a day's page, Move to another date now asks first when that date already has dinners, naming them, and after the swap says where they went, such as Pizza moved to Mon, Nov 9.",
		"On a day's page, picking the suggestion to add a new dish now adds it right away with the role shown, as picking an existing dish does, instead of waiting for you to tap Add.",
		"On a day's page, a dinner's suggestions now leave out the dishes already on it, instead of offering one that would only be refused.",
		'On a day with 5 dinners, the most a day can have, the page now says so where Add a dinner would be, and that you can clear one to add another.',
		'On a day with several dinners, Clear now names the dinner it clears, such as Clear Kids?, so you know which one goes.',
		"On the Menu, a dinner's label, such as Kids or Adults, now sits next to the dinner it names instead of apart from it.",
		"With a keyboard, changing a dish's role with the arrow keys now saves the role you stop on, instead of the first one you pass, and the dish moves to its new place once.",
		'With a screen reader, removing a request on the Menu now says it was removed and keeps you in the requests list instead of going back to Request a dish. Each Remove also says whose request it is, such as Remove Lasagna, asked by Sam.',
		'Screen readers now say when a dish is added to a dinner, such as Added Chicken tacos. In any field with suggestions, Down Arrow now brings them back after Escape closes them.',
		'Screen readers now say what each Edit, Remove, Cancel, Restore and Mark all button is for, such as Edit Costco or Mark all Aldi items ordered, on Household, Admin and the grocery list.',
		"On a day with several dinners, screen readers now find each Dishes heading under its dinner's label, such as Kids, so it's clear which dinner each list belongs to.",
		"Screen readers no longer read out the triangle beside each store on the grocery list or the arrow on each day of the Menu, and each store's count now says what it counts, such as 5 left to get."
	]);
	await expect(v122.getByText('Released December 4, 2026')).toBeVisible();
	await expect(v122.getByRole('listitem')).toHaveText([
		"On the grocery list, drag a line onto another store to move it there. On a phone, hold the line for a moment first. Moving a line doesn't change the item's usual store.",
		"On the Menu, swiping twice now moves two weeks, even on a slow connection, instead of the second swipe doing nothing until the first week shows. The days now dim while a week loads, so you can see it's on its way.",
		"On the Menu on a computer, both days now dim as soon as you drop one onto the other, and no day can be dragged until Meals answers, so a second drag on a slow connection is no longer refused as if someone else had moved that day's dinners.",
		"When a swap on the Menu is refused because someone cleared or moved that day's dinners, the message now goes once you open another week, instead of staying on every week until your next drag.",
		"On small phones, a day's page now shows the four dinner types two by two, and keeps each dish's role and Remove together at the end of its row, beside the dish's name or under it, so the name's words stay whole.",
		"When a file has the same column three or more times, Import recipes now lists it once as a problem to fix, saying it's there more than once, instead of showing an error page.",
		'After an import that only replaced or skipped recipes, Recipes now says just that, such as Replaced 3 recipes, instead of Imported 0 recipes and replaced 3.',
		'Help on a recipe now explains Tried it, the stars and the ratings under them, including how to clear your rating, and Help on Recipes now explains sorting by name or rating.',
		"On a computer, selecting text in a sheet, such as a grocery line's note, and letting go of the mouse outside the sheet no longer closes it, so what you typed stays. Clicking outside the sheet still closes it.",
		"Grocery lines, recipes, what you type and other text now grow with your browser's font size setting, as headings already did.",
		'With a keyboard or a screen reader, checking off a grocery line now takes you on to the next line instead of back to the top of the page. Undoing a check-off, Mark ordered, Tried it and the stars on a recipe, and adding a store on Household now keep your place.',
		'When you move through a page with Tab or Shift+Tab, what you land on now stays clear of the header, the tabs and the Send feedback button, with its outline showing, instead of hiding under them.',
		"Screen readers now say what each search found on Recipes, Items and Grocery History, such as 12 recipes or that nothing matched, and what's left as you type in Copy a dinner.",
		"Screen readers now read a recipe's rating in words, such as Rated 4.5 by 2 people, on the recipe and on Recipes, instead of reading out the star symbol and numbers.",
		'Screen readers now say Saved each time you save on Household, and Invited each time you invite someone on Household or Admin. After an import, Recipes now shows what it did a moment after the list, so screen readers say that too.',
		'Screen readers now say when your feedback was sent, and when you reach the 2,000-character limit while typing it.',
		"The Privacy page now lists more of what Meals stores, such as your Google account ID, recipe ratings and party lists, and names Resend, which sends Meals' emails. It also says which backups are kept and for how long, and what stays after someone is removed from a household, such as their ratings, shown as Former member.",
		"On Admin, each household's start date now reads like Since Wed, Oct 14, in your own household's time zone, and no longer changes as the page finishes loading."
	]);
	await expect(v121.getByText('Released December 4, 2026')).toBeVisible();
	await expect(v121.getByRole('listitem')).toHaveText([
		'The Menu now crosses off the whole of each day that has passed, with its dinners, dishes and notes, not just its date. You can still open and change them.',
		'On the Menu, requesting a dish while you plan another week, or restoring an archived dish and requesting it, now keeps that week on screen instead of going back to this week. When suggestions show under a dish or item field, Escape now closes just the suggestions.',
		"On a day's page, a dinner type you tap, such as Eating out, now fills in at once, and the other types are dimmed and can't be tapped until it's saved, so on a slow connection you can see which one is on its way.",
		"If someone else changes a day's dinners while you're adding a dinner or a requested dish to that day, Meals now says the day's dinners changed and asks again from the day as it is now, so your next try goes through instead of being refused again.",
		'Suggestions under item and dish fields now have more room and a line between them, so a long name that wraps reads as one suggestion.',
		"On a party list, unchecking something now also puts back the store it had and the item's usual store, as the grocery list does, so a store picked by mistake when checking it off doesn't stick.",
		'On a party list, tapping something someone else just removed now leaves it in place, dimmed, and says it has been removed, instead of making it vanish without a word. It goes the next time the list refreshes.',
		'On a recipe, a Source that starts with a web address now links just the address, so words typed after it, such as a note, no longer break the link.',
		'On small phones, the Recipes title now shows in full with Import and New recipe under it, and the recipe editor puts a prep note on its own line under the amount and unit, so you can read what you type.',
		'In the recipe editor, screen readers now say which ingredient or section was removed when you tap Remove, so you know it worked.',
		'On Household and Admin, long email addresses now wrap so you can read them in full, and the pages no longer scroll sideways on a phone.'
	]);
	await expect(v120.getByText('Released November 28, 2026')).toBeVisible();
	await expect(v120.getByRole('listitem')).toHaveText([
		"Sheets, such as Request a dish on the Menu, now stay above your phone's keyboard, so you can reach Request and the other buttons without closing the keyboard first.",
		"On the grocery list, a line's circle now fills as soon as you tap it, and Add shows Adding… until it's saved. Tapping again before Meals answers does nothing, so on a slow connection a second tap no longer checks off the next line or doubles what you added.",
		"When an Add on the grocery list finishes after you've scrolled down, the page now stays where you are instead of jumping back to the add bar.",
		"On the grocery list, tapping a line someone else just deleted now leaves it in place, dimmed, and says it's no longer on the list, instead of making it vanish without a word. It goes the next time the list refreshes.",
		'Store groups you collapse on the grocery list now load already collapsed, so the list no longer jumps as the page finishes loading. Each device remembers them in a cookie, now listed on the Privacy page. Groups collapsed before this release open once, so collapse them again.',
		"On narrower phones, the grocery list's add bar now puts the store on its own row under quantity and unit, so you can read which store a new line goes to.",
		"On Grocery History, Show older now adds the older lines below the ones you've read instead of jumping back to the top, and Back takes you straight out of Grocery History.",
		'On Items, saving, archiving or restoring an item now keeps your search and the archived list you were looking at, instead of going back to the full list.',
		"On a day with several dinners, leaving the page with typing you haven't saved now asks once and names each dinner it would lose, instead of asking for each one without saying which.",
		'On Household, the name, usual servings and time zone you type now stay until you tap Save, even if you switch to another app or add a store first.',
		'When Import recipes lists problems with your file, it now asks you to fix them and choose the file again, and the fixed file then imports. Import also no longer tells you to check your connection when something else went wrong.',
		'A connected AI assistant, ChatGPT or Claude, can now propose new grocery items, with notes and a photo, to add to Items. The admin sees each one before approving, and nothing is added unless they approve.'
	]);
	await expect(v119.getByText('Released November 23, 2026')).toBeVisible();
	await expect(v119.getByRole('listitem')).toHaveText([
		"The Menu now crosses off the dates of days that have passed, in your household's time zone. Their dinners stay as they were, and you can still open and change them.",
		"On a day's page on the Menu, a dish whose recipe has a photo now shows it beside its name. Tap the photo to open the recipe.",
		'After you save a dinner, the Menu now scrolls to show Saved on that dinner, even on a day with several dinners or a long note.',
		"Inviting someone on Household now emails them your household's name and a link to sign in with Google using the address you entered, so you no longer have to tell them yourself. The site admin's invites to start a household send an email too. If an email can't be sent, the invite is still saved, and Meals says so.",
		'A connected AI assistant, ChatGPT or Claude, can now propose a photo for a recipe or a grocery item from a link to the image. The admin sees the current and proposed photos before approving, and nothing changes unless they approve.',
		'When a page fails with an unexpected error, it now shows an Error ID. Include it when you report the problem.'
	]);
	await expect(v118.getByText('Released November 21, 2026')).toBeVisible();
	await expect(v118.getByRole('listitem')).toHaveText([
		"On More, tap Reports to see your household's habits: Most Frequently Planned Dishes, Most Frequently Purchased Groceries, Most Popular Restaurants, Dinner Breakdown, and Forgotten Favorites, the dishes you've often planned but not lately. Choose Last 30 days, Last 90 days, Last 12 months or All time, and tap a dish to open its recipe or an item to open it on Items.",
		"To plan a party's food, add it as its own dinner on that day, such as one labelled Party, then tap Add to party list on it. What its dishes need, scaled to its servings, goes on a party list you choose or a new one, and anything already on that list stays as it was.",
		'When someone adds a dish or restaurant request, on the Menu or from a recipe, everyone else in the household now gets an email with what was asked for, who asked and any note, and a link to the Menu.',
		"On the grocery list, tapping a line again under Received today now also puts back the store it had and the item's usual store, so a store picked by mistake when checking it off doesn't stick.",
		"Import from a link now shows accented letters and symbols, such as the ñ in jalapeño and ®, as the page meant them instead of as codes, and leaves out characters you can't see.",
		"A day's page on the Menu now loads faster, however long you've used Meals. Copy a dinner now loads your past dinners when you open it, showing Loading past dinners… for a moment."
	]);
	await expect(v117.getByText('Released November 17, 2026')).toBeVisible();
	await expect(v117.getByRole('listitem')).toHaveText([
		'Recipes now includes 80 everyday dishes, such as Pancakes, Tacos, Meatloaf and Apple Pie, ready to plan. Each shows No recipe until you add one, and you can rename or archive them like your own. A dish you already had with one of these names stays as it was.',
		'The 80 everyday dishes come with photos, all but Sloppy Joes. A dish of yours with one of their names gets the same photo if it had none. Change or remove any photo on Edit recipe.',
		'When your connection drops, tapping something on the grocery list, Items, Household or a recipe no longer replaces the page with an error. The page, any open sheet and what you typed stay put, and Meals asks you to check your connection and try again.',
		'Two households can now invite the same person. Someone invited by more than one chooses which household to join when they sign in, and the other invites are then removed.',
		'The site admin can now see the email addresses each household has invited. The Privacy page now says this.'
	]);
	await expect(v116.getByText('Released November 12, 2026')).toBeVisible();
	await expect(v116.getByRole('listitem')).toHaveText([
		"The site admin can now connect the AI assistants ChatGPT and Claude to Meals. A connected assistant can read every household's information, including your lists, recipes, menu and requests, and members' names and email addresses. What it reads is sent to OpenAI or Anthropic. It can propose changes, which happen only if the admin approves them. The Privacy page now says this.",
		'Adding more of an item already on the grocery list now adds up the amounts when the same unit is spelled another way, so 1 lbs of butter on top of 2 lb suggests 3 lb instead of 1 lbs.',
		"When signing in with Google doesn't finish, such as when you cancel at Google, Meals now takes you back to the sign-in page and says what happened, instead of showing an error page with nothing to tap. If Google stops answering, Meals says so after 10 seconds instead of showing an error page after about a minute."
	]);
	await expect(v115.getByText('Released November 8, 2026')).toBeVisible();
	await expect(v115.getByRole('listitem')).toHaveText([
		"On Groceries, tap Party lists, beside Items and Grocery History, to plan what a party needs. Start one with New list, add food, drinks and supplies, then tap Add to Groceries, or Add all to Groceries, to put what's still needed on the grocery list. What's bought on either list shows on both.",
		'History is now called Grocery History.',
		"Household, requests and the ratings under a recipe's stars now show each person's first name. People in your household who share a first name show their whole names.",
		"Each request now has Edit, beside Complete and Remove on the Menu and beside Add on a day's page, to change its dish or restaurant and its note. Who asked and its place in the list stay the same.",
		"On Edit recipe, paste a recipe's web address in Link and tap Import to update the recipe from the page. Empty fields fill in, and you choose what to keep, what to replace and which new ingredients to add. Tap Apply, check it, then tap Save.",
		"On a dinner's page, the suggestions in Add a dish now open above the tabs and your phone's keyboard, with the page scrolling just enough to show them. When there's little room above the keyboard, the list gets shorter and scrolls, so you can still tap any dish.",
		"On a dinner's page, what you typed and didn't save now stays with its dinner when someone else clears or moves it while you're in another app. The page says what happened, and for a moved dinner, Open takes what you typed to its new date.",
		'Adding more of an item already on the grocery list no longer suggests amounts such as 3.3000000000000003, and Got fewer no longer leaves amounts like that or a line with 0 left.',
		'Imports now read amounts such as 1 and a half cups, 2 and a third cups and 1 & 1/3 cup as one amount.',
		"Import from a link now reads the recipe on some sites where it said Couldn't find a recipe on that page.",
		'In a recipe or an import, an amount such as ½1 is now refused with how to write it, instead of being saved as 1/21.'
	]);
	await expect(v114.getByText('Released November 7, 2026')).toBeVisible();
	await expect(v114.getByRole('listitem')).toHaveText([
		'Import recipes now handles a large file much faster, without freezing Meals for everyone meanwhile. It takes up to 1,000 recipes in one file, and a file with more says which row to split it at.',
		'On Items, Household and Admin, and for stores on the grocery list, a name that starts with an accented letter, such as Éclairs, now sorts with that letter instead of after Z.',
		"A recipe's photo and the rest of its changes now save together or not at all. Before, a failed save could keep the other changes with the photo unchanged, and trying again on a new recipe said a recipe was already called that."
	]);
	await expect(v113.getByText('Released November 7, 2026')).toBeVisible();
	await expect(v113.getByRole('listitem')).toHaveText([
		"Everyone was signed out once with this release, because Meals now keeps your sign-in so other websites can't tamper with it.",
		"On Recipes, tap Grouped, under the search box, to see recipes by when they were last on the Menu: Recently made for the past 60 days, Haven't made in a long time and Never made. Each card there shows when it was last made, and List shows them as before.",
		'On the Menu, each request now has Complete beside Remove. Complete moves it to Completed requests, under Requests, with who asked and when it was completed. Tap Completed requests to open it.',
		"On a day's page, tapping Add on a request now moves it to Completed requests too, instead of removing it. On the Menu, Remove still deletes a request for good, and no longer takes you back to this week.",
		'On the Menu, the days now slide with your finger as you swipe to the next or previous week, and the page stays scrolled where it was instead of jumping to the top.',
		"On a recipe's page, tapping a star twice before the stars change, as with a double tap or on a slow connection, now keeps that rating instead of clearing it.",
		'Copy a dinner now copies the dishes it showed you, even if that dinner changed after you opened the page. If no past dinner still has those dishes, it says that dinner has changed and asks you to pick again.',
		"On Recipes, what you type in the search box right after tapping a tag no longer disappears when the tag's list loads.",
		'After an import, Recipes sums up ignored columns, such as Step, Rating and 12 more, rather than listing every one. A file with hundreds of extra columns now gets that summary too, instead of an error page.'
	]);
	await expect(v112.getByText('Released November 6, 2026')).toBeVisible();
	await expect(v112.getByRole('listitem')).toHaveText([
		"Grocery items can have an image. On Items, tap an item, then tap Add image to pick one, or paste an image's link and tap Get image. The image shows beside the item's name on the grocery list, on Items and in History.",
		"Items now lists 288 common groceries and household goods, from Apples to Cat Litter, ready to pick when you add to the grocery list or a recipe. Your list stays as it was, and items you already had aren't added again.",
		'Each of those 288 items comes with a photo, and items you already had with those names got one too, unless they had an image. Change or remove any photo on Items.'
	]);
	await expect(v111.getByText('Released November 5, 2026')).toBeVisible();
	await expect(v111.getByRole('listitem')).toHaveText([
		'Send feedback can include a screenshot. Tap Add screenshot to pick a PNG or JPEG up to 3 MB, and it goes along with your message.',
		"On a dinner's page, Back and Forward bring back what you typed and didn't save, including a dish name typed in Add a dish.",
		"Import recipes' ‹ Recipes returns to Recipes as you left it, and going back from there no longer opens Import recipes again.",
		'Imports read amounts such as 1 and 1/3 cup as one amount. Import from a link also reads nutrition such as 1 250 kcal in full.',
		'Import recipes takes up to 100,000 characters in one file. A longer file says which row to split it at.',
		"A date's browser tab shows the year when the date is in another year."
	]);
	await expect(v110.getByText('Released November 4, 2026')).toBeVisible();
	await expect(v110.getByRole('listitem')).toHaveText([
		"Coming back to Meals without a connection keeps the page and what you typed instead of showing Something went wrong. The page says Couldn't refresh at the bottom and reloads once you're back online.",
		'Saving a dinner now scrolls the week to that day, so you can see it say Saved.',
		'Mark all ordered and Mark all received now say how many items they marked, and change only the items they asked about, so an item added meanwhile waits for the next order.',
		"When a recipe can't be saved, every problem shows at once, each under its field, instead of only the first one at the top.",
		"On a dinner's page, the servings, label, restaurant and note you typed come back if your phone reloads the page while you're in another app. Leaving with a dish name typed but not added asks first.",
		'Tap outside the More menu, or press Escape, to close it.',
		'Scrolling in a panel, such as the one a grocery line opens, no longer moves the page behind it.',
		"In Request a dish, the suggestions show under Dish instead of covering Note and Request. A requested dish's name is also easier to tap to open its recipe.",
		'Cancel in the recipe editor or Import recipes, and Back to recipe in the cooking view, return to where you were, as you left it. Going back from there no longer opens them again.',
		'On New recipe, importing from a link keeps the photo, tags and notes you added and asks before replacing anything else you typed. Leaving after an import, before Save, asks first.',
		'In Got fewer on a grocery line, the button is now Save received, and a problem shows right under it instead of at the top.',
		"On a dinner's page, dish suggestions scroll under the header and tabs, so tapping Help, More or a tab no longer adds a dish. A line now separates the dinners on a day with several.",
		'History shows the year on dates from earlier years, and moving a dinner shows the year when the new date is in another year.',
		'On a slow connection, quick changes on a day with no dinner yet all go through, instead of saying someone put another dinner on this date.',
		'Imports read ingredients such as 2 cloves of garlic, 500g flour and 1 (14 oz) can of tomatoes correctly. Import from a link also keeps é, ° and ½ from older sites and reads nutrition such as 1,250 kcal in full.',
		"T., Tb and TB now count as tablespoons and t. as teaspoons. A step with a time such as 1 1\u20442 hours no longer says its amounts aren't scaled.",
		'Import recipes reads ingredients and steps on their own lines in a cell, and an inch mark like 9" no longer merges rows. A file not saved as CSV UTF-8 is refused with how to fix it, instead of garbling é, ½ and °.',
		'When a page still shows a grocery line, request, invite or member someone else already removed, tapping it no longer changes a newer one or shows Not found.'
	]);
	await expect(v19.getByText('Released November 3, 2026')).toBeVisible();
	await expect(v19.getByRole('listitem')).toHaveText([
		"On a dinner's page, tap a dish in the suggestions to add it right away, with the role shown beside Add. The suggestions now show below the role and Add instead of covering them.",
		"Tapping Tried it or a star on a recipe's page keeps the servings you picked instead of resetting them.",
		'On the Menu, swipe the days left for the next week or right for the previous one.',
		"Under the stars on a recipe's page, see who rated it and how many stars each person gave."
	]);
	await expect(v18.getByText('Released November 2, 2026')).toBeVisible();
	await expect(v18.getByRole('listitem')).toHaveText([
		"Requests now show on a day's page too, under its dinners. Tap Add on a requested dish to put it on that day's dinner, and the request is removed.",
		"Eating out dinners have a Restaurant field, and the Menu shows the restaurant. On a day's page, tap Add on a requested restaurant to plan eating out there as a new dinner.",
		'On Recipes, tap more than one tag to see only recipes with all of them. Tap a tag again to remove it.',
		"The Menu shows each dinner's whole note instead of cutting it off after two lines."
	]);
	await expect(v17.getByText('Released October 26, 2026')).toBeVisible();
	await expect(v17.getByRole('listitem')).toHaveText([
		"On New recipe, paste a recipe's web address in Link and tap Import to fill in the recipe from the page. Check it, then tap Save.",
		"Tap Request on a recipe's page, under the stars, to add it to Requests on the Menu. The recipe then says Requested until it's removed from Requests.",
		"Ask to eat out with Request a restaurant, under Requests on the Menu. The request shows Eating out and the restaurant's name."
	]);
	await expect(v16.getByText('Released October 24, 2026')).toBeVisible();
	await expect(v16.getByRole('listitem')).toHaveText([
		'Add many recipes at once from a CSV file with Import, beside New recipe. Download template gives the columns to fill in, one recipe per row.',
		"Recipes, History and Items search as you type, so there's no Search button to tap.",
		'On a computer, drag a day onto another day on the Menu to swap their dinners.',
		"Requesting a dish that isn't in Recipes adds it there, ready for its recipe, and every request now links to its recipe."
	]);
	await expect(v15.getByText('Released October 21, 2026')).toBeVisible();
	await expect(v15.getByRole('listitem')).toHaveText([
		"Add a dinner on a day's page to plan up to 5 dinners that day, such as one for the kids and one for the adults. Each has its own label, dishes, servings and note.",
		'Check Tried it on a recipe once your household has made it. Tried recipes show a Tried badge on the Recipes list.',
		"Rate a recipe from 1 to 5 stars on its page. Your household's average shows on the recipe and on its card in Recipes.",
		'Sort Recipes by name or by rating with Sort, beside the search box.'
	]);
	await expect(v14.getByText('Released October 21, 2026')).toBeVisible();
	await expect(v14.getByRole('listitem')).toHaveText([
		'Tap Help at the top of any page to see what that page is for and how to use it.',
		'The first time you open the Grocery list, a short tour points out Groceries, Menu, Recipes, More, Help and Send feedback.'
	]);
	await expect(v13.getByText('Released October 21, 2026')).toBeVisible();
	await expect(v13.getByRole('listitem')).toHaveText([
		'Send feedback from any page with the button at the bottom right.',
		'Request a dish on the Menu page, under Requests. Everyone in your household sees who asked for what.',
		"What's new, in the More menu, lists what changed in each release, and a dot shows when there's something new."
	]);
	await expect(v12.getByText('Released October 20, 2026')).toBeVisible();
	await expect(v12.getByRole('listitem')).toHaveText([
		'Recipe, History and Items have a Back link at the top.',
		'Going somewhere is now called Bringing a dish.',
		"Tap a dinner's date at the top of its page to move it to another day.",
		'A day with no dinner starts as Cooking at home, ready for its note and servings.'
	]);
	await expect(v11.getByText('Released October 14, 2026')).toBeVisible();
	await expect(v11.getByRole('listitem')).toHaveText([
		"Saving a dinner's servings and note takes you back to the week, where the day says Saved.",
		'Check pantry is hidden for now.'
	]);
	await expect(page.getByText(/sprint/i)).toHaveCount(0);
});

test("shows a dot until What's new is opened, on every device", async ({
	page,
	db,
	person,
	browser,
	baseURL
}) => {
	setCreatedAt(db, person.userId, Date.UTC(2026, 9, 1, 17));
	await open(page, '/groceries');
	await expect(more(page).locator('.dot')).toBeVisible();
	await expect(more(page).getByText('new', { exact: true })).toHaveClass('visually-hidden');
	await more(page).click();
	await expect(link(page).locator('.dot')).toBeVisible();
	await expect(link(page)).toHaveAccessibleName("What's new new");

	// Hovering doesn't open it.
	await link(page).hover();
	await page.waitForTimeout(500);
	await page.reload();
	await expect(more(page).locator('.dot')).toBeVisible();

	await more(page).click();
	await link(page).click();
	await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
	await expect(more(page).locator('.dot')).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
	await expect(more(page).locator('.dot')).toHaveCount(0);
	await open(page, '/groceries');
	await more(page).click();
	await expect(link(page)).toHaveAccessibleName("What's new");

	const other = await browser.newContext();
	await signInAs(db, other, baseURL, person.userId);
	const phone = await other.newPage();
	await phone.goto('/groceries');
	await expect(phone.getByRole('heading', { name: 'Groceries', level: 1 })).toBeVisible();
	await expect(more(phone).locator('.dot')).toHaveCount(0);
	await other.close();
});

test('shows a dot for a release newer than the one each person last saw', async ({
	page,
	db,
	person,
	browser,
	baseURL
}) => {
	// Two members of the household who joined before 2.0 and have seen 1.30, released eight days before.
	const joined = Date.UTC(2026, 9, 1, 17);
	setCreatedAt(db, person.userId, joined);
	db.prepare("update users set whats_new_seen = '1.30' where id = ?").run(person.userId);
	const memberId = Number(
		db
			.prepare(
				"insert into users (household_id, google_sub, email, name, created_at, tour_seen, whats_new_seen) values (?, ?, ?, 'Robin', ?, 0, '1.30')"
			)
			.run(
				person.householdId,
				`sub-member-${person.userId}`,
				`member-${person.userId}@example.com`,
				joined
			).lastInsertRowid
	);

	await open(page, '/groceries');
	await expect(more(page).locator('.dot')).toBeVisible();
	await more(page).click();
	await link(page).click();
	await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
	await expect(more(page).locator('.dot')).toHaveCount(0);
	expect(seen(db, person.userId)).toBe('2.0');

	// Opening it cleared only their own dot.
	const other = await browser.newContext();
	await signInAs(db, other, baseURL, memberId);
	const phone = await other.newPage();
	await phone.goto('/groceries');
	await expect(more(phone).locator('.dot')).toBeVisible();
	expect(seen(db, memberId)).toBe('1.30');
	await other.close();
});

test('shows no dot to someone who joined after the newest release', async ({
	page,
	db,
	person
}) => {
	setCreatedAt(db, person.userId, Date.UTC(2026, 11, 29, 17));
	await open(page, '/groceries');
	await expect(page.getByRole('heading', { name: 'Groceries', level: 1 })).toBeVisible();
	await expect(more(page).locator('.dot')).toHaveCount(0);
	await more(page).click();
	await expect(link(page)).toHaveAccessibleName("What's new");
});

const SCREENS = [
	{ name: 'a phone', use: {} },
	{
		name: 'a computer',
		use: { isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } }
	}
];

for (const screen of SCREENS) {
	test.describe(`on ${screen.name}`, () => {
		test.use(screen.use);

		// The three newest releases show in full. Each older one is a fold of its own, folded
		// whenever the page opens, and opening or closing it records nothing (design 7; MEA-304).
		test('folds each release older than the three newest until it is opened', async ({
			page,
			db,
			person,
			hasTouch
		}) => {
			/** A tap on a phone and a click on a computer, at a point on the target when given. */
			const press = (target: Locator, position?: { x: number; y: number }) =>
				hasTouch ? target.tap({ position }) : target.click({ position });
			const openPage = async () => {
				await more(page).click();
				await link(page).click();
				await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
			};

			await open(page, '/groceries');
			await openPage();
			expect(seen(db, person.userId)).toBe('2.0');

			// The third release shows in full, with no fold. The fourth starts folded, showing its
			// version, its date and the arrow.
			const third = release(page, '1.29');
			const fourth = release(page, '1.28');
			const fifth = release(page, '1.27');
			await expect(third.locator('summary')).toHaveCount(0);
			await expect(third.locator('li').first()).toBeVisible();
			await expect(fourth.getByRole('heading', { name: '1.28', level: 2 })).toBeVisible();
			await expect(fourth.getByText('Released December 19, 2026')).toBeVisible();
			await expectOpen(fourth, false);

			// Opening the page recorded 2.0 as seen. Set back, it shows whether opening or closing
			// a release records it again.
			db.prepare("update users set whats_new_seen = '1.30' where id = ?").run(person.userId);

			// Anywhere on a header opens or closes its notes: the version, the date, or the room
			// around them out to the card's edges.
			const header = fourth.locator('summary');
			await press(fourth.getByRole('heading', { name: '1.28', level: 2 }));
			await expectOpen(fourth, true);
			await press(fourth.getByText('Released December 19, 2026'));
			await expectOpen(fourth, false);
			const { width } = (await fourth.boundingBox())!;
			await press(fourth, { x: width - 10, y: 8 });
			await expectOpen(fourth, true);

			// Opening another leaves the rest as they were.
			await press(fifth, { x: 8, y: 8 });
			await expectOpen(fifth, true);
			await expectOpen(fourth, true);
			await expect(openFolds(page)).toHaveCount(2);

			// So does Enter or Space on a header that has focus.
			await header.press('Enter');
			await expectOpen(fourth, false);
			await header.press('Space');
			await expectOpen(fourth, true);
			await header.press('Space');
			await expectOpen(fourth, false);
			await expectOpen(fifth, true);
			await expect(openFolds(page)).toHaveCount(1);
			await expect(third.locator('li').first()).toBeVisible();
			expect(seen(db, person.userId)).toBe('1.30');

			// Opening the page again, after another page or by reloading, folds every older
			// release. Opening it records the newest release as seen again.
			const tabs = page.getByRole('navigation', { name: 'Main' });
			await tabs.getByRole('link', { name: 'Groceries' }).click();
			await expect(page.getByRole('heading', { name: 'Groceries', level: 1 })).toBeVisible();
			await openPage();
			await expect(folds(page)).toHaveCount(28);
			await expect(openFolds(page)).toHaveCount(0);
			await expectOpen(fifth, false);
			expect(seen(db, person.userId)).toBe('2.0');

			await press(fifth.locator('summary'));
			await expectOpen(fifth, true);
			await page.reload();
			await expect(page.getByRole('heading', { name: "What's new", level: 1 })).toBeVisible();
			await expect(openFolds(page)).toHaveCount(0);
			await expectOpen(fifth, false);
		});
	});
}
