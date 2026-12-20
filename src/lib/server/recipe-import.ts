import { parseCsv } from '../csv.ts';
import { splitIngredient } from '../ingredient-text.ts';
import {
	foldCase,
	IMPORT_MAX_LENGTH,
	joinAnd,
	NORMALIZE_MAX_LENGTH,
	normalizeName
} from '../text.ts';
import {
	dishesByName,
	dishInputs,
	importDishes,
	type DishInput,
	type DishName,
	type ImportedDish
} from './data/dishes.ts';
import { getHousehold } from './data/households.ts';
import { itemsByName, type Item } from './data/items.ts';
import { transaction } from './db/index.ts';
import { nameField } from './forms.ts';
import { readRows, recipeDetailFields, type RecipeRow } from './recipe-form.ts';
import { assignStandardImages } from './standard-images.ts';

// Import recipes (design 7): a CSV file with one recipe per row, checked as the recipe editor
// checks a recipe, then added all together or not at all.

/** The template's header row, in order. Each names a field of the recipe editor. */
export const RECIPE_COLUMNS = [
	'Recipe',
	'Servings',
	'Prep (min)',
	'Cook (min)',
	'Tags',
	'Ingredients',
	'Steps',
	'Notes',
	'Source',
	'Calories',
	'Protein (g)',
	'Carbs (g)',
	'Fat (g)'
] as const;

type Column = (typeof RECIPE_COLUMNS)[number];

/**
 * The template: just the header row. It starts with a UTF-8 byte order mark, so Excel opens it
 * as CSV UTF-8 and saves it that way, keeping é, ° and ½ (design 7; MEA-71).
 */
export function templateCsv(): string {
	return `\uFEFF${RECIPE_COLUMNS.join(',')}\r\n`;
}

// Big enough for the most recipes one file holds, and well under the app's upload limit.
const MAX_FILE_BYTES = 1_000_000;

// A file must be UTF-8, as CSV UTF-8 saves it. Another encoding isn't guessed, since a wrong guess
// garbles é, ° and ½ without a word (design 7; MEA-71).
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** The file's text, or null when it isn't UTF-8. */
function utf8Text(bytes: ArrayBuffer): string | null {
	try {
		return utf8.decode(bytes);
	} catch (error) {
		// What decode throws for bytes that aren't UTF-8.
		if (error instanceof TypeError) return null;
		throw error;
	}
}

// Cells are normalized as they're read, so a cell longer than normalizing takes is refused unread
// (text.ts). The steps, the editor's longest field, fit in one.
const CELL_TOO_LONG = `keep each cell under ${NORMALIZE_MAX_LENGTH} characters.`;

// The header and the cells read from each row count toward the most one import reads (text.ts),
// so many long cells can't add up to seconds. The row where they pass it, and the rows below it,
// aren't read (design 7; MEA-234).
const FILE_TOO_LONG = 'the file is too long to import at once. Split it into smaller files.';

// The most recipes one file holds, one per row, not counting blank rows. Reading, checking and
// saving each takes a little time, during which the app serves no other household, so the row
// past this, and the rows below it, aren't read (design 7; MEA-89).
const MAX_ROWS = 1_000;
const TOO_MANY_ROWS = `the file has more than ${MAX_ROWS} recipes. Split it into smaller files.`;

function isTooLong(cell: string): boolean {
	return cell.length > NORMALIZE_MAX_LENGTH;
}

/** The characters in the cells, all together. */
function length(cells: string[]): number {
	return cells.reduce((sum, cell) => sum + cell.length, 0);
}

/** A problem with the file, on its row as a spreadsheet numbers it (the header is row 1). */
type Problem = { row: number; text: string };

type FileRecipe = { row: number; data: DishInput };

export type DuplicateChoice = 'skip' | 'replace' | 'rename';

/** A recipe in the file whose name is already in Recipes, with what to do about it. */
export type Duplicate = {
	row: number;
	name: string;
	archived: boolean;
	choice: DuplicateChoice;
	/** The name typed for Rename. */
	rename: string;
};

