import { formatQuantity } from './text.ts';

// What the recipe pages show besides amounts and steps (design 7: Recipes, Recipe and Cooking
// view). Amounts are in scaling.ts and steps in steps.ts.

/** The most servings a recipe can be shown at, the editor's limit too. */
export const MAX_SERVINGS = 100;

/** A time in minutes: "45 min", "1 hr" or "1 hr 15 min". */
export function formatMinutes(minutes: number): string {
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (hours === 0) return `${rest} min`;
	return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

/** Prep plus cook time, counting a missing one as none. Null when neither is set. */
export function totalMinutes(prep: number | null, cook: number | null): number | null {
	if (prep === null && cook === null) return null;
	return (prep ?? 0) + (cook ?? 0);
}

/**
 * The servings to show a recipe at, from the page's `?servings=`: a whole number from 1 to 100.
 * Anything else, or no param, means the recipe's own servings.
 */
export function targetServings(param: string | null, recipeServings: number): number {
	if (param === null || !/^\d+$/.test(param)) return recipeServings;
	const servings = Number(param);
	return servings >= 1 && servings <= MAX_SERVINGS ? servings : recipeServings;
}

/** "1 serving", "8 servings". */
export function servingsLabel(servings: number): string {
	return servings === 1 ? '1 serving' : `${servings} servings`;
}

/** The dish id in a recipe page's path, or null when it isn't one. */
export function parseRecipeId(param: string): number | null {
	if (!/^\d+$/.test(param)) return null;
	const id = Number(param);
	return id > 0 && Number.isSafeInteger(id) ? id : null;
}

/**
 * A source that starts with a web address, split into the address to link and the rest, which
 * the Recipe page shows after the link as text (section 7, MEA-158). The address ends at the
 * first space or other whitespace, which an address can't hold, so words typed after it, such as
 * "(we halve the sugar)", stay out of the link. The rest starts with that space, so the two
 * together are the source. Null for any other source, such as a book, which is plain text.
 */
export function sourceLink(source: string): { href: string; rest: string } | null {
	const href = /^https?:\/\/\S*/i.exec(source)?.[0];
	return href === undefined ? null : { href, rest: source.slice(href.length) };
}

/** An ingredient as the recipe pages show it. The data layer's DishIngredient is one. */
export type IngredientRow = {
	id: number;
	section: string | null;
	amount: number | null;
	unit: string | null;
	itemName: string;
	prepNote: string | null;
};

/**
 * Ingredients grouped under their section headings (Q31), in order. Each row stores its own
 * section, so a heading starts wherever the section changes. Rows before the first heading have
 * none.
 */
export function groupBySection<T extends { section: string | null }>(
	rows: readonly T[]
): { section: string | null; rows: T[] }[] {
	const groups: { section: string | null; rows: T[] }[] = [];
	for (const row of rows) {
		const group = groups.at(-1);
		if (group && group.section === row.section) group.rows.push(row);
		else groups.push({ section: row.section, rows: [row] });
	}
	return groups;
}

/** Nutrition per serving (Q31b), only the values that were entered. */
export function nutritionFacts(dish: {
	calories: number | null;
	proteinG: number | null;
	carbsG: number | null;
	fatG: number | null;
}): { label: string; value: string }[] {
	const facts = [
		{ label: 'Calories', value: dish.calories, unit: '' },
		{ label: 'Protein', value: dish.proteinG, unit: ' g' },
		{ label: 'Carbs', value: dish.carbsG, unit: ' g' },
		{ label: 'Fat', value: dish.fatG, unit: ' g' }
	];
	return facts.flatMap(({ label, value, unit }) =>
		value === null ? [] : [{ label, value: `${formatQuantity(value)}${unit}` }]
	);
}

/** An average of 1 to 5 stars to the nearest half star; halfway rounds up, so 4.25 is 4.5. */
export function roundToHalfStar(average: number): number {
	return Math.round(average * 2) / 2;
}

/** The household's rating as the Recipe and Recipes pages show it: "★ 4.5 (2)" (section 7). */
export function formatRating(rating: { average: number; count: number }): string {
	return `★ ${roundToHalfStar(rating.average)} (${rating.count})`;
}

/**
 * The household's rating in words, for screen readers: "Rated 4.5 by 2 people", "Rated 4 by 1
 * person" (section 7, MEA-175).
 */
export function ratingLabel(rating: { average: number; count: number }): string {
	const people = rating.count === 1 ? '1 person' : `${rating.count} people`;
	return `Rated ${roundToHalfStar(rating.average)} by ${people}`;
}

/** 1 to 5 stars in words, for screen readers: "1 star", "4 stars". */
export function starsLabel(stars: number): string {
	return stars === 1 ? '1 star' : `${stars} stars`;
}

/** One person's 1 to 5 stars as the Recipe page lists them, filled then empty: "★★★★☆". */
export function starsText(stars: number): string {
	return '★'.repeat(stars) + '☆'.repeat(5 - stars);
}
