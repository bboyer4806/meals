import { dateIn } from '#lib/dates.ts';
import { requireHousehold } from '#lib/server/auth/guards.ts';
import { getHousehold } from '#lib/server/data/households.ts';
import { listCompletedRequests } from '#lib/server/data/requests.ts';

// Completed requests (design 6.12, 7; MEA-316): a page of its own, linked under the Menu's
// Requests, so the Menu doesn't grow as more requests are completed.

export function load({ locals }) {
	const user = requireHousehold(locals);
	const { timeZone } = getHousehold(user.householdId);
	return {
		// Today in the household's time zone, so dates from other years show their year.
		today: dateIn(Date.now(), timeZone),
		// Newest first, each with the date it was completed in the household's time zone.
		completed: listCompletedRequests(user.householdId).map((request) => ({
			...request,
			completedOn: dateIn(request.completedAt, timeZone)
		}))
	};
}
