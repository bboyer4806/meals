import { describe, expect, it } from 'vitest';
import { reconcileEditors, reconcileFields, type DinnerDraft } from './dinner-draft.ts';

describe('reconciling a dinner after a reload', () => {
	it('updates untouched fields and keeps edits, including an emptied serving count', () => {
		const saved = { note: 'Sunday', servings: 4, restaurant: '', label: 'Kids' };
		const draft: DinnerDraft = { saved, fields: { ...saved, servings: null, note: 'typed ' }, dishName: 'Rice' };
		const next = { note: 'Monday', servings: 6, restaurant: 'Diner', label: 'Adults' };
		reconcileFields(draft, next);
		expect(draft.fields).toEqual({ ...next, servings: null, note: 'typed ' });
		expect(draft.saved).toEqual(next);
		expect(draft.dishName).toBe('Rice');
		draft.fields.note = 'Monday';
		reconcileFields(draft, { ...next, note: 'Tuesday' });
		expect(draft.fields.note).toBe('Tuesday');
	});
});

describe('reconciling dinner editors', () => {
	const kids = { editing: { id: 1 } };
	const adults = { editing: { id: 2 } };

	it('holds an unsaved editor when another person clears the date', () => {
		const result = reconcileEditors([kids, adults], [], false, (slot) => slot === kids);
		expect(result).toEqual({ matches: [], held: [kids], unused: [adults] });
	});

	it('keeps surviving dinners in their editors and reuses a missing dinner’s editor', () => {
		const day = [{ id: 2 }, { id: 3 }];
		expect(reconcileEditors([kids, adults], day, false, () => false).matches).toEqual([
			{ slot: adults, target: day[0], same: true },
			{ slot: kids, target: day[1], same: false }
		]);
	});

	it('lets a confirmed clear return to the empty editor', () => {
		expect(reconcileEditors([kids], [], true, () => true).matches).toEqual([
			{ slot: kids, target: null, same: false }
		]);
	});
});
