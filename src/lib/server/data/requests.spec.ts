import { isHttpError } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DinnerType } from '../../menu.ts';
import { db } from '../db/index.ts';
import { dinnerDishes, dinners, dishRequests, dishes, users } from '../db/schema.ts';
import {
	expectHttpError,
	freshDb,
	makeDinner,
	makeDish,
	makeHousehold,
	recipe
} from '../testing.ts';
import {
	clearDinner,
	getDay,
	setDinnerDishRole,
	type DishDestination,
	type NewDinnerLabels
} from './dinners.ts';
import { setDishArchived, updateDish } from './dishes.ts';
import { removeMember } from './households.ts';
import {
	addRequest,
	addRestaurantRequest,
	completeRequest,
	editRequest,
	hasRequest,
	listCompletedRequests,
	listRequests,
	promoteDishRequest,
	promoteRestaurantRequest,
	removeRequest,
	requestDish,
	restoreAndAddRequest,
	restoreAndEditRequest
} from './requests.ts';

const NOW = Date.UTC(2026, 9, 7, 17, 0);

let householdId: number;
let userId: number;
let otherId: number;
let otherUserId: number;
let lasagna: number;

beforeEach(() => {
	freshDb();
	({ householdId, userId } = makeHousehold());
	({ householdId: otherId, userId: otherUserId } = makeHousehold());
	lasagna = makeDish(householdId, recipe('Lasagna'));
});

function ask(name: string, note: string | null = null, now = NOW, user = userId) {
	return addRequest(householdId, user, { name, note }, now);
}

function askRestaurant(name: string, note: string | null = null, now = NOW, user = userId) {
	return addRestaurantRequest(householdId, user, { name, note }, now);
}

// A link to a recipe online, sent with a dish request and kept as the recipe's source (6.12,
// MEA-339).
const LINK = 'https://example.com/tacos';

function askWithLink(name: string, link = LINK) {
	return addRequest(householdId, userId, { name, note: null, link }, NOW);
}

// Sources that are already a link, and the link: the same one, with words after it on the recipe,
// and one with a space, which the address it opens stops at.
const SAME_LINKS = [
	{ source: LINK, link: LINK },
	{ source: `${LINK} (we halve the sugar)`, link: LINK },
	{ source: 'https://example.com/my tacos', link: 'https://example.com/my tacos' }
];

// Sources other than LINK: another recipe's address, longer and shorter ones, and a book.
const OTHER_SOURCES = [
	'https://example.com/burritos',
	`${LINK}/print`,
	'https://example.com',
	'The Taco Book, page 12'
];
const DIFFERENT_SOURCE =
	'Tacos already has a different source. Leave out the link, or give this dish another name.';

/** Another member of the household. */
function addMember(name: string): number {
	return db()
		.insert(users)
		.values({
			householdId,
			googleSub: `sub-${name}`,
			email: `${name}@example.com`,
			name,
			createdAt: 0
		})
		.returning({ id: users.id })
		.get().id;
}

function dishCount(): number {
	return db().select().from(dishes).all().length;
}

/** The message a refusal shows the person. */
function refusal(run: () => unknown): string {
	try {
		run();
	} catch (e) {
		if (isHttpError(e, 400)) return e.body.message;
		throw e;
	}
	return expect.fail('expected a refusal, but nothing was thrown');
}

function dishNamed(name: string) {
	return db().select().from(dishes).where(eq(dishes.name, name)).get();
}

// Adding a request to a date (6.12).
const DATE = '2026-10-08';
const CHANGED = 'Someone changed this dinner since you opened it.';

/** Dinners of these types on the date, labeled as a date with more than one needs. */
function plan(date: string, types: DinnerType[]): number[] {
	return types.map((type, index) => {
		const dinnerId = makeDinner(householdId, date, { type });
		if (types.length > 1) {
			const label = `Dinner ${index + 1}`;
			db().update(dinners).set({ label }).where(eq(dinners.id, dinnerId)).run();
		}
		return dinnerId;
	});
}

/** Every row a refused addition must leave as it was. */
function everything() {
	return {
		dinners: db().select().from(dinners).all(),
		dinnerDishes: db().select().from(dinnerDishes).all(),
		requests: db().select().from(dishRequests).all(),
		dishes: db().select().from(dishes).all()
	};
}

describe('addRequest', () => {
	it('adds a new name to Recipes at the usual servings, and links to it', () => {
		expect(ask('  Shrimp   boil ', 'With corn')).toEqual({
			kind: 'added',
			request: { kind: 'dish', name: 'Shrimp boil', note: 'With corn', userId }
		});
		const dish = dishNamed('Shrimp boil');
		expect(dish).toMatchObject({ householdId, servings: 4, archivedAt: null, createdAt: NOW });
		expect(listRequests(householdId)).toEqual([
			{
				id: expect.any(Number),
				kind: 'dish',
				name: 'Shrimp boil',
				note: 'With corn',
				dishId: dish!.id,
				photoKey: null,
				recipeLink: null,
				// The household's member, Person 1, by their first name (6.1).
				askedBy: 'Person'
			}
		]);
		expect(dishCount()).toBe(2);
	});

	it('links to an active dish with the same name, ignoring case, and adds nothing', () => {
		ask('LASAGNA');
		expect(listRequests(householdId)[0]).toMatchObject({
			name: 'LASAGNA',
			dishId: lasagna
		});
		expect(dishCount()).toBe(1);
	});

	it("makes its own dish for a name only another household's dish has", () => {
		const curry = makeDish(otherId, recipe('Curry'));
		ask('Curry');
		const [request] = listRequests(householdId);
		expect(request).toMatchObject({ kind: 'dish', dishId: expect.any(Number) });
		expect(request).not.toMatchObject({ dishId: curry });
		expect(dishCount()).toBe(3);
	});

	it("offers to restore an archived dish's name and changes nothing", () => {
		setDishArchived(householdId, lasagna, true, NOW);
		expect(ask('lasagna')).toEqual({ kind: 'archived', dishId: lasagna, name: 'Lasagna' });
		expect(listRequests(householdId)).toEqual([]);
		expect(dishCount()).toBe(1);
	});

	it('keeps the link and the name as typed after the dish is renamed or archived', () => {
		ask('lasagna');
		updateDish(householdId, lasagna, recipe('Veggie lasagna'), 'keep', [], NOW);
		setDishArchived(householdId, lasagna, true, NOW);
		expect(listRequests(householdId)[0]).toMatchObject({
			name: 'lasagna',
			dishId: lasagna
		});
	});

	it("saves the link as a new dish's source (MEA-339)", () => {
		expect(askWithLink('Tacos')).toMatchObject({ kind: 'added' });
		expect(dishNamed('Tacos')).toMatchObject({ servings: 4, source: LINK });
		expect(listRequests(householdId)).toMatchObject([
			{ name: 'Tacos', dishId: dishNamed('Tacos')!.id }
		]);
	});

	it('saves the link as the source of a dish that has none, and changes nothing else on it (MEA-339)', () => {
		const details = { steps: 'Warm the tortillas.', notes: 'Double it.', tags: ['Quick'] };
		makeDish(householdId, recipe('Tacos', details), 0, 'tacos-photo');
		const before = everything();
		expect(askWithLink('tacos')).toMatchObject({ kind: 'added' });
		const { requests, ...after } = everything();
		expect(requests).toHaveLength(1);
		expect({ ...after, requests: [] }).toEqual({
			...before,
			dishes: before.dishes.map((dish) => (dish.name === 'Tacos' ? { ...dish, source: LINK } : dish))
		});
	});

	it.each(SAME_LINKS)(
		'adds the request when the source is already the link, and leaves the source: $source (MEA-339)',
		({ source, link }) => {
			makeDish(householdId, recipe('Tacos', { source }));
			const before = everything();
			expect(askWithLink('tacos', link)).toMatchObject({ kind: 'added' });
			expect(listRequests(householdId)).toMatchObject([{ name: 'tacos' }]);
			expect(everything().dishes).toEqual(before.dishes);
		}
	);

	it.each(OTHER_SOURCES)(
		'refuses the link when the dish has a different source, changing nothing: %s (MEA-339)',
		(source) => {
			makeDish(householdId, recipe('Tacos', { source }));
			ask('Lasagna');
			const before = everything();
			expect(refusal(() => askWithLink('tacos'))).toBe(DIFFERENT_SOURCE);
			expect(everything()).toEqual(before);
		}
	);

	it("offers to restore an archived dish's name before it saves or refuses the link (MEA-339)", () => {
		const tacos = makeDish(householdId, recipe('Tacos'));
		const stew = makeDish(householdId, recipe('Stew', { source: 'The Stew Book' }));
		for (const dishId of [tacos, stew]) setDishArchived(householdId, dishId, true, NOW);
		const before = everything();
		expect(askWithLink('tacos')).toEqual({ kind: 'archived', dishId: tacos, name: 'Tacos' });
		expect(askWithLink('stew')).toEqual({ kind: 'archived', dishId: stew, name: 'Stew' });
		expect(everything()).toEqual(before);
	});

	it('refuses a blank name and anything too long', () => {
		expect(refusal(() => ask('   '))).toBe('Enter a dish name');
		expect(refusal(() => ask('a'.repeat(81)))).toBe('Keep a dish name under 80 characters');
		expect(refusal(() => ask('Pie', 'a'.repeat(201)))).toBe('Keep the note under 200 characters');
		ask('a'.repeat(80), 'a'.repeat(200));
		expect(listRequests(householdId)).toHaveLength(1);
	});
});

