import { exactAmount, kitchenAmount, type ShownAmount } from './amounts.ts';
import { WORD_UNITS } from './ingredient-text.ts';
import { foldCase } from './text.ts';
import { bestUnit, knownUnit, toBase, unitLabel, type UnitKind } from './units.ts';

// Showing a recipe's amounts at other servings (design 6.6).

/** How much to scale a recipe by. Exactly 1 at its own servings (x / x is exactly 1). */
export function scaleFactor(targetServings: number, recipeServings: number): number {
	return targetServings / recipeServings;
}

/**
 * One ingredient's amount as shown, or null when it has no amount (never scaled, Q33). At the
 * recipe's own servings it's exactly as entered. Otherwise volumes and weights are converted to
 * the unit whose range contains them, and every amount is rounded to kitchen fractions. Custom
 * units and counts keep their unit, though a common word unit follows the number shown, as cup and
 * cups do: "1 clove", "2 cloves" (MEA-208).
 */
export function showAmount(
	amount: number | null,
	unit: string | null,
	factor: number
): string | null {
	if (amount === null) return null;
	// A count has no unit to change, and at the recipe's own servings a unit stays as entered.
	if (unit === null || factor === 1) return withUnit(scaled(amount, factor), unit);
	const known = knownUnit(unit);
	if (known) return showInBestUnit(known.kind, toBase(amount * factor, known));
	const shown = kitchenAmount(amount * factor);
	// Any other custom unit stays as typed.
	const label = RECIPE_WORDS.has(foldCase(unit)) ? typedUnitLabel(unit, shown.value) : unit;
	return `${shown.text} ${label}`;
}

// The words for units that a recipe matches to the amount (6.6), singular and plural.
const RECIPE_WORDS = new Set(WORD_UNITS.flat());

// The words that only what's on hand matches too (6.20).
const STOCK_WORDS = [
	// Known units, which it keeps as typed.
	'teaspoon',
	'tablespoon',
	'fluid ounce',
	'cup',
	'pint',
	'quart',
	'gallon',
	'ounce',
	'pound',
	// What groceries come in.
	'bag',
	'bar',
	'block',
	'box',
	'carton',
	'case',
	'container',
	'jug',
	'pack',
	'packet',
	'pouch',
	'roll',
	'tub',
	'tube'
].map((unit) => [unit, /(?:ch|x)$/.test(unit) ? `${unit}es` : `${unit}s`] as const);

// Abbreviations as typed with an s, which 1 or less drops. Without it, they fit any amount.
const PLURAL_ABBREVIATIONS = ['tsps', 'tbsps', 'pts', 'qts', 'gals', 'lbs'];

// Each form of those, singular or plural, with the ending the plural adds to the singular: "s" or
// "es".
const unitForms = new Map<string, { isPlural: boolean; ending: string }>([
	...[...WORD_UNITS, ...STOCK_WORDS].flatMap(([singular, plural]) => {
		const ending = plural.slice(singular.length);
		return [
			[singular, { isPlural: false, ending }],
			[plural, { isPlural: true, ending }]
		] as const;
	}),
	...PLURAL_ABBREVIATIONS.map((unit) => [unit, { isPlural: true, ending: 's' }] as const)
]);

/**
 * A unit as typed, as shown after an amount: a word for a unit in the singular for 1 or less, and
 * in the plural above 1 (6.6) and for none left on hand (6.20). It's matched ignoring case and keeps
 * its letters, so "Cloves" says "Clove", and the ending it's given is in capitals when it's typed in
 * all capitals, so "CLOVE" says "CLOVES" (MEA-328). Any other unit shows as typed, including g, kg
 * and ml.
 */
export function typedUnitLabel(unit: string, amount: number): string {
	const form = unitForms.get(foldCase(unit));
	const isPlural = amount > 1 || amount === 0;
	if (form === undefined || form.isPlural === isPlural) return unit;
	if (form.isPlural) return unit.slice(0, -form.ending.length);
	return unit + (unit === unit.toUpperCase() ? form.ending.toUpperCase() : form.ending);
}

/**
 * The number showAmount shows for a count, an amount with no unit, which decides between "1 Egg"
 * and "2 Eggs" (MEA-301). Null for an ingredient that isn't a count: one with a unit, or with no
 * amount.
 */
export function shownCount(
	amount: number | null,
	unit: string | null,
	factor: number
): number | null {
	if (amount === null || unit !== null) return null;
	return scaled(amount, factor).value;
}

// An amount as entered at the recipe's own servings, otherwise scaled and rounded to kitchen
// fractions.
function scaled(amount: number, factor: number): ShownAmount {
	return factor === 1 ? exactAmount(amount) : kitchenAmount(amount * factor);
}

/**
 * A volume in tsp or a weight in oz, in the unit whose range contains it (6.6) and rounded to
 * kitchen fractions: "1 1/8 cups".
 */
export function showInBestUnit(kind: UnitKind, base: number): string {
	let unit = bestUnit(kind, base);
	let shown = kitchenAmount(base / unit.size);
	// Rounding can reach the next unit's range: 2.95 tsp rounds to 3 tsp, which is 1 tbsp.
	const roundedUnit = bestUnit(kind, shown.value * unit.size);
	if (roundedUnit !== unit) {
		unit = roundedUnit;
		shown = kitchenAmount(base / unit.size);
	}
	return withUnit(shown, unit.code);
}

// The label follows the number shown, so 1.02 cups shows as "1 cup".
function withUnit(shown: ShownAmount, unit: string | null): string {
	return unit === null ? shown.text : `${shown.text} ${unitLabel(unit, shown.value)}`;
}
