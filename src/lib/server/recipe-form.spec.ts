import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.ts';
import {
	createDish,
	getDish,
	listDishes,
	setDishArchived,
	updateDish,
	type DishInput
} from './data/dishes.ts';
import { createItem, findItemByName, setItemArchived, setStandardImage } from './data/items.ts';
import { db } from './db/index.ts';
import { PHOTO_MAX_BYTES, photoPath, THUMB_MAX_BYTES } from './photos.ts';
import {
	archivedItemsFailure,
	nameTakenFailure,
	newRecipeValues,
	parseRecipeForm,
	recipeValues,
	saveRecipe,
	type RecipeFailure,
	type RecipeFormValues
} from './recipe-form.ts';
import { TEST_ENV, freshDb, ingredient, makeDish, makeHousehold, recipe } from './testing.ts';
import { NORMALIZE_MAX_LENGTH } from '../text.ts';

function activeDishes(householdId: number) {
	return listDishes(householdId, { search: '', tags: [], archived: false, sort: 'name' });
}

/** The form as the editor sends it: every field. */
function formData(
	values: Partial<RecipeFormValues> = {},
	extra: Record<string, string | File> = {}
): FormData {
	const fields = { ...newRecipeValues(4), name: 'Pound cake', ...values };
	const data = new FormData();
	for (const [key, value] of Object.entries(fields)) data.set(key, value);
	for (const [key, value] of Object.entries(extra)) data.set(key, value);
	return data;
}

function parse(values: Partial<RecipeFormValues> = {}, extra: Record<string, string | File> = {}) {
	const result = parseRecipeForm(formData(values, extra));
	if ('failure' in result) {
		throw new Error(`Expected it to parse: ${JSON.stringify(result.failure.data)}`);
	}
	return result;
}

/** Why the form failed: a problem above the form, each field's, and the ingredients'. */
function failureIn(data: FormData): RecipeFailure {
	const result = parseRecipeForm(data);
	if (!('failure' in result)) throw new Error('Expected a failure');
	expect(result.failure.status).toBe(400);
	expect(result.failure.data.action).toBe('recipe');
	return result.failure.data;
}

function failure(values: Partial<RecipeFormValues> = {}): RecipeFailure {
	return failureIn(formData(values));
}

/** The message the form shows, when it has just one problem. */
function problem(
	values: Partial<RecipeFormValues> = {},
	extra: Record<string, string | File> = {}
): string {
	return problemIn(formData(values, extra));
}

function problemIn(data: FormData): string {
	const { error, fields = {}, ingredients = [] } = failureIn(data);
	const messages = [
		...(error === undefined ? [] : [error]),
		...Object.values(fields),
		...ingredients
	];
	const [message] = messages;
	if (messages.length !== 1 || message === undefined) {
		throw new Error(`Expected one problem: ${JSON.stringify(messages)}`);
	}
	return message;
}

/** The ingredients these lines of the Ingredients box become. */
function ingredients(...lines: string[]) {
	return parse({ ingredients: lines.join('\n') }).data.ingredients;
}

/** The message for these lines. */
function lineProblem(...lines: string[]) {
	return problem({ ingredients: lines.join('\n') });
}

/** A file of `size` bytes that starts like a JPEG, filled with `fill` after that. */
function jpeg(size = 100, fill = 7): File {
	const bytes = new Uint8Array(size).fill(fill);
	if (size >= 3) bytes.set([0xff, 0xd8, 0xff]);
	return new File([bytes], 'photo.jpg', { type: 'image/jpeg' });
}

