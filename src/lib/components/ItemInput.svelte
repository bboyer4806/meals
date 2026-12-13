<script
	lang="ts"
	generics="T extends { id: number; name: string; timesAdded: number; photoKey?: string | null }"
>
	import { onMount, tick, type Snippet } from 'svelte';
	import { foldCase, normalizeName, searchKey } from '../text.ts';
	import ItemThumb from './ItemThumb.svelte';

	// A text field that suggests existing items as you type: names that start with the text
	// first, then names that contain it, most often added first within each. A name that
	// matches no item offers "Add as a new item" (design 6.4). The recipe editor turns off
	// `required`, since a blank ingredient row is left out rather than refused. The dinner
	// editor suggests dishes, so its new option says "new dish", and it adds a dish picked from
	// them right away, with its role and Add under the field (MEA-56). Its suggestions are kept
	// above the tab bar (MEA-238) and a phone's keyboard (MEA-265). The dish request sheet
	// offers a new dish, which requesting adds to Recipes, with the name's limit warning under the field, so they show in the
	// sheet rather than over its Note and Request (6.12, MEA-151). Items given with their
	// `photoKey`, as the grocery list's and a party list's are, show each one's image, or the empty
	// square for one without (design 7, Item images; MEA-294). Dishes, and the recipe editor's
	// items, come without it and show neither.
	let {
		items,
		exclude = [],
		value = $bindable(''),
		id,
		name,
		placeholder,
		required = true,
		noun = 'item',
		problemId,
		onchoose,
		aboveTabs = false,
		children
	}: {
		items: T[];
		exclude?: number[];
		value?: string;
		id: string;
		name: string;
		placeholder?: string;
		required?: boolean;
		/** What a name that matches nothing would be added as; null offers nothing for it. */
		noun?: string | null;
		/**
		 * The id of a problem shown with the field, such as the recipe editor's from a failed save.
		 * The field is then marked invalid and described by it.
		 */
		problemId?: string;
		/** Called once the field shows the name chosen from the suggestions. */
		onchoose?: () => void;
		/**
		 * With `children`, whether the page scrolls as the suggestions open, just enough to show
		 * them above the tab bar and a phone's keyboard, which also limits how tall they are.
		 * Scrolling the page afterwards can still take them under either (MEA-238, MEA-265).
		 */
		aboveTabs?: boolean;
		/**
		 * Shown under the field, such as the button that adds what's typed. The suggestions then
		 * show in the page under it, about four at a time, so they never cover or move it.
		 * Without it, they show over the page, under the field.
		 */
		children?: Snippet;
	} = $props();

	type Option = { kind: 'item'; item: T } | { kind: 'new' };

	const listId = $props.id();
	let open = $state(false);
	let active = $state(-1);

	const typed = $derived(normalizeName(value));
	const inline = $derived(children !== undefined);

	const options = $derived.by((): Option[] => {
		if (typed === '') return [];
		const query = searchKey(typed);
		const matches = items
			.filter((item) => !exclude.includes(item.id))
			.map((item) => ({ item, position: searchKey(item.name).indexOf(query) }))
			.filter((match) => match.position >= 0)
			.sort(
				(a, b) =>
					Number(b.position === 0) - Number(a.position === 0) ||
					b.item.timesAdded - a.item.timesAdded ||
					a.item.name.localeCompare(b.item.name)
			)
			.slice(0, 8)
			.map((match): Option => ({ kind: 'item', item: match.item }));
		const exact = foldCase(typed);
		const exists = items.some((item) => foldCase(item.name) === exact);
		return exists || noun === null ? matches : [...matches, { kind: 'new' }];
	});

	const showList = $derived(open && options.length > 0);

	// Someone can tap the field and type before the page's script starts, which keeps what they
	// typed but misses its focus and input, so show the suggestions for it once the script runs.
	let input: HTMLInputElement;
	onMount(() => {
		if (document.activeElement === input) open = true;
	});

	// A press outside the field, what's under it and its suggestions takes focus from the field as
	// it starts, but suggestions in the page close only once it's let go. Closing them moves
	// what's after them, and everything in a sheet centered on a computer, so the press would
	// land on whatever moved under it rather than what it was aimed at, such as the dish request
	// sheet's Note or Request (MEA-151).
	let combo: HTMLDivElement;
	let closeOnRelease = false;

	function press(event: MouseEvent) {
		if (inline && showList && !combo.contains(event.target as Node)) closeOnRelease = true;
	}

	function release() {
		if (!closeOnRelease) return;
		closeOnRelease = false;
		if (document.activeElement !== input) open = false;
	}

	// The pixels left between the suggestions and a phone's keyboard, as .above-tabs leaves above
	// the tab bar.
	const KEYBOARD_GAP = 8;

	// Suggestions in the page are kept where nothing covers them: under the header and above the
	// tab bar, by the margins in .above-tabs, and above a phone's keyboard. The keyboard covers the
	// bottom of the screen, shortening the visual viewport, the part of the page on screen, and
	// leaves the tab bar under it. The visual viewport's place and the field's are both measured
	// from the top of the window. The suggestions get the room left there under the field, the
	// role and Add, down to one suggestion, and the page scrolls just far enough to show all of
	// them, or the field first when they don't fit; when they fit, it stays put (MEA-238, MEA-265).
	function keepInView() {
		const viewport = window.visualViewport!;
		const margins = getComputedStyle(combo);
		const top = Math.max(viewport.offsetTop, parseFloat(margins.scrollMarginTop));
		const bottom = Math.min(
			viewport.offsetTop + viewport.height - KEYBOARD_GAP,
			document.documentElement.clientHeight - parseFloat(margins.scrollMarginBottom)
		);
		const list = document.getElementById(listId)!;
		const above = list.getBoundingClientRect().top - combo.getBoundingClientRect().top;
		combo.style.setProperty('--room', `${bottom - top - above}px`);
		const shown = combo.getBoundingClientRect();
		const scroll = Math.min(Math.max(0, shown.bottom - bottom), shown.top - top);
		if (scroll !== 0) window.scrollBy(0, scroll);
	}

	// As the suggestions open, each time they change while they show, since what's typed changes
	// how many show and how tall they are, and as the keyboard opens, closes or changes size. Not
	// as the page scrolls, so scrolling it by hand is left alone (MEA-238, MEA-265).
	$effect(() => {
		if (!aboveTabs || !open || options.length === 0) return;
		keepInView();
		const viewport = window.visualViewport!;
		viewport.addEventListener('resize', keepInView);
		return () => viewport.removeEventListener('resize', keepInView);
	});

	async function choose(option: Option) {
		open = false;
		active = -1;
		if (option.kind === 'item') value = option.item.name;
		if (!onchoose) return;
		// Once the field shows the name, so a form sent from here sends it.
		await tick();
		onchoose();
	}

	function moveTo(index: number) {
		active = index;
		// The suggestions in the page scroll, so the one the arrow keys reach is scrolled to.
		if (!inline) return;
		document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
	}

	function onkeydown(event: KeyboardEvent) {
		if (!showList && event.key === 'ArrowDown' && options.length) {
			open = true;
			active = -1;
		}
		if (!showList) return;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			moveTo((active + 1) % options.length);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			moveTo(active <= 0 ? options.length - 1 : active - 1);
		} else if (event.key === 'Enter' && active >= 0) {
			event.preventDefault();
			const option = options[active];
			if (option) choose(option);
		} else if (event.key === 'Escape') {
			// Only the suggestions close, not a sheet they're in or the More menu, which close with
			// the next Escape (MEA-141).
			event.preventDefault();
			event.stopPropagation();
			open = false;
		}
	}
