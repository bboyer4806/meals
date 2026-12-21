<script module lang="ts">
	import type { Editing } from '../dinner-draft.ts';
	import type { Dinner } from '../server/data/dinners.ts';
	import type { TypedFields } from './DinnerDetails.svelte';
	export type { Editing } from '../dinner-draft.ts';

	/**
	 * What's typed in a dinner's forms and not saved: the details, as typed, and a name in the dish
	 * field not added (MEA-202, MEA-240).
	 */
	export type Typing = { fields: TypedFields; dishName: string | null };
</script>

<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { tick } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { finishedElsewhere, reloadDinner, stillShowing } from '../dinner-changes.ts';
	import {
		DINNER_TYPES,
		DINNER_TYPE_LABELS,
		NO_DISHES,
		hasDishes,
		type DinnerType,
		type Unkept
	} from '../menu.ts';
	import { MAX_SERVINGS } from '../recipe-view.ts';
	import AddToPartyList from './AddToPartyList.svelte';
	import ConfirmSheet from './ConfirmSheet.svelte';
	import CopyDinner from './CopyDinner.svelte';
	import DinnerDetails from './DinnerDetails.svelte';
	import DinnerDishes, { notAdded } from './DinnerDishes.svelte';
	import Sheet from './Sheet.svelte';

	// One dinner on a date's page (design 7, Dinner; 6.9): its type, dishes, servings or
	// restaurant, and note, Copy a dinner, and More actions with Add to party list and Clear. Each
	// of a date's dinners has its own, and a change to one never changes another. Its forms send
	// the dinner's id, so they act on this dinner only.
	let {
		dinner,
		editing,
		draft,
		labeled,
		suggestions,
		partyLists,
		today,
		onlost,
		send,
		oncleared
	}: {
		/** The dinner as it is now, or null on a date with no dinner. */
		dinner: Dinner | null;
		/** What the details form is for. */
		editing: Editing;
		draft: import('../dinner-draft.ts').DinnerDraft;
		/** Whether the date has more than one dinner, so each has a label (6.9). */
		labeled: boolean;
		suggestions: { id: number; name: string; timesAdded: number }[];
		/** The household's party lists, by name, for Add to party list (6.15). */
		partyLists: { id: number; name: string }[];
		today: string;
		/** Shows a failure on the page, once the part of this dinner it belonged to is gone. */
		onlost: (message: string) => void;
		/** Sends one of the page's own changes, so the reload after it keeps what's typed. */
		send: (submit: SubmitFunction) => SubmitFunction;
		/** After this dinner is cleared. */
		oncleared: () => void;
	} = $props();

	const uid = $props.id();
	const dishCount = $derived(dinner?.dishes.length ?? 0);
	let heading = $state<HTMLElement>();
	let details = $state<ReturnType<typeof DinnerDetails>>();
	let dishEditor = $state<ReturnType<typeof DinnerDishes>>();

	// The servings field's value, saved or not, so a dish opens at what the person sees (design 7).
	// One that can't be saved opens it at the saved servings.
	const shownServings = $derived(draft.fields.servings);
	const linkServings = $derived(
		shownServings !== null &&
			Number.isInteger(shownServings) &&
			shownServings >= 1 &&
			shownServings <= MAX_SERVINGS
			? shownServings
			: dinner?.servings
	);

	/** Whether there's a dish section: no dinner yet, or one of a type with dishes. */
	function withDishes(shown: Dinner | null): boolean {
		return shown === null || hasDishes(shown.type);
	}

	export function focus(): void {
		heading?.focus();
	}

	/** Whether something typed in the servings, note or label would be lost. */
	export function hasUnsaved(): boolean {
		return details?.hasUnsaved() ?? false;
	}

	/** Whether what's typed here is what another dinner already has saved. */
	export function matches(other: Dinner): boolean {
		return details?.matches(other) ?? false;
	}

	/** What the page says when the dish field goes with a name still in it, or null. */
	export function nameLost(): string | null {
		return dishEditor?.nameLost() ?? null;
	}

	/**
	 * What's typed here and not saved, or null when there's nothing, which the date's page keeps
	 * for when it loads again (design 7, Dinner; MEA-202, MEA-240, MEA-256).
	 */
	export function typing(): Typing | null {
		const fields = details?.typedFields() ?? {};
		const dishName = dishEditor?.keptName() ?? null;
		return Object.keys(fields).length === 0 && dishName === null ? null : { fields, dishName };
	}

	/**
	 * Puts back what was typed and not saved. A dish name comes back while the dinner's type has
	 * dishes; otherwise this returns what the page says about it, so it can be copied, or null.
	 */
	export function restore({ fields, dishName }: Typing): string | null {
		details?.restoreTyped(fields);
		if (dishName === null) return null;
		if (!dishEditor) return notAdded(dishName, NO_DISHES);
		dishEditor.putBackName(dishName);
		return null;
	}

	/** Empties the dish field, when the name in it goes with the dinner it was typed for. */
	export function dropName(): void {
		dishEditor?.dropName();
	}

	/**
	 * What leaving would lose here, a dish name not added included, which the person hasn't agreed
	 * to lose, or null. The page asks about it once for all the date's dinners (MEA-126).
	 */
	export function losing(): Unkept | null {
		return details?.losing() ?? null;
	}

	/** The person agreed to lose what's typed here, so going on with it doesn't ask again. */
	export function agreeToLose(): void {
		details?.agreeToLose();
	}

	/** Takes back agreeToLose when what it was for didn't happen. */
	export function keepAsking(): void {
		details?.keepAsking();
	}

	/** The person is going elsewhere, so a save on its way leaves them there. */
	export function leaving(): void {
		details?.leaving();
	}

	/** Shows the saved dinner again in the details form, dropping what was typed. */
	export function reset(): void {
		details?.reset();
	}

	/** Adds a request's note to the end of a note typed here and not saved (6.12). */
	export function addNote(added: string): void {
		details?.addNote(added);
	}

	/** "Tacos", "Tacos and Rice", "Tacos, Rice and Salad". */
	function listNames(names: string[]): string {
		if (names.length <= 1) return names.join('');
		return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
	}

	// The type. Eating out and Leftovers have no dishes, so switching to them asks first when
	// there are some (2.3).

	let typeError = $state('');
	// The type on its way. It shows as picked, and the other types can't be tapped until it's
	// saved, so a second tap on a slow connection isn't dropped without a word (design 7, Dinner;
	// MEA-145).
	let savingType = $state<DinnerType | null>(null);
	let switchTo = $state<DinnerType>('eat_out');
	let switchOpen = $state(false);
	let typesForm = $state<HTMLFormElement>();

	function askSwitch(type: DinnerType) {
		switchTo = type;
		typeError = '';
		switchOpen = true;
	}

	const submitType: SubmitFunction = ({ cancel, formData, formElement }) => {
		// A type's button, or the switch sheet, sends one of DINNER_TYPES.
		const type = formData.get('type') as DinnerType;
		if (savingType !== null || type === dinner?.type) return cancel();
		savingType = type;
		typeError = '';
		const hadFocus = formElement.contains(document.activeElement);
		const showing = stillShowing();
		return async ({ result, update }) => {
			try {
				// Once another page shows, the answer leaves it as the person has it (MEA-323).
				if (await finishedElsewhere(result, showing)) return;
				switchOpen = false;
				if (result.type === 'failure') {
					typeError = failureMessage(result.data);
					// Shows any dishes someone added, so the next tap asks, or the dinner someone
					// put on this date.
					await reloadDinner();
				} else {
					// Landing on the action's address would take someone who left the page
					// meanwhile back to it. They stay where they went (design 7, Dinner; MEA-315).
					await update({ navigate: false, reset: false });
				}
			} finally {
				savingType = null;
			}
			// SvelteKit moves focus to the top of the page after a form succeeds, and the sheet
			// closes, so the type that was picked takes it back.
			if (!hadFocus) return;
			await tick();
			typesForm?.querySelector<HTMLButtonElement>(`button[value="${type}"]`)?.focus();
		};
	};

	// Clearing removes the actions it was among, so the page moves focus. The form drops what was
	// typed for the cleared dinner. Once another date's page shows, after a swipe, Back or Forward,
	// the answer leaves it as the person has it: no message, and focus stays (MEA-319, MEA-323).
	const submitClear: SubmitFunction = () => {
		const showing = stillShowing();
		return async ({ result, update }) => {
			if (await finishedElsewhere(result, showing)) return;
			if (result.type === 'failure') {
				// Someone put another dinner on this date meanwhile, so this one isn't cleared, and
				// the page shows that dinner under the message. update() would show the message on
				// the page someone who left meanwhile went to.
				await reloadDinner();
				if (showing()) onlost(failureMessage(result.data));
				return;
			}
			// As with the type, someone who left the page meanwhile stays where they went.
			await update({ navigate: false, reset: false });
			if (result.type !== 'success' || !showing()) return;
			await tick();
			details?.reset();
			oncleared();
		};
	};

	// More actions (design 7, Dinner; MEA-303): a dropdown with Add to party list, on a dinner with
	// dishes, then Clear, each opening its sheet for this dinner. As the header's More does, it
	// closes on a tap outside it or Escape, and also when another dropdown opens, on More actions
	// again, or when an action is picked.
	let actions = $state<HTMLDetailsElement>();
	let actionsButton = $state<HTMLElement>();
	let actionsMenu = $state<HTMLElement>();
	let partyList = $state<ReturnType<typeof AddToPartyList>>();
	let clearOpen = $state(false);

	/** Closes More actions. Focus in it goes back to More actions, as in the header's More. */
	function closeActions(): void {
		if (!actions?.open) return;
		if (actions.contains(document.activeElement)) actionsButton?.focus();
		actions.open = false;
	}

	/**
	 * Closes More actions and opens the picked action's sheet. Focus goes to More actions first,
	 * since the action is hidden once More actions closes, so closing the sheet gives it back there.
	 */
	function pick(openSheet: () => void): void {
		actionsButton?.focus();
		closeActions();
		openSheet();
	}

	/**
	 * As a dropdown on the page opens: this one shows its dropdown, scrolling just far enough to
	 * clear the tab bar, and another one, such as another dinner's More actions or the header's
	 * More, closes this one. Seen as each opens rather than from its toggle event, which the
	 * browser sends later, at times after the next key press, when an earlier dropdown's event would
	 * close the one opened since (MEA-326).
	 */
	function watchDropdowns(details: HTMLDetailsElement) {
		const observer = new MutationObserver((changes) => {
			for (const { target } of changes) {
				if (!(target instanceof HTMLDetailsElement) || !target.open) continue;
				if (target === details) actionsMenu?.scrollIntoView({ block: 'nearest' });
				else closeActions();
			}
		});
		observer.observe(document, { subtree: true, attributeFilter: ['open'] });
		return () => observer.disconnect();
	}