describe('addRestaurantRequest', () => {
	it('asks for the restaurant by name as typed, with the note and who asked, linked to nothing', () => {
		const sam = addMember('Sam');
		expect(askRestaurant('  Olive   Garden ', 'For her birthday', NOW, sam)).toEqual({
			kind: 'restaurant',
			name: 'Olive Garden',
			note: 'For her birthday',
			userId: sam
		});
		expect(listRequests(householdId)).toEqual([
			{
				id: expect.any(Number),
				kind: 'restaurant',
				name: 'Olive Garden',
				note: 'For her birthday',
				photoKey: null,
				recipeLink: null,
				askedBy: 'Sam'
			}
		]);
		expect(db().select().from(dishRequests).get()).toMatchObject({ dishId: null });
	});

	it("looks up and makes no dish, even for a dish's name", () => {
		askRestaurant('LASAGNA');
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ kind: 'restaurant', name: 'LASAGNA' })
		]);
		expect(hasRequest(householdId, lasagna)).toBe(false);
		expect(dishCount()).toBe(1);
	});

	it('refuses a blank name and anything too long', () => {
		expect(refusal(() => askRestaurant('   '))).toBe('Enter a restaurant name');
		expect(refusal(() => askRestaurant('a'.repeat(81)))).toBe(
			'Keep a restaurant name under 80 characters'
		);
		expect(refusal(() => askRestaurant('Diner', 'a'.repeat(201)))).toBe(
			'Keep the note under 200 characters'
		);
		askRestaurant('a'.repeat(80), 'a'.repeat(200));
		expect(listRequests(householdId)).toHaveLength(1);
	});
});

describe('restoreAndAddRequest', () => {
	it('restores the dish and adds the request linked to it, with the name as typed', () => {
		setDishArchived(householdId, lasagna, true, NOW);
		expect(
			restoreAndAddRequest(householdId, userId, lasagna, { name: ' LASAGNA ', note: 'Extra' }, NOW)
		).toEqual({ kind: 'dish', name: 'LASAGNA', note: 'Extra', userId });
		expect(dishNamed('Lasagna')!.archivedAt).toBeNull();
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'LASAGNA', note: 'Extra', dishId: lasagna })
		]);
	});

	it("refuses another household's dish with a 404 and adds nothing", () => {
		const curry = makeDish(otherId, recipe('Curry'));
		setDishArchived(otherId, curry, true, NOW);
		expectHttpError(
			() => restoreAndAddRequest(householdId, userId, curry, { name: 'Curry', note: null }, NOW),
			404
		);
		expect(dishNamed('Curry')!.archivedAt).toBe(NOW);
		expect(listRequests(householdId)).toEqual([]);
	});

	/** An archived Tacos with this source, and its restore and request with a link. */
	function archivedTacos(source: string | null) {
		const tacos = makeDish(householdId, recipe('Tacos', { source }));
		setDishArchived(householdId, tacos, true, NOW);
		return (link: string) =>
			restoreAndAddRequest(householdId, userId, tacos, { name: 'tacos', note: null, link }, NOW);
	}

	it('saves the link as the source of the restored dish when it has none (MEA-339)', () => {
		const restore = archivedTacos(null);
		expect(restore(LINK)).toMatchObject({ kind: 'dish', name: 'tacos' });
		expect(dishNamed('Tacos')).toMatchObject({ archivedAt: null, source: LINK });
		expect(listRequests(householdId)).toMatchObject([{ name: 'tacos' }]);
	});

	it.each(SAME_LINKS)(
		'restores the dish when its source is already the link, and leaves the source: $source (MEA-339)',
		({ source, link }) => {
			const restore = archivedTacos(source);
			expect(restore(link)).toMatchObject({ kind: 'dish', name: 'tacos' });
			expect(dishNamed('Tacos')).toMatchObject({ archivedAt: null, source });
			expect(listRequests(householdId)).toMatchObject([{ name: 'tacos' }]);
		}
	);

	it.each(OTHER_SOURCES)(
		'refuses the link when the dish has a different source, and leaves it archived: %s (MEA-339)',
		(source) => {
			const restore = archivedTacos(source);
			const before = everything();
			expect(refusal(() => restore(LINK))).toBe(DIFFERENT_SOURCE);
			expect(everything()).toEqual(before);
		}
	);

	it('refuses a blank name and restores nothing', () => {
		setDishArchived(householdId, lasagna, true, NOW);
		expect(
			refusal(() =>
				restoreAndAddRequest(householdId, userId, lasagna, { name: ' ', note: null }, NOW)
			)
		).toBe('Enter a dish name');
		expect(dishNamed('Lasagna')!.archivedAt).toBe(NOW);
	});
});

// Edit (6.12, MEA-251).

/** The request's row as it's stored. */
function requestRow(requestId: number) {
	return db().select().from(dishRequests).where(eq(dishRequests.id, requestId)).get();
}

/** The id of the household's active request with this name. */
function requestNamed(name: string): number {
	const request = listRequests(householdId).find((candidate) => candidate.name === name);
	if (!request) throw new Error(`No request named ${name}`);
	return request.id;
}

function edit(requestId: number, name: string, note: string | null = null, now = NOW + 1) {
	return editRequest(householdId, requestId, { name, note }, now);
}