</script>

<svelte:window onmousedowncapture={press} onmouseupcapture={release} />

<div class="combo" class:inline class:above-tabs={aboveTabs} bind:this={combo}>
	<input
		bind:this={input}
		{id}
		{name}
		{placeholder}
		bind:value
		type="text"
		autocomplete="off"
		autocapitalize="sentences"
		maxlength="80"
		{required}
		role="combobox"
		aria-autocomplete="list"
		aria-expanded={showList}
		aria-controls={listId}
		aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
		aria-invalid={problemId === undefined ? undefined : true}
		aria-describedby={problemId}
		oninput={() => {
			open = true;
			active = -1;
		}}
		onfocus={() => {
			closeOnRelease = false;
			open = true;
		}}
		onblur={() => {
			if (!closeOnRelease) open = false;
		}}
		{onkeydown}
	/>
	{@render children?.()}
	{#if showList}
		<!-- Out of the Tab order, so Tab from the field goes past the suggestions. In the page they
		     scroll, and the browser would otherwise stop on them just as they close, leaving focus
		     nowhere (MEA-151). -->
		<ul id={listId} role="listbox" aria-label={noun ? `${noun.charAt(0).toUpperCase()}${noun.slice(1)} suggestions` : 'Suggestions'} tabindex="-1">
			{#each options as option, i (option.kind === 'item' ? option.item.id : 'new')}
				<li
					id="{listId}-{i}"
					role="option"
					tabindex="-1"
					class:new={option.kind === 'new'}
					aria-selected={i === active}
					onmousedown={(event) => {
						// Keep focus in the field, and choose before the field's blur closes the list.
						event.preventDefault();
						choose(option);
					}}
				>
					{#if option.kind === 'item'}
						{#if option.item.photoKey !== undefined}
							<ItemThumb photoKey={option.item.photoKey} size={32} />
						{/if}
						{option.item.name}
					{:else}
						Add “{typed}” as a new {noun}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.combo {
		position: relative;
	}

	ul {
		position: absolute;
		/* Above the sticky header and the tab bar. */
		z-index: 30;
		left: 0;
		right: 0;
		top: calc(100% + 4px);
		margin: 0;
		padding: 0.25rem;
		list-style: none;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	/* Under what's shown below the field, in the page. About four and a half suggestions show,
	   so it's clear the rest scroll. */
	.inline {
		display: grid;
		gap: 0.5rem;
	}

	.inline ul {
		position: static;
		/* In the page, so under the sticky header, the tab bar and the feedback button like the
		   rest of it. A grid item's z-index applies even though it's static (MEA-143). */
		z-index: auto;
		max-height: 13rem;
		overflow-y: auto;
	}

	/* Scrolled to as the suggestions open, the field stays clear of the sticky header, by the room
	   html keeps for it, and the suggestions end just above the tab bar (MEA-238). On a short
	   screen, where the header scrolls away, the field can go up into the header's room
	   (MEA-220). */
	.above-tabs {
		scroll-margin: var(--below-header) 0
			calc(var(--tabs-height) + env(safe-area-inset-bottom) + 0.5rem);
	}

	/* No taller than the room keepInView finds above the tab bar or a phone's keyboard, but
	   always tall enough for one suggestion (MEA-265). */
	.above-tabs ul {
		max-height: clamp(3.5rem, var(--room, 13rem), 13rem);
	}

	/* Room around each suggestion and a line between them, so it's clear where a long name that
	   wraps ends. Square, since a rounded corner bends the line's ends (design 6.4; MEA-139). */
	li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		padding: 0.5rem 0.75rem;
		cursor: pointer;
	}

	li + li {
		border-top: 1px solid var(--border);
	}

	li.new {
		color: var(--accent);
		font-weight: 600;
	}

	li[aria-selected='true'],
	li:hover {
		background: var(--surface-sunk);
	}

	/* A Windows contrast theme puts its own colors in place of the page's and its background behind
	   text, which would leave every suggestion looking the same. So the highlighted one keeps
	   these, the theme's own colors for something selected and for the line above it (design 8;
	   MEA-229). */
	@media (forced-colors: active) {
		li[aria-selected='true'] {
			forced-color-adjust: none;
			background: SelectedItem;
			border-color: CanvasText;
			color: SelectedItemText;
		}
	}
</style>
