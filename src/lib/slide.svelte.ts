import { afterNavigate, onNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import { prefersReducedMotion } from 'svelte/motion';
import { setOffAcross, swipeDirection, type SwipeDirection } from './swipe.ts';

// What a swipe moves with the finger: the Menu's days, which change the week (design 7, Menu;
// MEA-249), or a date's page, which opens the next or previous date (design 7, Dinner; MEA-318).
// It follows a finger that sets off across rather than up or down (#lib/swipe.ts), with what's
// before or after it beside it, which the page draws while it moves. When the finger lifts, it
// slides on into what the swipe opens, which shows once it's in place, or back into place when
// the page doesn't take the swipe. A finger that starts while it slides, or while what a swipe
// counts from is on its way, doesn't move it, though its swipe still counts (MEA-149), and one in
// a sheet moves nothing. With reduced motion, it goes straight into place.

const SLIDE_MS = 250;

/** Before what shows, on the left, or after it, on the right. */
export type Side = 'previous' | 'next';

/** What a page does with its swipes. */
type Handlers = {
	/** What shows, such as the week's Sunday or the date; a slide away from it ends when it goes. */
	shown(): string;
	/** A finger lifted from a swipe that went this way. */
	swiped(direction: SwipeDirection): void;
	/** Whether what a swipe would count from is on its way, so a finger doesn't move it now. */
	waiting?(): boolean;
	/** It's in place again, from sliding on or back. */
	settled?(): void;
};

/**
 * What a swipe moves on a page. The page binds the element that moves as `track`, gives it
 * `transform`, sends touchstarts on it, and what's beside it, to `start`, and draws what's beside
 * it while it's `moving`.
 */
export class Slide {
	/** How far the finger has moved it, in pixels; to the left is negative. */
	dragged = $state(0);
	/** Sliding into place, once the finger lifts. */
	settling = $state<Promise<void> | null>(null);
	/** What moves. */
	track!: HTMLElement;

	#handlers: Handlers;
	// What it slid away from, and which way, until what it slid to opens.
	#slid = $state<{ from: string; to: Side } | null>(null);
	// Where the finger started, the element it pressed, and whether it moves what's swiped, once
	// that's clear.
	#swipe: { x: number; y: number; on: HTMLElement; follow: boolean | null } | null = null;

	constructor(handlers: Handlers) {
		this.#handlers = handlers;
		// What a swipe opens shows once it's in place, as does anything opened while it slides.
		onNavigate(() => this.settling ?? undefined);
		// Once something opens, what it slid away from is gone, or shows afresh.
		afterNavigate(() => (this.#slid = null));
	}

	/** Which way it slid, while what it slid away from still shows. */
	get slid(): Side | null {
		return this.#slid?.from === this.#handlers.shown() ? this.#slid.to : null;
	}

	/** Whether it's out of its place, so what's beside it shows. */
	get moving(): boolean {
		return this.dragged !== 0 || this.settling !== null || this.slid !== null;
	}

	/**
	 * Where it is. What's beside it is as wide as it and 2rem away, the page's padding on both
	 * sides, as on a page of its own.
	 */
	get transform(): string {
		const shift =
			this.slid === 'next'
				? 'calc(-100% - 2rem)'
				: this.slid === 'previous'
					? 'calc(100% + 2rem)'
					: `${this.dragged}px`;
		return `translateX(${shift})`;
	}

	/** Whether it's sliding, or what a swipe opened is on its way. */
	sliding(): boolean {
		return this.settling !== null || this.#slid !== null;
	}

	/** Follows a finger pressed on what's swiped, or what's beside it. */
	start = (event: TouchEvent) => {
		// A second finger makes it a pinch.
		if (event.touches.length > 1) return this.#cancel();
		this.letGo();
		const touch = event.touches[0];
		// A finger's touches all go to the element it pressed, even once that's gone from the page,
		// as what a swipe slid away from is when what it opens shows, so they're followed there
		// (MEA-149). Following its moves never holds up scrolling.
		const on = event.target as HTMLElement;
		// A swipe in a sheet stays in the sheet.
		if (!touch || on.closest('dialog')) return;
		on.addEventListener('touchmove', this.#move, { passive: true });
		on.addEventListener('touchend', this.#end);
		on.addEventListener('touchcancel', this.#cancel);
		this.#swipe = { x: touch.clientX, y: touch.clientY, on, follow: null };
		if (this.sliding() || this.#handlers.waiting?.()) this.#swipe.follow = false;
	};

	/** Stops following the finger, as when it drags a day instead, and gives where it started. */
	letGo = () => {
		const swipe = this.#swipe;
		this.#swipe = null;
		swipe?.on.removeEventListener('touchmove', this.#move);
		swipe?.on.removeEventListener('touchend', this.#end);
		swipe?.on.removeEventListener('touchcancel', this.#cancel);
		return swipe;
	};

	/** Slides back into place from where the finger left it. */
	slideBack(): void {
		if (this.dragged !== 0) this.#settle(() => (this.dragged = 0));
	}

	/**
	 * Slides on until what's on that side is in its place, while `open` opens it, which shows once
	 * it's in place.
	 */
	async slideOn(to: Side, open: () => Promise<void>): Promise<void> {
		const from = this.#handlers.shown();
		this.#settle(() => {
			this.#slid = { from, to };
			this.dragged = 0;
		});
		try {
			await open();
		} finally {
			// Nothing opened, so it's back in place. When something else opens instead, as Back
			// can, it waits for that.
			if (navigating.to === null) this.#slid = null;
		}
	}

	// A second finger, even off what's swiped, makes it a pinch.
	#move = (event: TouchEvent) => {
		if (event.touches.length > 1) return this.#cancel();
		const touch = event.touches[0];
		const swipe = this.#swipe;
		if (!swipe || !touch) return;
		const across = touch.clientX - swipe.x;
		swipe.follow ??= setOffAcross(across, touch.clientY - swipe.y);
		if (swipe.follow) this.dragged = across;
	};

	#end = (event: TouchEvent) => {
		const start = this.letGo();
		const end = event.changedTouches[0];
		if (!start || !end) return;
		const direction = swipeDirection(end.clientX - start.x, end.clientY - start.y);
		if (direction === null) this.slideBack();
		else this.#handlers.swiped(direction);
	};

	// A touch the browser takes over, or one that becomes a pinch, changes nothing.
	#cancel = () => {
		this.letGo();
		this.slideBack();
	};

	/** Slides from where it is to where `move` puts it. */
	#settle(move: () => void): void {
		const from = this.transform;
		move();
		const animation = this.track.animate([{ transform: from }, { transform: this.transform }], {
			duration: prefersReducedMotion.current ? 0 : SLIDE_MS,
			easing: 'ease-out'
		});
		this.settling = animation.finished.then(() => {
			this.settling = null;
			this.#handlers.settled?.();
		});
	}
}