</script>

<!-- Which dinner this is, so a change meant for it isn't made to another one. -->
{#snippet shownDinner()}
	{#if dinner}<input type="hidden" name="dinnerId" value={dinner.id} />{/if}
{/snippet}

<!-- Any form sent, as the person goes on, takes the last failure's message away. A tap outside More
     actions or Escape closes it (MEA-303). -->
<svelte:document
	onsubmit={() => (typeError = '')}
	onpointerdown={(event) => {
		if (!actions?.contains(event.target as Node)) closeActions();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape') closeActions();
	}}
/>

<section class="dinner" class:labeled aria-labelledby={labeled ? `${uid}-heading` : undefined}>
	{#if labeled}
		<h2 id="{uid}-heading" class="label" tabindex="-1" bind:this={heading}>{dinner?.label}</h2>
	{/if}

	<form
		class="types"
		method="POST"
		action="?/type"
		use:enhance={send(submitType)}
		aria-label="Type"
		bind:this={typesForm}
	>
		{@render shownDinner()}
		{#each DINNER_TYPES as type (type)}
			<button
				name="type"
				value={type}
				aria-pressed={(savingType ?? editing.type) === type}
				aria-busy={savingType === type}
				disabled={savingType !== null && savingType !== type}
				onclick={(event) => {
					if (dishCount > 0 && !hasDishes(type)) {
						event.preventDefault();
						askSwitch(type);
					}
				}}>{DINNER_TYPE_LABELS[type]}</button
			>
		{/each}
	</form>
	{#if typeError}<p class="error" role="alert">{typeError}</p>{/if}

	{#if withDishes(dinner)}
		<DinnerDishes
			bind:name={draft.dishName}
			{labeled}
			{dinner}
			{suggestions}
			servings={linkServings}
			{onlost}
			{send}
			bind:this={dishEditor}
		/>
	{/if}

	<DinnerDetails
		dinner={editing}
		{labeled}
		typedDish={dishEditor?.typedName() ?? ''}
		{send}
		{draft}
		bind:this={details}
	/>

	<div class="actions">
		<CopyDinner dinnerId={dinner?.id} {dishCount} {today} {send} />
		{#if dinner}
			<details class="more" bind:this={actions} {@attach watchDropdowns}>
				<summary class="button" bind:this={actionsButton}>More actions</summary>
				<div class="menu" role="group" aria-label="More actions" bind:this={actionsMenu}>
					<!-- Only Cooking at home and Bringing a dish have dishes (6.9). -->
					{#if dishCount > 0}
						<button type="button" onclick={() => pick(() => partyList?.show())}>
							Add to party list
						</button>
					{/if}
					<button type="button" class="danger" onclick={() => pick(() => (clearOpen = true))}>
						Clear
					</button>
				</div>
			</details>
			<!-- Its sheet and its message stay out of the dropdown, which hides what's in it. -->
			{#if dishCount > 0}
				<AddToPartyList {dinner} {partyLists} opener={actionsButton} {onlost} bind:this={partyList} />
			{/if}
		{/if}
	</div>

	{#if dinner}
		<form method="POST" action="?/clear" use:enhance={send(submitClear)}>
			{@render shownDinner()}
			<ConfirmSheet
				bind:open={clearOpen}
				title={labeled ? `Clear ${dinner.label}?` : 'Clear'}
				message={labeled
					? `Clear ${dinner.label}? Its dishes stay in your recipes.`
					: 'Clear this dinner? The date goes back to not planned. Its dishes stay in your recipes.'}
				confirmLabel="Clear"
			/>
		</form>
	{/if}
</section>

<Sheet bind:open={switchOpen} title="Switch to {DINNER_TYPE_LABELS[switchTo]}?">
	<p>
		{DINNER_TYPE_LABELS[switchTo]} has no dishes, so this takes
		{listNames(dinner?.dishes.map((dish) => dish.name) ?? [])} off this dinner. They stay in your
		recipes.
	</p>
	<form method="POST" action="?/type" use:enhance={send(submitType)}>
		{@render shownDinner()}
		<input type="hidden" name="type" value={switchTo} />
		<input type="hidden" name="removeDishes" value="1" />
		<div class="row">
			<button class="primary">Switch to {DINNER_TYPE_LABELS[switchTo]}</button>
			<button type="button" onclick={() => (switchOpen = false)}>Cancel</button>
		</div>
	</form>
</Sheet>

<style>
	/* A long label without spaces still wraps. */
	.label {
		margin: 0 0 0.5rem;
		overflow-wrap: anywhere;
	}

	/* Each of a date's dinners is set apart from the next. Each dinner's switch sheet comes after
	   its section, so the next dinner is a later sibling, not the adjacent one. */
	.labeled ~ :global(.dinner.labeled) {
		margin-top: 1.5rem;
		padding-top: 1rem;
		border-top: 2px solid var(--border);
	}

	/* Two by two on a phone, from 320 px to 440 px wide, and one row on a wider screen. A smaller
	   minimum would put three in a row on a 440 px phone (MEA-152). */
	.types {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
		gap: 0.5rem;
		margin-bottom: 1rem;
	}

	.types button {
		padding-inline: 0.5rem;
	}

	/* Filled in, not only colored, so the current type doesn't rely on color alone. */
	.types button[aria-pressed='true'] {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--on-accent);
	}

	/* A Windows contrast theme puts its own colors in place of the page's and its background behind
	   text, which would leave every type looking the same. So the current type keeps these, the
	   theme's own colors for something selected and for a focus ring (design 8; MEA-229). */
	@media (forced-colors: active) {
		.types button[aria-pressed='true'] {
			forced-color-adjust: none;
			background: SelectedItem;
			border-color: SelectedItem;
			color: SelectedItemText;
			outline-color: Highlight;
		}
	}

	/* Copy a dinner and More actions side by side, also on a 320 px phone, with Add to party
	   list's message under them. A date with no dinner has Copy a dinner alone, across the row
	   (MEA-303). */
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
		gap: 0.5rem;
	}

	.actions > :global(button),
	.more summary {
		padding-inline: 0.5rem;
	}

	.more {
		position: relative;
	}

	/* A button like Copy a dinner, as the header's More is. */
	.more summary {
		display: flex;
		list-style: none;
	}

	.more summary::-webkit-details-marker {
		display: none;
	}

	/* Under More actions, ending at its right edge, over what's below it, as the header's More
	   menu is. Like the rest of the page, it's under the header, the tab bar and the feedback
	   button. */
	.menu {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		z-index: 10;
		min-width: 12rem;
		display: flex;
		flex-direction: column;
		padding: 0.5rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.menu button {
		justify-content: flex-start;
		padding: 0 0.75rem;
		border: none;
		border-radius: 8px;
		background: none;
		font-weight: 600;
		text-align: start;
	}

	.menu button:hover {
		background: var(--surface-sunk);
	}
</style>
