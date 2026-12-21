import { describe, expect, it } from 'vitest';
import {
	applyImport,
	changesEditor,
	nothingToReview,
	replacement,
	reviewImport,
	type IngredientEntry,
	type Review
} from './recipe-merge.ts';
import type { LinkValues } from './recipe-schema.ts';
import type { RecipeFormValues } from './server/recipe-form.ts';

const LINK = 'https://recipes.example/pancakes';

// The editor as it is when Import's answer comes: a saved recipe, perhaps changed since.
const EDITOR: RecipeFormValues = {
	name: 'Pancakes',
	servings: '4',
	prepMinutes: '10',
	cookMinutes: '',
	tags: 'Breakfast',
	ingredients: '2 cups Flour\n1 cup Milk',
	steps: 'Mix.\nFry.',
	notes: 'Family favorite',
	source: '',
	calories: '',
	proteinG: '',
	carbsG: '',
	fatG: ''
};

// A page with none of the editor's fields, imported from LINK.
const NOTHING: LinkValues = {
	name: null,
	servings: null,
	prepMinutes: null,
	cookMinutes: null,
	steps: null,
	source: LINK,
	calories: null,
	proteinG: null,
	carbsG: null,
	fatG: null,
	ingredients: null
};

/** The editor with these lines in its Ingredients box. */
function withLines(lines: string[]): RecipeFormValues {
	return { ...EDITOR, source: LINK, ingredients: lines.join('\n') };
}

/** The review of a page that has only these ingredient lines. */
function ingredientsOf(editor: RecipeFormValues, lines: string[]): IngredientEntry[] {
	return reviewImport(editor, { ...NOTHING, ingredients: lines.join('\n') }).ingredients;
}

/** The review with these choices made for its ingredients, in order. */
function choosing(review: Review, choices: IngredientEntry['choice'][]): Review {
	return {
		...review,
		ingredients: review.ingredients.map((entry, at) => ({
			...entry,
			choice: choices[at] ?? 'skip'
		}))
	};
}

