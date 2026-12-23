<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PlannedNeed } from '../server/data/planned-needs.ts';
	import { answerUnits, showNeed, showStock } from '../stock.ts';
	import { keepFocus, oneAtATime, problemIn } from '../submit.ts';
	import ConfirmButton from './ConfirmButton.svelte';
	import ConversionForm from './ConversionForm.svelte';
	import ItemThumb from './ItemThumb.svelte';

	// What planned dinners and items' minimums need, in What you'll need on Groceries (design 6.8 and
	// 7, Grocery list; MEA-333, MEA-334): what to buy, with Add all, then what Meals asks to tell the
	// rest.
	let {
		needs,
		headingId
	}: {
		needs: PlannedNeed[];
		/** The id of the group's heading, which gets focus once there's no more to answer or add. */
		headingId: string;
	} = $props();

	const toBuy = $derived(
		needs.flatMap((need) => (need.shortfall.kind === 'buy' ? [{ need, amount: need.shortfall }] : []))
	);
	const toCount = $derived(
		needs.flatMap((need) =>
			need.shortfall.kind === 'count' ? [{ need, unit: need.shortfall.unit }] : []
		)
	);
	const toConvert = $derived(
		needs.flatMap((need) => {
			if (need.shortfall.kind !== 'convert') return [];
			return [{ need, units: answerUnits(need.shortfall.question, need.shortfall.unit) }];
		})
	);

	/** What sends a change: Add all, or an answer about the item with this id. */
	type Sender = 'all' | number;

	const sending = new SvelteSet<Sender>();
	let problem = $state<{ sender: Sender; message: string } | null>(null);

	/**
	 * Sends a change once at a time (MEA-133). When it can't be made, it says why beside what sent it,
	 * and the page, what was typed and focus stay (6.11, MEA-111). Once it's made, what `focusNext`
	 * names as it's sent gets focus in place of what's gone (MEA-167).
	 */
	function send(sender: Sender, focusNext: () => string): SubmitFunction {
		const submit = oneAtATime(sending, sender, () => {
			return async ({ result, update }) => {
				const message = problemIn(result);
				problem = message === null ? null : { sender, message };
				if (message === null) await update();
			};
		});
		return (input) => {
			const focused = document.activeElement?.id ?? '';
			const next = focusNext();
			return keepFocus(submit, () => (problem?.sender === sender ? focused : next))(input);
		};
	}

	const noneId = (itemId: number) => `none-${itemId}`;
	const amountId = (itemId: number) => `on-hand-${itemId}`;
	const convertId = (itemId: number) => `convert-${itemId}`;

	/** Answers how much is on hand. Focus goes to the next item's control with the same id. */
	function answer(itemId: number, controlId: (itemId: number) => string): SubmitFunction {
		return send(itemId, () => {
			const index = toCount.findIndex(({ need }) => need.itemId === itemId);
			const next = toCount[index + 1];
			return next ? controlId(next.need.itemId) : headingId;
		});
	}

	/** What gets focus once a conversion is saved: the next question's, as on Items. */
	function afterConversion(): string {
		const [next] = toConvert;
		return next ? `${convertId(next.need.itemId)}-equalsQuantity` : headingId;
	}

	const buyWord = $derived(toBuy.length === 1 ? 'item' : 'items');
</script>

