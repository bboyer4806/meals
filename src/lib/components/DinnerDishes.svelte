<script module lang="ts">
	import { normalizeName } from '../text.ts';

	/** "Garlic bread wasn't added. Switch to ...", shown on the page once the field is gone. */
	export function notAdded(dishName: string, message: string): string {
		const named = normalizeName(dishName);
		const reason = /[.!?]$/.test(message) ? message : `${message}.`;
		return named === '' ? reason : `${named} wasn't added. ${reason}`;
	}
</script>

<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance, type ActionResult, type SubmitFunction } from '$app/forms';
	import { finishedElsewhere, reloadDinner, stillShowing } from '../dinner-changes.ts';
	import { DISH_ROLES, DISH_ROLE_LABELS, NO_DISHES, defaultRole, type DishRole } from '../menu.ts';
	import type { Dinner } from '../server/data/dinners.ts';
	import ItemInput from './ItemInput.svelte';
	import ItemThumb from './ItemThumb.svelte';
	import Sheet from './Sheet.svelte';

	// A dinner's dishes (design 7, Dinner; 6.9). Each links to its recipe at the dinner's servings,
	// with its recipe photo's thumbnail when it has one (MEA-269), and has its role and Remove. A
	// dish is added by name with the role shown: Main for the first, Side after. An existing one is
	// added as soon as it is picked, as is the suggestion to add a new dish (MEA-197). Adding
	// one to a date with no dinner plans it as Cooking at home. The forms post to the dinner page's
	// actions, with the dinner's id.
	let {
		dinner,
		suggestions,
		name = $bindable(''),
		labeled,
		servings,
		onlost,
		send
	}: {
		dinner: Dinner | null;
		labeled: boolean;
		name: string;
		/** Active dishes, most used first. */
		suggestions: { id: number; name: string; timesAdded: number }[];
		/** The servings on screen, saved or not, which each recipe opens at. */
		servings: number | undefined;
		/**
		 * Shows a failure on the page instead, when the reload after it took these dishes off the
		 * page (someone switched the dinner to a type without dishes meanwhile).
		 */
		onlost: (message: string) => void;
		/**
		 * Sends one of the page's own changes. A dish added to a date with no dinner plans it, and
		 * the page keeps what's typed in its note and servings.
		 */
		send: (submit: SubmitFunction) => SubmitFunction;
	} = $props();

	type Archived = { dishId: number; name: string; role: DishRole };

	const uid = $props.id();
	const dishes = $derived(dinner?.dishes ?? []);

	function failureIn(result: ActionResult, gone: string): string | null {
		if (result.type === 'failure') {
			return failureMessage(result.data);
		}
		// Someone else took the dish off, or cleared or moved the dinner.
		if (result.type === 'error' && result.status === 404) return gone;
		return null;
	}

	// Set once these dishes are off the page.
	let removed = false;
	onDestroy(() => (removed = true));

	/**
	 * After a failure, shows the dinner as it is now. When that takes these dishes off the page,
	 * the message would go with them, so the page shows it. Another date's page, after a swipe,
	 * Back or Forward, gets no message (MEA-319). True while they're still here.
	 */
	async function reload(message: string, showing: () => boolean): Promise<boolean> {
		await reloadDinner();
		if (!showing()) return false;
		if (removed) onlost(message);
		return !removed;
	}

	function roleId(dishId: number) {
		return `${uid}-role-${dishId}`;
	}

	function removeId(dishId: number) {
		return `${uid}-remove-${dishId}`;
	}

	// A dish's role and Remove. Their errors show on the dish, or above the list if it's gone.

	const GONE = 'That dish is no longer on this dinner.';
	let rowError = $state<{ dishId: number; message: string } | null>(null);
	// Dishes with a request on its way, so a double tap doesn't send a second one.
	const busy = new SvelteSet<number>();

	const lostError = $derived(
		rowError !== null && !dishes.some((dish) => dish.dishId === rowError?.dishId)
			? rowError.message
			: null
	);

	/**
	 * Sends the change, then shows the dinner as it is now, even when it didn't go through. True
	 * while the dishes are still on the page.
	 */
	async function finishRow(
		dishId: number,
		result: ActionResult,
		update: (options: { navigate: boolean; reset: boolean }) => Promise<void>,
		showing: () => boolean
	): Promise<boolean> {
		try {
			// Once another page shows, the answer leaves it as the person has it (MEA-323).
			if (await finishedElsewhere(result, showing)) return false;
			const message = failureIn(result, GONE);
			if (message !== null) {
				rowError = { dishId, message };
				return await reload(message, showing);
			}
			rowError = null;
			// Landing on the action's address would take someone who left the page meanwhile back
			// to it. They stay where they went (design 7, Dinner; MEA-315).
			await update({ navigate: false, reset: false });
		} finally {
			busy.delete(dishId);
		}
		await tick();
		return !removed;
	}

	/**
	 * Gives focus back to a dish's role or Remove after a change to it. When someone else took
	 * the dish off meanwhile, the dish now in its place takes it, or the one before, or the dish
	 * field.
	 */
	function focusRow(dishId: number, index: number, control: 'role' | 'remove') {
		const still = dishes.find((dish) => dish.dishId === dishId);
		const next = still ?? dishes[Math.min(index, dishes.length - 1)];
		const id = next && (control === 'role' ? roleId(next.dishId) : removeId(next.dishId));
		const target = id ? document.getElementById(id) : nameInput();
		target?.focus();
	}

	const roleTimers = new Map<number, ReturnType<typeof setTimeout>>();
	onDestroy(() => { for (const timer of roleTimers.values()) clearTimeout(timer); });

	function scheduleRole(id: number, select: HTMLSelectElement) {
		clearTimeout(roleTimers.get(id));
		roleTimers.set(id, setTimeout(() => {
			roleTimers.delete(id);
			if (select.isConnected) select.form?.requestSubmit();
		}, 500));
	}

	function roleSubmit(dishId: number): SubmitFunction {
		return ({ cancel, formElement }) => {
			if (busy.has(dishId)) return cancel();
			busy.add(dishId);
			const showing = stillShowing();
			const select = formElement.querySelector('select');
			const hadFocus = select !== null && select === document.activeElement;
			const index = dishes.findIndex((dish) => dish.dishId === dishId);
			return async ({ result, update }) => {
				if (!(await finishRow(dishId, result, update, showing))) return;
				const dish = dishes.find((candidate) => candidate.dishId === dishId);
				// The saved role, also when the change didn't go through.
				if (select && dish) select.value = dish.role;
				// The list is in role order, and moving the row can drop focus.
				if (hadFocus) focusRow(dishId, index, 'role');
			};
		};
	}

	function removeSubmit(dishId: number): SubmitFunction {
		return ({ cancel, formElement }) => {
			if (busy.has(dishId)) return cancel();
			busy.add(dishId);
			const showing = stillShowing();
			const hadFocus = formElement.contains(document.activeElement);
			const index = dishes.findIndex((dish) => dish.dishId === dishId);
			return async ({ result, update }) => {
				if (!(await finishRow(dishId, result, update, showing))) return;
				if (hadFocus) focusRow(dishId, index, 'remove');
			};
		};
	}

	// Adding a dish

	// Main for the first dish and Side after (6.9). The person's pick stays, also when the page
	// reloads, until a dish is added or the number of dishes changes.
	const dishCount = $derived(dishes.length);
	let role = $state<DishRole>(untrack(() => defaultRole(dishCount)));
	$effect(() => {
		role = defaultRole(dishCount);
	});
	let adding = $state(false);
	let addError = $state('');
	let addForm: HTMLFormElement;
	let nameField: HTMLElement;

	function nameInput(): HTMLInputElement | null {
		return nameField.querySelector('input');
	}

	/**
	 * After a dish is added, the next one's role starts over, and the field is cleared if it still
	 * holds what was added; someone may have started the next one.
	 */
	let announcement = $state('');

	function added(sent: string) {
		// Off the page by the time the add finished, as when the person left it meanwhile, so
		// there's nothing left to announce, clear or focus (MEA-231).
		if (removed) return;
		announcement = `Added ${normalizeName(sent)}.`;
		role = defaultRole(dishes.length);
		if (name === sent) name = '';
		nameInput()?.focus();
	}

	/**
	 * What the page says when someone else switched the dinner to a type without dishes and these
	 * dishes go off the page with a name still in the field; null when the field is empty.
	 */
	export function nameLost(): string | null {
		return normalizeName(name) === '' ? null : notAdded(name, NO_DISHES);
	}

	let archived = $state<Archived | null>(null);
	let restoreOpen = $state(false);
	let restoreError = $state('');
	let restoring = $state(false);
	let restoreSent = '';

	/**
	 * The name in the field as it would be added, which leaving would drop, so leaving asks about
	 * it (MEA-127); empty when there's none, or while it's on its way to the dinner.
	 */
	export function typedName(): string {
		return adding || restoring ? '' : normalizeName(name);
	}

	/**
	 * The name in the field as typed, while leaving would ask about it, or null. The page keeps it
	 * for when it loads again or Back or Forward returns to it; the role beside it isn't kept
	 * (design 7, Dinner; MEA-240).
	 */
	export function keptName(): string | null {
		return typedName() === '' ? null : name;
	}

	/** Puts back a name that was typed and not added. */
	export function putBackName(kept: string): void {
		name = kept;
	}

	/** Empties the field, when the name in it goes with the dinner it was typed for (MEA-256). */
	export function dropName(): void {
		name = '';
	}

	function archivedIn(data: unknown): Archived | null {
		return (data as { archived?: Archived | null } | undefined)?.archived ?? null;
	}

	const submitAdd: SubmitFunction = ({ cancel }) => {
		if (adding) return cancel();
		adding = true;
		announcement = '';
		addError = '';
		const sent = name;
		const showing = stillShowing();
		return async ({ result, update }) => {
			try {
				if (await finishedElsewhere(result, showing)) return;
				const message = failureIn(result, GONE);
				if (message !== null) {
					addError = message;
					// Someone may have switched the type or added the dish meanwhile.
					await reload(notAdded(sent, message), showing);
					return;
				}
				const offer = result.type === 'success' ? archivedIn(result.data) : null;
				if (offer) {
					// Nothing changed, so there's nothing to reload, and focus stays where it was
					// for when the sheet closes.
					archived = offer;
					restoreSent = sent;
					restoreError = '';
					restoreOpen = true;
					return;
				}
				// Landing on the action's address would take someone who left the page meanwhile
				// back to it. They stay where they went (design 7, Dinner; MEA-231).
				await update({ navigate: false, reset: false });
				if (result.type === 'success') added(sent);
			} finally {
				adding = false;
			}
		};
	};

	const submitRestore: SubmitFunction = ({ cancel }) => {
		if (restoring) return cancel();
		restoring = true;
		restoreError = '';
		const sentName = archived?.name ?? '';
		const showing = stillShowing();
		return async ({ result, update }) => {
			try {
				if (await finishedElsewhere(result, showing)) return;
				const message = failureIn(result, 'That dish is no longer in your recipes.');
				if (message !== null) {
					restoreError = message;
					await reload(notAdded(sentName, message), showing);
					return;
				}
				// As with an add, someone who left the page meanwhile stays where they went.
				await update({ navigate: false, reset: false });
				if (result.type === 'success') {
					restoreOpen = false;
					// Once the sheet has closed and given focus back.
					await tick();
					added(restoreSent);
				}
			} finally {
				restoring = false;
			}
		};
	};
