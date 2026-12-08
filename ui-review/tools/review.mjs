// Review notes for the UI Review tickets, read by build-report.mjs. HTML allowed in strings.
export const intro = `
<p>Each ticket has a side-by-side image. <b>Before</b> is the app today. <b>After</b> (green outline) is a mockup made by editing the live page with the app's own styles and the ticket's acceptance criteria. Nothing is implemented. Under each image: a verdict, what I measured, and what the ticket should change before it's built.</p>
<p><b>Assumptions</b> (say if any are wrong):</p>
<ul>
<li>"Proposed screenshots" means mockups of each ticket, not built features.</li>
<li>"Review" means checking each ticket's claims against the app and the code, and finding gaps, conflicts and dependencies, with a recommendation.</li>
<li>Phone: Pixel 7, the device the browser tests use. Its screen is 412 x 915, but the browser shows a 412 x 839 CSS px area, so every height here is measured in that area. A claim like "on the first screen" is about those 839 px.</li>
<li>Data: a seeded household (4 people, 3 stores, 85 dishes, two weeks of dinners, requests, grocery lines, history and a party list), not real data. Numbers that depend on data, such as how many tag rows show, are for this household.</li>
<li>Today is Friday, Dec 11, 2026, 5:30 PM Chicago time in every screenshot, so MEA-284's Friday case shows.</li>
</ul>
<p><b>Verdicts:</b> <span class="verdict go">Do it as written</span> the ticket is accurate and can be built as written. <span class="verdict change">Do it with changes</span> fix the points listed in the ticket first. <span class="verdict decide">Decide first</span> it needs a product call the ticket leaves open, or it reverses an earlier decision.</p>
`;

export const crossCutting = [
	`<b>Conflicts.</b> MEA-284 removes the strikethrough MEA-278 added (MEA-284's Alternative frame keeps it). MEA-287 and MEA-303 both put buttons beside a dinner's date, and they can't both fit; MEA-287's Alternative frame moves the day links to the Week of line, which leaves room for Move. MEA-300's typed names can create duplicate items, which MEA-293's sheet and the grocery list then show separately.`,
	`<b>Build order.</b> MEA-305 first: MEA-291, MEA-295, MEA-296 and MEA-299 each work around the round feedback button. MEA-209 with or before MEA-286, since the tag chips are most of the room. MEA-182 with MEA-290 (both rename Mark all). MEA-307 before MEA-305 or inside it (both edit the tour). Close MEA-54 when MEA-302 ships.`,
	`<b>Shared files.</b> implement-sprint starts one session per ticket, and these groups edit the same files, so built side by side they'd conflict: the dinner page (MEA-287, 288, 292, 293, 303), the Menu (284, 302), the Recipes list (286, 298), the recipe page and editor (285, 299, 300, 301), the grocery list (289, 290, 294), the app layout (291, 305, 306) and the tour (305, 307). Build each group in order, or merge the small ones.`,
	`<b>Ticket text corrected in Jira</b> (Dec 8): MEA-287's "‹ Fri" and "Sat ›" example, MEA-290's "two full-width buttons" and MEA-303's "Add to party list and Clear each take full-width space". On a second check, MEA-286 and MEA-300 were right: tag rows depend on the household (the default dishes have no tags; this seeded one has 20), and MEA-300 only lacks a pointer to the code that reads "#" headings.`,
	`<b>Screen size in criteria.</b> Several tickets say "412 x 915 phone". That's the screen; the browser shows 412 x 839. Criteria that depend on height should say which.`
];

