import { shoot, db, dishId, done } from '../harness.mjs';
import { exactAmount, parseAmount } from '/home/user/meals/src/lib/amounts.ts';
import { splitIngredient } from '/home/user/meals/src/lib/ingredient-text.ts';
import { normalizeName } from '/home/user/meals/src/lib/text.ts';
import { normalizeUnit, unitLabel } from '/home/user/meals/src/lib/units.ts';

// The box's text, made from Chicken Parmesan's saved ingredients: a "# Heading" line where each
// section starts, as Import recipes reads a heading (src/lib/server/recipe-import.ts:136), then
// each ingredient as the recipe page writes it, "1 1/2 cups Mozzarella Cheese, shredded": the
// amount as the editor shows it, the unit as the recipe page shows it, the item, and ", " and the
// prep note. Each line is checked to read back as the same heading or ingredient with the app's
// own parser (src/lib/ingredient-text.ts), as Import recipes reads it, normalizing it first.
const parm = dishId('Chicken Parmesan');
const saved = db
	.prepare(
		`select di.section, di.amount, di.unit, i.name as item, di.prep_note as prepNote
		from dish_ingredients di join items i on i.id = di.item_id
		where di.dish_id = ? order by di.position`
	)
	.all(parm);

/** What Import recipes makes of one line: a heading, or an ingredient's parts as it saves them. */
function readBack(line) {
	const entry = normalizeName(line);
	if (entry.startsWith('#')) return { heading: normalizeName(entry.slice(1)) };
	const parts = splitIngredient(entry);
	return {
		amount: parts.amount === '' ? null : parseAmount(parts.amount),
		unit: normalizeUnit(parts.unit),
		item: parts.item,
		prepNote: parts.prepNote === '' ? null : parts.prepNote
	};
}

const lines = [];
let section = null;
for (const row of saved) {
	if (row.section !== section) {
		const heading = `# ${row.section ?? ''}`.trim();
		if (readBack(heading).heading !== (row.section ?? '')) throw new Error(`${heading} misreads`);
		lines.push(heading);
		section = row.section;
	}
	const amount = row.amount === null ? '' : exactAmount(row.amount).text;
	const unit = row.unit === null ? '' : unitLabel(row.unit, row.amount);
	const line = [amount, unit, row.item].filter((part) => part !== '').join(' ');
	const written = row.prepNote ? `${line}, ${row.prepNote}` : line;
	const read = readBack(written);
	const { section: _, ...expected } = row;
	if (JSON.stringify(read) !== JSON.stringify(expected)) {
		throw new Error(`"${written}" reads back as ${JSON.stringify(read)}, not ${JSON.stringify(expected)}`);
	}
	lines.push(written);
}

// A failed Save: line 4's item erased, leaving "1 cup", which reads as an amount and a unit with no
// item. Import recipes names a line by its text, "'2 cups' needs an item." (recipe-import.ts:158,
// recipe-form.ts:380); here it starts with its line number.
const BAD_LINE = 3;
const badLines = lines.with(BAD_LINE, lines[BAD_LINE].replace(/ Bread Crumbs$/, ''));
if (readBack(badLines[BAD_LINE]).item !== '') throw new Error('line 4 should have no item');
const PROBLEM = `Line ${BAD_LINE + 1}: '${badLines[BAD_LINE]}' needs an item.`;
console.log(lines.join('\n'), '\n--', PROBLEM);

// The Ingredients card's top 12 px under the header (it starts 1,171 px down).
const toIngredients = (page) => page.evaluate(() => scrollTo(0, 1102));

// After: the Ingredients card keeps its heading; under it, a hint like Steps' "One step per line."
// (its own paragraph, cloned, so it brings its style) and one text box in place of the rows, the
// hint and Add ingredient and Add section. The box is 12 rows, so a typical recipe's ingredients
// show without scrolling inside it (Steps has 8).
const oneBox = (page, text, problem) =>
	page.evaluate(
		({ text, problem }) => {
			const card = document.querySelector('section[aria-labelledby="ingredients-heading"]');
			const help = document.getElementById('steps-help').cloneNode(true);
			help.id = 'ingredients-help';
			help.textContent =
				'One ingredient per line, like 1 1/2 cups flour, sifted. A line like # Sauce starts a section.';
			const box = document.createElement('textarea');
			box.id = 'ingredients';
			box.name = 'ingredients';
			box.rows = 12;
			box.maxLength = 10000;
			box.setAttribute('aria-labelledby', 'ingredients-heading');
			box.setAttribute('aria-describedby', 'ingredients-help');
			box.value = text;
			card.replaceChildren(card.querySelector('#ingredients-heading'), help, box);
			if (!problem) return;
			// As a failed Save shows a field's problem (MEA-207): under the field, outlined in red,
			// described by it, and focused.
			const message = document.createElement('p');
			message.className = 'error field-problem';
			message.id = 'ingredients-problem';
			message.textContent = problem;
			box.after(message);
			box.setAttribute('aria-invalid', 'true');
			box.setAttribute('aria-describedby', 'ingredients-help ingredients-problem');
			box.focus();
		},
		{ text, problem }
	);

await shoot({
	ticket: 'MEA-300',
	title: "UI Review: Type a recipe's ingredients in one text box",
	path: '/recipes/17/edit',
	before: [{ caption: 'Ingredients as rows of four fields, 157 px each', prepare: toIngredients }],
	after: [
		{
			caption: 'One box, one ingredient per line, # for sections',
			prepare: async (page) => {
				await toIngredients(page);
				await oneBox(page, lines.join('\n'));
			}
		},
		{
			caption: "Failed Save: line 4's item erased, its problem under the box",
			prepare: async (page) => {
				await toIngredients(page);
				await oneBox(page, badLines.join('\n'), PROBLEM);
			}
		}
	]
});
await done();