describe('editRequest', () => {
	it("saves a dish request's note alone, keeping its name, its link, who asked and when", () => {
		const sam = addMember('Sam');
		ask('lasagna', 'Extra cheese', NOW, sam);
		const id = requestNamed('lasagna');
		const before = requestRow(id);
		expect(edit(id, 'lasagna', 'Extra sauce')).toEqual({ kind: 'saved' });
		expect(requestRow(id)).toEqual({ ...before, note: 'Extra sauce' });
		expect(edit(id, 'lasagna', null)).toEqual({ kind: 'saved' });
		expect(requestRow(id)).toEqual({ ...before, note: null });
		expect(listRequests(householdId)).toEqual([
			{
				id,
				kind: 'dish',
				name: 'lasagna',
				note: null,
				dishId: lasagna,
				photoKey: null,
				recipeLink: null,
				askedBy: 'Sam'
			}
		]);
		expect(dishCount()).toBe(1);
	});

	it('keeps the link for the name it has, though its recipe was renamed and a dish has the name now', () => {
		ask('Lasagna');
		const id = requestNamed('Lasagna');
		updateDish(householdId, lasagna, recipe('Veggie lasagna'), 'keep', [], NOW);
		const another = makeDish(householdId, recipe('Lasagna'));
		// Extra spaces are taken out, as when it was asked for, so it's the name it has.
		edit(id, '  Lasagna ', 'More cheese');
		expect(requestRow(id)).toMatchObject({ name: 'Lasagna', note: 'More cheese', dishId: lasagna });
		// Another name, even in another case, links as a new request's name would.
		edit(id, 'LASAGNA', 'More cheese');
		expect(requestRow(id)).toMatchObject({ name: 'LASAGNA', dishId: another });
	});

	it('links a new name to an active dish with it, ignoring case, and leaves the old dish as it is', () => {
		const pie = makeDish(householdId, recipe('Pot pie'));
		ask('Lasagna', 'Extra cheese');
		const id = requestNamed('Lasagna');
		const lasagnaBefore = dishNamed('Lasagna');
		expect(edit(id, '  pot   PIE ', 'Extra crust')).toEqual({ kind: 'saved' });
		expect(requestRow(id)).toMatchObject({
			name: 'pot PIE',
			note: 'Extra crust',
			dishId: pie,
			userId,
			createdAt: NOW
		});
		expect(dishNamed('Lasagna')).toEqual(lasagnaBefore);
		expect(dishCount()).toBe(2);
		// Its recipe's page shows Request again, and the new one's shows Requested (6.12).
		expect(hasRequest(householdId, lasagna)).toBe(false);
		expect(hasRequest(householdId, pie)).toBe(true);
	});

	it('adds another name to Recipes at the usual servings, and links to it', () => {
		ask('Lasagna');
		const id = requestNamed('Lasagna');
		edit(id, 'Shrimp boil', null, NOW + 5);
		const boil = dishNamed('Shrimp boil');
		expect(boil).toMatchObject({ householdId, servings: 4, archivedAt: null, createdAt: NOW + 5 });
		expect(requestRow(id)).toMatchObject({ name: 'Shrimp boil', dishId: boil!.id, createdAt: NOW });
		expect(dishNamed('Lasagna')).toMatchObject({ id: lasagna, archivedAt: null });
		expect(dishCount()).toBe(2);
	});

	it("makes its own dish for a name only another household's dish has", () => {
		const curry = makeDish(otherId, recipe('Curry'));
		ask('Lasagna');
		const id = requestNamed('Lasagna');
		edit(id, 'Curry');
		expect(requestRow(id)?.dishId).not.toBe(curry);
		expect(dishNamed('Curry')).toBeDefined();
		expect(dishCount()).toBe(3);
	});

	it("offers to restore an archived dish's name and changes nothing", () => {
		const chili = makeDish(householdId, recipe('Chili'));
		setDishArchived(householdId, chili, true, NOW);
		ask('Lasagna', 'Extra cheese');
		const id = requestNamed('Lasagna');
		const before = everything();
		expect(edit(id, 'chili', 'Extra beans')).toEqual({
			kind: 'archived',
			dishId: chili,
			name: 'Chili'
		});
		expect(everything()).toEqual(before);
	});

	it("saves a restaurant request's name as typed and its note, linking and making nothing", () => {
		askRestaurant('Olive Garden', 'For her birthday', NOW, addMember('Kim'));
		const id = requestNamed('Olive Garden');
		const before = requestRow(id);
		expect(edit(id, '  Taco   Bar ')).toEqual({ kind: 'saved' });
		expect(requestRow(id)).toEqual({ ...before, name: 'Taco Bar', note: null });
		// A dish's name, even an archived one's, is only a restaurant's name here.
		setDishArchived(householdId, lasagna, true, NOW);
		expect(edit(id, 'LASAGNA', 'Downtown')).toEqual({ kind: 'saved' });
		expect(listRequests(householdId)).toEqual([
			{
				id,
				kind: 'restaurant',
				name: 'LASAGNA',
				note: 'Downtown',
				photoKey: null,
				recipeLink: null,
				askedBy: 'Kim'
			}
		]);
		expect(dishCount()).toBe(1);
		expect(hasRequest(householdId, lasagna)).toBe(false);
	});

	it('keeps each request in its place, oldest first', () => {
		ask('Soup', null, NOW);
		askRestaurant('Olive Garden', null, NOW + 1);
		ask('Pie', null, NOW + 2);
		edit(requestNamed('Olive Garden'), 'Taco Bar');
		edit(requestNamed('Soup'), 'Stew', null, NOW + 10);
		expect(listRequests(householdId).map((request) => request.name)).toEqual([
			'Stew',
			'Taco Bar',
			'Pie'
		]);
	});

	it('refuses a blank name and anything too long, changing nothing', () => {
		ask('Soup', 'Hot');
		askRestaurant('Olive Garden', 'Soon');
		const soup = requestNamed('Soup');
		const olive = requestNamed('Olive Garden');
		const before = everything();
		expect(refusal(() => edit(soup, '   '))).toBe('Enter a dish name');
		expect(refusal(() => edit(soup, 'a'.repeat(81)))).toBe('Keep a dish name under 80 characters');
		expect(refusal(() => edit(soup, 'Soup', 'a'.repeat(201)))).toBe(
			'Keep the note under 200 characters'
		);
		expect(refusal(() => edit(olive, '   '))).toBe('Enter a restaurant name');
		expect(refusal(() => edit(olive, 'a'.repeat(81)))).toBe(
			'Keep a restaurant name under 80 characters'
		);
		expect(refusal(() => edit(olive, 'Olive Garden', 'a'.repeat(201)))).toBe(
			'Keep the note under 200 characters'
		);
		expect(everything()).toEqual(before);

		edit(soup, 'a'.repeat(80), 'n'.repeat(200));
		edit(olive, 'b'.repeat(80), 'n'.repeat(200));
		expect(listRequests(householdId).map((request) => request.name)).toEqual([
			'a'.repeat(80),
			'b'.repeat(80)
		]);
	});

	it("is not found for a completed or removed request, or another household's, changing nothing", () => {
		ask('Soup');
		ask('Pie');
		const soup = requestNamed('Soup');
		const pie = requestNamed('Pie');
		completeRequest(householdId, soup, NOW);
		removeRequest(householdId, pie);
		addRestaurantRequest(otherId, otherUserId, { name: 'Diner', note: null }, NOW);
		const theirs = listRequests(otherId)[0]!.id;
		const before = everything();
		for (const id of [soup, pie, theirs]) expectHttpError(() => edit(id, 'Stew', 'Hot'), 404);
		expect(everything()).toEqual(before);
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'Soup', note: null })
		]);
		expect(listRequests(otherId)).toEqual([expect.objectContaining({ name: 'Diner' })]);
	});
});

describe('restoreAndEditRequest', () => {
	let chili: number;

	beforeEach(() => {
		chili = makeDish(householdId, recipe('Chili'));
		setDishArchived(householdId, chili, true, NOW);
	});

	function restore(requestId: number, dishId: number, name: string, note: string | null = null) {
		restoreAndEditRequest(householdId, requestId, dishId, { name, note }, NOW + 1);
	}

	it('restores the dish and saves the request linked to it, with the name as typed', () => {
		ask('Lasagna', 'Extra cheese', NOW, addMember('Sam'));
		const id = requestNamed('Lasagna');
		const before = requestRow(id);
		restore(id, chili, ' CHILI ', 'Extra beans');
		expect(dishNamed('Chili')!.archivedAt).toBeNull();
		expect(requestRow(id)).toEqual({ ...before, name: 'CHILI', note: 'Extra beans', dishId: chili });
		expect(dishNamed('Lasagna')).toMatchObject({ id: lasagna, archivedAt: null });
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'CHILI', dishId: chili, askedBy: 'Sam' })
		]);
	});

	it("refuses another household's dish with a 404 and changes nothing", () => {
		const curry = makeDish(otherId, recipe('Curry'));
		setDishArchived(otherId, curry, true, NOW);
		ask('Lasagna');
		const before = everything();
		expectHttpError(() => restore(requestNamed('Lasagna'), curry, 'Curry'), 404);
		expect(everything()).toEqual(before);
	});

	it("is not found for a completed, removed or restaurant request, or another household's, and restores nothing", () => {
		ask('Soup');
		ask('Pie');
		askRestaurant('Olive Garden');
		const soup = requestNamed('Soup');
		const pie = requestNamed('Pie');
		completeRequest(householdId, soup, NOW);
		removeRequest(householdId, pie);
		addRequest(otherId, otherUserId, { name: 'Curry', note: null }, NOW);
		const theirs = listRequests(otherId)[0]!.id;
		const before = everything();
		for (const id of [soup, pie, requestNamed('Olive Garden'), theirs]) {
			expectHttpError(() => restore(id, chili, 'Chili'), 404);
		}
		expect(everything()).toEqual(before);
	});

	it('refuses a blank name and restores nothing', () => {
		ask('Lasagna');
		const before = everything();
		expect(refusal(() => restore(requestNamed('Lasagna'), chili, ' '))).toBe('Enter a dish name');
		expect(everything()).toEqual(before);
	});
});