</script>

<!-- Which dinner the dishes are on, so a change meant for it isn't made to another one. -->
{#snippet shownDinner()}
	{#if dinner}<input type="hidden" name="dinnerId" value={dinner.id} />{/if}
{/snippet}

<section class="card" aria-labelledby="{uid}-heading">
	<svelte:element this={labeled ? 'h3' : 'h2'} class="heading" id="{uid}-heading">Dishes</svelte:element>
	<p class="visually-hidden" aria-live="polite">{announcement}</p>
	{#if lostError}<p class="error" role="alert">{lostError}</p>{/if}

	{#if dishes.length > 0}
		<ul class="list dishes">
			{#each dishes as dish (dish.dishId)}
				<li class="dish">
					<span class="name">
						<a class="link-tap" href="/recipes/{dish.dishId}?servings={servings}">
							<!-- A dish without a photo shows none, not the items' empty square (MEA-313). -->
							{#if dish.photoKey}<ItemThumb photoKey={dish.photoKey} size={40} />{/if}
							<span>{dish.name}</span>
						</a>
						{#if dish.archived}<span class="badge">Archived</span>{/if}
					</span>
					<div class="controls">
						<form method="POST" action="?/role" use:enhance={send(roleSubmit(dish.dishId))}>
							<input type="hidden" name="dishId" value={dish.dishId} />
							{@render shownDinner()}
							<label class="visually-hidden" for={roleId(dish.dishId)}>
								Role for {dish.name}
							</label>
							<select
								id={roleId(dish.dishId)}
								name="role"
								value={dish.role}
								disabled={busy.has(dish.dishId)}
								onchange={(event) => scheduleRole(dish.dishId, event.currentTarget)}
							>
								{#each DISH_ROLES as option (option)}
									<option value={option}>{DISH_ROLE_LABELS[option]}</option>
								{/each}
							</select>
						</form>
						<form method="POST" action="?/removeDish" use:enhance={send(removeSubmit(dish.dishId))}>
							<input type="hidden" name="dishId" value={dish.dishId} />
							{@render shownDinner()}
							<button id={removeId(dish.dishId)} class="remove" aria-label="Remove {dish.name}">
								✕
							</button>
						</form>
					</div>
					{#if rowError?.dishId === dish.dishId}
						<p class="error row-error" role="alert">{rowError.message}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No dishes yet.</p>
	{/if}

	<form
		class="add"
		method="POST"
		action="?/addDish"
		use:enhance={send(submitAdd)}
		bind:this={addForm}
	>
		{@render shownDinner()}
		<label for="{uid}-name">Add a dish</label>
		<div bind:this={nameField}>
			<!-- A dish picked from the suggestions is added right away with the role shown, which
			     sits with Add between the field and the suggestions, so they never cover Add or
			     move it as they come and go (MEA-56). As they open, the page scrolls if it must
			     to show them above the tab bar (MEA-238), or above a phone's keyboard, also as it
			     opens, closes or changes size, in the room it leaves (MEA-265; design 7, Dinner). -->
			<ItemInput
				id="{uid}-name"
				name="name"
				placeholder="Search or type a new dish"
				items={suggestions}
				exclude={dishes.map((dish) => dish.dishId)}
				bind:value={name}
				noun="dish"
				onchoose={() => addForm.requestSubmit()}
				aboveTabs
			>
				<div class="row">
					<label class="visually-hidden" for="{uid}-new-role">Role</label>
					<select class="grow" id="{uid}-new-role" name="role" bind:value={role}>
						{#each DISH_ROLES as option (option)}
							<option value={option}>{DISH_ROLE_LABELS[option]}</option>
						{/each}
					</select>
					<button class="primary">Add</button>
				</div>
			</ItemInput>
		</div>
		{#if addError}<p class="error" role="alert">{addError}</p>{/if}
	</form>
</section>

<Sheet bind:open={restoreOpen} title={archived?.name ?? ''}>
	{#if archived}
		<p>{archived.name} is archived. Restore it and add it to this dinner?</p>
		<form method="POST" action="?/restoreDish" use:enhance={send(submitRestore)}>
			<input type="hidden" name="dishId" value={archived.dishId} />
			<input type="hidden" name="role" value={archived.role} />
			{@render shownDinner()}
			{#if restoreError}<p class="error" role="alert">{restoreError}</p>{/if}
			<div class="row">
				<button class="primary">Restore it and add</button>
				<button type="button" onclick={() => (restoreOpen = false)}>Cancel</button>
			</div>
		</form>
	{/if}
</Sheet>

<style>
	/* A long dish name without spaces wraps, in the list and in messages such as "<name> is
	   already on this dinner", rather than widening the page past the screen. */
	section {
		overflow-wrap: anywhere;
	}

	.heading {
		margin-bottom: 0.25rem;
	}

	.dishes {
		margin-bottom: 0.75rem;
	}

	.dish {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 0.5rem;
	}

	.list > .dish {
		padding: 0.25rem 0;
	}

	/* The name takes the rest of the row, but is never narrower than its photo and longest word,
	   since break-word, unlike the section's anywhere, doesn't break words to make it narrower.
	   Where that doesn't fit beside the role and Remove, such as beside a photo on a 320 px phone,
	   they go under it and it takes the whole row (design 7, Dinner; MEA-152). */
	.name {
		flex: 1 1 0;
		max-width: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 0.5rem;
		font-weight: 700;
		overflow-wrap: break-word;
	}

	/* A short name, such as "Pie", is still a full-size tap target. A dish's photo is part of its
	   link, left of the name, so tapping it opens the recipe too. At 40 px it's shorter than the
	   row's 44 px controls, so the row keeps its height (MEA-269). */
	.name a {
		min-width: var(--tap);
		gap: 0.5rem;
	}

	/* A word wider than the whole row, which only an unusual name has, still wraps within it: the
	   name is never wider than the row, and its text can be narrower than the word. */
	.name a > span {
		min-width: 0;
	}

	/* A dish's role and Remove stay together at the end of its row, beside its name or under it
	   (MEA-152). */
	.controls {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}

	select {
		width: auto;
	}

	.remove {
		width: var(--tap);
		padding: 0;
		border-color: transparent;
		background: none;
		color: var(--accent);
		font-size: 1.15rem;
	}

	.row-error {
		flex-basis: 100%;
		margin: 0;
	}

	.add {
		display: grid;
		gap: 0.5rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}

	.add label {
		margin: 0;
	}

	.add p {
		margin: 0;
	}
</style>
