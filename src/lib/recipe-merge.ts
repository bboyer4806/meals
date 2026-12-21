import { parseAmount } from './amounts.ts';
import {
	ingredientLine,
	ingredientLines,
	splitLines,
	type IngredientParts
} from './ingredient-text.ts';
import type { LinkValues } from './recipe-schema.ts';
import type { RecipeFormValues } from './server/recipe-form.ts';
import { foldCase, normalizeName } from './text.ts';
import { normalizeUnit } from './units.ts';

// Import from a link on Edit recipe (design 7; MEA-264): what the page's recipe would change in
// the editor, compared with the editor as it is, unsaved changes included, and the editor once
// the review is applied. An empty field fills in from the page, but nothing in the editor is
// replaced, and no ingredient added, unless the person chooses it. A field the page has none of
// stays as it is. The photo, tags and notes are never compared. Ingredients are compared a line
// at a time, as the editor's Ingredients box reads them (MEA-300).

/** The fields compared one by one, in the editor's order. The steps are one field. */
const FIELDS = [
	'name',
	'servings',
	'prepMinutes',
	'cookMinutes',
	'steps',
	'source',
	'calories',
	'proteinG',
	'carbsG',
	'fatG'
] as const;

export type ReviewField = (typeof FIELDS)[number];

// The fields that hold numbers, which are the same when their numbers are.
const NUMBER_FIELDS = new Set<ReviewField>([
	'servings',
	'prepMinutes',
	'cookMinutes',
	'calories',
	'proteinG',
	'carbsG',
	'fatG'
]);

/** An empty field of the editor, and the page's value, which fills it in. */
export type Fill = { field: ReviewField; imported: string };

/** A field the page has something else for, and whether to replace it, which starts false. */
export type Conflict = { field: ReviewField; current: string; imported: string; replace: boolean };

/**
 * An ingredient on a line of the editor's Ingredients box: the line's number and its text, as
 * normalizeName leaves it, and the ingredient's parts.
 */
export type EditorIngredient = { line: number; text: string; ingredient: IngredientParts };

/**
 * What to do with one of the page's lines: nothing ('skip'), add it at the end ('add'), or
 * replace the ingredient on that line of the editor's Ingredients box.
 */
export type IngredientChoice = 'skip' | 'add' | number;

/**
 * One of the page's ingredient lines that isn't already in the editor, its text as normalizeName
 * leaves it, and the choice made for it, which starts at 'skip'. It's `new` when the editor has
 * no ingredient with its item, or it isn't an ingredient with an item, so it can be added. It's a
 * `match` when the editor has one with its item and the page no other, so it can replace that
 * one. Otherwise the editor or the page has its item more than once, so the person chooses:
 * replace one of the `candidates`, or add it.
 */
export type IngredientEntry =
	| { kind: 'new'; text: string; choice: IngredientChoice }
	| {
			kind: 'match';
			text: string;
			imported: IngredientParts;
			current: EditorIngredient;
			choice: IngredientChoice;
	  }
	| {
			kind: 'choose';
			text: string;
			imported: IngredientParts;
			candidates: EditorIngredient[];
			choice: IngredientChoice;
	  };

/** What the page's recipe would change in the editor, and what the person chose. */
export type Review = { fills: Fill[]; conflicts: Conflict[]; ingredients: IngredientEntry[] };

/** Whether a field's two values are the same: numbers by value, text without spaces at its ends. */
function sameField(field: ReviewField, a: string, b: string): boolean {
	if (NUMBER_FIELDS.has(field)) return Number(a) === Number(b);
	return a.trim() === b.trim();
}

/** An item's name as item names are matched (2.3): ignoring case and runs of spaces. */
function itemKey(item: string): string {
	return foldCase(normalizeName(item));
}

/** Whether two amounts are the same number as saving reads them, or else the same text. */
function sameAmount(a: string, b: string): boolean {
	const x = parseAmount(a);
	const y = parseAmount(b);
	if (x === null || y === null) return a.trim() === b.trim();
	return Math.abs(x - y) <= 1e-9;
}

/** Whether two ingredients would be saved with the same amount, unit and prep note. */
function sameDetails(a: IngredientParts, b: IngredientParts): boolean {
	return (
		sameAmount(a.amount, b.amount) &&
		normalizeUnit(a.unit) === normalizeUnit(b.unit) &&
		normalizeName(a.prepNote) === normalizeName(b.prepNote)
	);
}

/** The ingredients with an item on the lines of the Ingredients box's text, in order. */
function editorIngredients(text: string): EditorIngredient[] {
	return ingredientLines(text).flatMap(({ number, text: line, read }) => {
		if (read?.kind !== 'ingredient' || read.item === '') return [];
		const { kind: _, ...ingredient } = read;
		return [{ line: number, text: line, ingredient }];
	});
}

/**
 * The page's lines that aren't already in the editor, in the page's order, each ingredient
 * matched to the editor's by item (IngredientEntry). One the editor has with the same item,
 * amount, unit and prep note is already there; it's paired with that ingredient, which then
 * matches no other. A line that isn't an ingredient with an item, which pages don't have, can
 * only be added.
 */