describe('reviewImport', () => {
	it('fills in empty fields, and asks before replacing ones with something else', () => {
		const review = reviewImport(EDITOR, {
			...NOTHING,
			name: 'Buttermilk pancakes',
			servings: '6',
			cookMinutes: '15',
			steps: 'Whisk.\nFry.',
			calories: '300'
		});
		expect(review).toEqual({
			fills: [
				{ field: 'cookMinutes', imported: '15' },
				{ field: 'source', imported: LINK },
				{ field: 'calories', imported: '300' }
			],
			// Kept until chosen.
			conflicts: [
				{ field: 'name', current: 'Pancakes', imported: 'Buttermilk pancakes', replace: false },
				{ field: 'servings', current: '4', imported: '6', replace: false },
				{ field: 'steps', current: 'Mix.\nFry.', imported: 'Whisk.\nFry.', replace: false }
			],
			ingredients: []
		});
	});

	it('leaves the fields the page has none of as they are, even empty ones', () => {
		// The editor's prep time stays, and its empty cook time and nutrition stay empty.
		expect(reviewImport(EDITOR, NOTHING)).toEqual({
			fills: [{ field: 'source', imported: LINK }],
			conflicts: [],
			ingredients: []
		});
		expect(nothingToReview(reviewImport({ ...EDITOR, source: LINK }, NOTHING))).toBe(true);
	});

	it('compares numbers by value, and other fields without the spaces at their ends', () => {
		const editor = { ...EDITOR, name: ' Pancakes ', steps: 'Mix.\nFry.\n', calories: '1.25' };
		const page = { ...NOTHING, name: 'Pancakes', steps: 'Mix.\nFry.', calories: '1.250' };
		expect(nothingToReview(reviewImport({ ...editor, source: LINK }, page))).toBe(true);
	});

	it('needs nothing for an ingredient the editor already has, however it is written', () => {
		const editor = withLines(['2 cups Flour', '1/2 tsp Salt', 'Pepper, to  taste']);
		const page = ['2 cup flour', '½ teaspoon salt', 'pepper, to taste'];
		expect(ingredientsOf(editor, page)).toEqual([]);
	});

	it('matches an ingredient by item when the editor and the page each have it once', () => {
		const entries = ingredientsOf(EDITOR, ['2 1/2 cups flour, sifted']);
		expect(entries).toEqual([
			{
				kind: 'match',
				text: '2 1/2 cups flour, sifted',
				imported: { amount: '2 1/2', unit: 'cups', item: 'flour', prepNote: 'sifted' },
				current: {
					line: 1,
					text: '2 cups Flour',
					ingredient: { amount: '2', unit: 'cups', item: 'Flour', prepNote: '' }
				},
				choice: 'skip'
			}
		]);
	});

	it("offers to add an ingredient whose item the editor doesn't have, as the page has it", () => {
		expect(ingredientsOf(EDITOR, ['2  eggs, beaten'])).toEqual([
			{ kind: 'new', text: '2 eggs, beaten', choice: 'skip' }
		]);
	});

	it('offers to add a line that has no item to match, such as one Save would refuse', () => {
		expect(ingredientsOf(EDITOR, ['2 cups', '2 [] spinach', '', '# Sauce'])).toEqual([
			{ kind: 'new', text: '2 cups', choice: 'skip' },
			{ kind: 'new', text: '2 [] spinach', choice: 'skip' },
			{ kind: 'new', text: '# Sauce', choice: 'skip' }
		]);
	});

	it('asks which ingredient to replace when the editor has the item more than once', () => {
		const editor = withLines(['# Batter', '', '1 cup Sugar', '# Topping', '2 tbsp Sugar']);
		const [entry, ...rest] = ingredientsOf(editor, ['3/4 cup sugar']);
		expect(rest).toEqual([]);
		// Numbered as the box numbers its lines, blank lines and headings included.
		expect(entry).toEqual({
			kind: 'choose',
			text: '3/4 cup sugar',
			imported: { amount: '3/4', unit: 'cup', item: 'sugar', prepNote: '' },
			candidates: [
				{
					line: 3,
					text: '1 cup Sugar',
					ingredient: { amount: '1', unit: 'cup', item: 'Sugar', prepNote: '' }
				},
				{
					line: 5,
					text: '2 tbsp Sugar',
					ingredient: { amount: '2', unit: 'tbsp', item: 'Sugar', prepNote: '' }
				}
			],
			choice: 'skip'
		});
	});

	it('asks which ingredient to replace when the page has the item more than once', () => {
		const editor = withLines(['1 cup Sugar']);
		const entries = ingredientsOf(editor, ['1/2 cup sugar', '1 tbsp sugar']);
		expect(entries.map((entry) => entry.kind)).toEqual(['choose', 'choose']);
		expect(entries.map((entry) => entry.kind === 'choose' && entry.candidates.length)).toEqual([
			1, 1
		]);
	});

	it("leaves an ingredient already the same as one of the page's out of the matching", () => {
		const editor = withLines(['1 cup Sugar', '2 tbsp Sugar', '1 tsp Salt']);
		const entries = ingredientsOf(editor, [
			'1 cup sugar',
			'3 tbsp sugar',
			'1 tsp salt',
			'1 pinch salt'
		]);
		// The 1 cup of sugar is already there, so the other is matched to the 2 tbsp. The salt is
		// there too, so another salt is new.
		expect(entries).toMatchObject([
			{ kind: 'match', imported: { amount: '3' }, current: { line: 2 } },
			{ kind: 'new', text: '1 pinch salt' }
		]);
	});

	it("doesn't match the editor's lines that aren't ingredients with an item", () => {
		const editor = withLines(['2 [] Sugar', '2 cups', '# Sugar']);
		expect(ingredientsOf(editor, ['1 cup sugar'])).toEqual([
			{ kind: 'new', text: '1 cup sugar', choice: 'skip' }
		]);
	});
});

describe('replacement', () => {
	/** The line that would replace the editor's only line with the page's. */
	function replaced(line: string, page: string): string {
		const [entry] = ingredientsOf(withLines([line]), [page]);
		if (entry?.kind !== 'match') throw new Error('Expected a match');
		return replacement(entry.current, entry.imported);
	}

	it("writes the page's amount, unit and prep note with the editor's item", () => {
		expect(replaced('1 "Pound cake mix"', '2 [boxes] pound cake mix, sifted')).toBe(
			'2 [boxes] Pound cake mix, sifted'
		);
		// In quotes when the item would otherwise start with a unit.
		expect(replaced('1 [box] Pound cake mix', '2 "pound cake mix"')).toBe('2 "Pound cake mix"');
	});
});

