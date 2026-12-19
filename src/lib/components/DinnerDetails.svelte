<script module lang="ts">
	/** The fields typed in a dinner's details form and not saved, as typed (MEA-202). */
	export type TypedFields = { note?: string; servings?: number; label?: string; restaurant?: string };
</script>

<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { fieldsOf, reconcileFields, type DinnerDraft } from '../dinner-draft.ts';
	import { untrack } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { reloadDinner } from '../dinner-changes.ts';
	import {
		DINNER_LABEL_MAX,
		DINNER_NOTE_MAX,
		DINNER_RESTAURANT_MAX,
		appendNote,
		hasDishes,
		hasRestaurant,
		type DinnerType,
		type Unkept
	} from '../menu.ts';
	import { MAX_SERVINGS } from '../recipe-view.ts';
	import type { Dinner } from '../server/data/dinners.ts';
	import { normalizeName } from '../text.ts';

	// A dinner's servings (types with dishes; Q28), restaurant (Eating out) and note (all types;
	// Q26), saved together, and its label on a date with more than one dinner (6.9).
	let {
		dinner,
		labeled,
		typedDish,
		send,
		draft
	}: {
		/** A saved dinner, or with no id the Cooking at home a date with no dinner shows (6.9). */
		dinner: Pick<Dinner, 'label' | 'type' | 'restaurantName' | 'note' | 'servings'> & {
			id: number | null;
		};
		/** Whether the date has more than one dinner, so this one has a label. */
		labeled: boolean;
		/**
		 * The name in the dinner's dish field as it would be added, or empty. Save doesn't add it,
		 * so leaving asks about it too (MEA-127).
		 */
		typedDish: string;
		/** Sends one of the page's own changes. */
		send: (submit: SubmitFunction) => SubmitFunction;
		draft: DinnerDraft;
	} = $props();

	const uid = $props.id();
	const withServings = $derived(hasDishes(dinner.type));
	const withRestaurant = $derived(hasRestaurant(dinner.type));

	// Eating out names where to go in its own field, so its note is for anything else.
	const NOTE_HINTS: Record<DinnerType, string> = {
		cook: 'Anything to remember',
		eat_out: 'Anything to remember',
		going: 'Where, and what to bring',
		leftovers: 'Which leftovers'
	};

	// Copied from the saved dinner, and kept in step with it while unchanged here, so a reload
	// shows someone else's change (Q11) without dropping what's being typed.
	let fields = $derived(draft.fields);
	let savedFields = $derived(draft.saved);
	$effect(() => {
		const next = fieldsOf(dinner);
		untrack(() => reconcileFields(draft, next));
	});

	/** The label as typed, as it would be stored, while it shows. */
	function typedLabel(): string {
		return labeled ? normalizeName(fields.label) : savedFields.label;
	}

	/** The restaurant as typed, as it would be stored, while it shows. */
	function typedRestaurant(): string {
		return withRestaurant ? normalizeName(fields.restaurant) : savedFields.restaurant;
	}

	/** The servings as typed, while they show. An emptied servings field has nothing to keep. */
	function typedServings(): number {
		return withServings && fields.servings !== null ? fields.servings : savedFields.servings;
	}

	// What saving would change, or null when nothing would: the note as it's stored, and the
	// servings, label and restaurant while they show.
	function unsaved(): string | null {
		const typed = [typedNote(), typedServings(), typedLabel(), typedRestaurant()];
		if (
			typed[0] === savedFields.note &&
			typed[1] === savedFields.servings &&
			typed[2] === savedFields.label &&
			typed[3] === savedFields.restaurant
		) {
			return null;
		}
		return JSON.stringify(typed);
	}

	// The date's page keeps what's typed and not saved for when the page loads again, as when a
	// phone drops the app in the background (design 7, Dinner; MEA-202, MEA-256). Only the fields
	// saving would change are kept, so a field saved by then shows what's saved.

	/** The fields typed and not saved, as typed. */
	export function typedFields(): TypedFields {
		const changed: TypedFields = {};
		if (typedNote() !== savedFields.note) changed.note = fields.note;
		if (typedServings() !== savedFields.servings) changed.servings = typedServings();
		if (typedLabel() !== savedFields.label) changed.label = fields.label;
		if (typedRestaurant() !== savedFields.restaurant) changed.restaurant = fields.restaurant;
		return changed;
	}

	/** Puts back the fields that were typed and not saved. */
	export function restoreTyped(changed: TypedFields): void {
		Object.assign(fields, changed);
	}

	// What leaving would lose, or null when nothing would: what saving would change, and the
	// dish name typed (MEA-127).
	function unkept(): string | null {
		const typed = unsaved();
		return typed === null && typedDish === '' ? null : JSON.stringify([typed, typedDish]);
	}

	// What the person agreed to lose, so going on with it doesn't ask again.
	let dropped: string | null = null;

	/**
	 * What leaving would lose here or in the dish field, which the person hasn't agreed to lose,
	 * or null. The date's page asks about it once for all its dinners (MEA-126).
	 */
	export function losing(): Unkept | null {
		const typed = unkept();
		if (typed === null || typed === dropped) return null;
		const fields = Object.keys(typedFields());
		const noteOnly = fields.length === 1 && fields[0] === 'note';
		return {
			label: labeled ? dinner.label : null,
			unsaved: fields.length === 0 ? null : noteOnly ? 'note' : 'changes',
			dish: typedDish
		};
	}

	/** The person agreed to lose what's typed here, so going on with it doesn't ask again. */
	export function agreeToLose(): void {
		dropped = unkept();
	}

	/** Takes back agreeToLose when what it was for didn't happen. */
	export function keepAsking(): void {
		dropped = null;
	}

	/** The note as typed, as it would be stored. */
	export function typedNote(): string {
		return fields.note.replace(/\r\n?/g, '\n').trim();
	}

	/** Whether what's typed here is what another dinner already has saved. */
	export function matches(other: Dinner): boolean {
		const typedServings = withServings && fields.servings !== null ? fields.servings : other.servings;
		return (
			typedNote() === (other.note ?? '') &&
			typedServings === other.servings &&
			(!labeled || typedLabel() === (other.label ?? '')) &&
			(!withRestaurant || typedRestaurant() === (other.restaurantName ?? ''))
		);
	}

	/** Shows the saved dinner again, dropping what was typed. */
	export function reset(): void {
		fields.note = dinner.note ?? '';
		fields.label = dinner.label ?? '';
		fields.restaurant = dinner.restaurantName ?? '';
		fields.servings = dinner.servings;
		savedFields.note = fields.note;
		savedFields.label = fields.label;
		savedFields.restaurant = fields.restaurant;
		savedFields.servings = dinner.servings;
		dropped = null;
		problem = '';
		status = '';
	}

	/**
	 * After a request's note went on the end of the saved note (6.12), a note typed here and not
	 * saved gets it on its end too, so Save keeps it. An unchanged note already shows it.
	 */
	export function addNote(added: string): void {
		if (fields.note === savedFields.note) return;
		fields.note = appendNote(typedNote(), added);
	}

	/**
	 * Whether something typed in this form would be lost, and the person hasn't agreed to lose it.
	 * The dish field doesn't count, since this is what Save keeps.
	 */
	export function hasUnsaved(): boolean {
		return unsaved() !== null && unkept() !== dropped;
	}

	// Set when the person goes elsewhere while a save is on its way, so the save leaves them there.
	let leftWhileBusy = false;

	/** The person is going elsewhere, so a save on its way leaves them there. */
	export function leaving(): void {
		if (busy) leftWhileBusy = true;
	}

	let busy = $state(false);
	let problem = $state('');
	let status = $state('');

	let fewerButton = $state<HTMLButtonElement>();
	let moreButton = $state<HTMLButtonElement>();

	function step(by: number) {
		const next = Math.min(MAX_SERVINGS, Math.max(1, Math.round((fields.servings ?? savedFields.servings) + by)));
		fields.servings = next;
		status = '';
		// The button that reached its limit is disabled, which would drop focus to the page.
		if (next <= 1) moreButton?.focus();
		else if (next >= MAX_SERVINGS) fewerButton?.focus();
	}

	const submit: SubmitFunction = ({ cancel, formElement }) => {
		if (busy) return cancel();
		busy = true;
		leftWhileBusy = false;
		problem = '';
		status = '';
		const sent = { ...fields };
		// SvelteKit moves focus to the top of the page after a form succeeds; Save (or the field
		// Enter was pressed in) keeps it.
		const focused = formElement.contains(document.activeElement) ? document.activeElement : null;
		return async ({ result, update }) => {
			try {
				// Servings or a note that can't be saved fail, and so does a save meant for another
				// dinner than the one now on the date. What was typed stays here for another try, with
				// the dinner as it is now.
				if (result.type === 'failure') {
					problem = failureMessage(result.data);
					await reloadDinner();
					return;
				}
				// Saved, so it goes to the week. The page doesn't reload before it leaves, so what was
				// sent is marked saved here, or leaving would ask about it. Any other redirect, such as
				// to sign in again, saved nothing, so leaving still asks.
				const saved =
					result.type === 'redirect' &&
					new URL(result.location, location.href).searchParams.has('saved');
				if (saved) {
					if (leftWhileBusy) return;
					savedFields.note = sent.note.replace(/\r\n?/g, '\n').trim();
					if (withServings && sent.servings !== null) savedFields.servings = sent.servings;
					if (labeled) savedFields.label = normalizeName(sent.label);
					if (withRestaurant) savedFields.restaurant = normalizeName(sent.restaurant);
				}
				// Once the person went elsewhere, a save that planned the date again, or an error,
				// leaves them there: update() would open this date's page again, or put the error page
				// where they went. That page reloads to show the date planned again, and stays as it
				// was after an error, since a reload needs Meals too (design 7, Dinner; 6.11; MEA-320).
				if (leftWhileBusy && result.type !== 'redirect') {
					if (result.type === 'success') await reloadDinner();
					return;
				}
				await update({ reset: false });
				// Still here after a save: more was typed meanwhile, and the person chose to stay with it.
				if (saved) status = 'Saved';
				if (result.type !== 'success') return;
				// Someone had cleared or moved the dinner, so the save planned the date again, and the
				// page stays to say so. It shows what was saved (the note trimmed), unless more was
				// typed meanwhile.
				if (fields.note === sent.note) fields.note = dinner.note ?? '';
				if (fields.servings === sent.servings) fields.servings = dinner.servings;
				if (fields.label === sent.label) fields.label = dinner.label ?? '';
				if (fields.restaurant === sent.restaurant) fields.restaurant = dinner.restaurantName ?? '';
				status =
					'Someone had cleared or moved this dinner, so it was planned again with what you saved.';
				if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
			} finally {
				busy = false;
			}
		};
	};