export type ImportResult =
	| { kind: 'imported'; imported: number; replaced: number; skipped: number; ignored: string[] }
	| { kind: 'problems'; problems: string[] }
	/** The file has no problems, and these choices are still to make or fix. */
	| { kind: 'duplicates'; duplicates: Duplicate[]; problems: string[] };

/**
 * Several entries in one cell, each on its own line or separated by | (design 7; MEA-73). Blank
 * entries are left out.
 */
function entries(cell: string): string[] {
	return cell
		.split(/[|\r\n]/)
		.map((entry) => normalizeName(entry))
		.filter((entry) => entry !== '');
}

/** "Row 7: enter an amount like 1 1/2." from the editor's "Enter an amount like 1 1/2". */
function sentence(text: string): string {
	return `${text.charAt(0).toLowerCase()}${text.slice(1)}.`;
}

/** An entry of the Ingredients cell as an editor row. "# Batter" is a section heading. */
function ingredientRow(entry: string): RecipeRow {
	if (entry.startsWith('#')) return { kind: 'section', heading: entry.slice(1) };
	return { kind: 'ingredient', ...splitIngredient(entry) };
}

/** One row of the file as a recipe, or its first problem, in the order of the editor. */
function readRecipe(cell: (column: Column) => string, defaultServings: number): DishInput | string {
	const details = recipeDetailFields.safeParse({
		name: cell('Recipe'),
		// A blank Servings is the household's usual servings, as a new recipe starts at (design 7).
		servings: cell('Servings').trim() || String(defaultServings),
		prepMinutes: cell('Prep (min)'),
		cookMinutes: cell('Cook (min)'),
		tags: cell('Tags'),
		steps: entries(cell('Steps')).join('\n'),
		notes: cell('Notes'),
		source: cell('Source'),
		calories: cell('Calories'),
		proteinG: cell('Protein (g)'),
		carbsG: cell('Carbs (g)'),
		fatG: cell('Fat (g)')
	});
	if (!details.success) return sentence(details.error.issues[0]?.message ?? 'Check this row');
	const read = readRows(
		entries(cell('Ingredients')).map((entry) => ({ row: ingredientRow(entry), label: `'${entry}'` }))
	);
	if ('problems' in read) return sentence(read.problems[0]?.message ?? 'Check this row');
	return { ...details.data, ingredients: read.ingredients };
}

/**
 * What Replace saves over a recipe already in Recipes: the file's details for each column the
 * file has, a blank cell clearing its detail, and the recipe's own for each column it doesn't
 * have, so a file of only Recipe and Ingredients keeps the notes. The name stays as it is in
 * Recipes (design 7; MEA-204).
 */
function replacement(file: DishInput, dish: DishInput, columns: ReadonlySet<Column>): DishInput {
	const has = (column: Column) => columns.has(column);
	return {
		name: dish.name,
		servings: has('Servings') ? file.servings : dish.servings,
		prepMinutes: has('Prep (min)') ? file.prepMinutes : dish.prepMinutes,
		cookMinutes: has('Cook (min)') ? file.cookMinutes : dish.cookMinutes,
		tags: has('Tags') ? file.tags : dish.tags,
		ingredients: has('Ingredients') ? file.ingredients : dish.ingredients,
		steps: has('Steps') ? file.steps : dish.steps,
		notes: has('Notes') ? file.notes : dish.notes,
		source: has('Source') ? file.source : dish.source,
		calories: has('Calories') ? file.calories : dish.calories,
		proteinG: has('Protein (g)') ? file.proteinG : dish.proteinG,
		carbsG: has('Carbs (g)') ? file.carbsG : dish.carbsG,
		fatG: has('Fat (g)') ? file.fatG : dish.fatG
	};
}