describe('the fields', () => {
	it('reads every field', () => {
		const { data } = parse({
			name: '  Pound   cake ',
			servings: '8',
			prepMinutes: '20',
			cookMinutes: ' 70 ',
			tags: 'Dessert, Baking',
			steps: 'Cream the butter.\nBake 70 minutes.',
			notes: 'Better the next day.',
			source: ' https://example.com/pound-cake ',
			calories: '420',
			proteinG: '5.5',
			carbsG: '50',
			fatG: '22.25',
			ingredients: '1 cup Butter, softened'
		});
		expect(data).toEqual({
			name: 'Pound cake',
			servings: 8,
			prepMinutes: 20,
			cookMinutes: 70,
			steps: 'Cream the butter.\nBake 70 minutes.',
			notes: 'Better the next day.',
			source: 'https://example.com/pound-cake',
			calories: 420,
			proteinG: 5.5,
			carbsG: 50,
			fatG: 22.25,
			tags: ['Dessert', 'Baking'],
			ingredients: [ingredient('Butter', 1, 'cup', { prepNote: 'softened' })]
		} satisfies DishInput);
	});

	it('saves blank optional fields as empty', () => {
		const { data } = parse({ steps: ' \n \n', notes: '  ', source: ' ' });
		expect(data).toEqual(recipe('Pound cake'));
	});

	it('needs a name of up to 80 characters', () => {
		expect(problem({ name: '   ' })).toBe('Enter a recipe name');
		expect(problem({ name: 'a'.repeat(81) })).toBe('Keep a recipe name under 80 characters');
		expect(parse({ name: 'a'.repeat(80) }).data.name).toBe('a'.repeat(80));
	});

	it('needs a whole number of servings from 1 to 100', () => {
		expect(problem({ servings: '' })).toBe('Enter at least 1 serving');
		expect(problem({ servings: '0' })).toBe('Enter at least 1 serving');
		expect(problem({ servings: '101' })).toBe('Enter 100 servings or fewer');
		expect(problem({ servings: '2.5' })).toBe('Enter a whole number of servings');
		expect(problem({ servings: 'lots' })).toBe('Enter a number of servings');
		expect(parse({ servings: '1' }).data.servings).toBe(1);
		expect(parse({ servings: ' 100 ' }).data.servings).toBe(100);
	});

	it('takes prep and cook times in whole minutes up to 10000', () => {
		expect(parse({ prepMinutes: '0', cookMinutes: '10000' }).data).toMatchObject({
			prepMinutes: 0,
			cookMinutes: 10_000
		});
		expect(parse({ prepMinutes: '', cookMinutes: ' ' }).data).toMatchObject({
			prepMinutes: null,
			cookMinutes: null
		});
		for (const minutes of ['-5', '1.5', 'soon', '1e3', '0x10', 'Infinity']) {
			expect(problem({ prepMinutes: minutes })).toBe('Enter the prep time in whole minutes');
		}
		expect(problem({ prepMinutes: '10001' })).toBe('Enter a prep time of 10000 minutes or less');
		expect(problem({ cookMinutes: '-1' })).toBe('Enter the cook time in whole minutes');
		expect(problem({ cookMinutes: '10001' })).toBe('Enter a cook time of 10000 minutes or less');
	});

	it('takes nutrition per serving as numbers from 0 to 100000', () => {
		const { data } = parse({ calories: '0', proteinG: '12.5', carbsG: '100000', fatG: '' });
		expect(data).toMatchObject({ calories: 0, proteinG: 12.5, carbsG: 100_000, fatG: null });
		expect(parse({ fatG: '.5' }).data.fatG).toBe(0.5);
		expect(problem({ calories: '-1' })).toBe('Enter calories as a number, 0 or more');
		expect(problem({ calories: '100001' })).toBe('Enter 100000 calories or less');
		expect(problem({ proteinG: 'a lot' })).toBe('Enter protein in grams, 0 or more');
		expect(problem({ proteinG: '100001' })).toBe('Enter 100000 g of protein or less');
		expect(problem({ carbsG: '-0.5' })).toBe('Enter carbs in grams, 0 or more');
		expect(problem({ carbsG: '100001' })).toBe('Enter 100000 g of carbs or less');
		expect(problem({ fatG: 'Infinity' })).toBe('Enter fat in grams, 0 or more');
		expect(problem({ fatG: '100000.5' })).toBe('Enter 100000 g of fat or less');
	});

	it('keeps the lines of steps and notes, stored with \\n line breaks', () => {
		const { data } = parse({
			steps: '\r\nCream the butter.\r\nAdd the eggs.\rBake.\r\n',
			notes: 'Line one\r\n\r\n  Line two'
		});
		expect(data.steps).toBe('Cream the butter.\nAdd the eggs.\nBake.');
		expect(data.notes).toBe('Line one\n\n  Line two');
	});

	it('limits steps to 10000 characters, counting a line break as one', () => {
		expect(parse({ steps: 'a'.repeat(10_000) }).data.steps).toHaveLength(10_000);
		expect(problem({ steps: 'a'.repeat(10_001) })).toBe('Keep the steps under 10000 characters');
		// 5000 lines and 4999 line breaks, sent the way a browser sends them.
		const steps = Array(5000).fill('a').join('\r\n');
		expect(parse({ steps }).data.steps).toHaveLength(9999);
	});

	it('limits notes to 2000 characters and the source to 500', () => {
		expect(parse({ notes: 'a'.repeat(2000), source: 'b'.repeat(500) }).data).toMatchObject({
			notes: 'a'.repeat(2000),
			source: 'b'.repeat(500)
		});
		expect(problem({ notes: 'a'.repeat(2001) })).toBe('Keep the notes under 2000 characters');
		expect(problem({ source: 'b'.repeat(501) })).toBe('Keep the source under 500 characters');
	});

	it('reports every problem at once, each with its field (MEA-207)', () => {
		expect(
			failure({
				name: ' ',
				servings: '0',
				cookMinutes: 'soon',
				tags: 'a'.repeat(31),
				ingredients: '0 Flour\n# Glaze\n[cup]',
				notes: 'a'.repeat(2001),
				fatG: '-1'
			})
		).toEqual({
			action: 'recipe',
			fields: {
				name: 'Enter a recipe name',
				servings: 'Enter at least 1 serving',
				cookMinutes: 'Enter the cook time in whole minutes',
				tags: 'Keep each tag under 30 characters',
				notes: 'Keep the notes under 2000 characters',
				fatG: 'Enter fat in grams, 0 or more'
			},
			ingredients: [
				"Line 1: '0 Flour': enter an amount like 1 1/2",
				"Line 3: '[cup]': enter an amount, or clear the unit",
				"Line 3: '[cup]' needs an item"
			]
		} satisfies RecipeFailure);
	});

	it("gives each field its first problem, in the order it's checked", () => {
		// Not a whole number, and under 1.
		expect(failure({ servings: '0.5' }).fields).toEqual({
			servings: 'Enter a whole number of servings'
		});
	});
});

describe('tags', () => {
	function tags(text: string) {
		return parse({ tags: text }).data.tags;
	}

	it('splits on commas, trims each tag and skips empty ones', () => {
		expect(tags(' Dinner ,  quick   weeknight,, ,')).toEqual(['Dinner', 'quick weeknight']);
		expect(tags('')).toEqual([]);
		expect(tags(' , ')).toEqual([]);
	});

	it('keeps each tag once ignoring case, with the first spelling', () => {
		expect(tags('Dessert, dessert, Baking, DESSERT')).toEqual(['Dessert', 'Baking']);
		expect(tags('Éclairs, éCLAIRS')).toEqual(['Éclairs']);
	});

	it('allows 10 tags, counting each once', () => {
		const ten = Array.from({ length: 10 }, (_, i) => `Tag ${i}`);
		expect(tags([...ten, 'tag 0', 'TAG 9'].join(','))).toEqual(ten);
		expect(problem({ tags: [...ten, 'Tag 10'].join(',') })).toBe('Use 10 tags or fewer');
	});

	it('allows tags of up to 30 characters', () => {
		expect(tags(`  ${'a'.repeat(30)}  `)).toEqual(['a'.repeat(30)]);
		expect(problem({ tags: `Dinner, ${'a'.repeat(31)}` })).toBe(
			'Keep each tag under 30 characters'
		);
	});

	it("limits the field to the editor's 400 characters, before reading the tags (MEA-64)", () => {
		const spaced = `Dinner,${' '.repeat(387)},Quick`;
		expect(tags(spaced)).toEqual(['Dinner', 'Quick']);
		expect(problem({ tags: `${spaced} ` })).toBe('Keep the tags under 400 characters');
		// normalizeName would throw for this (text.ts).
		expect(problem({ tags: 'a'.repeat(NORMALIZE_MAX_LENGTH + 1) })).toBe(
			'Keep the tags under 400 characters'
		);
	});
});