</script>

<form class="card" method="POST" action="?/details" use:enhance={send(submit)}>
	{#if dinner.id !== null}<input type="hidden" name="dinnerId" value={dinner.id} />{/if}
	<input type="hidden" name="type" value={dinner.type} />
	{#if labeled}
		<div class="field">
			<label for="{uid}-label">Label</label>
			<input
				id="{uid}-label"
				name="label"
				autocomplete="off"
				maxlength={DINNER_LABEL_MAX}
				placeholder="Such as Kids or Adults"
				bind:value={fields.label}
				oninput={() => (status = '')}
			/>
		</div>
	{/if}
	{#if withRestaurant}
		<div class="field">
			<label for="{uid}-restaurant">Restaurant</label>
			<input
				id="{uid}-restaurant"
				name="restaurantName"
				autocomplete="off"
				maxlength={DINNER_RESTAURANT_MAX}
				placeholder="Where to go"
				bind:value={fields.restaurant}
				oninput={() => (status = '')}
			/>
		</div>
	{/if}
	{#if withServings}
		<div class="field">
			<label for="{uid}-servings">Servings</label>
			<div class="servings">
				<button
					type="button"
					class="adjust"
					aria-label="Fewer servings"
					bind:this={fewerButton}
					disabled={fields.servings !== null && fields.servings <= 1}
					onclick={() => step(-1)}>−</button
				>
				<input
					id="{uid}-servings"
					name="servings"
					type="number"
					inputmode="numeric"
					min="1"
					max={MAX_SERVINGS}
					step="1"
					required
					bind:value={fields.servings}
					oninput={() => (status = '')}
				/>
				<button
					type="button"
					class="adjust"
					aria-label="More servings"
					bind:this={moreButton}
					disabled={fields.servings !== null && fields.servings >= MAX_SERVINGS}
					onclick={() => step(1)}>+</button
				>
			</div>
		</div>
	{/if}
	<div class="field">
		<label for="{uid}-note">Note</label>
		<textarea
			id="{uid}-note"
			name="note"
			rows="3"
			maxlength={DINNER_NOTE_MAX}
			placeholder={NOTE_HINTS[dinner.type]}
			bind:value={fields.note}
			oninput={() => (status = '')}
		></textarea>
	</div>
	{#if problem}<p class="error" role="alert">{problem}</p>{/if}
	<div class="row">
		<button class="primary">Save</button>
		<span class="muted" role="status">{status}</span>
	</div>
</form>

<style>
	.servings {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.servings input {
		width: 5rem;
		text-align: center;
	}

	.adjust {
		width: var(--tap);
		padding: 0;
		border-radius: 50%;
		font-size: 1.4rem;
		line-height: 1;
	}
</style>
