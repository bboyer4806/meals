/**
 * The longest text normalizeName and foldCase take. Unicode normalization (NFC) takes time that
 * grows with the square of a run of combining marks, so millions would hold up the server for
 * every household for half an hour (MEA-64). streamSafe breaks up such runs, so normalizing takes
 * time in proportion to the text's length (MEA-235), which this limit still bounds. Text people
 * send is checked before it's normalized: a name against its own limit (sentMax in
 * server/forms.ts), and longer text, such as an imported cell, against this one.
 */
export const NORMALIZE_MAX_LENGTH = 10_000;

/**
 * The most text one import normalizes in all: a file of recipes, or a page's recipe (design 4.5).
 * Each piece is checked against NORMALIZE_MAX_LENGTH, but the pieces add up: a 5 MB page of them
 * took about 20 seconds (MEA-234). This many take under a second however they're written, and
 * the longest recipe the editor takes holds about 30,000.
 */
export const IMPORT_MAX_LENGTH = 100_000;

/** Throws for text longer than NORMALIZE_MAX_LENGTH, which a check before this one missed. */
function requireNormalizable(text: string): void {
	if (text.length > NORMALIZE_MAX_LENGTH) {
		throw new Error(`Text of ${text.length} characters is too long to normalize`);
	}
}

/** The most non-starters in a row that streamSafe leaves, as Unicode's process does (UAX #15). */
const MAX_NON_STARTERS = 30;

/** U+034F COMBINING GRAPHEME JOINER: shows as nothing, and is a starter. */
const JOINER = '\u034f';

/**
 * Whether a character that doesn't decompose is a non-starter: a mark with a combining class
 * other than 0, which normalizing sorts among the marks next to it. Between marks of the highest
 * and lowest classes, 240 and 1, only a non-starter changes their order.
 */
function isNonStarter(char: string): boolean {
	const probe = `\u0345${char}\u0334`;
	return probe.normalize('NFD') !== probe;
}

/**
 * The text with a joiner put in wherever a run of non-starters would pass 30, as Unicode's
 * Stream-Safe Text Process does (UAX #15), so normalizing it takes time in proportion to its
 * length (design 4.5, MEA-235). Each character counts as it fully decomposes (NFKD): é is e and
 * an accent. Text without such runs, including text this already went through, is unchanged.
 */
function streamSafe(text: string): string {
	// The non-starters at the end of the text so far.
	let run = 0;
	let safe = '';
	for (const char of text) {
		// ASCII doesn't decompose, and is all starters.
		if (char < '\u0080') {
			run = 0;
			safe += char;
			continue;
		}
		const parts = Array.from(char.normalize('NFKD'), isNonStarter);
		const starter = parts.indexOf(false);
		const leading = starter === -1 ? parts.length : starter;
		if (run + leading > MAX_NON_STARTERS) {
			safe += JOINER;
			run = 0;
		}
		safe += char;
		run = starter === -1 ? run + parts.length : parts.length - 1 - parts.lastIndexOf(false);
	}
	return safe;
}

/** The text in NFC, with joiners put in first so it takes time in proportion to its length. */
function streamSafeNfc(text: string): string {
	return streamSafe(text).normalize('NFC');
}

/** Trims a name and collapses runs of spaces, so "  Paper   towels " becomes "Paper towels". */
export function normalizeName(name: string): string {
	requireNormalizable(name);
	return streamSafeNfc(name).trim().replace(/\s+/g, ' ');
}

/** Folds case for matching names, including non-ASCII letters: "Éclairs" matches "éclairs". */
export function foldCase(text: string): string {
	requireNormalizable(text);
	// Normalized again because lowercasing can undo NFC: a capital J with a caron has no
	// single-character form, but the lowercase one does.
	return streamSafeNfc(streamSafeNfc(text).toLowerCase());
}

/** A search key for suggestions and substring searches. Identity still uses foldCase. */
export function searchKey(text: string): string {
	return foldCase(text).normalize('NFD').replace(/\p{M}/gu, '');
}

/** Shows a quantity without trailing zeros: 2, 1.5, 0.33. */
export function formatQuantity(quantity: number): string {
	// The smallest amount shown, so an amount above zero never reads as 0 (6.5, MEA-92).
	if (quantity > 0 && quantity < 0.01) return '0.01';
	return String(Math.round(quantity * 100) / 100);
}

/** A list in words: "Salt", "Salt and Pepper", or "Salt, Pepper and Cumin". */
export function joinAnd(parts: string[]): string {
	if (parts.length <= 1) return parts[0] ?? '';
	return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