describe('ingredient lines', () => {
	it('reads amounts as people type them', () => {
		const amounts = ['2', '1.5', '.5', '1 1/2', '1-1/2', '1/2', '½', '1½', '1 ½', ' 3 '].map(
			(amount) => ingredients(`${amount} Flour`)[0]?.amount
		);
		expect(amounts).toEqual([2, 1.5, 0.5, 1.5, 1.5, 0.5, 0.5, 1.5, 1.5, 3]);
	});

	it('stores known units by their code and keeps custom ones as typed', () => {
		const units = [
			'Cups',
			'T',
			't',
			'tablespoons',
			'Fl. Oz.',
			'LBS',
			'cloves',
			'[bags]',
			'[ big   cans ]',
			''
		].map((unit) => ingredients(`2 ${unit} Flour`)[0]?.unit);
		expect(units).toEqual([
			'cup',
			'tbsp',
			'tsp',
			'tbsp',
			'fl oz',
			'lb',
			'cloves',
			'bags',
			'big cans',
			null
		]);
	});

	it('trims item names and prep notes', () => {
		expect(ingredients('  Brown   sugar ,  packed,  dark ')).toEqual([
			ingredient('Brown sugar', null, null, { prepNote: 'packed, dark' })
		]);
		expect(ingredients('3 Eggs,   ')).toEqual([ingredient('Eggs', 3)]);
	});

	it('puts each ingredient in the section of the heading above it', () => {
		expect(
			ingredients(
				'1 tsp Salt',
				'#  For the   cake ',
				'1 cup Butter',
				'2 cup Flour',
				'# For the glaze',
				'1 cup Powdered sugar'
			)
		).toEqual([
			ingredient('Salt', 1, 'tsp'),
			ingredient('Butter', 1, 'cup', { section: 'For the cake' }),
			ingredient('Flour', 2, 'cup', { section: 'For the cake' }),
			ingredient('Powdered sugar', 1, 'cup', { section: 'For the glaze' })
		]);
	});

	it('ends a section at a heading of # alone and drops a heading with no ingredients', () => {
		expect(
			ingredients(
				'# For the cake',
				'1 cup Butter',
				' # ',
				'Salt',
				'# For the glaze',
				'# To serve',
				'Berries',
				'# Nothing here'
			)
		).toEqual([
			ingredient('Butter', 1, 'cup', { section: 'For the cake' }),
			ingredient('Salt'),
			ingredient('Berries', null, null, { section: 'To serve' })
		]);
	});

	it('leaves out blank lines, however line breaks are sent', () => {
		expect(ingredients('', '  ', 'Salt', '')).toEqual([ingredient('Salt')]);
		expect(parse({ ingredients: 'Salt\r\n\r\nPepper\r' }).data.ingredients).toEqual([
			ingredient('Salt'),
			ingredient('Pepper')
		]);
		expect(ingredients('')).toEqual([]);
		// A blank line still belongs to its section, so the section doesn't start early.
		expect(ingredients('# Sauce', '', 'Cream')).toEqual([
			ingredient('Cream', null, null, { section: 'Sauce' })
		]);
	});

	it('names a problem by its line in the box, blank lines and headings included (MEA-300)', () => {
		expect(lineProblem('1 Eggs', '', '# Sauce', '0 Flour')).toBe(
			"Line 4: '0 Flour': enter an amount like 1 1/2"
		);
		const long = `# ${'a'.repeat(61)}`;
		expect(lineProblem('# Cake', '#', long)).toBe(
			`Line 3: '${long}': keep the heading under 60 characters`
		);
		expect(ingredients(`# ${'a'.repeat(60)}`, 'Salt')[0]?.section).toBe('a'.repeat(60));
	});

	it('needs an item whenever anything else is typed', () => {
		expect(lineProblem('Salt', '2')).toBe("Line 2: '2' needs an item");
		expect(lineProblem('2 cups')).toBe("Line 1: '2 cups' needs an item");
		expect(lineProblem(', diced')).toBe("Line 1: ', diced' needs an item");
		expect(lineProblem('2 cups ""')).toBe(`Line 1: '2 cups ""' needs an item`);
	});

	it('needs an amount above 0 that it can read', () => {
		for (const amount of ['0', '0.0', '1/0', '0/5']) {
			expect(lineProblem(`${amount} Flour`)).toBe(
				`Line 1: '${amount} Flour': enter an amount like 1 1/2`
			);
		}
		// Anything else that isn't an amount starts the item.
		expect(ingredients('some Flour')).toEqual([ingredient('some Flour')]);
	});

	it('puts a range in the prep note', () => {
		expect(ingredients('2-3 cloves Garlic, minced')).toEqual([
			ingredient('Garlic', 2, 'cloves', { prepNote: '2 to 3, minced' })
		]);
	});

	it('allows amounts up to 10000', () => {
		expect(ingredients('10000 g Flour')[0]?.amount).toBe(10_000);
		expect(lineProblem('10001 g Flour')).toBe("Line 1: '10001 g Flour': enter a smaller amount");
		// Below the smallest amount a recipe shows.
		expect(lineProblem('0.0009 oz Saffron')).toBe(
			"Line 1: '0.0009 oz Saffron': enter a larger amount"
		);
		expect(ingredients('0.001 oz Saffron')).toEqual([ingredient('Saffron', 0.001, 'oz')]);
	});

	it('takes a unit only with an amount', () => {
		expect(lineProblem('[cup] Flour')).toBe(
			"Line 1: '[cup] Flour': enter an amount, or clear the unit"
		);
	});

	it('takes a unit in brackets, and says when its brackets are empty or never closed', () => {
		expect(ingredients('2 [bags] Spinach')).toEqual([ingredient('Spinach', 2, 'bags')]);
		expect(lineProblem('Salt', '2 [] Spinach')).toBe(
			"Line 2: '2 [] Spinach': put the unit between [ and ], like [bags]"
		);
		expect(lineProblem('2 [bags Spinach')).toBe(
			"Line 1: '2 [bags Spinach': put the unit between [ and ], like [bags]"
		);
	});

	it('takes an item in quotes as written', () => {
		expect(ingredients('1 "Pound cake mix"', '"Cheese, shredded", divided')).toEqual([
			ingredient('Pound cake mix', 1),
			ingredient('Cheese, shredded', null, null, { prepNote: 'divided' })
		]);
	});

	it('limits units to 20 characters, items to 80 and prep notes to 80', () => {
		const ok = ingredients(`1 [${'u'.repeat(20)}] ${'i'.repeat(80)}, ${'p'.repeat(80)}`);
		expect(ok).toEqual([
			ingredient('i'.repeat(80), 1, 'u'.repeat(20), { prepNote: 'p'.repeat(80) })
		]);
		const unit = `1 [${'u'.repeat(21)}] Flour`;
		expect(lineProblem(unit)).toBe(`Line 1: '${unit}': keep the unit under 20 characters`);
		const item = `1 ${'i'.repeat(81)}`;
		expect(lineProblem(item)).toBe(`Line 1: '${item}': keep the item under 80 characters`);
		const prepNote = `1 Flour, ${'p'.repeat(81)}`;
		expect(lineProblem(prepNote)).toBe(
			`Line 1: '${prepNote}': keep the prep note under 80 characters`
		);
	});

	it('refuses a line too long to normalize, before normalizing it (MEA-64)', () => {
		// Spaces, which normalizing collapses, fill the line to the longest it reads.
		const spaced = `1 cup Flour${' '.repeat(NORMALIZE_MAX_LENGTH - 11)}`;
		expect(ingredients(spaced)).toEqual([ingredient('Flour', 1, 'cup')]);
		// One character more, which normalizeName would throw for (text.ts).
		expect(lineProblem('Salt', `${spaced} `)).toBe(
			`Line 2: '${spaced} ': keep each line under ${NORMALIZE_MAX_LENGTH} characters`
		);
	});

	it('allows 100 ingredients, not counting blank lines', () => {
		const hundred = Array.from({ length: 100 }, (_, i) => `1 Item ${i}`);
		expect(ingredients(...hundred, '', '')).toHaveLength(100);
		expect(lineProblem(...hundred, '1 One more')).toBe('Use 100 ingredients or fewer');
	});

	it('reports every problem with a line, in the order of its parts (MEA-207)', () => {
		const line = `20000 [${'u'.repeat(21)}] , ${'p'.repeat(81)}`;
		expect(failure({ ingredients: line }).ingredients).toEqual([
			`Line 1: '${line}': enter a smaller amount`,
			`Line 1: '${line}': keep the unit under 20 characters`,
			`Line 1: '${line}' needs an item`,
			`Line 1: '${line}': keep the prep note under 80 characters`
		]);
	});

	it('reports every problem with every line at once, in order (MEA-300)', () => {
		const lines = ['', '# Sauce', '0 Flour', '2 [] Spinach', `# ${'a'.repeat(61)}`, 'Salt'];
		expect(failure({ ingredients: lines.join('\n') }).ingredients).toEqual([
			"Line 3: '0 Flour': enter an amount like 1 1/2",
			"Line 4: '2 [] Spinach': put the unit between [ and ], like [bags]",
			`Line 5: '# ${'a'.repeat(61)}': keep the heading under 60 characters`
		]);
	});

	it("reports a problem with the ingredients as a whole after the lines'", () => {
		const hundred = Array.from({ length: 100 }, (_, i) => `1 Item ${i}`);
		expect(failure({ name: '', ingredients: [...hundred, '0 Flour'].join('\n') })).toEqual({
			action: 'recipe',
			fields: { name: 'Enter a recipe name' },
			ingredients: [
				"Line 101: '0 Flour': enter an amount like 1 1/2",
				'Use 100 ingredients or fewer'
			]
		} satisfies RecipeFailure);
	});

	it("limits the text to the box's 30000 characters, counting a line break as one", () => {
		const longest = `Salt${'\r\n'.repeat(29_996)}`;
		expect(parse({ ingredients: longest }).data.ingredients).toEqual([ingredient('Salt')]);
		expect(problem({ ingredients: `${longest}\r\n` })).toBe(
			'Keep the ingredients under 30000 characters'
		);
	});
});