/**
 * The file's recipes, the columns it has and the problems with it. Columns are matched by name
 * ignoring case, in any order; only Recipe is needed, and the names of columns that aren't recipe
 * fields are returned as `ignored`. A missing column reads as empty. Blank rows are left out. A
 * quote the file never closes is the only problem listed, since its cell holds the rest of the
 * file (design 7). Reading stops at the row where the cells read pass IMPORT_MAX_LENGTH
 * (FILE_TOO_LONG), or the rows pass MAX_ROWS (TOO_MANY_ROWS).
 */
function readFile(
	text: string,
	defaultServings: number
): {
	recipes: FileRecipe[];
	columns: ReadonlySet<Column>;
	problems: Problem[];
	ignored: string[];
} {
	const csv = parseCsv(text);
	if (csv.kind === 'unclosed-quote') {
		const problem = { row: csv.row, text: "a cell starts with a quote that isn't closed." };
		return { recipes: [], columns: new Set(), problems: [problem], ignored: [] };
	}
	const [header = [], ...rows] = csv.rows;
	const problems: Problem[] = [];
	const ignored: string[] = [];
	if (header.some(isTooLong)) {
		problems.push({ row: 1, text: CELL_TOO_LONG });
		return { recipes: [], columns: new Set(), problems, ignored };
	}
	// Characters still to read, of the most one import reads.
	let left = IMPORT_MAX_LENGTH - length(header);
	if (left < 0) {
		problems.push({ row: 1, text: FILE_TOO_LONG });
		return { recipes: [], columns: new Set(), problems, ignored };
	}
	const columns = new Map<Column, number>();
	// Columns already listed as there more than once. A column is listed once, however many
	// times it's there (design 7; MEA-153).
	const repeated = new Set<Column>();
	header.forEach((cell, index) => {
		const name = normalizeName(cell);
		const column = RECIPE_COLUMNS.find((known) => foldCase(known) === foldCase(name));
		if (column === undefined) {
			if (name !== '') ignored.push(name);
		} else if (columns.has(column)) {
			if (!repeated.has(column)) {
				repeated.add(column);
				problems.push({
					row: 1,
					text: `${column} is there more than once. Keep one ${column} column.`
				});
			}
		} else {
			columns.set(column, index);
		}
	});
	if (!columns.has('Recipe')) {
		problems.push({ row: 1, text: 'add a Recipe column with the name of each recipe.' });
		return { recipes: [], columns: new Set(columns.keys()), problems, ignored };
	}

	const recipes: FileRecipe[] = [];
	const rowsByName = new Map<string, number>();
	// Rows that aren't blank, of the most one file holds.
	let counted = 0;
	for (const [index, cells] of rows.entries()) {
		const row = index + 2;
		if (cells.every((cell) => cell.trim() === '')) continue;
		counted += 1;
		if (counted > MAX_ROWS) {
			problems.push({ row, text: TOO_MANY_ROWS });
			break;
		}
		const cell = (column: Column) => {
			const at = columns.get(column);
			return at === undefined ? '' : (cells[at] ?? '');
		};
		const recipeCells = RECIPE_COLUMNS.map(cell);
		// A row with a cell too long to normalize is refused unread, so it doesn't count.
		if (recipeCells.some(isTooLong)) {
			problems.push({ row, text: CELL_TOO_LONG });
			continue;
		}
		left -= length(recipeCells);
		if (left < 0) {
			problems.push({ row, text: FILE_TOO_LONG });
			break;
		}
		const data = readRecipe(cell, defaultServings);
		if (typeof data === 'string') {
			problems.push({ row, text: data });
			continue;
		}
		const key = foldCase(data.name);
		const first = rowsByName.get(key);
		if (first !== undefined) {
			problems.push({ row, text: `${data.name} is also on row ${first}.` });
			continue;
		}
		rowsByName.set(key, row);
		recipes.push({ row, data });
	}
	if (recipes.length === 0 && problems.length === 0) {
		problems.push({ row: 1, text: 'add a row under the header for each recipe.' });
	}
	return { recipes, columns: new Set(columns.keys()), problems, ignored };
}

/**
 * The archived items the recipe names, each once, as problems. Importing doesn't restore them.
 * `items` is the household's items by name (itemsByName).
 */
