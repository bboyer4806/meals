import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItem, getOnHand, setItemStock } from '../data/items.ts';
import { freshDb, ingredient, makeDinner, makeDish, makeHousehold, recipe } from '../testing.ts';
import { requireHousehold } from './guards.ts';

/** What a request from a household's member has. */
function localsOf({ householdId, userId }: { householdId: number; userId: number }): App.Locals {
	const user = { id: userId, householdId, email: 'robin@example.com', name: 'Robin', isAdmin: false };
	return { user };
}

// Every load and action that reads or changes a household's data asks this first (design 6.20).
describe("taking past dinners off what's on hand (MEA-332)", () => {
	beforeEach(() => {
		freshDb();
		vi.useFakeTimers({ toFake: ['Date'] });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('happens before a request reads or changes any', () => {
		const member = makeHousehold('America/Chicago');
		const { householdId } = member;
		const flour = createItem(householdId, 'Flour', 0).id;
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		const ingredients = [ingredient('Flour', 2, 'cup')];
		const pancakes = makeDish(householdId, recipe('Pancakes', { servings: 4, ingredients }));
		makeDinner(householdId, '2026-12-01', { servings: 4, dishes: [[pancakes, 'main']] });
		const leftAt = (time: string) => {
			vi.setSystemTime(new Date(time));
			requireHousehold(localsOf(member));
			return getOnHand(householdId, flour).stock?.quantity;
		};
		// Midday and the last minute of the 1st in Chicago, then the first minute of the 2nd.
		expect(leftAt('2026-12-01T18:00:00Z')).toBe(5);
		expect(leftAt('2026-12-02T05:59:00Z')).toBe(5);
		expect(leftAt('2026-12-02T06:00:00Z')).toBe(3);
	});

	it("doesn't stop anyone else's requests when it fails for a household", () => {
		// A time zone Household never saves.
		const broken = makeHousehold('Nowhere/Nothing');
		const member = makeHousehold();
		expect(() => requireHousehold(localsOf(broken))).toThrow('Nowhere/Nothing');
		expect(requireHousehold(localsOf(member)).householdId).toBe(member.householdId);
	});
});
