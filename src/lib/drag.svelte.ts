import { on } from 'svelte/events';

// Dragging something onto a place on the page: a grocery line onto another store's group (design
// 7, Grocery list; MEA-281), or a day onto another day of the Menu's week (design 7, Menu;
// MEA-309). A mouse drags once it moves a few pixels, so a click without that still does what it
// did. A finger holds still for a moment first, so a tap still does what it did and a swipe still
// scrolls; holding it selects no text and opens no menu, and while it drags, the page doesn't
// scroll under it. Over the header or the tab bar, or within EDGE pixels of them, the page
// scrolls, faster the nearer the pointer is, so a place off the screen can be reached. Once the
// header has scrolled away, as it does on a short screen, within EDGE pixels of the top of the
// screen does too (MEA-220). A second finger, or a touch the browser takes over, as for a pinch,
// ends it, moving nothing.

const DRAG_DISTANCE = 5;
const HOLD_MS = 500;
// How far a finger may drift while it holds; any further, it's scrolling the page.
const HOLD_SLOP = 10;
// How near the header or the tab bar a drag scrolls the page, and how fast at most, in pixels a
// frame, since a finger dragging can't scroll it.
const EDGE = 48;
const SCROLL_SPEED = 12;

/** What a page does with its drags: where what's dragged can go, and what starts and ends one. */
type Handlers<T, Target> = {
	/** Where `dragged` goes if let go at a point on the screen, or null for nowhere. */
	targetAt(x: number, y: number, dragged: T): Target | null;
	/** A drag has started, as a mouse moves or a finger has held still. */
	start(dragged: T): void;
	/** Let go over a place it can go. */
	drop(dragged: T, target: Target): void;
};

/**
 * A page's drags, of what `T` is, onto places that `Target` names. The page presses what can be
 * dragged with `press`, and gives each of those elements `noHoldMenu` and `stopScrolling`.
 */
export class Drag<T, Target> {
	/** What's dragged, once a drag has started. */
	dragged = $state.raw<T | null>(null);
	/** Where it goes if let go now. */
	target = $state.raw<Target | null>(null);

	#handlers: Handlers<T, Target>;
	#press: {
		what: T;
		pointerId: number;
		mouse: boolean;
		x: number;
		y: number;
		hold?: ReturnType<typeof setTimeout>;
	} | null = null;
	#pointer = { x: 0, y: 0 };
	#scrolling = 0;
	// The drop's click would open what's under it.
	#swallowClick = false;

	constructor(handlers: Handlers<T, Target>) {
		this.#handlers = handlers;
		$effect(() => {
			const stops = [
				on(window, 'pointerdown', this.#pointerDown),
				on(window, 'pointermove', this.#movePointer),
				on(window, 'pointerup', this.#release),
				on(window, 'pointercancel', this.cancel),
				on(window, 'click', this.#clickCapture, { capture: true })
			];
			// Leaving the page ends a drag, so it scrolls no other page.
			return () => {
				for (const stop of stops) stop();
				this.cancel();
			};
		});
	}

	/** A pointer pressed on something that can be dragged. */
	press = (event: PointerEvent, what: T) => {
		const mouse = event.pointerType === 'mouse';
		if (this.#press || (mouse && event.button !== 0)) return;
		this.#press = { what, pointerId: event.pointerId, mouse, x: event.clientX, y: event.clientY };
		this.#pointer = { x: event.clientX, y: event.clientY };
		// Keeps the drag's events coming when the pointer leaves the window.
		if (mouse) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		else this.#press.hold = setTimeout(this.#startDrag, HOLD_MS);
	};

	/** Ends a press or a drag, moving nothing. */
	cancel = () => {
		clearTimeout(this.#press?.hold);
		cancelAnimationFrame(this.#scrolling);
		this.#press = null;
		this.dragged = null;
		this.target = null;
	};

	/** A finger held on something that drags opens no menu for it, which would end its drag. */
	noHoldMenu = (event: MouseEvent) => {
		if (this.#press && !this.#press.mouse) event.preventDefault();
	};

	/**
	 * Keeps a finger dragging from scrolling the page. Svelte's own touchmove handlers can't, as
	 * they're passive.
	 */
	stopScrolling = (element: HTMLElement) =>
		on(
			element,
			'touchmove',
			(event) => {
				if (this.dragged !== null) event.preventDefault();
			},
			{ passive: false }
		);

	#startDrag = () => {
		if (!this.#press) return;
		this.dragged = this.#press.what;
		this.#handlers.start(this.#press.what);
		window.getSelection()?.removeAllRanges();
		this.#follow();
	};

	#movePointer = (event: PointerEvent) => {
		const press = this.#press;
		if (!press || event.pointerId !== press.pointerId) return;
		this.#pointer = { x: event.clientX, y: event.clientY };
		if (this.dragged !== null) {
			this.#follow();
			return;
		}
		const distance = Math.hypot(event.clientX - press.x, event.clientY - press.y);
		if (press.mouse && distance >= DRAG_DISTANCE) this.#startDrag();
		else if (!press.mouse && distance >= HOLD_SLOP) this.cancel();
	};

	/**
	 * Follows the pointer: finds where what's dragged would go, and scrolls the page while the
	 * pointer is near the header or the tab bar, finding it again on each frame as the page moves
	 * under a pointer that stays still.
	 */
	#follow = () => {
		cancelAnimationFrame(this.#scrolling);
		const dragged = this.dragged;
		if (dragged === null) return;
		this.target = this.#handlers.targetAt(this.#pointer.x, this.#pointer.y, dragged);
		const step = scrollStep(this.#pointer.y);
		if (step === 0) return;
		this.#scrolling = requestAnimationFrame(() => {
			window.scrollBy(0, step);
			this.#follow();
		});
	};

	#release = (event: PointerEvent) => {
		const press = this.#press;
		if (!press || event.pointerId !== press.pointerId) return;
		const dragged = this.dragged;
		this.cancel();
		if (dragged === null) return;
		this.#swallowClick = true;
		const target = this.#handlers.targetAt(event.clientX, event.clientY, dragged);
		if (target !== null) this.#handlers.drop(dragged, target);
	};

	#pointerDown = (event: PointerEvent) => {
		this.#swallowClick = false;
		// A second finger makes it a pinch.
		if (this.#press && event.pointerId !== this.#press.pointerId) this.cancel();
	};

	#clickCapture = (event: MouseEvent) => {
		if (!this.#swallowClick) return;
		this.#swallowClick = false;
		event.preventDefault();
		event.stopPropagation();
	};
}

/**
 * How far a frame scrolls the page for a drag at `y`: up near the header, or near the top of the
 * screen once the header has scrolled away, as it does on a short screen (MEA-220), and down near
 * the tab bar, faster the nearer it is, and not at all elsewhere.
 */
function scrollStep(y: number): number {
	const header = document.querySelector('header')!.getBoundingClientRect();
	const top = Math.max(header.bottom, 0) + EDGE;
	const bottom = document.querySelector('nav.tabs')!.getBoundingClientRect().top - EDGE;
	const past = y < top ? y - top : y > bottom ? y - bottom : 0;
	return Math.max(-1, Math.min(1, past / EDGE)) * SCROLL_SPEED;
}
