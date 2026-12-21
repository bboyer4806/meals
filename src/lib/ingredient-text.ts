import { NORMALIZE_MAX_LENGTH, normalizeName } from './text.ts';
import { knownUnit, normalizeUnit } from './units.ts';

// A recipe's ingredients written as lines of text, as the recipe editor's Ingredients box and
// Import recipes take them (design 7, Edit recipe; MEA-300): reading each line, such as "1 1/2
// cups flour, sifted", as a section heading or an ingredient's amount, unit, item and prep note,
// and writing an ingredient's parts back as a line that reads the same. The parts are text, which
// saving checks and stores (design 6.5).

export type IngredientParts = { amount: string; unit: string; item: string; prepNote: string };

/**
 * A line of ingredients as read: a section heading, which applies to the ingredients after it
 * up to the next one and ends the section above it when blank, an ingredient's parts, or a line
 * that can't be read, with what to fix.
 */
export type IngredientLine =
	| { kind: 'section'; heading: string }
	| ({ kind: 'ingredient' } & IngredientParts)
	| { kind: 'unreadable'; problem: string };

/**
 * A line of the Ingredients box: its number, from 1, the line as normalizeName leaves it, and
 * what it reads as, or null when it's blank. A line too long to normalize (text.ts) isn't read:
 * its text is as written, and it's unreadable.
 */
export type NumberedLine = { number: number; text: string; read: IngredientLine | null };

// What's wrong with a unit's brackets that are empty or never closed (MEA-300).
const BRACKETS = 'put the unit between [ and ], like [bags]';

/**
 * Words that aren't known units (6.5) but often follow an amount, as singular and plural. A scaled
 * amount shows the one that matches it (6.6, MEA-208).
 */
export const WORD_UNITS: readonly (readonly [singular: string, plural: string])[] = [
	'bottle',
	'bunch',
	'can',
	'clove',
	'dash',
	'handful',
	'head',
	'jar',
	'package',
	'piece',
	'pinch',
	'slice',
	'sprig',
	'stick'
].map((unit) => [unit, /(?:ch|sh)$/.test(unit) ? `${unit}es` : `${unit}s`] as const);

// Units that aren't known units but often follow an amount: the word units, and g, kg and ml, also
// with an s.
const COMMON_UNITS = new Set([
	...WORD_UNITS.flat(),
	...['g', 'kg', 'ml'].flatMap((unit) => [unit, `${unit}s`])
]);

// One amount as parseAmount reads it: "1 1/2", "1-1/2", "1/2", "1½", "½", "1.5" or ".5". Also
// a whole number and a fraction joined by "and" or "&", as in "1 and 1/2" or "1 & ½" (MEA-242),
// where the fraction can be a half, a third or a quarter in words, as in "1 and a half" (MEA-257).
const FRACTIONS = '¼½¾⅓⅔⅛⅜⅝⅞';
// A half, a third and a quarter in words, and each one as parseAmount reads it (MEA-257).
const WORD_FRACTIONS = { half: '1/2', third: '1/3', quarter: '1/4' } as const;
const WORDS = Object.keys(WORD_FRACTIONS).join('|');
// The "and" or "&" between a whole number and a fraction (MEA-242, MEA-257).
const AND = '\\s+(?:and|&)\\s+';
const SINGLE =
	`(?:\\d+(?:${AND}|\\s*)[${FRACTIONS}]|[${FRACTIONS}]|\\d+${AND}a\\s+(?:${WORDS})|` +
	`\\d+(?:${AND}|\\s+|\\s*-\\s*)\\d+\\s*[/⁄]\\s*\\d+|` +
	`\\d+\\s*[/⁄]\\s*\\d+|\\d+(?:\\.\\d*)?|\\.\\d+)`;
// The "and" or "&" in "1 and 1/2", and a fraction in words, as in "1 and a half", which
// parseAmount doesn't read (MEA-242, MEA-257).
const AND_PATTERN = new RegExp(AND, 'i');
const WORD_PATTERN = new RegExp(`a\\s+(${WORDS})`, 'i');
// The amount, then the rest after a space, a comma or a unit's opening bracket, or nothing.
const END = '(?=[\\s,[]|$)';
const AMOUNT = new RegExp(`^(${SINGLE})${END}`, 'i');
// What joins two amounts in a range: "2-3", "2 to 3", "½ or 1", or an en or em dash.
const JOIN = '\\s*(?:-|–|—|to\\b|or\\b)\\s*';
const RANGE = new RegExp(`^(${SINGLE})${JOIN}(${SINGLE})${END}`, 'i');
// An amount or a range with letters written onto it, as in "500g" or "1/2cup" (MEA-74).
const ATTACHED = new RegExp(`^${SINGLE}(?:${JOIN}${SINGLE})?(?=[a-z])`, 'i');
// Text in parentheses, such as the size in "1 (14 oz) can", and the space after it (MEA-74).
const PARENTHESES = /^\(([^()]*)\)\s*/;
// The "of" in "2 cloves of garlic", and the space after it (MEA-74).
const OF = /^of(?:\s|$)/i;