describe('requestDish', () => {
	it('asks for the dish as it is named now, from the person, with no note', () => {
		updateDish(householdId, lasagna, recipe('Veggie lasagna'), 'keep', [], NOW);
		expect(requestDish(householdId, userId, lasagna, NOW)).toEqual({
			kind: 'dish',
			name: 'Veggie lasagna',
			note: null,
			userId
		});
		expect(db().select().from(dishRequests).all()).toEqual([
			{
				id: expect.any(Number),
				householdId,
				userId,
				kind: 'dish',
				name: 'Veggie lasagna',
				note: null,
				dishId: lasagna,
				createdAt: NOW,
				completedAt: null,
				askedBy: null
			}
		]);
	});

	it('adds nothing and returns null when a request already links to the dish, from either place', () => {
		ask('LASAGNA', 'Extra cheese');
		expect(requestDish(householdId, userId, lasagna, NOW)).toBeNull();
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'LASAGNA', note: 'Extra cheese', dishId: lasagna })
		]);

		removeRequest(householdId, listRequests(householdId)[0]!.id);
		expect(requestDish(householdId, userId, lasagna, NOW)).not.toBeNull();
		expect(requestDish(householdId, userId, lasagna, NOW)).toBeNull();
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'Lasagna', note: null, dishId: lasagna })
		]);
	});

	it('refuses an archived dish and adds nothing', () => {
		setDishArchived(householdId, lasagna, true, NOW);
		expect(refusal(() => requestDish(householdId, userId, lasagna, NOW))).toBe(
			'Restore Lasagna before requesting it'
		);
		expect(listRequests(householdId)).toEqual([]);
	});

	it("refuses another household's dish with a 404 and adds nothing", () => {
		const curry = makeDish(otherId, recipe('Curry'));
		expectHttpError(() => requestDish(householdId, userId, curry, NOW), 404);
		expect(db().select().from(dishRequests).all()).toEqual([]);
	});
});

describe('hasRequest', () => {
	it("says whether any request links to the dish, in the household's own requests", () => {
		expect(hasRequest(householdId, lasagna)).toBe(false);
		ask('lasagna');
		expect(hasRequest(householdId, lasagna)).toBe(true);
		expect(hasRequest(otherId, lasagna)).toBe(false);
		removeRequest(householdId, listRequests(householdId)[0]!.id);
		expect(hasRequest(householdId, lasagna)).toBe(false);
	});

	it('counts only active requests, so a recipe whose request was completed can be requested again', () => {
		ask('lasagna');
		completeRequest(householdId, listRequests(householdId)[0]!.id, NOW);
		expect(hasRequest(householdId, lasagna)).toBe(false);
		requestDish(householdId, userId, lasagna, NOW + 1);
		expect(hasRequest(householdId, lasagna)).toBe(true);
		expect(listRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'Lasagna', dishId: lasagna })
		]);
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'lasagna', dishId: lasagna })
		]);
	});
});

describe('listRequests', () => {
	it("lists the household's own requests, oldest first", () => {
		ask('Soup', null, NOW + 2);
		ask('Pie', null, NOW);
		ask('Stew', null, NOW + 1);
		addRequest(otherId, otherUserId, { name: 'Curry', note: null }, NOW);
		expect(listRequests(householdId).map((request) => request.name)).toEqual([
			'Pie',
			'Stew',
			'Soup'
		]);
		expect(listRequests(otherId).map((request) => request.name)).toEqual(['Curry']);
	});

	it('lists dish and restaurant requests together, oldest first', () => {
		ask('Soup', null, NOW + 2);
		askRestaurant('Olive Garden', null, NOW);
		ask('Pie', null, NOW + 1);
		askRestaurant('Taco Bar', null, NOW + 3);
		addRestaurantRequest(otherId, otherUserId, { name: 'Diner', note: null }, NOW);
		expect(listRequests(householdId).map(({ kind, name }) => [kind, name])).toEqual([
			['restaurant', 'Olive Garden'],
			['dish', 'Pie'],
			['dish', 'Soup'],
			['restaurant', 'Taco Bar']
		]);
	});

	it('names who asked by first name, or whole name while another member has it, ignoring case (6.1)', () => {
		const alex = addMember('Alex Smith');
		ask('Soup', null, NOW, alex);
		askRestaurant('Diner', null, NOW + 1);
		const askers = () => listRequests(householdId).map((request) => request.askedBy);
		expect(askers()).toEqual(['Alex', 'Person']);
		const jones = addMember('alex Jones');
		expect(askers()).toEqual(['Alex Smith', 'Person']);
		removeMember(householdId, userId, jones);
		expect(askers()).toEqual(['Alex', 'Person']);
	});

	it("gives each dish request its recipe's photo as it is now, and none for a recipe without one or a restaurant (MEA-302)", () => {
		makeDish(householdId, recipe('Pie'), NOW, 'pie-photo');
		ask('Pie', null, NOW);
		ask('Lasagna', 'Extra cheese', NOW + 1);
		askRestaurant('Olive Garden', null, NOW + 2);
		const photos = () => listRequests(householdId).map(({ name, photoKey }) => [name, photoKey]);
		expect(photos()).toEqual([
			['Pie', 'pie-photo'],
			['Lasagna', null],
			['Olive Garden', null]
		]);
		expect(listRequests(householdId)[1]).toEqual({
			id: expect.any(Number),
			kind: 'dish',
			name: 'Lasagna',
			note: 'Extra cheese',
			dishId: lasagna,
			photoKey: null,
			recipeLink: null,
			askedBy: 'Person'
		});

		// A photo the recipe gets later shows, and one it loses goes.
		updateDish(householdId, lasagna, recipe('Lasagna'), { photoKey: 'lasagna-photo' }, [], NOW);
		updateDish(householdId, dishNamed('Pie')!.id, recipe('Pie'), { photoKey: null }, [], NOW);
		expect(photos()).toEqual([
			['Pie', null],
			['Lasagna', 'lasagna-photo'],
			['Olive Garden', null]
		]);
	});

	it("gives each dish request the web address its recipe's source starts with now, and none for another source, no source or a restaurant (MEA-339)", () => {
		const tacos = makeDish(householdId, recipe('Tacos', { source: `${LINK} (we halve the sugar)` }));
		makeDish(householdId, recipe('Stew', { source: 'The Stew Book' }));
		ask('Tacos', null, NOW);
		ask('Stew', null, NOW + 1);
		ask('Lasagna', null, NOW + 2);
		askRestaurant('Olive Garden', null, NOW + 3);
		const links = () => listRequests(householdId).map(({ name, recipeLink }) => [name, recipeLink]);
		expect(links()).toEqual([
			['Tacos', LINK],
			['Stew', null],
			['Lasagna', null],
			['Olive Garden', null]
		]);

		// A link the recipe gets later shows, and one it loses goes.
		const source = 'https://example.com/lasagna';
		updateDish(householdId, lasagna, recipe('Lasagna', { source }), 'keep', [], NOW);
		updateDish(householdId, tacos, recipe('Tacos'), 'keep', [], NOW);
		expect(links()).toEqual([
			['Tacos', null],
			['Stew', null],
			['Lasagna', source],
			['Olive Garden', null]
		]);
	});
});