export const tickets = [
	{
		key: 'MEA-284',
		title: "UI Review: Shorten the Menu's day rows",
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Tonight moves from below the first screen to 496 px down, and the week from 2,046 px to 1,627 px. But it removes the strikethrough MEA-278 asked for, and the one-line rule doesn't cover several kinds of day.`,
		notes: [
			`Claim checked: opened on a Friday, the first screen is four crossed-off days and the top of Thursday, and tonight starts 105 px below the tab bar. It's still below at the full 915 px.`,
			`Mockup: past days are 50 px dimmed lines; tonight starts at 496 px and Saturday ends above the tab bar. Cooking at home is gone from today and later days; Eating out and the other types still show.`,
			`Conflict: MEA-278 (feedback, shipped in 1.21) asked for the strikethrough. The Alternative frame keeps it on the one-line rows and saves the same room, so the two don't have to compete.`,
			`Missing rules for the one line: a date with several dinners (6.9), several Main dishes, Eating out with no restaurant name, and a past date with nothing planned. The mockup uses the restaurant, else the first role's dishes, else the type, else "Not planned". Write the rule into the ticket.`,
			`The weeks beside the days during a swipe use the same day snippet (<code>menu/+page.svelte:561-580</code>), so they change too. The swipe criterion covers it.`
		]
	},
	{
		key: 'MEA-285',
		title: 'UI Review: Put cooking first on the recipe page',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Cook moves up from 818 px to 612 px and Ingredients from 930 px to 672 px, so both are on the first screen. Two small gaps: a dish with no recipe would show Edit twice, and the new Edit must stay out of print.`,
		notes: [
			`Claim checked (Chicken Parmesan): Cook sits at 818 px, behind the tab bar, Edit wraps to its own row (870 to 914 px), and Ingredients starts at 930 px.`,
			`Gap: a dish with no recipe already shows "No recipe yet." with an Edit button (<code>recipes/[id]/+page.svelte:277-280</code>). With Edit beside the name too, that page has two. Say whether the card keeps its Edit.`,
			`Gap: the actions row is hidden in print (<code>+page.svelte:247</code>). Edit beside the name needs the same.`,
			`Trade-off: Tried it, the ratings and Request move below steps, notes, source and nutrition, near the end of a long recipe. That fits cooking, but MEA-250's complaint was options being hard to find, so check those three are still easy to reach.`
		]
	},
	{
		key: 'MEA-286',
		title: 'UI Review: Trim the controls above the Recipes list',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `The first recipe moves up 112 px (662 px to 550 px). The tag chips stay the biggest block above the list, so MEA-209 matters as much, and the ticket misses Help, design 7's Import paragraph and two behavior questions.`,
		notes: [
			`Tag rows depend on the household: the default dishes have no tags, so the ticket's four rows fit a household with fewer tags than this one. This seeded household's 20 tags take 7 rows (356 px) at 412 px, about half the space between the header and the tab bar. Either way, build with or after MEA-209.`,
			`Also update Help's Recipes text, which names List and Grouped (<code>src/lib/help.ts:85-86</code>), and design 7's Import paragraph (<code>docs/design.md:1597</code>).`,
			`Back behavior: a sort replaces the history entry (<code>+page.svelte:146</code>, <code>docs/design.md:1564</code>), while picking a view adds one (<code>docs/design.md:1579</code>). Say which rule Last made follows now that it's a sort.`,
			`Archived list: it shows Sort (<code>+page.server.ts:43</code>), but the groups cover only active dishes (<code>dishes.ts:834</code>). Say what Last made does there.`,
			`Mockup: Sort offers Name, Rating and Last made; Show archived and "Import from a CSV file" sit after the last recipe.`
		]
	},
	{
		key: 'MEA-287',
		title: "UI Review: Add previous and next day buttons to a dinner's page",
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Going day to day is a good change. Beside the date, though, the links barely fit, long dates wrap, they're under the 44 px tap size, and MEA-303 wants that spot for Move. The Alternative frame puts them on the Week of line, which fixes all four.`,
		notes: [
			`Corrected in the ticket: its example paired "‹ Fri" with "Sat ›", which can't be beside the same date. It now reads "‹ Thu" and "Sat ›" on Friday's page.`,
			`Fit beside the date at 412 px: the date, its calendar button, Today and both links need 379 of 380 px, and only with the gap cut to 8 px. "Wednesday, Dec 16" wraps. At 360 px, 8 of the 11 dates I tried wrap.`,
			`Tap size: the links are 41 x 36 px; design 8 asks for at least 44 px (<code>docs/design.md:2040</code>).`,
			`Conflict: MEA-303 puts a Move button beside the date too.`,
			`Suggestion: "‹ Thu", "Week of Dec 6" and "Sat ›" share the line above the date (Alternative frame). The date row keeps its room, and the links can be full size.`,
			`Leaving with something typed already asks first (<code>+page.svelte:522-544</code>), so plain links to the other days get that for free.`
		]
	},
	{
		key: 'MEA-288',
		title: "UI Review: Save a dinner's servings and note without a Save button",
		verdict: 'Decide first',
		verdictClass: 'decide',
		summary: `One way to save is the right goal, and it retires a lot of unsaved-text handling. Before building, decide what an automatic save does on a dinner someone else just cleared, and how overlapping saves are kept in order.`,
		notes: [
			`Decision: when the dinner was cleared or moved since the page opened, Save plans the date again with what was sent and says so (<code>menu/[date]/+page.server.ts:226-249</code>). That's deliberate with a button. Saving on a pause in typing would bring back a dinner someone just cleared without anyone pressing anything. Say whether automatic saves may do that.`,
			`Add to the criteria: send only the field that changed (the action already keeps the others when they're left out) and send saves one at a time, so a slow save can't overwrite a newer one. Between people, the last save still wins (6.11).`,
			`Behavior change to confirm: Save goes back to the week now (<code>+page.server.ts:250</code>), whose line then says "Saved". Without it, people leave with Week of or MEA-287's day links.`,
			`Text to reword: two messages tell people to press Save (<code>menu/[date]/+page.svelte:98-101</code>, <code>DinnerDetails.svelte:298-299</code>).`,
			`Mockup: servings changed to 6 saves in place and the card says "Saved" (the status style at <code>DinnerDetails.svelte:389</code>); a failed save says "Enter 100 servings or fewer" under the field and keeps the 150 typed.`,
			`Upside: removes the work behind MEA-126, MEA-202, MEA-240 and MEA-256, and all of MEA-127's but typed dish names.`
		]
	},
	{
		key: 'MEA-289',
		title: "UI Review: Show the grocery add bar's amount, unit and store once an item is typed",
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `The add bar drops from 182 px to 78 px until someone types, so 6 list lines show on the first screen instead of 4. The ticket's numbers check out.`,
		notes: [
			`Measured today: the add bar is 182 px (the ticket says about 180). Four lines show fully on the first screen, with a fifth half under the tab bar.`,
			`Mockup: 78 px empty and 130 px once a name is typed. Typing "Milk" filled 1, gallon and Costco through the page's own logic.`,
			`At 320 px: 234 px today against 78 px empty and 182 px typed in the mockup, with the store still under quantity and unit (MEA-138).`,
			`Minor: while someone types, the suggestions cover the new fields until one is picked. That's fine, since picking fills them.`,
			`Design text to update: <code>docs/design.md:1466</code>.`
		]
	},
	{
		key: 'MEA-290',
		title: "UI Review: Move Mark all ordered and Mark all received into each store's heading",
		verdict: 'Do it with one change',
		verdictClass: 'change',
		summary: `Saves 52 px per store group (156 px with three stores). The button has to sit beside the heading's fold control, not inside it.`,
		notes: [
			`Corrected in the ticket: it said "two full-width buttons". They're content-width, side by side, and each shows only when the group has such lines (<code>groceries/+page.svelte:645-668</code>). The row still costs 52 px per group, so the point stands.`,
			`Add to the criteria: the heading is the group's <code>&lt;summary&gt;</code> (<code>+page.svelte:639-642</code>). A button inside it is nested interactive content: a tap on it also folds the group, and screen readers handle it badly. The button belongs beside the summary.`,
			`Mockup: a "Mark all" button styled like More, opening a small menu like More's, with the accessible name "Mark all Costco items". The menu lists only the actions the group has, as the row does now.`,
			`At 320 px, "Trader Joe's" wraps to two lines beside the button. That's acceptable, but worth a criterion.`,
			`MEA-182 (To Do) also renames the Mark all buttons. Build them together or in order.`
		]
	},
	{
		key: 'MEA-291',
		title: 'UI Review: Hide the header, tabs and feedback button in the cooking view',
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `The recipe gets all 839 px instead of 725 px. All nine of Chicken Parmesan's ingredients and the Steps heading fit on the first screen, and a messy thumb can't hit a tab.`,
		notes: [
			`Measured: the page goes from 1,580 px to 1,419 px.`,
			`Design update: design 7 says the header and tabs are on every screen (<code>docs/design.md:1376</code>, <code>:1406</code>, <code>:1439</code>). Those lines need the cooking view as an exception, not only the Cooking view section.`,
			`Where it lands: the layout draws all three for every page (<code>+layout.svelte:49-105</code>), and the scroll padding (<code>app.css:64-65</code>) and the room kept at the end of main (<code>+layout.svelte:221-225</code>) assume them. The focus and scrolling criterion covers this.`,
			`Simpler after MEA-305, which removes the feedback button everywhere.`
		]
	},
	{
		key: 'MEA-292',
		title: 'UI Review: Suggest dinners on an unplanned day',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `A good idea, but as written Ideas pushes the type buttons from 192 px to 1,475 px down, and Forgotten Favorites ranks dishes, so a side such as Coleslaw would be planned as a Main.`,
		notes: [
			`Bug in the plan: Forgotten Favorites ranks dishes, not dinners (<code>reports.ts:21</code>). Here they're BBQ Pulled Pork, Beef Stew, Chicken Noodle Soup, Coleslaw and Dinner Rolls, so "plans it as the Main dish" makes Coleslaw a Main. Limit Ideas to dishes usually planned as a Main.`,
			`Size: with 3 requests, 5 dinners and 5 favorites, Ideas is 1,267 px and the page grows from 1,513 px to 2,357 px. Cap it (for example 3 of each) or use one-line rows, and keep the type buttons on the first screen.`,
			`Requests: they're at the end of the page today. Say whether they move to Ideas or show in both places; one place is clearer.`,
			`Cost: Copy a dinner loads its list only when opened (<code>CopyDinner.svelte:11-16</code>, MEA-102). Ideas loads it for every unplanned date.`,
			`Seeded data: the five most made are Spaghetti, Garlic Bread and Salad (22 times), Pizza (20), Baked Chicken and two sides (16), Hamburgers and Fries (14), and Chicken Parmesan and Salad (14).`
		]
	},
	{
		key: 'MEA-293',
		title: "UI Review: Add a dinner's ingredients to Groceries",
		verdict: 'Decide first',
		verdictClass: 'decide',
		summary: `The ticket says itself that this is a call against 6.8, which hid the pantry check as too much for its value. If it goes ahead, start the boxes unchecked: checked to start puts staples like Olive Oil and Garlic on the list every time.`,
		notes: [
			`Decision: whether a smaller piece of the pantry check fits 6.8.`,
			`Checked to start: with the pantry hidden, Always have can't be set (6.8), so nothing keeps Olive Oil, Garlic and other staples off. Unchecked to start, so people tick what they're missing, matches the ticket's own goal ("the ingredients they're missing").`,
			`Stores: the five items added in the mockup have no usual store, so they land under No store. In a new household that's most items (see MEA-297).`,
			`Duplicates: if MEA-300 ships, typed names like "onion" next to Yellow Onions make the sheet list both, and both go on the list.`,
			`Mockup: the sheet is 548 px; the four items already To Order show "On the list"; the message copies the party list's wording, "Added 5 items to Groceries." (<code>groceries/parties/[id]/+page.svelte:179-182</code>).`
		]
	},
	{
		key: 'MEA-294',
		title: 'UI Review: Line up item names when an item has no image',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Names line up. It costs some density, and the ticket misses that ItemThumb also draws dish photos.`,
		notes: [
			`Scope gap: ItemThumb also shows dish photos on a dinner's page (<code>DinnerDishes.svelte:320</code>; its own comment at <code>ItemThumb.svelte:2-4</code>). As written, dishes without photos would get letter squares too. The ticket should say whether it means items only.`,
			`Density: a line without an image grows from 45 px to 60 px on the list, and a suggestion from 44 px to 48 px. That pulls a little against MEA-289's goal of more lines on the first screen.`,
			`Measured: on the list, names start at x=85 without an image and x=137 with one; all start at 137 in the mockup. In suggestions it's 50 against 90.`,
			`Mockup placeholder: the first letter, bold and muted, on <code>--surface-sunk</code> (the color an image shows while loading), with 8 px corners and hidden from screen readers.`,
			`Design text to update: <code>docs/design.md:1541</code>.`
		]
	},
	{
		key: 'MEA-295',
		title: 'UI Review: Add again from Grocery History',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Buying something again becomes one tap. On a 412 px phone the button squeezes names, so the row layout needs a tweak, and one case is missing.`,
		notes: [
			`Layout: a 99 px "Add again" next to the store leaves names 132 px (94 px beside "Trader Joe's"). 8 of 18 lines wrap, and "Bananas 1 / bunch" splits the amount from its unit. Suggest putting the store under the name, or keeping the amount and unit together.`,
			`Missing case: a line received at a store that's since been archived. The add bar refuses archived stores (<code>stores.ts:34</code> via <code>needs.ts:276-284</code>), so say what Add again does then, for example add it with no store.`,
			`Mockup: a plain-text "Add again" (the party list's add style), then "Added" in the style of the Menu's "Saved". The list and search stay put.`
		]
	},
	{
		key: 'MEA-296',
		title: 'UI Review: Put Add to Groceries beside each party list thing',
		verdict: 'Do it with one change',
		verdictClass: 'change',
		summary: `Rows go from 85-100 px to 45-60 px, and the list from 805 px to 485 px. The full "Add to Groceries" label doesn't fit at the end of a row, so the visible label must be shorter.`,
		notes: [
			`"Add to Groceries" is 151 px wide; at the end of a row even "Salsa 2 jar" wraps at 412 px. The mockup shows "Add" and keeps the accessible name "Add to Groceries: Napkins".`,
			`Concern: "Add" is also the label of the party list's own add button just above (<code>parties/[id]/+page.svelte:229</code>), which adds to the party list, not Groceries. Pick a visible label that can't be confused with it, and write it into the ticket.`,
			`At 320 px nothing overlaps; most names wrap to two lines, and Tortilla Chips to three.`,
			`Design 7 (Party list) doesn't describe where the button sits (<code>docs/design.md:1390</code>); only the CSS comment at <code>:518</code> does. The design criterion may be moot.`,
			`The round feedback button covers the end of a row, which is where this button would sit. MEA-305 removes it.`
		]
	},
	{
		key: 'MEA-297',
		title: 'UI Review: Shorten the Items list',
		verdict: 'Decide first',
		verdictClass: 'decide',
		summary: `As written it saves 89 px of 22,320 px: the 48 px image, not the store line, sets each row's height. The length comes from the 288 standard items, so the real call is how to show those.`,
		notes: [
			`Claim checked: 272 of 298 rows say "No store yet". The mockup does exactly what the criteria say, and the page only goes from 22,320 px to 22,231 px, because the image sets the row height (<code>items/+page.svelte:107</code>).`,
			`Even 44 px rows would leave the page about 19,000 px.`,
			`Options: list only the items the household has used, with search finding the rest; or fold the unused standard items under one heading. Either changes design 7 (Items) and touches 6.13.`,
			`Keep the new intro either way: today's sentence is wrong.`,
			`Small: a row's aside reads "Kroger · last bought ... at Kroger", naming the store twice.`
		]
	},
	{
		key: 'MEA-298',
		title: "UI Review: Mark recipes that have details instead of those that don't",
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `Accurate: 76 of 85 cards (89%) say "No recipe" today. A "Recipe" badge on the other 9 makes them stand out.`,
		notes: [
			`Also update Help's Recipes text (<code>src/lib/help.ts:87</code>) and design 6.12 and 6.18, which name the label (<code>docs/design.md:932</code>, <code>:1321</code>). The ticket lists only 2.1.1 and 7.`,
			`Consider the accent badge style, so "Recipe" reads as a highlight rather than a muted note.`
		]
	},
	{
		key: 'MEA-299',
		title: 'UI Review: Keep Save and Cancel on screen in the recipe editor',
		verdict: 'Do it, after MEA-305',
		verdictClass: 'go',
		summary: `Save is 3,793 px down a 3,973 px page today; the pinned bar is 69 px. The round feedback button sits where the bar goes, so build MEA-305 first.`,
		notes: [
			`Claim checked: ingredient rows are 157 px and Save starts at 3,793 px (the ticket says about 3,800).`,
			`The feedback button sits right where the bar goes (<code>Feedback.svelte:155-160</code>). Build MEA-305 first, or the bar has to make room for it.`,
			`Scroll padding: the bottom padding is 128 px (<code>app.css:60-66</code>). With the bar, fields need about 137 px and a failed Save's messages about 167 px. The second criterion covers this; the numbers help.`,
			`Still needed with MEA-300: Save would still be about 2,446 px down.`
		]
	},
	{
		key: 'MEA-300',
		title: "UI Review: Type a recipe's ingredients in one text box",
		verdict: 'Decide first',
		verdictClass: 'decide',
		summary: `The Ingredients card shrinks from 1,792 px to 446 px. The ticket names the trade-off for you (no suggestions, so duplicate items). It should also point to the code that reads "#" headings and say how plural units are read.`,
		notes: [
			`Measured: the editor goes from 3,973 px to 2,626 px.`,
			`Missing from Where: "#" headings are read by the CSV import on the server (<code>src/lib/server/recipe-import.ts:135-137</code>), not by <code>src/lib/ingredient-text.ts</code>, so that reading has to move into shared code.`,
			`Units must be typed as stored: "cloves" isn't read as the unit "clove" (<code>ingredient-text.ts:11-31</code>, <code>units.ts:81</code>), so "2 cloves garlic" makes an item named "cloves garlic". The row editor's unit list prevents that today; the ticket should accept plurals.`,
			`Round trip: to read back the same, the box needs a bare "#" for an unnamed section (<code>recipe-form.ts:124-127</code>) and amounts written out in full (<code>:110-113</code>).`,
			`Messages: today's is "Ingredient 4 needs an item" (<code>recipe-form.ts:380</code>); the ticket's "Line 4: '2 cups' needs an item." fits that.`,
			`Duplicates spread: an "onion" item beside Yellow Onions shows up in Groceries and in MEA-293's sheet.`
		]
	},
	{
		key: 'MEA-301',
		title: 'UI Review: Say 1 Egg, not 1 Eggs, in recipe amounts',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Reads better, but the criteria as written would also change "1 cup Bread Crumbs". Limit it to counts with no unit, and apply it after scaling.`,
		notes: [
			`Narrow the rule: only amounts with no unit. "1 cup Bread Crumbs" is right as it is, and the mockup leaves it.`,
			`Use the amount shown after scaling: Spaghetti at 4 of its 6 servings shows "2/3 Yellow Onions", Chili at 4 of 8 shows "1 Kidney Beans", and Chicken Parmesan at 2 servings shows "1 Chicken Breasts".`,
			`The singular list has to be curated: "1 Kidney Bean" is wrong, so some plurals stay.`,
			`One component draws amounts for the recipe page, print and the cooking view (<code>IngredientList.svelte:37</code>); the admin AI proposal page writes them too (<code>ai/operations.ts:558</code>).`
		]
	},
	{
		key: 'MEA-302',
		title: "UI Review: Simplify the Menu's Requests",
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `The Requests card goes from 617 px to 433 px. One small addition: where focus goes when a sheet or the actions menu closes.`,
		notes: [
			`Claim checked: Request a dish and Request a restaurant need 357 px of the 346 px there is, so they wrap on any screen under about 423 px.`,
			`Add to the criteria: focus goes back to the button that opened the sheet or menu, as it does now (<code>EditRequest.svelte:37-39</code>, <code>:62</code>, <code>menu/+page.svelte:191</code>).`,
			`MEA-54 becomes unnecessary, as the ticket says. Close it when this ships.`,
			`Cost: one more tap for each request action.`
		]
	},
	{
		key: 'MEA-303',
		title: "UI Review: Label Move and group a dinner's less-used actions",
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `A labeled Move is clearer. "More" would clash with the header's More, the button beside the date conflicts with MEA-287, and the background was partly wrong (now corrected in the ticket).`,
		notes: [
			`Corrected in the ticket: it said Add to party list and Clear each take a full-width row. Add to party list shares a row with Copy a dinner (<code>DinnerEditor.svelte:306-312</code>, <code>:381-385</code>); only Clear has its own row (85 px).`,
			`Name: the header already has More. The mockup uses "More actions".`,
			`Eating out and Leftovers dinners don't offer Add to party list (<code>DinnerEditor.svelte:309</code>), so the menu would hold only Clear. Say whether Clear shows as its own button then.`,
			`Conflict: MEA-287 also wants the date row. With MEA-287's day links on the Week of line, Move fits beside the date.`
		]
	},
	{
		key: 'MEA-304',
		title: "UI Review: Fold older releases on What's new",
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `The page goes from 20,725 px to 4,490 px with the older releases folded.`,
		notes: [
			`1.22 alone is 2,753 px, so the first screen looks the same; the gain is everything after it.`,
			`Folds start closed on each visit, which matches the ticket.`
		]
	},
	{
		key: 'MEA-305',
		title: 'UI Review: Move Send feedback into the Help sheet',
		verdict: 'Decide first (I recommend yes)',
		verdictClass: 'decide',
		summary: `Removing the round button clears Print and every row it covers mid-scroll. The cost is fewer feedback messages, which have driven a lot of the backlog. I'd accept it, but the ticket misses several things that depend on the button.`,
		notes: [
			`Claim checked: mid-scroll, the button covers the right 48 px of Print on Chicken Parmesan.`,
			`Trade-off: feedback sent with the button led to tickets such as MEA-250, MEA-270 and MEA-278. Behind Help it will be sent less often. Help is on every screen, so I'd still do it.`,
			`Missing from the ticket: the refresh pill sits level with the button and uses its size (<code>src/routes/+layout.svelte:71-79</code>, design 6.11 at <code>docs/design.md:902</code>); the privacy page describes "the feedback button" (<code>src/routes/privacy/+page.svelte:60</code>); and browser tests use it (<code>tour.e2e.ts:11</code>, <code>feedback.e2e.ts:20</code>, <code>groceries.e2e.ts:1171</code>, <code>menu.e2e.ts:1777</code>).`,
			`Help sheets are already near full height (Dinner 728 of 738 px, Import 720), so with Send feedback at the end some will scroll.`,
			`Build it first: MEA-291, MEA-295, MEA-296 and MEA-299 each work around the button today. MEA-307 also edits the tour.`
		]
	},
	{
		key: 'MEA-306',
		title: 'UI Review: Drop the household name from the header',
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `The header keeps Meals, Help and More. With a typical family name it's already cut off at 412 px ("The Martinez-He…").`,
		notes: [
			`Design 7 doesn't mention the name in the header (<code>docs/design.md:1376-1379</code>), so nothing there needs removing.`,
			`The name still shows on Household and still goes into feedback tickets (design 7, Feedback).`
		]
	},
	{
		key: 'MEA-307',
		title: "UI Review: Name Reports in the tour's More step",
		verdict: 'Do it as written',
		verdictClass: 'go',
		summary: `A one-line text fix. The ticket is accurate (<code>Tour.svelte:15</code>), and the new list follows More's order.`,
		notes: [`MEA-305 also edits the tour (it drops the Send feedback step). Build this first or fold it into MEA-305.`]
	},
	{
		key: 'MEA-308',
		title: 'UI Review: Prefill servings and show readable time zones on setup',
		verdict: 'Do it with changes',
		verdictClass: 'change',
		summary: `Prefilling 4 servings is simple. Readable zone names from the browser's own data have rough edges, so the ticket needs a rule for building the labels.`,
		notes: [
			`The browser's own zone is already selected to start (<code>TimeZoneSelect.svelte:7-12</code>), so most people never open the list. The labels matter most on Household.`,
			`Intl's names are uneven: old city names (Calcutta, Kiev, Saigon), Etc zones whose sign reads backwards ("GMT+5" is GMT-05:00), "Central Standard Time" where "Central Time" is wanted, sub-zones such as "Knox (Central Time)", and London as "United Kingdom Time".`,
			`Order: sorted by IANA name, the labels restart at A for each region and look unsorted. Sort by label, or group by region.`,
			`Node and Chromium name 3 zones differently, so build labels in one place, server or browser.`,
			`The extra option for a saved zone missing from the list (<code>TimeZoneSelect.svelte:21-23</code>) could repeat a label. Show the IANA name where two labels match.`
		]
	}
];