function matchIngredients(current: string, imported: string): IngredientEntry[] {
	const editor = editorIngredients(current).map((found) => ({
		found,
		key: itemKey(found.ingredient.item)
	}));
	// The lines of the editor's ingredients already the same as one of the page's.
	const same = new Set<number>();
	const left: { text: string; ingredient: IngredientParts | null; key: string | null }[] = [];
	for (const { text, read } of ingredientLines(imported)) {
		if (read === null) continue;
		if (read.kind !== 'ingredient' || read.item === '') {
			left.push({ text, ingredient: null, key: null });
			continue;
		}
		const { kind: _, ...ingredient } = read;
		const key = itemKey(ingredient.item);
		const twin = editor.find(
			({ found, key: other }) =>
				other === key && !same.has(found.line) && sameDetails(found.ingredient, ingredient)
		);
		if (twin) same.add(twin.found.line);
		else left.push({ text, ingredient, key });
	}
	return left.map(({ text, ingredient, key }): IngredientEntry => {
		if (ingredient === null) return { kind: 'new', text, choice: 'skip' };
		const candidates = editor
			.filter(({ found, key: other }) => other === key && !same.has(found.line))
			.map(({ found }) => found);
		const fromPage = left.filter((other) => other.key === key).length;
		const [first] = candidates;
		if (!first) return { kind: 'new', text, choice: 'skip' };
		if (candidates.length === 1 && fromPage === 1) {
			return { kind: 'match', text, imported: ingredient, current: first, choice: 'skip' };
		}
		return { kind: 'choose', text, imported: ingredient, candidates, choice: 'skip' };
	});
}

/**
 * What the page's recipe would change in the editor's values, `current`. Each field the page has
 * fills in when it's empty in the editor, and is a conflict, kept until chosen, when the editor
 * has something else in it. A field the page has none of (null) stays as it is. Ingredients are
 * matched by item (matchIngredients).
 */
export function reviewImport(current: RecipeFormValues, imported: LinkValues): Review {
	const fills: Fill[] = [];
	const conflicts: Conflict[] = [];
	for (const field of FIELDS) {
		const value = imported[field];
		if (value === null) continue;
		const now = current[field];
		if (now.trim() === '') fills.push({ field, imported: value });
		else if (!sameField(field, now, value)) {
			conflicts.push({ field, current: now, imported: value, replace: false });
		}
	}
	const ingredients =
		imported.ingredients === null
			? []
			: matchIngredients(current.ingredients, imported.ingredients);
	return { fills, conflicts, ingredients };
}

/** Whether the page has nothing the editor doesn't already have, so there's nothing to review. */
export function nothingToReview(review: Review): boolean {
	return (
		review.fills.length === 0 && review.conflicts.length === 0 && review.ingredients.length === 0
	);
}

/** Whether applying the review changes the editor: a field fills in, or something was chosen. */
export function changesEditor(review: Review): boolean {
	return (
		review.fills.length > 0 ||
		review.conflicts.some((conflict) => conflict.replace) ||
		review.ingredients.some((entry) => entry.choice !== 'skip')
	);
}

/**
 * The line that replaces the editor's ingredient: the page's amount, unit and prep note, with the
 * editor's item, so it stays the same item (ingredientLine).
 */
export function replacement(current: EditorIngredient, imported: IngredientParts): string {
	return ingredientLine({ ...imported, item: current.ingredient.item });
}

/**
 * The lines with lines added at the end, in place of blank lines there. When the last lines are
 * under a heading, a # alone goes first, which ends that section (design 7), so the added lines
 * aren't in it.
 */
function withAdded(lines: string[], added: string[]): string[] {
	const kept = [...lines];
	while (kept.length > 0 && kept.at(-1)?.trim() === '') kept.pop();
	let heading = '';
	for (const { read } of ingredientLines(kept.join('\n'))) {
		if (read?.kind === 'section') heading = read.heading;
	}
	return [...kept, ...(heading === '' ? [] : ['#']), ...added];
}

/**
 * The editor's values, `current`, as the review leaves them: the fields it fills in and those
 * chosen to replace, the lines of the ingredients chosen to replace changed in place
 * (replacement), and the page's lines chosen to add at the end, in the page's order (withAdded).
 * Every other line stays as it was, as typed.
 */
export function applyImport(current: RecipeFormValues, review: Review): RecipeFormValues {
	const next = { ...current };
	for (const { field, imported } of review.fills) next[field] = imported;
	for (const { field, imported, replace } of review.conflicts) {
		if (replace) next[field] = imported;
	}
	const lines = splitLines(current.ingredients);
	const added: string[] = [];
	for (const entry of review.ingredients) {
		if (entry.choice === 'add') {
			added.push(entry.text);
		} else if (entry.choice !== 'skip') {
			if (entry.kind === 'new') throw new Error('A new ingredient can only be added');
			const candidates = entry.kind === 'match' ? [entry.current] : entry.candidates;
			const replaced = candidates.find((candidate) => candidate.line === entry.choice);
			if (!replaced) throw new Error(`Line ${entry.choice} isn't one the line can replace`);
			lines[replaced.line - 1] = replacement(replaced, entry.imported);
		}
	}
	next.ingredients = (added.length > 0 ? withAdded(lines, added) : lines).join('\n');
	return next;
}
