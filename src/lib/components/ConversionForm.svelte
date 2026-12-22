<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { keepFocus, oneAtATime, problemIn } from '../submit.ts';

	// Says how two of an item's units convert (design 6.20): the answer to what Items asks about the
	// item, or a conversion added in its sheet. Any part can be changed, so what's asked about pounds
	// and cups of flour can be answered as 1 cup = 4.25 oz.
	let {
		id,
		label,
		action,
		button,
		itemId,
		itemName,
		units = ['', ''],
		focusNext,
		onsaved
	}: {
		/** Starts the ids of its controls: `<id>-` then a field's name, or save for its button. */
		id: string;
		/** Names the form for screen readers. */
		label: string;
		action: string;
		button: string;
		itemId: number;
		itemName: string;
		/** The units it starts with, null for a count of the item. */
		units?: [string | null, string | null];
		/** The id of what gets focus once it's saved, for a form that goes then (MEA-167). */
		focusNext?: () => string;
		onsaved?: () => void;
	} = $props();

	let error = $state('');
	const sending = new Set<string>();

	const save: SubmitFunction = () => {
		return async ({ result, update }) => {
			// A problem leaves what was typed (MEA-111).
			error = problemIn(result) ?? '';
			if (error !== '') return;
			// Keeps the list's ?q= and ?archived= (MEA-131).
			await update({ navigate: false });
			onsaved?.();
		};
	};

	/** What an empty unit shows: the item, where it's asked about as a count. */
	const hint = (unit: string | null) => (unit === null ? itemName : 'Unit');
</script>

<form
	method="POST"
	{action}
	aria-label={label}
	use:enhance={oneAtATime(sending, 'save', keepFocus(save, focusNext))}
>
	<input type="hidden" name="id" value={itemId} />
	{@render amount('First', 'quantity', 'unit', '1', units[0])}
	<span class="equals">=</span>
	{@render amount('Second', 'equalsQuantity', 'equalsUnit', '', units[1])}
	<button id="{id}-save">{button}</button>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</form>

{#snippet amount(
	which: string,
	quantityName: string,
	unitName: string,
	quantity: string,
	unit: string | null
)}
	<input
		id="{id}-{quantityName}"
		name={quantityName}
		aria-label="{which} amount"
		type="number"
		inputmode="decimal"
		step="any"
		min="0"
		required
		defaultValue={quantity}
	/>
	<input
		id="{id}-{unitName}"
		name={unitName}
		aria-label="{which} unit"
		maxlength="20"
		placeholder={hint(unit)}
		defaultValue={unit ?? ''}
	/>
{/snippet}

<style>
	/* Each amount with its unit on a line of its own, then = after the first and the button after the
	   second, which fits a 320 px phone. */
	form {
		display: grid;
		grid-template-columns: 5.5rem minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.5rem;
	}

	.equals {
		text-align: center;
	}

	.error {
		grid-column: 1 / -1;
		margin: 0;
	}
</style>
