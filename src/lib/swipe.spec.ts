import { describe, expect, it } from 'vitest';
import { swipeDirection } from './swipe.ts';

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
