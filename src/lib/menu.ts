// The menu's shared rules (design 6.9 and 7, Menu and Dinner): dinner types, dish roles and
// weeks, for the pages and the server alike. Dates are YYYY-MM-DD text in the household's time
// zone (design 5), so the date math here works on calendar dates in UTC and never on instants.

import { joinAnd } from './text.ts';

export const DINNER_TYPES = ['cook', 'eat_out', 'going', 'leftovers'] as const;
export type DinnerType = (typeof DINNER_TYPES)[number];

export const DINNER_TYPE_LABELS: Record<DinnerType, string> = {
	cook: 'Cooking at home',
	eat_out: 'Eating out',
	going: 'Bringing a dish',
	leftovers: 'Leftovers'
};

/** Cooking at home and Bringing a dish have dishes and servings; the others only a note (Q26). */
export function hasDishes(type: DinnerType): boolean {
	return type === 'cook' || type === 'going';
}

/** Why a dish can't go on a dinner of the other types. */
export const NO_DISHES = 'Switch to Cooking at home or Bringing a dish to add dishes';

/** Why a change the page made for a date's dinners is refused when someone changed them since. */
export const DINNER_CHANGED = 'Someone changed this dinner since you opened it.';

/**
 * What Add a dinner's sheet and a request's Add sheet say in place of DINNER_CHANGED, as they ask
 * again from the date's dinners as they are now (MEA-146).
 */
export const DAY_CHANGED = "This day's dinners changed. Check the labels and try again.";

/** Only Eating out has a restaurant, an optional name as typed (6.9). */
export function hasRestaurant(type: DinnerType): boolean {
	return type === 'eat_out';
}

/** In the order a dinner lists its dishes (6.9). */
export const DISH_ROLES = ['main', 'side', 'dessert', 'other'] as const;
export type DishRole = (typeof DISH_ROLES)[number];

export const DISH_ROLE_LABELS: Record<DishRole, string> = {
	main: 'Main',
	side: 'Side',
	dessert: 'Dessert',
	other: 'Other'
};

/** A dish added to a dinner starts as Main when it's the first, and Side after (6.9). */
export function defaultRole(dishCount: number): DishRole {
	return dishCount === 0 ? 'main' : 'side';
}

/** A date can have this many dinners, such as one for the kids and one for the adults (6.9). */
export const MAX_DINNERS = 5;

/** A dinner's label, such as "Kids", on a date with more than one dinner (6.9). */
export const DINNER_LABEL_MAX = 30;

/** A dinner's note can hold a long plan, such as a whole evening's notes. */
export const DINNER_NOTE_MAX = 2500;

/** A request's note added to the end of a dinner's note, on a line of its own (6.12). */
export function appendNote(note: string, added: string): string {
	return note === '' ? added : `${note}\n${added}`;
}

/**
 * What leaving a date's page would lose from one of its dinners (design 7, Dinner): the dinner's
 * label on a date with more than one (6.9), or null; what Save would keep, the note alone or
 * other changes; and a dish name typed and not added, as it would be added, or empty (MEA-127).
 */
export type Unkept = { label: string | null; unsaved: 'note' | 'changes' | null; dish: string };

/**
 * What leaving a date's page asks, once for all its dinners (design 7, Dinner). On a date with
 * more than one dinner, it names each dinner with something typed, so after Save under one, the
 * question doesn't seem to be about the dinner just saved (MEA-126). Otherwise it names a dish
 * typed, since right after Save "without saving" would seem not to apply (MEA-127), and says
 * "may", since Back or Forward brings back what was typed (MEA-240).
 */
export function leaveQuestion(unkept: Unkept[]): string {
	if (!unkept.every((dinner): dinner is Unkept & { label: string } => dinner.label !== null)) {
		const dishes = unkept.map((dinner) => dinner.dish).filter((dish) => dish !== '');
		const leave =
			dishes.length === 0 ? 'Leave without saving?' : `Leave without adding ${joinAnd(dishes)}?`;
		return `${leave} What you typed may be lost.`;
	}
	const named = unkept.map(({ label, unsaved, dish }) => {
		const what: string[] = [];
		if (unsaved === 'note') what.push("a note you haven't saved");
		if (unsaved === 'changes') what.push("changes you haven't saved");
		if (dish !== '') what.push(`${dish} you haven't added`);
		return `${label} has ${what.join(' and ')}.`;
	});
	return `${named.join(' ')} Leave anyway?`;
}

/**
 * A request's dish or restaurant name (the recipe editor's limit for a dish name) and note
 * (6.12).
 */
export const REQUEST_NAME_MAX = 80;
export const REQUEST_NOTE_MAX = 200;

/** An Eating out dinner's restaurant, as long as a request's, so a requested one fits (6.12). */
export const DINNER_RESTAURANT_MAX = REQUEST_NAME_MAX;

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(date: string): Date {
	const day = new Date(`${date}T00:00:00Z`);
	if (Number.isNaN(day.getTime())) throw new Error(`Not a date: ${date}`);
	return day;
}

/** Whether text is a real calendar date written YYYY-MM-DD. */
export function isDate(text: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
	const day = new Date(`${text}T00:00:00Z`);
	// A day that doesn't exist, such as Feb 30, rolls over into the next month.
	return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
}

/** The date some days later, or earlier for a negative number. */
export function addDays(date: string, days: number): string {
	const day = utcDay(date);
	day.setUTCDate(day.getUTCDate() + days);
	return day.toISOString().slice(0, 10);
}

/** How many days from one date to another, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
	return Math.round((utcDay(to).getTime() - utcDay(from).getTime()) / DAY_MS);
}

/** The Sunday that starts a date's week (Q27b). */
export function weekStart(date: string): string {
	return addDays(date, -utcDay(date).getUTCDay());
}

/** The seven dates of the week that starts on `start`. */
export function weekDates(start: string): string[] {
	return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

// "Sat, Dec 6", which a party list's name has without the comma.
const PARTY_DATE = new Intl.DateTimeFormat('en-US', {
	timeZone: 'UTC',
	weekday: 'short',
	month: 'short',
	day: 'numeric'
});

/**
 * The name a new party list starts with when a dinner's ingredients go on it (6.15, MEA-268): the
 * dinner's label, or "Party" when it has none, and its date, such as "Party Sat Dec 6".
 */
export function partyListNameFor(label: string | null, date: string): string {
	return `${label ?? 'Party'} ${PARTY_DATE.format(utcDay(date)).replace(',', '')}`;
}
