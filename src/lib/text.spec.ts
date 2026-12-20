import { describe, expect, it } from 'vitest';
import { foldCase, formatQuantity, joinAnd, NORMALIZE_MAX_LENGTH, normalizeName } from './text.ts';

// A run of combining marks of two classes, which normalizing reorders: slow to normalize when long.
const MARKS = 'a' + '\u0301\u0316'.repeat(NORMALIZE_MAX_LENGTH);

/** The first `count` of MARKS' marks, all non-starters. */
function marks(count: number): string {
	return '\u0301\u0316'.repeat(count).slice(0, count);
}

/** What normalizing puts in a run of more than 30 non-starters (MEA-235). */
const JOINER = '\u034f';

describe('normalizeName', () => {
	it('trims and collapses spaces', () => {
		expect(normalizeName('  Paper   towels ')).toBe('Paper towels');
	});

	it('refuses text too long to normalize quickly (MEA-64)', () => {
		expect(normalizeName('a'.repeat(NORMALIZE_MAX_LENGTH))).toHaveLength(NORMALIZE_MAX_LENGTH);
		expect(() => normalizeName('a'.repeat(NORMALIZE_MAX_LENGTH + 1))).toThrow(
			'Text of 10001 characters is too long to normalize'
		);
		expect(() => normalizeName(MARKS)).toThrow('too long to normalize');
	});

	it('puts a joiner in a run of marks before it passes 30 (MEA-235)', () => {
		expect(normalizeName(`a${marks(29)}`)).toBe(`a${marks(29)}`.normalize('NFC'));
		expect(normalizeName(`a${marks(30)}`)).toBe(`a${marks(30)}`.normalize('NFC'));
		// The 31st is an acute accent.
		expect(normalizeName(`a${marks(31)}`)).toBe(`${normalizeName(`a${marks(30)}`)}${JOINER}\u0301`);
	});

	it('counts the accents in letters, and only marks normalizing sorts (MEA-235)', () => {
		// é is an e and an acute accent. The 30th mark is a grave accent below.
		expect(normalizeName(`\u00e9${marks(29)}`)).not.toContain(JOINER);
		expect(normalizeName(`\u00e9${marks(30)}`)).toBe(
			`${normalizeName(`\u00e9${marks(29)}`)}${JOINER}\u0316`
		);
		// An enclosing circle is a mark that isn't sorted.
		expect(normalizeName(`a${'\u20dd'.repeat(40)}`)).toBe(`a${'\u20dd'.repeat(40)}`);
	});

	it('takes the longest text of marks with a joiner after each 30 (MEA-235)', () => {
		const name = normalizeName(`a${marks(NORMALIZE_MAX_LENGTH - 1)}`);
		// The a with its accent and 29 marks, then 9,970 more marks in runs of 30, and 9 over.
		expect(name.split(JOINER).map((run) => run.length)).toEqual([...Array(333).fill(30), 9]);
	});

	it('puts in no more joiners when normalizing again (MEA-235)', () => {
		const name = normalizeName(`a${marks(100)}`);
		expect(name.split(JOINER)).toHaveLength(4);
		expect(normalizeName(name)).toBe(name);
		// A joiner already in the run is kept, and keeps the run short enough.
		const joined = `a${marks(30)}${JOINER}${marks(30)}`;
		expect(normalizeName(joined)).toBe(joined.normalize('NFC'));
	});
});

describe('foldCase', () => {
	// Escapes, so an editor can't quietly turn the accents into single characters.
	it('matches accented letters whichever way they were typed', () => {
		expect(foldCase('CAF\u00c9')).toBe(foldCase('Cafe\u0301'));
		expect(foldCase('J\u030cicama')).toBe(foldCase('\u01f0icama'));
		// Also with a joiner in the run of marks after them (MEA-235).
		expect(foldCase(`CAF\u00c9${marks(30)}`)).toBe(foldCase(`Cafe\u0301${marks(30)}`));
	});

	it('refuses text too long to normalize quickly (MEA-64)', () => {
		expect(foldCase('A'.repeat(NORMALIZE_MAX_LENGTH))).toBe('a'.repeat(NORMALIZE_MAX_LENGTH));
		expect(() => foldCase('A'.repeat(NORMALIZE_MAX_LENGTH + 1))).toThrow(
			'Text of 10001 characters is too long to normalize'
		);
		expect(() => foldCase(MARKS)).toThrow('too long to normalize');
	});

	it('puts a joiner in a run of marks before it passes 30 (MEA-235)', () => {
		expect(foldCase(`A${marks(29)}`)).toBe(`a${marks(29)}`.normalize('NFC'));
		expect(foldCase(`A${marks(30)}`)).toBe(`a${marks(30)}`.normalize('NFC'));
		expect(foldCase(`A${marks(31)}`)).toBe(`${foldCase(`A${marks(30)}`)}${JOINER}\u0301`);
	});

	it('takes the longest text of marks with a joiner after each 30 (MEA-235)', () => {
		const folded = foldCase(`A${marks(NORMALIZE_MAX_LENGTH - 1)}`);
		expect(folded.split(JOINER).map((run) => run.length)).toEqual([...Array(333).fill(30), 9]);
	});

	it('puts in no more joiners when folding again, or folding a normalized name (MEA-235)', () => {
		const folded = foldCase(`A${marks(100)}`);
		expect(folded.split(JOINER)).toHaveLength(4);
		expect(foldCase(folded)).toBe(folded);
		expect(foldCase(normalizeName(`A${marks(100)}`))).toBe(folded);
	});
});

describe('formatQuantity', () => {
	it('drops trailing zeros', () => {
		expect(formatQuantity(2)).toBe('2');
		expect(formatQuantity(1.5)).toBe('1.5');
		expect(formatQuantity(1 / 3)).toBe('0.33');
	});

	it('shows an amount above zero as at least 0.01 (MEA-92)', () => {
		expect(formatQuantity(0.004)).toBe('0.01');
		expect(formatQuantity(1e-17)).toBe('0.01');
		expect(formatQuantity(0)).toBe('0');
	});
});

describe('joinAnd', () => {
	it('lists one, two or more in words', () => {
		expect(joinAnd([])).toBe('');
		expect(joinAnd(['Salt'])).toBe('Salt');
		expect(joinAnd(['Salt', 'Pepper'])).toBe('Salt and Pepper');
		expect(joinAnd(['Salt', 'Pepper', 'Cumin'])).toBe('Salt, Pepper and Cumin');
	});
});