describe('the photo', () => {
	it('is kept as it is when none is sent', () => {
		expect(parse()).toMatchObject({ photo: null, removePhoto: false });
	});

	it('comes as a photo and a thumbnail', () => {
		const photo = jpeg(2000);
		const thumb = jpeg(200);
		const upload = parse({}, { photo, thumb }).photo;
		expect(upload?.photo).toBe(photo);
		expect(upload?.thumb).toBe(thumb);
	});

	it('is none when the files are empty, as an empty file input sends', () => {
		expect(parse({}, { photo: jpeg(0), thumb: jpeg(0) }).photo).toBeNull();
	});

	it('needs both files', () => {
		const message = "The photo couldn't be uploaded. Choose it again.";
		expect(problem({}, { photo: jpeg() })).toBe(message);
		expect(problem({}, { thumb: jpeg() })).toBe(message);
		expect(problem({}, { photo: jpeg(), thumb: jpeg(0) })).toBe(message);
		expect(problem({}, { photo: 'photo.jpg', thumb: jpeg() })).toBe(message);
	});

	it('is checked after the other fields', () => {
		expect(problem({ name: '' }, { photo: jpeg() })).toBe('Enter a recipe name');
	});

	it('can be removed, unless a new one replaces it', () => {
		expect(parse({}, { removePhoto: '1' }).removePhoto).toBe(true);
		expect(parse({}, { removePhoto: '0' }).removePhoto).toBe(false);
		expect(parse({}, { removePhoto: '' }).removePhoto).toBe(false);
		const replaced = parse({}, { photo: jpeg(), thumb: jpeg(), removePhoto: '1' });
		expect(replaced.photo).not.toBeNull();
		expect(replaced.removePhoto).toBe(false);
	});
});

