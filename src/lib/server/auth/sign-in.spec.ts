import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { invites, users } from '../db/schema.ts';
import { freshDb, makeHousehold } from '../testing.ts';
import { createInvite } from '../data/households.ts';
import { returnPath, signIn } from './sign-in.ts';

const ADMIN = 'admin@example.com';
const profile = (email: string, sub = `sub-${email}`) => ({ sub, email, name: 'Pat' });

function userFor(userId: number) {
	return db().select().from(users).where(eq(users.id, userId)).get();
}

beforeEach(freshDb);

describe('signIn', () => {
	it('turns away an account without an invite', () => {
		expect(signIn(profile('stranger@example.com'), ADMIN, 0)).toEqual({
			kind: 'not-invited',
			email: 'stranger@example.com'
		});
		expect(db().select().from(users).all()).toHaveLength(0);
	});

	it('lets the admin in the first time, without a household', () => {
		const result = signIn(profile('Admin@Example.com'), ADMIN, 0);
		expect(result.kind).toBe('signed-in');
		if (result.kind !== 'signed-in') return;
		expect(userFor(result.userId)).toMatchObject({ email: ADMIN, householdId: null });
	});

	it('adds an invited person to the household and uses up the invite', () => {
		const { householdId } = makeHousehold();
		createInvite(householdId, 'Sam@Example.com', 0);
		const result = signIn(profile('sam@example.com'), ADMIN, 0);
		if (result.kind !== 'signed-in') throw new Error('expected sign-in');
		expect(userFor(result.userId)?.householdId).toBe(householdId);
		expect(db().select().from(invites).all()).toHaveLength(0);
	});

	it('starts a person invited to create a household without one, keeping the invite', () => {
		createInvite(null, 'new@example.com', 0);
		const result = signIn(profile('new@example.com'), ADMIN, 0);
		if (result.kind !== 'signed-in') throw new Error('expected sign-in');
		expect(userFor(result.userId)?.householdId).toBeNull();
		// It's used up when they set up their household (6.1).
		expect(db().select().from(invites).all()).toHaveLength(1);
	});

	it('leaves someone invited by more than one household to choose, keeping the invites (MEA-112)', () => {
		const mine = makeHousehold();
		const theirs = makeHousehold();
		createInvite(mine.householdId, 'sam@example.com', 0);
		createInvite(theirs.householdId, 'sam@example.com', 0);
		const result = signIn(profile('Sam@Example.com'), ADMIN, 0);
		if (result.kind !== 'signed-in') throw new Error('expected sign-in');
		expect(userFor(result.userId)?.householdId).toBeNull();
		expect(db().select().from(invites).all()).toHaveLength(2);
	});

	it('leaves the admin to choose when a household invited them too (MEA-112)', () => {
		const { householdId } = makeHousehold();
		createInvite(householdId, ADMIN, 0);
		const result = signIn(profile(ADMIN), ADMIN, 0);
		if (result.kind !== 'signed-in') throw new Error('expected sign-in');
		expect(userFor(result.userId)?.householdId).toBeNull();
		expect(db().select().from(invites).all()).toHaveLength(1);
	});

	it('recognizes a returning account by its Google ID and refreshes its email', () => {
		createInvite(null, 'old@example.com', 0);
		const first = signIn(profile('old@example.com', 'google-1'), ADMIN, 0);
		const again = signIn({ sub: 'google-1', email: 'new@example.com', name: 'Pat B' }, ADMIN, 0);
		expect(again).toEqual(first);
		if (again.kind !== 'signed-in') return;
		expect(userFor(again.userId)).toMatchObject({ email: 'new@example.com', name: 'Pat B' });
	});
});

describe('returnPath', () => {
	const SITE = 'https://meals.example.com';

	it('keeps a page on this site, with its query (6.17)', () => {
		expect(returnPath('/oauth/authorize?client_id=a&state=b', SITE)).toBe(
			'/oauth/authorize?client_id=a&state=b'
		);
		expect(returnPath('/ai/proposals/3', SITE)).toBe('/ai/proposals/3');
	});

	it('never sends a sign-in to another site', () => {
		for (const elsewhere of [
			'https://evil.example/',
			'//evil.example/',
			'/\\evil.example',
			'x',
			'//meals.example.com/path',
			'/a/..//evil.example',
			'/\t/evil.example',
			'//['
		]) {
			expect(returnPath(elsewhere, SITE), elsewhere).toBeNull();
		}
		expect(returnPath('/recipes?q=' + 'a'.repeat(4000), SITE)).toBeNull();
		expect(returnPath(null, SITE)).toBeNull();
		expect(returnPath(undefined, SITE)).toBeNull();
	});
});