/** The unit the words start with, as many words as it takes, or null for none. */
function leadingUnit(words: string[]): { unit: string; length: number } | null {
	// "fl oz" and "fluid ounces" are two words.
	for (const length of [2, 1]) {
		if (words.length < length) continue;
		const text = words.slice(0, length).join(' ');
		const unit = normalizeUnit(text);
		if (unit !== null && (knownUnit(unit) || COMMON_UNITS.has(unit.toLowerCase()))) {
			return { unit: text, length };
		}
	}
	return null;
}

/**
 * The text with a space after an amount that has its unit written onto it, so "500g flour" reads
 * as "500 g flour". Letters that aren't a unit stay on, so "7UP" doesn't start with an amount.
 */
function spaceOutUnit(text: string): string {
	const amount = ATTACHED.exec(text)?.[0];
	if (amount === undefined) return text;
	const rest = text.slice(amount.length);
	return leadingUnit(rest.split(' ')) ? `${amount} ${rest}` : text;
}

/**
 * The amount as the editor reads it (design 6.5), so "1 and 1/2" is "1 1/2" (MEA-242) and
 * "1 & a half" is too (MEA-257).
 */
function editorAmount(amount: string): string {
	return amount
		.replace(AND_PATTERN, ' ')
		.replace(
			WORD_PATTERN,
			(_words, word: string) => WORD_FRACTIONS[word.toLowerCase() as keyof typeof WORD_FRACTIONS]
		);
}

/** The text inside the parentheses the text starts with, or '', and the text after them. */
function leadingParentheses(text: string): [inside: string, rest: string] {
	const found = PARENTHESES.exec(text);
	if (!found) return ['', text];
	const [whole, inside = ''] = found;
	return [inside.trim(), text.slice(whole.length)];
}

/**
 * The text between the character `text` starts with, such as [ or ", and the first `close`
 * after it, and the text after that. Two `close` in a row stand for one inside, so any text can
 * be written between them (ingredientLine). Null when nothing closes it.
 */
function enclosed(text: string, close: string): { inside: string; rest: string } | null {
	let inside = '';
	for (let at = 1; at < text.length; at += 1) {
		const char = text.charAt(at);
		if (char !== close) {
			inside += char;
		} else if (text.charAt(at + 1) === close) {
			inside += close;
			at += 1;
		} else {
			return { inside, rest: text.slice(at + 1) };
		}
	}
	return null;
}

/**
 * The item and the prep note: an item in quotes followed by the end or a comma is read as
 * written, so it can hold a comma or start with a number or a unit (MEA-300). Otherwise the item
 * runs to the first comma, quotes and all, as in '"00" flour'. The rest is the prep note.
 */
function itemAndNote(text: string): [item: string, note: string] {
	const quoted = text.startsWith('"') ? enclosed(text, '"') : null;
	const after = quoted?.rest.trimStart();
	if (quoted && after !== undefined && (after === '' || after.startsWith(','))) {
		return [quoted.inside.trim(), after.slice(1).trim()];
	}
	const comma = text.indexOf(',');
	if (comma === -1) return [text.trim(), ''];
	return [text.slice(0, comma).trim(), text.slice(comma + 1).trim()];
}

/**
 * An ingredient's parts (design 7, Edit recipe and Import recipes). It starts with an amount, or
 * a range whose first amount is the amount and which goes in the prep note as "2 to 3" (design
 * 2.3). An "and" or "&" between a whole number and a fraction is left out of an amount, and a
 * half, a third or a quarter in words is written as a fraction. A unit in brackets after the
 * amount is the unit whatever it says, as in "2 [bags] spinach" (MEA-300), and brackets that are
 * empty or never closed make the line unreadable. A bracketed unit with no amount before it is
 * still the unit, which saving then asks an amount for. Otherwise a known unit or a common one
 * (clove, can, pinch, slice, stick and others) after an amount is the unit, also when it's
 * written onto the amount, as in "500g"; any other word starts the item. Text in parentheses
 * right after the amount or the unit, such as a size, goes in the prep note, and an "of" after
 * the unit is left out. The item runs to the first comma, unless it's in quotes (itemAndNote),
 * and the rest is the prep note.
 *
 * "1 1/2 cups flour, sifted" is 1 1/2, cups, flour and sifted. "1 and 1/3 cup flour" is 1 1/3,
 * cup and flour, and "1 & a half cups milk" is 1 1/2, cups and milk. "1 (14 oz) can of
 * tomatoes" is 1, can, tomatoes and 14 oz. "3 eggs" has no unit, and "Salt, to taste" has no
 * amount or unit. '1 "Pound cake mix"' has no unit either.
 *
 * `text` is a line its caller has normalized (normalizeName), as ingredientLines and Import
 * recipes do. Normalizing it again would refuse a line normalizing made longer than it takes,
 * such as one it put joiners in (text.ts, MEA-235).
 */
