import { describe, expect, it } from 'vitest';
import {
	MAX_SERVINGS,
	SINGULARS,
	formatMinutes,
	formatRating,
	groupBySection,
	ingredientName,
	nutritionFacts,
	parseRecipeId,
	ratingLabel,
	roundToHalfStar,
	servingsLabel,
	sourceLink,
	starsLabel,
	starsText,
	targetServings,
	totalMinutes
} from './recipe-view.ts';
import { STANDARD_ITEMS } from './server/standard-items.ts';

describe('formatMinutes', () => {
	it('shows minutes under an hour', () => {
		expect(formatMinutes(45)).toBe('45 min');
		expect(formatMinutes(1)).toBe('1 min');
		expect(formatMinutes(0)).toBe('0 min');
		expect(formatMinutes(59)).toBe('59 min');
	});

	it('shows whole hours without minutes', () => {
		expect(formatMinutes(60)).toBe('1 hr');
		expect(formatMinutes(120)).toBe('2 hr');
	});

	it('shows hours and minutes', () => {
		expect(formatMinutes(75)).toBe('1 hr 15 min');
		expect(formatMinutes(61)).toBe('1 hr 1 min');
		expect(formatMinutes(10_000)).toBe('166 hr 40 min');
	});
});

describe('totalMinutes', () => {
	it('adds prep and cook time', () => {
		expect(totalMinutes(15, 60)).toBe(75);
	});

	it('counts a missing time as none', () => {
		expect(totalMinutes(null, 30)).toBe(30);
		expect(totalMinutes(20, null)).toBe(20);
		expect(totalMinutes(0, null)).toBe(0);
	});

	it('is null when neither is set', () => {
		expect(totalMinutes(null, null)).toBeNull();
	});
});

describe('targetServings', () => {
	it('uses a whole number from 1 to 100', () => {
		expect(targetServings('6', 4)).toBe(6);
		expect(targetServings('1', 4)).toBe(1);
		expect(targetServings(String(MAX_SERVINGS), 4)).toBe(100);
		expect(targetServings('4', 4)).toBe(4);
	});

	it("means the recipe's own servings for anything else", () => {
		const params = [null, '', '0', '101', '-2', '2.5', '1e1', 'abc', ' 6', '6 ', '0x10'];
		for (const param of [...params, '1'.repeat(30)]) expect(targetServings(param, 4)).toBe(4);
		expect(targetServings('500', 8)).toBe(8);
	});
});

describe('servingsLabel', () => {
	it('says serving for one and servings otherwise', () => {
		expect(servingsLabel(1)).toBe('1 serving');
		expect(servingsLabel(2)).toBe('2 servings');
		expect(servingsLabel(12)).toBe('12 servings');
	});
});

describe('parseRecipeId', () => {
	it('reads a positive whole number', () => {
		expect(parseRecipeId('1')).toBe(1);
		expect(parseRecipeId('42')).toBe(42);
	});

	it("is null for anything that isn't an id", () => {
		const params = ['', '0', '-1', '1.5', 'abc', '1e3', '0x10', ' 1', '9007199254740993'];
		for (const param of params) expect(parseRecipeId(param)).toBeNull();
	});
});

describe('sourceLink', () => {
	it('links web addresses', () => {
		for (const source of [
			'https://example.com/pound-cake',
			'http://example.com',
			'HTTPS://EXAMPLE.COM',
			'https://example.com/cake?serves=8#glaze'
		]) {
			expect(sourceLink(source)).toEqual({ href: source, rest: '' });
		}
	});

	it('links only the address, keeping the words after it as text', () => {
		expect(sourceLink('https://example.com/cake (we halve the sugar)')).toEqual({
			href: 'https://example.com/cake',
			rest: ' (we halve the sugar)'
		});
		expect(sourceLink("https://example.com/cake - Grandma's version")).toEqual({
			href: 'https://example.com/cake',
			rest: " - Grandma's version"
		});
	});

	it('ends the address at any whitespace, such as a tab or a non-breaking space', () => {
		for (const space of ['\t', '\u00a0']) {
			expect(sourceLink(`https://example.com/cake${space}Grandma`)).toEqual({
				href: 'https://example.com/cake',
				rest: `${space}Grandma`
			});
		}
	});

	it('leaves anything else as text', () => {
		for (const source of [
			'Joy of Cooking, page 512',
			'Grandma',
			'www.example.com',
			'example.com/cake',
			'ftp://example.com/cake',
			'javascript:alert(1)',
			'https:example.com'
		]) {
			expect(sourceLink(source)).toBeNull();
		}
	});
});

describe('groupBySection', () => {
	const row = (id: number, section: string | null) => ({ id, section });

	it('is empty for no ingredients', () => {
		expect(groupBySection([])).toEqual([]);
	});

	it('puts everything in one group when there are no headings', () => {
		expect(groupBySection([row(1, null), row(2, null)])).toEqual([
			{ section: null, rows: [row(1, null), row(2, null)] }
		]);
	});

	it('starts a group wherever the section changes, keeping the order', () => {
		const rows = [row(1, null), row(2, 'Sauce'), row(3, 'Sauce'), row(4, 'Topping')];
		expect(groupBySection(rows)).toEqual([
			{ section: null, rows: [row(1, null)] },
			{ section: 'Sauce', rows: [row(2, 'Sauce'), row(3, 'Sauce')] },
			{ section: 'Topping', rows: [row(4, 'Topping')] }
		]);
	});

	it('shows a heading again when the same section comes back later', () => {
		const rows = [row(1, 'Cake'), row(2, 'Frosting'), row(3, 'Cake')];
		const sections = groupBySection(rows).map((group) => group.section);
		expect(sections).toEqual(['Cake', 'Frosting', 'Cake']);
	});
});