describe('removeRequest', () => {
	it('removes the request and keeps its recipe', () => {
		ask('Soup');
		const [request] = listRequests(householdId);
		removeRequest(householdId, request!.id);
		expect(listRequests(householdId)).toEqual([]);
		expect(dishNamed('Soup')).toBeDefined();
	});

	it("refuses another household's request with a 404", () => {
		addRequest(otherId, otherUserId, { name: 'Curry', note: null }, NOW);
		const [request] = listRequests(otherId);
		expectHttpError(() => removeRequest(householdId, request!.id), 404);
		expect(listRequests(otherId)).toHaveLength(1);
	});

	it('removes a restaurant request, as it does a dish request', () => {
		askRestaurant('Olive Garden', null, NOW);
		ask('Soup', null, NOW + 1);
		const [restaurant] = listRequests(householdId);
		removeRequest(householdId, restaurant!.id);
		expect(listRequests(householdId).map((request) => request.name)).toEqual(['Soup']);
	});

	it('is not found for a removed request once a newer one is made, and removes nothing', () => {
		ask('Soup');
		const [soup] = listRequests(householdId);
		removeRequest(householdId, soup!.id);
		ask('Pie');
		expectHttpError(() => removeRequest(householdId, soup!.id), 404);
		expect(listRequests(householdId).map((request) => request.name)).toEqual(['Pie']);
	});

	it('deletes it for good, without adding it to the completed history', () => {
		askRestaurant('Olive Garden', 'For her birthday');
		removeRequest(householdId, listRequests(householdId)[0]!.id);
		expect(listCompletedRequests(householdId)).toEqual([]);
		expect(db().select().from(dishRequests).all()).toEqual([]);
	});

	it('is not found for a completed request, which stays in the history', () => {
		ask('Soup');
		const [soup] = listRequests(householdId);
		completeRequest(householdId, soup!.id, NOW);
		const before = everything();
		expectHttpError(() => removeRequest(householdId, soup!.id), 404);
		expect(everything()).toEqual(before);
		expect(listCompletedRequests(householdId).map((request) => request.name)).toEqual(['Soup']);
	});
});

describe('completeRequest', () => {
	it('moves the request to the completed history, as it was, with who asked and when', () => {
		const sam = addMember('Sam');
		ask('Soup', 'With crackers', NOW, sam);
		askRestaurant('Olive Garden', null, NOW + 1, addMember('Kim'));
		ask('Pie', null, NOW + 2);
		const [soup, olive] = listRequests(householdId);
		completeRequest(householdId, soup!.id, NOW + 10);
		completeRequest(householdId, olive!.id, NOW + 20);
		expect(listRequests(householdId).map((request) => request.name)).toEqual(['Pie']);
		expect(listCompletedRequests(householdId)).toEqual([
			{
				id: olive!.id,
				kind: 'restaurant',
				name: 'Olive Garden',
				note: null,
				askedBy: 'Kim',
				completedAt: NOW + 20
			},
			{
				id: soup!.id,
				kind: 'dish',
				name: 'Soup',
				note: 'With crackers',
				dishId: dishNamed('Soup')!.id,
				askedBy: 'Sam',
				completedAt: NOW + 10
			}
		]);
		// Its recipe stays in Recipes, and the request stays tied to who asked.
		expect(dishNamed('Soup')).toMatchObject({ archivedAt: null });
		const row = db().select().from(dishRequests).where(eq(dishRequests.id, soup!.id)).get();
		expect(row).toMatchObject({ userId: sam, completedAt: NOW + 10, askedBy: 'Sam' });
	});

	it('is not found once someone completed or removed it, so it is never completed twice', () => {
		ask('Soup');
		ask('Pie');
		const [soup, pie] = listRequests(householdId);
		completeRequest(householdId, soup!.id, NOW);
		removeRequest(householdId, pie!.id);
		const before = everything();
		expectHttpError(() => completeRequest(householdId, soup!.id, NOW + 1), 404);
		expectHttpError(() => completeRequest(householdId, pie!.id, NOW + 1), 404);
		expect(everything()).toEqual(before);
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({ name: 'Soup', completedAt: NOW })
		]);
	});

	it("refuses another household's request with a 404, changing nothing", () => {
		addRestaurantRequest(otherId, otherUserId, { name: 'Diner', note: null }, NOW);
		const [theirs] = listRequests(otherId);
		expectHttpError(() => completeRequest(householdId, theirs!.id, NOW), 404);
		expect(listRequests(otherId)).toHaveLength(1);
		expect(listCompletedRequests(otherId)).toEqual([]);
	});
});

describe('listCompletedRequests', () => {
	it("lists the household's own completed requests, newest first, leaving out active ones", () => {
		for (const name of ['Soup', 'Pie', 'Stew', 'Chili']) ask(name);
		addRequest(otherId, otherUserId, { name: 'Curry', note: null }, NOW);
		const [soup, pie, stew] = listRequests(householdId);
		completeRequest(householdId, pie!.id, NOW + 1);
		completeRequest(householdId, soup!.id, NOW + 2);
		// Completed at the same time, the newer request comes first.
		completeRequest(householdId, stew!.id, NOW + 1);
		completeRequest(otherId, listRequests(otherId)[0]!.id, NOW + 3);
		expect(listCompletedRequests(householdId).map((request) => request.name)).toEqual([
			'Soup',
			'Stew',
			'Pie'
		]);
		expect(listRequests(householdId).map((request) => request.name)).toEqual(['Chili']);
		expect(listCompletedRequests(otherId).map((request) => request.name)).toEqual(['Curry']);
	});

	it("names who asked by first name, and a removed member's whole name while a member has it (6.1)", () => {
		const sam = addMember('Sam Lee');
		ask('Soup', null, NOW, sam);
		ask('Pie', null, NOW + 1);
		const [soup, pie] = listRequests(householdId);
		completeRequest(householdId, soup!.id, NOW + 2);
		completeRequest(householdId, pie!.id, NOW + 3);
		const askers = () => listCompletedRequests(householdId).map((request) => request.askedBy);
		expect(askers()).toEqual(['Person', 'Sam']);
		removeMember(householdId, userId, sam);
		expect(askers()).toEqual(['Person', 'Sam']);
		addMember('sam Park');
		expect(askers()).toEqual(['Person', 'Sam Lee']);
		// Who asked is still kept whole (6.12).
		const kept = db().select({ askedBy: dishRequests.askedBy }).from(dishRequests).all();
		expect(kept.map((row) => row.askedBy)).toEqual([
			'Sam Lee',
			expect.stringMatching(/^Person \d+$/)
		]);
	});

	it('keeps the name as asked for, and who asked as they were named, whatever changes after', () => {
		const sam = addMember('Sam');
		ask('lasagna', 'Extra cheese', NOW, sam);
		completeRequest(householdId, listRequests(householdId)[0]!.id, NOW);
		updateDish(householdId, lasagna, recipe('Veggie lasagna'), 'keep', [], NOW);
		setDishArchived(householdId, lasagna, true, NOW);
		db().update(users).set({ name: 'Samantha' }).where(eq(users.id, sam)).run();
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({
				kind: 'dish',
				name: 'lasagna',
				note: 'Extra cheese',
				dishId: lasagna,
				askedBy: 'Sam'
			})
		]);
	});
});