export function splitIngredient(
	text: string
): Extract<IngredientLine, { kind: 'ingredient' | 'unreadable' }> {
	let rest = spaceOutUnit(text);
	let amount = '';
	let range = '';
	const single = AMOUNT.exec(rest);
	// "1-1/2" reads as both, and is one amount. "2 to 3" also starts with the amount 2.
	const ranged = RANGE.exec(rest);
	if (ranged && (!single || ranged[0].length > single[0].length)) {
		const [whole, first = '', last = ''] = ranged;
		amount = editorAmount(first);
		range = `${amount} to ${editorAmount(last)}`;
		rest = rest.slice(whole.length);
	} else if (single) {
		const [whole, first = ''] = single;
		amount = editorAmount(first);
		rest = rest.slice(whole.length);
	}
	rest = rest.trim();

	let unit = '';
	// What's in parentheses after the amount, as in "1 (14 oz) can", and after the unit, as in
	// "1 cup (240 ml) milk".
	let afterAmount = '';
	let afterUnit = '';
	if (amount !== '') [afterAmount, rest] = leadingParentheses(rest);
	if (rest.startsWith('[')) {
		const bracketed = enclosed(rest, ']');
		if (bracketed === null || bracketed.inside.trim() === '') {
			return { kind: 'unreadable', problem: BRACKETS };
		}
		unit = bracketed.inside.trim();
		rest = bracketed.rest.trim();
	} else if (amount !== '') {
		const words = rest.split(' ');
		const found = leadingUnit(words);
		if (found) {
			unit = found.unit;
			rest = words.slice(found.length).join(' ');
		}
	}
	if (unit !== '') {
		[afterUnit, rest] = leadingParentheses(rest);
		rest = rest.replace(OF, '');
	}

	const [item, note] = itemAndNote(rest);
	const prepNote = [range, afterAmount, afterUnit, note].filter((part) => part !== '').join(', ');
	return { kind: 'ingredient', amount, unit, item, prepNote };
}

/**
 * A line of ingredients that isn't blank, normalized (normalizeName): a heading when it starts
 * with #, as in "# For the sauce", where a # alone ends the section above it, or else an
 * ingredient (splitIngredient).
 */
export function readIngredientLine(line: string): IngredientLine {
	if (line.startsWith('#')) return { kind: 'section', heading: line.slice(1).trim() };
	return splitIngredient(line);
}

/** The lines of text, split at each line break, however a browser or a file writes them. */
export function splitLines(text: string): string[] {
	return text.split(/\r\n?|\n/);
}

/**
 * Each line of the Ingredients box, read (design 7, Edit recipe; MEA-300). Blank lines read as
 * nothing but keep their numbers, so a problem's line number is the line's in the box.
 */
export function ingredientLines(text: string): NumberedLine[] {
	return splitLines(text).map((sent, index): NumberedLine => {
		const number = index + 1;
		if (sent.length > NORMALIZE_MAX_LENGTH) {
			const problem = `keep each line under ${NORMALIZE_MAX_LENGTH} characters`;
			return { number, text: sent, read: { kind: 'unreadable', problem } };
		}
		const line = normalizeName(sent);
		return { number, text: line, read: line === '' ? null : readIngredientLine(line) };
	});
}

/** Whether the line reads as exactly these parts. The line is normalized, as parts' text is. */
function readsAs(line: string, parts: IngredientParts): boolean {
	const read = readIngredientLine(line);
	return (
		read.kind === 'ingredient' &&
		read.amount === parts.amount &&
		read.unit === parts.unit &&
		read.item === parts.item &&
		read.prepNote === parts.prepNote
	);
}

/**
 * An ingredient's parts as one line of the Ingredients box, written as plainly as reads back as
 * the same parts, so a saved recipe opens and saves again unchanged (design 7, Edit recipe;
 * MEA-300): "1 1/2 cups flour, sifted". A unit that wouldn't be read as one goes in brackets, as
 * in "2 [bags] spinach", and an item that wouldn't be read whole goes in quotes, such as one with
 * a comma or one that would start with a unit, as in '1 "Pound cake mix"'. Doubling a bracket or
 * a quote inside them keeps it (enclosed). The parts are normalized text, as stored or read.
 */
export function ingredientLine(parts: IngredientParts): string {
	const units = parts.unit === '' ? [''] : [parts.unit, `[${parts.unit.replaceAll(']', ']]')}]`];
	for (const item of [parts.item, `"${parts.item.replaceAll('"', '""')}"`]) {
		for (const unit of units) {
			const start = [parts.amount, unit, item].filter((part) => part !== '').join(' ');
			const line = parts.prepNote === '' ? start : `${start}, ${parts.prepNote}`;
			if (readsAs(line, parts)) return line;
		}
	}
	// A unit in brackets and an item in quotes always read back as they are.
	throw new Error(`${JSON.stringify(parts)} can't be written as a line`);
}