describe('applyImport', () => {
	it('fills in the empty fields, and replaces only the fields chosen', () => {
		const review = reviewImport(EDITOR, {
			...NOTHING,
			name: 'Buttermilk pancakes',
			servings: '6',
			prepMinutes: '5',
			cookMinutes: '15',
			steps: 'Whisk.\nFry.'
		});
		for (const conflict of review.conflicts) conflict.replace = conflict.field !== 'name';
		expect(applyImport(EDITOR, review)).toEqual({
			...EDITOR,
			servings: '6',
			prepMinutes: '5',
			cookMinutes: '15',
			steps: 'Whisk.\nFry.',
			source: LINK
		});
	});

	it('changes nothing when nothing fills in and nothing is chosen', () => {
		const review = reviewImport({ ...EDITOR, source: LINK }, { ...NOTHING, name: 'Crepes' });
		expect(changesEditor(review)).toBe(false);
		expect(applyImport({ ...EDITOR, source: LINK }, review)).toEqual({ ...EDITOR, source: LINK });
		review.conflicts[0]!.replace = true;
		expect(changesEditor(review)).toBe(true);
	});

	it('replaces chosen lines in place and adds chosen ones at the end, in order', () => {
		const editor = withLines([
			'2 cups Flour',
			'# Batter',
			'1 cup  Sugar',
			'2 Egg',
			'# Topping',
			'2 tbsp Sugar',
			'1 tbsp Butter'
		]);
		const review = reviewImport(editor, {
			...NOTHING,
			ingredients: [
				'2 cups flour',
				'3/4 cup sugar',
				'1 tbsp sugar',
				'3 egg',
				'1 tbsp butter, softened',
				'1 cup milk',
				'1 tsp vanilla'
			].join('\n')
		});
		expect(review.ingredients.map((entry) => entry.kind)).toEqual([
			'choose',
			'choose',
			'match',
			'match',
			'new',
			'new'
		]);
		// The first sugar replaces the batter's, the egg is replaced, the butter kept, and the milk
		// and vanilla added.
		const chosen = choosing(review, [3, 'skip', 4, 'skip', 'add', 'add']);
		expect(changesEditor(chosen)).toBe(true);
		expect(applyImport(editor, chosen).ingredients.split('\n')).toEqual([
			'2 cups Flour',
			'# Batter',
			// The editor's item stays.
			'3/4 cup Sugar',
			'3 Egg',
			'# Topping',
			'2 tbsp Sugar',
			'1 tbsp Butter',
			// Out of the Topping section.
			'#',
			'1 cup milk',
			'1 tsp vanilla'
		]);
		// Nothing chosen leaves the lines as they were typed.
		expect(applyImport(editor, review).ingredients).toBe(editor.ingredients);
	});

	it('adds lines in place of blank lines at the end, without a heading when none is needed', () => {
		const eggs = '2 eggs';
		// A recipe without ingredients.
		const empty = withLines(['']);
		const review = choosing(reviewImport(empty, { ...NOTHING, ingredients: eggs }), ['add']);
		expect(applyImport(empty, review).ingredients).toBe(eggs);

		const ended = withLines(['# Batter', '1 cup Flour', ' # ', '', '  ']);
		const added = choosing(reviewImport(ended, { ...NOTHING, ingredients: eggs }), ['add']);
		expect(applyImport(ended, added).ingredients).toBe('# Batter\n1 cup Flour\n # \n2 eggs');
	});

	it("throws for a choice that isn't one of the lines it can replace", () => {
		const review = choosing(reviewImport(EDITOR, { ...NOTHING, ingredients: '3 flour' }), [2]);
		expect(() => applyImport(EDITOR, review)).toThrow("Line 2 isn't one the line can replace");
		const added = choosing(reviewImport(EDITOR, { ...NOTHING, ingredients: '3 eggs' }), [1]);
		expect(() => applyImport(EDITOR, added)).toThrow('A new ingredient can only be added');
	});
});
