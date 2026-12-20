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
	return `${shown.text} ${customUnitLabel(unit, shown.value)}`;
}

// Each form of the common word units (ingredient-text.ts), singular or plural, with the ending
// the plural adds to the singular: "s" or "es".
const wordUnitForms = new Map<string, { isPlural: boolean; ending: string }>(
	WORD_UNITS.flatMap(([singular, plural]) => {
		const ending = plural.slice(singular.length);
		return [
			[singular, { isPlural: false, ending }],
			[plural, { isPlural: true, ending }]
		] as const;
	})
);

/**
 * A custom unit as shown after a scaled amount (6.6): a common word unit in the singular for 1 or
 * less and in the plural above 1. It's matched ignoring case and keeps its letters, so "Cloves"
 * says "Clove". Any other unit shows as stored, including g, kg and ml.
 */
function customUnitLabel(unit: string, amount: number): string {
	const form = wordUnitForms.get(foldCase(unit));
	if (form === undefined || form.isPlural === (amount > 1)) return unit;
	return form.isPlural ? unit.slice(0, -form.ending.length) : unit + form.ending;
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