describe('promoteDishRequest', () => {
	let rice: number;

	beforeEach(() => {
		rice = makeDish(householdId, recipe('Rice'));
	});

	/** Asks for the dish, and gives the request's id. */
	function requested(name: string, note: string | null = null): number {
		ask(name, note);
		const request = listRequests(householdId).find((candidate) => candidate.name === name);
		if (!request) throw new Error(`No request for ${name}`);
		return request.id;
	}

	/** Adds the request to the date, giving the dinner it went on. */
	function promote(requestId: number, to: DishDestination, date = DATE): number {
		const added = promoteDishRequest(householdId, date, requestId, to, NOW);
		if (added.kind !== 'added') throw new Error(`${added.name} is already on the dinner`);
		return added.dinnerId;
	}

	/** A new dinner, with the labels the page asked for. */
	function newDinner(first: string | null = null, added: string | null = null): DishDestination {
		return { labels: { first, added } };
	}

	/** The date's dinners as "Label: type, note, dishes", in the order they were added. */
	function day(date = DATE) {
		return getDay(householdId, date).map(
			(dinner) =>
				`${dinner.label}: ${dinner.type}, ${dinner.note}, ` +
				dinner.dishes.map((dish) => `${dish.name} (${dish.role})`).join(' ')
		);
	}

	it('puts the recipe on the dinner the page picked, as Main, and completes only that request', () => {
		const dinnerId = makeDinner(householdId, DATE);
		const request = requested('Lasagna');
		requested('Soup');
		expect(promote(request, { dinnerId })).toBe(dinnerId);
		expect(day()).toEqual(['null: cook, null, Lasagna (main)']);
		expect(listRequests(householdId).map((other) => other.name)).toEqual(['Soup']);
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({ id: request, name: 'Lasagna', dishId: lasagna, completedAt: NOW })
		]);
		// Its recipe stays in Recipes.
		expect(dishNamed('Lasagna')).toMatchObject({ id: lasagna, archivedAt: null });
		expect(db().select().from(dinners).get()?.updatedAt).toBe(NOW);
	});

	it('adds it as Side to a dinner with dishes, whose role can change after (6.9)', () => {
		const dinnerId = makeDinner(householdId, DATE, { dishes: [[rice, 'main']] });
		promote(requested('Lasagna'), { dinnerId });
		expect(day()).toEqual(['null: cook, null, Rice (main) Lasagna (side)']);
		setDinnerDishRole(householdId, DATE, dinnerId, lasagna, 'dessert', NOW);
		expect(day()).toEqual(['null: cook, null, Rice (main) Lasagna (dessert)']);

		// Bringing a dish has dishes too (Q26).
		const going = makeDinner(householdId, '2026-10-09', { type: 'going' });
		promote(requested('Soup'), { dinnerId: going }, '2026-10-09');
		expect(day('2026-10-09')).toEqual(['null: going, null, Soup (main)']);
	});

	it('plans a date with no dinner as Cooking at home at the usual servings (6.9, Q28)', () => {
		const dinnerId = promote(requested('Lasagna', 'Extra cheese'), newDinner());
		expect(getDay(householdId, DATE)).toEqual([
			{
				id: dinnerId,
				date: DATE,
				label: null,
				type: 'cook',
				restaurantName: null,
				note: 'Extra cheese',
				servings: 4,
				dishes: [
					{ dishId: lasagna, name: 'Lasagna', role: 'main', archived: false, photoKey: null }
				]
			}
		]);
		expect(listRequests(householdId)).toEqual([]);
	});

	it("adds a labeled Cooking at home dinner when none of the date's can have dishes (6.9)", () => {
		makeDinner(householdId, DATE, { type: 'eat_out', note: 'Pizza' });
		const kids = promote(requested('Lasagna', 'For the kids'), newDinner(' Adults ', 'Kids'));
		expect(day()).toEqual(['Adults: eat_out, Pizza, ', 'Kids: cook, For the kids, Lasagna (main)']);
		expect(getDay(householdId, DATE)[1]).toMatchObject({ id: kids, servings: 4 });

		// Later dinners need only their own label.
		plan('2026-10-09', ['leftovers', 'eat_out']);
		promote(requested('Soup'), newDinner(null, 'Guests'), '2026-10-09');
		expect(day('2026-10-09')).toEqual([
			'Dinner 1: leftovers, null, ',
			'Dinner 2: eat_out, null, ',
			'Guests: cook, null, Soup (main)'
		]);
	});

	it('needs the labels Add a dinner needs, and changes nothing until they are right', () => {
		makeDinner(householdId, DATE, { type: 'eat_out' });
		const request = requested('Lasagna');
		const before = everything();
		const tries: [DishDestination, string][] = [
			[newDinner('Adults', ''), 'Enter a label for each dinner'],
			[newDinner(' ', 'Kids'), 'Enter a label for each dinner'],
			// The first dinner's label is set before the new one's is checked.
			[newDinner('Kids', 'KIDS'), 'Give each dinner on this day a different label'],
			[newDinner('Adults', 'x'.repeat(31)), 'Keep a label under 30 characters'],
			// The page showed the date with no dinner, or with more than one.
			[newDinner(), CHANGED],
			[newDinner(null, 'Kids'), CHANGED]
		];
		for (const [to, message] of tries) expect(refusal(() => promote(request, to))).toBe(message);
		expect(everything()).toEqual(before);
	});

	it('adds a fifth dinner but not a sixth, and still adds to a full day that can take it', () => {
		plan(DATE, ['eat_out', 'eat_out', 'leftovers', 'eat_out']);
		promote(requested('Soup'), newDinner(null, 'Fifth'), DATE);
		expect(day().at(-1)).toBe('Fifth: cook, null, Soup (main)');

		const full = '2026-10-09';
		plan(full, ['eat_out', 'eat_out', 'leftovers', 'eat_out', 'leftovers']);
		const request = requested('Lasagna');
		const before = everything();
		expect(refusal(() => promote(request, newDinner(null, 'Sixth'), full))).toBe(
			'This day already has 5 dinners, and none can have dishes. Switch one to Cooking at home or Bringing a dish to add dishes.'
		);
		expect(everything()).toEqual(before);

		const last = plan('2026-10-10', ['eat_out', 'eat_out', 'eat_out', 'eat_out', 'cook']).at(-1);
		promote(request, { dinnerId: last ?? 0 }, '2026-10-10');
		expect(day('2026-10-10').at(-1)).toBe('Dinner 5: cook, null, Lasagna (main)');
	});

	it("puts the request's note on the end of the dinner's, on a line of its own", () => {
		const noted = makeDinner(householdId, DATE, { note: 'Grandma visits' });
		promote(requested('Lasagna', 'Extra cheese'), { dinnerId: noted });
		expect(getDay(householdId, DATE)[0]?.note).toBe('Grandma visits\nExtra cheese');

		const empty = makeDinner(householdId, '2026-10-09');
		promote(requested('Soup', 'Spicy'), { dinnerId: empty }, '2026-10-09');
		expect(getDay(householdId, '2026-10-09')[0]?.note).toBe('Spicy');

		// A request without a note leaves the dinner's as it was.
		promote(requested('Stew'), { dinnerId: noted });
		expect(getDay(householdId, DATE)[0]?.note).toBe('Grandma visits\nExtra cheese');
	});

	it("refuses a note that would take the dinner's past 2500 characters, changing nothing", () => {
		const dinnerId = makeDinner(householdId, DATE, { note: 'a'.repeat(2489) });
		const tooLong = requested('Lasagna', 'b'.repeat(11));
		const before = everything();
		expect(refusal(() => promote(tooLong, { dinnerId }))).toBe(
			"The request's note would make this dinner's note longer than 2500 characters. Shorten the dinner's note first."
		);
		expect(everything()).toEqual(before);

		promote(requested('Soup', 'b'.repeat(10)), { dinnerId });
		expect(getDay(householdId, DATE)[0]?.note).toHaveLength(2500);
	});

	it('changes nothing for a dish already on the dinner, and names it as it is now (MEA-198)', () => {
		const dinnerId = makeDinner(householdId, DATE, { dishes: [[lasagna, 'main']] });
		const again = requested('Lasagna', 'Extra cheese');
		updateDish(householdId, lasagna, recipe("Grandma's lasagna"), 'keep', [], NOW);
		const before = everything();
		expect(promoteDishRequest(householdId, DATE, again, { dinnerId }, NOW)).toEqual({
			kind: 'onDinner',
			name: "Grandma's lasagna"
		});
		expect(everything()).toEqual(before);
		expect(listCompletedRequests(householdId)).toEqual([]);
	});

	it('refuses an archived recipe, changing nothing', () => {
		const dinnerId = makeDinner(householdId, DATE);
		const riceRequest = requested('Rice');
		// The request keeps its recipe after it's archived (6.12).
		setDishArchived(householdId, rice, true, NOW);
		const before = everything();
		expect(refusal(() => promote(riceRequest, { dinnerId }))).toBe('Restore Rice before adding it');
		expect(refusal(() => promote(riceRequest, newDinner(), '2026-10-09'))).toBe(
			'Restore Rice before adding it'
		);
		expect(everything()).toEqual(before);
	});

	it("refuses a dinner that can't have dishes, or that isn't on the date while others are (6.11)", () => {
		const eatOut = makeDinner(householdId, DATE, { type: 'eat_out' });
		const elsewhere = makeDinner(householdId, '2026-10-09');
		const theirs = makeDinner(otherId, DATE, { note: 'Theirs' });
		// The page showed no dinner that can have dishes, and someone switched one since.
		makeDinner(householdId, '2026-10-10');
		const request = requested('Lasagna');
		const before = everything();
		expect(refusal(() => promote(request, { dinnerId: eatOut }))).toBe(
			'Switch to Cooking at home or Bringing a dish to add dishes'
		);
		expect(refusal(() => promote(request, { dinnerId: elsewhere }))).toBe(CHANGED);
		expect(refusal(() => promote(request, { dinnerId: theirs }))).toBe(CHANGED);
		expect(refusal(() => promote(request, newDinner(), '2026-10-10'))).toBe(CHANGED);
		expect(refusal(() => promote(request, newDinner(null, 'Kids'), '2026-10-10'))).toBe(CHANGED);
		expect(everything()).toEqual(before);
	});

	it('plans the date again when the dinner the page picked is gone and none is left (6.11)', () => {
		const gone = makeDinner(householdId, DATE, { note: 'Busy day' });
		clearDinner(householdId, DATE, gone, NOW);
		const dinnerId = promote(requested('Lasagna', 'Extra cheese'), { dinnerId: gone });
		expect(dinnerId).not.toBe(gone);
		expect(day()).toEqual(['null: cook, Extra cheese, Lasagna (main)']);

		// Labels asked for while the date had dinners, which someone cleared since.
		const cleared = makeDinner(householdId, '2026-10-09', { type: 'eat_out' });
		clearDinner(householdId, '2026-10-09', cleared, NOW);
		promote(requested('Soup'), newDinner('Adults', 'Kids'), '2026-10-09');
		expect(day('2026-10-09')).toEqual(['null: cook, null, Soup (main)']);
	});

	it("is not found for a removed request, a restaurant request or another household's", () => {
		const dinnerId = makeDinner(householdId, DATE);
		const removed = requested('Lasagna');
		removeRequest(householdId, removed);
		askRestaurant('Olive Garden');
		const restaurant = listRequests(householdId)[0]?.id ?? 0;
		addRequest(otherId, otherUserId, { name: 'Curry', note: null }, NOW);
		const theirs = listRequests(otherId)[0]?.id ?? 0;
		const before = everything();
		for (const requestId of [removed, restaurant, theirs]) {
			expectHttpError(() => promote(requestId, { dinnerId }), 404);
		}
		expect(everything()).toEqual(before);
	});

	it('is not found for a removed request once a newer one is made, changing nothing (6.11)', () => {
		const dinnerId = makeDinner(householdId, DATE);
		const removed = requested('Lasagna');
		removeRequest(householdId, removed);
		requested('Rice');
		const before = everything();
		expectHttpError(() => promote(removed, { dinnerId }), 404);
		expect(everything()).toEqual(before);
	});

	it('is not found for a request completed meanwhile, so it goes on no dinner twice (6.11)', () => {
		const dinnerId = makeDinner(householdId, DATE);
		const added = requested('Lasagna');
		promote(added, { dinnerId });
		const completed = requested('Rice');
		completeRequest(householdId, completed, NOW);
		const before = everything();
		expectHttpError(() => promote(added, newDinner(), '2026-10-09'), 404);
		expectHttpError(() => promote(completed, { dinnerId }), 404);
		expect(everything()).toEqual(before);
	});
});

