<script module lang="ts">
	import type { AddQuestion, Amount } from '../server/data/needs.ts';

	/** A question an add asks, with the amount being added, which its answers send. */
	export type Prompt = AddQuestion & { asked: Amount };
</script>

<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { formatQuantity, joinAnd } from '../text.ts';
	import Sheet from './Sheet.svelte';

	// The questions an add asks before it's done, about an archived item or one already on the list,
	// and their answers (design 6.4, Q22, 6.10). The add bar on Groceries asks them, and so does Add
	// again on Grocery History (MEA-295), each sending the answers to its own action.
	let {
		open = $bindable(false),
		prompt,
		error,
		action,
		fields,
		submit
	}: {
		open?: boolean;
		prompt: Prompt | null;
		/** Why the last answer wasn't done. */
		error: string;
		/** The form action the answers go to. */
		action: string;
		/** What each answer sends to say what's being added, besides the answer and its amount. */
		fields: Record<string, string>;
		submit: SubmitFunction;
	} = $props();

	function amount({ quantity, unit }: Amount) {
		return unit ? `${formatQuantity(quantity)} ${unit}` : formatQuantity(quantity);
	}

	/** What an item's lines come to, one amount for each unit: "3 cups and 1 jar" (design 6.4). */
	function amounts(list: Amount[]) {
		return joinAnd(list.map(amount));
	}
</script>

<Sheet bind:open title={prompt?.itemName ?? ''}>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<!-- Rebuilt for every question, so an answer abandoned last time doesn't come back. -->
	{#key prompt}
		{#if prompt?.kind === 'duplicate' && prompt.status === 'to_order'}
			<p>
				Already on the list: {amounts(prompt.amounts)}{prompt.storeName ? ` at ${prompt.storeName}` : ''}.
			</p>
			<form method="POST" {action} use:enhance={submit}>
				{@render answer('update')}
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
					<button type="button" onclick={() => (open = false)}>Cancel</button>
				</div>
			</form>
		{:else if prompt?.kind === 'duplicate'}
			<p>
				Already ordered: {amounts(prompt.amounts)}{prompt.storeName ? ` from ${prompt.storeName}` : ''}.
			</p>
			<form method="POST" {action} use:enhance={submit}>
				{@render answer('add', prompt.asked)}
				<div class="row actions">
					<button class="primary">Add {amount(prompt.asked)} more to order</button>
					<button type="button" onclick={() => (open = false)}>Cancel</button>
				</div>
			</form>
		{:else if prompt?.kind === 'archived'}
			<p>{prompt.itemName} is archived. Restore it and add it to the list?</p>
			<form method="POST" {action} use:enhance={submit}>
				{@render answer('restore', prompt.asked)}
				<div class="row actions">
					<button class="primary">Restore and add</button>
					<button type="button" onclick={() => (open = false)}>Cancel</button>
				</div>
			</form>
		{/if}
	{/key}
</Sheet>

<!-- What an answer sends besides what's typed: what's being added, the answer, and the amount
     being added, which Update's fields give instead. -->
{#snippet answer(resolution: 'update' | 'add' | 'restore', asked?: Amount)}
	{#each Object.entries(fields) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
	<input type="hidden" name="resolution" value={resolution} />
	{#if asked}
		<input type="hidden" name="quantity" value={asked.quantity} />
		<input type="hidden" name="unit" value={asked.unit ?? ''} />
	{/if}
{/snippet}

<style>
	.qty {
		width: 5.5rem;
		flex: none;
	}

	.unit {
		width: 6rem;
		flex: none;
	}

	.actions {
		margin-top: 0.75rem;
	}
</style>
