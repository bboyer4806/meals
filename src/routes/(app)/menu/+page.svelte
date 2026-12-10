<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { tick } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { afterNavigate, goto, onNavigate, refreshAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import RequestDetails from '#lib/components/RequestDetails.svelte';
	import EditRequest from '#lib/components/EditRequest.svelte';
	import ItemInput from '#lib/components/ItemInput.svelte';
	import Sheet from '#lib/components/Sheet.svelte';
	import { formatDateLabel } from '#lib/dates.ts';
	import { DINNER_TYPE_LABELS, REQUEST_NAME_MAX, REQUEST_NOTE_MAX } from '#lib/menu.ts';

	let { data } = $props();

	type Day = (typeof data.days)[number];
	type Dinner = Day['dinners'][number];
	type ActiveRequest = (typeof data.requests)[number];

	// The week (design 7, Menu; MEA-284): each day before today is one dimmed line, and today and
	// each day after are a card, with each dinner's image. Today's card stands out by more than its
	// color: a thicker border, its date in a filled circle, a larger image and "Tonight".

	const WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });

	/** "Fri", which a day shows with its date's number, such as 4. */
	function weekdayOf(date: string): string {
		return WEEKDAY.format(new Date(`${date}T00:00:00Z`));
	}

	/**
	 * What leads a dinner, in bold: its Main dishes, or its first dish when it has no Main; else an
	 * Eating out dinner's restaurant; else its type. Cooking at home isn't named, so with no dishes
	 * there's nothing to lead with (null), and it says "No dishes yet".
	 */
	function leadOf(dinner: Dinner): string | null {
		if (dinner.lead.length > 0) return dinner.lead.join(', ');
		if (dinner.restaurantName) return dinner.restaurantName;
		return dinner.type === 'cook' ? null : DINNER_TYPE_LABELS[dinner.type];
	}

	/** Eating out or Bringing a dish, said after what leads the dinner when that isn't its type. */
	function typeAfter(dinner: Dinner): string | null {
		if (dinner.type === 'eat_out' && dinner.restaurantName) return DINNER_TYPE_LABELS.eat_out;
		if (dinner.type === 'going' && dinner.lead.length > 0) return DINNER_TYPE_LABELS.going;
		return null;
	}

	/**
	 * What follows what leads a dinner on a day before today's line: its other dishes, the type
	 * it isn't led by, or what Leftovers are.
	 */
	function afterLead(dinner: Dinner): string {
		const others = [...dinner.sides, ...dinner.desserts, ...dinner.others];
		const type = typeAfter(dinner);
		return [
			others.length > 0 ? `, ${others.join(', ')}` : '',
			type ? ` · ${type}` : '',
			dinner.type === 'leftovers' && dinner.note ? ` · ${dinner.note}` : ''
		].join('');
	}

	// Saving a dinner's servings and note comes here with ?saved=<its id> (design 7, Dinner),
	// and that dinner's line says "Saved" for 3 seconds. The week scrolls to that line, so it's on
	// screen (MEA-192, MEA-243). The address drops it straight away, so a reload, or coming back
	// with Back, doesn't say it again.
	let saved = $state<string | null>(null);
	let savedTimer: ReturnType<typeof setTimeout> | undefined;
	afterNavigate(({ to, shallow }) => {
		// Dropping it from the address is a navigation too.
		if (shallow || !to) return;
		// The message from a failed drag, or from Complete or Remove on a request, is about the week
		// it showed on, so it goes when Previous, Next, This week or a swipe opens a week (MEA-147).
		moveError = '';
		requestsError = '';
		clearTimeout(savedTimer);
		const dinnerId = to.url.searchParams.get('saved');
		saved = dinnerId;
		if (dinnerId === null) return;
		savedTimer = setTimeout(() => (saved = null), 3000);
		const address = new URL(to.url);
		address.searchParams.delete('saved');
		void goto(address, { shallow: true, replace: true });
		void tick().then(() => showSaved(dinnerId));
	});

	/** Scrolls the saved dinner's day onto the screen, clear of the header and tabs. */
	function showSaved(dinnerId: string) {
		const day = data.days.find(({ dinners }) => dinners.some(({ id }) => String(id) === dinnerId));
		// Someone cleared or moved it since, so this week has no line to show.
		if (!day) return;
		const row = document.querySelector(`a.day[data-date="${day.date}"]`);
		// On a card with more than one dinner, each has its own lines, which go to the middle of
		// the screen however tall the card is (MEA-243). A day before today is one line for all.
		if (day.date >= data.today && day.dinners.length > 1) {
			row?.querySelector(`[data-dinner-id="${dinnerId}"]`)?.scrollIntoView({ block: 'center' });
			return;
		}
		// A day's line, or a card that's all one dinner, goes to the middle of the screen
		// (MEA-192). A card taller than the screen, as with a long note, then has its top, with
		// "Saved", above the screen or under the header, so its date comes back down to just
		// under the header.
		row?.scrollIntoView({ block: 'center' });
		row?.querySelector('.date')?.scrollIntoView({ block: 'nearest' });
	}

	// Requests for a dish or a restaurant (6.12). + Request asks which, each time it opens, then
	// shows that one's fields (MEA-302). The fields stop taking characters at their limit, pasted
	// text included, and say so while they're full.

	let requestOpen = $state(false);
	let requestKind = $state<'dish' | 'restaurant' | null>(null);
	let requestName = $state('');
	let requestNote = $state('');
	let requestError = $state('');
	let requestsError = $state('');
	let requestButton = $state<HTMLButtonElement>();
	// Edit on a request opens its sheet, shared with a date's page (6.12).
	let editor = $state<ReturnType<typeof EditRequest>>();

	function openRequest() {
		requestKind = null;
		requestError = '';
		restaurantError = '';
		requestOpen = true;
	}

	/** The request is in: the sheets close, the list shows it, and focus goes back to + Request. */
	async function requested() {
		restoreOpen = false;
		requestOpen = false;
		await tick();
		requestButton?.focus();
	}

	type RequestKind = 'dish' | 'restore' | 'restaurant';
	const pendingRequests = new Set<RequestKind>();
	function submitRequest(kind: RequestKind): SubmitFunction {
		return ({ cancel }) => {
			if (pendingRequests.has(kind)) return cancel();
			pendingRequests.add(kind);
			const sent = { sentName: requestName, sentNote: requestNote };
			const showError = (message: string) => {
				if (kind === 'dish') requestError = message;
				else if (kind === 'restore') restoreError = message;
				else restaurantError = message;
			};
			showError('');
			return async ({ result, update }) => {
				try {
					if (result.type === 'failure') return showError(failureMessage(result.data));
					const offer = kind === 'dish' && result.type === 'success' && archivedIn(result.data);
					if (offer) {
						archived = { ...offer, ...sent };
						restoreError = '';
						restoreOpen = true;
						return;
					}
					await update({ navigate: false, reset: false });
					if (result.type !== 'success') return;
					if (kind === 'restaurant') {
						restaurantName = '';
						restaurantNote = '';
					} else {
						requestName = '';
						requestNote = '';
					}
					await requested();
				} finally {
					pendingRequests.delete(kind);
				}
			};
		};
	}

	// A request for an archived dish's name offers to restore it, since its name stays taken
	// (6.10). The restore sends the name and note again, as the request keeps its name as typed.

	type Archived = { dishId: number; name: string };

	let archived = $state<(Archived & { sentName: string; sentNote: string }) | null>(null);
	let restoreOpen = $state(false);
	let restoreError = $state('');

	function archivedIn(data: unknown): Archived | null {
		return (data as { archived?: Archived | null } | undefined)?.archived ?? null;
	}


	// A restaurant request is only its name and note, linked to nothing.

	let restaurantName = $state('');
	let restaurantNote = $state('');
	let restaurantError = $state('');

	// A request's ⋯ opens a sheet with what it asks for, its whole note and who asked, then Edit,
	// Complete and Remove (MEA-302): the request as the page showed it then, and that ⋯, which
	// gets focus back.
	let acting = $state<{ request: ActiveRequest; from: HTMLElement } | null>(null);
	let actionsOpen = $state(false);

	function openActions(request: ActiveRequest, from: HTMLElement) {
		acting = { request, from };
		actionsOpen = true;
	}

	/**
	 * Edit's sheet in place of the actions, once they've closed and given focus back to ⋯. Edit's
	 * sheet gives it back there too, closed or once the request is saved.
	 */
	async function openEdit(request: ActiveRequest, from: HTMLElement) {
		actionsOpen = false;
		await tick();
		editor?.edit(request, from);
	}

	// Swiping the week's days sideways changes the week, like Previous and Next (design 7, Menu):
	// to the left for the next week, to the right for the previous one, one week per swipe however
	// far it goes. It takes one finger going at least SWIPE_DISTANCE pixels across, and at least
	// twice as far across as up or down, so taps, pinches, scrolling and slanted swipes change
	// nothing. Nothing here stops the browser scrolling, and a swipe moves too far to be a tap, so
	// the browser sends no click and the day it started on doesn't open.
	//
	// The days follow a finger that sets off across rather than up or down, with the weeks before
	// and after beside them, and when it lifts they slide on into the week it opens, or back into
	// place (MEA-249). That week shows once they're in place, with the page scrolled where it was.
	//
	// A swipe made while the days slide, or while the week a swipe opens loads, still moves one
	// week (MEA-149), counting from the week that shows. The days don't follow it, and it waits
	// its turn: once they're in place and that week shows, they slide on from it, one week at a
	// time, since only the weeks beside the one shown have their dinners loaded.

	const SWIPE_DISTANCE = 60;
	// How far a finger goes before it's clear whether it's moving the days or scrolling the page.
	const SWIPE_SLOP = 10;
	const SLIDE_MS = 250;

	// Where the finger started, the element it pressed, and whether the days follow it, once it's
	// gone SWIPE_SLOP pixels.
	let swipe: { x: number; y: number; on: HTMLElement; follow?: boolean } | null = null;
	let track: HTMLElement;
	// How far the finger has moved the days, in pixels; to the left is negative.
	let dragged = $state(0);
	// The days sliding into place once the finger lifts.
	let settling = $state<Promise<void> | null>(null);
	// The week the days slid away from, and which way, until the week they slid to opens.
	let slid = $state<{ from: string; to: 'previous' | 'next' } | null>(null);
	// The swipes waiting their turn, net: one week on for each to the left, one back for each to
	// the right.
	let queued = 0;
	const slidTo = $derived(slid?.from === data.start ? slid.to : null);
	// A week over is the days' width and the 2rem between weeks.
	const shift = $derived(
		slidTo === 'next'
			? 'calc(-100% - 2rem)'
			: slidTo === 'previous'
				? 'calc(100% + 2rem)'
				: `${dragged}px`
	);
	const moving = $derived(dragged !== 0 || settling !== null || slidTo !== null);
	// While a week or page loads, the days dim once they're in place, so a slow connection shows
	// it's on its way (MEA-149). They don't while they slide, so a week that's in by the time they
	// land doesn't flicker.
	const loading = $derived(navigating.to !== null && settling === null);

	// A new week or page shows once the days are in place.
	onNavigate(() => settling ?? undefined);

	/** Whether the days are sliding, or the week a swipe opens is on its way. */
	function sliding(): boolean {
		return settling !== null || slid !== null;
	}

	function startSwipe(event: TouchEvent) {
		// A second finger makes it a pinch.
		if (event.touches.length > 1) return cancelSwipe();
		letGo();
		const touch = event.touches[0];
		if (!touch) return;
		// A finger's touches all go to the element it pressed, even once that leaves the page, as
		// the days a swipe slid away from do when its week opens, so they're followed there rather
		// than on the slider (MEA-149). Following its moves never holds up scrolling.
		const on = event.target as HTMLElement;
		on.addEventListener('touchmove', moveSwipe, { passive: true });
		on.addEventListener('touchend', endSwipe);
		on.addEventListener('touchcancel', cancelSwipe);
		swipe = { x: touch.clientX, y: touch.clientY, on };
		// The days don't follow one that starts while they slide or a week loads.
		if (sliding()) swipe.follow = false;
	}

	/** Stops following the finger, and gives where it started. */
	function letGo() {
		const start = swipe;
		swipe = null;
		start?.on.removeEventListener('touchmove', moveSwipe);
		start?.on.removeEventListener('touchend', endSwipe);
		start?.on.removeEventListener('touchcancel', cancelSwipe);
		return start;
	}

	// A second finger, even off the days, makes it a pinch.
	function moveSwipe(event: TouchEvent) {
		if (event.touches.length > 1) return cancelSwipe();
		const touch = event.touches[0];
		if (!swipe || !touch) return;
		const across = touch.clientX - swipe.x;
		const down = touch.clientY - swipe.y;
		if (swipe.follow === undefined && Math.hypot(across, down) >= SWIPE_SLOP) {
			swipe.follow = Math.abs(across) >= 2 * Math.abs(down);
		}
		if (swipe.follow) dragged = across;
	}

	function endSwipe(event: TouchEvent) {
		const start = letGo();
		const end = event.changedTouches[0];
		if (!start || !end) return;
		const across = end.clientX - start.x;
		const down = end.clientY - start.y;
		if (Math.abs(across) < SWIPE_DISTANCE || Math.abs(across) < 2 * Math.abs(down)) {
			slideBack();
			return;
		}
		queued += across < 0 ? 1 : -1;
		slideOn();
	}

	// An interrupted swipe, or one that becomes a pinch, changes nothing.
	function cancelSwipe() {
		letGo();
		slideBack();
	}

	function slideBack() {
		if (dragged !== 0) settle(() => (dragged = 0));
	}

	/** Takes the next swipe waiting its turn, once the days are in place in the week shown. */
	function slideOn() {
		if (queued === 0 || sliding()) return;
		const to = queued > 0 ? 'next' : 'previous';
		queued -= Math.sign(queued);
		void slideTo(to);
	}

	async function slideTo(to: 'previous' | 'next') {
		const week = to === 'next' ? data.next : data.previous;
		const from = data.start;
		settle(() => {
			slid = { from, to };
			dragged = 0;
		});
		try {
			await goto(`/menu?week=${week}`, { reset: false });
		} finally {
			slid = null;
		}
		// When something else opened instead, as when This week was tapped meanwhile, the swipes
		// waiting their turn are dropped.
		if (data.start !== week) queued = 0;
		slideOn();
	}

	/** Slides the days from where they are to where `move` puts them. */
	function settle(move: () => void) {
		const from = `translateX(${shift})`;
		move();
		const animation = track.animate(
			[{ transform: from }, { transform: `translateX(${shift})` }],
			{ duration: prefersReducedMotion.current ? 0 : SLIDE_MS, easing: 'ease-out' }
		);
		settling = animation.finished.then(() => {
			settling = null;
			// A swipe made while they slid back goes now. One made while they slid on into a week
			// waits for that week to show.
			slideOn();
		});
	}

	// Dragging a day onto another swaps their dinners, like Move to another date (2.2.2, 6.9).
	// Only a mouse drags (trackpads report as one), so on touch screens tapping still opens a day
	// and swiping scrolls or changes the week (above). A drag starts once the pointer moves a few
	// pixels; a click without that still opens the day.
	//
	// From the drop until the move is in, both days are dimmed and no day drags, so a day dragged
	// again on a slow connection isn't refused as if someone else had moved it (design 7, Menu;
	// MEA-148).

	const DRAG_DISTANCE = 5;
	const MOVED_SINCE = "Someone cleared or moved that day's dinners, so nothing moved.";

	let press: { from: string; dinnerId: number; x: number; y: number } | null = null;
	let dragging = $state<{ from: string; dinnerId: number } | null>(null);
	let dropTarget = $state<string | null>(null);
	// The drop's click would open the day under it.
	let swallowClick = false;
	// The move on its way, from the drop until the week shows its answer.
	let move = $state<{ from: string; to: string; dinnerId: number } | null>(null);
	let moveForm = $state<HTMLFormElement>();
	let moveError = $state('');

	function pressDay(event: PointerEvent, from: string, dinnerId: number | undefined) {
		if (event.pointerType !== 'mouse' || event.button !== 0 || dinnerId === undefined) return;
		if (move !== null) return;
		press = { from, dinnerId, x: event.clientX, y: event.clientY };
		// Keeps the drag's events coming when the pointer leaves the window.
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	/** The day under the pointer, if any. */
	function dayAt(event: PointerEvent): string | null {
		const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('a.day');
		return row instanceof HTMLElement ? (row.dataset.date ?? null) : null;
	}

	function movePointer(event: PointerEvent) {
		if (press && !dragging) {
			if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_DISTANCE) return;
			dragging = { from: press.from, dinnerId: press.dinnerId };
			moveError = '';
			window.getSelection()?.removeAllRanges();
		}
		if (dragging) dropTarget = dayAt(event);
	}

	function release(event: PointerEvent) {
		const drag = dragging;
		endDrag();
		if (!drag) return;
		swallowClick = true;
		const to = dayAt(event);
		if (to === null || to === drag.from) return;
		move = { from: drag.from, to, dinnerId: drag.dinnerId };
		void tick().then(() => moveForm?.requestSubmit());
	}

	function endDrag() {
		press = null;
		dragging = null;
		dropTarget = null;
	}

	function clickCapture(event: MouseEvent) {
		if (!swallowClick) return;
		swallowClick = false;
		event.preventDefault();
		event.stopPropagation();
	}

	// Someone may have cleared or moved the dragged day's dinners since the page loaded; the week
	// then shows the menu as it is now (2.2.2).
	const submitMove: SubmitFunction = () => {
		moveError = '';
		return async ({ result, update }) => {
			try {
				if (result.type === 'failure' || (result.type === 'error' && result.status === 404)) {
					moveError = MOVED_SINCE;
					await refreshAll();
					return;
				}
				// Landing on ?/move would drop ?week= and show this week instead.
				await update({ navigate: false });
			} finally {
				move = null;
			}
		};
	};

	// Complete or Remove on a request, from its actions, which close as either is sent (MEA-302).
	// Someone else may have completed or removed it meanwhile, and the page then shows the requests
	// as they are now (6.11).
	let removedMessage = $state('');
	const submitRequestChange: SubmitFunction = ({ action, formData }) => {
		actionsOpen = false;
		const index = data.requests.findIndex((request) => request.id === Number(formData.get('id')));
		const removed = action.search === '?/removeRequest' ? data.requests[index] : null;
		removedMessage = '';
		requestsError = '';
		return async ({ result, update }) => {
			if (result.type === 'error' && result.status === 404) {
				await refreshAll();
			} else if (result.type === 'failure') {
				requestsError = failureMessage(result.data);
			} else {
				// Landing on the action's address would drop ?week= and show this week instead.
				await update({ navigate: false });
			}
			await tick();
			if (removed) {
				if (result.type === 'success') removedMessage = `Removed ${removed.name}.`;
				const next = data.requests[Math.min(index, data.requests.length - 1)];
				document.getElementById(next ? `request-actions-${next.id}` : 'requests-heading')?.focus();
			} else requestButton?.focus();
		};
	};