function archivedItemProblems(items: Map<string, Item>, recipe: FileRecipe): Problem[] {
	const problems: Problem[] = [];
	const seen = new Set<number>();
	for (const ingredient of recipe.data.ingredients) {
		const item = items.get(foldCase(ingredient.itemName));
		if (item && item.archivedAt !== null && !seen.has(item.id)) {
			seen.add(item.id);
			problems.push({
				row: recipe.row,
				text: `${item.name} is archived. Restore it on Items first.`
			});
		}
	}
	return problems;
}

function formatProblems(problems: Problem[]): string[] {
	return problems
		.toSorted((a, b) => a.row - b.row)
		.map((problem) => `Row ${problem.row}: ${problem.text}`);
}

/** The choice sent for a duplicate's row, or null before the person has made one. */
function sentChoice(formData: FormData, row: number): DuplicateChoice | null {
	const choice = formData.get(`choice-${row}`);
	return choice === 'skip' || choice === 'replace' || choice === 'rename' ? choice : null;
}

const renameField = nameField(80, 'a new name');

/**
 * Problems with the names typed for Rename. Each must be new to Recipes and to the file.
 * `dishes` is the household's recipes by name (dishesByName).
 */
function renameProblems(
	dishes: Map<string, DishName>,
	recipes: FileRecipe[],
	duplicates: Duplicate[]
): Problem[] {
	const problems: Problem[] = [];
	const rowsByName = new Map(recipes.map((recipe) => [foldCase(recipe.data.name), recipe.row]));
	for (const duplicate of duplicates) {
		if (duplicate.choice !== 'rename') continue;
		const name = renameField.safeParse(duplicate.rename);
		if (!name.success) {
			const message = name.error.issues[0]?.message ?? 'Enter a new name';
			problems.push({ row: duplicate.row, text: sentence(message) });
			continue;
		}
		const key = foldCase(name.data);
		const other = rowsByName.get(key);
		if (other !== undefined) {
			problems.push({ row: duplicate.row, text: `${name.data} is also on row ${other}.` });
		} else if (dishes.has(key)) {
			problems.push({ row: duplicate.row, text: `a recipe is already called ${name.data}.` });
		} else {
			rowsByName.set(key, duplicate.row);
		}
	}
	return problems;
}

/**
 * Imports the UTF-8 CSV file in the form's `file` field. Nothing is imported while the file has a
 * problem. Recipes whose names are already in Recipes, archived ones included, are returned
 * as duplicates until the form has a choice for each, sent as `choice-<row>` (skip, replace or
 * rename) and `rename-<row>` (the new name). The file is read first, and then its names are
 * checked against the household's recipes and items, and its recipes saved, in one transaction,
 * so those can't change in between.
 */
