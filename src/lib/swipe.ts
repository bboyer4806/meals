// Swiping sideways (design 7): the Menu's days change the week (MEA-45), and a date's page opens
// the next or previous date (MEA-314). A swipe is one finger going at least SWIPE_DISTANCE pixels
// across, and at least twice as far across as up or down, so taps, scrolling and short or slanted
// swipes aren't swipes, and a second finger makes it a pinch. Nothing here stops the browser
// scrolling, and a swipe moves too far to be a tap, so the browser sends no click to what it
// crossed.

const SWIPE_DISTANCE = 60;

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
 * A touchstart handler for a page that doesn't move with the finger: once a finger pressed on it
 * lifts, `onswipe` gets the way it swiped, if it did. A touch the browser cancels, as when it takes
 * it over, is no swipe, and a swipe in a sheet on the page stays in the sheet.
 */
export function swipes(onswipe: (direction: SwipeDirection) => void): (event: TouchEvent) => void {
	// Where the finger started, and the element it pressed. A finger's touches all go to that
	// element, even once it's gone from the page, as when another date opens under the finger, so
	// they're followed there.
	let start: { x: number; y: number; on: HTMLElement } | null = null;

	/** Stops following the finger, and gives where it started. */
	function letGo() {
		const from = start;
		start = null;
		from?.on.removeEventListener('touchmove', move);
		from?.on.removeEventListener('touchend', end);
		from?.on.removeEventListener('touchcancel', letGo);
		return from;
	}

	// A second finger, even off the page, makes it a pinch.
	function move(event: TouchEvent) {
		if (event.touches.length > 1) letGo();
	}

	function end(event: TouchEvent) {
		const from = letGo();
		const to = event.changedTouches[0];
		if (!from || !to) return;
		const direction = swipeDirection(to.clientX - from.x, to.clientY - from.y);
		if (direction) onswipe(direction);
	}

	return (event) => {
		letGo();
		const touch = event.touches[0];
		const on = event.target as HTMLElement;
		if (event.touches.length > 1 || !touch || on.closest('dialog')) return;
		on.addEventListener('touchmove', move, { passive: true });
		on.addEventListener('touchend', end);
		on.addEventListener('touchcancel', letGo);
		start = { x: touch.clientX, y: touch.clientY, on };
	};
}