</script>

{#snippet limitWarning(text: string, max: number)}
	<!-- Always there, so a screen reader announces the warning when it appears. -->
	<p class="limit" role="status">
		{text.length >= max ? `You've reached the ${max}-character limit.` : ''}
	</p>
{/snippet}

<svelte:head>
	<title>Menu · Meals</title>
</svelte:head>

<!-- This week shows only on another week, and the heading is as tall without it, so the week
     doesn't move when it comes or goes (MEA-284). -->
<div class="title">
	<h1>Menu</h1>
	{#if !data.isThisWeek}<a class="button" href="/menu">This week</a>{/if}
</div>

<nav class="weeks" aria-label="Weeks">
	<a class="button arrow" href="/menu?week={data.previous}" aria-label="Previous week">
		<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
	</a>
	<!-- "This week · Nov 29 to Dec 5", or the dates alone for a week further off (MEA-284). -->
	<p class="week-label" aria-live="polite">
		{#if data.relative}
			<strong>{data.relative}</strong>
			<span class="muted">· <span class="dates">{data.label}</span></span>
		{:else}
			<strong>{data.label}</strong>
		{/if}
	</p>
	<a class="button arrow" href="/menu?week={data.next}" aria-label="Next week">
		<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
	</a>
</nav>

<!-- Always there, so a screen reader announces "Saved" when it appears. -->
{#snippet savedStatus(shown: boolean)}
	<span class="saved" role="status">{shown ? 'Saved' : ''}</span>
{/snippet}

<!-- A day's weekday and its date's number, which a screen reader reads as the whole date. -->
{#snippet date(day: Day)}
	<span class="date">
		<span class="visually-hidden">{formatDateLabel(day.date)}</span>
		<span class="weekday" aria-hidden="true">{weekdayOf(day.date)}</span>
		<span class="number" aria-hidden="true">{Number(day.date.slice(8))}</span>
	</span>
{/snippet}

<!-- A dinner on a day before today's line, after a semicolon when it isn't the day's first: what
     leads it in bold, then the rest. -->
{#snippet summary(dinner: Dinner, first: boolean)}
	{@const lead = leadOf(dinner)}
	{#if !first}{'; '}{/if}{#if lead}<b>{lead}</b>{:else}No dishes yet{/if}{afterLead(dinner)}
{/snippet}

<!-- A dinner's image: its dish photo, the recipes' empty square when it has none, or a tile for
     Eating out or Leftovers (MEA-284). It's as large before the photo loads. A request has one
     too (MEA-302). -->
{#snippet image(type: Dinner['type'], photoKey: string | null)}
	{#if type === 'eat_out'}
		<span class="image tile fork-and-knife" aria-hidden="true">
			<svg viewBox="0 0 24 24">
				<path d="M5 3v5a2.5 2.5 0 0 0 5 0V3M7.5 3v18" />
				<path d="M17 21V3c-1.9 1.4-3 4-3 7v3h3" />
			</svg>
		</span>
	{:else if type === 'leftovers'}
		<span class="image tile food-container" aria-hidden="true">
			<svg viewBox="0 0 24 24">
				<path d="M4 7h16a1 1 0 0 1 1 1v2H3V8a1 1 0 0 1 1-1zM10 7V5h4v2" />
				<path d="M4.5 10v8a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-8" />
			</svg>
		</span>
	{:else if photoKey}
		<img
			class="image"
			src="/photos/{photoKey}-thumb.jpg"
			alt=""
			width="56"
			height="56"
			loading="lazy"
		/>
	{:else}
		<span class="image" aria-hidden="true"></span>
	{/if}
{/snippet}

<!-- A dinner on a day's card: its image, then its label on a day with more than one, what leads
     it, its type, its other dishes by role and its whole note, with its line breaks (MEA-59). -->
{#snippet dinnerDetails(dinner: Dinner, tonight: boolean)}
	{@const lead = leadOf(dinner)}
	{@const type = typeAfter(dinner)}
	<!-- Found by its id after a save (MEA-243). -->
	<span class="dinner" data-dinner-id={dinner.id}>
		{@render image(dinner.type, dinner.photoKey)}
		<span class="details">
			{#if tonight}<span class="tonight">Tonight</span>{/if}
			{#if dinner.label}<span class="dinner-label">{dinner.label}</span>{/if}
			<span class="head">
				{#if lead}<span class="lead">{lead}</span>{:else}<span class="muted">No dishes yet</span>{/if}
				{@render savedStatus(saved === String(dinner.id))}
			</span>
			{#if type}<span class="more">{type}</span>{/if}
			{#if dinner.sides.length > 0}<span class="more">with {dinner.sides.join(', ')}</span>{/if}
			{#if dinner.desserts.length > 0}
				<span class="more">Dessert: {dinner.desserts.join(', ')}</span>
			{/if}
			{#if dinner.others.length > 0}<span class="more">Also: {dinner.others.join(', ')}</span>{/if}
			{#if dinner.note}<span class="note">{dinner.note}</span>{/if}
		</span>
	</span>
{/snippet}

<!-- What a day shows: before today, one line with its dinners, cut off with an ellipsis when they
     don't fit, or "Not planned". Today and after, its dinners one under another, or "Not planned"
     and "+ Plan", which is no button of its own, since the whole day opens it (MEA-284). -->
{#snippet dayDetails(day: Day)}
	{@render date(day)}
	{#if day.date < data.today}
		<span class="summary">
			{#each day.dinners as dinner, index (dinner.id)}
				{@render summary(dinner, index === 0)}
			{:else}
				Not planned
			{/each}
		</span>
		{@render savedStatus(day.dinners.some(({ id }) => saved === String(id)))}
	{:else if day.dinners.length > 0}
		<span class="dinners">
			{#each day.dinners as dinner, index (dinner.id)}
				{@render dinnerDetails(dinner, day.date === data.today && index === 0)}
			{/each}
		</span>
	{:else}
		<span class="dinners">
			{#if day.date === data.today}<span class="tonight">Tonight</span>{/if}
			<span class="not-planned">Not planned</span>
		</span>
		<span class="plan"><span aria-hidden="true">+</span> Plan</span>
	{/if}
{/snippet}

<svelte:window
	onpointerdown={() => (swallowClick = false)}
	onpointermove={movePointer}
	onpointerup={release}
	onpointercancel={endDrag}
	onclickcapture={clickCapture}
/>

{#if moveError}<p class="error" role="alert">{moveError}</p>{/if}

<form method="POST" action="?/move" hidden bind:this={moveForm} use:enhance={submitMove}>
	<input type="hidden" name="from" value={move?.from} />
	<input type="hidden" name="to" value={move?.to} />
	<input type="hidden" name="dinnerId" value={move?.dinnerId} />
</form>

<!-- The week before or after, beside the days while a swipe moves them (MEA-249). It only shows
     what that week holds, as the week shows it, so it has no links and screen readers skip it. -->
{#snippet besideWeek(days: typeof data.days | null, side: 'previous' | 'next')}
	<ol
		class="days beside"
		class:previous-week={side === 'previous'}
		class:next-week={side === 'next'}
		aria-hidden="true"
	>
		{#each days ?? [] as day (day.date)}
			{@const past = day.date < data.today}
			<li class:past>
				<div
					class="day"
					class:past
					class:card={!past}
					class:today={day.date === data.today}
					class:unplanned={!past && day.dinners.length === 0}
				>
					{@render dayDetails(day)}
				</div>
			</li>
		{/each}
	</ol>
{/snippet}

<!-- A swipe can start anywhere on it, the week beside the days and the gap between them included,
     as when they slide while a week loads (MEA-149). It stands in for Previous and Next, so it's
     no control of its own. -->
<div class="slider" role="presentation" ontouchstart={startSwipe}>
	<div class="track" class:loading bind:this={track} style:transform="translateX({shift})">
		<ol class="days" class:dragging={dragging !== null} aria-busy={move !== null}>
			{#each data.days as day (day.date)}
				{@const isToday = day.date === data.today}
				<!-- A day before today, in the household's time zone, is a line, and today and the
				     days after are cards (MEA-284); YYYY-MM-DD dates compare as text. -->
				{@const past = day.date < data.today}
				<li class:past>
					<!-- draggable="false" keeps the browser's own link drag out of the way. -->
					<a
						class="day"
						class:past
						class:card={!past}
						class:today={isToday}
						class:unplanned={!past && day.dinners.length === 0}
						class:source={dragging?.from === day.date}
						class:busy={move?.from === day.date || move?.to === day.date}
						class:target={dragging !== null &&
							dropTarget === day.date &&
							dropTarget !== dragging.from}
						href="/menu/{day.date}"
						aria-current={isToday ? 'date' : undefined}
						data-date={day.date}
						draggable="false"
						onpointerdown={(event) => pressDay(event, day.date, day.dinners[0]?.id)}
					>
						{@render dayDetails(day)}
					</a>
				</li>
			{/each}
		</ol>
		{#if moving}
			{@render besideWeek(data.previousDays, 'previous')}
			{@render besideWeek(data.nextDays, 'next')}
		{/if}
	</div>
</div>


<!-- A request's note, if it has one, and who asked, with a middle dot between them (MEA-302). -->
{#snippet asked(request: ActiveRequest)}
	{#if request.note}<span class="request-note">{request.note}</span>{' · '}{/if}<span class="asker">Asked by {request.askedBy}</span>
{/snippet}

<section class="card requests" aria-labelledby="requests-heading">
	<!-- One + Request, beside the heading, for a dish or a restaurant (MEA-302). -->
	<div class="requests-head">
		<h2 id="requests-heading" tabindex="-1">Requests</h2>
		<button type="button" bind:this={requestButton} onclick={openRequest}>
			<span aria-hidden="true">+</span> Request
		</button>
	</div>
	<p class="visually-hidden" aria-live="polite">{removedMessage}</p>
	{#if requestsError}<p class="error" role="alert">{requestsError}</p>{/if}
	{#if data.requests.length > 0}
		<!-- Each request is one compact row: its image, what it asks for, its note and who asked on
		     one line, and ⋯ for its actions (MEA-302). -->
		<ul class="list active-requests">
			{#each data.requests as request (request.id)}
				<li>
					{#if request.kind === 'dish'}
						{@render image('cook', request.photoKey)}<a class="name lead link-tap" href="/recipes/{request.dishId}">{request.name}</a>
					{:else}
						<!-- A restaurant request asks to eat out (6.12), so it has Eating out's tile. -->
						{@render image('eat_out', null)}<span class="name restaurant">
							<span class="kind">{DINNER_TYPE_LABELS.eat_out}</span>
							<span class="lead">{request.name}</span>
						</span>
					{/if}
					<span class="asked">{@render asked(request)}</span>
					<button
						type="button"
						class="quiet more-actions"
						id="request-actions-{request.id}"
						aria-label="Actions for {request.name}, asked by {request.askedBy}"
						onclick={(event) => openActions(request, event.currentTarget)}
					>
						<svg viewBox="0 0 24 24" aria-hidden="true">
							<circle cx="5" cy="12" r="2" />
							<circle cx="12" cy="12" r="2" />
							<circle cx="19" cy="12" r="2" />
						</svg>
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No requests yet.</p>
	{/if}
</section>

<!-- Folded away each time the page opens, until its heading is tapped (6.12). -->
<details class="card completed">
	<summary><h2>Completed requests</h2></summary>
	{#if data.completed.length > 0}
		<ul class="list">
			{#each data.completed as request (request.id)}
				<li class="request">
					<div class="what">
						<RequestDetails {request} />
						<span class="muted">
							Completed {formatDateLabel(request.completedOn, { today: data.today })}
						</span>
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No completed requests yet.</p>
	{/if}
</details>

<!-- + Request asks whether it's a dish or a restaurant, then shows that one's fields under the
     question, each keeping what was typed in it (MEA-302). -->
<Sheet bind:open={requestOpen} title="Request">
	<p id="request-kind">Is it a dish or a restaurant?</p>
	<div class="kinds" role="group" aria-labelledby="request-kind">
		<button
			type="button"
			aria-pressed={requestKind === 'dish'}
			onclick={() => (requestKind = 'dish')}>Dish</button
		>
		<button
			type="button"
			aria-pressed={requestKind === 'restaurant'}
			onclick={() => (requestKind = 'restaurant')}>Restaurant</button
		>
	</div>
	{#if requestKind === 'dish'}
		<form method="POST" action="?/request" use:enhance={submitRequest('dish')}>
			{#if requestError}<p class="error" role="alert">{requestError}</p>{/if}
			<div class="field">
				<label for="request-name">Dish</label>
				<!-- The suggestions show in the sheet under the field and its limit warning, so they
				     never cover Note or Request (MEA-151). -->
				<ItemInput
					id="request-name"
					name="name"
					placeholder="Search or type a new dish"
					items={data.dishes}
					bind:value={requestName}
					noun="dish"
				>
					{@render limitWarning(requestName, REQUEST_NAME_MAX)}
				</ItemInput>
			</div>
			<div class="field">
				<label for="request-note">Note (optional)</label>
				<input
					id="request-note"
					name="note"
					autocomplete="off"
					maxlength={REQUEST_NOTE_MAX}
					bind:value={requestNote}
				/>
				{@render limitWarning(requestNote, REQUEST_NOTE_MAX)}
			</div>
			<button class="primary">Request</button>
		</form>
	{:else if requestKind === 'restaurant'}
		<form method="POST" action="?/requestRestaurant" use:enhance={submitRequest('restaurant')}>
			{#if restaurantError}<p class="error" role="alert">{restaurantError}</p>{/if}
			<div class="field">
				<label for="restaurant-name">Restaurant</label>
				<input
					id="restaurant-name"
					name="name"
					autocomplete="off"
					required
					maxlength={REQUEST_NAME_MAX}
					bind:value={restaurantName}
				/>
				{@render limitWarning(restaurantName, REQUEST_NAME_MAX)}
			</div>
			<div class="field">
				<label for="restaurant-note">Note (optional)</label>
				<input
					id="restaurant-note"
					name="note"
					autocomplete="off"
					maxlength={REQUEST_NOTE_MAX}
					bind:value={restaurantNote}
				/>
				{@render limitWarning(restaurantNote, REQUEST_NOTE_MAX)}
			</div>
			<button class="primary">Request</button>
		</form>
	{/if}
</Sheet>

<!-- A request's actions (MEA-302): its whole note, then Edit, and Complete and Remove, which don't
     ask first. -->
<Sheet bind:open={actionsOpen} title={acting?.request.name ?? ''}>
	{#if acting}
		{@const { request, from } = acting}
		<p class="asked-in-full">{@render asked(request)}</p>
		<div class="actions">
			<button type="button" onclick={() => openEdit(request, from)}>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />
				</svg>
				Edit
			</button>
			<form method="POST" action="?/completeRequest" use:enhance={submitRequestChange}>
				<input type="hidden" name="id" value={request.id} />
				<button>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
					Complete
				</button>
			</form>
			<form method="POST" action="?/removeRequest" use:enhance={submitRequestChange}>
				<input type="hidden" name="id" value={request.id} />
				<button class="danger">
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
					</svg>
					Remove
				</button>
			</form>
		</div>
	{/if}
</Sheet>

<EditRequest dishes={data.dishes} bind:this={editor} />

<Sheet bind:open={restoreOpen} title={archived?.name ?? ''}>
	{#if archived}
		<p>{archived.name} is archived. Restore it and request it?</p>
		<form method="POST" action="?/restoreRequest" use:enhance={submitRequest('restore')}>
			<input type="hidden" name="dishId" value={archived.dishId} />
			<input type="hidden" name="name" value={archived.sentName} />
			<input type="hidden" name="note" value={archived.sentNote} />
			{#if restoreError}<p class="error" role="alert">{restoreError}</p>{/if}
			<div class="row">
				<button class="primary">Restore it and request</button>
				<button type="button" onclick={() => (restoreOpen = false)}>Cancel</button>
			</div>
		</form>
	{/if}
</Sheet>

<style>
	.title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: var(--tap);
		margin-bottom: 0.5rem;
	}

	.title h1 {
		margin: 0;
	}

	/* The arrows either side of the week's name, which wraps between them when it doesn't fit. */
	.weeks {
		display: grid;
		grid-template-columns: var(--tap) 1fr var(--tap);
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}

	.arrow {
		padding: 0;
	}

	.arrow svg {
		width: 1.25rem;
		height: 1.25rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.week-label {
		margin: 0;
		text-align: center;
	}

	/* On a line of their own when they don't fit beside This week, so they don't break up. */
	.dates {
		display: inline-block;
	}

	/* What a swipe moves shows out to the page's edges, past its 1rem padding, with room for a
	   day's outline above and below. Nothing past them shows or scrolls the page sideways. */
	.slider {
		margin: -0.5rem -1rem;
		padding: 0.5rem 1rem;
		overflow: clip;
	}

	.track {
		position: relative;
	}

	/* A week or page on its way (MEA-149). */
	.track.loading {
		opacity: 0.6;
	}

	/* A week over on either side, 2rem away: the page's padding on both sides, as on a page of
	   its own. */
	.beside {
		position: absolute;
		top: 0;
		width: 100%;
	}

	.previous-week {
		right: calc(100% + 2rem);
	}

	.next-week {
		left: calc(100% + 2rem);
	}

	/* As wide as the page, however long a day's line, which its ellipsis shortens. */
	.days {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}

	/* The days before today's lines sit one under another, with a line between them, and each
	   card has room above it. */
	.days > li + li:not(.past) {
		margin-top: 0.5rem;
	}

	.days > li.past + li.past > .day {
		border-top: 1px solid var(--border);
	}

	/* On a wider screen, as a computer's, the cards sit side by side, Sunday to Saturday reading
	   left to right, then down, each as tall as the ones beside it. The days before today's lines
	   still go across the whole week, one under another as on a phone, so they're cut off no
	   sooner (design 7, Menu; MEA-222). */
	@media (min-width: 48rem) {
		.days {
			grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
			gap: 0.5rem 1rem;
		}

		.days > li.past {
			grid-column: 1 / -1;
		}

		/* The gap is the room above each card, so cards side by side line up, and the lines take
		   it back, so they stay together. */
		.days > li + li:not(.past) {
			margin-top: 0;
		}

		.days > li.past + li.past {
			margin-top: -0.5rem;
		}

		/* A card fills its row, so it's as tall as the one beside it. */
		.days > li:not(.past) {
			display: grid;
		}
	}

	.day {
		position: relative;
		display: flex;
		gap: 0.75rem;
		min-height: var(--tap);
		margin: 0;
		color: inherit;
		text-decoration: none;
	}

	/* Screen readers skip the arrow (MEA-177). */
	.day::after {
		content: '›' / '';
		position: absolute;
		right: 0.85rem;
		top: 50%;
		transform: translateY(-50%);
		font-size: 1.4rem;
		color: var(--muted);
	}

	/* A day before today: one dimmed line, with room on the right for the arrow (MEA-284). */
	.day.past {
		align-items: center;
		padding: 0 2rem 0 0;
		color: var(--muted);
		white-space: nowrap;
	}

	.day.past::after {
		right: 0.35rem;
	}

	/* Its weekday and date's number side by side, as wide on every line, so the dinners line up. */
	.past .date {
		flex: none;
		display: flex;
		align-items: baseline;
		gap: 0.35rem;
		width: 3.75rem;
	}

	/* What doesn't fit on the line ends in an ellipsis. */
	.summary {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Today and each day after: its weekday over its date's number, then its dinners, with room
	   on the right for the arrow. */
	.day.card {
		align-items: flex-start;
		margin: 0;
		padding: 0.75rem 2rem 0.75rem 0.75rem;
		overflow-wrap: anywhere;
	}

	.card .date {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		width: 2.5rem;
		/* Scrolled back down after a save, the top of its card shows above it, under the sticky
		   header (MEA-243, MEA-168). */
		scroll-margin-top: 0.75rem;
	}

	.weekday {
		font-size: 0.8rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}

	.number {
		font-family: var(--font-heading);
		font-weight: 600;
	}

	.past .number {
		font-size: 1.05rem;
	}

	.card .number {
		font-size: 1.4rem;
		line-height: 1.3;
	}

	/* Today stands out by more than its color: a thicker border, with the padding inside it 1px
	   less so nothing in it moves, its date's number in a filled circle, a larger image and
	   "Tonight" (MEA-284). */
	.day.today {
		border: 2px solid var(--accent);
		padding: calc(0.75rem - 1px) calc(2rem - 1px) calc(0.75rem - 1px) calc(0.75rem - 1px);
	}

	.today .number {
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		margin-top: 0.15rem;
		border-radius: 50%;
		background: var(--accent);
		color: var(--on-accent);
		font-size: 1.2rem;
	}

	/* A day not planned yet: a dashed outline, and + Plan in place of the arrow. */
	.day.unplanned {
		align-items: center;
		border: 1px dashed var(--field-border);
		padding-right: 0.75rem;
	}

	.day.today.unplanned {
		border: 2px dashed var(--accent);
		padding-right: calc(0.75rem - 1px);
	}

	.day.unplanned::after {
		content: none;
	}

	.not-planned {
		color: var(--muted);
	}

	.plan {
		flex: none;
		padding: 0.25rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		color: var(--accent);
		font-weight: 700;
	}

	.dinners {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.dinner {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
	}

	/* Each of a day's dinners under the one before, with a line between them (6.9). */
	.dinner + .dinner {
		margin-top: 0.6rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--border);
	}

	/* A dish photo, the recipes' empty square, or a tile, the same size before a photo loads. */
	.image {
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: 10px;
		object-fit: cover;
		background: var(--surface-sunk);
	}

	.today .image {
		width: 72px;
		height: 72px;
	}

	.tile {
		display: grid;
		place-items: center;
		color: var(--muted);
	}

	.tile svg {
		width: 50%;
		height: 50%;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.75;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.details {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.tonight,
	.dinner-label,
	.kind {
		font-size: 0.8rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}

	.tonight {
		color: var(--accent);
	}

	.dinner-label,
	.kind {
		color: var(--muted);
	}

	.head {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
	}

	.lead {
		min-width: 0;
		font-weight: 700;
	}

	.today .lead {
		font-family: var(--font-heading);
		font-size: 1.3rem;
		font-weight: 600;
		line-height: 1.3;
	}

	.more {
		color: var(--muted);
		font-size: 0.95rem;
	}

	/* While dragging, text doesn't get selected and the day under the pointer is outlined. */
	.dragging {
		user-select: none;
		cursor: grabbing;
	}

	.dragging .day {
		cursor: grabbing;
	}

	/* The dragged day, and once it's dropped, both days until the move is in (MEA-148). */
	.day.source,
	.day.busy {
		opacity: 0.6;
	}

	.day.target {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}

	.saved {
		flex: none;
		font-weight: 700;
		color: var(--received);
	}

	/* The whole note, with its line breaks (design 7, Menu). */
	.note {
		align-self: flex-start;
		max-width: 100%;
		margin-top: 0.25rem;
		padding: 0 0.4rem;
		border-radius: 6px;
		background: var(--surface-sunk);
		font-size: 0.95rem;
		white-space: pre-line;
	}

	.requests {
		margin-top: 1rem;
		overflow-wrap: anywhere;
	}

	.requests-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.25rem;
	}

	.requests-head h2 {
		margin: 0;
	}

	/* A request's row (MEA-302): its image, smaller than a dinner's, beside what it asks for with ⋯,
	   and under them its note and who asked, which take the row's whole width, ⋯'s included. */
	.active-requests > li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'image name actions'
			'image asked asked';
		align-items: center;
		column-gap: 0.75rem;
	}

	.active-requests .image {
		grid-area: image;
		width: 44px;
		height: 44px;
	}

	.name {
		grid-area: name;
	}

	.restaurant {
		display: flex;
		flex-direction: column;
	}

	/* Its note, in the text's color, and who asked, muted. */
	.asked,
	.asked-in-full {
		color: var(--muted);
	}

	.request-note {
		color: var(--text);
	}

	/* On one line in the row: a long note ends in an ellipsis, so who asked still shows. Its actions
	   show the whole note. */
	.asked {
		grid-area: asked;
		display: flex;
		gap: 0.3em;
		overflow: hidden;
		white-space: nowrap;
		font-size: 0.95rem;
	}

	.asked .request-note {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.asker {
		flex: none;
	}

	/* ⋯, a full-size tap target. */
	.more-actions {
		grid-area: actions;
		min-width: var(--tap);
		padding: 0;
	}

	.more-actions svg {
		width: 1.25rem;
		height: 1.25rem;
		fill: currentColor;
	}

	/* Dish and Restaurant side by side, the one picked filled in, so it doesn't rely on color
	   alone, as a dinner's type (6.9). */
	.kinds {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		margin-bottom: 1rem;
	}

	.kinds button[aria-pressed='true'] {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--on-accent);
	}

	/* A Windows contrast theme puts its own colors in place of the page's and its background behind
	   text, which would leave Dish and Restaurant looking the same. So the one picked keeps these,
	   the theme's own colors for something selected and for a focus ring, as a dinner's type does
	   (design 8; MEA-229). */
	@media (forced-colors: active) {
		.kinds button[aria-pressed='true'] {
			forced-color-adjust: none;
			background: SelectedItem;
			border-color: SelectedItem;
			color: SelectedItemText;
			outline-color: Highlight;
		}
	}

	/* Edit, Complete and Remove, one under another, each the sheet's width. */
	.actions {
		display: grid;
		gap: 0.5rem;
	}

	.actions button {
		width: 100%;
		justify-content: flex-start;
	}

	.actions svg {
		width: 1.25rem;
		height: 1.25rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* Edit, Complete and Remove beside the request, or under it, on the right, when they don't
	   fit. */
	.request {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 0.5rem;
	}

	.what {
		flex: 1 1 10rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}


	/* Like a store's group on the grocery list, with the arrow turning as it opens. */
	.completed {
		padding-block: 0.25rem;
		overflow-wrap: anywhere;
	}

	.completed summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		cursor: pointer;
		list-style: none;
	}

	.completed summary::-webkit-details-marker {
		display: none;
	}

	.completed summary::before {
		content: '▸';
		color: var(--muted);
		transition: transform 0.15s;
	}

	.completed[open] > summary::before {
		transform: rotate(90deg);
	}

	.completed h2 {
		margin: 0;
	}



	/* Takes no room while empty. */
	.limit {
		margin: 0;
		color: var(--muted);
	}
</style>
