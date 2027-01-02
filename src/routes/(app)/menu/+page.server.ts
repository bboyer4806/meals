import { redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { dateIn } from '#lib/dates.ts';
import {
	REQUEST_NAME_MAX,
	addDays,
	daysBetween,
	isDate,
	weekDates,
	weekStart,
	type DishRole
} from '#lib/menu.ts';
import { requireHousehold } from '#lib/server/auth/guards.ts';
import {
	dishSuggestions,
	getDinners,
	moveDinners,
	type Dinner
} from '#lib/server/data/dinners.ts';
import { getHousehold } from '#lib/server/data/households.ts';
import {
	addRequest,
	addRestaurantRequest,
	completeRequest,
	listRequests,
	removeRequest,
	restoreAndAddRequest
} from '#lib/server/data/requests.ts';
import { attempt, id, nameField, parseForm } from '#lib/server/forms.ts';
import { recipeLink } from '#lib/server/recipe-link.ts';
import { requestNote, restoreAndSaveRequest, saveRequest } from '#lib/server/request-form.ts';
import { notifyRequest } from '#lib/server/request-notifications.ts';

// The week view (design 7, Menu): Sunday to Saturday, each day with its dinners: a line for each
// day before today, and a card for today and each day after (MEA-284). ?week= can be any date in
// the week. The weeks before and after come too, to show beside it while a swipe moves it
// (MEA-249). Dragging a day onto another swaps their dinners, like Move to another date
// (2.2.2). Under it, the household's requests for dishes and restaurants, the same on every
// week (6.12). The completed ones have a page of their own, /menu/completed (MEA-316).

/** The Sunday that starts the week to show, or null when ?week= isn't a date it can show. */
function weekToShow(param: string | null, today: string): string | null {
	if (param === null) return weekStart(today);
	if (!isDate(param)) return null;
	const start = weekStart(param);
	return canShow(start) ? start : null;
}

/**
 * Whether every day of the week from `start` can be written as YYYY-MM-DD, which the days before
 * year 0 and after year 9999 can't.
 */
function canShow(start: string): boolean {
	return isDate(start) && isDate(addDays(start, 6));
}

const MONTH_DAY = new Intl.DateTimeFormat('en-US', {
	timeZone: 'UTC',
	month: 'short',
	day: 'numeric'
});

/**
 * "Oct 4 to Oct 10", with the year once, after the last date, when it isn't this year ("Mar 7 to
 * Mar 13, 2027") or the week crosses into a new one ("Dec 27 to Jan 2, 2027"), short enough to
 * keep together on a 320 px phone (MEA-324).
 */
function weekLabel(start: string, end: string, today: string): string {
	const day = (date: string) => MONTH_DAY.format(new Date(`${date}T00:00:00Z`));
	const year = (date: string) => date.slice(0, 4);
	const range = `${day(start)} to ${day(end)}`;
	const inThisYear = year(start) === year(today) && year(end) === year(today);
	return inThisYear ? range : `${range}, ${year(end)}`;
}

/**
 * "This week", "Next week" or "Last week" for the week from `start`, shown before its dates
 * (MEA-284), or null for any other week.
 */
function relativeWeek(start: string, today: string): string | null {
	const weeks = daysBetween(weekStart(today), start) / 7;
	if (weeks === 0) return 'This week';
	if (weeks === 1) return 'Next week';
	if (weeks === -1) return 'Last week';
	return null;
}

/**
 * A dinner's dishes as the week shows them (MEA-284): its Main dishes lead, or its first dish when
 * it has no Main, then the rest by role. Its dishes come by role, Main first, then in the order
 * they were added (6.9).
 */
function weekDishes(dishes: Dinner['dishes']) {
	const leading = Math.max(1, dishes.filter((dish) => dish.role === 'main').length);
	const rest = dishes.slice(leading);
	const named = (role: DishRole) =>
		rest.filter((dish) => dish.role === role).map((dish) => dish.name);
	return {
		lead: dishes.slice(0, leading).map((dish) => dish.name),
		sides: named('side'),
		desserts: named('dessert'),
		others: named('other')
	};
}

/** Each day of the week from `start`, with the household's dinners in the order added (6.9). */
function weekDays(householdId: number, start: string) {
	const dinners = getDinners(householdId, start, addDays(start, 6));
	return weekDates(start).map((date) => ({
		date,
		dinners: dinners
			.filter((dinner) => dinner.date === date)
			.map((dinner) => ({
				id: dinner.id,
				label: dinner.label,
				type: dinner.type,
				restaurantName: dinner.restaurantName,
				note: dinner.note,
				// Its image: the first of its dishes with a recipe photo, Main dishes first, or none
				// (MEA-284).
				photoKey: dinner.dishes.find((dish) => dish.photoKey !== null)?.photoKey ?? null,
				...weekDishes(dinner.dishes)
			}))
	}));
}

export function load({ locals, url }) {
	const user = requireHousehold(locals);
	const { timeZone } = getHousehold(user.householdId);
	const today = dateIn(Date.now(), timeZone);
	const start = weekToShow(url.searchParams.get('week'), today);
	if (start === null) redirect(303, '/menu');
	const end = addDays(start, 6);
	const previous = addDays(start, -7);
	const next = addDays(start, 7);

	return {
		today,
		start,
		label: weekLabel(start, end, today),
		relative: relativeWeek(start, today),
		isThisWeek: start === weekStart(today),
		previous,
		next,
		days: weekDays(user.householdId, start),
		// Null when the week can't be shown, at the ends of the calendar.
		previousDays: canShow(previous) ? weekDays(user.householdId, previous) : null,
		nextDays: canShow(next) ? weekDays(user.householdId, next) : null,
		requests: listRequests(user.householdId),
		dishes: dishSuggestions(user.householdId)
	};
}

// The asker is the signed-in person; the form sends only the name, the link to the recipe, which
// can be left out or empty (MEA-339), and the note (6.12).
const requestSchema = z.object({
	name: nameField(REQUEST_NAME_MAX, 'a dish name'),
	link: z
		.string()
		.trim()
		.transform((text) => (text === '' ? undefined : text))
		.pipe(recipeLink.optional())
		.optional(),
	note: requestNote
});

// The archived dish to restore, with the name, link and note again, since a request keeps its name
// as typed (6.10, 6.12).
const restoreRequestSchema = requestSchema.extend({ dishId: id });

// A restaurant is only its name as typed, with a dish name's limit (6.12).
const restaurantRequestSchema = z.object({
	name: nameField(REQUEST_NAME_MAX, 'a restaurant name'),
	note: requestNote
});

// The dragged day, the day it was dropped on, and a dinner the page showed on the dragged day, so
// the move doesn't take others someone put there instead.
const moveSchema = z.object({
	from: z.string().refine(isDate, 'Pick a date'),
	to: z.string().refine(isDate, 'Pick a date'),
	dinnerId: id
});

export const actions = {
	// Moves all of the dragged day's dinners, swapping with the other day's, and stays on the
	// week (2.2.2, 6.9).
	move: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(moveSchema, await request.formData(), 'move');
		if ('failure' in parsed) return parsed.failure;
		const { from, to, dinnerId } = parsed.data;
		return attempt('move', () => moveDinners(user.householdId, from, to, dinnerId, Date.now()));
	},

	// Each new request emails the rest of the household once it's saved (6.12).
	request: async ({ locals, request, url }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(requestSchema, await request.formData(), 'request');
		if ('failure' in parsed) return parsed.failure;
		const added = attempt('request', () =>
			addRequest(user.householdId, user.id, parsed.data, Date.now())
		);
		if (!('kind' in added)) return added;
		// Its name stays taken, so the page offers to restore it instead (6.10).
		if (added.kind === 'archived') {
			return { action: 'request', archived: { dishId: added.dishId, name: added.name } };
		}
		await notifyRequest(user.householdId, added.request, url.origin);
		return { action: 'request', archived: null };
	},

	restoreRequest: async ({ locals, request, url }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(restoreRequestSchema, await request.formData(), 'request');
		if ('failure' in parsed) return parsed.failure;
		const { dishId, ...fields } = parsed.data;
		const added = attempt('request', () =>
			restoreAndAddRequest(user.householdId, user.id, dishId, fields, Date.now())
		);
		if (!('kind' in added)) return added;
		await notifyRequest(user.householdId, added, url.origin);
	},

	// Adds a request to eat out at a restaurant, linked to nothing (6.12).
	requestRestaurant: async ({ locals, request, url }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(restaurantRequestSchema, await request.formData(), 'restaurant');
		if ('failure' in parsed) return parsed.failure;
		const added = attempt('restaurant', () =>
			addRestaurantRequest(user.householdId, user.id, parsed.data, Date.now())
		);
		if (!('kind' in added)) return added;
		await notifyRequest(user.householdId, added, url.origin);
	},

	// Saves Edit's name and note on a request, from anyone in the household (6.12).
	editRequest: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		return saveRequest(user.householdId, await request.formData(), Date.now());
	},

	restoreAndEditRequest: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		return restoreAndSaveRequest(user.householdId, await request.formData(), Date.now());
	},

	// Moves the request to the completed history, as adding it to a date does (6.12).
	completeRequest: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'requests');
		if ('failure' in parsed) return parsed.failure;
		return attempt('requests', () =>
			completeRequest(user.householdId, parsed.data.id, Date.now())
		);
	},

	// Deletes the request for good, without adding it to the completed history (6.12).
	removeRequest: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'requests');
		if ('failure' in parsed) return parsed.failure;
		return attempt('requests', () => removeRequest(user.householdId, parsed.data.id));
	}
};
