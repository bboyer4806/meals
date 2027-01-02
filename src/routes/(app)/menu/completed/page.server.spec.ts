import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
	addRequest,
	addRestaurantRequest,
	completeRequest,
	listRequests,
	removeRequest
} from '#lib/server/data/requests.ts';
import { freshDb, makeHousehold } from '#lib/server/testing.ts';
import { load } from './+page.server.ts';

// Completed requests, a page of its own (design 6.12, 7; MEA-316).

// Sat 2026-10-03 22:00 in Chicago, already Sunday Oct 4 in UTC.
const NOW = Date.UTC(2026, 9, 4, 3, 0);

let householdId: number;
let userId: number;

beforeEach(() => {
	freshDb();
	({ householdId, userId } = makeHousehold('America/Chicago'));
	vi.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** Loads the page as a member of the household, someone still in setup, or nobody. */
function open(as: 'member' | 'setup' | 'nobody' = 'member'): unknown {
	const user = { id: userId, email: 'a@example.com', name: 'A', isAdmin: false };
	const locals =
		as === 'nobody'
			? { user: null }
			: { user: { ...user, householdId: as === 'member' ? householdId : null } };
	try {
		return load({ locals } as unknown as Parameters<typeof load>[0]);
	} catch (e) {
		return e;
	}
}

/** The household's active request with the name, as the history keeps it, without its photo or link. */
function active(name: string) {
	const request = listRequests(householdId).find((request) => request.name === name);
	if (!request) throw new Error(`No request for ${name}`);
	const { photoKey: _photo, recipeLink: _link, ...kept } = request;
	return kept;
}

it("lists the household's completed requests, newest first, dated in its time zone", () => {
	addRequest(householdId, userId, { name: 'Soup', note: 'With crackers' }, NOW);
	addRestaurantRequest(householdId, userId, { name: 'Olive Garden', note: null }, NOW);
	addRequest(householdId, userId, { name: 'Pie', note: null }, NOW);
	addRequest(householdId, userId, { name: 'Stew', note: null }, NOW);
	const soup = active('Soup');
	const olive = active('Olive Garden');
	const lastYear = Date.UTC(2025, 5, 7, 18);
	completeRequest(householdId, olive.id, lastYear);
	completeRequest(householdId, soup.id, NOW);
	// Neither an active request nor a removed one is listed.
	removeRequest(householdId, active('Stew').id);
	const other = makeHousehold('America/Chicago');
	addRequest(other.householdId, other.userId, { name: 'Curry', note: null }, NOW);
	completeRequest(other.householdId, listRequests(other.householdId)[0]!.id, NOW);

	expect(open()).toEqual({
		today: '2026-10-03',
		completed: [
			// Sat Oct 3 in Chicago, though already Oct 4 in UTC.
			{ ...soup, completedAt: NOW, completedOn: '2026-10-03' },
			{ ...olive, completedAt: lastYear, completedOn: '2025-06-07' }
		]
	});
	expect(listRequests(householdId).map((request) => request.name)).toEqual(['Pie']);
});

it('lists none before any request is completed', () => {
	addRequest(householdId, userId, { name: 'Soup', note: null }, NOW);
	expect(open()).toEqual({ today: '2026-10-03', completed: [] });
});

it('needs a signed-in member of a household', () => {
	for (const [as, location] of [
		['setup', '/setup'],
		['nobody', '/login']
	] as const) {
		const result = open(as);
		expect(isRedirect(result) && [result.status, result.location]).toEqual([303, location]);
	}
});
