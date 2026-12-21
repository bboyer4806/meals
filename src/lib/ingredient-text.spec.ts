import { describe, expect, it } from 'vitest';
import {
	ingredientLine,
	ingredientLines,
	readIngredientLine,
	splitIngredient,
	type IngredientParts
} from './ingredient-text.ts';
import { NORMALIZE_MAX_LENGTH } from './text.ts';

/** What a line that reads as an ingredient splits into, without its kind. */
function parts(text: string): IngredientParts {
	const read = splitIngredient(text);
	if (read.kind !== 'ingredient') throw new Error(`Can't read ${text}: ${read.problem}`);
	const { kind: _, ...found } = read;
	return found;
}

const BRACKETS = 'put the unit between [ and ], like [bags]';

describe('splitIngredient', () => {
	it('splits an amount, a known unit, an item and a prep note', () => {
		expect(parts('1 1/2 cups flour, sifted')).toEqual({
			amount: '1 1/2',
			unit: 'cups',
			item: 'flour',
			prepNote: 'sifted'
		});
	});

	it('takes a common unit', () => {
		expect(parts('2 cloves garlic')).toEqual({
			amount: '2',
			unit: 'cloves',
			item: 'garlic',
			prepNote: ''
		});
		expect(parts('1 pinch salt').unit).toBe('pinch');
		expect(parts('2 sticks butter').unit).toBe('sticks');
	});

	it('starts the item at any other word', () => {
		expect(parts('3 eggs')).toEqual({ amount: '3', unit: '', item: 'eggs', prepNote: '' });
		expect(parts('2 large eggs').item).toBe('large eggs');
	});

	it('takes two-word units', () => {
		expect(parts('4 fl oz cream')).toMatchObject({ unit: 'fl oz', item: 'cream' });
	});

	it('takes T., t., Tb and TB as known units (MEA-77)', () => {
		expect(parts('1 T. butter')).toEqual({
			amount: '1',
			unit: 'T.',
			item: 'butter',
			prepNote: ''
		});
		expect(parts('1 t. vanilla')).toMatchObject({ unit: 't.', item: 'vanilla' });
		expect(parts('2 Tb flour')).toMatchObject({ unit: 'Tb', item: 'flour' });
		expect(parts('2 TB flour')).toMatchObject({ unit: 'TB', item: 'flour' });
	});

	it('leaves out an "of" after the unit (MEA-74)', () => {
		expect(parts('2 cloves of garlic')).toEqual({
			amount: '2',
			unit: 'cloves',
			item: 'garlic',
			prepNote: ''
		});
		expect(parts('1 Cup Of milk').item).toBe('milk');
		// Only right after the unit.
		expect(parts('2 cups cream of mushroom soup').item).toBe('cream of mushroom soup');
	});

	it('reads a unit written onto the amount (MEA-74)', () => {
		expect(parts('500g flour')).toEqual({
			amount: '500',
			unit: 'g',
			item: 'flour',
			prepNote: ''
		});
		expect(parts('1/2cup sugar')).toMatchObject({ amount: '1/2', unit: 'cup' });
		expect(parts('1 1/2cups flour')).toMatchObject({ amount: '1 1/2', unit: 'cups' });
		expect(parts('2-3tbsp oil')).toMatchObject({ unit: 'tbsp', prepNote: '2 to 3' });
		// Letters that aren't a unit aren't split off.
		expect(parts('7UP soda')).toEqual({
			amount: '',
			unit: '',
			item: '7UP soda',
			prepNote: ''
		});
	});

	it('puts text in parentheses after the amount or the unit in the prep note (MEA-74)', () => {
		expect(parts('1 (14 oz) can of diced tomatoes, drained')).toEqual({
			amount: '1',
			unit: 'can',
			item: 'diced tomatoes',
			prepNote: '14 oz, drained'
		});
		expect(parts('2 (6 oz) salmon fillets')).toEqual({
			amount: '2',
			unit: '',
			item: 'salmon fillets',
			prepNote: '6 oz'
		});
		expect(parts('1 cup (240 ml) milk')).toMatchObject({
			unit: 'cup',
			item: 'milk',
			prepNote: '240 ml'
		});
	});

	it('reads no amount or unit without a number first', () => {
		expect(parts('Salt, to taste')).toEqual({
			amount: '',
			unit: '',
			item: 'Salt',
			prepNote: 'to taste'
		});
		expect(parts('cup of tea').unit).toBe('');
	});

	it('puts a range in the prep note', () => {
		expect(parts('2-3 cloves garlic')).toEqual({
			amount: '2',
			unit: 'cloves',
			item: 'garlic',
			prepNote: '2 to 3'
		});
		expect(parts('1 to 2 tbsp oil, warmed')).toEqual({
			amount: '1',
			unit: 'tbsp',
			item: 'oil',
			prepNote: '1 to 2, warmed'
		});
	});

	it('reads "1-1/2" and fraction characters as one amount', () => {
		expect(parts('1-1/2 cups milk')).toMatchObject({ amount: '1-1/2', prepNote: '' });
		expect(parts('1½ tsp salt')).toMatchObject({ amount: '1½', unit: 'tsp' });
		expect(parts('½ onion')).toMatchObject({ amount: '½', item: 'onion' });
	});

	it('reads "1 and 1/3" as one amount, without the "and" (MEA-242)', () => {
		expect(parts('1 and 1/3 cup flour')).toEqual({
			amount: '1 1/3',
			unit: 'cup',
			item: 'flour',
			prepNote: ''
		});
		expect(parts('2 And ½ Cups milk')).toMatchObject({ amount: '2 ½', unit: 'Cups' });
		expect(parts('1 and 1/2cups flour')).toMatchObject({ amount: '1 1/2', unit: 'cups' });
		expect(parts('1 to 1 and 1/2 cups milk')).toEqual({
			amount: '1',
			unit: 'cups',
			item: 'milk',
			prepNote: '1 to 1 1/2'
		});
		// Only an "and" before a fraction.
		expect(parts('1 andouille sausage')).toMatchObject({
			amount: '1',
			item: 'andouille sausage'
		});
	});

	it.each([
		['1 and a half cups milk', '1 1/2', 'cups', 'milk'],
		['2 and a third cups flour', '2 1/3', 'cups', 'flour'],
		['1 & a quarter cups sugar', '1 1/4', 'cups', 'sugar'],
		['1 & 1/3 cup flour', '1 1/3', 'cup', 'flour'],
		['1 and ½ cups milk', '1 ½', 'cups', 'milk']
	])('reads "%s" as one amount (MEA-257)', (text, amount, unit, item) => {
		expect(parts(text)).toEqual({ amount, unit, item, prepNote: '' });
	});

	it('reads "&" and fractions in words wherever "and" and fractions are read (MEA-257)', () => {
		expect(parts('1 and a half cups milk, warmed')).toEqual({
			amount: '1 1/2',
			unit: 'cups',
			item: 'milk',
			prepNote: 'warmed'
		});
		expect(parts('1 & 1/3 cup flour, sifted')).toMatchObject({
			amount: '1 1/3',
			prepNote: 'sifted'
		});
		expect(parts('1 And A Half Cups milk')).toMatchObject({
			amount: '1 1/2',
			unit: 'Cups'
		});
		expect(parts('1 & ½ cups milk')).toMatchObject({ amount: '1 ½', unit: 'cups' });
		expect(parts('1 & 1/2cups flour')).toMatchObject({ amount: '1 1/2', unit: 'cups' });
		expect(parts('1 to 1 and a half cups milk')).toMatchObject({
			amount: '1',
			prepNote: '1 to 1 1/2'
		});
		expect(parts('1 and a half to 2 cups milk')).toMatchObject({
			amount: '1 1/2',
			prepNote: '1 1/2 to 2'
		});
		// Only an "&" between a whole number and a fraction.
		expect(parts('2 cups mac & cheese')).toMatchObject({
			amount: '2',
			unit: 'cups',
			item: 'mac & cheese'
		});
		expect(parts('Salt & pepper, to taste')).toEqual({
			amount: '',
			unit: '',
			item: 'Salt & pepper',
			prepNote: 'to taste'
		});
	});

	it('reads a decimal amount', () => {
		expect(parts('1.5 cups milk')).toEqual({
			amount: '1.5',
			unit: 'cups',
			item: 'milk',
			prepNote: ''
		});
		expect(parts('.5 tsp salt')).toMatchObject({ amount: '.5', unit: 'tsp' });
	});

	it('leaves the item empty after an amount and unit alone', () => {
		expect(parts('2 cups')).toEqual({ amount: '2', unit: 'cups', item: '', prepNote: '' });
	});

	it('takes a unit in brackets after the amount, whatever it says (MEA-300)', () => {
		expect(parts('2 [bags] spinach')).toEqual({
			amount: '2',
			unit: 'bags',
			item: 'spinach',
			prepNote: ''
		});
		expect(parts('1 [big cans] tomatoes, drained')).toEqual({
			amount: '1',
			unit: 'big cans',
			item: 'tomatoes',
			prepNote: 'drained'
		});
		// Ahead of a unit read from the words after it.
		expect(parts('1 [cup] cup noodles')).toMatchObject({ unit: 'cup', item: 'cup noodles' });
		expect(parts('2 [ cups ] flour')).toMatchObject({ unit: 'cups', item: 'flour' });
		// Written onto the amount, and after a range.
		expect(parts('2[bags] spinach')).toMatchObject({ amount: '2', unit: 'bags' });
		expect(parts('2-3 [bags] spinach')).toEqual({
			amount: '2',
			unit: 'bags',
			item: 'spinach',
			prepNote: '2 to 3'
		});
	});

	it('reads parentheses and "of" around a unit in brackets as around any unit', () => {
		expect(parts('1 (10 oz) [bag] of spinach, washed')).toEqual({
			amount: '1',
			unit: 'bag',
			item: 'spinach',
			prepNote: '10 oz, washed'
		});
		expect(parts('2 [jars] (16 oz) salsa')).toMatchObject({
			unit: 'jars',
			item: 'salsa',
			prepNote: '16 oz'
		});
	});

	it('takes a unit in brackets without an amount, for saving to ask for one', () => {
		expect(parts('[bags] spinach')).toEqual({
			amount: '',
			unit: 'bags',
			item: 'spinach',
			prepNote: ''
		});
	});

	it("can't read brackets that are empty or never closed", () => {
		for (const text of ['2 [] spinach', '2 [ ] spinach', '2 [bags spinach', '2 [', '[]']) {
			expect(splitIngredient(text)).toEqual({ kind: 'unreadable', problem: BRACKETS });
		}
	});

	it('keeps a bracket inside a unit written twice', () => {
		expect(parts('2 [a]]b] spinach')).toMatchObject({ unit: 'a]b', item: 'spinach' });
		// So "]]" alone doesn't close it.
		expect(splitIngredient('2 [bags]] spinach')).toEqual({
			kind: 'unreadable',
			problem: BRACKETS
		});
	});

	it('reads an item in quotes as written, before the end or a comma (MEA-300)', () => {
		expect(parts('1 "Pound cake mix"')).toEqual({
			amount: '1',
			unit: '',
			item: 'Pound cake mix',
			prepNote: ''
		});
		expect(parts('"Cheese, shredded", divided')).toEqual({
			amount: '',
			unit: '',
			item: 'Cheese, shredded',
			prepNote: 'divided'
		});
		expect(parts('"7 grain bread"')).toMatchObject({ amount: '', item: '7 grain bread' });
		expect(parts('2 cups "of course" , sifted')).toMatchObject({
			unit: 'cups',
			item: 'of course',
			prepNote: 'sifted'
		});
		// A quote written twice inside is one quote.
		expect(parts('1 "9"" pie crust"')).toMatchObject({ item: '9" pie crust' });
	});

	it('reads quotes that end before more of the item, or never end, as written', () => {
		expect(parts('2 cups "00" flour, sifted')).toEqual({
			amount: '2',
			unit: 'cups',
			item: '"00" flour',
			prepNote: 'sifted'
		});
		expect(parts('"Cheese, shredded')).toMatchObject({ item: '"Cheese', prepNote: 'shredded' });
		expect(parts('12" tortillas')).toMatchObject({ amount: '', item: '12" tortillas' });
	});
});