describe('ingredientName', () => {
	it('says the singular for a count of 1 or less (MEA-301)', () => {
		expect(ingredientName('Eggs', 1)).toBe('Egg');
		expect(ingredientName('Yellow Onions', 1)).toBe('Yellow Onion');
		expect(ingredientName('Lemons', 0.5)).toBe('Lemon');
		expect(ingredientName('Potatoes', 1 / 3)).toBe('Potato');
		expect(ingredientName('Jalapeños', 0.125)).toBe('Jalapeño');
	});

	it('keeps the name as stored above 1', () => {
		expect(ingredientName('Eggs', 2)).toBe('Eggs');
		expect(ingredientName('Eggs', 1.125)).toBe('Eggs');
		expect(ingredientName('Yellow Onions', 1.006)).toBe('Yellow Onions');
	});

	it("keeps the name as stored when the amount isn't a count: it has a unit, or there's none", () => {
		expect(ingredientName('Eggs', null)).toBe('Eggs');
	});

	it('leaves names without a known singular as they are', () => {
		// Kidney Beans and Blueberries come by the can or the box, so "1 Kidney Beans" is a can.
		for (const name of ['Asparagus', 'Hummus', 'Kidney Beans', 'Blueberries', 'Egg', 'Pineapple']) {
			expect(ingredientName(name, 1)).toBe(name);
		}
	});

	it('matches whole names, not words in them', () => {
		for (const name of ['Egg Noodles', 'Duck Eggs', 'Eggs Benedict', 'Red Onions, chopped']) {
			expect(ingredientName(name, 1)).toBe(name);
		}
	});

	it('matches names ignoring case, keeping their own letters', () => {
		expect(ingredientName('eggs', 1)).toBe('egg');
		expect(ingredientName('yellow onions', 0.5)).toBe('yellow onion');
		expect(ingredientName('POTATOES', 1)).toBe('POTATO');
		expect(ingredientName('JALAPEÑOS', 1)).toBe('JALAPEÑO');
	});

	it("knows only standard items' singulars, each its plural without the ending", () => {
		for (const [plural, singular] of SINGULARS) {
			expect(STANDARD_ITEMS).toContain(plural);
			expect([`${singular}s`, `${singular}es`]).toContain(plural);
			expect(ingredientName(plural, 1)).toBe(singular);
		}
	});
});

describe('nutritionFacts', () => {
	const none = { calories: null, proteinG: null, carbsG: null, fatG: null };

	it('is empty when nothing was entered', () => {
		expect(nutritionFacts(none)).toEqual([]);
	});

	it('lists only what was entered, in a fixed order, with grams', () => {
		expect(nutritionFacts({ ...none, fatG: 15, calories: 320 })).toEqual([
			{ label: 'Calories', value: '320' },
			{ label: 'Fat', value: '15 g' }
		]);
		expect(nutritionFacts({ calories: 410, proteinG: 12.5, carbsG: 40, fatG: 9 })).toEqual([
			{ label: 'Calories', value: '410' },
			{ label: 'Protein', value: '12.5 g' },
			{ label: 'Carbs', value: '40 g' },
			{ label: 'Fat', value: '9 g' }
		]);
	});

	it('shows a zero that was entered', () => {
		expect(nutritionFacts({ ...none, fatG: 0 })).toEqual([{ label: 'Fat', value: '0 g' }]);
	});
});

describe('roundToHalfStar', () => {
	it('rounds to the nearest half star, halfway up', () => {
		expect(roundToHalfStar(4)).toBe(4);
		expect(roundToHalfStar(4.2)).toBe(4);
		expect(roundToHalfStar(4.25)).toBe(4.5);
		expect(roundToHalfStar(4.5)).toBe(4.5);
		expect(roundToHalfStar(4.7)).toBe(4.5);
		expect(roundToHalfStar(4.75)).toBe(5);
		expect(roundToHalfStar(10 / 3)).toBe(3.5);
	});
});

describe('formatRating', () => {
	it('shows the rounded average and the number of ratings', () => {
		expect(formatRating({ average: 4, count: 1 })).toBe('★ 4 (1)');
		expect(formatRating({ average: 4.25, count: 4 })).toBe('★ 4.5 (4)');
	});
});

describe('ratingLabel', () => {
	it('says the rounded average and how many people rated, in words', () => {
		expect(ratingLabel({ average: 4, count: 1 })).toBe('Rated 4 by 1 person');
		expect(ratingLabel({ average: 4.25, count: 2 })).toBe('Rated 4.5 by 2 people');
	});
});

describe('starsLabel', () => {
	it('says the stars in words', () => {
		expect(starsLabel(1)).toBe('1 star');
		expect(starsLabel(4)).toBe('4 stars');
	});
});

describe('starsText', () => {
	it('shows filled stars, then empty ones up to 5', () => {
		expect(starsText(1)).toBe('★☆☆☆☆');
		expect(starsText(4)).toBe('★★★★☆');
		expect(starsText(5)).toBe('★★★★★');
	});
});