describe('the values the editor starts with', () => {
	const poundCake = recipe('Pound cake', {
		servings: 8,
		prepMinutes: 20,
		cookMinutes: null,
		steps: 'Cream the butter and sugar.\nBake 70 minutes at 325°F.',
		notes: 'Better the next day.',
		source: 'https://example.com/pound-cake',
		calories: 420,
		proteinG: 5.5,
		carbsG: 50,
		fatG: null,
		tags: ['Dessert', 'Baking'],
		ingredients: [
			ingredient('Vanilla', 2, 'tsp'),
			ingredient('Butter', 1, 'cup', { section: 'For the cake', prepNote: 'softened' }),
			ingredient('Flour', 2.25, 'cup', { section: 'For the cake' }),
			ingredient('Sugar', 1 / 3, 'cup', { section: 'For the cake' }),
			ingredient('Salt', null, null, { section: 'For the cake' }),
			ingredient('Lemons', 2, null, { section: 'For the glaze', prepNote: 'juiced' }),
			ingredient('Milk', 0.3, 'fl oz', { section: 'For the glaze' }),
			ingredient('Berries', 1, 'pint'),
			ingredient('Mint', 4, 'sprigs')
		]
	});

	it('start a new recipe blank, at the usual servings', () => {
		expect(newRecipeValues(6)).toEqual({
			name: '',
			servings: '6',
			prepMinutes: '',
			cookMinutes: '',
			tags: '',
			ingredients: '',
			steps: '',
			notes: '',
			source: '',
			calories: '',
			proteinG: '',
			carbsG: '',
			fatG: ''
		} satisfies RecipeFormValues);
	});

	it('show a saved recipe as it was entered', () => {
		expect(recipeValues(poundCake)).toEqual({
			name: 'Pound cake',
			servings: '8',
			prepMinutes: '20',
			cookMinutes: '',
			tags: 'Dessert, Baking',
			ingredients: [
				'2 tsp Vanilla',
				'# For the cake',
				'1 cup Butter, softened',
				// As the recipe page shows it.
				'2 1/4 cups Flour',
				'1/3 cup Sugar',
				'Salt',
				'# For the glaze',
				'2 Lemons, juiced',
				'0.3 fl oz Milk',
				// Back to no section.
				'#',
				'1 pint Berries',
				'4 sprigs Mint'
			].join('\n'),
			steps: 'Cream the butter and sugar.\nBake 70 minutes at 325°F.',
			notes: 'Better the next day.',
			source: 'https://example.com/pound-cake',
			calories: '420',
			proteinG: '5.5',
			carbsG: '50',
			fatG: ''
		} satisfies RecipeFormValues);
	});

	it('read back as the same recipe', () => {
		expect(parse(recipeValues(poundCake)).data).toEqual(poundCake);
		expect(parse(recipeValues(recipe('Toast'))).data).toEqual(recipe('Toast'));
	});

	it('show amounts in full that a fraction or 3 decimals would change', () => {
		const tea = recipe('Tea', {
			ingredients: [ingredient('Sugar', 1 / 6, 'cup'), ingredient('Saffron', 0.0015, 'oz')]
		});
		expect(recipeValues(tea).ingredients).toBe(`${String(1 / 6)} cup Sugar\n0.0015 oz Saffron`);
		expect(parse(recipeValues(tea)).data).toEqual(tea);
	});

	// Ingredients the ordinary way of writing them would read as something else (MEA-300).
	const tricky = recipe('Tricky', {
		ingredients: [
			ingredient('Spinach', 2, 'bags'),
			ingredient('Tomatoes', 1, 'big cans', { prepNote: 'drained' }),
			ingredient('Pound cake mix', 1),
			ingredient('Cheese, shredded', null, null, { prepNote: 'divided' }),
			ingredient('7 grain bread'),
			ingredient('#1 pick', 2, 'cup'),
			ingredient('"00" flour', 2, 'cup', { section: 'Dough' }),
			ingredient('Garlic', 2, 'cloves', { section: 'Dough', prepNote: '2 to 3, minced' }),
			ingredient('Of course', 1, 'tsp', { section: 'Dough' })
		]
	});

	it('show a unit in brackets or an item in quotes where it would read as something else', () => {
		expect(recipeValues(tricky).ingredients).toBe(
			[
				'2 [bags] Spinach',
				'1 [big cans] Tomatoes, drained',
				'1 "Pound cake mix"',
				'"Cheese, shredded", divided',
				'"7 grain bread"',
				'2 cups #1 pick',
				'# Dough',
				'2 cups "00" flour',
				'2 cloves Garlic, 2 to 3, minced',
				'1 tsp "Of course"'
			].join('\n')
		);
		expect(parse(recipeValues(tricky)).data).toEqual(tricky);
	});

	describe('with a saved recipe', () => {
		let householdId: number;

		beforeEach(() => {
			freshDb();
			({ householdId } = makeHousehold());
		});

		it('show it as it was entered, and save it unchanged', () => {
			for (const entered of [poundCake, tricky]) {
				const created = createDish(householdId, parse(recipeValues(entered)).data, null, [], 0);
				if (created.kind !== 'saved') throw new Error('Expected it to save');
				const shown = recipeValues(getDish(householdId, created.id));
				expect(shown).toEqual(recipeValues(entered));

				const saved = updateDish(householdId, created.id, parse(shown).data, 'keep', [], 1);
				expect(saved).toEqual(created);
				expect(recipeValues(getDish(householdId, created.id))).toEqual(shown);
				expect(getDish(householdId, created.id).ingredients).toMatchObject(entered.ingredients);
			}
		});
	});
});