describe('promoteRestaurantRequest', () => {
	/** Asks for the restaurant, and gives the request's id. */
	function requested(name: string, note: string | null = null): number {
		askRestaurant(name, note);
		const request = listRequests(householdId).find((candidate) => candidate.name === name);
		if (!request) throw new Error(`No request for ${name}`);
		return request.id;
	}

	function promote(
		requestId: number,
		labels: NewDinnerLabels = { first: null, added: null },
		date = DATE
	): number {
		return promoteRestaurantRequest(householdId, date, requestId, labels, NOW);
	}

	/** The date's dinners as "Label: type, restaurant, note, dishes", in the order they were added. */
	function day(date = DATE) {
		return getDay(householdId, date).map(
			(dinner) =>
				`${dinner.label}: ${dinner.type}, ${dinner.restaurantName}, ${dinner.note}, ` +
				dinner.dishes.map((dish) => dish.name).join(' ')
		);
	}

	it('plans a date with no dinner as Eating out there, with the note, and completes only that request', () => {
		const request = requested('Olive Garden', 'For her birthday');
		requested('Taco Bar');
		ask('Soup');
		const dinnerId = promote(request);
		expect(getDay(householdId, DATE)).toEqual([
			{
				id: dinnerId,
				date: DATE,
				label: null,
				type: 'eat_out',
				restaurantName: 'Olive Garden',
				note: 'For her birthday',
				servings: 4,
				dishes: []
			}
		]);
		expect(db().select().from(dinners).get()).toMatchObject({ createdAt: NOW, updatedAt: NOW });
		expect(listRequests(householdId).map((other) => other.name)).toEqual(['Taco Bar', 'Soup']);
		expect(listCompletedRequests(householdId)).toEqual([
			expect.objectContaining({
				id: request,
				kind: 'restaurant',
				name: 'Olive Garden',
				note: 'For her birthday',
				completedAt: NOW
			})
		]);

		// A request without a note makes a dinner without one.
		promote(requested('Diner'), undefined, '2026-10-09');
		expect(day('2026-10-09')).toEqual(['null: eat_out, Diner, null, ']);
	});

	it('adds a separate dinner to a day with one, labeling both, and leaves the first as it was', () => {
		const first = makeDinner(householdId, DATE, { note: 'Busy', dishes: [[lasagna, 'main']] });
		const before = getDay(householdId, DATE)[0];
		const dinnerId = promote(requested('Olive Garden', 'At 7'), { first: ' Kids ', added: 'Adults' });
		expect(getDay(householdId, DATE)).toEqual([
			{ ...before, id: first, label: 'Kids' },
			{
				id: dinnerId,
				date: DATE,
				label: 'Adults',
				type: 'eat_out',
				restaurantName: 'Olive Garden',
				note: 'At 7',
				servings: 4,
				dishes: []
			}
		]);

		// Even an Eating out dinner with no restaurant yet stays as it is.
		makeDinner(householdId, '2026-10-09', { type: 'eat_out', note: 'Somewhere' });
		promote(requested('Taco Bar'), { first: 'Us', added: 'Them' }, '2026-10-09');
		expect(day('2026-10-09')).toEqual([
			'Us: eat_out, null, Somewhere, ',
			'Them: eat_out, Taco Bar, null, '
		]);
		expect(listRequests(householdId)).toEqual([]);
	});

	it('adds a fifth dinner with its own label, but not a sixth, changing nothing', () => {
		plan(DATE, ['cook', 'eat_out', 'going', 'leftovers']);
		promote(requested('Olive Garden'), { first: null, added: 'Fifth' });
		expect(day()).toHaveLength(5);
		expect(day().at(-1)).toBe('Fifth: eat_out, Olive Garden, null, ');

		const full = '2026-10-09';
		plan(full, ['cook', 'eat_out', 'going', 'leftovers', 'cook']);
		const request = requested('Taco Bar', 'Tuesday deal');
		const before = everything();
		// The page doesn't ask for labels on a full day, so it sends none.
		for (const labels of [
			{ first: null, added: null },
			{ first: null, added: 'Sixth' }
		]) {
			expect(refusal(() => promote(request, labels, full))).toBe(
				'This day already has 5 dinners. Clear one to add another.'
			);
		}
		expect(everything()).toEqual(before);
	});

	it('needs the labels Add a dinner needs, and changes nothing until they are right', () => {
		makeDinner(householdId, DATE, { type: 'eat_out' });
		const request = requested('Olive Garden');
		const before = everything();
		const tries: [NewDinnerLabels, string][] = [
			[{ first: 'Adults', added: '' }, 'Enter a label for each dinner'],
			[{ first: ' ', added: 'Kids' }, 'Enter a label for each dinner'],
			[{ first: 'Kids', added: 'KIDS' }, 'Give each dinner on this day a different label'],
			[{ first: 'Adults', added: 'x'.repeat(31) }, 'Keep a label under 30 characters'],
			// The page showed the date with no dinner, or with more than one.
			[{ first: null, added: null }, CHANGED],
			[{ first: null, added: 'Kids' }, CHANGED]
		];
		for (const [labels, message] of tries) {
			expect(refusal(() => promote(request, labels))).toBe(message);
		}
		expect(refusal(() => promote(request, undefined, '2026-02-30'))).toBe('Pick a date');
		expect(everything()).toEqual(before);
	});

	it('plans the date when the dinners the page showed were cleared meanwhile (6.11)', () => {
		const cleared = makeDinner(householdId, DATE, { type: 'cook' });
		clearDinner(householdId, DATE, cleared, NOW);
		promote(requested('Olive Garden'), { first: 'Adults', added: 'Kids' });
		expect(day()).toEqual(['null: eat_out, Olive Garden, null, ']);
	});

	it("is not found for a removed request, a dish request or another household's, changing nothing", () => {
		makeDinner(householdId, DATE);
		const removed = requested('Olive Garden');
		removeRequest(householdId, removed);
		ask('Soup');
		const dish = listRequests(householdId)[0]?.id ?? 0;
		addRestaurantRequest(otherId, otherUserId, { name: 'Diner', note: null }, NOW);
		const theirs = listRequests(otherId)[0]?.id ?? 0;
		const before = everything();
		for (const requestId of [removed, dish, theirs]) {
			expectHttpError(() => promote(requestId, { first: 'Adults', added: 'Kids' }), 404);
		}
		expect(everything()).toEqual(before);
	});

	it('is not found for a request completed meanwhile, so it plans no second dinner (6.11)', () => {
		const added = requested('Olive Garden');
		promote(added);
		const completed = requested('Taco Bar');
		completeRequest(householdId, completed, NOW);
		const before = everything();
		for (const requestId of [added, completed]) {
			expectHttpError(() => promote(requestId, undefined, '2026-10-09'), 404);
		}
		expect(everything()).toEqual(before);
	});
});

