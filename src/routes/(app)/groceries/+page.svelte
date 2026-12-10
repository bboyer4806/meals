<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { on } from 'svelte/events';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance, type ActionResult, type SubmitFunction } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import ConfirmButton from '#lib/components/ConfirmButton.svelte';
	import ItemInput from '#lib/components/ItemInput.svelte';
	import ItemThumb from '#lib/components/ItemThumb.svelte';
	import Sheet from '#lib/components/Sheet.svelte';
	import Tour from '#lib/components/Tour.svelte';
	import { ALREADY_RECEIVED, COLLAPSED_COOKIE } from '#lib/groceries.ts';
	import { keepFocus, keepPage, problemIn } from '#lib/submit.ts';
	import { foldCase, formatQuantity, joinAnd, normalizeName } from '#lib/text.ts';

	let { data, form } = $props();

	type Group = (typeof data.groups)[number];
	type Line = Group['toOrder'][number];

	const activeStores = $derived(data.stores.filter((store) => store.archivedAt === null));

	function amount(line: { quantity: number; unit: string | null }) {
		return line.unit ? `${formatQuantity(line.quantity)} ${line.unit}` : formatQuantity(line.quantity);
	}

	/** What an item's lines come to, one amount for each unit: "3 cups and 1 jar" (design 6.4). */
	function amounts(list: { quantity: number; unit: string | null }[]) {
		return joinAnd(list.map(amount));
	}

	// Changes on their way, by what sent them: 'add' for the add bar and its question, a store
	// group's key for its Mark all, 'sheet' for a line's sheet, a line's id for checking it off,
	// from its circle or "Where did you get it?", and `undo-<id>` for undoing that. Sending one
	// again while it's on its way, as with a second tap on a slow connection, does nothing
	// (design 7, Grocery list; MEA-133).
	const sending = new SvelteSet<string | number>();

	/** Sends a form as `submit` does, unless `key` already has a change on its way. */
	function oneAtATime(key: string | number, submit: SubmitFunction): SubmitFunction {
		return async (input) => {
			if (sending.has(key)) return input.cancel();
			sending.add(key);
			const callback = await submit(input);
			return async (options) => {
				try {
					await (callback ? callback(options) : options.update());
				} finally {
					sending.delete(key);
				}
			};
		};
	}

	/**
	 * Sends a form whose messages show as `action`'s: the add bar's, or a store's Mark all in its
	 * group, named by the group's key. When it can't be done, its message shows there as the
	 * server's would, and the page and what was typed stay (MEA-111).
	 */
	function send(action: string, submit?: SubmitFunction): SubmitFunction {
		return oneAtATime(action, keepPage((error) => (form = { action, error }), submit));
	}

	// Add bar

	type AddFields = { itemName: string; quantity: number | null; unit: string; store: string };

	let itemName = $state('');
	// A number input bound with bind:value holds a number, or null while it's empty.
	let quantity = $state<number | null>(1);
	let unit = $state('');
	let store = $state('usual');
	let addForm: HTMLFormElement;
	let itemInput: HTMLElement;

	// When the name matches an item, fill in the unit used last time and its store (design 6.4,
	// Q18), but never over something the person changed since the last automatic fill.
	const matched = $derived.by(() => {
		const key = foldCase(normalizeName(itemName));
		return data.items.find((item) => foldCase(item.name) === key);
	});
	let filledUnit = '';
	let filledStore = 'usual';
	$effect(() => {
		const item = matched;
		untrack(() => {
			const nextUnit = item?.lastUnit ?? '';
			const nextStore = item?.defaultStoreId == null ? 'usual' : String(item.defaultStoreId);
			if (unit === filledUnit) unit = nextUnit;
			if (store === filledStore) store = nextStore;
			filledUnit = nextUnit;
			filledStore = nextStore;
		});
	});

	/**
	 * Clears the fields that still hold what was sent; someone may have started the next item.
	 * A unit or store filled in for that next item is left to the effect above.
	 */
	function clearIfUnchanged(sent: AddFields) {
		if (itemName === sent.itemName) itemName = '';
		if (quantity === sent.quantity) quantity = 1;
		if (unit === sent.unit && unit !== filledUnit) unit = '';
		if (store === sent.store && store !== filledStore) store = 'usual';
	}

	/**
	 * After an add, SvelteKit moves focus to the top of the page, as after any form that succeeds.
	 * This puts it back by where it was as the answer came, without scrolling the page. Focus in
	 * the add bar goes to the item field for the next item, but only while the field shows on
	 * screen: focusing it opens a phone's keyboard, which would cover the list someone scrolled
	 * down to. Focus anywhere else goes back where it was. On a slow connection, someone may have
	 * scrolled down to tap a line meanwhile (design 7, Grocery list; MEA-135).
	 */
	function putFocusBack(focused: Element | null) {
		if (!addForm.contains(focused)) {
			if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
			return;
		}
		const field = itemInput.querySelector('input')!;
		if (onScreen(field)) field.focus({ preventScroll: true });
	}

	/** Whether all of `element` shows: in the window, and not under the header or the tab bar. */
	function onScreen(element: Element) {
		const box = element.getBoundingClientRect();
		const x = (box.left + box.right) / 2;
		// What's on top at the middle of its top and bottom edges, or nothing outside the window.
		return [box.top + 1, box.bottom - 1].every((y) => document.elementFromPoint(x, y) === element);
	}

	type Prompt = Extract<NonNullable<typeof form>, { prompt: unknown }>['prompt'];

	function promptIn(data: unknown): Prompt | undefined {
		return (data as { prompt?: Prompt } | undefined)?.prompt;
	}

	let prompt = $state<Prompt | null>(null);
	let promptOpen = $state(false);
	// Rebuilt for every question, so an answer abandoned last time doesn't come back.
	let promptKey = $state(0);
	let promptError = $state('');
	// What the add bar held when the prompt's question was first asked.
	let promptSent: AddFields | null = null;

	function ask(question: Prompt) {
		prompt = question;
		promptKey += 1;
		promptError = '';
		promptOpen = true;
	}

	const submitAdd = send('add', () => {
		const sent = { itemName, quantity, unit, store };
		return async ({ result, update }) => {
			// Where focus is as the answer comes, before update() moves it.
			const focused = document.activeElement;
			await update({ reset: false });
			const asked = result.type === 'success' ? promptIn(result.data) : undefined;
			if (asked) {
				promptSent = sent;
				ask(asked);
			} else if (result.type === 'success') {
				clearIfUnchanged(sent);
				putFocusBack(focused);
			}
		};
	});

	// The prompt's own forms: errors show in the prompt, and success clears the add bar only
	// where it still holds the item the prompt was about. Each is an add, so it waits for the
	// add bar's, and the add bar for it.
	const submitPrompt = oneAtATime('add', () => {
		return async ({ result, update }) => {
			const problem = problemIn(result);
			if (problem !== null) {
				promptError = problem;
				return;
			}
			await update({ reset: false });
			const next = result.type === 'success' ? promptIn(result.data) : undefined;
			if (next) {
				// Restoring an archived item can lead straight to the duplicate question.
				ask(next);
			} else if (result.type === 'success') {
				promptOpen = false;
				if (promptSent) clearIfUnchanged(promptSent);
			}
		};
	});

	// One line's actions. Their errors show next to the line or in its sheet, not elsewhere.

	type Where = number | 'sheet' | 'fewer' | 'picker';
	let lineError = $state<{ where: Where; message: string } | null>(null);

	// What a line someone else deleted says.
	const DELETED = 'This line is no longer on the list.';

	// Lines whose circle found that someone else deleted them. The list doesn't reload then, so
	// each keeps its row, dimmed and saying so where the shopper tapped, until the list next does
	// (design 7, Grocery list; MEA-136).
	const gone = new SvelteSet<number>();

	function lineFailure(result: ActionResult): string | null {
		// Someone else deleted the line.
		if (result.type === 'error' && result.status === 404) return DELETED;
		return problemIn(result);
	}

	/**
	 * Sends a change to a line as `key` in `sending`, with its errors at `where`. `repeat` is for
	 * checking off a line this page has checked off before.
	 */
	function lineSubmit(where: Where, key: string | number, repeat = false): SubmitFunction {
		return oneAtATime(key, () => {
			return async ({ result, update }) => {
				const message = lineFailure(result);
				if (repeat && message === ALREADY_RECEIVED) {
					// The check-off before went through, though its answer never came, as when the
					// connection dropped on the way back (6.11). So this one is done too (MEA-133).
					lineError = null;
					await refreshAll();
					pickOpen = false;
					return;
				}
				if (message === DELETED && typeof where === 'number') {
					// Not reloading the list, which would take the row away and the message with it.
					lineError = null;
					gone.add(where);
					return;
				}
				if (message !== null) {
					lineError = { where, message };
					// Someone else may have changed the line; show the list as it is now. Not when
					// Meals couldn't be reached or broke: the reload needs it too, and would put an
					// error page in place of the list and what was typed (MEA-111).
					if (result.type === 'failure' || result.status === 404) await refreshAll();
					return;
				}
				lineError = null;
				await update({ reset: false });
				if (result.type === 'success') {
					editOpen = false;
					pickOpen = false;
				}
			};
		});
	}

	// A line's circle and its button keep their ids wherever the line moves on the list, so focus
	// can find them again after a change (MEA-167).

	function circleId(lineId: number) {
		return `check-${lineId}`;
	}

	function lineButtonId(lineId: number) {
		return `line-${lineId}`;
	}

	/**
	 * The line after line `id` among those showing: in an open group, and not one someone else
	 * deleted. Undefined for the last.
	 */
	function lineAfter(id: number): number | undefined {
		const lines = data.groups
			.filter((group) => !collapsed.has(group.key))
			.flatMap((group) => [...group.toOrder, ...group.ordered, ...group.received])
			.filter((line) => !gone.has(line.id));
		const index = lines.findIndex((line) => line.id === id);
		return index === -1 ? undefined : lines[index + 1]?.id;
	}

	/** Whether line `id` is on the list still to be checked off. */
	function stillToCheck(id: number): boolean {
		return (
			!gone.has(id) &&
			data.groups.some((group) =>
				[...group.toOrder, ...group.ordered].some((line) => line.id === id)
			)
		);
	}

	// Lines this page has sent a check-off for.
	const checkedOff = new Set<number>();

	/**
	 * Checks a line off, from its circle or, for a line without a store, "Where did you get it?".
	 * A run of check-offs goes down the list (MEA-167): once the line is checked off, focus goes on
	 * to the circle of the line after it, as the list was when this one was sent, or to the line's
	 * own when it was the last. When it isn't, as when Meals can't be reached, focus goes back to
	 * the line's circle. From the circle, that's only when the circle had focus; the sheet always
	 * has it.
	 */
	function checkOff(id: number, where: Where = id): SubmitFunction {
		return (input) => {
			const repeat = checkedOff.has(id);
			checkedOff.add(id);
			const submit = lineSubmit(where, id, repeat);
			if (where !== 'picker' && document.activeElement?.id !== circleId(id)) return submit(input);
			const next = lineAfter(id) ?? id;
			return keepFocus(submit, () => circleId(stillToCheck(id) ? id : next))(input);
		};
	}

	/**
	 * Undoes a check-off (addition 2.2.3). Focus goes back where it was, as after any change to a
	 * line (MEA-167). On the line's circle, it goes to the circle of the line it's part of now,
	 * which is another line when it went back into the line it was split from (6.2, MEA-225).
	 */
	function undoCheckOff(id: number): SubmitFunction {
		return (input) => {
			const focused = document.activeElement?.id ?? '';
			let lineId = id;
			const submit = lineSubmit(id, `undo-${id}`);
			const watched: SubmitFunction = async (sent) => {
				const callback = await submit(sent);
				return async (options) => {
					const { result } = options;
					if (result.type === 'success') lineId = (result.data as { lineId: number }).lineId;
					await (callback ? callback(options) : options.update());
				};
			};
			return keepFocus(watched, () => (focused === circleId(id) ? circleId(lineId) : focused))(input);
		};
	}

	let editing = $state<Line | null>(null);
	let editOpen = $state(false);
	// Rebuilt every time the sheet opens, so edits abandoned last time don't come back.
	let editKey = $state(0);
	let showFewer = $state(false);
	let fewerSave = $state<HTMLButtonElement>();
	let picking = $state<Line | null>(null);
	let pickOpen = $state(false);

	// An error from Got fewer shows beside its amount, and any other at the top of the sheet. Once
	// a change closes the sheet, focus goes back to the line's button that opened it, wherever the
	// change put the line, as Mark ordered moves it (MEA-167).
	const submitSheet: SubmitFunction = (input) => {
		const id = editing!.id;
		const submit = lineSubmit(input.submitter === fewerSave ? 'fewer' : 'sheet', 'sheet');
		return keepFocus(submit, () => lineButtonId(id))(input);
	};

	// "Where did you get it?" checks off the line it was opened for, read as the form is sent,
	// since the same form stays on the page from one line to the next.
	const submitPicker: SubmitFunction = (input) => checkOff(picking!.id, 'picker')(input);

	let addingStore = $state(false);

	function edit(line: Line) {
		addingStore = false;
		editing = line;
		editKey += 1;
		showFewer = false;
		lineError = null;
		editOpen = true;
	}

	function pickStore(line: Line) {
		picking = line;
		lineError = null;
		pickOpen = true;
	}

	// A store's Mark all sends the ids of the lines its confirmation counts, since the list may
	// be out of date (Q11), and then says how many lines it changed (6.2).

	function lineIds(lines: Line[]) {
		return lines.map((line) => line.id).join(',');
	}

	/** "Marked 7 Walmart items as ordered." */
	function markedMessage(count: number, storeName: string, marked: 'ordered' | 'received') {
		return `Marked ${count} ${storeName} ${count === 1 ? 'item' : 'items'} as ${marked}.`;
	}

	// Collapsed groups are remembered on this device only, in a cookie, so the server renders them
	// closed and the list doesn't move when the page's script starts (design 7, Grocery list;
	// MEA-134).

	const collapsed = new SvelteSet(untrack(() => data.collapsed));

	/** Keeps the collapsed groups in their cookie for a year, or deletes it when no group is. */
	function remember() {
		const keys = [...collapsed].join('.');
		const maxAge = keys === '' ? 0 : 365 * 24 * 60 * 60;
		document.cookie = `${COLLAPSED_COOKIE}=${keys}; path=/groceries; max-age=${maxAge}; samesite=lax`;
	}

	// Safari keeps a cookie the page sets for at most 7 days, so opening the list sets it again.
	onMount(remember);

	function toggle(key: string, open: boolean) {
		if (open) collapsed.delete(key);
		else collapsed.add(key);
		remember();
	}

	// Dragging a line onto another store's group moves it there (design 7, Grocery list; MEA-281).
	// A mouse drags once it moves a few pixels, as a day does on the Menu, so a click without that
	// still opens the line's sheet. A finger holds the line still for a moment first, so a tap still
	// opens the sheet and a swipe still scrolls. The line moves once Meals saves its new store, which
	// is all that changes: the item's usual store stays as it was (MEA-282).

	const DRAG_DISTANCE = 5;
	const HOLD_MS = 500;
	// How far a finger may drift while it holds a line; any further, it's scrolling the page.
	const HOLD_SLOP = 10;
	// How near the header or the tab bar a drag scrolls the page, and how fast at most, in pixels a
	// frame, since a finger dragging a line can't scroll it.
	const EDGE = 48;
	const SCROLL_SPEED = 12;

	let press: {
		line: Line;
		pointerId: number;
		mouse: boolean;
		x: number;
		y: number;
		hold?: ReturnType<typeof setTimeout>;
	} | null = null;
	let dragged = $state<Line | null>(null);
	// The key of the group under the pointer, when the dragged line can go there.
	let dropTarget = $state<string | null>(null);
	let pointer = { x: 0, y: 0 };
	let scrolling = 0;
	// The drop's click would open the line's sheet.
	let swallowClick = false;
	let move = $state({ id: 0, store: '' });
	let moveForm = $state<HTMLFormElement>();

	/**
	 * Whether `line` can go to `group`: another store's, as long as it isn't archived, or No store
	 * for a line To Order, since an ordered line needs a store (6.2).
	 */
	function takes(group: Group, line: Line): boolean {
		if (group.storeId === line.storeId) return false;
		if (group.storeId === null) return line.status === 'to_order';
		return activeStores.some((store) => store.id === group.storeId);
	}

	/** The group at a point on the screen, if any. */
	function groupAt(x: number, y: number): Group | undefined {
		const element = document.elementFromPoint(x, y)?.closest('details.group');
		if (!(element instanceof HTMLElement)) return undefined;
		return data.groups.find((group) => group.key === element.dataset.key);
	}

	function pressLine(event: PointerEvent, line: Line) {
		const mouse = event.pointerType === 'mouse';
		if (press || (mouse && event.button !== 0)) return;
		press = { line, pointerId: event.pointerId, mouse, x: event.clientX, y: event.clientY };
		pointer = { x: event.clientX, y: event.clientY };
		// Keeps the drag's events coming when the pointer leaves the window.
		if (mouse) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		else press.hold = setTimeout(startDrag, HOLD_MS);
	}

	function startDrag() {
		if (!press) return;
		dragged = press.line;
		// A message beside a line is about what was done to it before.
		lineError = null;
		window.getSelection()?.removeAllRanges();
		follow();
	}

	function movePointer(event: PointerEvent) {
		if (!press || event.pointerId !== press.pointerId) return;
		pointer = { x: event.clientX, y: event.clientY };
		if (dragged) {
			follow();
			return;
		}
		const distance = Math.hypot(pointer.x - press.x, pointer.y - press.y);
		if (press.mouse && distance >= DRAG_DISTANCE) startDrag();
		else if (!press.mouse && distance >= HOLD_SLOP) endDrag();
	}

	/**
	 * Follows the pointer: outlines the group under it if the dragged line can go there, and
	 * scrolls the page while it's near the header or the tab bar.
	 */
	function follow() {
		cancelAnimationFrame(scrolling);
		if (!dragged) return;
		const group = groupAt(pointer.x, pointer.y);
		dropTarget = group && takes(group, dragged) ? group.key : null;
		const step = scrollStep(pointer.y);
		if (step === 0) return;
		scrolling = requestAnimationFrame(() => {
			window.scrollBy(0, step);
			follow();
		});
	}

	/**
	 * How far a frame scrolls the page for a drag at `y`: up near the header and down near the tab
	 * bar, faster the nearer it is, and not at all elsewhere.
	 */
	function scrollStep(y: number): number {
		const top = document.querySelector('header')!.getBoundingClientRect().bottom + EDGE;
		const bottom = document.querySelector('nav.tabs')!.getBoundingClientRect().top - EDGE;
		const past = y < top ? y - top : y > bottom ? y - bottom : 0;
		return Math.max(-1, Math.min(1, past / EDGE)) * SCROLL_SPEED;
	}

	function release(event: PointerEvent) {
		if (!press || event.pointerId !== press.pointerId) return;
		const line = dragged;
		endDrag();
		if (!line) return;
		swallowClick = true;
		const group = groupAt(event.clientX, event.clientY);
		if (!group || !takes(group, line)) return;
		move = { id: line.id, store: group.storeId === null ? 'none' : String(group.storeId) };
		void tick().then(() => moveForm?.requestSubmit());
	}

	/** Ends a press or a drag, moving nothing. */
	function endDrag() {
		clearTimeout(press?.hold);
		cancelAnimationFrame(scrolling);
		press = null;
		dragged = null;
		dropTarget = null;
	}

	function pointerDown(event: PointerEvent) {
		swallowClick = false;
		// A second finger makes it a pinch.
		if (press && event.pointerId !== press.pointerId) endDrag();
	}

	function clickCapture(event: MouseEvent) {
		if (!swallowClick) return;
		swallowClick = false;
		event.preventDefault();
		event.stopPropagation();
	}

	/**
	 * Keeps a finger dragging a line from scrolling the page. Svelte's own touchmove handlers can't,
	 * as they're passive.
	 */
	function stopScrolling(button: HTMLElement) {
		return on(
			button,
			'touchmove',
			(event) => {
				if (dragged) event.preventDefault();
			},
			{ passive: false }
		);
	}

	/** A finger held on a line opens no menu for it, which would end its drag. */
	function noHoldMenu(event: MouseEvent) {
		if (press && !press.mouse) event.preventDefault();
	}

	// The line moves to its new group, or stays where it was, saying why beside it, as for a check-off
	// (MEA-136). Focus on its button follows it there.
	const submitMove: SubmitFunction = (input) => {
		const id = move.id;
		return keepFocus(lineSubmit(id, `move-${id}`))(input);
	};
