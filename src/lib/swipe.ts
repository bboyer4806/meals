// Swiping sideways (design 7): the Menu's days change the week (MEA-45), and a date's page opens
// the next or previous date (MEA-314). A swipe is one finger going at least SWIPE_DISTANCE pixels
// across, and at least twice as far across as up or down, so taps, scrolling and short or slanted
// swipes aren't swipes, and a second finger makes it a pinch. What's swiped follows a finger that
// sets off across rather than up or down (MEA-249, MEA-318; #lib/slide.svelte.ts). Nothing here
// stops the browser scrolling, and a swipe moves too far to be a tap, so the browser sends no
// click to what it crossed.

const SWIPE_DISTANCE = 60;
// How far a finger goes before it's clear whether it's moving what's swiped or scrolling the page.
const SWIPE_SLOP = 10;

export type SwipeDirection = 'left' | 'right';

/**
 * Which way a finger swiped that went `across` pixels to the right (negative is to the left) and
 * `down` pixels down (negative is up), or null when that's no swipe.
 */
export function swipeDirection(across: number, down: number): SwipeDirection | null {
	if (Math.abs(across) < SWIPE_DISTANCE || Math.abs(across) < 2 * Math.abs(down)) return null;
	return across < 0 ? 'left' : 'right';
}

/**
 * Whether a finger that has gone `across` pixels to the right and `down` pixels down set off
 * across, at least twice as far across as up or down, rather than up or down, scrolling the page.
 * Null until it's gone SWIPE_SLOP pixels, when that isn't clear yet.
 */
export function setOffAcross(across: number, down: number): boolean | null {
	if (Math.hypot(across, down) < SWIPE_SLOP) return null;
	return Math.abs(across) >= 2 * Math.abs(down);
}