{#if toBuy.length > 0}
	<p class="muted">
		What dinners in the next 7 days and your minimums need beyond what's on hand and on the list.
	</p>
	<ul>
		{#each toBuy as { need, amount } (need.itemId)}
			<li class="line">
				<ItemThumb photoKey={need.itemPhotoKey} size={40} />
				<span class="text">
					<strong>{need.itemName}</strong>
					<span class="muted">{showStock(amount)}</span>
					<span class="why muted">{showNeed(need)}</span>
				</span>
			</li>
		{/each}
	</ul>
	<form
		class="add-all"
		method="POST"
		action="?/addPlanned"
		use:enhance={send('all', () => headingId)}
	>
		<input type="hidden" name="ids" value={toBuy.map(({ need }) => need.itemId).join(',')} />
		<ConfirmButton
			label="Add all to the list"
			message="Add {toBuy.length} {buyWord} to the list?"
			confirmLabel="Add to the list"
		/>
	</form>
	{@render problemFrom('all')}
{/if}

{#if toCount.length > 0}
	<h3>How much is on hand?</h3>
	<p class="muted">
		Dinners in the next 7 days or your minimums need these, and Meals doesn't count them yet.
	</p>
	<ul>
		{#each toCount as { need, unit } (need.itemId)}
			{@const disabled = sending.has(need.itemId)}
			<li class="question">
				<p><strong>{need.itemName}</strong> {showNeed(need)}</p>
				<!-- The amount has a form of its own, so Enter in it saves it rather than None. -->
				<div class="answers">
					<form
						class="row"
						method="POST"
						action="?/onHand"
						use:enhance={answer(need.itemId, noneId)}
					>
						<input type="hidden" name="id" value={need.itemId} />
						<input type="hidden" name="unit" value={unit ?? ''} />
						<button
							id={noneId(need.itemId)}
							name="quantity"
							value="0"
							aria-label="None: {need.itemName}"
							{disabled}
						>
							None
						</button>
						<button
							id="always-{need.itemId}"
							formaction="?/alwaysHave"
							aria-label="Always have: {need.itemName}"
							{disabled}
						>
							Always have
						</button>
					</form>
					<form
						class="row amount"
						method="POST"
						action="?/onHand"
						aria-label="{need.itemName} on hand"
						use:enhance={answer(need.itemId, amountId)}
					>
						<input type="hidden" name="id" value={need.itemId} />
						<input
							id={amountId(need.itemId)}
							name="quantity"
							aria-label="Amount"
							placeholder="Amount"
							type="number"
							inputmode="decimal"
							step="any"
							min="0"
							max="10000"
							required
						/>
						<input
							name="unit"
							aria-label="Unit"
							placeholder="Unit"
							maxlength="20"
							defaultValue={unit ?? ''}
						/>
						<button id="save-{need.itemId}" {disabled}>Save</button>
					</form>
				</div>
				{@render problemFrom(need.itemId)}
			</li>
		{/each}
	</ul>
{/if}

{#if toConvert.length > 0}
	<h3>How do these convert?</h3>
	<p class="muted">
		Say how the units convert, so Meals can tell what to buy. Change any part, such as to 1 cup =
		4.25 oz.
	</p>
	<ul>
		{#each toConvert as { need, units } (`${need.itemId} ${units.join()}`)}
			<li class="question">
				<p><strong>{need.itemName}</strong> {showNeed(need)}</p>
				<ConversionForm
					id={convertId(need.itemId)}
					label="Conversion for {need.itemName}"
					action="?/convertPlanned"
					button="Save"
					itemId={need.itemId}
					itemName={need.itemName}
					{units}
					focusNext={afterConversion}
				/>
			</li>
		{/each}
	</ul>
{/if}

{#snippet problemFrom(sender: Sender)}
	{#if problem?.sender === sender}<p class="error" role="alert">{problem.message}</p>{/if}
{/snippet}

<style>
	h3 {
		margin-top: 1.25rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li + li {
		border-top: 1px solid var(--border);
	}

	/* What to buy looks as a line on the list does, without its circle. */
	.line {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem 0.25rem;
	}

	.text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 0.5rem;
	}

	.why {
		flex-basis: 100%;
		font-size: 0.9rem;
	}

	.add-all {
		margin-top: 0.5rem;
	}

	.question {
		padding: 1rem 0;
	}

	.question p {
		margin-bottom: 0.5rem;
		overflow-wrap: anywhere;
	}

	/* None and Always have, then an amount: side by side where there's room, else one under the
	   other. */
	.answers {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.amount {
		flex: 1 1 17rem;
	}

	/* The amount has more of the room, so its placeholder fits on a 320 px phone. */
	.amount input {
		flex: 2 1 4rem;
		min-width: 0;
	}

	.amount input[name='quantity'] {
		flex: 3 1 6rem;
	}
</style>
