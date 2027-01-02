import type { PageRouteId } from '$app/types';

// Help (design 7, "Help"): what each screen after household setup is for and how to do its
// main tasks, in a few short points. The map covers every one of those screens, so a new
// screen without help fails the type check.

export type Help = {
	/** The screen's name, shown as "Help: <title>". */
	title: string;
	/** About 6 short points at most. */
	points: string[];
};

/** Every page in the app layout. Feedback's route only takes the feedback sheet's form. */
export type HelpRouteId = Exclude<Extract<PageRouteId, `/(app)/${string}`>, '/(app)/feedback'>;

const EDIT_RECIPE = [
	'Only the name and servings are needed. Fill in the rest now or later.',
	'Photo: take one or choose one from the phone.',
	'Ingredients: one per line, like 1 1/2 cups flour, sifted. Type them, or paste a whole list. Amounts can be like 2, 1 1/2 or ½.',
	'A line starting with # is a heading, like # For the sauce. Put other units in brackets, like 2 [bags] spinach, and an item in quotes to keep a comma in it, like "Cheese, shredded".',
	'Steps: one step per line.',
	'Save keeps the recipe. Cancel leaves without saving.'
];

export const HELP: Record<HelpRouteId, Help> = {
	'/(app)/groceries': {
		title: 'Grocery list',
		points: [
			'The list your household shops from. Everyone in it sees the same list.',
			'To add something, type its name at the top, set the amount, unit and store, and tap Add.',
			'Lines are grouped by store. Tap a store to fold its group away.',
			'To move a line to another store, drag it onto that store. On a phone, hold the line for a moment first.',
			'Tap the circle next to a line when you have it. Tapped by mistake? Tap it again under Received today.',
			"Tap a line to change it, mark it ordered, say it didn't come or you got fewer, or delete it. Changing its name renames the item everywhere, in recipes too.",
			'Ordering online? Tap ⋯ beside a store to mark all its items ordered, then tap it again to mark them received when they arrive.',
			"What you'll need, after your stores, shows what the next 7 days' dinners and the minimums you set on Items need beyond what's on hand and on the list. Tap Add all to the list to put it there. If Meals asks how much you have of something, tap None or Always have, or enter the amount."
		]
	},
	'/(app)/groceries/history': {
		title: 'Grocery History',
		points: [
			'Everything your household checked off as received, by date, newest first.',
			'Search for an item to see when you last bought it.',
			'Tap Add again to put an item back on the list in the same amount, at the same store if you still use it.',
			'Show older shows earlier dates.',
			'‹ Groceries goes back to the list.'
		]
	},
	'/(app)/groceries/items': {
		title: 'Items',
		points: [
			'Common groceries to start with, each with a photo, and everything your household has added to the list or to a recipe.',
			"Common groceries you haven't put on the list or changed wait under More items. Tap it to see them, or search to find any item.",
			'Each item shows how much is on hand, its usual store, and when and where it was last bought.',
			"Tap an item to rename it, add notes, like a brand or size, or say where it's kept. Notes show under its name on the list.",
			"On hand is how much you have. What you check off as received on the list is added to it, and what a dinner's recipes use comes off the day after. If you don't want an item counted, like water or salt, check Always have.",
			"Minimum is the least you want on hand, like a gallon of milk. When there's less, What you'll need on Groceries says how much to buy.",
			"If something comes in a unit Meals can't convert, like pounds of flour you count in cups, Items asks how they convert. Say it once, like 1 cup = 4.25 oz, and the amount is added. Tap the item to see its conversions or remove one.",
			'To give an item an image, tap Add image to pick one, or paste its link and tap Get image. Then tap Save.',
			"Archive an item you don't buy anymore. It stops being suggested, and recipes and history keep it. Show archived items to restore one.",
			'‹ Groceries goes back to the list.'
		]
	},
	'/(app)/groceries/parties': {
		title: 'Party lists',
		points: [
			"Shopping lists for parties, kept apart from your household's grocery list.",
			'Type a name and tap New list to start one, like Birthday party. Tap a list to open it.',
			'Each list shows how many of its things are bought.',
			'‹ Groceries goes back to the grocery list.'
		]
	},
	'/(app)/groceries/parties/[id]': {
		title: 'Party list',
		points: [
			'Add the food, drinks, decorations and supplies the party needs, each with an amount and unit.',
			'Add beside a thing puts it on the grocery list, on the same line as that item when the units match or convert. Add all to Groceries adds everything not there yet.',
			'Tap the circle when you have it, and tap it again to undo. Things checked off on the grocery list are checked off here too, party lists first.',
			'Tap a thing to change how much the party needs or to remove it. The grocery list changes to match.',
			'Edit renames the list or deletes it.',
			'‹ Party lists goes back to your lists.'
		]
	},
	'/(app)/recipes': {
		title: 'Recipes',
		points: [
			"Your household's recipes. Tap one to open it.",
			'Search by name, or tap Tags and pick tags to see only recipes with all of them. Tap a tag again to remove it.',
			'Sort the list by name, or by rating with the highest first. Grouped sorts recipes by when they were last on the Menu: in the last 60 days, longer ago, or never.',
			'New recipe adds one. Import adds many at once from a spreadsheet.',
			'Recipe marks a dish with ingredients or steps.',
			'Show archived lists recipes you archived, so you can restore them.'
		]
	},
	'/(app)/recipes/new': {
		title: 'New recipe',
		points: [
			'Found the recipe online? Paste its web address in Link and tap Import to fill in the recipe from the page. Check it, then tap Save.',
			...EDIT_RECIPE
		]
	},
	'/(app)/recipes/import': {
		title: 'Import recipes',
		points: [
			'Download template gives a spreadsheet layout to fill in, one recipe per row. Save the file as CSV UTF-8. Only the Recipe column is needed, and columns can be in any order.',
			'Ingredients and Steps hold several entries, each on its own line in the cell or separated by |, like 2 cups flour|1 egg|1 cup milk. An ingredient starting with #, like # Batter, is a section heading.',
			'Each ingredient is read as an amount, a unit, an item and, after a comma, a prep note: 1 1/2 cups flour, sifted. A range like 2-3 cloves goes in the prep note.',
			"Tags are separated by commas. A blank Servings uses your household's usual servings.",
			'If anything is wrong, nothing is imported, and each problem is listed with its row number. The header is row 1.',
			'For a recipe already in Recipes, choose Skip, Replace or Rename. Replace keeps its name, photo, Tried, ratings and dinners, and anything the file has no column for.'
		]
	},
	'/(app)/recipes/[id]': {
		title: 'Recipe',
		points: [
			'Cook opens a big-text view to cook from. Request adds this dish to Requests on the Menu, and then says Requested.',
			'Change the servings with − and + beside Ingredients, and the amounts change to match.',
			"A step with amounts that don't change with the servings says so.",
			'Edit, beside the name, changes the recipe.',
			"Ratings, after the recipe, has Tried it and your stars, which save as soon as you tap them. Tap your star again to clear it. Everyone's ratings are listed under yours.",
			'Print and Archive are at the end. Print prints the recipe at the servings shown. Archive hides it from Recipes, and past dinners keep it.'
		]
	},
	'/(app)/recipes/[id]/edit': {
		title: 'Edit recipe',
		points: [
			'Found the recipe online? Paste its web address in Link and tap Import. Empty fields fill in from the page. Choose what else to replace, tap Apply, then check it and tap Save.',
			...EDIT_RECIPE
		]
	},
	'/(app)/recipes/[id]/cook': {
		title: 'Cooking view',
		points: [
			'The recipe in big text to cook from, at the servings you chose.',
			'The screen stays on while this page is open, if the browser allows it.',
			'Tap an ingredient or step to check it off, and tap it again to uncheck it.',
			'Back to recipe goes back to the full recipe.'
		]
	},
	'/(app)/menu': {
		title: 'Menu',
		points: [
			"The week's dinners, Sunday to Saturday. Days that have passed are one line each, and today says Tonight.",
			'Tap a day to plan or change its dinner. A day with nothing planned says + Plan.',
			'Drag a day onto another day to swap their dinners. On a phone, hold the day for a moment first.',
			'The arrows beside the dates change the week, or swipe the days left or right. On another week, This week comes back to today.',
			'Requests lists dishes and restaurants people in your household would like. Tap + Request, then Dish or Restaurant, to add one. A dish request can include a link to its recipe.',
			"Tap ⋯ on a request for its whole note, Edit, Complete and Remove. Edit changes a request's name or note. When it's done, tap Complete, or add it to a day, and it moves to Completed requests. Remove deletes it."
		]
	},
	'/(app)/menu/[date]': {
		title: 'Dinner',
		points: [
			"Pick the type: Cooking at home, Eating out, Bringing a dish or Leftovers. Copy a dinner reuses the dishes of a dinner you've had before.",
			"Type a dish and tap it in the suggestions to add it, or type a new name and tap Add. Change the role first if it isn't the one shown. Each dish links to its recipe at this dinner's servings.",
			'Set the servings (or the restaurant when eating out) and a note, then tap Save. Everything else saves as soon as you do it.',
			"Add a dinner plans another for this day, up to 5, and asks for labels such as Kids and Adults. Tap Move at the top to move all of this day's dinners to another day. If that day has a dinner, the two days swap.",
			"Requests are at the bottom. Add puts a requested dish or restaurant on this day, with its note, and moves the request to Completed requests on the Menu. Edit changes a request's name or note.",
			"The day after, what the dinner's recipes use comes off what's on hand on Items. If you had something else, change or clear the dinner, and what's on hand changes to match.",
			'Clear, under More actions, removes the dinner. ‹ Week of goes back to the week. Swipe left or right for the next or previous day.'
		]
	},
	'/(app)/menu/completed': {
		title: 'Completed requests',
		points: [
			'Requests your household has completed, newest first, each with who asked and the date it was completed.',
			'A request comes here when someone taps Complete on it on the Menu, or adds it to a day.',
			'Tap a dish to open its recipe.',
			'Completed requests stay as they were. To ask for one again, add a new request on the Menu.',
			'‹ Menu goes back to this week.'
		]
	},
	'/(app)/reports': {
		title: 'Reports',
		points: [
			'What your household plans, buys and eats out most, from the Menu and Grocery History.',
			'Pick Last 30 days, Last 90 days, Last 12 months or All time for the first four reports. Dinners planned for later dates never count.',
			'Each ranking shows the top 10. Show all shows the rest.',
			'Tap a dish to open its recipe, or a grocery item to open it on Items, archived ones included.',
			"Forgotten Favorites are dishes you've planned at least 3 times but not in the last 90 days or for a later date, whatever the period."
		]
	},
	'/(app)/household': {
		title: 'Household',
		points: [
			'Settings: the household name, the usual number of servings for new recipes and dinners, and the time zone.',
			'Members: everyone in your household. Any member can remove another.',
			'Invite someone with their Google email, and Meals emails them the invite. They join when they first sign in with it, or choose if another household invited them too.',
			'Cancel an invite while it waits for them to join.',
			'Stores: add the stores you buy from. Edit renames or archives one, and archived stores can be restored.'
		]
	},
	'/(app)/whats-new': {
		title: "What's new",
		points: [
			'What changed in each update of Meals, newest first.',
			"A dot on More and What's new means there's something you haven't seen. Opening this page clears it."
		]
	},
	'/(app)/admin': {
		title: 'Admin',
		points: [
			"Only the app's admin sees this page.",
			'Backups shows when the last nightly backup ran.',
			'Send test email sends a test email to your Google email, so you can check that Meals can send email.',
			'AI assistants: connect ChatGPT or Claude with the address shown. Revoke stops one. Open a proposed change to approve or reject it.',
			'Invite a household with their Google email, and Meals emails them the invite. They set up their own household when they first sign in.',
			'Households lists every household with its members, who it invited and when it started.'
		]
	}
};

/** The help for a page in the app layout, which all have help. */
export function helpFor(routeId: string | null): Help {
	if (routeId === null || !Object.hasOwn(HELP, routeId)) throw new Error(`No help for ${routeId}`);
	return HELP[routeId as HelpRouteId];
}