describe('nameTakenFailure', () => {
	it('names the recipe that has the name', () => {
		const failure = nameTakenFailure('Pound cake', { archived: false, id: 7 });
		expect(failure.status).toBe(400);
		expect(failure.data).toEqual({
			action: 'recipe',
			error: 'A recipe is already called Pound cake.'
		});
	});

	it('offers to restore an archived recipe with the name', () => {
		const failure = nameTakenFailure('Pound cake', { archived: true, id: 7 });
		expect(failure.status).toBe(400);
		expect(failure.data).toEqual({
			action: 'recipe',
			error: 'An archived recipe is called Pound cake.',
			archivedId: 7
		});
	});
});

describe('archived items', () => {
	it('are restored only when the form names them by id', () => {
		expect(parse().restoreItemIds).toEqual([]);
		expect(parse({}, { restoreItems: '7' }).restoreItemIds).toEqual([7]);
		expect(parse({}, { restoreItems: '7,12' }).restoreItemIds).toEqual([7, 12]);
	});

	it("fail when the ids to restore can't be read", () => {
		const message = "The items to restore couldn't be read. Reload the page and try again.";
		for (const value of ['', '7,', ',7', '0', '-7', '1.5', 'Salt', '7;12']) {
			expect(problem({}, { restoreItems: value }), value).toBe(message);
		}
		expect(problem({}, { restoreItems: jpeg() })).toBe(message);
	});

	it('fail for a longer list than the editor sends, before it is split (MEA-65)', () => {
		// A recipe has at most 100 ingredients, so the editor asks about at most 100 items.
		const hundred = Array.from({ length: 100 }, (_, i) => 999_999_900 + i).join(',');
		expect(hundred).toHaveLength(999);
		expect(parse({}, { restoreItems: hundred }).restoreItemIds).toHaveLength(100);
		const message = "The items to restore couldn't be read. Reload the page and try again.";
		expect(problem({}, { restoreItems: `${hundred},1` })).toBe(message);
		// Splitting this would take seconds and gigabytes of memory.
		expect(problem({}, { restoreItems: ','.repeat(5_000_000) })).toBe(message);
	});

	it('are named in a failure that offers to restore them (design 6.10)', () => {
		const salt = { id: 3, name: 'Salt' };
		const pepper = { id: 5, name: 'Pepper' };
		const failure = archivedItemsFailure([salt]);
		expect(failure.status).toBe(400);
		expect(failure.data).toEqual({
			action: 'recipe',
			error: 'Salt is archived. Restore it and save the recipe?',
			archivedItems: [salt]
		});
		expect(archivedItemsFailure([salt, pepper]).data.error).toBe(
			'Salt and Pepper are archived. Restore them and save the recipe?'
		);
		expect(archivedItemsFailure([salt, pepper, { id: 8, name: 'Cumin' }]).data.error).toBe(
			'Salt, Pepper and Cumin are archived. Restore them and save the recipe?'
		);
	});
});

