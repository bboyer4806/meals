import { describe, expect, it } from 'vitest';
import { setOffAcross, swipeDirection } from './swipe.ts';

describe('swipeDirection', () => {
	it('is the way a finger went 60 pixels or more across', () => {
		expect(swipeDirection(-60, 0)).toBe('left');
		expect(swipeDirection(60, 0)).toBe('right');
		expect(swipeDirection(-400, 0)).toBe('left');
		expect(swipeDirection(400, 0)).toBe('right');
	});

	it('is no swipe for a finger that went less than 60 pixels across, as a tap does', () => {
		expect(swipeDirection(0, 0)).toBeNull();
		expect(swipeDirection(-59, 0)).toBeNull();
		expect(swipeDirection(59, 0)).toBeNull();
	});

	it('takes twice as far across as up or down, so scrolling and slanted swipes are no swipe', () => {
		expect(swipeDirection(-100, 50)).toBe('left');
		expect(swipeDirection(100, -50)).toBe('right');
		expect(swipeDirection(-100, 51)).toBeNull();
		expect(swipeDirection(100, -51)).toBeNull();
		expect(swipeDirection(70, -300)).toBeNull();
	});
});

describe('setOffAcross', () => {
	it("isn't clear until a finger has gone 10 pixels, as in a tap", () => {
		expect(setOffAcross(0, 0)).toBeNull();
		expect(setOffAcross(-9, 0)).toBeNull();
		expect(setOffAcross(0, 9)).toBeNull();
		// 9.9 pixels on the slant.
		expect(setOffAcross(7, -7)).toBeNull();
	});

	it('is across for a finger that went at least twice as far across as up or down', () => {
		expect(setOffAcross(-10, 0)).toBe(true);
		expect(setOffAcross(10, 0)).toBe(true);
		expect(setOffAcross(10, 5)).toBe(true);
		expect(setOffAcross(-10, -5)).toBe(true);
		expect(setOffAcross(-200, 20)).toBe(true);
	});

	it('is up or down for a finger that went more than half as far up or down as across', () => {
		expect(setOffAcross(0, 10)).toBe(false);
		expect(setOffAcross(0, -10)).toBe(false);
		expect(setOffAcross(10, 5.1)).toBe(false);
		expect(setOffAcross(-8, -6)).toBe(false);
		expect(setOffAcross(70, -300)).toBe(false);
	});
});