export async function importRecipeFile(
	householdId: number,
	formData: FormData,
	now: number
): Promise<ImportResult> {
	const file = formData.get('file');
	if (!(file instanceof File) || file.size === 0) {
		return { kind: 'problems', problems: ['Choose a CSV file to import.'] };
	}
	if (file.size > MAX_FILE_BYTES) {
		return { kind: 'problems', problems: ['Choose a file under 1 MB.'] };
	}
	const text = utf8Text(await file.arrayBuffer());
	if (text === null) {
		return { kind: 'problems', problems: ['Save the file as CSV UTF-8, then import it again.'] };
	}

	// The file is read before the transaction, since its lock keeps other writes waiting, such as
	// the next app container's during a deploy. In the transaction, each name is looked up in the
	// household's recipes and items, read once, and the recipes are saved all at once (MEA-89).
	const { recipes, columns, problems, ignored } = readFile(
		text,
		getHousehold(householdId).defaultServings
	);
	const result = transaction((): ImportResult => {
		const items = itemsByName(householdId);
		for (const recipe of recipes) problems.push(...archivedItemProblems(items, recipe));
		if (problems.length > 0) return { kind: 'problems', problems: formatProblems(problems) };

		const dishes = dishesByName(householdId);
		const duplicates: Duplicate[] = [];
		// The existing recipe for each duplicate's row.
		const dishIds = new Map<number, number>();
		let unchosen = false;
		for (const recipe of recipes) {
			const dish = dishes.get(foldCase(recipe.data.name));
			if (!dish) continue;
			dishIds.set(recipe.row, dish.id);
			const choice = sentChoice(formData, recipe.row);
			if (choice === null) unchosen = true;
			duplicates.push({
				row: recipe.row,
				name: dish.name,
				archived: dish.archivedAt !== null,
				// Skip is selected to start.
				choice: choice ?? 'skip',
				rename: String(formData.get(`rename-${recipe.row}`) ?? '')
			});
		}
		if (unchosen) return { kind: 'duplicates', duplicates, problems: [] };
		const renaming = renameProblems(dishes, recipes, duplicates);
		if (renaming.length > 0) {
			return { kind: 'duplicates', duplicates, problems: formatProblems(renaming) };
		}

		const choices = new Map(duplicates.map((duplicate) => [duplicate.row, duplicate]));
		// The recipes to replace, read all at once (MEA-89) for the details the file has no
		// column for (MEA-204).
		const replacing = dishInputs(
			householdId,
			[...dishIds].filter(([row]) => choices.get(row)?.choice === 'replace').map(([, id]) => id)
		);
		const saves: ImportedDish[] = [];
		let imported = 0;
		let replaced = 0;
		let skipped = 0;
		for (const recipe of recipes) {
			const duplicate = choices.get(recipe.row);
			const dishId = dishIds.get(recipe.row);
			if (duplicate?.choice === 'skip') {
				skipped += 1;
			} else if (duplicate?.choice === 'replace' && dishId !== undefined) {
				// Only the details the file has columns for change. The name, the photo and the other
				// details stay as they are in Recipes (MEA-204).
				const dish = replacing.get(dishId);
				if (dish === undefined) throw new Error(`${duplicate.name} wasn't read`);
				saves.push({ dishId, input: replacement(recipe.data, dish, columns) });
				replaced += 1;
			} else {
				const name = duplicate ? normalizeName(duplicate.rename) : recipe.data.name;
				saves.push({ dishId: null, input: { ...recipe.data, name } });
				imported += 1;
			}
		}
		// Everything was checked above, in this transaction, so the saves go through.
		importDishes(householdId, saves, items, now);
		return { kind: 'imported', imported, replaced, skipped, ignored };
	});
	// New ingredient items get their standard images (design 6.14).
	if (result.kind === 'imported') await assignStandardImages(householdId, now);
	return result;
}

/**
 * What an import did, for Recipes to say, leaving out the parts that are 0 or empty: "Imported 9
 * recipes, replaced 2 and skipped 3. Ignored columns: Step, Rating and 12 more.", or "Replaced 3
 * recipes." when it only replaced (design 7; MEA-154).
 */
export function importSummary({
	imported,
	replaced,
	skipped,
	ignored
}: Extract<ImportResult, { kind: 'imported' }>): string {
	const counts = [
		['imported', imported],
		['replaced', replaced],
		['skipped', skipped]
	] as const;
	const parts = counts
		.filter(([, count]) => count > 0)
		// The first part says what's counted, as in "replaced 1 recipe and skipped 3".
		.map(([verb, count], index) =>
			index === 0 ? `${verb} ${count} ${count === 1 ? 'recipe' : 'recipes'}` : `${verb} ${count}`
		);
	// Each of the file's recipes is imported, replaced or skipped, and a file has at least one.
	if (parts.length === 0) throw new Error('An import has at least one recipe');
	const text = joinAnd(parts);
	const summary = `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
	if (ignored.length === 0) return summary;
	// At most three, so a file with hundreds of extra columns still gets a short line (MEA-81).
	const named =
		ignored.length <= 3 ? ignored : [...ignored.slice(0, 2), `${ignored.length - 2} more`];
	return `${summary} Ignored ${ignored.length === 1 ? 'column' : 'columns'}: ${joinAnd(named)}.`;
}