describe('readIngredientLine', () => {
	it('reads a line starting with # as a heading, and # alone as a blank one', () => {
		expect(readIngredientLine('# For the sauce')).toEqual({
			kind: 'section',
			heading: 'For the sauce'
		});
		expect(readIngredientLine('#Sauce')).toEqual({ kind: 'section', heading: 'Sauce' });
		expect(readIngredientLine('#')).toEqual({ kind: 'section', heading: '' });
		expect(readIngredientLine('## Sauce')).toEqual({ kind: 'section', heading: '# Sauce' });
	});

	it('reads any other line as an ingredient', () => {
		expect(readIngredientLine('Salt, to taste')).toEqual({
			kind: 'ingredient',
			amount: '',
			unit: '',
			item: 'Salt',
			prepNote: 'to taste'
		});
		expect(readIngredientLine('"#1 pick"')).toMatchObject({ kind: 'ingredient', item: '#1 pick' });
	});
});

describe('ingredientLines', () => {
	it('numbers every line, blank ones too, however line breaks are written', () => {
		const salt = { kind: 'ingredient', amount: '', unit: '', item: 'Salt', prepNote: '' };
		expect(ingredientLines('# Sauce\r\n\r\n  2   cups  milk \n\rSalt')).toEqual([
			{ number: 1, text: '# Sauce', read: { kind: 'section', heading: 'Sauce' } },
			{ number: 2, text: '', read: null },
			{
				number: 3,
				text: '2 cups milk',
				read: { kind: 'ingredient', amount: '2', unit: 'cups', item: 'milk', prepNote: '' }
			},
			{ number: 4, text: '', read: null },
			{ number: 5, text: 'Salt', read: salt }
		]);
		expect(ingredientLines('')).toEqual([{ number: 1, text: '', read: null }]);
	});

	it("doesn't read a line too long to normalize (MEA-64)", () => {
		const long = 'a'.repeat(NORMALIZE_MAX_LENGTH + 1);
		expect(ingredientLines(`Salt\n${long}`)[1]).toEqual({
			number: 2,
			text: long,
			read: { kind: 'unreadable', problem: 'keep each line under 10000 characters' }
		});
		expect(ingredientLines('a'.repeat(NORMALIZE_MAX_LENGTH))[0]?.read?.kind).toBe('ingredient');
	});
});

