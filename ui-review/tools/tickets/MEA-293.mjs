import { shoot, css, done, db } from '../harness.mjs';
// Friday, Dec 11: Chicken Parmesan, Salad and Garlic Bread. Only Chicken Parmesan has
// ingredients, so the sheet lists its 9 items once each, in its recipe's order, with its
// recipe's amounts at the dinner's 4 servings as the recipe page shows them. Items with a To Order
// or Ordered line (read from the database, read-only) show "On the list", unchecked and
// disabled. The new button goes in the dinner's actions with Copy a dinner and Add to party list,
// across their row. The sheet is Add to party list's sheet with its contents replaced, and its
// lines are the recipe import review's checkbox lines (.choice in recipes/[id]/edit). The message
// after Add uses the party list page's "Added 3 items to Groceries." wording, where Add to party
// list says what it added.
const DATE = '2026-12-11';
const dishes = db.prepare(`
	select di.id, di.name from dinner_dishes dd
	join dinners d on d.id = dd.dinner_id join dishes di on di.id = dd.dish_id
	where d.date = ? order by case dd.role when 'main' then 0 when 'side' then 1 when 'dessert' then 2 else 3 end, dd.id
`).all(DATE);
const servings = db.prepare('select servings from dinners where date = ?').pluck().get(DATE);
const onList = db.prepare(`
	select distinct i.name from grocery_needs g join items i on i.id = g.item_id
	where g.status in ('to_order', 'ordered')
`).pluck().all();

const STYLE = `
	.actions .ingredients, .actions .added-groceries { grid-column: 1 / -1; }
	.actions .added-groceries { margin: 0.25rem 0 0; }
	/* As the recipe import review's lines: a whole line to tap, the box first. */
	.groceries-pick .list > li { padding: 0; }
	.groceries-pick .choice { display: flex; align-items: flex-start; gap: 0.5rem; min-height: var(--tap);
		padding: 0.5rem 0; margin: 0; font-weight: inherit; cursor: pointer; }
	.groceries-pick .choice input { flex: none; width: 1.25rem; height: 1.25rem; min-height: 0;
		margin: 0.15rem 0 0; padding: 0; accent-color: var(--accent); }
	.groceries-pick .choice .badge { margin: 0.15rem 0 0 auto; }
	.groceries-pick .on-list { color: var(--muted); cursor: default; }
	.groceries-pick .row { margin-top: 1rem; }
`;

/** Each item once, across the dinner's dishes, with its amount as the recipe page shows it. */
const ingredients = (page) =>
	page.evaluate(async ({ dishes, servings }) => {
		const items = new Map();
		for (const dish of dishes) {
			const html = await (await fetch(`/recipes/${dish.id}?servings=${servings}`)).text();
			const doc = new DOMParser().parseFromString(html, 'text/html');
			const section = [...doc.querySelectorAll('main section.card')].find((s) => s.querySelector('h2')?.textContent.trim() === 'Ingredients');
			for (const li of section?.querySelectorAll('li') ?? []) {
				const amount = li.querySelector('strong')?.textContent.trim() ?? '';
				const name = [...li.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
				const seen = items.get(name);
				items.set(name, seen ? { name, amount: [seen.amount, amount].filter(Boolean).join(' + ') } : { name, amount });
			}
		}
		return [...items.values()];
	}, { dishes, servings });

/** The details card just under the header, so the actions show, the same in every frame. */
const toActions = (page) =>
	page.evaluate(() => {
		document.activeElement?.blur();
		const card = document.querySelector('form[action="?/details"]');
		const header = document.querySelector('header').getBoundingClientRect().bottom;
		window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - header - 12);
	});

const addButton = async (page, message) => {
	await css(page, STYLE);
	await page.evaluate((message) => {
		const actions = document.querySelector('.actions');
		actions.append(Object.assign(document.createElement('button'), { type: 'button', className: 'ingredients', textContent: 'Add ingredients to Groceries' }));
		if (message) {
			const p = Object.assign(document.createElement('p'), { className: 'added-groceries', textContent: message });
			p.setAttribute('role', 'status');
			actions.append(p);
		}
	}, message);
};

const openSheet = async (page) => {
	const items = await ingredients(page);
	await page.getByRole('button', { name: 'Add to party list' }).click();
	await page.locator('dialog[open]').waitFor();
	await page.evaluate(({ items, onList }) => {
		const content = document.querySelector('dialog[open] .content');
		const head = content.querySelector('.head');
		head.querySelector('h2').textContent = 'Add ingredients to Groceries';
		for (const node of [...content.childNodes]) if (node !== head) node.remove();
		const wrap = Object.assign(document.createElement('div'), { className: 'groceries-pick' });
		const ul = Object.assign(document.createElement('ul'), { className: 'list' });
		for (const { amount, name } of items) {
			const on = onList.includes(name);
			const li = document.createElement('li');
			const label = Object.assign(document.createElement('label'), { className: on ? 'choice on-list' : 'choice' });
			const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !on, disabled: on });
			const text = document.createElement('span');
			if (amount) text.append(Object.assign(document.createElement('strong'), { textContent: amount }), ' ');
			text.append(name);
			label.append(box, text);
			if (on) label.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: 'On the list' }));
			li.append(label);
			ul.append(li);
		}
		const row = Object.assign(document.createElement('div'), { className: 'row' });
		row.innerHTML = '<button type="button" class="primary">Add</button><button type="button">Cancel</button>';
		wrap.append(ul, row);
		content.append(wrap);
		document.activeElement?.blur();
	}, { items, onList });
};

await shoot({
	ticket: 'MEA-293',
	title: "UI Review: Add a dinner's ingredients to Groceries",
	path: `/menu/${DATE}`,
	before: [{ caption: "Nothing puts the dinner's ingredients on Groceries", prepare: toActions }],
	after: [
		{
			caption: 'Add ingredients to Groceries with the dinner\'s actions',
			prepare: async (page) => { await addButton(page); await toActions(page); }
		},
		{
			caption: 'Each item once, checked; the 4 already To Order show On the list',
			prepare: async (page) => { await addButton(page); await toActions(page); await openSheet(page); }
		},
		{
			caption: 'After Add: the sheet closes and says how many it added',
			prepare: async (page) => { await addButton(page, 'Added 5 items to Groceries.'); await toActions(page); }
		}
	]
});
await done();