describe('saveRecipe', () => {
	let dataDir: string;
	let householdId: number;

	beforeEach(() => {
		freshDb();
		({ householdId } = makeHousehold());
		dataDir = mkdtempSync(join(tmpdir(), 'meals-recipe-form-'));
		loadConfig({ ...TEST_ENV, DATA_DIR: dataDir });
	});

	afterEach(() => {
		rmSync(dataDir, { recursive: true, force: true });
	});

	function storedFiles(): string[] {
		const dir = join(dataDir, 'photos');
		return existsSync(dir) ? readdirSync(dir).sort() : [];
	}

	function filesFor(key: string): string[] {
		return [`${key}-thumb.jpg`, `${key}.jpg`];
	}

	/** A new photo for the form: a photo and a thumbnail that tell apart from other photos. */
	function newPhoto(fill = 7) {
		return { photo: jpeg(500, fill), thumb: jpeg(50, fill) };
	}

	async function save(
		dishId: number | null,
		values: Partial<RecipeFormValues> = {},
		extra: Record<string, string | File> = {}
	): Promise<number> {
		const result = await saveRecipe(householdId, dishId, formData(values, extra), 1000);
		if ('failure' in result) {
			throw new Error(`Expected it to save: ${JSON.stringify(result.failure.data)}`);
		}
		return result.id;
	}

	async function refused(
		dishId: number | null,
		values: Partial<RecipeFormValues> = {},
		extra: Record<string, string | File> = {}
	) {
		const result = await saveRecipe(householdId, dishId, formData(values, extra), 1000);
		if (!('failure' in result)) throw new Error('Expected a failure');
		expect(result.failure.status).toBe(400);
		return result.failure.data;
	}

	async function expectHttpError(saving: Promise<unknown>, status: number) {
		const thrown = await saving.then(
			() => null,
			(e: unknown) => e
		);
		expect(isHttpError(thrown, status), `expected HTTP ${status}, got ${String(thrown)}`).toBe(true);
	}

	/** Makes writing a recipe's photo, or its removal, fail, as a full disk would. */
	function failToSavePhoto(): void {
		db().run(
			sql.raw(`create trigger fail_to_add_photo before insert on dishes
				when new.photo_key is not null
				begin select raise(abort, 'Simulated failure'); end`)
		);
		db().run(
			sql.raw(`create trigger fail_to_change_photo before update of photo_key on dishes
				begin select raise(abort, 'Simulated failure'); end`)
		);
	}

	function stopFailing(): void {
		db().run(sql.raw('drop trigger fail_to_add_photo'));
		db().run(sql.raw('drop trigger fail_to_change_photo'));
	}

	it('creates a recipe and returns its id', async () => {
		const id = await save(null, {
			servings: '6',
			tags: 'Dessert',
			ingredients: '# Cake\n2 cups Flour'
		});
		expect(getDish(householdId, id)).toMatchObject({
			name: 'Pound cake',
			servings: 6,
			photoKey: null,
			tags: ['Dessert'],
			ingredients: [{ section: 'Cake', amount: 2, unit: 'cup', itemName: 'Flour' }]
		});
	});

	it('gives new ingredient items with standard names their images (design 6.14)', async () => {
		await save(null, { ingredients: '2 Eggs\n1 cup Cake flour' });

		const eggs = findItemByName(householdId, 'Eggs')?.photoKey;
		expect(eggs).toMatch(/^[0-9a-f]{32}$/);
		expect(findItemByName(householdId, 'Cake flour')?.photoKey).toBeNull();
		expect(storedFiles()).toEqual(filesFor(eggs!));
	});

	it('saves over an existing recipe', async () => {
		const id = makeDish(householdId, recipe('Pound cake', { tags: ['Dessert'] }));
		expect(await save(id, { name: 'Lemon pound cake', servings: '10', tags: '' })).toBe(id);
		expect(getDish(householdId, id)).toMatchObject({
			name: 'Lemon pound cake',
			servings: 10,
			tags: []
		});
	});

	it('refuses a name another recipe has, changing nothing and keeping no photo', async () => {
		makeDish(householdId, recipe('Pound cake'));
		const id = makeDish(householdId, recipe('Toast'));

		expect(await refused(null, {}, newPhoto())).toEqual({
			action: 'recipe',
			error: 'A recipe is already called Pound cake.'
		});
		expect(await refused(id, { name: 'pound CAKE' }, newPhoto())).toEqual({
			action: 'recipe',
			error: 'A recipe is already called pound CAKE.'
		});
		expect(getDish(householdId, id)).toMatchObject({ name: 'Toast', photoKey: null });
		expect(activeDishes(householdId)).toHaveLength(2);
		expect(storedFiles()).toEqual([]);
	});

	it('offers to restore an archived recipe that has the name', async () => {
		const archived = makeDish(householdId, recipe('Pound cake'));
		setDishArchived(householdId, archived, true, 0);
		expect(await refused(null)).toEqual({
			action: 'recipe',
			error: 'An archived recipe is called Pound cake.',
			archivedId: archived
		});
	});

	it('asks before restoring archived items, changing nothing and keeping no photo', async () => {
		const salt = createItem(householdId, 'Salt', 0).id;
		// Checked for a standard image long ago (design 6.14), so saving stores only the photo.
		setStandardImage(householdId, salt, null, 0);
		setItemArchived(householdId, salt, true, 0);
		const ingredients = '1 tsp salt';
		expect(await refused(null, { ingredients }, newPhoto())).toEqual({
			action: 'recipe',
			error: 'Salt is archived. Restore it and save the recipe?',
			archivedItems: [{ id: salt, name: 'Salt' }]
		});
		expect(activeDishes(householdId)).toEqual([]);
		expect(findItemByName(householdId, 'Salt')?.archivedAt).toBe(0);
		expect(storedFiles()).toEqual([]);

		// The restore button sends the form again with the ids it asked about in restoreItems.
		const id = await save(null, { ingredients }, { ...newPhoto(), restoreItems: String(salt) });
		const dish = getDish(householdId, id);
		expect(dish.ingredients).toMatchObject([{ amount: 1, unit: 'tsp', itemId: salt }]);
		expect(findItemByName(householdId, 'Salt')?.archivedAt).toBeNull();
		expect(dish.photoKey).not.toBeNull();
		if (dish.photoKey === null) return;
		expect(storedFiles()).toEqual(filesFor(dish.photoKey));

		// Saving over a recipe asks too.
		setItemArchived(householdId, salt, true, 0);
		const pepper = createItem(householdId, 'Pepper', 0).id;
		setItemArchived(householdId, pepper, true, 0);
		const toast = makeDish(householdId, recipe('Toast'));
		const seasoned = { name: 'Toast', ingredients: 'Pepper\nSalt' };
		expect(await refused(toast, seasoned)).toMatchObject({
			error: 'Pepper and Salt are archived. Restore them and save the recipe?',
			archivedItems: [
				{ id: pepper, name: 'Pepper' },
				{ id: salt, name: 'Salt' }
			]
		});
		expect(getDish(householdId, toast).ingredients).toEqual([]);
		expect(await save(toast, seasoned, { restoreItems: `${pepper},${salt}` })).toBe(toast);
		expect(getDish(householdId, toast).ingredients.map((i) => i.itemName)).toEqual([
			'Pepper',
			'Salt'
		]);
		expect(findItemByName(householdId, 'Pepper')?.archivedAt).toBeNull();
	});

	it('checks the form before storing anything', async () => {
		expect(await refused(null, { name: '', ingredients: ', diced' }, newPhoto())).toEqual({
			action: 'recipe',
			fields: { name: 'Enter a recipe name' },
			ingredients: ["Line 1: ', diced' needs an item"]
		});
		expect(storedFiles()).toEqual([]);
		expect(activeDishes(householdId)).toEqual([]);
	});

	it('stores a new photo with a new recipe', async () => {
		const { photo, thumb } = newPhoto(1);
		const id = await save(null, {}, { photo, thumb });

		const key = getDish(householdId, id).photoKey;
		expect(key).toMatch(/^[0-9a-f]{32}$/);
		if (key === null) return;
		expect(storedFiles()).toEqual(filesFor(key));
		expect(readFileSync(photoPath(key, 'full'))).toEqual(Buffer.from(await photo.arrayBuffer()));
		expect(readFileSync(photoPath(key, 'thumb'))).toEqual(Buffer.from(await thumb.arrayBuffer()));
	});

	it('replaces a photo and deletes the old one', async () => {
		const id = await save(null, {}, newPhoto(1));
		const oldKey = getDish(householdId, id).photoKey;

		await save(id, {}, newPhoto(2));
		const newKey = getDish(householdId, id).photoKey;
		expect(newKey).not.toBeNull();
		expect(newKey).not.toBe(oldKey);
		if (newKey === null) return;
		expect(storedFiles()).toEqual(filesFor(newKey));
	});

	it('keeps the photo when none is sent', async () => {
		const id = await save(null, {}, newPhoto());
		const key = getDish(householdId, id).photoKey;

		// The photo isn't written at all.
		failToSavePhoto();
		await save(id, { name: 'Lemon pound cake' });
		expect(getDish(householdId, id).photoKey).toBe(key);
		expect(storedFiles()).toHaveLength(2);
	});

	it('removes the photo and its files', async () => {
		const id = await save(null, {}, newPhoto());

		await save(id, {}, { removePhoto: '1' });
		expect(getDish(householdId, id).photoKey).toBeNull();
		expect(storedFiles()).toEqual([]);
	});

	it("refuses a photo that isn't a JPEG or is too large, saving nothing", async () => {
		const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png');
		expect(await refused(null, {}, { photo: png, thumb: jpeg() })).toEqual({
			action: 'recipe',
			error: 'The photo must be a JPEG.'
		});
		expect(await refused(null, {}, { photo: jpeg(PHOTO_MAX_BYTES + 1), thumb: jpeg() })).toEqual({
			action: 'recipe',
			error: 'That photo is too large. Try another one.'
		});
		expect(await refused(null, {}, { photo: jpeg(), thumb: jpeg(THUMB_MAX_BYTES + 1) })).toEqual({
			action: 'recipe',
			error: 'That photo is too large. Try another one.'
		});

		const id = makeDish(householdId, recipe('Toast'));
		await refused(id, { name: 'French toast' }, { photo: png, thumb: jpeg() });
		expect(getDish(householdId, id).name).toBe('Toast');
		expect(activeDishes(householdId)).toHaveLength(1);
		expect(storedFiles()).toEqual([]);
	});

	it("is not found for another household's recipe, and keeps no photo", async () => {
		const other = makeHousehold().householdId;
		const id = makeDish(other, recipe('Toast'));

		await expectHttpError(saveRecipe(householdId, id, formData({}, newPhoto()), 1000), 404);
		expect(getDish(other, id)).toMatchObject({ name: 'Toast', photoKey: null });
		expect(storedFiles()).toEqual([]);
	});

	it("changes nothing when the photo can't be saved, keeping the old one (MEA-87)", async () => {
		const id = await save(null, {}, newPhoto(1));
		const oldKey = getDish(householdId, id).photoKey;
		if (oldKey === null) throw new Error('Expected a photo');
		failToSavePhoto();

		// A new photo's files are deleted, and a removed photo's are kept.
		for (const photo of [newPhoto(2), { removePhoto: '1' }]) {
			await expect(
				saveRecipe(householdId, id, formData({ name: 'Lemon pound cake' }, photo), 1000)
			).rejects.toThrow('Simulated failure');
			expect(getDish(householdId, id)).toMatchObject({ name: 'Pound cake', photoKey: oldKey });
			expect(storedFiles()).toEqual(filesFor(oldKey));
		}
	});

	it("saves no recipe whose photo can't be saved, so it can be saved again (MEA-87)", async () => {
		failToSavePhoto();
		const chili = formData({ name: 'Chili' }, newPhoto());
		await expect(saveRecipe(householdId, null, chili, 1000)).rejects.toThrow('Simulated failure');
		expect(activeDishes(householdId)).toEqual([]);
		expect(storedFiles()).toEqual([]);

		stopFailing();
		const id = await save(null, { name: 'Chili' }, newPhoto());
		const key = getDish(householdId, id).photoKey;
		expect(key).not.toBeNull();
		if (key === null) return;
		expect(storedFiles()).toEqual(filesFor(key));
	});

	it("still saves when the old photo's files can't be deleted", async () => {
		const id = await save(null, {}, newPhoto(1));
		const key = getDish(householdId, id).photoKey;
		if (key === null) throw new Error('Expected a photo');
		// A folder in place of the photo can't be deleted as a file.
		rmSync(photoPath(key, 'full'));
		mkdirSync(photoPath(key, 'full'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			expect(await save(id, {}, { removePhoto: '1' })).toBe(id);
			expect(getDish(householdId, id).photoKey).toBeNull();
			expect(logged).toHaveBeenCalledOnce();
		} finally {
			logged.mockRestore();
		}
	});
});