describe('ingredientLine', () => {
	function part(amount: string, unit: string, item: string, prepNote = ''): IngredientParts {
		return { amount, unit, item, prepNote };
	}

	it('writes an ingredient as plainly as it reads back', () => {
		expect(ingredientLine(part('1 1/2', 'cups', 'flour', 'sifted'))).toBe(
			'1 1/2 cups flour, sifted'
		);
		expect(ingredientLine(part('2', 'fl oz', 'cream'))).toBe('2 fl oz cream');
		expect(ingredientLine(part('3', 'cloves', 'Garlic'))).toBe('3 cloves Garlic');
		expect(ingredientLine(part('4', '', 'Eggs', 'beaten'))).toBe('4 Eggs, beaten');
		expect(ingredientLine(part('', '', 'Salt', 'to taste, kosher'))).toBe('Salt, to taste, kosher');
		expect(ingredientLine(part('0.16666666666666666', 'cup', 'Sugar'))).toBe(
			'0.16666666666666666 cup Sugar'
		);
	});

	it('puts a unit in brackets when it would be read as part of the item (MEA-300)', () => {
		expect(ingredientLine(part('2', 'bags', 'spinach'))).toBe('2 [bags] spinach');
		expect(ingredientLine(part('1', 'big cans', 'Tomatoes'))).toBe('1 [big cans] Tomatoes');
		// "g al" would read as gallons.
		expect(ingredientLine(part('1', 'g', 'al'))).toBe('1 [g] al');
		expect(ingredientLine(part('1', 'a]b', 'x'))).toBe('1 [a]]b] x');
	});

	it('puts an item in quotes when it would be read as something else (MEA-300)', () => {
		expect(ingredientLine(part('1', '', 'Pound cake mix'))).toBe('1 "Pound cake mix"');
		expect(ingredientLine(part('', '', 'Cheese, shredded', 'divided'))).toBe(
			'"Cheese, shredded", divided'
		);
		expect(ingredientLine(part('', '', '7 grain bread'))).toBe('"7 grain bread"');
		expect(ingredientLine(part('', '', '#1 pick'))).toBe('"#1 pick"');
		expect(ingredientLine(part('2', 'cups', 'Of course'))).toBe('2 cups "Of course"');
		expect(ingredientLine(part('2', '', '(Optional) nuts'))).toBe('2 "(Optional) nuts"');
		expect(ingredientLine(part('', '', '[Brand] beans'))).toBe('"[Brand] beans"');
		expect(ingredientLine(part('2', 'bags', 'Cheese, shredded'))).toBe(
			'2 [bags] "Cheese, shredded"'
		);
		expect(ingredientLine(part('1', '', '"Bisquick"'))).toBe('1 """Bisquick"""');
		expect(ingredientLine(part('1', '', 'a",b'))).toBe('1 "a"",b"');
	});

	it('reads back every line it writes as the same parts', () => {
		const tricky = [
			part('1 1/2', 'cups', 'flour', 'sifted'),
			part('2', 'bags', 'spinach'),
			part('1', '', 'Pound cake mix'),
			part('1', '', 'Head lettuce', 'torn'),
			part('2', '', 'to 3 eggs'),
			part('1', '', 'and a half cup'),
			part('', '', '3 Musketeers bars'),
			part('', '', '#1 pick'),
			part('', '', 'Tomatoes, diced', 'drained'),
			part('2', 'cups', 'Of course'),
			part('1', 'can', '(14 oz) tomatoes'),
			part('1', 'a]b', 'x"y, z', 'p", q'),
			part('1', '[x', '"y"'),
			part('10000', 'gallon', '"00" flour', '"fine"'),
			part('', '', '"quoted"', 'a "b"')
		];
		for (const parts of tricky) {
			expect(readIngredientLine(ingredientLine(parts))).toEqual({ kind: 'ingredient', ...parts });
		}
	});
});