</script>

<svelte:window
	onpointerdown={pointerDown}
	onpointermove={movePointer}
	onpointerup={release}
	onpointercancel={endDrag}
	onclickcapture={clickCapture}
/>

<svelte:head>
	<title>Groceries · Meals</title>
</svelte:head>

{#if data.tour}
	<Tour />
{/if}

<div class="title row">
	<h1>Groceries</h1>
	<div class="row no-print">
		<a class="link-tap" href="/groceries/items">Items</a>
		<a class="link-tap" href="/groceries/history">Grocery History</a>
		<a class="link-tap" href="/groceries/parties">Party lists</a>
	</div>
</div>

<form
	class="add card no-print"
	method="POST"
	action="?/add"
	use:enhance={submitAdd}
	aria-label="Add to the list"
	bind:this={addForm}
>
	<div bind:this={itemInput}>
		<label class="visually-hidden" for="itemName">Item</label>
		<ItemInput
			id="itemName"
			name="itemName"
			placeholder="Add an item"
			items={data.items}
			bind:value={itemName}
		/>
	</div>
	<div class="row wrap">
		<label class="visually-hidden" for="quantity">Quantity</label>
		<input
			class="qty"
			id="quantity"
			name="quantity"
			type="number"
			inputmode="decimal"
			step="any"
			min="0"
			required
			bind:value={quantity}
		/>
		<label class="visually-hidden" for="unit">Unit</label>
		<input class="unit" id="unit" name="unit" maxlength="20" placeholder="Unit" bind:value={unit} />
		<label class="visually-hidden" for="store">Store</label>
		<select class="store" id="store" name="store" bind:value={store}>
			<option value="usual">Usual store</option>
			{#each activeStores as option (option.id)}
				<option value={String(option.id)}>{option.name}</option>
			{/each}
			<option value="none">No store</option>
		</select>
	</div>
	<input type="hidden" name="resolution" value="none" />
	<button class="primary">{sending.has('add') ? 'Adding…' : 'Add'}</button>
	{#if form?.action === 'add' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
</form>

{#if (form?.action === 'group' || form?.action === 'line') && form.error}
	<p class="error" role="alert">{form.error}</p>
{/if}

{#if data.groups.length === 0}
	<p class="empty muted">Nothing on the list. Add something above. You can set up stores on the Household page.</p>
{/if}

<form method="POST" action="?/move" hidden bind:this={moveForm} use:enhance={submitMove}>
	<input type="hidden" name="id" value={move.id} />
	<input type="hidden" name="store" value={move.store} />
</form>

{#each data.groups as group (group.key)}
	<!-- While a line is dragged, the groups it can go to are outlined, and the one under the
	     pointer more strongly (MEA-281). -->
	<details
		class="group card"
		class:takes={dragged !== null && takes(group, dragged)}
		class:target={dropTarget === group.key}
		data-key={group.key}
		open={!collapsed.has(group.key)}
		ontoggle={(event) => toggle(group.key, event.currentTarget.open)}
	>
		<summary>
			<h2>{group.name}</h2>
			<span class="muted">{group.toOrder.length + group.ordered.length}<span class="visually-hidden"> left to get</span></span>
		</summary>

		{#if group.storeId !== null && (group.toOrder.length > 0 || group.ordered.length > 0)}
			<div class="group-actions row no-print">
				{#if group.toOrder.length > 0}
					<form method="POST" action="?/orderAll" use:enhance={send(group.key)}>
						<input type="hidden" name="storeId" value={group.storeId} />
						<input type="hidden" name="ids" value={lineIds(group.toOrder)} />
						<ConfirmButton
							label="Mark all ordered"
							ariaLabel={`Mark all ${group.name} items ordered`}
							message={`Mark ${group.toOrder.length} ${group.name} ${group.toOrder.length === 1 ? 'item' : 'items'} as ordered?`}
							confirmLabel="Mark ordered"
						/>
					</form>
				{/if}
				{#if group.ordered.length > 0}
					<form method="POST" action="?/receiveAll" use:enhance={send(group.key)}>
						<input type="hidden" name="storeId" value={group.storeId} />
						<input type="hidden" name="ids" value={lineIds(group.ordered)} />
						<ConfirmButton
							label="Mark all received"
							ariaLabel={`Mark all ${group.name} items received`}
							message={`Mark ${group.ordered.length} ordered ${group.name} ${group.ordered.length === 1 ? 'item' : 'items'} as received?`}
							confirmLabel="Mark received"
						/>
					</form>
				{/if}
			</div>
		{/if}
		{#if form?.action === 'group' && form.storeId === group.storeId && form.marked}
			<p role="status">{markedMessage(form.count, group.name, form.marked)}</p>
		{/if}
		{#if form?.action === group.key && form.error}<p class="error" role="alert">{form.error}</p>{/if}

		{#if group.toOrder.length > 0}
			<ul class="lines">
				{#each group.toOrder as line (line.id)}
					{@render row(line)}
				{/each}
			</ul>
		{/if}
		{#if group.ordered.length > 0}
			<h3 class="status ordered">Ordered</h3>
			<ul class="lines">
				{#each group.ordered as line (line.id)}
					{@render row(line)}
				{/each}
			</ul>
		{/if}
		{#if group.received.length > 0}
			<h3 class="status received">Received today</h3>
			<ul class="lines">
				{#each group.received as line (line.id)}
					{@render row(line)}
				{/each}
			</ul>
		{/if}
	</details>
{/each}

{#snippet row(line: Line)}
	<!-- While its circle's change is on its way, the circle shows it and the row's buttons wait, as
	     they do while a drag's move is on its way. A line someone else deleted keeps its row with
	     its buttons dimmed (MEA-136). -->
	{@const busy = sending.has(line.status === 'received' ? `undo-${line.id}` : line.id)}
	{@const disabled = busy || sending.has(`move-${line.id}`) || gone.has(line.id)}
	<li class="line" class:done={line.status === 'received'} class:dragged={dragged?.id === line.id}>
		{#if line.status === 'received'}
			<form
				method="POST"
				action="?/undoReceive"
				use:enhance={undoCheckOff(line.id)}
			>
				<input type="hidden" name="id" value={line.id} />
				<button
					class="check"
					id={circleId(line.id)}
					aria-label="Undo received: {line.itemName}"
					{disabled}
				>
					{@render circle(!busy)}
				</button>
			</form>
		{:else if line.storeId === null}
			<button
				class="check"
				id={circleId(line.id)}
				aria-label="Mark received: {line.itemName}"
				{disabled}
				onclick={() => pickStore(line)}
			>
				{@render circle(busy)}
			</button>
		{:else}
			<form method="POST" action="?/receive" use:enhance={checkOff(line.id)}>
				<input type="hidden" name="id" value={line.id} />
				<button
					class="check"
					id={circleId(line.id)}
					aria-label="Mark received: {line.itemName}"
					{disabled}
				>
					{@render circle(busy)}
				</button>
			</form>
		{/if}
		{#if line.status === 'received'}
			<div class="body">{@render lineText(line)}</div>
		{:else}
			<!-- A line drags by what opens its sheet, never by its circle (MEA-281). Its image goes
			     with it, rather than being dragged alone, as the browser would. -->
			<button
				class="body"
				id={lineButtonId(line.id)}
				{disabled}
				onclick={() => edit(line)}
				onpointerdown={(event) => disabled || pressLine(event, line)}
				oncontextmenu={noHoldMenu}
				ondragstart={(event) => event.preventDefault()}
				{@attach stopScrolling}
			>
				{@render lineText(line)}
			</button>
		{/if}
		{#if gone.has(line.id)}
			<p class="error line-error" role="alert">{DELETED}</p>
		{:else if lineError?.where === line.id}
			<p class="error line-error" role="alert">{lineError.message}</p>
		{/if}
	</li>
{/snippet}

{#snippet circle(checked: boolean)}
	<span class="circle" class:checked aria-hidden="true">{checked ? '✓' : ''}</span>
{/snippet}

{#snippet lineText(line: Line)}
	<ItemThumb photoKey={line.itemPhotoKey} size={40} />
	<span class="text">
		<span class="name">{line.itemName}</span>
		<span class="amount">{amount(line)}</span>
		{#if line.itemNotes}<span class="notes muted">{line.itemNotes}</span>{/if}
		{#if line.note}<span class="notes">{line.note}</span>{/if}
	</span>
{/snippet}

<Sheet bind:open={promptOpen} title={prompt?.itemName ?? ''}>
	{#if promptError}<p class="error" role="alert">{promptError}</p>{/if}
	{#key promptKey}
		{#if prompt?.kind === 'duplicate' && prompt.status === 'to_order'}
			<p>
				Already on the list: {amounts(prompt.amounts)}{prompt.storeName ? ` at ${prompt.storeName}` : ''}.
			</p>
			<form method="POST" action="?/add" use:enhance={submitPrompt}>
				<input type="hidden" name="itemName" value={prompt.asked.itemName} />
				<input type="hidden" name="store" value={prompt.asked.store} />
				<input type="hidden" name="resolution" value="update" />
				<p><strong>Change it to</strong></p>
				<div class="row">
					<label class="visually-hidden" for="merge-quantity">Quantity</label>
					<input
						class="qty"
						id="merge-quantity"
						name="quantity"
						type="number"
						inputmode="decimal"
						step="any"
						min="0"
						required
						value={prompt.suggestedQuantity}
					/>
					<label class="visually-hidden" for="merge-unit">Unit</label>
					<input
						class="unit grow"
						id="merge-unit"
						name="unit"
						maxlength="20"
						placeholder="Unit"
						value={prompt.suggestedUnit ?? ''}
					/>
				</div>
				<div class="row actions">
					<button class="primary">Update</button>
					<button type="button" onclick={() => (promptOpen = false)}>Cancel</button>
				</div>
			</form>
		{:else if prompt?.kind === 'duplicate'}
			<p>
				Already ordered: {amounts(prompt.amounts)}{prompt.storeName ? ` from ${prompt.storeName}` : ''}.
			</p>
			<form method="POST" action="?/add" use:enhance={submitPrompt}>
				{@render askedFields(prompt.asked, 'add')}
				<div class="row actions">
					<button class="primary">Add {amount(prompt.asked)} more to order</button>
					<button type="button" onclick={() => (promptOpen = false)}>Cancel</button>
				</div>
			</form>
		{:else if prompt?.kind === 'archived'}
			<p>{prompt.itemName} is archived. Restore it and add it to the list?</p>
			<form method="POST" action="?/add" use:enhance={submitPrompt}>
				{@render askedFields(prompt.asked, 'restore')}
				<div class="row actions">
					<button class="primary">Restore and add</button>
					<button type="button" onclick={() => (promptOpen = false)}>Cancel</button>
				</div>
			</form>
		{/if}
	{/key}
</Sheet>

{#snippet askedFields(
	asked: { itemName: string; quantity: number; unit: string | null; store: string },
	resolution: string
)}
	<input type="hidden" name="itemName" value={asked.itemName} />
	<input type="hidden" name="quantity" value={asked.quantity} />
	<input type="hidden" name="unit" value={asked.unit ?? ''} />
	<input type="hidden" name="store" value={asked.store} />
	<input type="hidden" name="resolution" value={resolution} />
{/snippet}

<Sheet bind:open={pickOpen} title="Where did you get it?">
	{#if picking}
		<p>{picking.itemName} doesn't have a store yet.</p>
		{#if lineError?.where === 'picker'}<p class="error" role="alert">{lineError.message}</p>{/if}
		{#if activeStores.length > 0}
			<form method="POST" action="?/receive" use:enhance={submitPicker} class="stores">
				<input type="hidden" name="id" value={picking.id} />
				{#each activeStores as option (option.id)}
					<button name="store" value={option.id} disabled={sending.has(picking.id)}>
						{option.name}
					</button>
				{/each}
			</form>
		{/if}
		<form method="POST" action="?/receiveAtNewStore" use:enhance={submitPicker}>
			<input type="hidden" name="id" value={picking.id} />
			<label for="pick-new-store">New store</label>
			<input id="pick-new-store" name="newStore" required maxlength="40" />
			<button class="primary" disabled={sending.has(picking.id)}>Add store and mark received</button>
		</form>
	{/if}
</Sheet>

<Sheet bind:open={editOpen} title={editing?.itemName ?? ''}>
	{#if editing}
		{#key editKey}
			<form method="POST" action="?/update" use:enhance={submitSheet}>
				{#if lineError?.where === 'sheet'}<p class="error" role="alert">{lineError.message}</p>{/if}
				<input type="hidden" name="id" value={editing.id} />
				<!-- A new name renames the item everywhere, as Items does (design 7, Grocery list;
				     MEA-311). -->
				<div class="field">
					<label for="edit-name">Name</label>
					<input
						id="edit-name"
						name="itemName"
						required
						maxlength="80"
						value={editing.itemName}
						aria-describedby="edit-name-help"
					/>
					<p class="muted help" id="edit-name-help">
						A new name renames the item everywhere, in recipes and party lists too.
					</p>
				</div>
				<div class="row field">
					<div>
						<label for="edit-quantity">Quantity</label>
						<input
							class="qty"
							id="edit-quantity"
							name="quantity"
							type="number"
							inputmode="decimal"
							step="any"
							min="0"
							required
							value={editing.quantity}
						/>
					</div>
					<div class="grow">
						<label for="edit-unit">Unit</label>
						<input id="edit-unit" name="unit" maxlength="20" value={editing.unit ?? ''} />
					</div>
				</div>
				<div class="field">
					<label for="edit-store">Store</label>
					<select id="edit-store" name="store" onchange={(event) => (addingStore = event.currentTarget.value === 'new')}>
						{#if editing.status === 'to_order'}
							<option value="none" selected={editing.storeId === null}>No store</option>
						{/if}
						{#each data.stores.filter((s) => s.archivedAt === null || s.id === editing?.storeId) as option (option.id)}
							<option value={option.id} selected={option.id === editing.storeId}>{option.name}</option>
						{/each}
						<option value="new">New store…</option>
					</select>
					{#if addingStore}
						<label for="edit-new-store">New store</label>
						<input id="edit-new-store" name="newStore" required maxlength="40" />
					{/if}
				</div>
				<div class="field">
					<label for="edit-note">Note</label>
					<input
						id="edit-note"
						name="note"
						maxlength="200"
						placeholder="Brand, size, substitution"
						value={editing.note ?? ''}
					/>
				</div>
				<div class="row actions wrap">
					<button class="primary">Save</button>
					{#if editing.status === 'to_order'}
						<button formaction="?/order">Mark ordered</button>
					{:else}
						<button formaction="?/didntCome">Didn't come</button>
					{/if}
					<button type="button" onclick={() => (showFewer = !showFewer)}>Got fewer</button>
				</div>
				{#if showFewer}
					<div class="fewer row">
						<label class="grow" for="received-quantity">How many did you get?</label>
						<input
							class="qty"
							id="received-quantity"
							name="receivedQuantity"
							type="number"
							inputmode="decimal"
							step="any"
							min="0"
							onkeydown={(event) => {
								// Enter would otherwise press the sheet's first button, Save.
								if (event.key === 'Enter') {
									event.preventDefault();
									event.currentTarget.form?.requestSubmit(fewerSave);
								}
							}}
						/>
						<button formaction="?/gotFewer" bind:this={fewerSave}>Save received</button>
					</div>
					{#if lineError?.where === 'fewer'}<p class="error" role="alert">{lineError.message}</p>{/if}
				{/if}
				<div class="delete">
					<ConfirmButton
						label="Delete"
						message={`Take ${editing.itemName} off the list?`}
						confirmLabel="Delete"
						formaction="?/delete"
						danger
					/>
				</div>
			</form>
		{/key}
	{/if}
</Sheet>

<style>
	/* The title takes the rest of the row but keeps its word whole: where there isn't room for it
	   beside the links, they go under it together (design 7, Grocery list; MEA-247). Not .grow,
	   which would let it shrink to a letter wide (MEA-283). */
	.title {
		margin-bottom: 0.5rem;
		flex-wrap: wrap;
		column-gap: 1rem;
	}

	.title h1 {
		flex: 1;
		margin: 0;
	}

	.title a {
		font-weight: 700;
	}

	.add {
		display: grid;
		gap: 0.5rem;
	}

	.qty {
		width: 5.5rem;
		flex: none;
	}

	.unit {
		width: 6rem;
		flex: none;
	}

	/* Beside quantity and unit, the add bar's store is at least as wide as its longest choice.
	   Where there isn't room for that, as on a 320 px phone, it goes under them, across the add
	   bar, so the store a new line goes to can be read (design 7, Grocery list; MEA-138). */
	.store {
		flex: 1 1 auto;
		width: auto;
		min-width: 0;
	}

	.empty {
		text-align: center;
		padding: 2rem 0;
	}

	.group {
		padding: 0.25rem 1rem 0.75rem;
	}

	summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary::before {
		content: '▸' / '';
		color: var(--muted);
		transition: transform 0.15s;
	}

	details[open] > summary::before {
		transform: rotate(90deg);
	}

	summary h2 {
		margin: 0;
		flex: 1;
	}

	.group-actions {
		flex-wrap: wrap;
		margin-bottom: 0.5rem;
	}

	.status {
		font-family: var(--font-body);
		font-size: 0.85rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		margin: 0.75rem 0 0.25rem;
	}

	.status.ordered {
		color: var(--ordered);
	}

	.status.received {
		color: var(--received);
	}

	.lines {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
		border-top: 1px solid var(--border);
	}

	.lines .line:first-child {
		border-top: none;
	}

	.line-error {
		flex-basis: 100%;
		margin: 0 0 0.5rem;
	}

	.check {
		width: var(--tap);
		height: var(--tap);
		padding: 0;
		border: none;
		background: none;
		flex: none;
	}

	.circle {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 2px solid var(--muted);
		font-size: 0.9rem;
		line-height: 1;
	}

	.circle.checked {
		background: var(--received);
		border-color: var(--received);
		color: var(--surface);
	}

	/* The item's image, if it has one, beside the line's text. */
	.body {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		justify-content: flex-start;
		text-align: left;
		background: none;
		border: none;
		padding: 0.6rem 0.25rem;
		font-weight: 400;
		min-height: var(--tap);
	}

	/* Holding a line's text selects none of it and opens no menu, so a finger held there starts a
	   drag (MEA-281). */
	button.body {
		-webkit-user-select: none;
		user-select: none;
		-webkit-touch-callout: none;
	}

	/* While a line is dragged, it's dimmed, the groups it can go to have a dashed outline, and the
	   one under the pointer a solid one, as a day on the Menu does (MEA-281). */
	.line.dragged {
		opacity: 0.6;
	}

	.line.dragged .body {
		cursor: grabbing;
	}

	.group.takes {
		outline: 2px dashed var(--accent);
		outline-offset: 2px;
	}

	.group.target {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}

	/* A long name or note without spaces, such as a dish name a pantry check put in the note,
	   wraps rather than widening the list past the screen. */
	.text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 0.5rem;
	}

	.name {
		font-weight: 700;
	}

	.amount {
		color: var(--muted);
	}

	.notes {
		flex-basis: 100%;
		font-size: 0.9rem;
	}

	.done .name {
		text-decoration: line-through;
		color: var(--muted);
	}

	.help {
		font-size: 0.9rem;
		margin: 0.25rem 0 0;
	}

	.actions {
		margin-top: 0.75rem;
	}

	.wrap {
		flex-wrap: wrap;
	}

	/* The question keeps its words whole; when they don't fit beside the amount, Save received
	   moves under it. */
	.fewer {
		margin-top: 0.75rem;
		flex-wrap: wrap;
	}

	.fewer label {
		margin: 0;
		min-width: auto;
		overflow-wrap: normal;
	}

	.delete {
		margin-top: 1rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}

	.stores {
		display: grid;
		gap: 0.5rem;
	}
	@media print {
		.group::details-content { content-visibility: visible; display: block; }
		summary::before { display: none; }
		.check, .body { border: 0; background: none; }
		.circle, .circle.checked {
			border: 1pt solid black;
			border-radius: 0;
			background: white;
			color: transparent;
		}
	}
</style>
