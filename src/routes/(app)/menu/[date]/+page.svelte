<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { deserialize } from '$app/forms';
	import { beforeNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { fieldsOf, reconcileEditors, type DinnerDraft } from '#lib/dinner-draft.ts';
	import { dinnerChanges } from '#lib/dinner-changes.ts';
	import AddDinner from '#lib/components/AddDinner.svelte';
	import DayRequests from '#lib/components/DayRequests.svelte';
	import DinnerEditor, { type Editing, type Typing } from '#lib/components/DinnerEditor.svelte';
	import MoveDinner from '#lib/components/MoveDinner.svelte';
	import Snapshot from '#lib/components/Snapshot.svelte';
	import { formatDateLabel } from '#lib/dates.ts';
	import { MAX_DINNERS, addDays, hasDishes, isDate, leaveQuestion, weekStart } from '#lib/menu.ts';
	import { Slide, type Side } from '#lib/slide.svelte.ts';
	import type { SwipeDirection } from '#lib/swipe.ts';
	import { normalizeName } from '#lib/text.ts';

	// A date's dinners (design 7, Dinner; 6.9), each with its own editor, in the order they were
	// added. Move takes them all to another date, and Add a dinner adds another, up to 5. Under
	// them, the Menu's requests, whose dishes can go on a dinner and whose restaurants can become
	// one (6.12).
	let { data, form } = $props();

	type Dinner = (typeof data.dinners)[number];

	const dinners = $derived(data.dinners);
	const labeled = $derived(dinners.length > 1);
	const dateLabel = $derived(formatDateLabel(data.date, { today: data.today, weekday: 'long' }));
	let mover = $state<ReturnType<typeof MoveDinner>>();
	let title = $state<HTMLElement>();

	// What a reload took off the page: a failure whose part of the page went with the reload
	// after it, such as adding a dish just as someone switched the dinner to Eating out, or what
	// happened to something typed when someone else changed the dinner. It shows here, for this
	// date, until the next change.
	let notice = $state<{ date: string; messages: string[] } | null>(null);
	let noticeElement = $state<HTMLElement>();
	const problems = $derived(
		notice?.date === data.date
			? notice.messages
			: form && 'error' in form && form.error
				? [form.error]
				: []
	);

	async function showNotice(message: string) {
		const shown = notice?.date === data.date ? notice.messages : [];
		if (!shown.includes(message)) notice = { date: data.date, messages: [...shown, message] };
		await focusNotice();
	}

	async function focusNotice() {
		await tick();
		noticeElement?.focus();
	}

	function dropNotice(message: string) {
		if (!notice?.messages.includes(message)) return;
		const messages = notice.messages.filter((shown) => shown !== message);
		notice = messages.length > 0 ? { ...notice, messages } : null;
	}

	/** Whether a dinner has the dish section: no dinner yet, or one of a type with dishes. */
	function withDishes(shown: Dinner | null): boolean {
		return shown === null || hasDishes(shown.type);
	}

	// What the details form shows on a date with no dinner: Cooking at home at the usual servings,
	// saved only by Save, a dish, a copy or a type (6.9, Q28).
	function unplannedDinner(): Editing {
		return {
			id: null,
			label: null,
			type: 'cook',
			restaurantName: null,
			note: null,
			servings: data.defaultServings
		};
	}

	// One editor per dinner, or one for a date with no dinner. Each keeps its key while it's for
	// the same dinner, so what's typed in it stays. `dinner` is the dinner as it is now (null on a
	// date with none), and `editing` what the details form is for. When a reload finds a dinner
	// someone cleared while something typed in its form isn't saved, and the date has no dinner
	// left, the form keeps that dinner, since such a reload, as on coming back to the app (Q11),
	// would otherwise drop what was typed without a word, and saving plans the date again with it
	// (6.11, MEA-256).
	type Slot = { key: number; dinner: Dinner | null; editing: Editing; draft: DinnerDraft };
	let nextKey = 0;
	function newDraft(editing: Editing): DinnerDraft {
		const draft = $state({ fields: fieldsOf(editing), saved: fieldsOf(editing), dishName: '' });
		return draft;
	}
	function slotFor(dinner: Dinner | null, key = nextKey++, draft?: DinnerDraft): Slot {
		const editing = dinner ?? unplannedDinner();
		return { key, dinner, editing, draft: draft ?? newDraft(editing) };
	}
	function freshSlots(now: Dinner[]): Slot[] {
		return now.length > 0 ? now.map((dinner) => slotFor(dinner)) : [slotFor(null)];
	}
	/** A form that keeps a dinner gone from the date, for Save to plan the date again with it. */
	function heldSlot(editing: Editing, key = nextKey++, draft = newDraft(editing)): Slot {
		return { key, dinner: null, editing, draft };
	}
	let slots = $state.raw<Slot[]>(untrack(() => freshSlots(data.dinners)));
	const editors: Record<number, ReturnType<typeof DinnerEditor> | null> = $state({});
	const CLEARED = 'Someone cleared this dinner. Save to plan it again with what you typed.';
	// When the page couldn't find out whether it was cleared or moved.
	const CLEARED_OR_MOVED =
		'Someone cleared or moved this dinner. Save to plan it again with what you typed.';

	// The changes sent from the date showing go through a coordinator of their own, made again
	// below for each date the page opens, as the date's part of the page is rebuilt. What's sent
	// after a swipe, Back or Forward then goes at once, also while a change from the date before is
	// still on its way. That change isn't one of this date's own, and its answer never holds, sends
	// again or drops what's sent here (design 7, Dinner; MEA-322).
	const noDinner = () => dinners.length === 0;
	let changes = $state.raw(dinnerChanges(noDinner));
	const send = $derived(changes.send);

	// What's typed in a dinner's forms and not saved, under the dinner they're for (MEA-202,
	// MEA-240, MEA-256).
	type Draft = Typing & { dinner: Editing };

	/** What's typed in a slot's forms and not saved, or null. */
	function draftOf(slot: Slot): Draft | null {
		const typing = editors[slot.key]?.typing();
		if (!typing) return null;
		const { id, label, type, restaurantName, note, servings } = slot.editing;
		return { ...typing, dinner: { id, label, type, restaurantName, note, servings } };
	}

	/**
	 * What the notice says when what was typed for a dinner can't stay in its form, with the note
	 * as it would be saved, to copy, and any dish name.
	 */
	function lostMessage(what: string, { fields, dishName }: Typing): string {
		const note = fields.note?.replace(/\r\n?/g, '\n').trim() ?? '';
		const lost: string[] = [];
		if (note !== '') lost.push(`your note wasn't saved: "${note}"`);
		else if (Object.keys(fields).length > 0) lost.push("your changes weren't saved");
		if (dishName !== null) lost.push(`${normalizeName(dishName)} wasn't added`);
		const message = `${what}, so ${lost.join(', and ')}`;
		return note !== '' && dishName === null ? message : `${message}.`;
	}

	/** Says what was typed in an editor's details, to copy, when another dinner takes its place. */
	function lostTyped(editor: ReturnType<typeof DinnerEditor>, what: string): void {
		const typing = editor.typing();
		if (typing) void showNotice(lostMessage(what, { fields: typing.fields, dishName: null }));
	}

	// Typing for dinners someone else took off the date (MEA-256). While the page finds out where
	// each went, it stays in the form that keeps it while the date has no dinner (held for Save,
	// or a dish name alone in the date's empty form), or is kept here. Typing for a dinner someone
	// moved then waits under its new date, until Open takes it there.
	type Lost = { id: number; draft: Draft; key: number | null };
	type Moved = { date: string; drafts: Draft[] };
	let finding: Draft[] = [];
	let moved = $state.raw<Moved[]>([]);
	let carried: Moved | null = null;

	/** Where each of these dinners is now, by id, or null when the page couldn't find out. */
	async function whereNow(date: string, ids: number[]): Promise<Map<number, string> | null> {
		try {
			const response = await fetch(`/menu/${date}?/find`, {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
				body: new URLSearchParams({ dinnerIds: ids.join(',') })
			});
			const result = deserialize(await response.text());
			if (result.type !== 'success') return null;
			const { found } = result.data as { found: { id: number; date: string }[] };
			return new Map(found.map((dinner) => [dinner.id, dinner.date]));
		} catch {
			// No connection, or no answer the page could read.
			return null;
		}
	}

	/**
	 * Finds out where dinners gone from the date went, and keeps what was typed for each. For a
	 * dinner someone moved, it waits under the new date for Open. For one someone cleared, a held
	 * form stays for Save while the date has no dinner, with a dish name alone in the date's empty
	 * form for Add (MEA-127), and otherwise the notice says what was typed.
	 */
	async function find(lost: Lost[]): Promise<void> {
		const date = data.date;
		const waited = lost.filter((entry) => entry.key === null).map((entry) => entry.draft);
		finding = [...finding, ...waited];
		const found = await whereNow(date, lost.map((entry) => entry.id));
		finding = finding.filter((draft) => !waited.includes(draft));
		// Another date's page now: this date's snapshot kept what was typed.
		if (data.date !== date) return;
		for (const { id, draft, key } of lost) {
			const slot = key === null ? null : keeping(key, id);
			// Its form went meanwhile, as when Save planned the date again.
			if (slot === undefined) continue;
			const to = found?.get(id);
			if (to !== undefined) waitFor(to, slot ? takeFrom(slot, draft.dinner) : draft);
			else if (slot) {
				if (slot.editing.id === id) void showNotice(found ? CLEARED : CLEARED_OR_MOVED);
			} else if (!found || !keepCleared(draft)) {
				const what = found ? 'Someone cleared this dinner' : 'Someone cleared or moved this dinner';
				void showNotice(lostMessage(what, draft));
			}
		}
	}

	/**
	 * The form with this key while it still keeps what was typed for the dinner: held for it, or
	 * the date's empty form with a dish name typed alone. Not one that shows another dinner now.
	 */
	function keeping(key: number, dinnerId: number): Slot | undefined {
		return slots.find(
			(slot) => slot.key === key && (slot.editing.id === dinnerId || slot.editing.id === null)
		);
	}

	/**
	 * Keeps what was typed for a dinner someone cleared in a form on the date while it has no
	 * dinner and nothing is typed in its empty form: held for Save, or a dish name alone in the
	 * empty form for Add (MEA-127). False when it can't.
	 */
	function keepCleared(draft: Draft): boolean {
		const empty = slots.find((slot) => slot.editing.id === null);
		if (dinners.length > 0 || (empty && editors[empty.key]?.typing())) return false;
		if (Object.keys(draft.fields).length === 0) {
			if (!empty) return false;
			editors[empty.key]?.restore(draft);
			return true;
		}
		const held = heldSlot(draft.dinner);
		slots = [...slots.filter((slot) => slot !== empty), held];
		// Once its editor is on the page.
		void tick().then(() => editors[held.key]?.restore(draft));
		void showNotice(CLEARED);
		return true;
	}

	/**
	 * Takes what was typed for a dinner someone moved out of the form that kept it: a form held
	 * for it goes, and the date's empty form keeps all but the dish name.
	 */
	function takeFrom(slot: Slot, dinner: Editing): Draft | null {
		const typing = editors[slot.key]?.typing() ?? null;
		if (slot.editing.id === dinner.id) {
			const rest = slots.filter((other) => other !== slot);
			slots = rest.length > 0 ? rest : [slotFor(null)];
			return typing && { ...typing, dinner };
		}
		editors[slot.key]?.dropName();
		return typing?.dishName ? { dinner, fields: {}, dishName: typing.dishName } : null;
	}

	/** Keeps what was typed for a dinner someone moved, until Open takes it to the new date. */
	function waitFor(date: string, draft: Draft | null): void {
		if (draft === null) return;
		const group = moved.find((candidate) => candidate.date === date);
		moved = group
			? moved.map((other) => (other === group ? { date, drafts: [...group.drafts, draft] } : other))
			: [...moved, { date, drafts: [draft] }];
		void focusNotice();
	}

	/** Opens the date a dinner was moved to, with what was typed for it (MEA-256). */
	function openMoved(group: Moved): void {
		if (!canLeave()) return;
		moved = moved.filter((other) => other !== group);
		carried = group;
		void goto(`/menu/${group.date}`);
	}

	// When a phone drops the app in the background to free memory, coming back loads the page
	// again, which would lose what was typed without a word. The tab keeps what's typed and not
	// saved in each dinner's forms, under the dinner they're for, and gets it back when the page
	// loads again (design 7, Dinner; MEA-202) or Back or Forward returns to it (MEA-240), also for
	// a dinner someone cleared or moved meanwhile (MEA-256). It keeps whether the page's own
	// changes were on their way too, since what they took off the page is the person's own.
	type Kept = { drafts: Draft[]; own: boolean };

	function capture(): Kept {
		const typed = slots.map(draftOf).filter((draft) => draft !== null);
		const waited = moved.flatMap((group) => group.drafts);
		return { drafts: [...typed, ...finding, ...waited], own: changes.own };
	}

	/**
	 * Puts back what was typed for each dinner still on the date, and keeps the rest while the
	 * page finds out where those dinners went. What the page's own change took off the page goes
	 * without a word, and what was typed on a date with no dinner goes to the dinner it planned.
	 */
	function restore({ drafts, own }: Kept): void {
		const lost: Lost[] = [];
		const unclaimed = slots.filter(
			(slot) => !drafts.some((draft) => draft.dinner.id === slot.editing.id)
		);
		for (const draft of drafts) {
			const { id } = draft.dinner;
			const slot =
				slots.find((candidate) => candidate.editing.id === id) ??
				(own && id === null ? unclaimed.shift() : undefined);
			if (slot) {
				// A dish name for a dinner someone switched to a type without dishes.
				const message = editors[slot.key]?.restore(draft);
				if (message && !own) void showNotice(message);
			} else if (own) {
				// The page's own change took it off the page.
			} else if (id === null) {
				void showNotice(lostMessage('Someone put another dinner on this date', draft));
			} else {
				lost.push({ id, draft, key: null });
			}
		}
		if (lost.length > 0) void find(lost);
	}

	/**
	 * The editors for the date's dinners as they are now. An editor stays with its dinner, and a
	 * dinner new to the page takes over an editor whose dinner is gone, as when someone moved
	 * another dinner onto the date or the page's own change planned it. What was typed for a dinner
	 * someone else cleared or moved never shows in another dinner's form: the page finds out where
	 * that dinner went and keeps it (MEA-256).
	 */
	function reconcile(now: Dinner[], own: boolean): void {
		const { matches, held, unused } = reconcileEditors(
			slots, now, own, (slot) => editors[slot.key]?.hasUnsaved() ?? false
		);
		const next: Slot[] = [];
		const lost: Lost[] = [];
		// What was typed for a slot's dinner when it just went, someone else's doing, kept in the
		// form with this key while the page finds out where it went, or none.
		const lostFrom = (slot: Slot, key: number | null): Lost | null => {
			const draft = !own && slot.dinner ? draftOf(slot) : null;
			return slot.dinner && draft ? { id: slot.dinner.id, draft, key } : null;
		};
		for (const slot of held) {
			next.push(heldSlot(slot.editing, slot.key, slot.draft));
			const entry = lostFrom(slot, slot.key);
			if (entry) lost.push(entry);
		}
		for (const { target, same, slot } of matches) {
			if (!slot) {
				next.push(slotFor(target));
				continue;
			}
			const editor = editors[slot.key];
			const entry = same ? null : lostFrom(slot, target === null ? slot.key : null);
			if (!own && !same && target !== null && editor?.hasUnsaved() && editor.matches(target)) {
				// A dinner that already has what was typed is this page's own save planning the
				// date again.
			} else if (entry) {
				// Someone cleared or moved its dinner. A dish name alone stays in the date's empty
				// form while the page finds out where the dinner went. Another dinner's form shows
				// that dinner, so its note isn't replaced unseen.
				lost.push(entry);
				if (target !== null) {
					void tick().then(() => {
						editor?.reset();
						editor?.dropName();
					});
				}
			} else if (!own && !same && target !== null && editor?.hasUnsaved()) {
				// Someone put a dinner on the date while something typed in its empty form, or in a
				// form held for a cleared dinner, isn't saved. The form shows that dinner, so its
				// note isn't replaced unseen, and what was typed goes in the notice to copy.
				lostTyped(editor, 'Someone put another dinner on this date');
				void tick().then(() => editor.reset());
			} else if (withDishes(slot.dinner) && !withDishes(target)) {
				// Someone switched it to a type without dishes, which takes the dish field away.
				const name = editor?.nameLost();
				slot.draft.dishName = '';
				if (name && !own) void showNotice(name);
			}
			next.push(slotFor(target, slot.key, slot.draft));
		}
		// Editors left over: someone cleared or moved their dinners while others are on the date.
		for (const slot of unused) {
			const editor = editors[slot.key];
			const entry = lostFrom(slot, null);
			if (entry) lost.push(entry);
			else if (!own && editor?.hasUnsaved()) {
				lostTyped(editor, 'Someone put another dinner on this date');
			}
		}
		// The form held for a cleared dinner has nothing left to save, so its notice goes too.
		if (!held.length) {
			dropNotice(CLEARED);
			dropNotice(CLEARED_OR_MOVED);
		}
		slots = next;
		if (lost.length > 0) void find(lost);
	}

	// After each load and before the page updates, while the editors about to go still hold what
	// was typed in them, and before another date's forms are made, so they send through its own
	// changes (MEA-322).
	let loadedDate = untrack(() => data.date);
	$effect.pre(() => {
		const now = { date: data.date, dinners: data.dinners };
		untrack(() => {
			if (now.date !== loadedDate) {
				loadedDate = now.date;
				changes = dinnerChanges(noDinner);
				slots = freshSlots(now.dinners);
				finding = [];
				moved = [];
				// What was typed for a dinner someone moved here, which Open brought.
				const brought = carried?.date === now.date ? carried.drafts : [];
				carried = null;
				if (brought.length > 0) void tick().then(() => restore({ drafts: brought, own: false }));
				return;
			}
			reconcile(now.dinners, changes.own);
		});
	});

	/** "Oct 4": the Sunday that starts the week (Q27b). */
	function weekLabel(date: string): string {
		return new Intl.DateTimeFormat('en-US', {
			timeZone: 'UTC',
			month: 'short',
			day: 'numeric'
		}).format(new Date(`${weekStart(date)}T00:00:00Z`));
	}

	// Clearing removes the actions it was among, so focus goes to the date's new state.
	let unplanned = $state<HTMLElement>();
	function cleared() {
		(unplanned ?? title)?.focus();
	}

	/** The new dinner is the last one, since they're in the order they were added. */
	async function added() {
		await tick();
		const last = slots.at(-1);
		if (last) editors[last.key]?.focus();
	}

	/**
	 * A request's note went on the end of the dinner's saved note, so a note typed there and not
	 * saved gets it too, and Save keeps it (6.12).
	 */
	function requestAdded(dinnerId: number, note: string | null): void {
		if (note === null) return;
		const slot = slots.find((candidate) => candidate.dinner?.id === dinnerId);
		if (slot) editors[slot.key]?.addNote(note);
	}

	/**
	 * Asks once about anything typed in the date's dinners that leaving would lose, naming each
	 * dinner on a date with more than one (design 7, Dinner; MEA-126). Moving opens the new date,
	 * so it asks too. False to stay.
	 */
	function canLeave(): boolean {
		const unkept = slots
			.map((slot) => editors[slot.key]?.losing() ?? null)
			.filter((lost) => lost !== null);
		if (unkept.length === 0) return true;
		if (!confirm(leaveQuestion(unkept))) return false;
		for (const slot of slots) editors[slot.key]?.agreeToLose();
		return true;
	}

	function keepAsking(): void {
		for (const slot of slots) editors[slot.key]?.keepAsking();
	}

	beforeNavigate((navigation) => {
		// Closing the tab or leaving the site: the browser asks.
		if (navigation.type === 'leave') {
			if (slots.some((slot) => editors[slot.key]?.losing())) navigation.cancel();
			return;
		}
		if (!canLeave()) return navigation.cancel();
		for (const slot of slots) editors[slot.key]?.leaving();
		mover?.leaving();
	});

	// Swiping the page sideways opens the next or previous date, as the week's days change the
	// week (design 7, Dinner; MEA-314): to the left for the next date, to the right for the
	// previous one. The page follows a finger that sets off across, with the top of the date before
	// or after beside it, and when the finger lifts it slides on until that date is in its place,
	// then opens it as a link would, or slides back into place (#lib/slide.svelte.ts; MEA-318).
	// Leaving with something typed asks before the page slides on, as Move asks before it moves,
	// so Cancel slides the page back, and beforeNavigate, above, doesn't ask again.
	//
	// A swipe made while the page slides or a date opens counts from the date opening, if any, and
	// opens its date straight away, so two quick swipes go two dates on, as on the week (MEA-149),
	// and the date between needn't show. The page doesn't follow it.
	const slide = new Slide({
		shown: () => data.date,
		waiting: () => opening() !== undefined,
		swiped
	});
	// What's beside the page while a swipe moves it, but nothing before year 0 or after year 9999.
	const previous = $derived(addDays(data.date, -1));
	const next = $derived(addDays(data.date, 1));
	// The date a swipe opens dims once it's in place, while it's on its way, as the week's days do
	// (MEA-149).
	const loading = $derived(slide.slid !== null && slide.settling === null);
	// How far the page is scrolled, so the date beside shows at the top of the screen, where its
	// heading is once it opens at the top of its page.
	let scrollY = $state(0);

	/** The date opening, as after a swipe, Back or Forward, if any. */
	function opening(): string | undefined {
		const { to } = navigating;
		return to?.route.id === page.route.id ? to.params?.date : undefined;
	}

	function swiped(direction: SwipeDirection): void {
		const days = direction === 'left' ? 1 : -1;
		const opened = opening();
		if (opened !== undefined || slide.sliding()) {
			// Back into place, if the page followed the finger before a date started opening.
			slide.slideBack();
			const date = addDays(opened ?? data.date, days);
			if (isDate(date)) void goto(`/menu/${date}`);
			return;
		}
		// There's no date before year 0 or after year 9999.
		const date = addDays(data.date, days);
		if (!isDate(date) || !canLeave()) return slide.slideBack();
		void slide.slideOn(direction === 'left' ? 'next' : 'previous', () => goto(`/menu/${date}`));
	}
</script>

<svelte:head>
	<title>{formatDateLabel(data.date, { today: data.today })} · Meals</title>
</svelte:head>

<!-- Any form sent, as the person goes on, takes the last failure's messages away. -->
<svelte:document onsubmit={() => (notice = null)} />

<!-- What's typed in each dinner's forms, kept for when the page loads again (MEA-202, MEA-256). -->
<Snapshot id="dinners" {capture} {restore} />

<svelte:window bind:scrollY />

<!-- The top of the date before or after, beside the page while a swipe moves it (MEA-318): its
     week, its date as its heading shows it, and Today. It needs no more data, and matches the top
     of that date's page, which shows where this stopped. It only shows them, so it has no links
     and screen readers skip it. -->
{#snippet besideDate(date: string, side: Side)}
	<div
		class="beside"
		class:previous-date={side === 'previous'}
		class:next-date={side === 'next'}
		style:top="{scrollY}px"
		aria-hidden="true"
	>
		<span class="link-tap week">‹ Week of {weekLabel(date)}</span>
		<div class="title">
			<h1>{formatDateLabel(date, { today: data.today, weekday: 'long' })}</h1>
			{#if date === data.today}<span class="badge today">Today</span>{/if}
		</div>
	</div>
{/snippet}

<!-- A swipe anywhere on the date's page opens the next or previous date (MEA-314, MEA-318). It
     stands in for ‹ Week of and tapping a day there, so it's no control of its own. -->
<div class="slider" role="presentation" ontouchstart={slide.start}>
	<div class="track" class:loading bind:this={slide.track} style:transform={slide.transform}>
		<!-- Rebuilt for each date, so nothing typed for one date shows up on another. -->
		{#key data.date}
			<a class="link-tap week" href="/menu?week={weekStart(data.date)}">‹ Week of {weekLabel(data.date)}</a>

			<!-- The date is plain text. On a planned date, Move at the end of its row, after any Today,
			     opens Move to another date (2.2.2; design 7, Dinner; MEA-303). -->
			<div class="title">
				<h1 tabindex="-1" bind:this={title}>{dateLabel}</h1>
				{#if data.date === data.today}<span class="badge today">Today</span>{/if}
				{#if dinners.length > 0}
					<button
						type="button"
						class="quiet move"
						aria-label="Move to another date"
						onclick={() => mover?.show()}
					>
						<svg viewBox="0 0 24 24" aria-hidden="true">
							<rect x="3" y="5" width="18" height="16" rx="2" />
							<path d="M3 10h18M8 3v4M16 3v4" />
						</svg>
						Move
					</button>
				{/if}
			</div>

			{#if problems.length > 0 || moved.length > 0}
				<div class="error notice" role="alert" tabindex="-1" bind:this={noticeElement}>
					{#each problems as message (message)}
						<p>{message}</p>
					{/each}
					<!-- What was typed for a dinner someone moved goes with Open, until then (MEA-256). -->
					{#each moved as group (group.date)}
						{@const to = formatDateLabel(group.date, { today: data.today })}
						{@const several = group.drafts.length > 1}
						<p>
							Someone moved {several ? 'these dinners' : 'this dinner'} to {to}. What you typed goes
							with {several ? 'them' : 'it'}.
						</p>
						<button type="button" onclick={() => openMoved(group)}>Open {to}</button>
					{/each}
				</div>
			{/if}

			{#if dinners.length === 0}
				<p class="muted unplanned" tabindex="-1" bind:this={unplanned}>Not planned yet.</p>
			{/if}

			{#each slots as slot (slot.key)}
				<DinnerEditor
					dinner={slot.dinner}
					editing={slot.editing}
					draft={slot.draft}
					{labeled}
					suggestions={data.dishes}
					partyLists={data.partyLists}
					today={data.today}
					onlost={showNotice}
					{send}
					oncleared={cleared}
					bind:this={editors[slot.key]}
				/>
			{/each}

			{#if data.swap?.names}<p role="status">{data.swap.names} moved to {formatDateLabel(data.swap.from, { today: data.today })}.</p>{/if}
			{#if dinners.length > 0 && dinners.length < MAX_DINNERS}
				<div class="add">
					<AddDinner count={dinners.length} {send} onadded={added} />
				</div>
			{:else if dinners.length >= MAX_DINNERS}
				<p class="muted">This day already has {MAX_DINNERS} dinners. Clear one to add another.</p>
			{/if}

			<DayRequests
				requests={data.requests}
				{dinners}
				dishes={data.dishes}
				{send}
				onadded={requestAdded}
			/>

			{#if dinners[0]}
				<MoveDinner
					date={data.date}
					today={data.today}
					count={dinners.length}
					dinnerId={dinners[0].id}
					{canLeave}
					{keepAsking}
					onlost={showNotice}
					{send}
					bind:this={mover}
				/>
			{/if}
		{/key}
		{#if slide.moving}
			{#if isDate(previous)}{@render besideDate(previous, 'previous')}{/if}
			{#if isDate(next)}{@render besideDate(next, 'next')}{/if}
		{/if}
	</div>
</div>

<style>
	/* What a swipe moves shows out to the page's edges, past its 1rem padding, and nothing past
	   them shows or scrolls the page sideways (MEA-318). Up and down, nothing's cut off. */
	.slider {
		margin-inline: -1rem;
		padding-inline: 1rem;
		overflow-x: clip;
	}

	.track {
		position: relative;
	}

	/* A date a swipe opens, on its way (MEA-318). */
	.track.loading {
		opacity: 0.6;
	}

	/* A date over on either side, 2rem away: the page's padding on both sides, as on a page of its
	   own. */
	.beside {
		position: absolute;
		width: 100%;
	}

	.previous-date {
		right: calc(100% + 2rem);
	}

	.next-date {
		left: calc(100% + 2rem);
	}

	.week {
		font-weight: 700;
	}

	/* As the page's ‹ Week of link looks. */
	.beside .week {
		color: var(--accent);
		text-decoration: underline;
	}

	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 0.75rem;
		margin-bottom: 0.5rem;
	}

	/* At least as tall as Move, which is never taller than the date, so Move doesn't change where
	   the date sits. The date beside a swipe has no Move, and its date opens just where that one
	   stopped, also when Move goes under the date on a narrow phone (MEA-303). */
	.title h1 {
		display: flex;
		align-items: center;
		min-height: var(--tap);
		margin: 0;
	}

	/* At the end of the date's row, or of the next row when it doesn't fit beside the date. */
	.move {
		margin-left: auto;
		padding-block: 0;
	}

	.move svg {
		flex: none;
		width: 1.1em;
		height: 1.1em;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.today {
		color: var(--accent);
	}

	/* It can name a dish, and a long name without spaces still wraps. */
	.notice {
		display: grid;
		justify-items: start;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
		overflow-wrap: anywhere;
	}

	.notice p {
		margin: 0;
	}

	.unplanned {
		margin-bottom: 0.5rem;
	}

	.add {
		display: grid;
		margin-top: 1.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--border);
	}
</style>