it("removing a member removes their active requests, dish and restaurant, and keeps everyone else's", () => {
	const memberId = addMember('Sam');
	ask('Soup', null, NOW, memberId);
	askRestaurant('Olive Garden', null, NOW, memberId);
	ask('Pie', null, NOW + 1);
	askRestaurant('Taco Bar', null, NOW + 2);
	removeMember(householdId, userId, memberId);
	expect(listRequests(householdId).map((request) => request.name)).toEqual(['Pie', 'Taco Bar']);
});

it('removing a member keeps their completed requests in the history, still naming them', () => {
	const memberId = addMember('Sam');
	ask('Soup', null, NOW, memberId);
	ask('Stew', null, NOW, memberId);
	askRestaurant('Diner', 'Late lunch', NOW, memberId);
	ask('Pie', null, NOW + 1);
	askRestaurant('Taco Bar', null, NOW + 2);
	const [, stew, diner, , taco] = listRequests(householdId);
	completeRequest(householdId, stew!.id, NOW + 3);
	promoteRestaurantRequest(householdId, DATE, diner!.id, { first: null, added: null }, NOW + 4);
	completeRequest(householdId, taco!.id, NOW + 5);
	removeMember(householdId, userId, memberId);
	expect(listRequests(householdId).map((request) => request.name)).toEqual(['Pie']);
	expect(listCompletedRequests(householdId)).toEqual([
		expect.objectContaining({ name: 'Taco Bar', askedBy: 'Person' }),
		expect.objectContaining({ name: 'Diner', note: 'Late lunch', askedBy: 'Sam' }),
		expect.objectContaining({ name: 'Stew', askedBy: 'Sam' })
	]);
	// Theirs are off their account, which is gone; everyone else's stay tied to who asked.
	const asker = (name: string) =>
		db()
			.select({ userId: dishRequests.userId })
			.from(dishRequests)
			.where(eq(dishRequests.name, name))
			.get()?.userId;
	expect([asker('Taco Bar'), asker('Diner'), asker('Stew')]).toEqual([userId, null, null]);
});

it('the database rejects a dish from another household', () => {
	const curry = makeDish(otherId, recipe('Curry'));
	expect(() =>
		db()
			.insert(dishRequests)
			.values({
				householdId,
				userId,
				name: 'Curry',
				note: null,
				dishId: curry,
				createdAt: NOW
			})
			.run()
	).toThrow(/FOREIGN KEY/);
});

it("the database rejects another household's member as who asked (4.5)", () => {
	expect(() =>
		db()
			.insert(dishRequests)
			.values({
				householdId,
				userId: otherUserId,
				kind: 'restaurant',
				name: 'Diner',
				note: null,
				createdAt: NOW
			})
			.run()
	).toThrow(/FOREIGN KEY/);
	expect(listRequests(householdId)).toEqual([]);
});

it('the database names who asked on every completed request, and only there, and keeps who asked on every active one', () => {
	const insert =
		(fields: { userId: number | null; completedAt: number | null; askedBy: string | null }) =>
		() =>
			db()
				.insert(dishRequests)
				.values({ householdId, kind: 'restaurant', name: 'Diner', createdAt: NOW, ...fields })
				.run();
	expect(insert({ userId, completedAt: NOW, askedBy: null })).toThrow(
		/CHECK constraint failed: dish_requests_asked_by/
	);
	expect(insert({ userId, completedAt: null, askedBy: 'Sam' })).toThrow(
		/CHECK constraint failed: dish_requests_asked_by/
	);
	expect(insert({ userId: null, completedAt: null, askedBy: null })).toThrow(
		/CHECK constraint failed: dish_requests_asker/
	);
	expect(db().select().from(dishRequests).all()).toEqual([]);
	// A completed request outlasts who asked.
	insert({ userId: null, completedAt: NOW, askedBy: 'Sam' })();
	expect(listCompletedRequests(householdId)).toEqual([
		expect.objectContaining({ name: 'Diner', askedBy: 'Sam' })
	]);
});

it('the database refuses a restaurant request with a dish, and a dish request without one', () => {
	const insert = (kind: 'dish' | 'restaurant', dishId: number | null) => () =>
		db()
			.insert(dishRequests)
			.values({ householdId, userId, kind, name: 'Lasagna', note: null, dishId, createdAt: NOW })
			.run();
	expect(insert('restaurant', lasagna)).toThrow(/CHECK constraint failed: dish_requests_kind_dish/);
	expect(insert('dish', null)).toThrow(/CHECK constraint failed: dish_requests_kind_dish/);
	expect(listRequests(householdId)).toEqual([]);
});
