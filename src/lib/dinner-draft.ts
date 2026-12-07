import type { Dinner } from './server/data/dinners.ts';

export type Editing = Pick<Dinner, 'label' | 'type' | 'restaurantName' | 'note' | 'servings'> & {
	id: number | null;
};
export type DinnerFields = { note: string; label: string; restaurant: string; servings: number | null };
type SavedFields = DinnerFields & { servings: number };
export type DinnerDraft = { fields: DinnerFields; saved: SavedFields; dishName: string };

export function fieldsOf(dinner: Editing): SavedFields {
	return { note: dinner.note ?? '', label: dinner.label ?? '', restaurant: dinner.restaurantName ?? '', servings: dinner.servings };
}

/** A reload replaces fields that still match the last saved dinner and keeps edits verbatim. */
export function reconcileFields(draft: DinnerDraft, next: SavedFields): void {
	const { fields, saved } = draft;
	if (fields.note === saved.note) fields.note = next.note;
	if (fields.label === saved.label) fields.label = next.label;
	if (fields.restaurant === saved.restaurant) fields.restaurant = next.restaurant;
	if (fields.servings === saved.servings) fields.servings = next.servings;
	draft.saved = next;
}

/**
 * Match the refreshed dinners to their editors. Keep the same editor for each surviving
 * dinner. When another person cleared the date, hold editors with unsaved details for Save.
 */
export function reconcileEditors<Slot extends { editing: { id: number | null } }, Target extends { id: number }>(
	slots: Slot[], dinners: Target[], own: boolean, hasUnsaved: (slot: Slot) => boolean
) {
	const targets: (Target | null)[] = dinners.length ? dinners : [null];
	const sameDinner = (slot: Slot, target: Target | null) => slot.editing.id === (target?.id ?? null);
	const gone = slots.filter((slot) => !targets.some((target) => sameDinner(slot, target)));
	const held = !own && !dinners.length && !slots.some((slot) => slot.editing.id === null)
		? gone.filter(hasUnsaved) : [];
	const unused = gone.filter((slot) => !held.includes(slot));
	const matches = held.length ? [] : targets.map((target) => {
		const same = slots.find((slot) => sameDinner(slot, target));
		return { target, same: !!same, slot: same ?? unused.shift() };
	});
	return { matches, held, unused };
}
